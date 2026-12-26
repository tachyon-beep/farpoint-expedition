import { biome, elevation } from './environment.ts'
import { event, telemetry } from './flight.ts'
import type { FrontierAction, Operations, PowerView } from './frontier.ts'
import { add, clamp, DEG, dot, norm, scale, sub } from './math.ts'
import type { Run } from './missions.ts'
import { bodies, bodyList, elements, ephemeris, propagate } from './orbit.ts'
import { currentSystem } from './system.ts'
import { advancePlant, computerOnline, plantDraw, radioLink } from './plant.ts'
import { dustDepth, irradiance, patchedSky, precisionSky } from './precision.ts'
import { count as modules } from './program.ts'
import type { Flight, Vec } from './types.ts'

const TAU = 2 * Math.PI
const arrayLimit = 4000 // Pa
const lightSpeed = 299_792_458
export const groundStations = [
  { name: 'Port', lat: 0, lon: 0 }, { name: 'West', lat: 0, lon: -120 }, { name: 'East', lat: 0, lon: 120 },
  { name: 'Boreal', lat: 60, lon: 60 }, { name: 'Austral', lat: -60, lon: -60 },
] as const

export function initialPower(): Operations {
  return { charge: 300, capacity: 300, arrays: 'stowed', economy: false, brownouts: 0, outage: false,
    records: [], downlinked: [], eclipseSeconds: 0 }
}

// Positive behind the limb: the projection away from Sol exceeds the distance to
// the local tangent point. A moon can be sunward locally but inside its parent's shadow.
function sky(body: string, r: Vec, t: number, precision?: Flight['precision']) {
  return precision?.mode === 'perturbed' ? precisionSky(body,r,t) : patchedSky(body,r,t)
}

export function sunlight(body: string, r: Vec, t: number, precision?: Flight['precision']): boolean {
  return sky(body, r, t, precision).shadow <= 0
}

function generation(p: Operations, distance: number) {
  return (p.arrays === 'tracking' ? 1800 : 240) * (bodies.haven.distance / distance) ** 2
}

export interface PanelPower { distance:number; shadow:number; sun:number; side:number; watts:number }

// Arrays articulate about the long axis. End-on they collect less; without
// attitude control they fall back to fixed panel projection. "sun" is flux
// in Haven solar constants, independent of array deployment.
export function panelPower(f: Flight, p: Operations, r = f.r, t = f.t): PanelPower {
  const view = sky(f.body,r,t,f.precision), { solar, distance, shadow } = view
  if (shadow > 0) return { distance, shadow, sun:0, side:0, watts:0 }
  const transmission = f.precision ? Math.exp(-dustDepth(f)) : 1
  const system = currentSystem()
  const sun = transmission * (system ? irradiance(f.body,r,t,view)/1361 : (bodies.haven.distance / distance)**2)
  const axial = dot(solar,f.axis)/distance
  const side = Math.sqrt(Math.max(0,1-axial*axial))
  let factor = 1
  if (f.plant) {
    const tracking = p.arrays === 'tracking' && f.plant.bus.wheels && f.plant.powered && !f.rig?.saturated
    factor = tracking ? .72 + .28*side : .3 + .7*side
  }
  if (f.rig?.hull && p.arrays !== 'broken') factor *= f.rig.hull.solar
  const watts = system ? (p.arrays === 'tracking' ? 1800 : 240)*sun*factor : generation(p,distance)*transmission*factor
  return { distance, shadow, sun, side, watts }
}

function load(f: Flight, p: Operations, ion = f.precision?.ionWatts ?? 0) {
  if (f.plant) return plantDraw(f,p,ion)
  return (p.economy ? 36 : 180) + (f.controls.throttle && f.stages[0]?.fuel ? 120 : 0) + ion
}

function store(p: Operations, wh: number) {
  p.charge = clamp(p.charge + wh, 0, p.capacity)
  if (!p.outage && !p.charge) p.brownouts++
  p.outage = !p.charge
}

function report(f: Flight, p: Operations, before: number, offline: boolean) {
  const trips = p.brownouts - before
  if (trips) {
    f.controls.throttle = 0
    if (f.precision) f.precision.ionWatts = 0
    event(f, `Power loss · ${trips} brownout${trips === 1 ? '' : 's'} · throttle cut`)
  }
  if ((offline || trips) && !p.outage) event(f, 'Power restored')
}

// Reconstruct a vacuum arc from its end state, or undo the rotation of a landed
// vehicle. Resolve the fast side of an eccentric orbit with shorter intervals.
function integrate(f: Flight, p: Operations, draw: number, offset: number, duration: number, repeats: number) {
  const b = bodies[f.body]
  function sample(time: number) {
    let r: Vec, step: number
    if (f.status === 'flying') {
      const state = time ? propagate(f, b.mu, time) : f
      r = state.r
      const radius = norm(r)
      step = .1 * radius / Math.sqrt(Math.max(dot(state.v, state.v), b.mu / radius))
    } else {
      const angle = TAU * time / b.rotation, c = Math.cos(angle), s = Math.sin(angle)
      r = [f.r[0]*c - f.r[1]*s, f.r[0]*s + f.r[1]*c, f.r[2]]
      step = b.rotation / 64
    }
    const { distance, shadow } = sky(f.body, r, f.t + time)
    return { step, shadow, watts: generation(p, distance) }
  }

  // Combine consecutive gains or losses, never across a sign change: clipping
  // at full or empty makes the order of day and night matter, even at high warp.
  const pattern: number[] | null = repeats > 1 ? [] : null
  function deposit(wh: number) {
    if (!pattern) store(p, wh)
    else if (pattern[pattern.length-1] * wh > 0) pattern[pattern.length-1] += wh
    else if (wh) pattern.push(wh)
  }
  let left = sample(offset), elapsed = 0, dark = 0
  while (elapsed < duration) {
    const next = Math.min(duration, elapsed + left.step), dt = next - elapsed
    const right = sample(offset + next)
    const night = left.shadow > 0
    const sun = (left.watts + right.watts) / 2
    if (night === (right.shadow > 0)) {
      deposit(((night ? 0 : sun) - draw) * dt / 3600)
      if (night) dark += dt
    } else {
      // Interpolate the limb crossing instead of rounding to the nearest sample.
      const first = dt * left.shadow / (left.shadow - right.shadow)
      deposit(((night ? 0 : sun) - draw) * first / 3600)
      deposit(((night ? sun : 0) - draw) * (dt - first) / 3600)
      dark += night ? first : dt - first
    }
    elapsed = next
    left = right
  }
  p.eclipseSeconds += dark * repeats
  if (!pattern) return
  for (let i = 0; i < repeats; i++) {
    const start = p.charge, trips = p.brownouts
    for (const wh of pattern) store(p, wh)
    if (start === p.charge) {
      p.brownouts += (p.brownouts - trips) * (repeats - i - 1)
      break
    }
  }
}

// Coupled steps cannot reuse a periodic charge pattern: each discharge may
// change the next load, battery capacity, or pointing authority. Resolve limb
// crossings in chronological order, using the accepted flight interval.
function systemsPower(f: Flight, p: Operations, dt: number) {
  if (dt <= 0) return
  const ion = f.precision ? f.precision.ionEnergy*3600/dt : 0
  if (f.precision) f.precision.ionEnergy = 0
  function settle(panel: PanelPower, seconds: number) {
    if (seconds <= 0) return
    const draw = load(f,p,ion), previous = p.charge
    if (panel.shadow > 0) p.eclipseSeconds += seconds
    store(p,(panel.watts-draw)*seconds/3600)
    if (f.plant) {
      const delivered = Math.min(draw,panel.watts + previous*3600/seconds)
      advancePlant(f,p,seconds,Math.max(0,previous-p.charge),Math.max(0,delivered-.64*ion),panel.sun,panel.side)
    }
  }
  const generated = currentSystem()
  if (dt <= 1 && !generated) {
    settle(panelPower(f,p,sub(f.r,scale(f.v,dt/2)),f.t-dt/2),dt)
    return
  }
  const b = bodies[f.body], flying = f.status === 'flying'
  function sample(offset: number) {
    if (!offset) return panelPower(f,p)
    if (flying) return panelPower(f,p,propagate(f,b.mu,offset).r,f.t+offset)
    const a = TAU * offset / b.rotation, c = Math.cos(a), s = Math.sin(a)
    return panelPower(f,p,[f.r[0]*c-f.r[1]*s,f.r[0]*s+f.r[1]*c,f.r[2]],f.t+offset)
  }
  let left = sample(-dt), remaining = dt
  while (remaining > 0) {
    const step = Math.min(remaining,flying ? 15 : 60), right = sample(step-remaining)
    if ((left.shadow > 0) !== (right.shadow > 0)) {
      let first = step * left.shadow/(left.shadow-right.shadow)
      if (generated) {
        // A tangent-line midpoint of a rotating pad is above the surface.
        // Resolve ingress on the actual curved arc even for subsecond waits.
        let lo=0, hi=step
        while (hi-lo>1e-5) {
          const mid=(lo+hi)/2
          if ((sample(mid-remaining).shadow>0)===(left.shadow>0)) lo=mid
          else hi=mid
        }
        first=(lo+hi)/2
      }
      settle(left,first)
      settle(right,step-first)
    } else {
      left.watts = (left.watts+right.watts)/2
      left.sun = (left.sun+right.sun)/2
      left.side = (left.side+right.side)/2
      settle(left,step)
    }
    left = right
    remaining -= step
  }
}

export function tickPower(run: Run, dt: number): void {
  advancePower(run.flight, run.frontier!.power, dt)
}

export function advancePower(f: Flight, p: Operations, dt: number): void {
  const b = bodies[f.body]
  if (p.arrays === 'tracking' && b.atmosphere && norm(f.r) < b.radius + b.atmosphere && telemetry(f).q > arrayLimit) {
    p.arrays = 'broken'
    event(f, 'Solar arrays torn away · dynamic pressure exceeded 4 kPa')
  }
  const before = p.brownouts, offline = p.outage
  if (f.plant || f.precision || currentSystem()) {
    systemsPower(f,p,dt)
    report(f,p,before,offline)
    return
  }
  const draw = load(f,p)
  if (dt <= 1) {
    // Powered flight and atmospheric steps are short, not Keplerian.
    const { distance, shadow } = sky(f.body, sub(f.r, scale(f.v, dt / 2)), f.t - dt / 2)
    if (shadow > 0) p.eclipseSeconds += dt
    store(p, ((shadow > 0 ? 0 : generation(p, distance)) - draw) * dt / 3600)
  } else {
    const period = f.status === 'flying' ? elements(f, b).period : b.rotation
    let remaining = dt
    if (period && dt > 2 * period) {
      // Sample slowly changing solar geometry in blocks of complete revolutions.
      // Keep the final orbit and partial orbit exact in phase for the saved charge.
      const block = Math.ceil(Math.floor(dt / period) / 64)
      while (remaining > 2 * period) {
        const n = Math.min(block, Math.floor(remaining / period) - 1)
        const offset = -remaining + Math.floor(n / 2) * period
        integrate(f, p, draw, offset, period, n)
        remaining -= n * period
      }
    }
    integrate(f, p, draw, -remaining, remaining, 1)
  }
  report(f, p, before, offline)
}

interface Radio { body: string; r: Vec; precision?: Flight['precision'] }

// Closest point on the finite radio segment, not the infinite line. A tangent
// ray is usable; tolerate sub-centimetre roundoff in interplanetary frames.
function clear(r: Vec, ray: Vec, length2: number, radius: number) {
  const u = length2 ? clamp(-dot(r, ray) / length2, 0, 1) : 0
  const x = r[0] + u*ray[0], y = r[1] + u*ray[1], z = r[2] + u*ray[2]
  return x*x + y*y + z*z >= (radius - .01) ** 2
}

function position({ body, r }: Radio, t: number, precision?: Flight['precision']): Vec {
  let b = bodies[body]
  while (b.parent) {
    r = add(r, ephemeris(b.id, t, precision).r)
    b = bodies[b.parent]
  }
  return r
}

function range(a: Radio, b: Radio | null, t: number) {
  if (b && a.body === b.body && !currentSystem()) {
    const ray = sub(b.r, a.r), d2 = dot(ray, ray)
    return clear(a.r, ray, d2, bodies[a.body].radius) ? Math.sqrt(d2) : Infinity
  }
  const precision = a.precision ?? b?.precision
  const source = position(a,t,precision), target = b ? position(b,t,precision) : ephemeris('haven',t,precision).r
  const ray = sub(target, source), d2 = dot(ray, ray)
  for (const body of bodyList()) {
    if (!b && body.id === 'haven') continue // remote links terminate at the visible home disk
    const r = body.parent ? sub(source, position({ body: body.id, r: [0, 0, 0] }, t, precision)) : source
    if (!clear(r, ray, d2, body.radius)) return Infinity
  }
  return Math.sqrt(d2) - (b ? 0 : bodies.haven.radius)
}

const antennas = new WeakMap<object, {name:string;r:Vec}[]>()

export function home(a: Radio, t: number) {
  if (a.body !== 'haven') return { label: 'Haven', distance: range(a, null, t) }
  const haven = bodies.haven, { radius, rotation } = haven, system = currentSystem()
  const key = system ?? haven
  let stations = antennas.get(key)
  if (!stations) {
    stations = groundStations.map(({name,lat,lon}) => {
      const r = system ? radius+elevation('haven',lat,lon) : radius
      const xy = r * Math.cos(lat * DEG)
      return {name,r:[xy * Math.cos(lon * DEG), xy * Math.sin(lon * DEG), r * Math.sin(lat * DEG)]}
    })
    antennas.set(key,stations)
  }
  const angle = TAU * (t % rotation) / rotation, c = Math.cos(angle), s = Math.sin(angle)
  const fixed: Vec = [a.r[0]*c + a.r[1]*s, a.r[1]*c - a.r[0]*s, a.r[2]]
  let distance = Infinity, label = ''
  for (const station of stations) {
    const r = station.r, height = system ? norm(r) : radius
    if (dot(fixed,r) < height*(height-.01)) continue
    const d = norm(sub(fixed,r))
    if (d >= distance) continue
    if (system && !Number.isFinite(range(a,{body:'haven',r:[r[0]*c-r[1]*s,r[0]*s+r[1]*c,r[2]]},t))) continue
    distance = d; label = station.name
  }
  return { label, distance }
}

// The terminal's own radio budget is separate from geometric availability.
export function contact(run: Run, f = run.flight) {
  const t = f.t, direct = home(f, t)
  if (Number.isFinite(direct.distance)) return { link: direct.label, latency: direct.distance / lightSpeed }
  // Only search the relay graph during a direct blackout. Dijkstra's weights are
  // physical path lengths, including the last leg to a rotating ground antenna.
  const nodes: { id: string; probe: Radio; distance: number; path: string; done: boolean }[] = []
  for (const p of run.frontier!.fleet.probes) {
    if (p.kind === 'relay' && p.status === 'orbiting') nodes.push({ id: p.id, probe: p, distance: range(f, p, t), path: p.id, done: false })
  }
  function relay(id: string, receiver: Flight, power: Operations) {
    if (receiver !== f && !power.outage && receiver.status === 'flying' && modules(receiver, 'relay') &&
        (!receiver.plant || radioLink({flight:receiver,power}).downlink)) {
      nodes.push({ id, probe: receiver, distance: range(f, receiver, t), path: id, done: false })
    }
  }
  if (run.universe) {
    relay(run.universe.active.id,run.flight,run.frontier!.power)
    for (const s of run.universe.others) relay(s.ship.id,s.flight,s.power)
  }
  let best = Infinity, link: string | null = null
  for (;;) {
    let next: typeof nodes[number] | undefined
    for (const n of nodes) if (!n.done && n.distance < (next?.distance ?? best)) next = n
    if (!next) break
    next.done = true
    const last = home(next.probe, t), total = next.distance + last.distance
    if (total < best) { best = total; link = `${next.path} → ${last.label}` }
    for (const n of nodes) {
      if (n.done || n.distance <= next.distance) continue
      const d = next.distance + range(next.probe, n.probe, t)
      if (d < n.distance) { n.distance = d; n.path = `${next.path} → ${n.id}` }
    }
  }
  return { link, latency: link ? best / lightSpeed : null }
}

export function powerView(run: Run): PowerView {
  const f = run.flight, p = run.frontier!.power, { lat, lon } = telemetry(f)
  const { distance, shadow, watts } = panelPower(f,p), draw = load(f,p)
  return { ...p, sunlight: shadow <= 0, solarDistance: distance, generation: watts, draw,
    endurance: draw > watts ? 3600 * p.charge / (draw - watts) : null,
    biome: biome(f.body, lat, lon), science: 10 * p.downlinked.length,
    ...(p.outage ? { link: null, latency: null } : contact(run)) }
}

export function powerAction(run: Run, a: FrontierAction): void {
  const f = run.flight, p = run.frontier!.power
  if (a.op === 'power') {
    if (a.arrays === undefined && a.economy === undefined) throw new Error('Set arrays or economy mode')
    if (a.arrays && p.arrays === 'broken') throw new Error('Solar arrays permanently damaged; body cells remain available')
    if (a.arrays === 'tracking' && telemetry(f).q > arrayLimit) throw new Error('Deploy arrays at dynamic pressure ≤4 kPa')
    if (a.arrays) p.arrays = a.arrays
    if (a.economy !== undefined) p.economy = a.economy
    event(f, `Power · ${p.arrays} arrays · ${p.economy ? 'economy' : 'normal'} draw`)
    return
  }
  if (p.outage) throw new Error('Power loss; recharge before operating science equipment')
  if (f.plant && (!computerOnline({flight:f,power:p}) || !f.plant.bus.payload)) throw new Error('Science payload offline')
  const before = p.brownouts
  if (a.op === 'scan') {
    const probe = a.probe && run.frontier!.fleet.probes.find(craft => craft.id === a.probe)
    if (a.probe && (!probe || probe.status !== 'orbiting' || probe.kind !== 'surveyor' || probe.deployedAt < 0 || !Number.isFinite(range(f, probe, f.t)))) {
      throw new Error('Remote surveys require line of sight to an active surveyor')
    }
    const source = probe || f
    if (source.status === 'pad' || source.body === 'sol') throw new Error('Scan in flight or on a planetary or lunar surface')
    const b = bodies[source.body], r = source.r, radius = norm(r), altitude = radius - b.radius
    const lat = Math.asin(clamp(r[2] / radius, -1, 1)) / DEG
    const lon = (Math.atan2(r[1], r[0]) / DEG - (f.t % b.rotation) / b.rotation * 360 + 540) % 360 - 180
    const regime = source.status === 'landed' ? 'surface' : altitude < b.atmosphere ? 'atmosphere' : altitude <= b.radius ? 'low' : 'high'
    const record = `${source.body}:${regime}:${regime === 'high' ? 'global' : biome(source.body, lat, lon)}`
    if (p.records.includes(record)) throw new Error('Already surveyed; change biome, altitude regime or body')
    if (p.charge < 12) throw new Error('Scanning requires 12 Wh')
    store(p, -12)
    p.records.push(record)
    event(f, `Survey stored · ${record}${probe ? ` via ${probe.id}` : ''}`)
  } else if (a.op === 'downlink') {
    const count = p.records.length - p.downlinked.length
    if (!count) throw new Error('No new surveys to downlink')
    if (p.charge < 4 * count) throw new Error(`Downlink requires ${4 * count} Wh`)
    const { link } = contact(run)
    if (!link) throw new Error('No radio contact; wait for line of sight or deploy a relay')
    if (f.plant && !radioLink({flight:f,power:p}).downlink) throw new Error('No radio contact; check antenna')
    store(p, -4 * count)
    for (let i = p.downlinked.length; i < p.records.length; i++) p.downlinked.push(p.records[i])
    event(f, `Downlinked ${count} via ${link} · +${10 * count} science`)
  } else throw new Error('Expected power, scan or downlink')
  report(f, p, before, false)
}
