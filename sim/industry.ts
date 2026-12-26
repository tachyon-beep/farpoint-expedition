import { FlightStop } from './clock.ts'
import { biome, elevation, groundVelocity, slopeAt, spin } from './environment.ts'
import { event, mass } from './flight.ts'
import { DEG } from './math.ts'
import { plantMass } from './plant.ts'
import { surfaceFactor } from './precision.ts'
import type { Run } from './missions.ts'
import { bodies } from './orbit.ts'
import { count, storesMass, type Manifest, type ModuleKind, type OreSite, type SurfaceAction } from './program.ts'
import type { Flight } from './types.ts'

const TAU = 2 * Math.PI
const epsilon = 1e-9 // kg, at capacity boundaries

type Point = Pick<OreSite, 'lat' | 'lon'>
type Cell = Point & { body: string }
// Mission control can finish a single previously metered interval on the
// shared clock. The cockpit runs the same intervals synchronously.
type Advance = ((seconds: number) => void) | 'prepaid'

function position(f: Flight): Point {
  const [x, y, z] = f.r
  return { lat: Math.atan2(z, Math.hypot(x, y)) / DEG,
    lon: (Math.atan2(y, x) - (spin(bodies[f.body]) * f.t) % TAU) / DEG }
}

// Equal-width (~1 km) bands with a variable number of claims around each
// parallel. The date line runs through a cell, and each pole has one claim.
function claim(f: Flight): Cell {
  const p = position(f), r = bodies[f.body].radius
  const rows = Math.round(Math.PI * r / 2000)
  const lat = Math.round(p.lat * rows / 90) * 90 / rows
  const columns = Math.max(1, 2 * Math.round(Math.PI * r * Math.cos(lat * DEG) / 1000))
  const index = Math.round(p.lon * columns / 360)
  const lon = ((index % columns + columns) % columns) * 360 / columns
  return { body: f.body, lat, lon: lon >= 180 ? lon - 360 : lon }
}

function lookup(sites: OreSite[], cell: Cell) {
  return sites.find(s => s.body === cell.body && s.lat === cell.lat && s.lon === cell.lon)
}

export function surveyedSite(f: Flight, s: Manifest): OreSite | undefined {
  return lookup(s.surveyed, claim(f))
}

// Veins follow broad rock strata intersected by shorter folds. Grade is
// ore per kg of excavated rock, not propellant per kg of stored ore: hopper
// contents can be mixed and transferred without changing the reactor yield.
function deposit(cell: Cell): OreSite {
  const { body, lat, lon } = cell, r = bodies[body].radius
  const belt = r * Math.cos(lat * DEG), z = r * Math.sin(lat * DEG)
  const x = belt * Math.cos(lon * DEG), y = belt * Math.sin(lon * DEG)
  const strata = Math.sin((x + y - z) / 4200 + elevation(body, lat, lon) / 350)
  const fold = Math.cos((x - y + 2*z) / 850)
  const grade = Math.round(50 + 15*strata + 10*fold) / 100
  const remaining = 160 + Math.round(180 * grade + 65 * (1 + Math.sin((x - z) / 1600)))
  return { ...cell, grade, remaining }
}

function working(f: Flight, kind: ModuleKind) {
  const n = count(f, kind)
  if (!n) throw new Error(`Requires working ${kind} equipment`)
  return n
}

// A started batch draws its energy up front. Only completed batches award
// output; physical stops retain previous work and the clock's own side effects.
function meter(run: Run, advance: Advance, seconds: number, wh: number, started = false) {
  const f = run.flight, p = run.frontier!.power
  if (advance === 'prepaid') return
  if (p.outage || p.charge <= wh) {
    const why = `Insufficient charge · need more than ${wh.toFixed(2)} Wh for next interval`
    if (started) throw new FlightStop(why)
    throw new Error(why)
  }
  const end = f.t + seconds, trips = p.brownouts
  p.charge -= wh
  advance(seconds)
  if (p.brownouts !== trips || p.outage) throw new FlightStop('Surface operation interrupted by power loss')
  if (f.status === 'destroyed' || f.t < end - 1e-6) throw new FlightStop('Surface operation interrupted')
}

function prospect(run: Run, advance: Advance) {
  const f = run.flight, u = run.universe!
  if (f.status === 'flying') working(f, 'lab')
  const cell = claim(f) // image nadir at exposure, not at the end of processing
  meter(run, advance, 5, 5)
  let site = lookup(u.sites, cell)
  if (!site) {
    site = deposit(cell)
    u.sites.push(site)
  }
  const log = u.active.surveyed, prior = lookup(log, cell)
  if (prior) log.splice(log.indexOf(prior), 1)
  log.push({ ...site })
  event(f, `Prospect · ${site.body} ${site.lat.toFixed(4)}°, ${site.lon.toFixed(4)}° · ${(100*site.grade).toFixed(0)}% grade · ${site.remaining.toFixed(1)} kg ore left`)
}

function cargo(run: Run) {
  run.flight.rig!.cargo = storesMass(run.universe!.active, run.samples) + plantMass(run.flight)
}

function mine(run: Run, advance: Advance, kg: number) {
  const f = run.flight, u = run.universe!, ship = u.active
  working(f, 'drill')
  const capacity = 500 * working(f, 'hopper')
  if (ship.ore + kg > capacity + epsilon) throw new Error(`Hopper space ${(capacity - ship.ore).toFixed(2)} kg`)
  const site = surveyedSite(f, ship)
  if (!site) throw new Error('Prospect this terrain cell before mining')
  const source = lookup(u.sites, site)!
  if (kg > source.remaining + epsilon) throw new Error(`Deposit has ${source.remaining.toFixed(2)} kg left · drive to a new cell and prospect`)
  // Survey records are snapshots, not shared object references across saves.
  const records = [site]
  for (const other of u.others) {
    const known = lookup(other.ship.surveyed, site)
    if (known) records.push(known)
  }
  const { remaining, grade } = source, { ore, mined } = ship
  for (let done = 0; done < kg;) {
    const next = Math.min(kg, done + 10), rock = (next - done) / grade
    meter(run, advance, rock, .5 * rock, done > 0)
    source.remaining = Math.max(0, remaining - next)
    for (const record of records) record.remaining = source.remaining
    ship.ore = Math.min(capacity, ore + next)
    ship.mined = mined + next
    cargo(run)
    done = next
  }
  event(f, `Mined ${kg} kg ore · ${source.remaining.toFixed(2)} kg left in claim`)
}

function refine(run: Run, advance: Advance, kg: number) {
  const f = run.flight, ship = run.universe!.active, tank = f.stages[0]
  working(f, 'refinery')
  if (!tank || tank.fuel + kg > tank.capacity + epsilon) throw new Error('Insufficient active stage tank space')
  if (2*kg > ship.ore + epsilon) throw new Error(`Refining ${kg} kg propellant requires ${2*kg} kg ore`)
  const { ore, made } = ship, { fuel } = tank
  for (let done = 0; done < kg;) {
    const next = Math.min(kg, done + 5)
    meter(run, advance, 5 * (next - done), 5 * (next - done), done > 0)
    ship.ore = Math.max(0, ore - 2*next)
    ship.made = made + next
    tank.fuel = Math.min(tank.capacity, fuel + next)
    cargo(run)
    done = next
  }
  event(f, `Refined ${2*kg} kg ore · ${kg} kg to active tank · ${kg} kg tailings discarded`)
}

function traverse(run: Run, advance: Advance, a: Extract<SurfaceAction, { op: 'drive' | 'eva' }>) {
  const f = run.flight, u = run.universe!, ship = u.active, b = bodies[f.body]
  if (a.op === 'drive') {
    working(f, 'wheels')
    if (u.links.some(pair => pair.includes(ship.id))) throw new Error('Release linked vehicles before driving')
  } else if (!ship.crew.includes(a.crew)) throw new Error(`${a.crew} is not aboard`)

  // Great circle in the frame of the starting meridian. Distance, like
  // siteFix, is ground track on the reference sphere. Resolve relief every 20 m.
  const origin = position(f), c = Math.cos(origin.lat * DEG), s = Math.sin(origin.lat * DEG)
  const north = Math.cos(a.heading * DEG), east = Math.sin(a.heading * DEG)
  const traction = a.op === 'drive' && f.precision ? surfaceFactor(f) : 1
  if (traction <= .05) throw new Error('Insufficient ground bearing for traction')
  const limit = a.op === 'drive' ? 30 * traction : 40, driven = ship.driven
  let lat = origin.lat, lon = origin.lon, height = elevation(b.id, lat, lon)
  let slope = slopeAt(b, lat, lon), walkTime = 0
  for (let done = 0; done < a.meters;) {
    const next = Math.min(a.meters, done + 20), distance = next - done
    const cos = Math.cos(next / b.radius), sin = Math.sin(next / b.radius)
    const x = c*cos - s*sin*north, y = sin*east, z = s*cos + c*sin*north
    lat = Math.atan2(z, Math.hypot(x, y)) / DEG
    lon = (origin.lon + Math.atan2(y, x) / DEG + 900) % 360 - 180
    const h = elevation(b.id, lat, lon), rise = h - height, endSlope = slopeAt(b, lat, lon)
    const steepest = Math.max(slope, endSlope, Math.atan2(Math.abs(rise), distance) / DEG)
    if (steepest > limit) {
      const why = `Slope ${steepest.toFixed(1)}° exceeds ${limit}° limit at ${done} m · change course`
      if (a.op === 'drive' && done) throw new FlightStop(why)
      throw new Error(why)
    }
    const path = Math.hypot(distance, rise)
    if (a.op === 'drive') {
      const seconds = (path + 2 * Math.abs(rise)) / (5 * traction)
      // 4% rolling resistance, no regeneration downhill, 70% drive efficiency.
      const weight = mass(f) * b.mu / ((b.radius + height) * (b.radius + h))
      const wh = (weight * (.04 * path / traction + Math.max(0, rise)) / .7 + 250 * seconds) / 3600
      meter(run, advance, seconds, wh, done > 0)
      const r = b.radius + h, angle = lon * DEG + (spin(b) * f.t) % TAU
      const belt = r * Math.hypot(x, y)
      f.r = [belt * Math.cos(angle), belt * Math.sin(angle), r * z]
      f.v = groundVelocity(b, f.r)
      f.maxAltitude = Math.max(f.maxAltitude, h)
      ship.driven = driven + next
    } else walkTime += (path + 2 * Math.abs(rise)) / 1.2
    height = h
    slope = endSlope
    done = next
  }
  const destination = `${biome(b.id, lat, lon)} · ${lat.toFixed(4)}°, ${lon.toFixed(4)}°`
  if (a.op === 'drive') {
    event(f, `Drove ${a.meters} m · ${destination}`)
    return
  }

  // The parked craft rotates under the shared clock. The suit draws 36 W;
  // samples and mileage are credited only once their carrier walks back.
  const seconds = 2 * walkTime + 30
  meter(run, advance, seconds, seconds / 100)
  if (!ship.crew.includes(a.crew)) throw new FlightStop(`${a.crew} lost during EVA`)
  ship.walked += 2 * a.meters
  const sample = !run.samples.includes(b.id)
  if (sample) {
    run.samples.push(b.id)
    cargo(run)
  }
  event(f, `${a.crew} returned · ${2*a.meters} m EVA · ${destination}${sample ? ' · sample sealed' : ''}`)
}

export function surfaceAction(run: Run, a: SurfaceAction, advance: Advance): void {
  const f = run.flight
  if (!run.universe) throw new Error('Surface operations require a program campaign')
  if (f.status !== 'landed' && !(a.op === 'prospect' && f.status === 'flying')) throw new Error('Land before surface operations')
  if (f.body === 'sol' || f.body === 'brume') throw new Error('No solid surface to explore')
  if (f.controls.throttle) throw new Error('Cut throttle before surface operations')
  switch (a.op) {
    case 'prospect': return prospect(run, advance)
    case 'mine': return mine(run, advance, a.kg)
    case 'refine': return refine(run, advance, a.kg)
    case 'drive': case 'eva': return traverse(run, advance, a)
  }
}
