import { add, clamp, DEG, norm, scale } from './math.ts'
import { groundStations, sunlight } from './operations.ts'
import { biome, elevation, slopeAt } from './environment.ts'
import { bodies, elements, ephemeris, patch, propagate } from './orbit.ts'
import type { Body, State, Vec, View } from './types.ts'

export interface Geo { lat: number; lon: number }
export interface Landmark extends Geo { name: string; radius?: number }
export interface Vehicle extends Geo {
  id: string; name: string; kind: string; state: State; altitude: number; moving: boolean
}
export interface Fix extends Geo { dt: number; altitude: number; lit: boolean }
export interface Pass {
  rise: Fix | null; set: Fix | null; inView: boolean; closest: Fix; miss: number
}
export interface Track {
  past: Fix[]; future: Fix[]; light: Fix | null; end: string | null
  pass(target: Geo): Pass
}
export const wrap = (lon: number) => lon - 360 * Math.floor((lon + 180) / 360)
const spin = (body: Body, t: number) => (t % body.rotation) * 360 / body.rotation

function ground(body: Body, r: Vec, t: number): Geo {
  return {
    lat: Math.atan2(r[2], Math.hypot(r[0], r[1])) / DEG,
    lon: wrap(Math.atan2(r[1], r[0]) / DEG - spin(body, t)),
  }
}

export function subsolar(body: Body, t: number) {
  if (!body.parent) return null
  let r = ephemeris(body.id, t).r
  for (let b = bodies[body.parent]; b.parent; b = bodies[b.parent]) r = add(r, ephemeris(b.id, t).r)
  return ground(body, scale(r, -1), t)
}

export function inspect(body: Body, p: Geo, t: number) {
  const h = elevation(body.id, p.lat, p.lon)
  const lat = p.lat * DEG, lon = (p.lon + spin(body, t)) * DEG
  const r = body.radius + h, xy = r * Math.cos(lat)
  const lit = sunlight(body.id, [xy * Math.cos(lon), xy * Math.sin(lon), r * Math.sin(lat)], t)
  return { h, lit, slope: slopeAt(body, p.lat, p.lon), biome: biome(body.id, p.lat, p.lon) }
}

export function features(v: View, body: Body) {
  const { flight: f, station, frontier } = v
  const vehicles: Vehicle[] = []
  function vehicle(id: string, name: string, kind: string, state: State, moving = true) {
    vehicles.push({ id, name, kind, state, moving, altitude: norm(state.r) - body.radius, ...ground(body, state.r, f.t) })
  }
  if (f.body === body.id) {
    vehicle('craft', f.design.name, 'Ship', f, f.status === 'flying')
    if (station && !frontier?.fleet.target) vehicle('station', station.name, 'Station', station)
  }
  for (const p of frontier?.fleet.probes ?? []) {
    if (p.status === 'orbiting' && p.body === body.id) vehicle(p.id, p.id, p.kind, p)
  }
  const site = frontier?.site?.body === body.id ? frontier.site : null
  const landmarks: Landmark[] = site ? [site] : []
  if (frontier && body.id === 'haven') landmarks.push(...groundStations)
  return { vehicles, landmarks, site }
}

export function horizon(body: Body, altitude: number) {
  return Math.acos(body.radius / (body.radius + Math.max(0, altitude)))
}

function separation(a: Geo, b: Geo) {
  const h = Math.sin((a.lat - b.lat) * DEG / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin((a.lon - b.lon) * DEG / 2) ** 2
  return 2 * Math.asin(Math.sqrt(clamp(h, 0, 1)))
}

// The dashed back-projection and forecast are both osculating, not a replay or
// an autopilot prediction. Stop at first contact or a change of gravity frame.
export function project(body: Body, t: number, vehicle: Vehicle, laps: number, terrain: boolean, includePast = true): Track {
  const state = vehicle.state
  const period = elements(state, body).period
  const span = Math.min((period ?? body.rotation) * laps, 6 * body.rotation)
  function sample(dt: number) {
    const s = propagate(state, body.mu, dt)
    const point = ground(body, s.r, t + dt)
    const altitude = norm(s.r) - body.radius
    const hit = altitude <= 5000 && altitude <= (terrain ? elevation(body.id, point.lat, point.lon) : 0)
    const fix: Fix = { ...point, dt, altitude, lit: sunlight(body.id, s.r, t + dt) }
    const end = hit ? 'Surface' : patch({ ...s, t: t + dt, body: body.id }) ? 'SOI' : null
    // Resolve fast periapsis arcs as well as a rapidly turning planet under a slow orbit.
    const r = body.radius + altitude
    const rate = Math.max(norm(s.v), Math.sqrt(body.mu / r)) / r + 2 * Math.PI / body.rotation
    return { fix, end, step: .026 / rate }
  }
  const start = sample(0)
  function arc(limit: number) {
    const points = [start.fix]
    let current = start
    while (Math.abs(current.fix.dt) < Math.abs(limit)) {
      const next = Math.sign(limit) * Math.min(Math.abs(limit), Math.abs(current.fix.dt) + Math.min(current.step, span / 100))
      let p = sample(next)
      if (p.end) {
        const end = p.end
        let lo = current.fix.dt, hi = next
        while (Math.abs(hi - lo) > .05) {
          const mid = (lo + hi) / 2
          p = sample(mid)
          if (p.end) hi = mid
          else lo = mid
        }
        points.push(sample(hi).fix)
        return { points, end }
      }
      points.push(p.fix)
      current = p
    }
    return { points, end: null }
  }
  const past = includePast ? arc(-Math.min(span / laps, body.rotation) / 2).points : []
  const { points: future, end } = arc(span)
  const change = future.findIndex(p => p.lit !== start.fix.lit)
  function crossing(a: Fix, b: Fix, after: (p: Fix) => boolean) {
    while (b.dt - a.dt > .2) {
      const p = sample((a.dt + b.dt) / 2).fix
      if (after(p)) b = p
      else a = p
    }
    return b
  }
  const light = change < 0 ? null : crossing(future[change - 1], future[change], p => p.lit !== start.fix.lit)

  // A pass is geometric line of sight above a spherical horizon, not a
  // guarantee of radio service. Refine closest approach even on narrow passes.
  function pass(target: Geo) {
    const visible = (p: Fix) => separation(p, target) <= horizon(body, p.altitude)
    const first = future.findIndex(visible)
    const lost = first < 0 ? -1 : future.findIndex((p, i) => i > first && !visible(p))
    const rise = first > 0 ? crossing(future[first - 1], future[first], visible) : null
    const set = lost > 0 ? crossing(future[lost - 1], future[lost], p => !visible(p)) : null
    const begin = Math.max(0, first), last = lost < 0 ? future.length - 1 : lost - 1
    let best = begin, miss = separation(future[begin], target)
    for (let i = begin + 1; i <= last; i++) {
      const delta = separation(future[i], target)
      if (delta < miss) { best = i; miss = delta }
    }
    let left = future[Math.max(0, best - 1)], right = future[Math.min(future.length - 1, best + 1)]
    while (right.dt - left.dt > .1) {
      const d = (right.dt - left.dt) / 3
      const a = sample(left.dt + d).fix, b = sample(right.dt - d).fix
      if (separation(a, target) <= separation(b, target)) right = b
      else left = a
    }
    const closest = separation(left, target) < separation(right, target) ? left : right
    return { rise, set, inView: first === 0, closest, miss: separation(closest, target) * body.radius }
  }
  return { past, future, light, end, pass }
}

export function groundPass(v: View, target?: Geo, id = 'craft', laps = 1) {
  const bodyId = id === 'craft' || id === 'station' ? v.flight.body : v.frontier?.fleet.probes.find(p => p.id === id)?.body
  if (!bodyId) throw new Error('Unknown vehicle')
  const body = bodies[bodyId], { vehicles, landmarks } = features(v, body)
  const vehicle = vehicles.find(p => p.id === id)
  if (!vehicle?.moving) throw new Error('Choose an active vehicle in flight')
  const locations = target ? [{ ...target, name: 'Pin' }] : landmarks
  if (!locations.length) throw new Error('Provide a surface target with latitude and longitude in degrees')
  const t = v.flight.t, path = project(body, t, vehicle, laps, !!v.frontier, false)
  return { revision: v.revision, t, body: bodyId, vehicle: id, horizonSeconds: path.future.at(-1)!.dt,
    end: path.end, nextLightChange: path.light,
    passes: locations.map(site => {
      const { h, lit, slope, biome } = inspect(body, site, t)
      return { site, elevation: h, slope, biome, lit, ...path.pass(site) }
    }),
    note: 'dt is seconds from now. Osculating vacuum arcs; geometric radio horizon only. Miss is ground distance in metres. Classic surface relief is for reference only.' }
}

