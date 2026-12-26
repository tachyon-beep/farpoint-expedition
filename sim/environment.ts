import type { FrontierAction, Weather } from './frontier.ts'
import { clamp, DEG, dot, norm, scale, sub } from './math.ts'
import { bodies, ephemeris, railSystem } from './orbit.ts'
import { currentSystem } from './system.ts'
import { mass } from './flight.ts'
import type { Body, Flight, Vec } from './types.ts'

const TAU = 2 * Math.PI

// Relief is fixed to the body, not the run seed. Each entry gives an upper
// bound in metres, a phase, and lowland / upland / mountain biome names.
const relief: Record<string, [number, number, string, string, string]> = {
  kiln:   [4400, 1.8, 'Lava plains', 'Basalt shelves', 'Volcanic cones'],
  haven:  [3900, 0.5, 'Lowlands', 'Foothills', 'Alpine ridges'],
  lune:   [3400, 3.1, 'Dark maria', 'Crater fields', 'Bright highlands'],
  iris:   [1800, 4.2, 'Dust basins', 'Rubble fields', 'Fault scarps'],
  vesper: [4800, 2.7, 'Sulfur pans', 'Fold belts', 'Shield volcanoes'],
  cinder: [2800, 0.8, 'Ash plains', 'Lava flows', 'Caldera rims'],
  calyx:  [3600, 3.9, 'Ice sheets', 'Fractured ice', 'Cryovolcanoes'],
  talus:  [4200, 5.6, 'Sand seas', 'Mesas', 'Escarpments'],
  rime:   [3200, 2.1, 'Frost plains', 'Glaciers', 'Ice spires'],
}

// Sample in body-fixed Cartesian coordinates so the map has neither a
// longitude seam nor a pole singularity. Long swells break into shorter ridges.
export function elevation(body: string, lat: number, lon: number): number {
  const field = currentSystem()?.fields[body], region = relief[body]
  const height = field?.relief ?? region?.[0]
  if (!height) return 0
  const phase = field?.terrain ?? region[1]
  const z = Math.sin(lat * DEG)
  const belt = field && (body === 'haven' || body === 'lune')
    ? clamp((Math.abs(z)-Math.sin(5*DEG))/.14,0,1)
    : body === 'haven' ? clamp((Math.abs(z) - .015) / .14, 0, 1) : 1
  if (!belt) return 0
  const c = Math.cos(lat * DEG), x = c * Math.cos(lon * DEG), y = c * Math.sin(lon * DEG)
  const swell = Math.sin(4*x + 3*y - 2*z + phase) * Math.cos(5*y + 4*z - phase)
  const hills = Math.sin(12*x - 9*y + 7*z + phase + 2*swell) * Math.cos(11*y - 8*z)
  const ridge = Math.abs(Math.sin(61*x + 41*y - 57*z + 5*hills + phase))
  const rock = Math.sin(185*x - 120*y + 95*z + phase) * Math.cos(145*y + 95*z)
  const h = .4 + .24*swell + .13*hills + .15*ridge + .08*rock
  // Smooth the transition off Haven's sea-level equatorial launch belt.
  return height * belt**2 * (3 - 2*belt) * Math.max(0, h)
}

function regionAt(body: string, lat: number, height: number): string {
  if (body === 'sol') return 'Photosphere'
  if (body === 'brume') return Math.abs(lat) > 65 ? 'Polar vortex' : Math.cos(12 * lat * DEG) > 0 ? 'Cloud zones' : 'Storm belts'
  if (body === 'haven') {
    if (Math.abs(lat) > 72) return 'Polar ice'
    if (height < 10) return 'Equatorial flats'
  }
  const region = relief[body], field = currentSystem()?.fields[body]
  const ratio = height / (field?.relief ?? region[0])
  if (!region) return ratio < .4 ? 'Regolith' : ratio < .6 ? 'Broken crust' : 'Exposed rock'
  return region[ratio < .4 ? 2 : ratio < .6 ? 3 : 4]
}

export function biome(body: string, lat: number, lon: number): string {
  return regionAt(body, lat, elevation(body, lat, lon))
}

export function spin(b: Body): number {
  return b.rotation ? TAU / b.rotation : 0
}

export function groundVelocity(b: Body, r: Vec): Vec {
  const w = spin(b)
  return [-w * r[1], w * r[0], 0]
}

function longitude(b: Body, r: Vec, t: number): number {
  return ((Math.atan2(r[1], r[0]) - (spin(b) * t) % TAU) / DEG + 540) % 360 - 180
}

export function terrainHeight(b: Body, r: Vec, t: number, radius: number): number {
  return elevation(b.id, Math.asin(clamp(r[2] / radius, -1, 1)) / DEG, longitude(b, r, t))
}

// Average grade over a 20 m baseline. At either pole take both differences
// along meridians, instead of dividing by the vanishing parallel radius.
export function slopeAt(b: Body, lat: number, lon: number): number {
  const d = 10 / b.radius / DEG
  const north = elevation(b.id, lat + d, lon) - elevation(b.id, lat - d, lon)
  const parallel = Math.cos(lat * DEG)
  const east = parallel < d * DEG
    ? elevation(b.id, lat + d, lon + 90) - elevation(b.id, lat - d, lon + 90)
    : elevation(b.id, lat, lon + d / parallel) - elevation(b.id, lat, lon - d / parallel)
  return Math.atan(Math.hypot(north, east) / 20) / DEG
}

export function density(b: Body, altitude: number): number {
  return altitude >= b.atmosphere || !b.atmosphere ? 0 : b.rho * Math.exp(-Math.max(0, altitude) / b.scaleHeight)
}

export function soundSpeed(b: Body, altitude: number): number {
  if (altitude >= b.atmosphere || !b.atmosphere) return 0
  const surface = b.id === 'haven' ? 340 : b.id === 'vesper' ? 295 : 930
  const h = Math.max(0, altitude) / b.scaleHeight
  return surface * (1 - .07 * Math.min(2, h) + .025 * clamp(h - 2, 0, 5))
}

export function heatFlux(rho: number, speed: number): number {
  return 1.83e-4 * Math.sqrt(rho) * speed ** 3
}

// Zonal jets and travelling waves, sampled in body coordinates, expressed
// in inertial axes. No random draws: a replay or a preview sees the same sky.
export function windAt(b: Body, r: Vec, radius: number, t: number, seed: number): Vec {
  const altitude = radius - b.radius
  if (altitude >= b.atmosphere || !b.atmosphere) return [0, 0, 0]
  const lat = Math.asin(clamp(r[2] / radius, -1, 1))
  const lon = longitude(b, r, t)
  const radar = Math.max(0, altitude - elevation(b.id, lat / DEG, lon))
  const phase = TAU * (Math.imul(currentSystem()?.fields[b.id].weather ?? seed, 2654435761) >>> 0) / 2**32
  const wave = 3 * lon * DEG + phase + t / 720
  const h = radar / b.scaleHeight
  const jet = h * Math.exp(1 - h)
  const factor = b.id === 'haven' ? 1 : b.id === 'vesper' ? 2.8 : 8
  const strength = factor * (.9 + 27 * jet) * Math.min(1, (b.atmosphere - altitude) / b.scaleHeight)
  const east = strength * (.7 * Math.cos(5*lat) + .3 * Math.sin(wave + h))
  const north = strength * .4 * Math.cos(2*wave + 3*lat - h)
  // East and north basis vectors tapered by cos(latitude) for polar continuity.
  const x = r[0] / radius, y = r[1] / radius, z = r[2] / radius
  return [-y*east - x*z*north, x*east - y*z*north, (x*x + y*y)*north]
}

// Solar longitude in the equatorial frame, zero on +X. On a moon the
// seasonal clock follows its planet, not the short local sidereal month.
export function season(b: Body, t: number, mode: 'perturbed' | 'patched' = 'perturbed'): number {
  if (!b.parent) return 0
  const planet = bodies[b.parent].parent ? b.parent : b.id
  const r = mode === 'perturbed' ? railSystem(t)[planet].r : ephemeris(planet,t).r
  return (Math.atan2(r[1], r[0]) / DEG + 360) % 360
}

// Same phase field for wind, atmospheric density and suspended dust. The
// travelling front fades at the poles where local longitude is ill-defined.
function front(f: Flight, b: Body, r: Vec, radius: number, t: number) {
  const phase = TAU * (Math.imul(currentSystem()?.fields[b.id].weather ?? f.precision!.seed, 2246822519) >>> 0) / 2**32
  const z = r[2]/radius, lon = longitude(b, r, t) * DEG
  const seasonal = z*Math.sin(season(b, t)*DEG)
  return .4*seasonal + .6*Math.sin(phase + t/3100 + 2*lon + 3*z) * (1-z*z)
}

export function suspendedDust(f: Flight, b: Body, r: Vec, radius: number, t: number): number {
  if (f.precision?.mode !== 'perturbed' || !b.atmosphere || radius >= b.radius + b.atmosphere) return 0
  const loading = b.id === 'vesper' ? 1.2 : b.id === 'brume' ? .7 : .14
  return loading * (.08 + Math.max(0, 1.7*front(f,b,r,radius,t))**3) * Math.exp(-Math.max(0, radius-b.radius)/(.45*b.scaleHeight))
}

// Blend off the stock hard vacuum boundary over the final two scale heights.
// A second, much hotter population survives beyond it at nanogram/litre
// densities. Its co-rotation still removes orbital energy over many passes.
export function airDensity(f: Flight, b: Body, r: Vec, radius: number, t: number): number {
  const h = radius - b.radius
  if (f.precision?.mode !== 'perturbed' || !b.atmosphere) return density(b,h)
  const x = (h-b.atmosphere)/b.scaleHeight
  if (x > 24) return 0
  const variation = front(f,b,r,radius,t)
  const fraction = clamp(-x/2, 0, 1)
  const blend = fraction*fraction*(3-2*fraction)
  const thin = 2e-9 * b.rho * Math.exp(-x/1.5 + .85*variation)
  return thin*(1-blend) + density(b,h)*blend*(1+.21*variation)
}

export function windFor(f: Flight, b: Body, r: Vec, radius: number, t: number): Vec {
  const wind = windAt(b,r,radius,t,f.env?.seed ?? f.precision?.seed ?? 0)
  if (f.precision?.mode !== 'perturbed' || radius >= b.radius + b.atmosphere) return wind
  return scale(wind, 1 + .65*front(f,b,r,radius,t) + suspendedDust(f,b,r,radius,t))
}

export function groundRating(f: Flight, b: Body, slope?: number) {
  const radius = norm(f.r), z = f.r[2]/radius, lon = longitude(b,f.r,f.t)*DEG
  slope ??= slopeAt(b,Math.asin(clamp(z,-1,1))/DEG,lon/DEG)
  const phase = currentSystem()?.fields[b.id].geology ?? TAU * (Math.imul(f.precision?.seed ?? 0, 3266489917) >>> 0) / 2**32
  const soil = .5 + .5*Math.sin(phase + 13*z + 9*Math.cos(lon)*(1-z*z))
  const icy = b.id === 'rime' || b.id === 'calyx' || (b.id === 'haven' && Math.abs(z) > .95)
  // Pa allowable pad pressure; friction is progressively spent resisting
  // downslope gravity. Pads provide 1.2 m², or 3 m² on extended landing legs.
  const bearing = b.id === 'sol' || b.id === 'brume' ? 0 : 25_000 + 275_000*soil**2
  const grip = (icy ? .38 : .95) * (.6 + .4*soil) / (1 + suspendedDust(f,b,f.r,radius,f.t))
  const load = mass(f)*b.mu/b.radius**2 / (f.env?.gear ? 3 : 1.2)
  const traction = clamp(grip - Math.tan(slope*DEG), 0, 1)*Math.min(1, bearing/load)
  return { bearing, traction }
}

export function weather(f: Flight): Weather {
  const b = bodies[f.body], r = norm(f.r), altitude = r - b.radius
  const lat = Math.asin(clamp(f.r[2] / r, -1, 1)) / DEG, lon = longitude(b, f.r, f.t)
  const height = elevation(b.id, lat, lon), slope = slopeAt(b, lat, lon)
  const limit = f.env?.gear ? 8 : 6
  const wind = windFor(f,b,f.r,r,f.t)
  const air = sub(sub(f.v, groundVelocity(b, f.r)), wind)
  const rho = airDensity(f,b,f.r,r,f.t)
  const sound = soundSpeed(b, rho ? Math.min(altitude, b.atmosphere-1) : altitude), airspeed = sound ? norm(air) : 0
  const solid = currentSystem()?.fields[b.id].solid ?? true
  const support = f.precision?.mode === 'perturbed' ? Math.sqrt(groundRating(f,b,slope).traction) : 1
  return {
    elevation: height, radar: Math.max(0, altitude - height), slope, biome: regionAt(b.id, lat, height),
    wind, airspeed, mach: sound ? airspeed / sound : 0, soundSpeed: sound,
    angleOfAttack: airspeed ? Math.acos(clamp(dot(f.axis, air) / airspeed, -1, 1)) / DEG : 0,
    heatFlux: heatFlux(rho, airspeed), safeSpeed: solid ? support * Math.max(2, limit - .2 * Math.max(0, slope - 5)) : 0,
  }
}

export function trim(f: Flight, a: Extract<FrontierAction, { op: 'trim' }>): void {
  const env = f.env
  if (!env) throw new Error('Aerodynamic trim requires Frontier mode')
  if (a.gear === undefined && a.lift === undefined && a.bank === undefined && a.brake === undefined) throw new Error('Supply at least one trim setting')
  if (env.damaged) throw new Error('Aerodynamic controls and landing gear lost to dynamic pressure')
  if (a.gear && !f.design.legs) throw new Error('No landing gear fitted')
  if (a.gear !== undefined) env.gear = a.gear
  if (a.lift !== undefined) env.lift = a.lift
  if (a.bank !== undefined) env.bank = a.bank
  if (a.brake !== undefined) env.brake = a.brake
}
