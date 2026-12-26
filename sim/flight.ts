import { airDensity, groundVelocity, heatFlux, soundSpeed, spin, terrainHeight, weather, windFor } from './environment.ts'
import { add, clamp, cross, DEG, dot, G0, norm, scale, sub, unit } from './math.ts'
import { bodies, coastLimit, elements, propagate } from './orbit.ts'
import { exposure, ION_EXHAUST, ION_NEWTONS_PER_WATT, perturbations } from './precision.ts'
import { feed, feedMass, loadTree, resolveDepletion, withdrawFuel } from './hardware.ts'
import { coolingTime, createRig, engineFactor, finishRig, properties, steer, thrustAxis } from './rig.ts'
import { compose, fromBody, toBody, type Rotation } from './rotation.ts'
import { currentSystem, terrainLimit } from './system.ts'
import type { Body, Catalog, Design, Flight, Stage, State, Telemetry, Vec } from './types.ts'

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
export const COOL_TIME = 180 // seconds
const SHIELD_ENERGY = 75e6 // J/m² absorbed by a full ablator
const HEAT_CAPACITY = 7.5e6 // J/m² to reach structural failure without cooling
export const DRY = 1e-8 // kg; suppress floating point residue at cutoff
const TAU = 2 * Math.PI

export function event(f: Flight, text: string): void {
  f.events.push({ t: f.t, text })
  if (f.events.length > 100) f.events.shift()
}

export function mass(f: Flight): number {
  const d = f.design
  let kg = 1250 + d.payload + (d.legs ? 180 : 0) + d.chutes * 60 + (d.shield ? 200 : 0)
  for (const s of f.stages) kg += s.dry + s.fuel
  if (f.rig) kg += f.rig.moduleMass + f.rig.cargo + f.rig.attached
  // Recovery of a probe that wasn't part of the manifest adds mass.
  return kg - (f.env?.released ?? 0)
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
  const f: Flight = {
    t: 0, body: b.id, design: structuredClone(design), stages, r, v: groundVelocity(b, r),
    axis: [1, 0, 0], controls: { mode: 'pitch', pitch: 90, heading: 90, throttle: 0 },
    status: 'pad', chute: 'packed', heat: 0, ablator: design.shield ? 1 : 0,
    peakHeat: 0, peakG: 0, peakQ: 0, maxAltitude: 0, expended: 0, events: [],
  }
  if (design.build) f.rig = createRig(f)
  return f
}

export function stage(f: Flight): void {
  const s = f.stages.shift()
  if (!s) throw new Error('No remaining stages to separate')
  if (f.rig) {
    f.rig.parts.splice(0, s.engines + s.tanks)
    f.rig.efficiency = 1
  }
  const next = f.stages[0]
  if (!next || f.plant) f.controls.throttle = 0
  if (f.precision) f.precision.ionWatts = 0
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
export function slew(axis: Vec, target: Vec, seconds: number): Vec {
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

function exhaust(s: Stage, rho: number): number {
  const e = engines[s.engine]
  return G0 * (e.isp + (e.seaIsp - e.isp) * Math.min(1, rho / (bodies.haven.rho || 1.225)))
}

function flow(s: Stage): number {
  const e = engines[s.engine]
  return s.engines * e.thrust / (e.isp * G0)
}

// Force opposing the craft's motion through the air, divided by mass for
// integration. With kg=1 this returns newtons for the accelerometer.
function resistance(f: Flight, r: Vec, axis: Vec, air: Vec, speed: number, q: number, mach: number, kg: number, wings = 0): Vec {
  if (!q) return [0, 0, 0]
  let cdArea = 8 // blunt capsule
  const s = f.stages[0]
  if (s) {
    const axial = dot(axis, air) / speed
    // Cross-flow exposes tank sides; an aligned stack presents its fairing.
    cdArea = 1.35 + 0.55 * (s.engines - 1) + (5 + s.tanks * 2) * (1 - axial * axial)
  }
  const env = f.env
  let lift = 0
  if (env) {
    // Wave drag around Mach one plus the induced drag of lifting trim.
    lift = q * cdArea * .55 * env.lift
    cdArea *= 1 + .28 * Math.exp(-((mach - 1) ** 2) / .09) + .18 * env.lift ** 2
    cdArea += (env.brake ? 6 : 0) + (env.gear ? .7 : 0) + (env.damaged ? 2 : 0)
  }
  // Reefing lines limit opening shock until the canopy can fully inflate.
  const canopy = f.chute === 'open' ? f.design.chutes * Math.min(30000, 420 * q) : 0
  let drag = scale(air, (q * cdArea + canopy) / speed / kg)
  if (wings) {
    // Passive fins: symmetric in forward/backward flow. Project out the
    // streamwise component before applying lift; induced drag loses energy.
    const flow = scale(air, 1/speed)
    const cosine = clamp(dot(axis, flow), -1, 1)
    const normal = sub(axis, scale(flow, cosine))
    const amount = wings*q/kg
    drag = add(drag, scale(flow, amount * (.08 + .8 * dot(normal, normal))))
    drag = sub(drag, scale(normal, amount * 3.2 * cosine))
  }
  if (!lift || !env) return drag
  // Rotate lift about the air track; +90° banks right. Both components
  // are perpendicular to airspeed, so lift itself adds no kinetic energy.
  const right = unit(cross(air, r)), up = cross(right, air)
  const bank = env.bank * DEG
  return sub(drag, add(scale(up, lift * Math.cos(bank) / (speed * kg)), scale(right, lift * Math.sin(bank) / kg)))
}

function properG(f: Flight, b: Body, kg: number, thrust: number, air: Vec, speed: number, q: number, mach: number): number {
  const field = f.precision?.mode === 'perturbed' ? perturbations(f.body,f.r,f.t,kg) : null
  if (f.status !== 'flying') {
    const w = spin(b)
    const gravity = b.mu / (f.env || field ? norm(f.r) : b.radius) ** 3
    const x = (gravity - w*w) * f.r[0], y = (gravity - w*w) * f.r[1], z = gravity * f.r[2]
    if (field) return norm(sub([x,y,z],add(field.tide,field.j2))) / G0
    return Math.hypot(x,y,z) / G0
  }
  const axis = f.rig ? thrustAxis(f.rig, { axis: f.axis, q: f.rig.q }) : f.axis
  let force = scale(f.rig?.swivel?.axis ?? axis, thrust * f.controls.throttle)
  if (f.precision?.ionWatts) force = add(force,scale(f.axis, f.precision.ionWatts*ION_NEWTONS_PER_WATT))
  if (field) force = add(force,scale(field.photon,kg))
  let wings = 0
  if (f.rig && q) for (const part of f.rig.parts) {
    if (part.kind === 'wing' && !part.failed) wings += f.rig.hull?.mounts[part.id].joint?.position ?? 1
  }
  return norm(sub(force, resistance(f, f.r, f.axis, air, speed, q, mach, 1, wings))) / (kg * G0)
}

export function telemetry(f: Flight): Telemetry {
  const b = bodies[f.body], r = norm(f.r), altitude = Math.max(0, r - b.radius)
  const up = scale(f.r, 1/r), east = eastAt(f.r), north = cross(up, east)
  const vertical = dot(f.v, up)
  const surface = sub(f.v, groundVelocity(b, f.r))
  const surfaceSpeed = norm(surface)
  const rho = airDensity(f,b,f.r,r,f.t)
  const air = (f.env || f.precision?.mode === 'perturbed') && rho ? sub(surface, windFor(f,b,f.r,r,f.t)) : surface
  const speed = air === surface ? surfaceSpeed : norm(air)
  const q = .5 * rho * speed ** 2, mach = f.env && rho ? speed / soundSpeed(b, Math.min(altitude,b.atmosphere-1)) : 0
  const kg = mass(f), active = f.stages[0]
  const fuel = active?.fuel > DRY ? active.fuel : 0
  const thrust = fuel ? flow(active) * engineFactor(f) * exhaust(active, rho) : 0
  const available = thrust + (f.precision?.ionWatts ?? 0)*ION_NEWTONS_PER_WATT
  let remaining = kg, deltaV = 0, stageDeltaV = 0
  for (let i = 0; i < f.stages.length; i++) {
    const s = f.stages[i]
    let accessible=s.fuel
    if(f.rig?.hull) {
      const stage=f.design.stages.length-f.stages.length+i
      for(const p of f.rig.parts)if(p.stage===stage&&p.kind==='tank') {
        const m=f.rig.hull.mounts[p.id]
        if(!m.connected)accessible-=m.fuel!
      }
    }
    const dv = accessible > DRY && engineFactor(f, i) ? -engines[s.engine].isp * G0 * Math.log1p(-accessible / remaining) : 0
    if (s === active) stageDeltaV = dv
    deltaV += dv
    remaining -= s.fuel + s.dry
    if(f.rig?.hull) {
      const hub=f.rig.hull.index[`hub:${f.design.stages.length-f.stages.length+i}`]
      if(hub!==undefined)remaining-=f.rig.parts[hub].mass
    }
  }
  const pitch = Math.asin(clamp(dot(f.axis, up), -1, 1)) / DEG
  // At vertical, the tiny lag from updating the local horizon can flip heading by 180°.
  const heading = Math.abs(pitch) > 89.98 ? f.controls.heading : Math.atan2(dot(f.axis, east), dot(f.axis, north)) / DEG
  const longitude = Math.atan2(f.r[1], f.r[0]) - (spin(b) * f.t) % TAU
  return {
    altitude, vertical, speed: norm(f.v), horizontal: norm(sub(f.v, scale(up, vertical))), surfaceSpeed,
    pitch, heading: (heading + 360) % 360, lat: Math.asin(clamp(up[2], -1, 1)) / DEG,
    lon: (longitude / DEG + 540) % 360 - 180,
    mass: kg, fuel, deltaV, stageDeltaV, thrust: available, twr: available * r * r / (kg * b.mu),
    q, density: rho, g: properG(f, b, kg, thrust, air, speed, q, mach), orbit: elements(f, b),
  }
}

function destroy(f: Flight, reason: string): void {
  f.status = 'destroyed'
  f.controls.throttle = 0
  if (f.precision) f.precision.ionWatts = 0
  event(f, reason)
}

function pressureDamage(f: Flight, q: number, braces = 0): void {
  const env = f.env!
  if (q > 170_000 * (1 + .6*braces)) {
    destroy(f, `Structural breakup · ${(q / 1000).toFixed(1)} kPa dynamic pressure`)
    return
  }
  const limit = env.brake ? 45_000 : env.gear ? 65_000 : 90_000
  if (!env.damaged && q > limit) {
    env.damaged = true
    env.brake = env.gear = false
    env.lift = 0
    event(f, `Dynamic pressure exceeded ${limit / 1000} kPa · lost trim, airbrakes and landing gear`)
  }
}

function clearance(f: Flight, b: Body, r: Vec, t: number): number {
  const radius = norm(r), altitude = radius - b.radius
  if ((!f.env && f.precision?.mode !== 'perturbed') || altitude >= 5000) return altitude
  return altitude - terrainHeight(b, r, f.t + t, radius)
}

function contact(f: Flight, b: Body): void {
  const site = f.env || f.precision?.mode === 'perturbed' ? weather(f) : null
  f.r = scale(unit(f.r), b.radius + (site?.elevation ?? 0))
  const ground = groundVelocity(b, f.r)
  const speed = norm(sub(f.v, ground))
  const limit = site?.safeSpeed ?? (f.design.legs ? 8 : 6)
  if(f.rig?.hull && speed) {
    const rig=f.rig,axis=toBody(rig.q,unit(sub(ground,f.v)))
    // Legs and mounts arrest the relative velocity over a 0.2 s stroke.
    loadTree(f,properties(f),{...rig,axis:f.axis,alpha:[0,0,0]},.2,speed/.2,0,axis,0,0,true)
  }
  f.v = ground
  f.controls.throttle = 0
  if (f.precision) f.precision.ionWatts = 0
  if (f.chute === 'open') f.chute = 'cut'
  if (currentSystem()?.fields[b.id].solid === false) {
    destroy(f, `No supporting surface on ${b.name}`)
  } else if (speed > limit) {
    destroy(f, `Impact on ${b.name} at ${speed.toFixed(2)} m/s (limit ${Number(limit.toFixed(2))} m/s)`)
  } else {
    f.status = 'landed'
    event(f, `Touchdown on ${b.name} at ${speed.toFixed(2)} m/s`)
  }
}

function thermal(f: Flight, dt: number, rho: number, speed: number, cooling = COOL_TIME): number {
  // Sutton-Graves stagnation heating with a 1 m nose radius. Ablation consumes
  // excess flux above 35 kW/m²; the remaining hull load cools exponentially.
  const flux = heatFlux(rho, speed) / (f.design.shield ? f.rig?.upgrade?.shield ?? 1 : 1)
  const available = f.ablator * SHIELD_ENERGY
  const absorbed = Math.min(available, Math.max(0, flux - 35000) * dt)
  if (absorbed) {
    f.ablator = (available - absorbed) / SHIELD_ENERGY
    if (!f.ablator) event(f, 'Heat shield depleted')
  }
  const fraction = -Math.expm1(-dt / cooling)
  const net = flux - absorbed / dt
  f.heat = clamp(f.heat + fraction * (net * cooling / HEAT_CAPACITY - f.heat), 0, 1)
  f.peakHeat = Math.max(f.heat, f.peakHeat)
  if (f.heat >= 1) destroy(f, 'Structural failure from aerodynamic heating')
  return net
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

// The pad or landing legs provide reaction torque. A parked spacecraft is
// fixed in the rotating ground frame, not a free gyroscope attempting to
// track local vertical with its reaction wheels through every day/night cycle.
function supported(f: Flight, dt: number): Rotation {
  const rate = spin(bodies[f.body]), half = rate * dt / 2
  const q = compose([0,0,Math.sin(half),Math.cos(half)], f.rig!.q)
  return { q, axis: fromBody(q,[0,0,1]), omega: toBody(q,[0,0,rate]),
    alpha: [0,0,0], saturated: false, tracking: true }
}

function unpowered(f: Flight, dt: number, command: Vec): void {
  if (f.rig) {
    const shape = properties(f)
    f.heat *= Math.exp(-dt / coolingTime(shape))
    const grounded = f.plant && (f.status === 'pad' || f.status === 'landed')
    finishRig(f, shape, grounded ? supported(f,dt) : steer(f, shape, dt, command), dt)
  } else {
    f.axis = slew(f.axis, command, dt)
    f.heat *= Math.exp(-dt / COOL_TIME)
  }
}

// Encke integration: propagate an exact two-body reference; RK4 advances
// only the deviations from that arc. The four accelerations are relative
// to the reference, so a vanishing disturbance leaves no integration drift.
function disturbedArc(f: Flight, b: Body, dt: number, kg: number, axis: Vec, wings: number, ionForce: number) {
  const mid = propagate(f,b.mu,dt/2), end = propagate(f,b.mu,dt)
  function sample(reference: State, time: number, r: Vec, v: Vec) {
    const radius = norm(r), t = f.t + time
    let load = scale(axis,ionForce/kg)
    const field = f.precision!.mode === 'perturbed' ? perturbations(b.id,r,t,kg) : null
    if (field) load = add(load,field.photon)
    const rho = airDensity(f,b,r,radius,t)
    let q = 0, speed = 0, mach = 0
    if (rho) {
      const air = sub(sub(v,groundVelocity(b,r)),windFor(f,b,r,radius,t))
      speed = norm(air)
      q = .5*rho*speed*speed
      mach = speed/soundSpeed(b,Math.min(radius-b.radius,b.atmosphere-1))
      load = sub(load,resistance(f,r,axis,air,speed,q,mach,kg,wings))
    }
    let a = field ? add(load,add(field.j2,field.tide)) : load
    if (r !== reference.r) {
      const correction = sub(scale(reference.r,b.mu/norm(reference.r)**3),scale(r,b.mu/radius**3))
      a = add(a,correction)
    }
    return { a, load, rho, q, speed, mach }
  }
  const k1 = sample(f,0,f.r,f.v).a
  const k2 = sample(mid,dt/2,mid.r,add(mid.v,scale(k1,dt/2))).a
  const middle = sample(mid,dt/2,add(mid.r,scale(k1,dt*dt/4)),add(mid.v,scale(k2,dt/2)))
  const k3 = middle.a
  const k4 = sample(end,dt,add(end.r,scale(k2,dt*dt/2)),add(end.v,scale(k3,dt))).a
  const r = add(end.r,scale(add(k1,add(k2,k3)),dt*dt/6))
  const v = add(end.v,scale(add(add(k1,k4),scale(add(k2,k3),2)),dt/6))
  return { r, v, middle }
}

function disturbedDrift(f: Flight, seconds: number, target?: Vec) {
  const p = f.precision!, b = bodies[f.body]
  let remaining = seconds
  while (remaining > 0 && f.status === 'flying') {
    if (norm(f.r) < b.radius+b.atmosphere) {
      // A direct caller may supply an interval spanning atmospheric entry.
      const h = Math.min(.1,remaining)
      step(f,h,target)
      remaining -= h
      continue
    }
    if (!(f.stages[0]?.fuel > DRY)) p.ionWatts = 0
    const thrust = p.ionWatts*ION_NEWTONS_PER_WATT, rate = thrust/ION_EXHAUST
    const burnout = rate ? f.stages[0].fuel/rate : Infinity
    const shape = f.rig ? properties(f) : undefined, kg = shape?.kg ?? mass(f)
    const command = target ?? aim(f,b)
    let dt = Math.min(remaining, coastLimit(f,terrainLimit(b.id)), burnout)
    // Don't integrate a whole slew's worth of thrust along a single heading.
    if (thrust && (dot(f.axis,command) < .999*norm(command) || (f.rig && norm(f.rig.omega) > .02))) dt = Math.min(dt,.25)
    const arc = (time: number) => {
      const axis = shape ? steer(f,shape,time/2,command).axis : slew(f.axis,command,time/2)
      return disturbedArc(f,b,time,kg-rate*time/2,axis,shape?.wings ?? 0,thrust)
    }
    let next = arc(dt)
    const hit = clearance(f,b,next.r,dt) <= 0
    if (hit) {
      dt = impactTime(dt,t => clearance(f,b,arc(t).r,t))
      next = arc(dt)
    }
    const { q, rho, speed, load, mach } = next.middle, proper = norm(load)
    f.r = next.r
    f.v = next.v
    f.t += dt
    p.ionEnergy += p.ionWatts*dt/3600
    const used = dt === burnout ? f.stages[0].fuel : rate*dt
    consume(f,used,-ION_EXHAUST*Math.log1p(-used/kg))
    f.maxAltitude = Math.max(f.maxAltitude,norm(f.r)-b.radius)
    f.peakQ = Math.max(f.peakQ,q)
    f.peakG = Math.max(f.peakG,proper/G0)
    if (f.env) {
      f.env.maxMach = Math.max(f.env.maxMach,mach)
      f.env.maxLoad = Math.max(f.env.maxLoad,f.peakG)
    }
    const flux = thermal(f,dt,rho,speed,shape ? coolingTime(shape) : COOL_TIME)
    if (shape) finishRig(f,shape,steer(f,shape,dt,command),dt,proper,0,q,flux)
    else f.axis = slew(f.axis,command,dt)
    exposure(f,dt)
    if (hit && f.status === 'flying') contact(f,b)
    remaining -= dt
  }
}

export function drift(f: Flight, seconds: number, target?: Vec): void {
  if (seconds <= 0) return
  if (f.precision?.mode === 'perturbed' || f.precision?.ionWatts) return disturbedDrift(f,seconds,target)
  const b = bodies[f.body], orbit = elements(f, b)
  const peri = orbit.toPeriapsis
  let dt = orbit.periapsis <= 0 && peri !== null && peri > 0 ? Math.min(peri, seconds) : seconds
  let next = propagate(f, b.mu, dt)
  const hit = clearance(f, b, next.r, dt) <= 0
  if (hit) {
    dt = impactTime(dt, t => clearance(f, b, propagate(f, b.mu, t).r, t))
    next = propagate(f, b.mu, dt)
  }
  if (orbit.apoapsis !== null && orbit.toApoapsis !== null && orbit.toApoapsis <= dt) {
    f.maxAltitude = Math.max(f.maxAltitude, orbit.apoapsis)
  }
  f.r = next.r
  f.v = next.v
  f.t += dt
  unpowered(f, dt, target ?? aim(f, b))
  if (f.precision) exposure(f,dt)
  f.maxAltitude = Math.max(f.maxAltitude, norm(f.r) - b.radius)
  if (hit && f.status !== 'destroyed') contact(f, b)
}

function consume(f: Flight, used: number, dv: number): boolean {
  if (!used) return false
  const s = f.stages[0]
  s.fuel -= used
  const depleted = !!f.rig?.hull && !f.precision?.ionWatts && withdrawFuel(f,used)
  f.expended += dv
  if (s.fuel <= DRY) {
    s.fuel = 0
    if (f.plant) f.controls.throttle = 0
    if (f.precision) f.precision.ionWatts = 0
    event(f, `${engines[s.engine].name} propellant exhausted`)
  }
  return depleted
}

function surface(f: Flight, b: Body, dt: number): void {
  const a = spin(b) * dt, cos = Math.cos(a), sin = Math.sin(a)
  const [x, y, z] = f.r
  f.r = [x * cos - y * sin, x * sin + y * cos, z]
  f.v = groundVelocity(b, f.r)
  f.t += dt
  if (f.precision) exposure(f,dt)
}

// Parent bounds these steps to 0.1 s. Midpoint force sampling for gravity,
// thrust direction, air and drag; integrate mass loss by the rocket equation.
export function step(f: Flight, seconds: number, target?: Vec): void {
  if (seconds <= 0) return
  const b = bodies[f.body], s = f.stages[0]
  if (s && s.fuel <= DRY) s.fuel = 0
  const p = f.precision
  if (p && (!s?.fuel || f.status !== 'flying')) p.ionWatts = 0
  const ionForce = (p?.ionWatts ?? 0)*ION_NEWTONS_PER_WATT
  if (f.rig?.hull && f.controls.throttle && f.rig.hull.throttle !== f.controls.throttle) feed(f)
  const chemical = s?.fuel ? flow(s) * engineFactor(f) * f.controls.throttle : 0
  const rate = chemical + ionForce/ION_EXHAUST
  if (!rate && f.status !== 'flying') {
    surface(f, b, seconds)
    unpowered(f, seconds, target ?? aim(f, b))
    return
  }
  const shape = f.rig ? properties(f) : undefined
  const kg = shape?.kg ?? mass(f), env = f.env
  const r = norm(f.r), rho = airDensity(f,b,f.r,r,f.t)
  const field = p?.mode === 'perturbed' ? perturbations(b.id,f.r,f.t,kg) : null
  const available = chemical && f.rig?.hull ? Math.min(s.fuel,feedMass(f)) : s?.fuel
  const burnout = rate ? available / rate : Infinity
  let dt = Math.min(seconds, burnout)
  // Bound the canopy's fastest drag time constant at the reefing transition,
  // especially for many chutes on a light pod in a dense atmosphere.
  if (env && rho && (f.chute === 'open' || f.chute === 'armed')) {
    dt = Math.min(dt, kg / (f.design.chutes * Math.sqrt(2 * rho * 420 * 30000)))
  }
  const used = dt === burnout ? available : rate * dt
  const command = target ?? aim(f, b)
  const thrust = chemical ? chemical * exhaust(s, rho) : 0
  let air = sub(f.v, groundVelocity(b, f.r))
  if ((env || field) && rho) air = sub(air, windFor(f,b,f.r,r,f.t))
  const speed = norm(air), q = 0.5 * rho * speed * speed
  const mach = env && rho ? speed / soundSpeed(b, Math.min(r - b.radius,b.atmosphere-1)) : 0
  const half = shape && steer(f, shape, dt/2, command, thrust,
    q ? resistance(f, f.r, f.axis, air, speed, q, mach, 1, shape.wings) : undefined, q)
  const axis = half?.axis ?? slew(f.axis, command, dt / 2)
  // A balanced vector manifold deflects the resultant, not the chassis.
  // Keep the engine-mount torque and wheel dynamics above and integrate the
  // manifold's independent, rate-limited inertial pointing at mid-step.
  const swivel = f.rig?.swivel
  const direction = swivel ? slew(swivel.axis, swivel.aim, dt / 2) : half ? thrustAxis(f.rig!, half) : axis
  if (f.status !== 'flying') {
    const radial = thrust * dot(f.r, direction) / (r * kg)
    let support = b.mu / (r*r) - dot(f.v, f.v) / r
    if (field) support -= dot(f.r,add(field.j2,add(field.tide,field.photon)))/r
    if (radial <= support) {
      if (swivel) swivel.axis = slew(swivel.axis, swivel.aim, dt)
      surface(f, b, dt)
      const point = target ?? aim(f, b)
      const depleted = consume(f, used, used ? -exhaust(s, rho) * Math.log1p(-used / kg) : 0)
      if (shape) {
        f.heat *= Math.exp(-dt / coolingTime(shape))
        finishRig(f, shape, f.plant ? supported(f,dt) : steer(f, shape, dt, point, thrust), dt, support, thrust)
      } else unpowered(f, dt, point)
      f.peakG = Math.max(f.peakG, support / G0)
      if (env) env.maxLoad = Math.max(env.maxLoad, f.peakG)
      if (depleted) resolveDepletion(f)
      if (seconds > dt && f.status !== 'destroyed') step(f, seconds - dt, target)
      return
    }
    f.status = 'flying'
    event(f, `Liftoff from ${b.name}`)
  }

  if (env && q > 45_000) {
    f.peakQ = Math.max(f.peakQ, q)
    env.maxMach = Math.max(env.maxMach, mach)
    pressureDamage(f, q, shape?.braces)
    if (f.status !== 'flying') return
  }
  if (f.chute === 'armed' && rho && dot(f.r, f.v) < 0 && speed < 230 && q < 18000 &&
      r - b.radius - (env ? terrainHeight(b, f.r, f.t, r) : 0) < 4500) {
    f.chute = 'open'
    event(f, 'Parachutes deployed')
  }
  let a0 = sub(sub(scale(direction, thrust / kg), scale(f.r, b.mu / r ** 3)), resistance(f, f.r, axis, air, speed, q, mach, kg, shape?.wings))
  if (field) a0 = add(a0,add(field.j2,add(field.tide,field.photon)))
  if (ionForce) a0 = add(a0,scale(axis,ionForce/kg))
  const midR = add(f.r, scale(f.v, dt / 2)), midV = add(f.v, scale(a0, dt / 2))
  const radius = norm(midR), midRho = airDensity(f,b,midR,radius,f.t + dt/2)
  let midAir = sub(midV, groundVelocity(b, midR))
  if ((env || field) && midRho) midAir = sub(midAir, windFor(f,b,midR,radius,f.t+dt/2))
  const midSpeed = norm(midAir), midQ = 0.5 * midRho * midSpeed * midSpeed
  const midMach = env && midRho ? midSpeed / soundSpeed(b, Math.min(radius - b.radius,b.atmosphere-1)) : 0
  const chemicalVe = chemical ? exhaust(s, midRho) : 0
  const ve = ionForce ? (chemical*chemicalVe + ionForce)/rate : chemicalVe
  const dv = -ve * Math.log1p(-used / kg)
  const drag = resistance(f, midR, axis, midAir, midSpeed, midQ, midMach, kg - used / 2, shape?.wings)
  const vector = ionForce ? scale(add(scale(direction,chemical*chemicalVe),scale(axis,ionForce)),1/(rate*ve)) : direction
  let load = sub(scale(vector, dv / dt), drag)
  const midField = field ? perturbations(b.id,midR,f.t+dt/2,kg-used/2) : null
  if (midField) load = add(load,midField.photon)
  let acceleration = sub(load, scale(midR, b.mu / radius ** 3))
  if (midField) acceleration = add(acceleration,add(midField.j2,midField.tide))
  const position = (t: number) => add(add(f.r, scale(f.v, t)), scale(acceleration, t * t / 2))
  const end = position(dt), hit = clearance(f, b, end, dt) <= 0
  if (hit) dt = impactTime(dt, t => clearance(f, b, position(t), t))
  if (swivel) swivel.axis = slew(swivel.axis, swivel.aim, dt)
  f.r = hit ? position(dt) : end
  f.v = add(f.v, scale(acceleration, dt))
  f.t += dt
  const proper = norm(load)
  if (!shape) f.axis = slew(f.axis, command, dt)
  f.peakG = Math.max(f.peakG, proper / G0)
  f.peakQ = Math.max(f.peakQ, q, midQ)
  f.maxAltitude = Math.max(f.maxAltitude, r - b.radius, norm(f.r) - b.radius)
  const burned = hit ? Math.min(used, rate * dt) : used
  if (p) {
    p.ionEnergy += p.ionWatts*dt/3600
    exposure(f,dt)
  }
  const depleted = consume(f, burned, hit ? -ve * Math.log1p(-burned / kg) : dv)
  const flux = thermal(f, dt, midRho, midSpeed, shape ? coolingTime(shape) : COOL_TIME)
  if (shape) {
    const force = chemical * chemicalVe
    const pose = steer(f, shape, dt, command, force, midQ ? scale(drag, kg - used/2) : undefined, midQ, half!.q)
    finishRig(f, shape, pose, dt, proper, force, midQ, flux)
  }
  if (depleted) resolveDepletion(f)
  if (env) {
    env.maxMach = Math.max(env.maxMach, mach, midMach)
    env.maxLoad = Math.max(env.maxLoad, f.peakG)
    if (f.status === 'flying' && midQ > 45_000 && midQ > q) pressureDamage(f, midQ, shape?.braces)
  }
  if (hit && f.status === 'flying') contact(f, b)
  if (seconds > dt && f.status === 'flying') step(f, seconds - dt, target)
}
