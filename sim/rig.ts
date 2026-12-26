import { COOL_TIME, engines, event, mass, tanks } from './flight.ts'
import { add, cross, DEG, G0, norm, scale, sub, unit } from './math.ts'
import { loadTree, type Hull } from './hardware.ts'
export { stepServices } from './hardware.ts'
import { equipment } from './program.ts'
import type { MechanicAction, ModuleKind } from './program.ts'
import { fromBody, initialAttitude, rotateCraft, toBody } from './rotation.ts'
import type { Quaternion, Rotation, Tensor } from './rotation.ts'
import type { Flight, Vec } from './types.ts'

export { toBody }

interface Part {
  id: string; kind: 'tank' | 'engine' | ModuleKind; stage?: number
  at: Vec; radius: number; height: number; mass: number // dry kg; only Stage stores propellant
  temperature: number; load: number; failed: boolean; fatigue?: number
}
export interface Rig {
  q: Quaternion; omega: Vec; tracking: boolean; saturated: boolean
  sas: boolean; torque: Vec; gimbal: [number, number]; efficiency: number
  cargo: number; attached: number; moduleMass: number; parts: Part[]; vibration?: number
  hull?: Hull; upgrade?: {thrust?: number; shield?: number}; swivel?: {axis: Vec; aim: Vec}
}

const ambient = 288 // K, heat sink temperature
const axial: Vec = [0, 0, 1]

export function alignRig(f: Flight): void {
  if (f.rig) f.rig.q = initialAttitude(f.axis)
}

// The command module occupies z = -1.5..1.5 m. Work back from the last
// stage, retaining original stage IDs even after shedding earlier stages.
export function createRig(f: Flight): Rig {
  const b = f.design.build!, parts: Part[] = []
  const mounts = new Map<string, Vec>()
  for (const m of b.mounts ?? []) {
    const s = f.stages[m.stage]
    const id = `${m.kind}:${m.stage}:${m.index}`
    if (!s || !Number.isInteger(m.index) || m.index < 0 || m.index >= (m.kind === 'engine' ? s.engines : s.tanks)) {
      throw new Error(`No such part to mount: ${id}`)
    }
    if (mounts.has(id)) throw new Error(`Duplicate mount: ${id}`)
    mounts.set(id, m.at)
  }
  const initial = { temperature: ambient, load: 0, failed: false }
  let top = -1.5
  for (let stage = f.stages.length - 1; stage >= 0; stage--) {
    const s = f.stages[stage], tank = tanks[s.tank], engine = engines[s.engine]
    const radius = Math.cbrt(tank.capacity / 5400)
    const height = 2.4 * radius
    const bell = .35 + .6 * Math.sqrt(engine.thrust / 1e6)
    const ring = s.engines > 1 ? 1.05 * bell / Math.sin(Math.PI / s.engines) : 0
    const base = top - height*s.tanks
    for (let i = s.tanks - 1; i >= 0; i--) {
      const id = `tank:${stage}:${i}`
      parts.push({ id, kind: 'tank', stage, radius, height, mass: tank.dry,
        at: mounts.get(id) ?? [0, 0, top - height*(i+.5)], ...initial })
    }
    for (let i = s.engines - 1; i >= 0; i--) {
      const id = `engine:${stage}:${i}`, angle = 2*Math.PI*i / s.engines
      parts.push({ id, kind: 'engine', stage, radius: bell, height: 2*bell, mass: engine.mass,
        at: mounts.get(id) ?? [ring*Math.cos(angle), ring*Math.sin(angle), base - bell], ...initial })
    }
    top = base - 2*bell
  }
  parts.reverse()
  let moduleMass = 0
  for (const [i, m] of (b.modules ?? []).entries()) {
    const kg = equipment[m.kind].mass
    const radius = Math.cbrt(kg / 480)
    parts.push({ id: `module:${i}`, kind: m.kind, at: m.at, radius, height: 2*radius, mass: kg, ...initial })
    moduleMass += kg
  }
  return { parts, q: initialAttitude(f.axis), omega: [0, 0, 0], tracking: false, saturated: false,
    sas: true, torque: [0, 0, 0], gimbal: [0, 0], efficiency: 1, moduleMass, attached: 0,
    cargo: 85 * (b.crew?.length ?? 0) + (b.supplies ?? 0) + 5 * (b.spares ?? 0) }
}

export function engineFactor(f: Flight, index = 0): number {
  const s = f.stages[index], rig = f.rig
  if (!s || (!index && f.plant && !f.plant.feedOpen)) return 0
  if (!rig) return 1
  if (rig.hull && !index) {
    const e=engines[s.engine],h=rig.hull
    return rig.efficiency*h.flow*e.isp*G0/(s.engines*e.thrust*h.throttle)
  }
  const stage = f.design.stages.length - f.stages.length + index
  let live = 0
  for (const p of rig.parts) {
    if (p.stage === undefined || p.stage > stage) break
    if (p.kind === 'engine' && p.stage === stage && !p.failed) live++
  }
  return (index ? 1 : rig.efficiency) * live / s.engines
}

export interface Shape extends Tensor {
  center: Vec; pressure: Vec; thrust: Vec; kg: number; active: number; live: number
  wings: number; braces: number; radiators: number; wheels: number
}

// Mass and area moments in the craft frame. Draw evenly from tanks in a
// stage. The command module, stores and docked mass share the hub at z = 0.
export function properties(f: Flight, solo = false): Shape {
  const rig = f.rig!, active = f.design.stages.length - f.stages.length
  const kg = mass(f) - (solo ? rig.attached : 0)
  let hub = kg, area = 1.5, live = 0, wings = 0, braces = 0, radiators = 0, wheels = 0
  const center: Vec = [0,0,0], pressure: Vec = [0,0,0], thrust: Vec = [0,0,0]
  const inertia: Vec = [0,0,0], products: Vec = [0,0,0]
  for (const p of rig.parts) {
    const stage = p.stage === undefined ? undefined : f.stages[p.stage - active]
    const mount = rig.hull?.mounts[p.id]
    const m = p.mass + (p.kind === 'tank' ? mount?.fuel ?? stage!.fuel / stage!.tanks : 0)
    const [x,y,z] = p.at
    hub -= m
    center[0] += x*m; center[1] += y*m; center[2] += z*m
    const transverse = (3*p.radius**2 + p.height**2)/12
    inertia[0] += m*(transverse + y*y + z*z)
    inertia[1] += m*(transverse + x*x + z*z)
    inertia[2] += m*(.5*p.radius**2 + x*x + y*y)
    products[0] -= m*y*z; products[1] -= m*z*x; products[2] -= m*x*y
    if (p.failed) continue
    const extension = p.kind === 'wing' ? mount?.joint?.position ?? 1 : 0
    const weight = p.kind === 'wing' ? 8*extension : p.radius * p.height
    area += weight
    pressure[0] += weight*x; pressure[1] += weight*y; pressure[2] += weight*z
    if (p.kind === 'engine' && p.stage === active) {
      if (mount && !mount.flow) continue
      live++
      const fraction = mount ? mount.flow / rig.hull!.flow : 1
      thrust[0] += x*fraction; thrust[1] += y*fraction; thrust[2] += z*fraction
    } else if (p.kind === 'wing') wings += extension
    else if (p.kind === 'brace' && !p.id.startsWith('hub:')) braces++
    else if (p.kind === 'radiator') radiators++
    else if (p.kind === 'wheel' && (!mount || mount.linked && mount.powered)) wheels++
  }
  // Compound tensors arrive about this hub; shift the entire assembly once.
  if (!solo && rig.attached && f.berth?.compound) {
    const c = f.berth.compound
    hub -= rig.attached
    for (let i = 0; i < 3; i++) {
      center[i] += rig.attached * c.center[i]
      inertia[i] += c.inertia[i]
      products[i] += c.products[i]
    }
  }
  const plant = f.plant
  if (rig.hull) radiators = rig.hull.radiators
  if (plant && (!plant.radiatorOpen || !plant.bus.coolant || plant.faults.coolant || !plant.powered)) radiators = 0
  // Shift from the hub to the current centre (parallel-axis theorem).
  for (let i = 0; i < 3; i++) {
    center[i] /= kg
    pressure[i] /= area
    if (live && !rig.hull) thrust[i] /= live
  }
  const [x,y,z] = center
  inertia[0] += hub*1.3125 - kg*(y*y + z*z)
  inertia[1] += hub*1.3125 - kg*(x*x + z*z)
  inertia[2] += hub*1.125 - kg*(x*x + y*y)
  products[0] += kg*y*z; products[1] += kg*z*x; products[2] += kg*x*y
  return { center, inertia, products, pressure, thrust, live, wings, braces, radiators, wheels, kg, active }
}

function nozzle(rig: Rig): Vec {
  const [x,y] = rig.gimbal
  return x || y ? unit([Math.tan(x*DEG), Math.tan(y*DEG), 1]) : axial
}

export function thrustAxis(rig: Rig, pose: { axis: Vec; q: Quaternion }): Vec {
  return rig.gimbal[0] || rig.gimbal[1] ? fromBody(pose.q, nozzle(rig)) : pose.axis
}

// All live nozzles share a setting, so their equivalent force acts at the
// centroid. The aerodynamic resultant opposes `resistance`, at the CP.
export function steer(f: Flight, p: Shape, dt: number, command: Vec, thrust = 0,
                      resistance?: Vec, pressure = 0, q = f.rig!.q): Rotation {
  const rig = f.rig!, arm = sub(p.thrust, p.center)
  let torque = scale(cross(arm, nozzle(rig)), thrust)
  if (pressure && resistance) {
    const drag = cross(sub(p.pressure, p.center), toBody(q, resistance))
    torque = sub(torque, drag)
    // Angular damping from transverse flow; implicit reduction at high q.
    if (!rig.tracking || !rig.sas) {
      const k = .012 * pressure * (1+p.wings)
      for (let i = 0; i < 3; i++) torque[i] -= rig.omega[i] * k / (1 + dt*k / p.inertia[i])
    }
  }
  const wheelMoment = 2400 + p.wheels*5400
  const trim = .09*thrust*Math.abs(arm[2]) + pressure*(.5 + p.wings)
  return rotateCraft(rig, p, f.axis, command, dt, torque, wheelMoment, trim, f.plant)
}

export const coolingTime = (p: Shape) => COOL_TIME / (1 + .85*p.radiators)

// Joint resultants combine axial acceleration, rotational loads and nozzle
// bending with exposed area pressure. Trusses share load across the stack.
// Thermal response is the exact solution of a local first-order heat balance
// at fixed flux over the step, including long engine-off time warps.
export function finishRig(f: Flight, p: Shape, pose: Rotation, dt: number, acceleration = 0,
                          thrust = 0, pressure = 0, flux = 0): void {
  const rig = f.rig!
  f.axis = pose.axis
  rig.q = pose.q
  rig.omega = pose.omega
  rig.saturated = pose.saturated
  rig.tracking = pose.tracking
  // Only commit the full step, never the midpoint steering prediction.
  if (pose.momentum) f.plant!.momentum = pose.momentum
  const support = 1 + .6*p.braces
  const cooling = coolingTime(p)
  const fraction = -Math.expm1(-dt/cooling)
  const engineLoad = thrust ? thrust / (p.live * engines[f.stages[0].engine].thrust) : 0
  // Broadband forcing from chamber oscillation and aerodynamic buffet.
  // Decay with a structural ring-down time rather than clearing it at cutoff.
  if (f.plant) {
    const excitation = (engineLoad * .45 + pressure/80000) / support
    const prior = rig.vibration ?? 0
    rig.vibration = excitation + (prior-excitation)*Math.exp(-dt/.8)
  }
  if (rig.hull) {
    loadTree(f,p,pose,dt,acceleration,thrust,nozzle(rig),pressure,flux)
    return
  }
  for (const part of rig.parts) {
    const engine = part.kind === 'engine', tank = part.kind === 'tank'
    const power = engine && !part.failed && part.stage === p.active ? engineLoad : 0
    const offset = Math.hypot(part.at[0], part.at[1])
    const exposure = (part.kind === 'wing' ? 1.7 : 1) + Math.min(1, offset/6)
    const heat = flux * exposure / (engine ? 35000 : tank ? 22000 : 15000) + power*5.7
    part.temperature += fraction * (ambient + cooling*heat - part.temperature)
    if (part.failed) continue
    const arm = sub(part.at, p.center)
    const spin = norm(add(cross(pose.alpha, arm), cross(pose.omega, cross(pose.omega, arm))))
    const joint = (acceleration + spin) * (1 + .1*offset) / ((tank || engine ? 16 : 12) * G0)
    const bending = power * Math.hypot(.42, offset*.19)
    const aero = pressure * exposure / (part.kind === 'radiator' ? 95_000 : 165_000)
    part.load = Math.hypot(joint, bending, aero) / support
    const hot = part.temperature >= (engine ? 1250 : tank ? 620 : part.kind === 'radiator' ? 800 : 570)
    // Cumulative damage per equivalent full-load second. Mean load and
    // vibration both matter; resting on the ground is not a stress cycle.
    if (rig.vibration && part.load > .1) {
      const amplitude = (part.load-.1)*Math.min(1, rig.vibration * exposure)
      part.fatigue = Math.min(1,(part.fatigue ?? 0) + dt*amplitude**4/60)
    }
    const fatigue = part.fatigue === 1
    if (!hot && !fatigue && part.load < 1) continue
    part.failed = true
    event(f, `${part.id} failed · ${hot ? `overheated at ${Math.round(part.temperature)} K` : fatigue ? 'joint fatigue' : `joint overload ${part.load.toFixed(2)}×`}`)
    if (tank) {
      f.status = 'destroyed'
      f.controls.throttle = 0
      event(f, 'Propellant tank rupture · vehicle lost')
      return
    }
    if (engine && part.stage === p.active &&
        !rig.parts.some(x => x.kind === 'engine' && x.stage === p.active && !x.failed)) {
      rig.efficiency = 0
      f.controls.throttle = 0
    }
  }
}

export function mechanicalAction(f: Flight, a: MechanicAction): void {
  const rig = f.rig
  if (!rig) throw new Error('Requires a modular vehicle')
  if (a.op === 'attitude') {
    if (a.sas === undefined && !a.gimbal && !a.torque) throw new Error('Specify an attitude setting')
    if (a.sas !== undefined) rig.sas = a.sas
    if (a.torque) rig.torque = a.torque
    if (a.gimbal) rig.gimbal = a.gimbal
    return
  }
  if (f.plant && !f.plant.feedOpen) throw new Error('Propellant manifold isolated')
  if (a.op === 'feed') {
    if (rig.hull) throw new Error('Use a routed pump transfer between installed tanks')
    const from = f.stages[a.from], to = f.stages[a.to]
    if (!from || !to || from === to) throw new Error('Select two different remaining stages')
    if (!(a.kg > 0 && a.kg <= from.fuel)) throw new Error('Insufficient source propellant')
    if (a.kg > to.capacity - to.fuel) throw new Error('Destination tank capacity exceeded')
    from.fuel -= a.kg
    to.fuel += a.kg
    event(f, `Crossfeed · ${a.kg} kg from stage ${a.from} to ${a.to}`)
    return
  }
  if (f.status !== 'flying') throw new Error('Translation jets require free flight')
  if (!rig.parts.some(p => p.kind === 'rcs' && !p.failed && (!rig.hull || rig.hull.mounts[p.id].linked && rig.hull.mounts[p.id].powered))) throw new Error('No working RCS translation jets')
  const dv: Vec = [a.x, a.y, a.z], speed = norm(dv)
  if (!speed) throw new Error('Specify a nonzero RCS impulse')
  // Paired jets translate without a moment, using the active tank, not an
  // independent, massless supply. They do not need a working main engine.
  const used = -mass(f) * Math.expm1(-speed / (240*G0))
  const stage = f.stages[0]
  if (!stage || used > stage.fuel) throw new Error('Insufficient active-stage propellant for RCS')
  stage.fuel -= used
  f.v = add(f.v, fromBody(rig.q, dv))
  f.expended += speed
  if (f.plant && a.z >= .05) f.plant.settled = 120
  event(f, `RCS translation · ${speed.toFixed(3)} m/s`)
}
