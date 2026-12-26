import type { Clock } from './clock.ts'
import { weather } from './environment.ts'
import { DRY, engines, event, SLEW_RATE, stage, telemetry } from './flight.ts'
import { add, clamp, cross, DEG, dot, G0, norm, scale, sub, unit } from './math.ts'
import { bodies, elements, propagate } from './orbit.ts'
import { engineFactor } from './rig.ts'
import type { Action, Flight, State, Vec } from './types.ts'

type Burn = Extract<Action, { op: 'burn' }>

function duration(f: Flight, dv: number, throttle: number) {
  const s = f.stages[0]
  const factor = engineFactor(f)
  if (!(s?.fuel > DRY) || !factor) throw new Error('No active engine with fuel. Stage first.')
  const engine = engines[s.engine]
  const ve = engine.isp * G0
  const flow = engine.thrust * s.engines * factor * throttle / ve
  return -telemetry(f).mass * Math.expm1(-dv / ve) / flow
}

function vector(s: State, burn: Burn) {
  const up = unit(s.r)
  const normal = unit(cross(s.r, s.v))
  const tangential = cross(normal, up)
  return unit(add(scale(up, burn.radial ?? 0), add(scale(normal, burn.normal ?? 0), scale(tangential, burn.prograde))))
}

// The requested vector is expressed in the predicted, unpowered midpoint RTN frame.
// Slew with the engine off; never apply an instantaneous change in velocity.
export function burn(clock: Clock, command: Burn) {
  const { f } = clock
  const b = bodies[f.body]
  if (f.status !== 'flying' || norm(f.r) < b.radius + b.atmosphere) throw new Error('Vector burns require vacuum flight. Use control and advance in air.')
  const dv = Math.hypot(command.prograde, command.radial ?? 0, command.normal ?? 0)
  if (!dv) throw new Error('Specify nonzero delta-v')
  if (dv > telemetry(f).stageDeltaV + 1e-6) throw new Error('Burn exceeds active stage delta-v. Split it and stage.')
  const throttle = command.throttle ?? 1
  const seconds = duration(f, dv, throttle)
  const factor = engineFactor(f)
  if (seconds > clock.remaining * .1) throw new Error('Burn too long. Increase throttle or split the maneuver.')
  let wait = command.delay ?? 0
  let target = vector(propagate(f, b.mu, wait + seconds / 2), command)
  const slew = Math.acos(clamp(dot(f.axis, target), -1, 1)) / DEG / SLEW_RATE
  if (slew > wait) {
    wait = Math.max(slew + .1, 180 / SLEW_RATE)
    target = vector(propagate(f, b.mu, wait + seconds / 2), command)
  }
  if (norm(target) < .99) throw new Error('Undefined burn frame on a radial trajectory')
  f.controls.mode = 'hold'
  f.controls.throttle = 0
  if (wait) clock.advance({ op: 'advance', seconds: wait }, target, true)
  if (f.status !== 'flying') return
  if (f.body !== b.id || norm(f.r) < b.radius + b.atmosphere) throw new Error('Burn delay leaves the current vacuum frame. Coast to the transition first.')
  event(f, `Node ignition · ${dv.toFixed(2)} m/s`)
  f.controls.throttle = throttle
  const end = f.t + seconds
  while (end - f.t > 1e-8 && f.status === 'flying' && f.stages[0].fuel > DRY && engineFactor(f) === factor) {
    clock.tick(Math.min(.1, end - f.t), target)
  }
  f.controls.throttle = 0
  if (f.status === 'flying') event(f, engineFactor(f) === factor ? 'Node complete · engine cutoff' : 'Node interrupted · engine failure')
}

function nextEngine(f: Flight) {
  if (f.stages.length > 1 && f.stages[0].fuel <= DRY) stage(f)
  const fueled = f.stages[0]?.fuel > DRY
  if (fueled && engineFactor(f)) return true
  f.controls.throttle = 0
  event(f, fueled ? 'Guidance ended · engine failure' : 'Guidance ended · propellant exhausted')
  return false
}

// Track circular speed and cancel radial motion while compensating gravity. Near the
// setpoint a proportional throttle law avoids overshoot, including on high-TWR stages.
export function circularize(clock: Clock, at: 'apoapsis' | 'periapsis' | 'now') {
  const { f } = clock
  const b = bodies[f.body]
  if (f.status !== 'flying') throw new Error('Circularization requires flight')
  const o = elements(f, b)
  f.controls.throttle = 0
  if (at !== 'now') {
    const time = at === 'apoapsis' ? o.toApoapsis : o.toPeriapsis
    const altitude = o[at]
    if (time === null || altitude === null || altitude < b.atmosphere) throw new Error(`No accessible ${at} above the atmosphere`)
    const radius = b.radius + altitude
    const error = Math.sqrt(b.mu / radius) - norm(cross(f.r, f.v)) / radius
    if (!nextEngine(f)) return
    const lead = duration(f, Math.min(Math.abs(error), telemetry(f).stageDeltaV), 1) * .5
    f.controls.mode = error > 0 ? 'prograde' : 'retrograde'
    if (time > lead) clock.advance({ op: 'advance', seconds: time - lead }, undefined, true)
  }
  if (f.status !== 'flying' || f.body !== b.id) return
  if (norm(f.r) - b.radius < b.atmosphere) throw new Error('Cannot circularize inside the atmosphere')
  event(f, 'Circularization · closed-loop guidance')
  f.controls.mode = 'hold'
  const end = f.t + 1200
  while (f.t < end && f.status === 'flying' && f.body === b.id) {
    const t = telemetry(f)
    const r = norm(f.r), up = unit(f.r)
    const tangent = unit(sub(f.v, scale(up, t.vertical)))
    const dv = Math.sqrt(b.mu / r) - t.horizontal
    if (Math.hypot(dv, t.vertical) < .05) {
      f.controls.throttle = 0
      event(f, `Orbit trimmed · ${(t.altitude / 1000).toFixed(2)} km`)
      return
    }
    if (!nextEngine(f)) return
    if (!t.thrust) continue // just separated an empty stage
    const accel = t.thrust / t.mass
    const down = b.mu / r**2 - t.horizontal**2 / r
    const vertical = down - t.vertical / clamp(Math.abs(dv) / accel, .5, 10)
    const horizontal = dv * 2 + t.vertical * t.horizontal / r
    const radialCmd = clamp(vertical, -.95 * accel, .95 * accel)
    const maxH = Math.sqrt(accel**2 - radialCmd**2)
    const cmd = add(scale(up, radialCmd), scale(tangent, clamp(horizontal, -maxH, maxH)))
    f.controls.throttle = dot(f.axis, unit(cmd)) > .99 ? Math.min(1, norm(cmd)/accel) : 0
    clock.tick(.1, unit(cmd))
  }
  f.controls.throttle = 0
  event(f, 'Circularization interrupted')
}

export function ascend(clock: Clock, altitude: number, heading = 90) {
  const { f } = clock
  const b = bodies[f.body]
  const airless = b.atmosphere === 0
  if (f.status !== 'pad' && !(f.status === 'landed' && airless)) throw new Error('Start on the Haven pad or an airless surface')
  if (!airless && altitude < 100_000) throw new Error('Haven ascent requires a target of at least 100 km')
  if (altitude + b.radius >= b.soi) throw new Error('Target outside local sphere of influence')
  if (telemetry(f).twr <= 1) throw new Error('Insufficient liftoff thrust: increase thrust or reduce mass')
  event(f, `Ascent · ${(altitude / 1000).toFixed(0)} km at ${heading}°`)
  f.controls.mode = 'pitch'
  f.controls.heading = heading
  if (airless) {
    f.controls.pitch = 90
    f.controls.throttle = 0
    clock.tick(180 / SLEW_RATE)
  }
  const end = f.t + 900
  // Vertical-speed feedback schedules the gravity turn. The throttle limiter trades
  // gravity loss against max-Q and acceleration; the final coast uses osculating Ap.
  while (f.t < end && (clock.f.status === 'pad' || clock.f.status === 'flying' || clock.f.status === 'landed')) {
    if (!nextEngine(f)) return
    const t = telemetry(f)
    if ((t.orbit.apoapsis ?? Infinity) >= altitude && (airless || t.altitude > 40_000)) break
    const r = norm(f.r)
    const down = b.mu / r**2 - t.horizontal**2 / r
    const full = t.thrust / t.mass
    const throttle = Math.min(1, 4.5 * G0 / full, clamp(1 - (t.q - 25_000) / 40_000, .55, 1))
    const targetSpeed = airless ? .65 * Math.sqrt(2 * b.mu * altitude / (b.radius * (b.radius + altitude)))
      : Math.min(600 + (altitude - 100_000) / 300, 380 + t.altitude / 65)
    const radial = down + (targetSpeed - t.vertical) / (airless ? 3 : 14)
    f.controls.throttle = throttle
    f.controls.pitch = Math.asin(clamp(radial / (full * throttle), 0, 1)) / DEG
    clock.tick(.1)
  }
  f.controls.throttle = 0
  if (clock.f.status !== 'flying') return
  if ((elements(f, b).apoapsis ?? -1) < b.atmosphere) {
    event(f, 'Ascent ended · no vacuum apoapsis')
    return
  }
  event(f, 'Ascent cutoff · coasting to insertion')
  circularize(clock, 'apoapsis')
}

// Gravity-compensated braking to the rotating surface. Keep a vertical stopping
// reserve while cancelling lateral speed, then follow a square-root descent profile.
export function land(clock: Clock) {
  const { f } = clock
  const b = bodies[f.body]
  if (f.status !== 'flying' || b.atmosphere) throw new Error('Powered landing requires flight over an airless body')
  if (telemetry(f).altitude > 200_000) throw new Error('First descend below 200 km')
  f.controls.mode = 'hold'
  event(f, 'Terminal guidance · surface-relative braking')
  const end = f.t + 3600
  while (f.t < end && f.status === 'flying' && f.body === b.id) {
    if (!nextEngine(f)) return
    const t = telemetry(f)
    const a = t.thrust / t.mass, up = unit(f.r)
    const spin = cross([0, 0, 2 * Math.PI / b.rotation], f.r)
    const lateral = sub(sub(f.v, spin), scale(up, t.vertical))
    const speed = norm(lateral)
    const g = b.mu / norm(f.r)**2 - t.horizontal**2 / norm(f.r)
    const brake = clamp((a - g) * .28, .3, 6)
    const height = f.env ? Math.max(0, weather(f).radar) : t.altitude
    const desired = Math.min(Math.sqrt(2 * brake * height + 2.25), 1.5 + height * a / (2 * speed + 1))
    // Feed forward d(-sqrt(2*b*h + v_floor²))/dt. Feedback alone lags the
    // steepening speed profile on high-altitude descents and saturates too late.
    const deceleration = brake * clamp(-t.vertical / desired, 0, 1)
    const upward = clamp(g + deceleration - (t.vertical + desired) / clamp(desired / 12, .25, 4), 0, a)
    const sideways = Math.min(Math.sqrt(Math.max(0, a**2 - upward**2)), speed * 1.5)
    const cmd = sub(scale(up, upward), scale(unit(lateral), sideways))
    const target = norm(cmd) > .01 ? unit(cmd) : up
    f.controls.throttle = dot(f.axis, target) > .94 ? Math.min(1, norm(cmd) / a) : 0
    clock.tick(.1, target)
  }
  f.controls.throttle = 0
  if (f.status === 'flying') event(f, 'Landing guidance interrupted')
}
