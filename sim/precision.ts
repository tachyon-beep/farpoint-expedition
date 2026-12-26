import { groundRating, season, suspendedDust } from './environment.ts'
import { DRY, mass } from './flight.ts'
import { add, cross, dot, norm, scale, sub, unit } from './math.ts'
import { bodies, ephemeris, railSystem } from './orbit.ts'
import type { Flight, State, Vec } from './types.ts'

/** Opt-in state only. Wh are accumulated until the next power settlement;
 * dose is integrated in µSv; dustFilm is the optical depth on the array. */
export interface Precision {
  mode: 'patched' | 'perturbed'
  seed: number
  ionWatts: number
  ionEnergy: number
  dustFilm: number
  radiationDose: number
}

export function makePrecision(f: Flight, seed: number): Precision {
  return f.precision = { mode: 'perturbed', seed, ionWatts: 0, ionEnergy: 0, dustFilm: 0, radiationDose: 0 }
}

// 64% of electrical power becomes jet kinetic energy, P = ṁ ve² / 2.
// The thruster sits on the centreline, independent of main-engine gimbal.
export const ION_EXHAUST = 30000 // m/s
export const ION_NEWTONS_PER_WATT = 2 * .64 / ION_EXHAUST

export function ion(f: Flight, watts: number): void {
  if (!f.precision) throw new Error('Electric propulsion not fitted')
  if (!Number.isFinite(watts) || watts < 0 || watts > 1000) throw new Error('Ion drive requires 0–1000 W')
  if (watts && f.status !== 'flying') throw new Error('Ion drive requires free flight')
  if (watts && !(f.stages[0]?.fuel > DRY)) throw new Error('Ion drive needs active-stage propellant')
  if (watts && f.plant && (!f.plant.feedOpen || !f.plant.bus.payload || f.plant.work)) {
    throw new Error('Open feed, power payload and finish service before ion thrust')
  }
  f.precision.ionWatts = watts
}

const system = Object.values(bodies)
const J2: Record<string, number> = {
  sol: 2e-7, kiln: 6e-5, haven: .00108, lune: .00021, iris: .002,
  vesper: .0005, cinder: .0003, brume: .0147, calyx: .0009, talus: .0012, rime: .0008,
}

interface Frame { r: Vec; a: Vec }
let lastEpoch = NaN
let frames: Record<string, Frame>
// A fleet traverses the same integration epochs one vehicle at a time. Reuse
// the immutable field, never a trajectory or a rounded/interpolated force.
const recentOrigins = new Map<number, Record<string, Frame>>()

// Heliocentric positions and inertial accelerations of the rail origins.
// Subtract the latter, not a constant parent acceleration: it includes
// the indirect terms and is the same physical field on either side of an SOI.
function origins(t: number): Record<string, Frame> {
  if (lastEpoch === t) return frames
  const previous = recentOrigins.get(t)
  if (previous) {
    lastEpoch = t
    return frames = previous
  }
  const rails = railSystem(t), map: Record<string, Frame> = {}
  let reflex: Vec = [0,0,0]
  for (const b of system) {
    const state = rails[b.id]
    if (!b.parent) { map[b.id] = state; continue }
    const parent = map[b.parent]
    const origin = b.parent === 'sol' ? state : { r: add(parent.r,state.r), a: add(parent.a,state.a) }
    map[b.id] = origin
    reflex = add(reflex, scale(origin.r, b.mu / norm(origin.r)**3))
  }
  for (const b of system) {
    const origin = map[b.id]
    map[b.id] = { r: origin.r, a: add(origin.a, reflex) }
  }
  if (recentOrigins.size >= 256) recentOrigins.clear()
  recentOrigins.set(t, map)
  lastEpoch = t
  return frames = map
}

/** Circular-rail sky for the stock power integrator, including a moon's
 * parent shadow. Keep the original arithmetic for benchmark compatibility. */
export function patchedSky(body: string, r: Vec, t: number) {
  const b = bodies[body]
  if (!b.parent) return { solar: r, distance: norm(r), shadow: -1 }
  const parent = bodies[b.parent], local = add(ephemeris(body, t).r, r)
  const solar = parent.parent ? add(ephemeris(parent.id, t).r, local) : local
  const distance = norm(solar)
  const limb = (v: Vec, radius: number) => dot(v, solar) / distance - Math.sqrt(Math.max(0, dot(v, v) - radius ** 2))
  let shadow = limb(r, b.radius)
  if (parent.parent) shadow = Math.max(shadow, limb(local, parent.radius))
  return { solar, distance, shadow }
}

/** Sol-to-craft vector (m), distance (m), signed limb margin (positive
 * means umbra). Treat the source as a point; test only the finite light ray. */
export function precisionSky(body: string, r: Vec, t: number) {
  const map = origins(t), solar = add(map[body].r, r), distance = norm(solar)
  let shadow = -distance
  for (const b of system) {
    if (!b.parent) continue
    const relative = b.id === body ? r : sub(solar, map[b.id].r)
    const along = dot(relative, solar) / distance
    if (along >= distance) continue
    const tangent = Math.sqrt(Math.max(0, dot(relative, relative) - b.radius**2))
    shadow = Math.max(shadow, along - tangent)
  }
  return { solar, distance, shadow }
}

/** Perturbing acceleration components (m/s²), excluding the central monopole,
 * air and propulsion. The optical model uses 7 m² projected area, CR = 1.4. */
export function perturbations(body: string, r: Vec, t: number, kg: number) {
  const map = origins(t), { solar, distance, shadow } = precisionSky(body,r,t)
  const irradiance = shadow > 0 ? 0 : 1361 * (bodies.haven.distance/distance)**2
  const photon = scale(solar, irradiance*7*1.4 / (299792458*distance*kg))
  const tide = scale(map[body].a, -1), j2: Vec = [0,0,0]
  for (const b of system) {
    const d = b.id === body ? r : sub(solar, map[b.id].r)
    const squared = dot(d,d), g = b.mu / (squared*Math.sqrt(squared))
    const k = 1.5*J2[b.id]*g*b.radius**2/squared, z = 5*d[2]**2/squared
    for (let i = 0; i < 3; i++) {
      if (b.id !== body) tide[i] -= g*d[i]
      j2[i] += k*d[i]*(z - (i === 2 ? 3 : 1))
    }
  }
  return { tide, j2, photon, irradiance }
}

/** Instantaneous elliptic restricted-three-body reference, not a force or a
 * fixed station. Parent-centred inertial r/v include radial expansion. Other
 * bodies, J2 and photon pressure cause real drift from these references. */
export function lagrange(id: string, t: number, point: 1 | 2 | 3 | 4 | 5): State {
  const b = bodies[id]
  if (!b?.parent) throw new Error('Select an orbiting secondary for a Lagrange region')
  const { r, v } = railSystem(t)[id]
  if (point === 4 || point === 5) {
    const pole = unit(cross(r,v)), sine = (point === 4 ? 1 : -1)*Math.sqrt(3)/2
    const rotate = (x: Vec) => add(scale(x, .5), scale(cross(pole,x), sine))
    return { r: rotate(r), v: rotate(v) }
  }
  // Collinear coordinate in units of the current separation, parent at 0,
  // secondary at 1. The rotating-frame residual is monotone on each interval.
  const fraction = b.mu / (bodies[b.parent].mu + b.mu)
  let lo = point === 1 ? 0 : point === 2 ? 1 : -2
  let hi = point === 1 ? 1 : point === 2 ? 2 : 0
  for (let i = 0; i < 54; i++) {
    const x = (lo+hi)/2
    const residual = x - fraction - (1-fraction)*Math.sign(x)/x**2 - fraction*Math.sign(x-1)/(x-1)**2
    if (residual < 0) lo = x
    else hi = x
  }
  return { r: scale(r,hi), v: scale(v,hi) }
}

/** Effective solar array optical depth, including retained deposits. */
export function dustDepth(f: Flight): number {
  return f.precision ? f.precision.dustFilm + suspendedDust(f,bodies[f.body],f.r,norm(f.r),f.t) : 0
}

/** Unshielded dose rate (µSv/h). Storms share a source epoch across vessels,
 * propagate radially at 500 km/s, and are attenuated by atmospheric column. */
export function radiationRate(f: Flight): number {
  if (!f.precision) return 0
  const b = bodies[f.body], radius = norm(f.r), altitude = Math.max(0, radius-b.radius)
  const distance = f.precision.mode === 'perturbed' ? norm(add(origins(f.t)[b.id].r,f.r)) : patchedSky(b.id,f.r,f.t).distance
  const offset = (Math.imul(f.precision.seed, 2654435761) >>> 0) / 2**32
  const phase = (f.t-distance/500000)/172800 + offset
  const pulse = Math.max(0, 1 - Math.abs(phase-Math.round(phase))*40)**2
  const belt = (b.id === 'brume' ? 1500 : b.id === 'haven' ? 120 : 0)
    * Math.exp(-((radius/b.radius-1.9)**2)/.18) * (1-(f.r[2]/radius)**2)
  const shield = b.atmosphere ? Math.exp(-7*b.rho*Math.exp(-altitude/b.scaleHeight)) : 1
  return shield * (8 + belt + (12+1800*pulse)*(bodies.haven.distance/distance)**2)
}

/** Integrate the accepted interval ending at f.t, including on docked craft.
 * Dust approaches an optical saturation depth of 2; retained film remains
 * after leaving the atmosphere until the array is serviced. */
export function exposure(f: Flight, dt: number): void {
  const p = f.precision
  if (!p) return
  p.radiationDose += radiationRate(f)*dt/3600
  const suspended = suspendedDust(f,bodies[f.body],f.r,norm(f.r),f.t)
  if (suspended) p.dustFilm += (2-p.dustFilm)*-Math.expm1(-dt*suspended/86400)
}

/** Dimensionless usable fraction of surface work rate, including slope,
 * friction and load divided by pad bearing capacity. */
export function surfaceFactor(f: Flight): number {
  if (!f.precision) return 1
  return groundRating(f,bodies[f.body]).traction
}

export function environmentReadings(f: Flight): Record<string, number> {
  const p = f.precision
  if (!p) return {}
  const b = bodies[f.body], dust = dustDepth(f), { bearing, traction } = groundRating(f,b)
  const forces = p.mode === 'perturbed' ? perturbations(b.id,f.r,f.t,mass(f)) : undefined
  let irradiance = forces?.irradiance ?? 0
  if (!forces) {
    const sky = patchedSky(b.id,f.r,f.t)
    if (sky.shadow <= 0) irradiance = 1361*(bodies.haven.distance/sky.distance)**2
  }
  return {
    ionWatts: p.ionWatts, ionThrust: p.ionWatts*ION_NEWTONS_PER_WATT,
    solarFlux: irradiance*Math.exp(-dust), radiationRate: radiationRate(f), radiationDose: p.radiationDose,
    dust, season: season(b,f.t,p.mode), bearing, traction,
    j2Accel: forces ? norm(forces.j2) : 0, tideAccel: forces ? norm(forces.tide) : 0,
    photonAccel: forces ? norm(forces.photon) : 0,
  }
}
