import { add, cross, DEG, dot, norm, scale, sub } from './math.ts'
import { currentSystem } from './system.ts'
import type { Precision } from './precision.ts'
import type { Body, Flight, Orbit, State, Vec } from './types.ts'

const TAU = 2 * Math.PI
const wrap = (angle: number) => angle - TAU * Math.floor(angle / TAU)
const periodAt = (r: number, mu: number) => TAU * r / Math.sqrt(mu / r)

// Circular rails, all referred to the same inertial axes. A zero spin period
// in the catalogue definition requests synchronous rotation, not a stationary body.
const star: Body = {
  id: 'sol', name: 'Sol', color: '#ffce84', radius: 185e6, mu: 1.32e18, rotation: 510000,
  parent: null, distance: 0, phase: 0, inclination: 0, soi: 1e15,
  atmosphere: 0, rho: 0, scaleHeight: 0,
}
function satellite(parent: Body, id: string, name: string, color: string, radius: number, mu: number,
  distance: number, phase: number, inclination: number, rotation = 0,
  atmosphere = 0, rho = 0, scaleHeight = 0): Body {
  return {
    id, name, color, radius, mu, parent: parent.id, distance, phase, inclination,
    rotation: rotation || periodAt(distance, parent.mu), soi: distance * (mu / parent.mu) ** 0.4,
    atmosphere, rho, scaleHeight,
  }
}

const haven = satellite(star, 'haven', 'Haven', '#57bce7', 800000, 6.28e12, 14.8e9, 0, 0, 28800, 80000, 1.225, 8000)
const vesper = satellite(star, 'vesper', 'Vesper', '#c38bda', 710000, 4.6e12, 21.7e9, 61, 0, 58600, 120000, 3.1, 11900)
const brume = satellite(star, 'brume', 'Brume', '#6c92d8', 5200000, 3.2e14, 42e9, 242, 1.2, 21600, 420000, 12, 36000)
const historical = [
  star,
  satellite(star, 'kiln', 'Kiln', '#de7950', 430000, 1.35e12, 8.1e9, 292, 3.5, 114000),
  haven,
  satellite(haven, 'lune', 'Lune', '#c7c6bb', 220000, 8e10, 14e6, 75, 0),
  satellite(haven, 'iris', 'Iris', '#dca768', 92000, 7e9, 36e6, 207, 11),
  vesper,
  satellite(vesper, 'cinder', 'Cinder', '#c46a59', 125000, 2.24e10, 10.2e6, 25, 4),
  brume,
  satellite(brume, 'calyx', 'Calyx', '#9adce0', 390000, 4.9e11, 80e6, 129, 0),
  satellite(brume, 'talus', 'Talus', '#e0ba65', 280000, 1.75e11, 272e6, 342, 8.2),
  satellite(star, 'rime', 'Rime', '#d4e8f1', 365000, 7.4e11, 65e9, 165, 7.1, 44000),
]
const fixed: Record<string, Body> = Object.freeze(Object.fromEntries(historical.map(b => [b.id, Object.freeze(b)])))
const catalogue = () => currentSystem()?.bodies ?? fixed
// Existing consumers index by id. Keep the map as an invocation-local view,
// including enumeration and own-property checks; never exchange its contents.
export const bodies: Record<string, Body> = new Proxy({}, {
  get: (_, key) => Reflect.get(catalogue(), key),
  has: (_, key) => Reflect.has(catalogue(), key),
  ownKeys: () => Object.keys(catalogue()),
  getOwnPropertyDescriptor: (_, key) => {
    const d = Object.getOwnPropertyDescriptor(catalogue(), key)
    if (d) return {...d, configurable:true}
  },
  set: () => false, deleteProperty: () => false, defineProperty: () => false,
  preventExtensions: () => false, setPrototypeOf: () => false,
})

// Restricted elliptic system. The catalogue distance and phase are the
// semimajor axis and initial mean longitude. All inclinations refer to +Z;
// the tilted planetary planes also give a real seasonal solar declination.
const rails = [
  // id, eccentricity, inclination, node, argument of periapsis (degrees)
  ['kiln', .174, 6, 48, 29], ['haven', .022, 18, 0, 0],
  ['lune', .044, 21, 11, 52], ['iris', .119, 29, 18, 95],
  ['vesper', .065, 12, 41, 61], ['cinder', .084, 16, 33, 82],
  ['brume', .045, 3.2, 14, 123], ['calyx', .018, 4.1, 16, 200],
  ['talus', .098, 9.4, 5, 46], ['rime', .212, 14, 95, 240],
] as const

function ellipse(b: Body, mu: number, e: number, inclination: number, node: number, peri: number) {
  const { id, distance:a } = b
  const ci = Math.cos(inclination * DEG), si = Math.sin(inclination * DEG)
  const cn = Math.cos(node * DEG), sn = Math.sin(node * DEG)
  const axis = (angle: number): Vec => {
    const c = Math.cos(angle * DEG), s = Math.sin(angle * DEG)
    return [c*cn - s*ci*sn, c*sn + s*ci*cn, s*si]
  }
  return { id, a, mu, e, mean: (b.phase - peri - node)*DEG, rate: Math.sqrt(mu/a**3),
    p: axis(peri), q: scale(axis(peri+90), Math.sqrt(1-e*e)) }
}

interface Rail extends State { a: Vec }
interface RailModel {
  list: readonly Body[]
  children: Record<string,Body[]>
  planets: Body[]
  ellipses: {id:string;a:number;mu:number;e:number;mean:number;rate:number;p:Vec;q:Vec}[]
  systemMu: (b: Body) => number
  epoch: number
  snapshot: Record<string,Rail>
}
function compile(): RailModel {
  const system = currentSystem(), map = system?.bodies ?? fixed
  // Persisted maps may have had their object keys sorted by a serializer.
  // Reconstruct parent-first order explicitly, with a stable force sum.
  const list = Object.values(map)
  if (system) {
    const depth = (b: Body) => !b.parent ? 0 : b.parent==='sol' ? 1 : 2
    list.sort((a,b) => depth(a)-depth(b) || (a.id<b.id?-1:a.id>b.id?1:0))
  }
  const children: Record<string, Body[]> = Object.fromEntries(list.map(b => [b.id, list.filter(c => c.parent === b.id)]))
  const systemMu = (b: Body) => b.mu + children[b.id].reduce((sum, c) => sum+c.mu, 0)
  const planets = list.filter(b => b.parent && children[b.id].length)
  const ellipses = system ? list.filter(b => b.parent).map(b => {
    const f = system.fields[b.id]
    return ellipse(b,map[b.parent!].mu+systemMu(b),f.eccentricity,b.inclination,f.node,f.peri)
  }) : rails.map(([id,e,i,node,peri]) => {
    const b = map[id]
    return ellipse(b,map[b.parent!].mu+systemMu(b),e,i,node,peri)
  })
  return { list:Object.freeze(list), children, planets, ellipses, systemMu, epoch:NaN, snapshot:{} }
}
const catalogues = new WeakMap<object, RailModel>()
function model() {
  const key = currentSystem() ?? fixed
  let value = catalogues.get(key)
  if (!value) catalogues.set(key,value=compile())
  return value
}

export function bodyList(): readonly Body[] { return model().list }

// Shared by force stages, heliometry and frame changes at exactly the same
// epoch. Parent-relative derivatives in nonrotating axes; never mutate them.
export function railSystem(t: number): Readonly<Record<string, Rail>> {
  const cache = model()
  if (cache.epoch === t) return cache.snapshot
  const {ellipses, planets, children, systemMu} = cache
  const result: Record<string, Rail> = { sol: { r: [0,0,0], v: [0,0,0], a: [0,0,0] } }
  for (const { id, a, mu, e, mean, rate, p, q } of ellipses) {
    const m = mean + (t % (TAU/rate))*rate
    let E = m
    for (let i = 0; i < 6; i++) {
      const d = (E - e*Math.sin(E) - m) / (1 - e*Math.cos(E))
      E -= d
      if (Math.abs(d) < 2e-15) break
    }
    const c = Math.cos(E), s = Math.sin(E), radius = a*(1-e*c)
    const r = add(scale(p, a*(c-e)), scale(q, a*s))
    const v = scale(add(scale(p, -s), scale(q, c)), rate*a*a/radius)
    result[id] = { r, v, a: scale(r, -mu / radius**3) }
  }
  // The planetary ellipse describes the system barycentre. Give the planet
  // its reflex motion or the indirect gravity of large moons would disappear.
  for (const planet of planets) {
    const center = result[planet.id], mu = systemMu(planet)
    for (const moon of children[planet.id]) {
      const relative = result[moon.id], ratio = moon.mu / mu
      center.r = sub(center.r, scale(relative.r, ratio))
      center.v = sub(center.v, scale(relative.v, ratio))
      center.a = sub(center.a, scale(relative.a, ratio))
    }
  }
  cache.epoch = t
  return cache.snapshot = result
}

export function ephemeris(id: string, t: number, precision?: Pick<Precision, 'mode'>): State {
  // Generated flight modes differ in forces, never in their reference sky.
  if (currentSystem() || precision?.mode === 'perturbed') {
    const { r, v } = railSystem(t)[id]
    return { r: [...r], v: [...v] }
  }
  const b = bodies[id]
  if (!b.parent) return { r: [0, 0, 0], v: [0, 0, 0] }
  const d = b.distance, speed = Math.sqrt(bodies[b.parent].mu / d)
  const period = TAU * d / speed
  const angle = b.phase * DEG + (t % period) * TAU / period
  const c = Math.cos(angle), s = Math.sin(angle)
  const ci = Math.cos(b.inclination * DEG), si = Math.sin(b.inclination * DEG)
  return { r: [d*c, d*s*ci, d*s*si], v: [-speed*s, speed*c*ci, speed*c*si] }
}

// Units in the Kepler solve: initial radius, circular speed and their ratio.
// alpha is the dimensionless reciprocal semi-major axis. Round only the
// unresolved escape-energy band to zero so escape doesn't acquire a huge period.
function reciprocalAxis(v2: number, circular2: number) {
  const alpha = 2 - v2 / circular2
  return Math.abs(alpha) < 1e-14 ? 0 : alpha
}

// Universal anomaly functions U1, U2 and U3. The small-argument series avoids
// cancellation in (x - U1)/alpha at both short time steps and parabolic escape.
function u3(x: number, alpha: number, u1: number) {
  const z = alpha * x * x
  if (Math.abs(z) > 0.04) return (x - u1) / alpha
  return x*x*x * (1/6 - z*(1/120 - z*(1/5040 - z*(1/362880 - z/39916800))))
}

export function propagate(s: State, mu: number, seconds: number): State {
  const radius = norm(s.r), circular2 = mu / radius, unit = radius / Math.sqrt(circular2)
  const alpha = reciprocalAxis(dot(s.v, s.v), circular2), k = Math.sqrt(Math.abs(alpha))
  let dt = seconds
  if (alpha > 0) {
    const period = TAU * unit / (alpha * k)
    dt %= period
    if (Math.abs(dt) > period / 2) dt -= Math.sign(dt) * period
  }
  if (dt === 0) return { r: s.r, v: s.v }
  const sign = Math.sign(dt), t = Math.abs(dt) / unit
  const q = sign * dot(s.r, s.v) / (radius * Math.sqrt(circular2))
  // A distant, fast inbound hyperbola can lose its entire periapsis in the
  // subtraction of two large Lagrange terms. Split only this ill-conditioned
  // arc, by distance rather than fixed ticks, until gravity or the turn dominates.
  if (alpha < -2 && q*t < -0.75) {
    const approach = sign * 0.5 * radius / norm(s.v)
    return propagate(propagate(s, mu, approach), mu, dt - approach)
  }
  let x = Math.min(t, Math.cbrt(6 * t))
  if (alpha > 0) x = Math.max(x, alpha * t)
  if (alpha < 0) x = Math.max(Math.min(x, 1/k), Math.asinh(t*k**3/(1-alpha))/k)

  // Time of flight increases monotonically with anomaly (derivative r/r0).
  // Safeguard Newton near steep flybys and almost radial trajectories.
  let lo = 0, hi = Infinity
  for (let i = 0; i < 80; i++) {
    const angle = k*x
    const u1 = alpha > 0 ? Math.sin(angle)/k : alpha < 0 ? Math.sinh(angle)/k : x
    const half = alpha > 0 ? Math.sin(angle/2)/k : alpha < 0 ? Math.sinh(angle/2)/k : x/2
    const u2 = 2 * half * half
    const residual = x + q*u2 + (1-alpha)*u3(x, alpha, u1) - t
    const slope = 1 + q*u1 + (1-alpha)*u2
    if (residual > 0) hi = x
    else lo = x
    const next = x - residual / slope
    if (Math.abs(residual) <= 8*Number.EPSILON*t || Math.min(hi-lo, Math.abs(next-x)) <= 4*Number.EPSILON*x) {
      // Lagrange coefficients. Using U1 + q U2 for g avoids subtracting two
      // nearly equal flight times when crossing the opposite apsis.
      const f = 1 - u2, g = sign * unit * (u1 + q*u2)
      const r: Vec = [f*s.r[0]+g*s.v[0], f*s.r[1]+g*s.v[1], f*s.r[2]+g*s.v[2]]
      const ratio = radius / norm(r), fd = -sign * u1 * ratio / unit, gd = 1 - u2 * ratio
      return { r, v: [fd*s.r[0]+gd*s.v[0], fd*s.r[1]+gd*s.v[1], fd*s.r[2]+gd*s.v[2]] }
    }
    x = next > lo && next < hi && next <= 2*x ? next : hi === Infinity ? 2*x : (lo + hi)/2
  }
  throw new Error('Kepler time-of-flight solve did not converge')
}

interface Conic {
  r: number; alpha: number; e: number; peri: number; apo: number
  period: number; elapsed: number; unit: number; h: Vec; energy: number
}

// Signed time since periapsis, using the nearest passage for closed orbits.
function conic(s: State, mu: number): Conic {
  const r = norm(s.r), circular2 = mu / r, unit = r / Math.sqrt(circular2)
  const v2 = dot(s.v, s.v), alpha = reciprocalAxis(v2, circular2), k = Math.sqrt(Math.abs(alpha))
  const h = cross(s.r, s.v), p = dot(h, h) / mu
  const q = dot(s.r, s.v) / (r * Math.sqrt(circular2))
  const e = alpha === 0 ? 1 : Math.hypot(p/r - 1, q * Math.sqrt(p/r))
  const peri = p / (1 + e), apo = alpha > 0 ? 2*r/alpha - peri : Infinity
  const period = alpha > 0 ? TAU * unit / (alpha * k) : Infinity
  let elapsed = 0
  if (e > 1e-12) {
    if (Math.abs(q) <= 1e-14 * e) elapsed = alpha > 1 ? period/2 : 0
    else {
      const x = alpha > 0 ? Math.atan2(q*k, 1-alpha)/k : alpha < 0 ? Math.asinh(q*k/e)/k : q
      elapsed = unit * (x * peri/r + e * u3(x, alpha, q/e))
    }
  }
  return { r, alpha, e, peri, apo, period, elapsed, unit, h, energy: v2/2 - circular2 }
}

export function elements(s: State, b: Body): Orbit {
  const { h, e, peri, apo, period, elapsed, energy } = conic(s, b.mu)
  const closed = Number.isFinite(period)
  return {
    apoapsis: closed ? apo - b.radius : null, periapsis: peri - b.radius,
    period: closed ? period : null, eccentricity: e, energy,
    inclination: Math.atan2(Math.hypot(h[0], h[1]), h[2]) / DEG,
    toApoapsis: closed ? Math.max(0, period/2 - elapsed) : null,
    toPeriapsis: elapsed <= 0 ? Math.abs(elapsed) : closed ? period - elapsed : null,
  }
}

// Invert r = rp + e U2 to locate a radial crossing exactly on either branch.
function crossing(o: Conic, radius: number, outward: boolean) {
  if (o.e <= 1e-12 || radius < o.peri || radius > o.apo) return Infinity
  const half = Math.sqrt((radius - o.peri) / (2 * o.r * o.e))
  const k = Math.sqrt(Math.abs(o.alpha)), z = half * k
  const x = 2 * (o.alpha > 0 ? Math.asin(Math.min(1, z))/k : o.alpha < 0 ? Math.asinh(z)/k : half)
  const u1 = 2 * half * Math.sqrt(Math.max(0, 1 - o.alpha*half*half))
  const time = o.unit * (x * o.peri/o.r + o.e * u3(x, o.alpha, u1))
  if (outward) return time - o.elapsed
  return (o.elapsed > 0 ? o.period : 0) - time - o.elapsed
}

type Trajectory = Pick<Flight, 'r' | 'v' | 'body' | 't' | 'precision'>

// Bound a perturbed arc without assuming circular shells or Kepler apsides.
// Allow at most .05 rad of local orbital motion, and approach the atmosphere,
// terrain or an SOI from the outside using a conservative closing-speed bound.
function encounterLimit(f: Trajectory, terrain: number): number {
  const b = bodies[f.body], radius = norm(f.r), circular = Math.sqrt(b.mu/radius)
  const speed = norm(f.v), gap = radius - b.radius - Math.max(terrain, b.atmosphere)
  if (gap <= 0 || (b.parent && radius >= b.soi)) return .1
  const closing = Math.max(0, -dot(f.r, f.v)/radius)
  let dt = Math.min(15, .05*radius/Math.max(speed, circular),
    2*gap/(closing + Math.sqrt(closing*closing + 4*b.mu*gap/radius**2)))
  if (b.parent) dt = Math.min(dt, (b.soi - radius)/(speed + circular))
  for (const child of model().children[b.id]) {
    const state = railSystem(f.t)[child.id]
    const distance = norm(sub(f.r, state.r))
    dt = Math.min(dt, (distance-child.soi)/(norm(sub(f.v, state.v)) + circular + Math.sqrt(2*child.mu/child.soi)))
  }
  return Math.max(.1, dt)
}

export function coastLimit(f: Trajectory, terrainClearance = 0): number {
  if (f.precision?.mode === 'perturbed') return encounterLimit(f, terrainClearance)
  const b = bodies[f.body], o = conic(f, b.mu)
  const floor = b.radius + Math.max(b.atmosphere, terrainClearance)
  if (o.r <= floor || (b.parent && o.r > b.soi)) return 0.1
  let limit = crossing(o, floor, false)
  if (f.precision?.ionWatts) limit = Math.min(limit,15)
  if (b.parent) limit = Math.min(limit, crossing(o, b.soi, true))
  const field = currentSystem()?.fields, {children,systemMu} = model()
  for (const child of children[b.id]) {
    let width = child.soi, near = child.distance, reflex = 0
    if (field) {
      const e = field[child.id].eccentricity
      near *= 1-e
      width += child.distance*e
      for (const moon of children[child.id]) {
        const ecc = field[moon.id].eccentricity
        width += moon.mu/systemMu(child)*moon.distance*(1+ecc)
        reflex += moon.mu/(moon.distance*(1-ecc))**2
      }
    }
    const inner = child.distance-width, outer = child.distance+width
    if (o.apo < inner || o.peri > outer) continue
    if (o.r < inner || o.r > outer) {
      limit = Math.min(limit, o.r < inner ? crossing(o, inner, true) : crossing(o, outer, false))
      continue
    }
    // Inside a moving moon's radial shell, bound approach to the tangent
    // plane of its SOI. Until r halves, craft acceleration is at most 4g.
    // First bound that interval, then solve gap = closing*t + a*t²/2.
    const moon = ephemeris(child.id, f.t), dr = sub(f.r, moon.r), distance = norm(dr)
    const gap = distance - child.soi
    if (gap <= 0) return 0.1
    const closing = -dot(dr, sub(f.v, moon.v)) / distance
    const speed = norm(f.v), a = 4*b.mu / (o.r*o.r)
    const relative = field ? a+(b.mu+systemMu(child))/(near*near)+reflex : a+b.mu/(near*near)
    const approach = Math.sqrt(closing*closing + 2*relative*gap)
    limit = Math.min(limit, o.r / (speed + Math.sqrt(speed*speed + a*o.r)),
      closing >= 0 ? 2*gap / (closing + approach) : (approach - closing) / relative)
  }
  return Math.max(0.1, limit)
}

export function patch(f: Trajectory): boolean {
  const b = bodies[f.body], r = norm(f.r)
  if (b.parent && r > b.soi) {
    const origin = ephemeris(b.id, f.t, f.precision)
    f.r = add(f.r, origin.r)
    f.v = add(f.v, origin.v)
    f.body = b.parent
    return true
  }
  for (const child of model().children[b.id]) {
    if (!currentSystem() && f.precision?.mode !== 'perturbed' && Math.abs(r - child.distance) >= child.soi) continue
    const origin = ephemeris(child.id, f.t, f.precision), relative = sub(f.r, origin.r)
    if (norm(relative) >= child.soi) continue
    f.r = relative
    f.v = sub(f.v, origin.v)
    f.body = child.id
    return true
  }
  return false
}

export function transfer(f: Trajectory, target: string) {
  const b = bodies[f.body], destination = bodies[target]
  if (destination?.parent !== b.id) throw new Error(`Choose a body orbiting ${b.name}`)
  const orbit = elements(f, b)
  if (orbit.eccentricity > 0.05 || orbit.inclination > 5 || orbit.periapsis < b.atmosphere) {
    throw new Error('Transfer planning requires a near-circular prograde equatorial orbit above the atmosphere')
  }
  const r = norm(f.r), d = destination.distance
  if (Math.abs(r-d) <= destination.soi) throw new Error('Already in the target orbital band; use rendezvous phasing instead')
  const v = Math.sqrt(b.mu/r), n = v/r
  const targetRate = currentSystem() ? Math.sqrt((b.mu+model().systemMu(destination))/d**3) : Math.sqrt(b.mu/d)/d
  const flightTime = periodAt((r+d)/2, b.mu) / 2
  const phase = wrap(destination.phase*DEG + (f.t % (TAU/targetRate))*targetRate - Math.atan2(f.r[1], f.r[0]))
  const required = wrap(Math.PI - targetRate * flightTime), relative = n - targetRate
  const offset = wrap((phase - required) * Math.sign(relative))
  const wait = TAU - offset < 1e-12 ? 0 : offset / Math.abs(relative)
  return {
    target, wait, deltaV: v * (Math.sqrt(2*d/(r+d)) - 1), flightTime,
    phase: phase/DEG, requiredPhase: required/DEG,
    note: 'Ideal coplanar Hohmann transfer. Center a signed prograde burn (m/s) at wait seconds; flightTime is to the target orbit, not SOI entry. Preview and correct for finite burns and encounter altitude.'
      + (destination.inclination || orbit.inclination > 0.1 ? ' Inclined orbit: align planes first; timing ignores cross-track error.' : ''),
  }
}
