import { vehicleCost } from './contracts.ts'
import { balanceBerths } from './assembly.ts'
import { lifeSupport, plantMass } from './plant.ts'
import { exposure } from './precision.ts'
import { groundVelocity, spin } from './environment.ts'
import { createFlight, drift, event, mass, step } from './flight.ts'
import { add, norm, scale, sub } from './math.ts'
import type { Run } from './missions.ts'
import { advancePower, initialPower } from './operations.ts'
import { bodies, coastLimit, elements, patch } from './orbit.ts'
import { count, manifest, seats, storesMass, type Manifest, type Program, type ProgramAction, type ProgramView, type Stored, type Track } from './program.ts'
import { alignRig, engineFactor } from './rig.ts'
import type { Design, Flight, Station } from './types.ts'

const day = 86400
const maxShips = 16
export function vessels(r: Run): Stored[] {
  return [current(r), ...r.universe!.others]
}
export function current(r: Run): Stored {
  return { ship: r.universe!.active, flight: r.flight, power: r.frontier!.power, samples: r.samples, sent: r.sent }
}
function other(r: Run, id: string) {
  const s = r.universe!.others.find(s => s.ship.id === id)
  if (!s || s.flight.status === 'destroyed') throw new Error(`No other intact ship ${id}`)
  return s
}
function assign(r: Run, s: Stored) {
  r.flight = s.flight
  r.samples = s.samples
  r.sent = s.sent
  r.frontier!.power = s.power
  r.frontier!.fleet.target = null
  r.universe!.active = s.ship
  r.universe!.target = null
}
export function joined(u: Program, id: string) {
  const ids = new Set([id])
  for (const root of ids) for (const [a,b] of u.links) {
    if (a === root) ids.add(b)
    if (b === root) ids.add(a)
  }
  return ids
}
function freePorts(u: Program, s: Stored) {
  let open = count(s.flight, 'port')
  for (const pair of u.links) if (pair.includes(s.ship.id)) open--
  return open
}
function colocate(f: Flight, root: Flight) {
  if (f.precision) f.precision.ionWatts = 0
  f.r = [...root.r]; f.v = [...root.v]; f.t = root.t; f.body = root.body
  f.status = root.status
  f.maxAltitude = Math.max(f.maxAltitude, norm(f.r) - bodies[f.body].radius)
}
function refreshCargo(s: Stored) {
  s.flight.rig!.cargo = storesMass(s.ship, s.samples) + plantMass(s.flight)
}
// Only the root carries the compound mass. No object identity or back pointers
// survive a persisted revision; graph edges are stable vessel IDs.
export function balance(run: Run) {
  const u = run.universe!, all = vessels(run)
  for (const s of all) {
    refreshCargo(s)
    s.flight.rig!.attached = 0
  }
  if (u.links.length) {
    const visited = new Set<string>()
    for (const root of all) {
      if (visited.has(root.ship.id)) continue
      const ids = joined(u, root.ship.id)
      for (const s of all) if (s !== root && ids.has(s.ship.id)) {
        colocate(s.flight, root.flight)
        root.flight.rig!.attached += mass(s.flight)
        visited.add(s.ship.id)
      }
    }
  }
  if (run.flight.berth) balanceBerths(run)
}

function checkCrew(run: Run, design: Design) {
  const roster = new Set<string>()
  for (const m of [run.universe!.active, ...run.universe!.others.map(s => s.ship)]) {
    for (const name of m.crew) roster.add(name)
    for (const name of m.lost) roster.add(name)
  }
  for (const name of design.build?.crew ?? []) {
    if (roster.has(name)) throw new Error(`Crew member ${name} is already assigned`)
    roster.add(name)
  }
}

function outfit(f: Flight) {
  const p = initialPower(), b = f.design.build!
  if ((b.crew?.length ?? 0) > seats(f)) throw new Error('More crew than seats')
  if (new Set(b.crew).size !== (b.crew?.length ?? 0)) throw new Error('Duplicate crew name')
  if ((b.supplies ?? 0) > 500 + count(f, 'cabin')*1500) throw new Error('Insufficient stores capacity')
  p.charge = p.capacity += count(f, 'battery') * 1200
  alignRig(f)
  return p
}
function build(run: Run, design: Design) {
  const u = run.universe!, x = run.frontier!
  if (u.serial >= maxShips) throw new Error('Registry full: 16 commissioned craft per program')
  checkCrew(run, design)
  const f = createFlight({ ...design, build: design.build ?? {} })
  const cost = x.cost + vehicleCost(f.design)
  if (x.budget && cost > x.budget) throw new Error(`Procurement requires ${cost} total credits; cap ${x.budget}`)
  x.cost = cost
  f.t = run.flight.t
  const angle = spin(bodies.haven) * f.t
  f.axis = [Math.cos(angle), Math.sin(angle), 0]
  f.r = scale(f.axis, bodies.haven.radius)
  f.v = groundVelocity(bodies.haven, f.r)
  f.env = { seed: run.seed, brake: false, lift: 0, bank: 0, gear: false, damaged: false, maxMach: 0, maxLoad: 0, released: 0 }
  return { ship: manifest(`v${++u.serial}`, f), flight: f, power: outfit(f), samples: [], sent: [] } satisfies Stored
}
function carry(run: Run, payloads: Design[]) {
  const u = run.universe!
  if (payloads.length > freePorts(u, current(run))) throw new Error('Each carried ship needs an available port on the carrier')
  for (const d of payloads) {
    const s = build(run, d)
    if (!freePorts(u,s)) throw new Error('Fit a docking port on each carried ship')
    u.others.push(s)
    u.links.push([u.active.id, s.ship.id])
    event(run.flight, `Mated ${s.ship.id} · ${s.flight.design.name}`)
  }
  balance(run)
}
export function commission(run: Run, payloads: Design[]) {
  const f = run.flight, x = run.frontier!
  x.fleet.stationFuel = 0
  x.power = outfit(f)
  run.universe = { active: manifest('v1', f), others: [], target: null, links: [], sites: [], serial: 1,
    captures: 0, exchanged: 0, crewMoved: [], sampleMoves: [], launches: 1, losses: [], anomalies: 0, repairs: 0,
    stationSeconds: 0, fuelDelivered: 0, supplyDelivered: 0, data: [], landed: [], liftoffs: [], rejoined: false,
    orbitalSamples: [], launchesJoined: [] }
  carry(run, payloads)
}
export function launch(run: Run, design: Design, payloads: Design[] = []) {
  const u = run.universe!
  if (run.flight.controls.throttle) throw new Error('Cut throttle before leaving the vehicle')
  if (run.flight.status === 'pad' || u.others.some(s => s.flight.status === 'pad')) throw new Error('Launch pad occupied')
  const next = build(run, design)
  u.others.push(current(run))
  assign(run, next)
  u.launches++
  event(run.flight, `${next.ship.id} · ${design.name} on the Haven pad`)
  carry(run, payloads)
}
// Dispatch to a different onboard computer without interrupting another
// vehicle's flight. Manual cockpit control still requires a throttle cut.
export function focus(run: Run, id: string) {
  const u = run.universe!, s = other(run,id), last = current(run)
  u.others[u.others.indexOf(s)] = last
  assign(run,s)
  balance(run)
}
export function switchShip(run: Run, id: string) {
  if (run.flight.controls.throttle) throw new Error('Cut throttle before switching ships')
  const before = run.universe!.active.id
  focus(run,id)
  event(run.flight, `Control transferred · ${before} → ${id}`)
}
export function trackShip(run: Run, id: string | null) {
  if (id) other(run,id)
  run.universe!.target = id
  run.frontier!.fleet.target = null
  event(run.flight, id ? `Tracking ${id}` : 'Ship target cleared')
}
export function shipStation(run: Run): Station | null {
  const u = run.universe!, s = u.others.find(s => s.ship.id === u.target), f = run.flight
  if (!s || s.flight.status === 'destroyed' || s.flight.body !== f.body) return null
  const { r, v } = s.flight
  return { name: s.ship.id, r, v, distance: norm(sub(r,f.r)), relativeSpeed: norm(sub(v,f.v)) }
}
export function dockShip(run: Run) {
  const u = run.universe!, t = shipStation(run), a = current(run)
  if (!t || t.distance > 10 || t.relativeSpeed > 1) throw new Error('Select a vessel within 10 m at ≤1 m/s')
  const b = other(run,t.name), left = joined(u,a.ship.id), right = joined(u,b.ship.id)
  if (left.has(t.name)) throw new Error('Already in the same assembly')
  if (a.flight.status !== b.flight.status || a.flight.status === 'pad') throw new Error('Both craft must be in flight or both landed')
  if (freePorts(u,a) < 1 || freePorts(u,b) < 1) throw new Error('A free port is required on each craft')
  let incoming = 0
  for (const s of u.others) if (right.has(s.ship.id)) incoming += mass(s.flight) - s.flight.rig!.attached
  const fraction = incoming / (incoming + mass(run.flight))
  run.flight.v = add(run.flight.v, scale(sub(t.v,run.flight.v),fraction))
  run.flight.r = add(run.flight.r, scale(sub(t.r,run.flight.r),fraction))
  run.flight.controls.throttle = 0
  u.links.push([u.active.id,t.name]); u.captures++
  for (const epoch of [a.ship.launched,b.ship.launched]) if (!u.launchesJoined.includes(epoch)) u.launchesJoined.push(epoch)
  if (run.flight.body === 'lune' && run.flight.status === 'flying' && (a.samples.includes('lune') || b.samples.includes('lune'))) u.rejoined = true
  event(run.flight, `${u.active.id} ↔ ${t.name} · pressure seal confirmed`)
  balance(run)
}
export function release(run: Run, id: string) {
  const u = run.universe!, f = run.flight, peer = other(run,id)
  const index = u.links.findIndex(edge => edge.includes(u.active.id) && edge.includes(id))
  if (index < 0) throw new Error('Release an adjacent vessel')
  if (f.status === 'pad' || f.controls.throttle) throw new Error('Release after liftoff or landing with engines off')
  const total = mass(f)
  u.links.splice(index,1)
  balance(run)
  // Equal and opposite spring impulses along the docking axis.
  if (f.status === 'flying') {
    const dv = scale(f.axis, .25), departing = joined(u,id)
    f.v = sub(f.v,scale(dv,1-mass(f)/total))
    for (const s of u.others) if (departing.has(s.ship.id)) s.flight.v = add(f.v,dv)
  }
  trackShip(run,peer.ship.id)
  event(f, `${id} released · ${f.status === 'flying' ? '0.25 m/s' : 'ground disconnect'}`)
  balance(run)
}

export function exchange(run: Run, a: Extract<ProgramAction, {op:'move'}>) {
  const u = run.universe!, active = current(run), target = other(run,a.id)
  if (!joined(u,u.active.id).has(a.id)) throw new Error('Connect vessels before transferring resources')
  const src = a.take ? target : active, dst = a.take ? active : target
  const { amount = 0, name, resource } = a
  const title = `${src.ship.id} → ${dst.ship.id}`
  if (resource === 'crew') {
    if (!name || !src.ship.crew.includes(name)) throw new Error('Name a crew member aboard the source ship')
    if (dst.ship.crew.length >= seats(dst.flight)) throw new Error('No empty seat')
    src.ship.crew.splice(src.ship.crew.indexOf(name),1); dst.ship.crew.push(name)
    u.crewMoved.push(name)
  } else if (resource === 'samples') {
    const cargo = name ? [name] : [...src.samples]
    if (!cargo.length || cargo.some(x => !src.samples.includes(x) || dst.samples.includes(x))) throw new Error('No unique samples available for transfer')
    for (const body of cargo) {
      src.samples.splice(src.samples.indexOf(body),1)
      dst.samples.push(body)
      if (src.sent.includes(body)) {
        src.sent.splice(src.sent.indexOf(body),1); dst.sent.push(body)
      }
      u.sampleMoves.push(body)
      if (run.flight.status === 'flying' && run.flight.body === body) u.orbitalSamples.push(body)
    }
  } else {
    if (!amount) throw new Error('Specify a positive amount')
    if (resource === 'fuel') {
      const from = src.flight.stages[0], to = dst.flight.stages[0]
      if (!from || !to || from.fuel < amount || to.capacity - to.fuel < amount) throw new Error('Insufficient fuel or free active tank capacity')
      from.fuel -= amount; to.fuel += amount
      if (dst.ship.id === 'v1') u.fuelDelivered += amount
    } else if (resource === 'charge') {
      if (src.power.charge < amount || dst.power.capacity - dst.power.charge < amount) throw new Error('Insufficient charge or free capacity')
      src.power.charge -= amount; dst.power.charge += amount
      dst.power.outage = false
      if (!src.power.charge) { src.power.brownouts++; src.power.outage = true; src.flight.controls.throttle = 0 }
    } else {
      const cap = resource === 'spares' ? 20 : resource === 'ore' ? 500*count(dst.flight,'hopper') : 500+1500*count(dst.flight,'cabin')
      if (resource === 'spares' && !Number.isInteger(amount)) throw new Error('Transfer whole repair kits')
      if (amount > src.ship[resource] || amount + dst.ship[resource] > cap) throw new Error('Insufficient stores or free space')
      src.ship[resource] -= amount; dst.ship[resource] += amount
      if (resource === 'supplies' && dst.ship.id === 'v1') u.supplyDelivered += amount
    }
  }
  u.exchanged++
  event(run.flight, `${title} · ${resource} ${name ?? (amount || 'all')}`)
  balance(run)
}

export function maintenance(run: Run, repair: boolean, advance: ((dt: number) => void) | 'prepaid') {
  const u = run.universe!, f = run.flight, s = u.active, rig = f.rig!, p = run.frontier!.power
  if (f.controls.throttle) throw new Error('Shut down propulsion before maintenance')
  if (!repair) {
    if (advance !== 'prepaid') advance(10)
    s.examined = true
    const failed = rig.parts.filter(x => x.failed).map(x => x.id)
    event(f, `Inspection · feed ${Math.round(100*rig.efficiency)}% · arrays ${p.arrays} · failed parts: ${failed.join(', ') || 'none'}`)
    return
  }
  if (!s.examined) throw new Error('Inspect this craft before repairs')
  if (!s.spares || !(s.crew.length || count(f,'workshop'))) throw new Error('Repairs require a spare kit and crew or a workshop')
  const part = rig.parts.find(x => x.failed)
  if (rig.efficiency === 1 && !part && p.arrays !== 'broken') throw new Error('No serviceable fault')
  if (advance !== 'prepaid') advance(180)
  if (rig.efficiency !== 1) rig.efficiency = 1
  else if (part) { part.failed = false; part.temperature = 295; part.load = 0; delete part.fatigue }
  else p.arrays = 'stowed'
  s.spares--; u.repairs++; s.examined = false
  event(f, 'Repair complete · one kit consumed')
  balance(run)
}

export function provisions(s: Manifest, f: Flight, dt: number, station?: Stored) {
  if (station && f.plant) lifeSupport(station,dt)
  if (!s.crew.length || f.status === 'destroyed' || f.status === 'pad') return
  const used = Math.min(s.supplies, dt*s.crew.length/day)
  s.supplies -= used
  f.rig!.cargo -= used
  if (s.supplies) { s.starvation = 0; return }
  s.starvation += Math.max(0,dt - used*day/s.crew.length)
  if (s.starvation < day) return
  event(f, `Life support exhausted · lost ${s.crew.join(', ')}`)
  loseCrew(s)
}

export function loseCrew(s: Manifest) {
  s.lost.push(...s.crew); s.crew.length = 0
}

export function lose(u: Program, s: Manifest, f: Flight) {
  if (f.status !== 'destroyed' || u.losses.includes(s.id)) return
  loseCrew(s)
  u.losses.push(s.id)
  if (u.target === s.id) u.target = null
}

// Synchronize all groups to the active integrator's actual endpoint, not the
// requested duration (a coast may have terminated early at surface contact).
export function tickUniverse(run: Run, dt: number) {
  const u = run.universe!, f = run.flight
  provisions(u.active,f,dt,f.plant ? current(run) : undefined)
  lose(u,u.active,f)
  if (!u.others.length) return
  const grouped = u.links.length > 0, covered = grouped ? new Set<string>() : null
  let budget = 100_000
  function follow(root: Flight, id: string, elapsed: number) {
    if (!covered) return
    const ids = joined(u,id)
    if (ids.size < 2) return
    let extra = 0
    for (const s of u.others) if (s.ship.id !== id && ids.has(s.ship.id)) {
      covered.add(s.ship.id)
      colocate(s.flight,root)
      if (root.status !== 'destroyed') {
        if (s.flight.precision) exposure(s.flight,elapsed)
        advancePower(s.flight,s.power,elapsed)
        provisions(s.ship,s.flight,elapsed,s)
      }
      lose(u,s.ship,s.flight)
      extra += mass(s.flight)
    }
    root.rig!.attached = extra
  }
  follow(f,u.active.id,dt)
  for (const s of u.others) {
    const g = s.flight
    if (covered?.has(s.ship.id) || u.losses.includes(s.ship.id)) continue
    while (f.t - g.t > 1e-8 && g.status !== 'destroyed') {
      if (--budget < 0) throw new Error('Background flight limit. Advance a shorter interval.')
      const b = bodies[g.body], before = g.t, remaining = f.t - g.t
      if (g.controls.throttle) step(g,Math.min(.1,remaining))
      else if (g.status !== 'flying') step(g, remaining)
      else if (norm(g.r) - b.radius < b.atmosphere) step(g,Math.min(.1,remaining))
      else drift(g,remaining <= .1 ? remaining : Math.min(remaining,coastLimit(g,5100)))
      const elapsed = g.t - before
      if (!elapsed && g.status === 'flying') throw new Error('Background time step too short')
      advancePower(g,s.power,elapsed)
      provisions(s.ship,g,elapsed,s)
      if (g.status === 'flying' && patch(g)) event(g,`Entered ${bodies[g.body].name} gravity`)
      follow(g,s.ship.id,elapsed)
    }
    if (g.status === 'destroyed') {
      lose(u,s.ship,g)
      event(f, `${s.ship.id} lost · ${g.events.at(-1)?.text ?? 'contact'}`)
    }
  }
  if (grouped && u.losses.length) u.links = u.links.filter(([a,b]) => !u.losses.includes(a) && !u.losses.includes(b))
  if (grouped && u.captures && u.launchesJoined.length >= 2) {
    const root = u.active.id === 'v1' ? f : u.others.find(x => x.ship.id === 'v1')!.flight
    if (root.body === 'haven' && root.status === 'flying' && joined(u,'v1').size >= 2 && elements(root,bodies.haven).periapsis >= 80000) {
      const bus = u.active.id === 'v1' ? run.frontier!.power : u.others.find(x => x.ship.id === 'v1')!.power
      if (!bus.outage && bus.arrays === 'tracking') u.stationSeconds += dt
    }
  }
}

function distress(s: Stored) {
  if (s.flight.status === 'destroyed') return 'Lost'
  if (s.power.outage) return 'Power offline'
  if (s.ship.crew.length && !s.ship.supplies) return 'Life support reserve'
  if (s.flight.stages.length && !engineFactor(s.flight)) return 'No engine response'
  if (s.flight.status === 'flying' && !s.flight.stages[0]?.fuel) return 'No active propellant'
  return null
}
export function programView(r: Run): ProgramView {
  const u = r.universe!, { others, sites, ...shared } = u, a = current(r), f = r.flight
  const group = joined(u,u.active.id)
  function summarize(s: Stored): Track {
    const g = s.flight, linked = group.has(s.ship.id), local = f.body === g.body
    const visible = f !== g && (linked || (s.ship.id === u.target && local))
    return { id: s.ship.id, name: g.design.name, body: g.body, r: g.r, v: g.v, status: g.status, linked,
      design: visible ? g.design : undefined, remainingStages: g.stages.length,
      hull: visible ? { q:g.rig!.q, arrays:s.power.arrays==='tracking', gear:g.env!.gear,
        brake:g.env!.brake, chute:g.chute, failed:g.rig!.parts.filter(p=>p.failed).map(p=>p.id) } : undefined,
      mass: mass(g)-g.rig!.attached, ports: freePorts(u,s), seats: seats(g), crew: s.ship.crew,
      fuel: g.stages[0]?.fuel ?? 0, fuelCapacity: g.stages[0]?.capacity ?? 0, supplies: s.ship.supplies,
      spares: s.ship.spares, ore: s.ship.ore, samples: s.samples, charge: s.power.charge, capacity: s.power.capacity,
      range: local ? norm(sub(g.r,f.r)) : null, speed: local ? norm(sub(g.v,f.v)) : null,
      orbit: elements(g,bodies[g.body]), distress: distress(s), equipment: g.design.build!.modules?.map(m => m.kind) ?? [] }
  }
  return { ...shared, ships: [summarize(a),...others.map(summarize)], seats: seats(f), ports: freePorts(u,a),
    scoop: 500*count(f,'hopper'), hoursLeft: u.active.crew.length ? 24*u.active.supplies/u.active.crew.length : null }
}
