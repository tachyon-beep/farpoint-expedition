import { Clock, FlightStop } from './clock.ts'
import { execute } from './commands.ts'
import { leadTime } from './ejection.ts'
import { telemetry } from './flight.ts'
import { norm } from './math.ts'
import { station, view, type Run } from './missions.ts'
import { relativeFix } from './navigation.ts'
import { sunlight } from './operations.ts'
import { bodies } from './orbit.ts'
import type { Action } from './types.ts'

type Axes = { radial: number; prograde: number; normal: number }
const magnitude = (dv: Axes) => Math.hypot(dv.radial, dv.prograde, dv.normal)

// First-order Hill response of terminal position to initial RTN velocity.
// Use its inverse as a preconditioner; the residual comes from the real,
// finite-thrust simulator, not the linearization.
function correction(n: number, dt: number, miss: Axes): Axes {
  const s = Math.sin(n*dt), c = 2*(1 - Math.cos(n*dt)), d = 4*s - 3*n*dt
  const k = n / (s*d + c*c)
  return { radial: k * (d*miss.radial - c*miss.prograde), prograde: k * (c*miss.radial + s*miss.prograde), normal: n*miss.normal/s }
}

export function rendezvousPlan(run: Run, seconds = 60) {
  const f = run.flight, body = bodies[f.body], target = station(run)
  if (!target || run.docked || f.status !== 'flying') throw new Error('Select a target in free flight')
  if (target.distance < 10 && target.relativeSpeed <= 1) throw new Error('Target already within capture limits')
  if (target.distance > 10_000 || telemetry(f).altitude < body.atmosphere) throw new Error('Rendezvous planner requires vacuum and ≤10 km range')
  const n = Math.sqrt(body.mu / norm(f.r)**3)
  if (n*seconds > 2) throw new Error('Choose a shorter intercept, under a third of an orbit')
  const arrival = f.t + seconds, first: Axes = { radial: 0, prograde: 0, normal: 0 }
  let best: { actions: Action[]; range: number; relativeSpeed: number; deltaV: number; t: number } | undefined
  for (let i = 0; i < 6; i++) {
    // With no correction, measure the natural miss. Subsequent trials shoot at
    // the same epoch, reserving 6 s for the full range of attitude slews.
    const copy = structuredClone(run), actions: Action[] = []
    if (magnitude(first) > 1e-8) {
      const departure = { op: 'burn', ...first, delay: 6 } as const
      execute(copy, [departure])
      actions.push(departure)
    }
    const coast = arrival - copy.flight.t
    if (coast < 7 || copy.flight.body !== f.body || copy.flight.status !== 'flying') throw new Error('Increase intercept time or choose a closer target')
    const trial = structuredClone(copy)
    execute(trial, [{ op: 'at', time: arrival }])
    const point = station(trial)
    if (!point || trial.flight.body !== f.body || trial.flight.status !== 'flying' || trial.flight.t < arrival - 1e-5) throw new Error('Intercept leaves the local flight frame')
    const fix = relativeFix(trial.flight, point)
    const delta = correction(n, coast - (i ? 0 : 6), fix.offset)
    if (i || fix.range < 2) {
      const dv = magnitude(fix.inertialDeltaV), lead = leadTime(copy.flight, dv)
      if (lead === null || coast - lead < 6) throw new Error('Insufficient time or propellant for velocity matching')
      const match: Action = dv < .001 ? { op: 'at', time: arrival } : { op: 'burn', ...fix.inertialDeltaV, delay: coast - lead }
      execute(copy, [match])
      const end = station(copy)
      if (!end || copy.flight.status !== 'flying' || copy.frontier?.failure) throw new Error('Target lost before intercept')
      if (!best || end.distance + 10*end.relativeSpeed < best.range + 10*best.relativeSpeed) {
        best = { actions: [...actions, match], range: end.distance, relativeSpeed: end.relativeSpeed,
          deltaV: copy.flight.expended - f.expended, t: copy.flight.t }
      }
      if (best.range < .1 && best.relativeSpeed < .02) break
    }
    first.prograde += delta.prograde
    first.radial += delta.radial
    first.normal += delta.normal
  }
  if (!best || best.range > 10 || best.relativeSpeed > 1) throw new Error('Could not resolve a safe intercept. Adjust time or reduce relative velocity.')
  return { target: target.name, ...best, note: 'Preview before use. Dock, recover or refuel separately after confirming service limits.' }
}

// A series of real consecutive advances. Sampling can itself change the integration
// grid, so this is a forecast, never a replacement for previewing the final batch.
export function forecast(source: Run, seconds: number, intervals = 16) {
  const run = structuredClone(source), f = run.flight, clock = new Clock(run)
  const begin = f.t
  const points = []
  let closest: { t: number; range: number; relativeSpeed: number } | null = null
  let reason: string | null = null
  for (let i = 0; i <= intervals; i++) {
    const flying = f.status === 'flying'
    if (i) {
      try {
        clock.advance({ op: 'advance', seconds: begin + i*seconds/intervals - f.t })
      } catch (error) {
        if (!(error instanceof FlightStop)) throw error
        reason = error.message
      }
    }
    const { telemetry: t, station: target, frontier: x } = view(run)
    if (target && (!closest || target.distance < closest.range)) closest = { t: f.t, range: target.distance, relativeSpeed: target.relativeSpeed }
    points.push({ t: f.t, body: f.body, altitude: t.altitude, lat: t.lat, lon: t.lon, vertical: t.vertical,
      speed: t.speed, q: t.q, heat: f.heat, fuel: t.fuel, sunlight: x?.power.sunlight ?? sunlight(f.body, f.r, f.t),
      range: target?.distance, relativeSpeed: target?.relativeSpeed, siteDistance: x?.site?.distance,
      radar: x?.weather.radar, biome: x?.weather.biome, charge: x?.power.charge, link: x?.power.link })
    if (reason || f.status === 'destroyed' || x?.failure || (flying && f.status === 'landed')) {
      reason ??= x?.failure ?? f.events.at(-1)?.text ?? f.status
      break
    }
  }
  return { revision: source.revision, status: f.status, reason, closestSample: closest, points,
    cumulativePeaks: { q: f.peakQ, g: f.peakG, heat: f.peakHeat }, events: f.events.filter(e => e.t > begin).slice(-12) }
}
