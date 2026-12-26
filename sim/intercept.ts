import { execute } from './commands.ts'
import { leadTime } from './ejection.ts'
import { telemetry } from './flight.ts'
import { add, clamp, cross, dot, norm, scale, sub, unit } from './math.ts'
import { station, type Run } from './missions.ts'
import { bodies, elements, propagate } from './orbit.ts'
import type { Action, Body, Flight, State, Vec } from './types.ts'

const tau = 2 * Math.PI
const pole = (s: State) => unit(cross(s.r, s.v))
const floor = (b: Body) => Math.max(b.atmosphere, 5100)

// Signed time to a ray in an ellipse's plane. Compute the mean anomaly
// difference without defining a periapsis direction for circular orbits.
// The caller chooses the revolution, so retain the true-angle branch.
function passage(s: State, mu: number, ray: Vec) {
  const h = cross(s.r, s.v), axis = unit(h), from = unit(s.r), to = unit(ray)
  const e = sub(scale(cross(s.v, h), 1/mu), from)
  const beta = Math.sqrt(1 - dot(e, e)), a = dot(h, h) / (mu * beta**2)
  function meanMinusTrue(dir: Vec) {
    const sin = dot(axis, cross(e, dir)), cos = dot(e, dir) // e sin ν, e cos ν
    return -2 * Math.atan2(sin, 1 + beta + cos) - beta * sin / (1 + cos)
  }
  const angle = Math.atan2(dot(axis, cross(from, to)), dot(from, to))
  return (angle + meanMinusTrue(to) - meanMinusTrue(from)) * Math.sqrt(a**3/mu)
}

interface Window {
  laps: number; score: number; start: number; impulse: Vec
  depart: number; velocity: Vec; arrival: number
}

function windowFor(run: Run, target: State): Window {
  const f = run.flight, b = bodies[f.body], { mu } = b
  const own = elements(f, b), other = elements(target, b), axis = pole(target)
  if (!own.period || !other.period || Math.min(own.periapsis, other.periapsis) <= floor(b)
      || Math.max(own.eccentricity, other.eccentricity) > .1 || dot(pole(f), axis) < .995) {
    throw new Error('Use near-circular, same-direction orbits in nearly the same plane above terrain and atmosphere')
  }
  const { stageDeltaV, thrust } = telemetry(f)
  if (!thrust) throw new Error('Rendezvous needs an operational, fueled stage')
  const deadline = run.frontier?.deadline ?? Infinity
  const node = cross(pole(f), axis)
  // A plane change at a mutual node combines with the phasing impulse. In
  // exactly coplanar orbits we can start anywhere, allowing time for slew.
  const starts = norm(node) < 1e-10 ? [60] : [passage(f, mu, node), passage(f, mu, scale(node, -1))]
  let best: Window | undefined
  for (let wait of starts) {
    if (wait < 60) wait += own.period
    const at = propagate(f, mu, wait), r = norm(at.r)
    const up = unit(at.r), along = unit(cross(axis, up))
    // After N whole phasing orbits return to this point, then fly a short
    // transfer. Stop shy of 180°: at antipodes a normal correction has zero
    // authority over arrival position. Use a conic tangent at the lower end.
    const angle = 5 * Math.PI / 6, c = Math.cos(angle), s = Math.sin(angle)
    const ray = add(scale(up, c), scale(along, s))
    const crossing = passage(target, mu, ray), goal = propagate(target, mu, crossing)
    const d = norm(goal.r), lo = Math.min(r, d), hi = Math.max(r, d)
    const p = lo * hi * (1 - c) / (lo - hi*c)
    const radial = r > d ? -Math.sqrt(mu/p) * (p/lo - 1) * s : 0
    const velocity = add(scale(up, radial), scale(along, Math.sqrt(mu*p)/r))
    const arc = { r: at.r, v: velocity }, duration = passage(arc, mu, ray)
    const match = norm(sub(goal.v, propagate(arc, mu, duration).v))
    const circular = Math.sqrt(mu/r)
    for (let laps = 0; laps <= 24; laps++) {
      // Bracket the unmodified orbit period by the two possible target
      // passages. The lower phasing ellipse often intersects the atmosphere.
      const nominal = wait + laps * own.period + duration
      const before = Math.floor((nominal - crossing) / other.period)
      for (let k = before; k <= before + 1; k++) {
        const epoch = crossing + k * other.period
        const phasing = epoch - wait - duration
        let v = at.v, timingCost = 0
        if (laps) {
          if (phasing <= 0) continue
          const a = Math.cbrt(mu * (phasing / (tau * laps))**2), opposite = 2*a - r
          if (opposite <= b.radius + floor(b) + 500 || opposite >= b.soi) continue
          v = scale(along, Math.sqrt(mu * (2/r - 1/a)))
        } else {
          // No lap needed if the transfer can take up a small phase offset.
          if (Math.abs(phasing) > .003 * other.period) continue
          timingCost = circular * Math.abs(phasing) / duration
        }
        const start = f.t + wait, depart = start + (laps ? phasing : 0), arrival = depart + duration
        if (arrival >= deadline || depart - start > 5e7 || duration > 5e7) continue
        const impulse = sub(v, at.v)
        const cost = norm(impulse) + norm(sub(velocity, v)) + match + timingCost
        // Trade fuel against elapsed mission time (~5 m/s per low Haven orbit).
        const score = cost + .002 * circular * (arrival - f.t) / own.period
        if (cost <= stageDeltaV && (!best || score < best.score)) {
          best = { laps, score, start, impulse, depart, velocity, arrival }
        }
      }
    }
  }
  if (!best) throw new Error('No safe phasing window within the active stage reserve and mission deadline')
  return best
}

// A command specifies RTN components in the unpowered burn-centre frame.
// Centre the impulse, not ignition, on the planned epoch.
function maneuver(f: Flight, time: number, dv: Vec): Action {
  const speed = norm(dv)
  if (speed < 1e-6) return { op: 'at', time }
  const lead = leadTime(f, speed), delay = time - f.t
  if (lead === null || delay - lead < 10) throw new Error('Insufficient thrust, time or active stage propellant for rendezvous')
  const at = propagate(f, bodies[f.body].mu, delay), up = unit(at.r), normal = pole(at)
  return { op: 'burn', delay: delay - lead, radial: dot(dv, up), normal: dot(dv, normal), prograde: dot(dv, cross(normal, up)) }
}

function check(run: Run, body: Body, epoch: number) {
  const f = run.flight, target = station(run)
  if (run.frontier?.failure || f.t < epoch - 1e-6 || f.status !== 'flying' || f.body !== body.id || !target || run.frontier?.power.outage) {
    throw new Error(run.frontier?.failure ?? 'Rendezvous interrupted: check target, flight frame and power')
  }
  const orbit = elements(f, body)
  if (orbit.periapsis <= floor(body) || orbit.apoapsis === null || orbit.apoapsis + body.radius >= body.soi) {
    throw new Error('Rendezvous requires a bound orbit clear of terrain and atmosphere')
  }
  return target
}

// Invert the 3D Kepler position response to a departure velocity change.
// This is only a preconditioner: measure misses *after* both finite burns.
function correction(start: State, mu: number, dt: number, miss: Vec) {
  const end = propagate(start, mu, dt).r
  function column(i: number) {
    const v: Vec = [...start.v]
    v[i] += .001
    return scale(sub(propagate({ r: start.r, v }, mu, dt).r, end), 1000)
  }
  const x = column(0), y = column(1), z = column(2), yz = cross(y, z)
  return scale([dot(miss, yz), dot(miss, cross(z, x)), dot(miss, cross(x, y))], 1 / dot(x, yz))
}

export function intercept(run: Run) {
  const initial = run.flight, b = bodies[initial.body], selected = station(run)
  if (!selected || run.docked) throw new Error('Select an independent target in the same gravity frame')
  if (selected.distance <= 10 && selected.relativeSpeed <= 1) throw new Error('Target already within capture limits')
  const actions: Action[] = []
  if (initial.status === 'landed' || initial.status === 'pad') {
    const orbit = elements(selected, b)
    if (!orbit.period || orbit.periapsis <= floor(b)) throw new Error('Select a target in a safe orbit')
    const altitude = clamp((orbit.periapsis + orbit.apoapsis!) / 2, b.atmosphere ? 100_000 : 10_000, 400_000)
    actions.push({ op: 'ascent', altitude, heading: pole(selected)[2] >= 0 ? 90 : 270 })
  } else if (initial.controls.throttle) actions.push({ op: 'cut' })
  const source = structuredClone(run)
  if (actions.length) execute(source, actions)
  const target = check(source, b, initial.t)
  const { start, impulse, laps, depart, velocity, arrival } = windowFor(source, target)
  const goal = propagate(target, b.mu, arrival - source.flight.t)
  // Hold off on the local vertical for crewed-size hulls. Aim at a
  // capture point rather than flying straight through the target.
  const standOff = run.universe?.target ? 7.5 : 0
  // Body cells alone can run a deficit over successive eclipses. For long
  // coasts use low draw rather than deploying fragile arrays; restore on arrival.
  const power = source.frontier?.power
  const conserve = power && !power.economy && power.arrays !== 'tracking'
    && arrival - source.flight.t > power.charge * 3600 / 180
  if (conserve) {
    const economy: Action = { op: 'power', economy: true }
    execute(source, [economy])
    actions.push(economy)
  }
  let copy = source
  if (laps) {
    // Even a small injection error can accumulate over many laps. Retarget
    // the orbital energy at actual cutoff if the return slips by >0.1 s.
    const a = Math.cbrt(b.mu * ((depart - start) / (tau * laps))**2)
    let dv = impulse
    for (let i = 0; i < 3; i++) {
      copy = structuredClone(source)
      const phase = maneuver(copy.flight, start, dv)
      execute(copy, [phase])
      check(copy, b, start)
      const coast = copy.flight, period = elements(coast, b).period!
      if (Math.abs(period * laps - (depart - start)) < .1 || i === 2) {
        actions.push(phase)
        break
      }
      const speed = Math.sqrt(b.mu * (2/norm(coast.r) - 1/a))
      dv = add(dv, scale(unit(coast.v), speed - norm(coast.v)))
    }
  }
  const f = copy.flight, at = propagate(f, b.mu, depart - f.t)
  let first = sub(velocity, at.v), trim: Vec = [0, 0, 0]
  for (let i = 0; i < 6; i++) {
    const trial = structuredClone(copy), ship = trial.flight
    const burn = maneuver(f, depart, first)
    execute(trial, [burn])
    check(trial, b, depart)
    const unpowered = propagate(ship, b.mu, arrival - ship.t)
    const match = maneuver(ship, arrival, add(sub(goal.v, unpowered.v), trim))
    execute(trial, [match])
    const end = check(trial, b, arrival)
    const offset = sub(end.r, ship.r), drift = sub(end.v, ship.v)
    const residual = standOff ? sub(offset, scale(unit(end.r),standOff)) : offset
    if (norm(residual) <= (standOff ? 1.5 : 10) && end.relativeSpeed <= 1) {
      actions.push(burn, match)
      if (conserve) {
        const restore: Action = { op: 'power', economy: false }
        execute(trial, [restore])
        actions.push(restore)
      }
      return { target: end.name, actions, range: end.distance, relativeSpeed: end.relativeSpeed,
        deltaV: ship.expended - initial.expended, t: ship.t,
        note: `${laps} phasing orbits, then transfer and match. Preview the sequence; dock separately after confirming range and speed.` }
    }
    const miss = sub(residual, scale(drift, ship.t - arrival))
    first = add(first, correction({ r: at.r, v: add(at.v, first) }, b.mu, arrival - depart, miss))
    trim = add(trim, drift)
  }
  throw new Error('Unable to match the target with finite burns. Check attitude control and thrust.')
}
