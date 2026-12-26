import { drift, event, step } from './flight.ts'
import { dot, norm } from './math.ts'
import { assess, station } from './missions.ts'
import type { Run } from './missions.ts'
import { bodies, coastLimit, elements, patch, propagate } from './orbit.ts'
import type { Action, Flight, Vec } from './types.ts'

type Advance = Extract<Action, { op: 'advance' }>
const epsilon = 1e-7

function freeFall(f: Flight) {
  const b = bodies[f.body]
  return f.status === 'flying' && norm(f.r) - b.radius >= b.atmosphere && !(f.controls.throttle && f.stages[0]?.fuel)
}

// Bound a coast to the next monotonic leg, then localize altitude crossings to a microsecond.
function limitForEvent(f: Flight, command: Advance, dt: number) {
  const { until, value } = command
  if (!until || until === 'soi' || until === 'touchdown' || until === 'empty' || until === 'apoapsisAbove') return dt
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

function reached(f: Flight, { until, value }: Advance) {
  switch (until) {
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
  constructor(run: Run) {
    this.run = run
    this.f = run.flight
  }

  tick(seconds: number, target?: Vec) {
    const f = this.f
    if (--this.remaining < 0) throw new Error('Step budget exceeded. Split the plan into shorter intervals.')
    const old = f.body
    if (freeFall(f)) drift(f, seconds, target)
    else step(f, seconds, target)
    if (f.status === 'flying' && patch(f)) event(f, `Gravity transfer · ${bodies[old].name} → ${bodies[f.body].name}`)
    if (this.run.docked) {
      const depot = station(this.run)!
      f.r = depot.r
      f.v = depot.v
    }
    assess(this.run)
  }

  advance(command: Advance, target?: Vec, stopOnPatch = false) {
    const f = this.f
    const { until, seconds } = command
    const end = f.t + seconds
    const frame = f.body
    if (reached(f, command)) {
      event(f, `Already at stop condition · ${until}`)
      return
    }
    while (end - f.t > epsilon && f.status !== 'destroyed') {
      const before = f.t
      const flying = f.status === 'flying'
      const radial = dot(f.r, f.v)
      const coast = freeFall(f)
      let dt = end - before
      let apsis = false
      if (coast) {
        const limit = Math.min(dt, coastLimit(f))
        dt = limitForEvent(f, command, limit)
        if (until === 'apoapsis' || until === 'periapsis') {
          const o = elements(f, bodies[f.body])
          const eta = until === 'apoapsis' ? o.toApoapsis : o.toPeriapsis
          apsis = eta !== null && (eta > epsilon ? eta : (o.period ?? Infinity)) <= limit
        }
      } else if (flying || f.controls.throttle) dt = Math.min(dt, .1)
      this.tick(dt, target)
      if ((flying && f.status !== 'flying') || (stopOnPatch && f.body !== frame)) return
      if (f.t <= before) throw new Error('Time step too small to resolve at this epoch')
      if (!until) continue
      const after = dot(f.r, f.v)
      const hit = (until === 'soi' && f.body !== frame) || reached(f, command)
        || (coast && apsis && f.body === frame)
        || (!coast && until === 'apoapsis' && radial > 0 && after <= 0)
        || (!coast && until === 'periapsis' && radial < 0 && after >= 0)
      if (hit) {
        event(f, `Stop condition · ${until}`)
        return
      }
    }
    if (until && f.status !== 'destroyed') event(f, `Time limit · ${until} not reached`)
  }
}
