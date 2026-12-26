import { clamp, cross, DEG, dot, norm, scale, sub, unit } from './math.ts'
import { bodies } from './orbit.ts'
import type { Site } from './frontier.ts'
import type { Flight, State, Vec } from './types.ts'

// Body-fixed position on the reference sphere and initial great-circle bearing.
export function siteFix(f: Pick<Flight, 'body' | 'r' | 't'>, site: Site | null) {
  if (!site || site.body !== f.body) return null
  const b = bodies[f.body]
  const lat = Math.asin(clamp(f.r[2] / norm(f.r), -1, 1))
  const lon = Math.atan2(f.r[1], f.r[0]) - 2 * Math.PI * (f.t % b.rotation) / b.rotation
  const delta = site.lon * DEG - lon, to = site.lat * DEG
  const x = Math.sin(delta) * Math.cos(to)
  const y = Math.cos(lat)*Math.sin(to) - Math.sin(lat)*Math.cos(to)*Math.cos(delta)
  const z = Math.sin(lat)*Math.sin(to) + Math.cos(lat)*Math.cos(to)*Math.cos(delta)
  return { ...site, distance: b.radius * Math.atan2(Math.hypot(x,y), z), bearing: (Math.atan2(x,y) / DEG + 360) % 360 }
}

// Target minus vehicle in the vehicle's rotating radial / along-track / orbit-normal frame.
export function relativeFix(ship: State, target: State) {
  const up = unit(ship.r), h = cross(ship.r, ship.v), normal = unit(h), along = cross(normal, up)
  const displacement = sub(target.r, ship.r), velocity = sub(target.v, ship.v)
  const omega = scale(h, 1 / dot(ship.r, ship.r))
  const project = (v: Vec) => ({ radial: dot(v, up), prograde: dot(v, along), normal: dot(v, normal) })
  return { range: norm(displacement), closingSpeed: -dot(velocity, unit(displacement)),
    offset: project(displacement), inertialDeltaV: project(velocity), rotatingVelocity: project(sub(velocity, cross(omega, displacement))) }
}
