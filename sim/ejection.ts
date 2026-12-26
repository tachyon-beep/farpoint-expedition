import { Clock } from './clock.ts'
import { burn } from './guidance.ts'
import { clamp, DEG, G0, norm, sub } from './math.ts'
import { engines, telemetry } from './flight.ts'
import { bodies, elements, ephemeris, propagate, transfer } from './orbit.ts'
import type { Run } from './missions.ts'
import type { Body, Flight } from './types.ts'

// Time to the centre of impulse from ignition, allowing for decreasing mass.
export function leadTime(f: Flight, dv: number) {
  const t = telemetry(f)
  if (!t.thrust || Math.abs(dv) > t.stageDeltaV) return null
  const e = engines[f.stages[0].engine]
  const fraction = Math.abs(dv) / (e.isp * G0)
  const tau = t.mass * e.isp * G0 / t.thrust
  return tau * (fraction < 1e-6 ? fraction/2 : 1 + Math.expm1(-fraction) / fraction)
}

const tau = Math.PI * 2
// Escape from a circular parking orbit into the parent's frame. Targets either
// the primary itself (e.g. moon return) or a sibling on circular coplanar rails.
export function ejectionPlan(run: Run, target: Body, periapsis: number) {
  const f = run.flight, origin = bodies[f.body], parent = bodies[origin.parent!]
  const home = target === parent
  if (!parent || (!home && (target.parent !== parent.id || target === origin))) throw new Error('Select a child, parent or sibling body')
  const parking = elements(f, origin)
  // A sibling encounter is a point target solved in the common plane. A
  // parent return targets a *radius*; solve its actual 3-D periapsis below.
  // Project either parking direction onto the equator for the initial guess.
  const sense = parking.inclination > 90 ? -1 : 1
  const tilt = home ? Math.min(parking.inclination,180-parking.inclination) : parking.inclination
  if (parking.eccentricity > .005 || tilt > (home ? 5 : .1) || parking.periapsis < origin.atmosphere
      || origin.inclination || (!home && target.inclination)) throw new Error('Ejection requires coplanar bodies and circular parking: within 5° of the equator for return, 0.1° prograde for sibling transfer')
  const rp = target.radius + periapsis
  if (rp >= target.soi || (home && rp >= origin.distance - origin.soi)) throw new Error('Periapsis outside transfer range')
  const D = origin.distance, r = norm(f.r), R = origin.soi
  const window = home ? null : transfer({ ...ephemeris(origin.id, f.t), body: parent.id, t: f.t }, target.id)
  const vc = Math.sqrt(parent.mu / D), u = Math.sqrt(origin.mu / r)
  const excess = window?.deltaV ?? vc * (Math.sqrt(2*rp/(D+rp)) - 1)
  const exitSpeed = Math.sqrt(excess**2 + 2*origin.mu*(1/r - 1/R))
  const idealDv = exitSpeed - u
  const lead = leadTime(f, idealDv)
  if (lead === null || lead > 200) throw new Error('Need a stronger or fueled stage for departure')
  // True anomaly and elapsed time to the finite patch radius, not infinity.
  const h = r * exitSpeed, e = h**2 / (r * origin.mu) - 1
  const nu = Math.acos(clamp((h**2 / (origin.mu * R) - 1) / e, -1, 1))
  const turn = Math.atan2(e + Math.cos(nu), -Math.sin(nu))
  const exitTime = elements({ r: [R, 0, 0], v: [-Math.sqrt(Math.max(0, excess**2 - (h/R)**2)), h/R, 0] }, origin).toPeriapsis!
  const rate = Math.sqrt(origin.mu / ((parking.periapsis + parking.apoapsis!) / 2 + origin.radius)**3)
  const relative = rate - sense * vc / D
  const phase = sense * (origin.phase * DEG + (f.t + exitTime) * vc / D + Math.sign(excess) * Math.PI/2 - Math.atan2(f.r[1], f.r[0])) - turn
  const first = ((phase % tau + tau) % tau) / relative
  const cadence = tau / relative
  let epoch = window?.wait ?? 0
  if (window && epoch < exitTime + cadence) epoch += tau / Math.abs(vc / D - Math.sqrt(parent.mu / target.distance**3))
  let delay = first + Math.max(0, Math.round((epoch - exitTime - first)/cadence)) * cadence - lead
  if (delay < 10) delay += cadence
  const outbound = { op: 'advance', seconds: Math.min(5e7, 3*exitTime), until: 'soi' } as const
  const stageDv = telemetry(f).stageDeltaV
  function depart(wait: number, dv: number) {
    if (wait < 6 || wait > 5e7 || dv <= 0 || dv > stageDv) throw new Error('Departure outside available burn window or stage budget')
    const command = { op: 'burn', prograde: dv, delay: wait } as const
    const clock = new Clock(structuredClone(run))
    clock.remaining = 8000
    burn(clock, command)
    clock.advance(outbound)
    if (clock.f.body !== parent.id) throw new Error('Departure missed or intercepted by a moon. Coast one parking orbit and retry.')
    return { command, clock }
  }

  let dv = idealDv
  if (home) {
    // Correct the ejection energy for the actual patch position and velocity.
    for (let i = 0; i < 9; i++) {
      const pe = (d: number) => elements(depart(delay, d).clock.f, parent).periapsis
      const error = pe(dv) - periapsis
      if (Math.abs(error) < 2) break
      const slope = (pe(dv + .05) - periapsis - error) / .05
      if (Math.abs(slope) < 1) throw new Error('No local ejection solution')
      dv -= clamp(error / slope, -20, 20)
    }
  } else {
    // Two-dimensional shooting: solve for ignition time and delta-v. Aim at the
    // gravitationally focused impact parameter, not the target centre.
    const arrival = f.t + epoch + window!.flightTime
    const aim = ephemeris(target.id, arrival)
    function miss(wait: number, d: number) {
      const ship = depart(wait, d).clock.f
      const encounter = propagate(ship, parent.mu, arrival - ship.t)
      const v = sub(encounter.v, aim.v), speed = norm(v)
      const offset = Math.sqrt(rp**2 + 2*target.mu*rp*(1-rp/target.soi) / speed**2)
      return [encounter.r[0] - aim.r[0] - offset*v[1]/speed, encounter.r[1] - aim.r[1] + offset*v[0]/speed]
    }
    for (let i = 0; i < 10; i++) {
      const [x,y] = miss(delay, dv)
      if (Math.hypot(x,y) < 10) break
      const step = .001
      const [tx,ty] = miss(delay + step, dv), [vx,vy] = miss(delay, dv + step)
      const det = (tx-x)*(vy-y) - (ty-y)*(vx-x)
      if (Math.abs(det) < 1e-6) throw new Error('Encounter corrections singular. Change parking orbit.')
      delay -= clamp(step * (x*vy - y*vx)/det, -cadence/16, cadence/16)
      dv -= clamp(step * (tx*y - ty*x)/det, -30, 30)
    }
  }
  const coast = { op: 'advance', seconds: Math.min(5e7, (window?.flightTime ?? 0) * 1.25), until: 'soi' } as const
  function encounter(d: number) {
    const { clock, command } = depart(delay, d)
    if (!home) clock.advance(coast)
    const at = clock.f
    if (at.body !== target.id) throw new Error('Missed the target frame. Adjust parking orbit or target altitude.')
    return { at, command, o: elements(at, target) }
  }
  // The asymptotic impact parameter neglects the primary's tidal acceleration
  // during approach. Close the remaining error at the simulated SOI crossing.
  let hit = encounter(dv)
  for (let i = 0; !home && i < 4; i++) {
    const error = hit.o.periapsis - periapsis
    if (Math.abs(error) < 50) break
    const slope = (encounter(dv + .0002).o.periapsis - hit.o.periapsis) / .0002
    if (Math.abs(slope) < 1) break
    dv -= clamp(error / slope, -.05, .05)
    hit = encounter(dv)
  }
  const { at, command, o } = hit
  if (o.toPeriapsis === null || Math.abs(o.periapsis - periapsis) > Math.max(2000, .01 * periapsis)) {
    throw new Error('No close encounter found. Adjust parking orbit or target altitude.')
  }
  return {
    ideal: { target: target.id, deltaV: idealDv, wait: delay + lead, flightTime: window?.flightTime ?? exitTime,
      note: 'Finite sphere-of-influence ejection. Suggested actions stop at frame entry. Check predicted periapsis before capture.' },
    lead, suggestion: { actions: home ? [command, outbound] : [command, outbound, coast],
      periapsis: o.periapsis, inclination: o.inclination, toPeriapsis: o.toPeriapsis, entryTime: at.t },
  }
}
