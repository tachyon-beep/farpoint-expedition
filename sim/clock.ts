import { drift, event, step, telemetry } from './flight.ts'
import { weather } from './environment.ts'
import { tickFleet } from './fleet.ts'
import { tickUniverse } from './universe.ts'
import { engineFactor } from './rig.ts'
import { tickPower, powerView, sunlight } from './operations.ts'
import { siteFix } from './navigation.ts'
import { dot, norm } from './math.ts'
import { assess, station } from './missions.ts'
import type { Run } from './missions.ts'
import { bodies, coastLimit, elements, patch, propagate } from './orbit.ts'
import type { Action, Flight, Vec } from './types.ts'

type Advance = Extract<Action, { op: 'advance' }>
const epsilon = 1e-7

function freeFall(f: Flight) {
  const b = bodies[f.body]
  return f.status === 'flying' && norm(f.r) - b.radius >= b.atmosphere && !(f.controls.throttle && f.stages[0]?.fuel && (!f.rig || engineFactor(f)))
}

// Move one physical domain only. The caller owns the calendar, patching,
// service clocks and any early return at contact.
export function advanceDomain(f: Flight, seconds: number, target?: Vec) {
  if (freeFall(f)) drift(f, seconds, target)
  else step(f, seconds, target)
}

// Bound a coast to the next monotonic leg, then localize altitude crossings to a microsecond.
function limitForEvent(f: Flight, command: Advance, dt: number) {
  const { until, value } = command
  if (until !== 'altitudeAbove' && until !== 'altitudeBelow' && until !== 'apoapsis' && until !== 'periapsis') return dt
  const b = bodies[f.body]
  const o = elements(f, b)
  const next = (t: number | null) => t === null ? Infinity : t > epsilon ? t : (o.period ?? Infinity)
  if (until === 'apoapsis') return Math.min(dt, next(o.toApoapsis))
  if (until === 'periapsis') return Math.min(dt, next(o.toPeriapsis))
  let hi = Math.min(dt, next(o.toApoapsis), next(o.toPeriapsis))
  const crossed = (s: number) => {
    const h = norm(propagate(f, b.mu, s).r) - b.radius
    return until === 'altitudeAbove' ? h >= value! : h <= value!
  }
  if (!crossed(hi)) return hi
  let lo = 0
  while (hi - lo > 1e-6) {
    const mid = .5 * (lo + hi)
    if (crossed(mid)) hi = mid
    else lo = mid
  }
  return hi
}

// A physical interruption commits the partial flight, unlike an invalid command.
export class FlightStop extends Error {}

function reached(run: Run, { until, value }: Advance) {
  const f = run.flight, x = run.frontier
  switch (until) {
    case 'eclipse': return !sunlight(f.body, f.r, f.t, f.precision)
    case 'sunlight': return sunlight(f.body, f.r, f.t, f.precision)
    case 'link': return !!powerView(run).link
    case 'relay': return powerView(run).link?.startsWith('relay-')
    case 'blackout': return !powerView(run).link
    case 'charged': return x!.power.charge >= x!.power.capacity - 1e-6
    case 'lowPower': return x!.power.charge <= .2 * x!.power.capacity
    case 'nearTarget': return (station(run)?.distance ?? Infinity) <= value!
    case 'overSite': {
      const fix = siteFix(f, x!.site)
      return !!fix && fix.distance <= fix.radius
    }
    case 'radarBelow': return weather(f).radar <= value!
    case 'heatAbove': return f.heat >= value!
    case 'qAbove': return telemetry(f).q >= value!
    case 'qBelow': return telemetry(f).q <= value!
    case 'empty': return !f.stages[0]?.fuel
    case 'altitudeAbove': return norm(f.r) - bodies[f.body].radius >= value!
    case 'altitudeBelow': return norm(f.r) - bodies[f.body].radius <= value!
    case 'apoapsisAbove': return (elements(f, bodies[f.body]).apoapsis ?? Infinity) >= value!
    case 'touchdown': return f.status === 'landed'
    default: return false
  }
}

// One budget shared across a command batch. A bad plan cannot monopolize the server.
export class Clock {
  run: Run
  f: Flight
  remaining = 100_000
  guiding = false
  constructor(run: Run) {
    this.run = run
    this.f = run.flight
  }

  tick(seconds: number, target?: Vec) {
    const f = this.f
    if (--this.remaining < 0) throw new Error('Step budget exceeded. Split the plan into shorter intervals.')
    const old = f.body, before = f.t, x = this.run.frontier
    const outages = x?.power.brownouts
    const firing = f.controls.throttle > 0 && !!f.stages[0]?.fuel && (!f.rig || engineFactor(f)>0)
    const status = f.status
    if (x?.deadline && before < x.deadline) seconds = Math.min(seconds, x.deadline - before)
    if (x?.power.outage) target = f.axis
    advanceDomain(f, seconds, target)
    if (x) {
      tickPower(this.run, f.t - before)
      if (x.fleet.probes.length) tickFleet(this.run)
    }
    if (f.status === 'flying' && patch(f)) event(f, `Gravity transfer · ${bodies[old].name} → ${bodies[f.body].name}`)
    const u = this.run.universe
    if (u) {
      if (f.status === 'landed' && status === 'flying') u.landed.push(`${u.active.id}:${f.body}`)
      if (f.status === 'flying' && (status === 'pad' || status === 'landed')) u.liftoffs.push(`${u.active.id}:${f.body}`)
      tickUniverse(this.run,f.t-before)
    }
    if (this.run.docked) {
      const depot = station(this.run)!
      f.r = depot.r
      f.v = depot.v
    }
    assess(this.run)
    if (x?.failure) throw new FlightStop(x.failure)
    if (x && x.power.brownouts !== outages && (firing || this.guiding)) throw new FlightStop('Propulsion interrupted by power loss')
  }

  advance(command: Advance, target?: Vec, stopOnPatch = false) {
    const f = this.f
    const { until, seconds } = command
    const end = f.t + seconds
    const frame = f.body
    const targetName = until === 'nearTarget' ? station(this.run)?.name : undefined
    if (until === 'nearTarget' && !targetName) throw new Error('No target in this reference frame')
    if (reached(this.run, command)) {
      event(f, `Already at stop condition · ${until}`)
      return
    }
    while (end - f.t > epsilon && f.status !== 'destroyed') {
      const before = f.t
      const flying = f.status === 'flying'
      const radial = dot(f.r, f.v)
      const coast = freeFall(f)
      const analytic = coast && f.precision?.mode !== 'perturbed' && !f.precision?.ionWatts
      let dt = end - before
      // These contracts can pass then fail a geometric or resource threshold
      // inside a single Kepler arc. Sample until their transient goals latch.
      if (this.run.scenario === 'constellation' && this.run.milestones[0] && !this.run.milestones[1]) dt = Math.min(dt, 30)
      if (this.run.scenario === 'sunrise' && !this.run.milestones[1]) dt = Math.min(dt, 5)
      // Sensor stops sample coasts as well as powered steps. Tighten the interval
      // for close approach to a selected target to avoid jumping across the gate.
      switch (until) {
        case 'nearTarget': {
          const target = station(this.run)!
          dt = Math.min(dt, 10, Math.max(.00001, .5 * target.distance / Math.max(.1, target.relativeSpeed)))
          break
        }
        case 'overSite': dt = Math.min(dt, 2); break
        case 'charged': case 'lowPower': case 'link': case 'blackout': case 'relay':
        case 'eclipse': case 'sunlight': dt = Math.min(dt, 5); break
        case 'radarBelow': dt = Math.min(dt, Math.max(.1, (norm(f.r) - bodies[f.body].radius - 5100 - command.value!) / (norm(f.v) + 100))); break
      }
      let apsis = false
      if (analytic) {
        const limit = Math.min(dt, coastLimit(f, f.env ? 5100 : 0))
        dt = limitForEvent(f, command, limit)
        if (until === 'apoapsis' || until === 'periapsis') {
          const o = elements(f, bodies[f.body])
          const eta = until === 'apoapsis' ? o.toApoapsis : o.toPeriapsis
          apsis = eta !== null && (eta > epsilon ? eta : (o.period ?? Infinity)) <= limit
        }
      } else if (coast) dt = Math.min(dt, coastLimit(f,5100), 5)
      else if (flying || f.controls.throttle) dt = Math.min(dt, .1)
      this.tick(dt, target)
      if (flying && f.status !== 'flying') {
        if (f.status === 'landed' && command.stopOnTimeout && !reached(this.run, command)) throw new FlightStop('Surface contact before requested event')
        return
      }
      if (stopOnPatch && f.body !== frame) return
      if (targetName && station(this.run)?.name !== targetName) throw new FlightStop('Tracking lost before approach')
      if (f.t <= before) throw new Error('Time step too small to resolve at this epoch')
      if (!until) continue
      const after = dot(f.r, f.v)
      const hit = (until === 'soi' && f.body !== frame) || reached(this.run, command)
        || (analytic && apsis && f.body === frame)
        || (!analytic && until === 'apoapsis' && radial > 0 && after <= 0)
        || (!analytic && until === 'periapsis' && radial < 0 && after >= 0)
      if (hit) {
        event(f, `Stop condition · ${until}`)
        return
      }
    }
    if (until && f.status !== 'destroyed') {
      if (command.stopOnTimeout) throw new FlightStop(`Time limit · ${until} not reached`)
      event(f, `Time limit · ${until} not reached`)
    }
  }
}
