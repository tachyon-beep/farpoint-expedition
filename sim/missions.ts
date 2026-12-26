import { createFlight, engines, event, tanks, telemetry } from './flight.ts'
import type { Program } from './program.ts'
import { campaigns, darkGoal, initializeProgram, programDesigns } from './campaigns.ts'
import { programView, shipStation } from './universe.ts'
import { radioStart, type Radio } from './avionics.ts'
import { frontierContracts, parkingOrbit, vehicleCost, vehicles, type Contract, type Rule } from './contracts.ts'
import { fleetView, probeStation } from './fleet.ts'
import { initialPower, powerView } from './operations.ts'
import { weather } from './environment.ts'
import { siteFix } from './navigation.ts'
import type { Fleet, Operations, Site } from './frontier.ts'
import { DEG, add, dot, norm, scale, sub, unit } from './math.ts'
import { bodies, elements, ephemeris } from './orbit.ts'
import type { Catalog, Design, Flight, Orbit, State, Station, Vec, View } from './types.ts'

// Ephemeral quantities (orbits, score, target position) are never cached in a save.
export interface Run {
  universe?: Program
  radio?: Radio
  frontier?: {
    power: Operations; fleet: Fleet; site: Site | null; deadline: number | null
    budget: number | null; cost: number; failure: string | null
    imaged: boolean; sunlitDownlink: boolean; relayed: boolean; landedOnSite: boolean; lifted: boolean
  }
  id: string
  revision: number
  scenario: string
  seed: number
  assists: boolean
  flight: Flight
  milestones: boolean[]
  samples: string[]
  sent: string[]
  docked: boolean
  calls: number
}

const space: Rule = ['Climb above the 80 km atmosphere', ({ flight: f }) => f.body === 'haven' && f.maxAltitude >= 80_000]
const returnHome: Rule = ['Touch down safely on Haven', ({ flight: f }) => f.body === 'haven' && f.status === 'landed']
const enter = (id: string): Rule => [`Enter ${bodies[id].name}’s sphere of influence`, ({ flight: f }) => f.body === id]
const safeOrbit = (o: Orbit, lo: number, hi: number) => o.periapsis >= lo && o.apoapsis !== null && o.apoapsis <= hi
const landLune: Rule = ['Land intact on Lune', ({ flight: f }) => f.body === 'lune' && f.status === 'landed']
const luneSample: Rule = ['Collect a Lune surface sample', r => r.samples.includes('lune')]
const contracts: Contract[] = [
  {
    id: 'orbit', name: 'First light', start: 'Haven launchpad', design: 'pioneer',
    brief: 'Lift off and establish a low orbit around Haven. Both apsides must lie between 90 and 200 km.',
    rules: [space, ['Reach orbital speed (2.4 km/s)', ({ flight: f }) => f.body === 'haven' && norm(f.v) >= 2400],
      ['Hold a 90–200 km orbit', ({ flight: f }, o) => f.body === 'haven' && safeOrbit(o, 90_000, 200_000)]],
  }, {
    id: 'recovery', name: 'There and back', start: 'Haven launchpad', design: 'pioneer',
    brief: 'Fly a suborbital sounding mission and recover the capsule. Jettison the stack and arm chutes for entry.',
    rules: [space, returnHome],
  }, {
    id: 'academy', name: 'High tide', start: parkingOrbit, design: 'skiff',
    brief: 'Raise a circular parking orbit to 200 km (±10 km). Use two burns separated by a coast.',
    rules: [['Raise apoapsis to at least 190 km', (_, o) => o.apoapsis !== null && o.apoapsis >= 190_000],
      ['Both apsides within 190–210 km', ({ flight: f }, o) => f.body === 'haven' && safeOrbit(o, 190_000, 210_000)]],
  }, {
    id: 'entry', name: 'Homeward', start: parkingOrbit, design: 'skiff',
    brief: 'Deorbit and recover intact. Protect the capsule through peak heating and deploy parachutes.',
    rules: [['Descend into the atmosphere', ({ flight: f }) => f.body === 'haven' && norm(f.r) < bodies.haven.radius + 80_000], returnHome],
  }, {
    id: 'polar', name: 'Meridian', start: 'Haven launchpad', design: 'pioneer',
    brief: 'Launch a polar cartography mission. Account for eastward pad velocity.',
    rules: [space, ['Reach 85–95° inclination in a 100–350 km orbit', ({ flight: f }, o) => f.body === 'haven' && safeOrbit(o, 100_000, 350_000) && Math.abs(o.inclination - 90) <= 5]],
  }, {
    id: 'relay', name: 'Fixed star', start: parkingOrbit, design: 'skiff',
    brief: 'Place a relay in synchronous equatorial orbit around Haven. Match the 28,800 second day.',
    rules: [['Raise apoapsis above 4,000 km', (_, o) => (o.apoapsis ?? 0) > 4e6],
      ['Period ±1%, eccentricity <0.01, inclination <1°', ({ flight: f }, o) => f.body === 'haven' && Math.abs((o.period ?? 0) / bodies.haven.rotation - 1) < .01 && o.eccentricity < .01 && o.inclination < 1]],
  }, {
    id: 'rendezvous', name: 'Close quarters', start: parkingOrbit, design: 'skiff',
    brief: 'Approach Waystation, a co-orbiting depot ahead of you. Match velocity before capturing the docking ring.',
    rules: [['Approach within 50 m', r => (station(r)?.distance ?? Infinity) <= 50], ['Dock within 10 m at ≤1 m/s', r => r.docked]],
  }, {
    id: 'moonshot', name: 'Silver arc', start: parkingOrbit, design: 'skiff',
    brief: 'Time an injection to Lune, cross the gravity boundary and capture into a stable low orbit.',
    rules: [enter('lune'), ['Capture with both apsides at 10–150 km', ({ flight: f }, o) => f.body === 'lune' && safeOrbit(o, 10_000, 150_000)]],
  }, {
    id: 'descent', name: 'Dustfall', start: '12 km above Lune', design: 'skiff',
    brief: 'Brake to a soft landing, sample the surface and radio results to Haven.',
    rules: [landLune, luneSample, ['Transmit sample data to Haven', r => r.sent.includes('lune')]],
  }, {
    id: 'odyssey', name: 'Long way home', start: 'Haven launchpad', design: 'voyager',
    brief: 'Launch, land on Lune, collect rock, then return the sample safely to Haven.',
    rules: [space, enter('lune'), landLune, luneSample, returnHome],
  }, {
    id: 'vesper', name: 'Violet frontier', start: parkingOrbit, design: 'voyager',
    brief: 'Escape Haven, intercept Vesper around Sol and establish a bound orbit above its atmosphere.',
    rules: [enter('sol'), enter('vesper'), ['Stable Vesper orbit', ({ flight: f }, o) => f.body === 'vesper' && safeOrbit(o, bodies.vesper.atmosphere, bodies.vesper.soi - bodies.vesper.radius)]],
  },
  ...frontierContracts,
  ...campaigns,
]

export const catalog: Catalog = {
  scenarios: contracts.map(({ rules, ...scenario }) => scenario), bodies, designs: { ...vehicles, ...programDesigns }, engines, tanks,
}

function contract(id: string) {
  const result = contracts.find(c => c.id === id)
  if (!result) throw new Error(`Unknown scenario: ${id}`)
  return result
}

function circle(radius: number, angle: number, mu: number): State {
  const x = Math.cos(angle), y = Math.sin(angle)
  return { r: [x * radius, y * radius, 0], v: scale([-y, x, 0], Math.sqrt(mu / radius)) }
}

// Deterministic phase variation; seed zero gives the baseline start.
function phase(seed: number) {
  return ((Math.imul(seed, 2654435761) >>> 0) / 2**32) * 2 * Math.PI
}

// Vary time to the ascending node, not ground-track reachability. The site
// rotates east under that node, so even seeded trials get a pass in orbit one.
function mappingOrbit(f: Flight, angle: number, site: Site) {
  const b = bodies.haven, radius = b.radius + 120_000, speed = Math.sqrt(b.mu / radius)
  const u = -(Math.PI/2 + angle) % (2*Math.PI)
  const node = site.lon * DEG - u * radius / speed * 2*Math.PI / b.rotation
  const x: Vec = [Math.cos(node), Math.sin(node), 0]
  const y: Vec = [-Math.sin(node) * Math.cos(30*DEG), Math.cos(node) * Math.cos(30*DEG), Math.sin(30*DEG)]
  f.r = add(scale(x, radius * Math.cos(u)), scale(y, radius * Math.sin(u)))
  f.v = add(scale(x, -speed * Math.sin(u)), scale(y, speed * Math.cos(u)))
}

export function start(id: string, scenario: string, design?: Design, assists = true, seed = 0, frontier = false, payloads?: Design[]): Run {
  const c = contract(scenario)
  const spec = design ?? catalog.designs[c.design]
  if (!c.program && (spec.build || payloads?.length)) throw new Error('Select a Program campaign to fly modular vehicles')
  const f = createFlight(c.program ? { ...spec, build:spec.build ?? {} } : spec)
  const angle = phase(seed)
  if (scenario === 'descent' || scenario === 'highlands') {
    f.body = 'lune'
    const dir = (bodies.lune.phase + 180) * DEG + (scenario === 'highlands' ? .008 : .4) * Math.sin(angle)
    const up: Vec = [Math.cos(dir), Math.sin(dir), 0]
    f.r = scale(up, bodies.lune.radius + 12_000)
    f.v = add(scale(up, -95), scale([-up[1], up[0], 0], 125 + 25 * Math.sin(angle)))
    f.axis = up
    f.status = 'flying'
  } else if (scenario === 'farside') {
    f.body = 'lune'
    Object.assign(f, circle(bodies.lune.radius + 90_000, bodies.lune.phase * DEG + angle, bodies.lune.mu))
    f.axis = unit(f.v)
    f.status = 'flying'
  } else if (c.start === parkingOrbit || scenario === 'mapper') {
    if (scenario === 'mapper') mappingOrbit(f, angle, c.site!)
    else Object.assign(f, circle(bodies.haven.radius + 120_000, angle, bodies.haven.mu))
    f.axis = unit(f.v)
    f.status = 'flying'
  } else if (seed) {
    f.axis = [Math.cos(angle), Math.sin(angle), 0]
    f.r = scale(f.axis, bodies.haven.radius)
    f.v = scale([-f.axis[1], f.axis[0], 0], bodies.haven.radius * 2 * Math.PI / bodies.haven.rotation)
  }
  f.maxAltitude = norm(f.r) - bodies[f.body].radius
  f.events = []
  event(f, `${c.name} · ${c.start}`)
  const run: Run = { id, scenario, revision: 0, calls: 0, assists, seed, flight: f, samples: [], sent: [], docked: false, milestones: c.rules.map(() => false) }
  if (frontier || c.frontier) {
    const cost = vehicleCost(f.design)
    if (c.budget && cost > c.budget) throw new Error(`Vehicle costs ${cost} credits; limit ${c.budget}`)
    const required = scenario === 'procurement' ? 300 : scenario === 'constellation' ? 750 : scenario === 'farside' ? 250 : 0
    if (f.design.payload < required) throw new Error(`This contract requires at least ${required} kg of payload`)
    f.env = { seed, brake: false, lift: 0, bank: 0, gear: f.design.legs, damaged: false, maxMach: 0, maxLoad: 0, released: 0 }
    const fleet: Fleet = { probes: [], target: null, stationFuel: 4000, transferred: 0, deployed: 0 }
    const power = initialPower()
    if (scenario === 'depot') f.stages[0].fuel = 25
    if (scenario === 'sunrise') power.charge = 16
    if (scenario === 'salvage') {
      const radius = bodies.haven.radius + 120_000
      const offset = (250 + 150*Math.sin(angle)) / radius
      fleet.probes.push({ ...circle(radius, angle + offset, bodies.haven.mu), id: 'relic', kind: 'surveyor',
        t: 0, deployedAt: -3600, body: 'haven', status: 'orbiting', mass: 210, fuel: 0, deltaV: 0 })
      fleet.target = 'relic'
    }
    run.frontier = { power, fleet, cost, deadline: c.deadline ?? null, budget: c.budget ?? null, site: c.site ?? null, failure: null,
      imaged: false, sunlitDownlink: false, relayed: false, landedOnSite: false, lifted: false }
    if (c.program) {
      initializeProgram(run, payloads ?? c.payloads?.map(id => catalog.designs[id]) ?? [])
      if (scenario === 'darkstar') run.radio = radioStart(run)
    }
    event(f, `${c.program ? 'Program' : 'Frontier'} · ${run.frontier.cost} credits${c.deadline ? ` · deadline T+${c.deadline}s` : ''}`)
  }
  return run
}

export function station(run: Run): Station | null {
  const f = run.flight
  if (run.frontier?.fleet.target) return probeStation(run)
  if (run.universe) return shipStation(run)
  if ((run.scenario !== 'rendezvous' && run.scenario !== 'depot') || f.body !== 'haven') return null
  const radius = bodies.haven.radius + 120_000
  const lead = 250 + 150 * Math.sin(phase(run.seed))
  const orbit = circle(radius, phase(run.seed) + lead / radius + f.t * Math.sqrt(bodies.haven.mu / radius**3), bodies.haven.mu)
  return { ...orbit, name: 'Waystation', distance: norm(sub(orbit.r, f.r)), relativeSpeed: norm(sub(orbit.v, f.v)) }
}

export function linkAvailable(f: Flight): boolean {
  if (f.body === 'haven') return true
  // Parent-centred radio ray from the spacecraft to Haven. Check local horizon occultation.
  function solarPosition(id: string): Vec {
    const p = bodies[id].parent
    return p ? add(solarPosition(p), ephemeris(id, f.t).r) : [0, 0, 0]
  }
  const ray = unit(sub(sub(solarPosition('haven'), solarPosition(f.body)), f.r))
  return norm(add(f.r, scale(ray, Math.max(0, -dot(f.r, ray))))) >= bodies[f.body].radius - .01
}

// Milestones latch in order, including inside a batch or a long coast. A crash always fails the flight.
export function assess(run: Run) {
  const f = run.flight
  if (run.universe) {
    const u = run.universe
    const fatal = [u.active, ...u.others.map(s=>s.ship)].some(s=>s.lost.length)
    if (fatal && run.scenario !== 'program') run.frontier!.failure = 'Crew lost'
    if (f.status === 'destroyed' && run.scenario === 'darkstar') run.frontier!.failure = 'Signal lost permanently'
    if (u.losses.includes('v1') && ['outpost','lifeline','pilgrimage'].includes(run.scenario) && run.milestones.includes(false)) run.frontier!.failure = 'Primary ship lost'
  }
  if (f.status === 'destroyed') return
  let next = run.milestones.indexOf(false)
  const x = run.frontier
  if (next < 0 || x?.failure) return
  if (x) {
    if (run.scenario === 'sunrise' && x.power.brownouts) x.failure = 'Power lost during the eclipse experiment'
    if (run.scenario === 'salvage' && x.fleet.probes[0].status === 'lost') x.failure = 'Surveyor destroyed before recovery'
    if (run.scenario === 'aeronaut' && f.env!.damaged) x.failure = 'Control surfaces damaged'
    if (x.failure) return
    if (f.status === 'landed' && x.site) {
      const fix = siteFix(f, x.site)
      if (fix && fix.distance <= fix.radius) x.landedOnSite = true
    }
    if (!x.lifted && f.env!.lift > 0 && norm(f.r) < bodies[f.body].radius + bodies[f.body].atmosphere && weather(f).mach >= 2) x.lifted = true
  }
  const rules = contract(run.scenario).rules
  const orbit = elements(f, bodies[f.body])
  while (next < rules.length && rules[next][1](run, orbit)) {
    run.milestones[next] = true
    event(f, `Objective met · ${rules[next][0]}`)
    next++
  }
  if (x?.deadline && f.t >= x.deadline && next < rules.length) x.failure = 'Mission deadline exceeded'
}

export function view(run: Run): View {
  const c = contract(run.scenario)
  const goals = c.rules.map(([text], i) => ({ text, achieved: run.milestones[i] }))
  const x = run.frontier
  const failed = (!run.universe && run.flight.status === 'destroyed') || !!x?.failure
  const brief = run.radio ? `${c.brief} Target ${darkGoal(run.seed)} m ±4500 m (apoapsis and periapsis, above sea level).` : c.brief
  const complete = run.milestones.every(Boolean)
  return {
    id: run.id, revision: run.revision, calls: run.calls, assists: run.assists,
    universe: run.universe && programView(run),
    frontier: x ? { weather: weather(run.flight), power: powerView(run), fleet: fleetView(run), site: siteFix(run.flight, x.site),
      cost: x.cost, budget: x.budget, deadline: x.deadline, failure: x.failure } : undefined,
    flight: run.flight, telemetry: telemetry(run.flight), station: station(run), docked: run.docked, samples: run.samples,
    mission: { id: c.id, name: c.name, brief, goals },
    outcome: failed ? 'failed' : complete ? 'success' : 'active',
    score: failed ? 0 : Math.round(100 * run.milestones.filter(Boolean).length / goals.length),
  }
}
