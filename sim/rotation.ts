import { SLEW_RATE, slew } from './flight.ts'
import { add, clamp, cross, DEG, dot, norm, scale, sub, unit } from './math.ts'
import type { Plant } from './plant.ts'
import type { Rig } from './rig.ts'
import type { Vec } from './types.ts'

export type Quaternion = [number, number, number, number]
export interface Rotation {
  q: Quaternion; axis: Vec; omega: Vec; tracking: boolean; saturated: boolean; alpha: Vec
  momentum?: Vec // body-frame rotor angular momentum (N·m·s)
}
// Symmetric inertia tensor, products stored in yz,zx,xy order.
export interface Tensor { inertia: Vec; products: Vec }
const zero: Vec = [0, 0, 0]
const nose: Vec = [0, 0, 1]

function normalized(x: number, y: number, z: number, w: number): Quaternion {
  const k = 1 / Math.sqrt(x*x + y*y + z*z + w*w)
  return [k*x, k*y, k*z, k*w]
}

export function compose([x,y,z,w]: Quaternion, [a,b,c,d]: Quaternion) {
  return normalized(w*a+x*d+y*c-z*b, w*b+y*d+z*a-x*c, w*c+z*d+x*b-y*a, w*d-x*a-y*b-z*c)
}

function turn(v: Vec, time: number): Quaternion {
  const speed = norm(v)
  if (!speed) return [0, 0, 0, 1]
  const half = speed * time / 2, k = Math.sin(half) / speed
  return [k*v[0], k*v[1], k*v[2], Math.cos(half)]
}

function rotate([a,b,c,w]: Quaternion, [x,y,z]: Vec, sign: number): Vec {
  const i = 2*(b*z-c*y), j = 2*(c*x-a*z), k = 2*(a*y-b*x)
  return [x+sign*w*i+b*k-c*j, y+sign*w*j+c*i-a*k, z+sign*w*k+a*j-b*i]
}

export const fromBody = (q: Quaternion, v: Vec) => rotate(q, v, 1)
export const toBody = (q: Quaternion, v: Vec) => rotate(q, v, -1)

function arc(a: Vec, b: Vec): Quaternion {
  const cosine = clamp(dot(a, b), -1, 1)
  let normal = cross(a, b)
  if (cosine > -.999999) return normalized(...normal, 1 + cosine)
  const sine = norm(normal)
  // The same east tangent as the rate limiter for an exact half turn.
  if (sine < 1e-10) normal = cross(a, Math.hypot(a[0], a[1]) > 1e-9 ? [-a[1], a[0], 0] : [0, 1, 0])
  return turn(unit(normal), Math.atan2(sine, cosine))
}

export const initialAttitude = (axis: Vec) => arc(nose, axis)

export function apply({ inertia: [a,b,c], products: [x,y,z] }: Tensor, [i,j,k]: Vec): Vec {
  return [a*i+z*j+y*k, z*i+b*j+x*k, y*i+x*j+c*k]
}

export function inverse({ inertia: [a,b,c], products: [x,y,z] }: Tensor): Tensor {
  // The finite radius of the command module keeps the tensor positive definite.
  const d = 1 / (a*b*c + 2*x*y*z - a*x*x - b*y*y - c*z*z)
  return { inertia: [(b*c-x*x)*d, (a*c-y*y)*d, (a*b-z*z)*d],
    products: [(y*z-a*x)*d, (x*z-b*y)*d, (x*y-c*z)*d] }
}

// Free motion between angular impulses. Inertial angular momentum is constant;
// its body coordinates counter-rotate by precisely the applied quaternion.
function free(q: Quaternion, l: Vec, inv: Tensor, dt: number, rotor?: Vec) {
  if (!dt || (!rotor && !dot(l, l))) return { q, l }
  const [a,b,c] = inv.inertia
  if (!rotor && Math.abs(a-b) + norm(inv.products) < 1e-12 * a) {
    // Exact symmetric top: precession about L, plus spin about body Z. This
    // also covers pure roll and long torque-free coasts in one operation.
    const spin = turn(nose, (c-a) * l[2] * dt)
    return { q: compose(compose(q, turn(l, a*dt)), spin), l: toBody(spin, l) }
  }
  // Resolve nutation with the implicit midpoint Euler top. The Cayley update
  // preserves both |L| and kinetic energy at convergence. Bound the iteration
  // by the trace of the positive inverse inertia, an upper bound on its norm.
  // A spinning rotor contributes to total L but not to the hull rate.
  const spin = rotor && apply(inv, rotor)
  if (rotor && !norm(sub(l, rotor))) return { q, l }
  if (spin && !dot(l, l)) return { q: compose(q, turn(spin, -dt)), l }
  const n = Math.ceil(dt * (norm(l) * (a+b+c) + (spin ? norm(spin) : 0)) / .2)
  if (n > 64) {
    // Unresolved asymmetric warp: average out nutation, retain the spin rate
    // projected onto L. This keeps both invariants without a time-warp loop.
    const rate = apply(inv, rotor ? sub(l, rotor) : l)
    return { q: compose(q, turn(l, dt * dot(rate, l) / dot(l, l))), l }
  }
  const h = dt / (2*n)
  for (let i = 0; i < n; i++) {
    let m = l
    for (let j = 0; j < 12; j++) {
      const next = add(l, scale(cross(m, apply(inv, rotor ? sub(m, rotor) : m)), h))
      const change = sub(next, m)
      m = next
      if (dot(change, change) <= dot(l, l)*1e-26) break
    }
    const dq = normalized(...scale(apply(inv, rotor ? sub(m, rotor) : m), h), 1)
    q = compose(q, dq)
    l = toBody(dq, l)
  }
  return { q, l }
}

// SAS has a rate-limited pointing servo and a finite moment budget for trim
// and spin arrest. Its commanded rate is not free spin, but disengaging the
// servo during a slew releases the craft at the instantaneous body rate.
function track(q: Quaternion, axis: Vec, target: Vec, dt: number, alpha: Vec): Rotation {
  const next = slew(axis, target, dt)
  let omega: Vec = [0, 0, 0]
  if (next !== axis) {
    const dq = arc(axis, next)
    q = compose(dq, q)
    const rate = SLEW_RATE * DEG
    if (dt*rate < Math.PI && dot(next, target) < norm(target)*(1-1e-13)) {
      omega = scale(toBody(q, unit([dq[0], dq[1], dq[2]])), rate)
    }
  }
  return { q, axis: next, omega, tracking: true, saturated: false, alpha }
}

// Unlike the legacy pointing servo, a motor can only trade momentum between
// the hull and a bounded rotor. External trim (gimbal/fins) gets first use.
function wheelStep(rig: Rig, tensor: Tensor, axis: Vec, target: Vec, dt: number,
                   external: Vec, wheels: number, assist: number, plant: Plant): Rotation {
  const h = plant.momentum, hull = apply(tensor, rig.omega)
  const manual = norm(rig.torque), sas = rig.sas && !manual && plant.powered && !plant.reset
  const drive = plant.powered && plant.bus.wheels && !plant.reset ? wheels : 0
  let demand = zero, impulse = scale(external, dt)
  if (sas) {
    const dq = arc(axis, unit(target))
    const vector: Vec = [dq[0],dq[1],dq[2]]
    const angle = 2*Math.atan2(norm(vector), dq[3])
    // Rate command is tapered over the stopping distance, with a horizon
    // no shorter than a coast step. Never demand an instantaneous stop.
    const direction = toBody(rig.q, unit(vector))
    const inertia = norm(apply(tensor, direction))
    const rate = inertia ? Math.min(SLEW_RATE * DEG, angle / Math.max(dt, .25),
      Math.sqrt(angle * (drive + assist) / inertia)) : 0
    demand = sub(sub(apply(tensor, scale(direction, rate)), hull), impulse)
    if (assist && norm(demand)) {
      const trim = scale(demand, Math.min(1, assist * dt / norm(demand)))
      impulse = add(impulse, trim)
      demand = sub(demand, trim)
    }
  } else if (manual) demand = scale(rig.torque, wheels * dt / Math.max(1, manual))
  const effort = norm(demand)
  const requested = effort ? sub(h, scale(demand, Math.min(1, drive * dt / effort))) : h
  // A failed wheel cannot erase angular momentum that was already stored.
  const limit = Math.max(norm(h), 2*wheels)
  const clipped = norm(requested) > limit
  const momentum = clipped ? scale(requested, limit/norm(requested)) : requested
  const saturated = clipped || effort > drive*dt + 1e-9 || norm(momentum) >= limit - 1e-9
  const kick = scale(impulse, .5), mid = scale(add(h, momentum), .5)
  const inv = inverse(tensor)
  const state = free(rig.q, add(add(hull, h), kick), inv, dt, norm(mid) ? mid : undefined)
  const omega = apply(inv, sub(add(state.l, kick), momentum))
  return { q: state.q, axis: fromBody(state.q, nose), omega, momentum, saturated,
    tracking: sas && !!(drive || assist) && !saturated, alpha: scale(sub(omega, rig.omega), 1/dt) }
}

export function rotateCraft(rig: Rig, tensor: Tensor, axis: Vec, target: Vec, dt: number,
                            external: Vec, wheels: number, assist: number, plant?: Plant): Rotation {
  if (plant) return wheelStep(rig, tensor, axis, target, dt, external, wheels, assist, plant)
  const manual = norm(rig.torque)
  const sas = rig.sas && !manual
  const w = sas && rig.tracking ? zero : rig.omega
  const limit = wheels + assist
  const residual = limit - norm(external)
  if (sas && residual >= 0 && !dot(w, w)) return track(rig.q, axis, target, dt, zero)

  const l = apply(tensor, w), inv = inverse(tensor)
  if (sas && residual > 0 && norm(l) <= residual * dt) {
    const stop = norm(l) / residual
    const q = compose(rig.q, turn(w, stop/2))
    return track(q, fromBody(q, nose), target, dt-stop, scale(w, -1/stop))
  }

  let torque = external, powered = dt, saturated = sas || manual > 1
  if (sas) {
    const demand = add(external, scale(l, 1/dt))
    torque = sub(external, scale(demand, Math.min(1, limit / norm(demand))))
  } else if (manual) {
    const direction = scale(rig.torque, 1/manual)
    const effort = Math.min(1, manual) * wheels
    // Wheel speed limit, expressed as available angular impulse. A reverse
    // command can always unload a saturated wheel. Coast after saturation.
    const parallel = dot(l, direction)
    const available = Math.sqrt(Math.max(0, (2*wheels)**2 - dot(l,l) + parallel**2)) - parallel
    powered = clamp(available / effort, 0, dt)
    saturated ||= powered < dt
    torque = add(external, scale(direction, effort))
  }
  // Body-frame torque split into two half-kicks around torque-free motion.
  // For constant principal-axis torque this integrates the angle exactly.
  const kick = scale(torque, powered/2)
  let state = free(rig.q, add(l, kick), inv, powered)
  state.l = add(state.l, kick)
  if (powered < dt) {
    const coast = dt - powered, rest = scale(external, coast/2)
    state = free(state.q, add(state.l, rest), inv, coast)
    state.l = add(state.l, rest)
  }
  const omega = apply(inv, state.l)
  return { q: state.q, axis: fromBody(state.q, nose), omega, tracking: false, saturated,
    alpha: scale(sub(omega, w), 1/dt) }
}
