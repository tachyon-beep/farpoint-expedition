import { Clock } from './clock.ts'
import { vehicleCost } from './contracts.ts'
import { ejectionPlan, leadTime } from './ejection.ts'
import { createFlight, engines, stage, telemetry } from './flight.ts'
import { burn } from './guidance.ts'
import { G0, norm } from './math.ts'
import { start, type Run } from './missions.ts'
import { properties } from './rig.ts'
import { bodies, elements, transfer } from './orbit.ts'
import type { Action, Design, Flight } from './types.ts'

export function analyze(design: Design, payloads?: Design[]) {
  const run = design.build || payloads?.length ? start('lab','program',design,true,0,true,payloads) : undefined
  const f = run?.flight ?? createFlight(design)
  const assembly = f.rig && { ...properties(f), parts:structuredClone(f.rig.parts), attached:f.rig.attached }
  const total = telemetry(f)
  const stages = design.stages.map(s => {
    const t = telemetry(f)
    const e = engines[s.engine]
    stage(f)
    return { engine: e.name, wetStack: t.mass, fuel: t.fuel, vacuumDeltaV: t.stageDeltaV,
      fullBurnSeconds: t.fuel * e.isp * G0 / (e.thrust * s.engines), seaLevelTwr: t.twr }
  })
  return { mass: total.mass, vacuumDeltaV: total.deltaV, launchTwr: total.twr, cost: run?.frontier?.cost ?? vehicleCost(design), stages, assembly }
}

export function altitudePlan(f: Flight, altitude: number) {
  const b = bodies[f.body], r = norm(f.r), d = altitude + b.radius
  const o = elements(f, b)
  if (f.status !== 'flying' || o.eccentricity > .01 || o.periapsis < b.atmosphere) throw new Error('Start in a circular orbit (e ≤0.01) above the atmosphere')
  if (d >= b.soi) throw new Error('Target outside this sphere of influence')
  const departure = Math.sqrt(b.mu/r) * (Math.sqrt(2*d/(r+d)) - 1)
  const arrival = Math.sqrt(b.mu/d) * (1 - Math.sqrt(2*r/(r+d)))
  return { departure, arrival, lead: leadTime(f, departure), secondsBetweenBurnCenters: Math.PI * Math.sqrt(((r + d)/2)**3 / b.mu),
    secondBurnAt: r < d ? 'apoapsis' : 'periapsis',
    note: altitude < b.atmosphere ? 'Entry trajectory; atmospheric drag invalidates the arrival burn.' : 'Ideal coplanar Hohmann burns in signed tangential m/s. Lead is seconds before the desired node, null if insufficient active-stage fuel. Preview to refine.' }
}

type Encounter = {
  actions: Action[]; periapsis: number; inclination: number; toPeriapsis: number | null; entryTime: number
}

export function bodyPlan(run: Run, id: string, periapsis?: number) {
  const f = run.flight, b = bodies[f.body]
  if (!Object.hasOwn(bodies, id) || id === f.body) throw new Error('Select a different celestial body from the catalog')
  if (run.docked || f.status !== 'flying') throw new Error('Start in free flight')
  const dest = bodies[id]
  if (dest.parent !== b.id) return ejectionPlan(run, dest, periapsis ?? dest.atmosphere + 50_000)
  const ideal = transfer(f, id)
  const lead = leadTime(f, ideal.deltaV)
  const advice = { ideal, lead, suggestion: null as Encounter | null }
  if (periapsis === undefined || lead === null) return advice
  if (periapsis >= dest.soi - dest.radius) throw new Error('Requested periapsis outside target sphere of influence')
  if (lead > 200) throw new Error('Departure burn too long for the encounter search, use ideal planning without periapsis')
  const relativeRate = Math.abs(Math.sqrt(b.mu/norm(f.r)**3) - Math.sqrt(b.mu/dest.distance**3))
  const window = dest.soi / dest.distance / relativeRate
  const center = ideal.wait - lead + (ideal.wait - lead < 2*window + 6 ? 2*Math.PI / relativeRate : 0)
  // Search the SOI angular width either side of the ideal node. Propagate actual
  // engine burns and SOI crossings, not a straight-line miss-distance estimate.
  function trial(delay: number): Encounter | null {
    const copy = structuredClone(run)
    const clock = new Clock(copy)
    const departure = { op: 'burn', prograde: ideal.deltaV, delay } as const
    const coast = { op: 'advance', seconds: ideal.flightTime * 1.4, until: 'soi' } as const
    burn(clock, departure)
    if (clock.f.status !== 'flying') return null
    clock.advance(coast)
    if (clock.f.body !== id) return null
    const o = elements(clock.f, dest)
    if (o.toPeriapsis === null) return null
    return { actions: [departure, coast], periapsis: o.periapsis, inclination: o.inclination,
      toPeriapsis: o.toPeriapsis, entryTime: clock.f.t }
  }
  let previous: Encounter | null = null
  const cost = (e: Encounter) => Math.abs(e.periapsis - periapsis) + (e.periapsis < dest.atmosphere ? dest.radius : 0)
  for (let i = -12; i <= 12; i++) {
    const delay = center + window * i / 6
    const hit = trial(delay)
    if (hit && (!advice.suggestion || cost(hit) < cost(advice.suggestion))) advice.suggestion = hit
    if (hit && previous && (previous.periapsis - periapsis) * (hit.periapsis - periapsis) <= 0) {
      let low = delay - window/6, high = delay
      for (let n = 0; n < 18; n++) {
        const mid = .5 * (low + high)
        const candidate = trial(mid)
        if (!candidate) break
        if (!advice.suggestion || cost(candidate) < cost(advice.suggestion)) advice.suggestion = candidate
        if (Math.abs(candidate.periapsis - periapsis) < 10) break
        if ((candidate.periapsis - periapsis) * (previous.periapsis - periapsis) > 0) low = mid
        else high = mid
      }
      break
    }
    previous = hit
  }
  return advice
}
