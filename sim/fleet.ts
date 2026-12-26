import { terrainHeight } from './environment.ts'
import { event, mass } from './flight.ts'
import type { FleetView, FrontierAction, Probe } from './frontier.ts'
import { add, clamp, cross, dot, G0, norm, scale, sub, unit } from './math.ts'
import type { Run } from './missions.ts'
import { bodies, coastLimit, patch, propagate } from './orbit.ts'
import type { Flight, Station } from './types.ts'

// Wet mass includes all propellant. The tanker's maneuvering system draws
// from the same tank as its transfer port; surveyors carry extra trim fuel.
const hardware = {
  relay: { mass: 250, fuel: 35 },
  surveyor: { mass: 300, fuel: 90 },
  tanker: { mass: 1200, fuel: 900 },
}
const exhaust = 220 * G0
const commissioning = 60

function remainingPayload(run: Run) {
  let kg = run.flight.design.payload
  // Pre-existing targets were never in the bay. Recovered hardware comes
  // back as cargo, not as a fresh deployment kit or replenished propellant.
  for (const p of run.frontier!.fleet.probes) {
    if (p.deployedAt >= 0 && p.carrier === run.universe?.active.id) kg -= hardware[p.kind].mass
  }
  return kg
}

function active(run: Run, id: string) {
  const p = run.frontier!.fleet.probes.find(p => p.id === id)
  if (p?.status !== 'orbiting') throw new Error(`No active probe with id ${id}`)
  return p
}

function relative(f: Flight, p: Probe): Station | null {
  if (p.body !== f.body) return null
  return { name: p.id, r: p.r, v: p.v, distance: norm(sub(p.r, f.r)), relativeSpeed: norm(sub(p.v, f.v)) }
}

export function probeStation(run: Run): Station | null {
  const id = run.frontier?.fleet.target
  return id ? relative(run.flight, active(run, id)) : null
}

function serviceable(f: Flight, p: Probe, fix: Station | null) {
  return f.t - p.deployedAt >= commissioning && fix !== null && fix.distance <= 10 && fix.relativeSpeed <= 1
}

export function fleetView(run: Run): FleetView {
  const fleet = run.frontier!.fleet, f = run.flight
  const p = fleet.target ? active(run, fleet.target) : null
  const fix = p && relative(f, p)
  return { ...fleet, remainingPayload: remainingPayload(run), separation: run.docked ? 0 : fix?.distance ?? null,
    inServiceRange: run.docked || (p !== null && serviceable(f, p, fix)) }
}

function lost(p: Probe) {
  const b = bodies[p.body], r = norm(p.r), h = r - b.radius
  if (b.atmosphere) return h <= b.atmosphere
  return h <= 5100 && h <= terrainHeight(b, p.r, p.t, r)
}

export function tickFleet(run: Run): void {
  const fleet = run.frontier?.fleet, f = run.flight
  if (!fleet?.probes.length) return
  // The carrier can warp across an entire probe orbit. Stop each independent
  // conic at its own SOI/atmosphere/terrain shell, not the carrier's stops.
  let budget = 100_000
  for (const p of fleet.probes) {
    if (p.status !== 'orbiting') continue
    while (p.t < f.t) {
      if (--budget < 0) throw new Error('Probe coast step budget exceeded. Split the advance into shorter intervals.')
      const remaining = f.t - p.t
      const dt = remaining <= .1 ? remaining : Math.min(remaining, coastLimit(p, 5100))
      const next = propagate(p, bodies[p.body].mu, dt)
      p.r = next.r
      p.v = next.v
      p.t = dt === remaining ? f.t : p.t + dt
      if (patch(p)) event(f, `${p.id} · entered ${bodies[p.body].name} gravity`)
      if (lost(p)) {
        p.status = 'lost'
        if (fleet.target === p.id) fleet.target = null
        event(f, `${p.id} lost · ${bodies[p.body].name} ${bodies[p.body].atmosphere ? 'atmospheric entry' : 'impact'}`)
        break
      }
    }
  }
}

function reserve(kg: number, fuel: number) {
  return exhaust * Math.log1p(fuel / (kg - fuel))
}

function withdraw(p: Probe, kg: number) {
  p.mass -= kg
  p.fuel -= kg
  p.deltaV = reserve(p.mass, p.fuel)
}

function deploy(run: Run, kind: Probe['kind'], speed = 1) {
  const f = run.flight, fleet = run.frontier!.fleet, b = bodies[f.body]
  if (f.status !== 'flying' || norm(f.r) <= b.radius + b.atmosphere) throw new Error('Deploy probes in vacuum flight')
  if (fleet.probes.length >= 8) throw new Error('Fleet limit: eight probes including lost and recovered vehicles')
  const kit = hardware[kind]
  if (remainingPayload(run) < kit.mass) throw new Error(`Insufficient payload: ${kind} requires ${kit.mass} kg`)
  // The spring sets relative speed, not inertial speed. Account for recoil.
  const separation = scale(f.axis, speed)
  f.v = sub(f.v, scale(separation, kit.mass / mass(f)))
  f.env!.released += kit.mass
  const id = `${kind}-${++fleet.deployed}`
  fleet.probes.push({ ...kit, kind, id, carrier: run.universe?.active.id, r: [...f.r], v: add(f.v, separation), body: f.body, t: f.t,
    deployedAt: f.t, status: 'orbiting', deltaV: reserve(kit.mass, kit.fuel) })
  event(f, `Deployed ${id} · ${speed} m/s separation`)
}

function trimProbe(run: Run, a: Extract<FrontierAction, { op: 'trimProbe' }>) {
  const f = run.flight, p = active(run, a.id)
  if (p.body !== f.body) throw new Error('Probe trim requires the same gravity frame')
  const ray = sub(p.r, f.r), d2 = dot(ray, ray)
  if (d2) {
    const closest = add(f.r, scale(ray, clamp(-dot(f.r, ray) / d2, 0, 1)))
    if (norm(closest) < bodies[p.body].radius - .01) throw new Error('Probe below horizon: direct line of sight required')
  }
  const { radial = 0, normal = 0, prograde } = a
  const dv = Math.hypot(radial, normal, prograde)
  if (!dv) throw new Error('Specify nonzero probe delta-v')
  if (dv > p.deltaV) throw new Error(`Trim exceeds ${p.id} remaining delta-v (${p.deltaV.toFixed(3)} m/s)`)
  const up = unit(p.r), pole = unit(cross(p.r, p.v))
  if ((normal || prograde) && !dot(pole, pole)) throw new Error('Only radial trim is defined on a radial trajectory')
  p.v = add(p.v, add(scale(up, radial), add(scale(cross(pole, up), prograde), scale(pole, normal))))
  withdraw(p, dv === p.deltaV ? p.fuel : Math.min(p.fuel, -p.mass * Math.expm1(-dv / exhaust)))
  event(f, `${p.id} trim · ${dv.toFixed(2)} m/s`)
}

function serviceTarget(run: Run) {
  const f = run.flight, id = run.frontier!.fleet.target
  if (!id) throw new Error('Select a probe target first')
  const p = active(run, id)
  if (!serviceable(f, p, relative(f, p))) {
    throw new Error(`Service requires ${commissioning} s after deployment, within 10 m at relative velocity ≤1 m/s`)
  }
  return p
}

// Inelastic capture of a complete spacecraft or just the propellant mass.
function receive(f: Flight, p: Probe, kg: number) {
  f.v = add(f.v, scale(sub(p.v, f.v), kg / (mass(f) + kg)))
}

export function fleetAction(run: Run, a: FrontierAction): void {
  const f = run.flight, fleet = run.frontier!.fleet
  switch (a.op) {
    case 'deploy': return deploy(run, a.kind, a.separation)
    case 'target':
      if (a.id !== null) active(run, a.id)
      fleet.target = a.id
      event(f, a.id ? `Tracking ${a.id}` : 'Probe target cleared')
      return
    case 'trimProbe': return trimProbe(run, a)
    case 'recover': {
      const p = serviceTarget(run)
      receive(f, p, p.mass)
      f.env!.released -= p.mass
      p.status = 'recovered'
      fleet.target = null
      event(f, `Recovered ${p.id} · ${p.mass.toFixed(1)} kg`)
      return
    }
    case 'refuel': {
      const tank = f.stages[0]
      if (!tank) throw new Error('No active stage to refuel')
      if (a.kg > tank.capacity - tank.fuel) throw new Error('Transfer exceeds active stage free capacity')
      const p = run.docked ? null : serviceTarget(run)
      if (p && p.kind !== 'tanker') throw new Error('Refuel from a tanker or docked Waystation')
      if (a.kg > (p?.fuel ?? fleet.stationFuel)) throw new Error('Insufficient source propellant')
      if (p) {
        receive(f, p, a.kg)
        withdraw(p, a.kg)
      } else fleet.stationFuel -= a.kg
      tank.fuel += a.kg
      fleet.transferred += a.kg
      event(f, `${p?.id ?? 'Waystation'} · ${a.kg} kg transferred`)
      return
    }
    default: throw new Error(`Not a fleet operation: ${a.op}`)
  }
}
