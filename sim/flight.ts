import { add, clamp, cross, DEG, dot, G0, norm, scale, sub, unit } from './math.ts'
import { bodies, elements, propagate } from './orbit.ts'
import type { Body, Catalog, Design, Flight, Stage, Telemetry, Vec } from './types.ts'

// Vacuum thrust (N), dry mass (kg), specific impulse (s). Pressure changes
// exhaust velocity, not the propellant flow through a running engine.
export const engines: Catalog['engines'] = {
  torrent: { name: 'T-94 Torrent', mass: 2500, thrust: 940000, isp: 315, seaIsp: 280 },
  forge: { name: 'F-22 Forge', mass: 5450, thrust: 2200000, isp: 305, seaIsp: 288 },
  spire: { name: 'S-24 Spire', mass: 680, thrust: 245000, isp: 355, seaIsp: 258 },
  wisp: { name: 'W-11 Wisp', mass: 310, thrust: 112000, isp: 360, seaIsp: 238 },
  needle: { name: 'N-5 Needle', mass: 480, thrust: 58000, isp: 445, seaIsp: 110 },
}
export const tanks: Catalog['tanks'] = {
  pod: { name: 'P-450 Drop', dry: 52, capacity: 450 },
  slim: { name: 'K-2 Slim', dry: 190, capacity: 2000 },
  core: { name: 'K-6 Core', dry: 510, capacity: 6000 },
  heavy: { name: 'K-18 Heavy', dry: 1500, capacity: 18000 },
}
export const designs: Catalog['designs'] = {
  pioneer: {
    name: 'Pioneer', payload: 0, shield: true, legs: false, chutes: 2,
    stages: [
      { engine: 'torrent', engines: 1, tank: 'heavy', tanks: 2 },
      { engine: 'spire', engines: 1, tank: 'core', tanks: 1 },
    ],
  },
  voyager: {
    name: 'Voyager', payload: 0, shield: true, legs: true, chutes: 3,
    stages: [
      { engine: 'torrent', engines: 2, tank: 'heavy', tanks: 4 },
      { engine: 'spire', engines: 1, tank: 'core', tanks: 2 },
      { engine: 'wisp', engines: 1, tank: 'core', tanks: 1 },
    ],
  },
  skiff: {
    name: 'Skiff', payload: 0, shield: true, legs: true, chutes: 3,
    stages: [{ engine: 'wisp', engines: 1, tank: 'core', tanks: 1 }],
  },
}

export const SLEW_RATE = 30 // degrees per second
const COOL_TIME = 180 // seconds
const SHIELD_ENERGY = 75e6 // J/m² absorbed by a full ablator
const HEAT_CAPACITY = 7.5e6 // J/m² to reach structural failure without cooling
const DRY = 1e-8 // kg; suppress floating point residue at cutoff
const TAU = 2 * Math.PI

export function event(f: Flight, text: string): void {
  f.events.push({ t: f.t, text })
  if (f.events.length > 100) f.events.shift()
}

function mass(f: Flight): number {
  const d = f.design
  let kg = 1250 + d.payload + (d.legs ? 180 : 0) + d.chutes * 60 + (d.shield ? 200 : 0)
  for (const s of f.stages) kg += s.dry + s.fuel
  return kg
}

function spin(b: Body): number {
  return b.rotation ? TAU / b.rotation : 0
}

function groundVelocity(b: Body, r: Vec): Vec {
  const w = spin(b)
  return [-w * r[1], w * r[0], 0]
}

export function createFlight(design: Design): Flight {
  const stages = design.stages.map(s => {
    if (!Object.hasOwn(engines, s.engine)) throw new Error(`Unknown engine: ${s.engine}`)
    if (!Object.hasOwn(tanks, s.tank)) throw new Error(`Unknown tank: ${s.tank}`)
    const tank = tanks[s.tank]
    const capacity = tank.capacity * s.tanks
    return { ...s, dry: tank.dry * s.tanks + engines[s.engine].mass * s.engines, capacity, fuel: capacity }
  })
  const b = bodies.haven
  const r: Vec = [b.radius, 0, 0]
  return {
    t: 0, body: b.id, design: structuredClone(design), stages, r, v: groundVelocity(b, r),
    axis: [1, 0, 0], controls: { mode: 'pitch', pitch: 90, heading: 90, throttle: 0 },
    status: 'pad', chute: 'packed', heat: 0, ablator: design.shield ? 1 : 0,
    peakHeat: 0, peakG: 0, peakQ: 0, maxAltitude: 0, expended: 0, events: [],
  }
}

export function stage(f: Flight): void {
  const s = f.stages.shift()
  if (!s) throw new Error('No remaining stages to separate')
  const next = f.stages[0]
  if (!next) f.controls.throttle = 0
  event(f, `Separated ${engines[s.engine].name} · ${next ? engines[next.engine].name + ' ready' : 'capsule free'}`)
}

export function chute(f: Flight): void {
  if (!f.design.chutes) throw new Error('No parachutes fitted')
  if (f.chute !== 'packed') throw new Error(`Parachutes already ${f.chute}`)
  f.chute = 'armed'
  event(f, 'Parachutes armed')
}

function eastAt(r: Vec): Vec {
  const h = Math.hypot(r[0], r[1])
  return h > 1e-9 ? [-r[1] / h, r[0] / h, 0] : [0, 1, 0]
}

function aim(f: Flight, b: Body): Vec {
  const c = f.controls
  switch (c.mode) {
    case 'hold': return f.axis
    case 'prograde': return f.v
    case 'retrograde': return scale(f.v, -1)
    case 'surfaceRetrograde': return sub(groundVelocity(b, f.r), f.v)
    case 'normal': return cross(f.r, f.v)
    case 'antinormal': return cross(f.v, f.r)
    case 'radial': return f.r
    case 'inward': return scale(f.r, -1)
    case 'pitch': {
      const up = unit(f.r), east = eastAt(f.r), north = cross(up, east)
      const p = c.pitch * DEG, h = c.heading * DEG
      const horizon = add(scale(east, Math.sin(h)), scale(north, Math.cos(h)))
      return add(scale(up, Math.sin(p)), scale(horizon, Math.cos(p)))
    }
  }
}

// Great-circle slew. At exactly 180° there are infinitely many paths; pick
// the local east tangent for a deterministic turn rather than a zero vector.
function slew(axis: Vec, target: Vec, seconds: number): Vec {
  if (target === axis) return axis
  const magnitude = norm(target)
  if (magnitude < 1e-9) return axis
  const to = scale(target, 1 / magnitude)
  const cosine = clamp(dot(axis, to), -1, 1)
  const theta = SLEW_RATE * DEG * seconds
  if (theta >= Math.PI || cosine >= Math.cos(theta)) return to
  const side = sub(to, scale(axis, cosine))
  const sine = norm(side)
  const tangent = sine < 1e-10 ? eastAt(axis) : scale(side, 1 / sine)
  return unit(add(scale(axis, Math.cos(theta)), scale(tangent, Math.sin(theta))))
}

function density(b: Body, altitude: number): number {
  return altitude >= b.atmosphere || !b.atmosphere ? 0 : b.rho * Math.exp(-Math.max(0, altitude) / b.scaleHeight)
}

function exhaust(s: Stage, rho: number): number {
  const e = engines[s.engine]
  return G0 * (e.isp + (e.seaIsp - e.isp) * Math.min(1, rho / bodies.haven.rho))
}

function flow(s: Stage): number {
  const e = engines[s.engine]
  return s.engines * e.thrust / (e.isp * G0)
}

// Multiply the relative velocity by this coefficient to get drag in newtons.
function dragScale(f: Flight, axis: Vec, air: Vec, speed: number, q: number): number {
  if (!q) return 0
  let cdArea = 8 // blunt capsule
  const s = f.stages[0]
  if (s) {
    const axial = dot(axis, air) / speed
    // Cross-flow exposes tank sides; an aligned stack presents its fairing.
    cdArea = 1.35 + 0.55 * (s.engines - 1) + (5 + s.tanks * 2) * (1 - axial * axial)
  }
  // Reefing lines limit opening shock until the canopy can fully inflate.
  const canopy = f.chute === 'open' ? f.design.chutes * Math.min(30000, 420 * q) : 0
  return (q * cdArea + canopy) / speed
}

function properG(f: Flight, b: Body, kg: number, thrust: number, air: Vec, speed: number, q: number): number {
  if (f.status !== 'flying') {
    const w = spin(b)
    const gravity = b.mu / b.radius ** 3
    return Math.hypot((gravity - w*w) * f.r[0], (gravity - w*w) * f.r[1], gravity * f.r[2]) / G0
  }
  const force = scale(f.axis, thrust * f.controls.throttle)
  return norm(sub(force, scale(air, dragScale(f, f.axis, air, speed, q)))) / (kg * G0)
}

export function telemetry(f: Flight): Telemetry {
  const b = bodies[f.body], r = norm(f.r), altitude = Math.max(0, r - b.radius)
  const up = scale(f.r, 1/r), east = eastAt(f.r), north = cross(up, east)
  const vertical = dot(f.v, up)
  const air = sub(f.v, groundVelocity(b, f.r))
  const surfaceSpeed = norm(air)
  const rho = density(b, altitude), q = 0.5 * rho * surfaceSpeed ** 2
  const kg = mass(f), active = f.stages[0]
  const fuel = active?.fuel > DRY ? active.fuel : 0
  const thrust = fuel ? flow(active) * exhaust(active, rho) : 0
  let remaining = kg, deltaV = 0, stageDeltaV = 0
  for (const s of f.stages) {
    const dv = s.fuel > DRY ? -engines[s.engine].isp * G0 * Math.log1p(-s.fuel / remaining) : 0
    if (s === active) stageDeltaV = dv
    deltaV += dv
    remaining -= s.fuel + s.dry
  }
  const pitch = Math.asin(clamp(dot(f.axis, up), -1, 1)) / DEG
  // At vertical, the tiny lag from updating the local horizon can flip heading by 180°.
  const heading = Math.abs(pitch) > 89.98 ? f.controls.heading : Math.atan2(dot(f.axis, east), dot(f.axis, north)) / DEG
  const longitude = Math.atan2(f.r[1], f.r[0]) - (spin(b) * f.t) % TAU
  return {
    altitude, vertical, speed: norm(f.v), horizontal: norm(sub(f.v, scale(up, vertical))), surfaceSpeed,
    pitch, heading: (heading + 360) % 360, lat: Math.asin(clamp(up[2], -1, 1)) / DEG,
    lon: (longitude / DEG + 540) % 360 - 180,
    mass: kg, fuel, deltaV, stageDeltaV, thrust, twr: thrust * r * r / (kg * b.mu),
    q, density: rho, g: properG(f, b, kg, thrust, air, surfaceSpeed, q), orbit: elements(f, b),
  }
}

function destroy(f: Flight, reason: string): void {
  f.status = 'destroyed'
  f.controls.throttle = 0
  event(f, reason)
}

function contact(f: Flight, b: Body): void {
  f.r = scale(unit(f.r), b.radius)
  const ground = groundVelocity(b, f.r)
  const speed = norm(sub(f.v, ground))
  const limit = f.design.legs ? 8 : 6
  f.v = ground
  f.controls.throttle = 0
  if (f.chute === 'open') f.chute = 'cut'
  if (speed > limit) {
    destroy(f, `Impact on ${b.name} at ${speed.toFixed(2)} m/s (limit ${limit} m/s)`)
  } else {
    f.status = 'landed'
    event(f, `Touchdown on ${b.name} at ${speed.toFixed(2)} m/s`)
  }
}

function thermal(f: Flight, dt: number, rho: number, speed: number): void {
  // Sutton-Graves stagnation heating with a 1 m nose radius. Ablation consumes
  // excess flux above 35 kW/m²; the remaining hull load cools exponentially.
  const flux = 1.83e-4 * Math.sqrt(rho) * speed ** 3
  const available = f.ablator * SHIELD_ENERGY
  const absorbed = Math.min(available, Math.max(0, flux - 35000) * dt)
  if (absorbed) {
    f.ablator = (available - absorbed) / SHIELD_ENERGY
    if (!f.ablator) event(f, 'Heat shield depleted')
  }
  const fraction = -Math.expm1(-dt / COOL_TIME)
  f.heat = clamp(f.heat + fraction * ((flux - absorbed / dt) * COOL_TIME / HEAT_CAPACITY - f.heat), 0, 1)
  f.peakHeat = Math.max(f.heat, f.peakHeat)
  if (f.heat >= 1) destroy(f, 'Structural failure from aerodynamic heating')
}

// The safe endpoint is known to be on or below the surface. Bracket the
// first contact, rather than rating the landing with a buried endpoint speed.
function impactTime(dt: number, height: (t: number) => number): number {
  let low = 0, high = dt
  for (let i = 0; i < 48 && high - low > 1e-8; i++) {
    const mid = (low + high) / 2
    if (height(mid) > 0) low = mid
    else high = mid
  }
  return high
}

export function drift(f: Flight, seconds: number, target?: Vec): void {
  if (seconds <= 0) return
  const b = bodies[f.body], orbit = elements(f, b)
  const peri = orbit.toPeriapsis
  let dt = orbit.periapsis <= 0 && peri !== null && peri > 0 ? Math.min(peri, seconds) : seconds
  let next = propagate(f, b.mu, dt)
  const hit = norm(next.r) <= b.radius
  if (hit) {
    dt = impactTime(dt, t => norm(propagate(f, b.mu, t).r) - b.radius)
    next = propagate(f, b.mu, dt)
  }
  if (orbit.apoapsis !== null && orbit.toApoapsis !== null && orbit.toApoapsis <= dt) {
    f.maxAltitude = Math.max(f.maxAltitude, orbit.apoapsis)
  }
  f.r = next.r
  f.v = next.v
  f.t += dt
  f.axis = slew(f.axis, target ?? aim(f, b), dt)
  f.maxAltitude = Math.max(f.maxAltitude, norm(f.r) - b.radius)
  f.heat *= Math.exp(-dt / COOL_TIME)
  if (hit) contact(f, b)
}

function consume(f: Flight, used: number, dv: number): void {
  if (!used) return
  const s = f.stages[0]
  s.fuel -= used
  f.expended += dv
  if (s.fuel <= DRY) {
    s.fuel = 0
    event(f, `${engines[s.engine].name} propellant exhausted`)
  }
}

function surface(f: Flight, b: Body, dt: number): void {
  const a = spin(b) * dt, cos = Math.cos(a), sin = Math.sin(a)
  const [x, y, z] = f.r
  f.r = [x * cos - y * sin, x * sin + y * cos, z]
  f.v = groundVelocity(b, f.r)
  f.t += dt
  f.heat *= Math.exp(-dt / COOL_TIME)
}

// Parent bounds these steps to 0.1 s. Midpoint force sampling for gravity,
// thrust direction, air and drag; integrate mass loss by the rocket equation.
export function step(f: Flight, seconds: number, target?: Vec): void {
  if (seconds <= 0) return
  const b = bodies[f.body], s = f.stages[0]
  if (s && s.fuel <= DRY) s.fuel = 0
  const rate = s?.fuel ? flow(s) * f.controls.throttle : 0
  if (!rate && f.status !== 'flying') {
    surface(f, b, seconds)
    f.axis = slew(f.axis, target ?? aim(f, b), seconds)
    return
  }
  const kg = mass(f)
  const burnout = rate ? s.fuel / rate : Infinity
  let dt = Math.min(seconds, burnout)
  const used = dt === burnout ? s.fuel : rate * dt
  const command = target ?? aim(f, b)
  const axis = slew(f.axis, command, dt / 2)
  const r = norm(f.r), rho = density(b, r - b.radius)
  const thrust = rate ? rate * exhaust(s, rho) : 0
  if (f.status !== 'flying') {
    const radial = thrust * dot(f.r, axis) / (r * kg)
    const support = b.mu / (r*r) - dot(f.v, f.v) / r
    if (radial <= support) {
      surface(f, b, dt)
      f.axis = slew(f.axis, target ?? aim(f, b), dt)
      f.peakG = Math.max(f.peakG, support / G0)
      consume(f, used, used ? -exhaust(s, rho) * Math.log1p(-used / kg) : 0)
      if (seconds > dt) step(f, seconds - dt, target)
      return
    }
    f.status = 'flying'
    event(f, `Liftoff from ${b.name}`)
  }

  const air = sub(f.v, groundVelocity(b, f.r)), speed = norm(air)
  const q = 0.5 * rho * speed * speed
  if (f.chute === 'armed' && rho && r - b.radius < 4500 && dot(f.r, f.v) < 0 && speed < 230 && q < 18000) {
    f.chute = 'open'
    event(f, 'Parachutes deployed')
  }
  const a0 = sub(sub(scale(axis, thrust / kg), scale(f.r, b.mu / r ** 3)), scale(air, dragScale(f, axis, air, speed, q) / kg))
  const midR = add(f.r, scale(f.v, dt / 2)), midV = add(f.v, scale(a0, dt / 2))
  const radius = norm(midR), midRho = density(b, radius - b.radius)
  const wind = sub(midV, groundVelocity(b, midR)), midSpeed = norm(wind)
  const midQ = 0.5 * midRho * midSpeed * midSpeed
  const ve = rate ? exhaust(s, midRho) : 0
  const dv = -ve * Math.log1p(-used / kg)
  const load = sub(scale(axis, dv / dt), scale(wind, dragScale(f, axis, wind, midSpeed, midQ) / (kg - used / 2)))
  const acceleration = sub(load, scale(midR, b.mu / radius ** 3))
  const position = (t: number) => add(add(f.r, scale(f.v, t)), scale(acceleration, t * t / 2))
  const end = position(dt), hit = norm(end) <= b.radius
  if (hit) dt = impactTime(dt, t => norm(position(t)) - b.radius)
  f.r = hit ? position(dt) : end
  f.v = add(f.v, scale(acceleration, dt))
  f.t += dt
  f.axis = slew(f.axis, command, dt)
  f.peakG = Math.max(f.peakG, norm(load) / G0)
  f.peakQ = Math.max(f.peakQ, q, midQ)
  f.maxAltitude = Math.max(f.maxAltitude, r - b.radius, norm(f.r) - b.radius)
  const burned = hit ? Math.min(used, rate * dt) : used
  consume(f, burned, hit ? -ve * Math.log1p(-burned / kg) : dv)
  thermal(f, dt, midRho, midSpeed)
  if (hit && f.status === 'flying') contact(f, b)
  if (seconds > dt && f.status === 'flying') step(f, seconds - dt, target)
}
