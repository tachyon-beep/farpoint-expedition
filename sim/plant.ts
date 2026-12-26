import { z } from 'zod'
import { engines, event, mass } from './flight.ts'
import { leak } from './hardware.ts'
import type { Operations } from './frontier.ts'
import { add, clamp, dot, G0, norm, scale, sub } from './math.ts'
import { panelPower } from './operations.ts'
import { ephemeris, bodies } from './orbit.ts'
import { count, seats, type Stored } from './program.ts'
import { engineFactor } from './rig.ts'
import type { Flight, Vec } from './types.ts'

const circuits = ['A','B','payload','wheels','coolant','life','radio'] as const
const systems = ['coolant','short','leak','antenna','memory'] as const
export type Fault = typeof systems[number]
export const serviceSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('bus'), circuit: z.enum(circuits), on: z.boolean() }),
  z.strictObject({ op: z.literal('antenna'), mode: z.enum(['dish','omni','off']) }),
  z.strictObject({ op: z.literal('valve'), open: z.boolean() }),
  z.strictObject({ op: z.literal('radiator'), open: z.boolean() }),
  z.strictObject({ op: z.literal('recycle'), on: z.boolean() }),
  z.strictObject({ op: z.literal('service'), system: z.enum(systems) }),
  z.strictObject({ op: z.literal('settle') }), z.strictObject({ op: z.literal('desaturate') }),
  z.strictObject({ op: z.literal('reset') }),
])
export type Service = z.infer<typeof serviceSchema>

const day = 86400
const starts: Record<string, number> = { torrent: 3, forge: 2, spire: 8, wisp: 16, needle: 24 }
export const plantGuide = {
  electrical: 'A primary, B redundant DC feed. Isolation opens that circuit. A short drains the battery even on B: isolate A. Watchdog selects B + omni after 30 s without radio. Brownouts and overheat shed payload and wheels; reconnect explicitly.',
  thermal: 'Coolant pump and open radiator required. Panels and heat rejection depend on sun aspect; end-on shades side radiators. Processor trips at 348 K, recovers below 325 K. Reset cuts thrust and reboots for 8 s, does not reclose breakers.',
  repair: 'With engines idle, service swaps a line-replaceable unit in 60 powered seconds (one spare). Isolate A for short, close valve for leak, use omni for antenna, disconnect coolant pump for coolant. Restore circuits after service. Memory scrub via reset needs no spare.',
  propulsion: { starts, throttle: [.1,1], ignition: '0.25 Wh per engine per start. Wait for hot chambers to cool below restart threshold. Fuel remains settled for 120 s after thrust. Settle uses a +0.05 m/s ullage impulse. Closed feed isolates leak, engines and jets.' },
  wheels: 'Limit 4800 N·m·s + 10800 per wheel. Desaturate with working RCS, paired 2 m lever arm, Isp 240 s. Cancels stored momentum, not hull spin.',
  life: 'Per crew-day: 0.84 kg O2, 3 kg water, 1 kg CO2 exhaled. Powered scrubber removes CO2; recycling recovers 65% of scrubbed mass as O2 and 92% of water. Emergency bottle feeds until oxygenPa falls. Unsafe below 14 kPa O2 or above 2 kPa CO2. 120 s severe exposure incapacitates, 600 s fatal.',
  radio: 'Dish auto-tracks Haven, rear blind cone 15° off-world; body rates above 0.05 rad/s reduce gain. Omni has no pointing constraint. Dish 48 dB, omni 27 dB at ≤7 Gm, then −20 log₁₀(range/7 Gm). Downlink requires ≥0 dB, uplink ≥−3 dB. radioBps is hardware budget before occultation.',
}

/** Per-vessel state. No timers depend on a wall clock or object identity. */
export interface Plant {
  bus: Record<typeof circuits[number], boolean>; powered: boolean; health: number
  faults: Partial<Record<Fault, boolean>>; severity: number
  antenna: 'dish'|'omni'|'off'; silence: number; reset: number; boots: number; tripped: boolean
  memoryErrors: number; nextUpset: number; work: { system: Fault; left: number } | null
  radiatorOpen: boolean; computerK: number; radiatorK: number; cabinK: number; heatW: number; rejectedW: number
  feedOpen: boolean; startsLeft: number[]; settled: number; momentum: Vec
  occupants: number; recycle: boolean; oxygen: number; water: number; co2: number
  stress: number; incapacitated: boolean
}

export function makePlant(s: Stored, seed: number): Plant {
  const { flight: f, ship, power } = s
  const occupants = ship.crew.length
  const reserve = !occupants && (count(f,'port') || count(f,'cabin')) ? seats(f) : 0
  const severity = .85 + .3 * ((Math.imul(seed ^ 0x79bc, 0x9e3779b1) >>> 0) / 2**32)
  const plant: Plant = {
    bus: { A:true, B:false, payload:true, wheels:true, coolant:true, life:true, radio:true },
    powered: !power.outage, health: 1, faults: {}, severity, antenna: 'dish', silence: 0,
    reset: 0, boots: 0, tripped: false, memoryErrors: 0, nextUpset: 20000 * severity, work: null,
    radiatorOpen: true, computerK: 299, radiatorK: 285, cabinK: 294, heatW: 0, rejectedW: 0,
    feedOpen: true, startsLeft: f.design.stages.map(x => starts[x.engine]), settled: 120, momentum: [0,0,0],
    occupants, recycle:true, oxygen: 4*occupants + reserve, water: 14*occupants + 2*reserve, co2: 0,
    stress: 0, incapacitated: false,
  }
  f.plant = plant
  if (f.rig) f.rig.cargo += plantMass(f)
  return plant
}

function supplied(p: Plant, power: Operations) {
  return !power.outage && power.charge > 0 && (p.bus.B || (p.bus.A && !p.faults.short))
}

function cut(f: Flight) {
  f.controls.throttle = 0
  if (f.precision) f.precision.ionWatts = 0
}

function shed(f: Flight, power: Operations) {
  const p = f.plant!
  cut(f)
  power.economy = true
  p.bus.payload = p.bus.wheels = false
  if (f.rig) f.rig.torque = [0,0,0]
}

export function injectFault(s: Stored, kind: Fault): void {
  const { flight: f, power } = s, p = f.plant!
  p.faults[kind] = true
  if (kind === 'memory') {
    p.memoryErrors++
    p.boots++
    p.reset = 8
    shed(f, power)
  }
  p.powered = supplied(p, power)
  if (!p.powered) cut(f)
}

export function computerOnline(s: Pick<Stored,'flight'|'power'>): boolean {
  const { flight:f, power } = s, p = f.plant
  return f.status !== 'destroyed' && (p ? supplied(p,power) && !p.reset && !p.tripped : !power.outage)
}

// RF only. Geometric occultation and propagation time belong to the network.
// Link margin is relative to a 64 bit/s robust channel. Dish servo follows
// Haven unless masked by the engine deck, or outrun during a fast slew.
function budget(f: Flight, power: Operations) {
  const p = f.plant!, dish = p.antenna === 'dish'
  if (!supplied(p,power) || !p.bus.radio || p.antenna === 'off' || (dish && p.faults.antenna) || f.status === 'destroyed') return -120
  let distance = norm(f.r)
  if (f.body !== 'haven') {
    let r = f.r, b = bodies[f.body]
    while (b.parent) {
      r = add(ephemeris(b.id, f.t, f.precision).r, r)
      b = bodies[b.parent]
    }
    const home = sub(ephemeris('haven',f.t,f.precision).r, r)
    distance = norm(home)
    if (dish && dot(f.axis, home) < -.965925826 * distance) return -120
  }
  const pointingLoss = dish && f.rig ? 60*Math.max(0, norm(f.rig.omega) - .05) : 0
  const gain = dish ? 48 : 27
  return gain - pointingLoss - 20*Math.log10(Math.max(1, distance / 7e9))
}

function bitrate(db: number) {
  return db < -3 ? 0 : Math.max(64, Math.floor(64 * 10**(db/10)))
}

export function radioLink(s: Pick<Stored,'flight'|'power'>): { uplink:boolean; downlink:boolean; bps:number } {
  if (!s.flight.plant) return { uplink: !s.power.outage, downlink: !s.power.outage, bps: s.power.outage ? 0 : 1e6 }
  const db = budget(s.flight, s.power)
  return { uplink: db >= -3, downlink: db >= 0, bps: bitrate(db) }
}

function battery(p: Plant, power: Operations) {
  return power.outage ? 0 : 24 + 4 * power.charge / power.capacity - .04*Math.max(0,p.cabinK - 310)
}

/** Instantaneous regulated DC load; replaces (does not add to) the classic hotel load. */
export function plantDraw(f: Flight, power: Operations, ionWatts: number): number {
  const p = f.plant!, bus = p.bus
  const fault = bus.A && p.faults.short ? 1200*p.severity : 0
  if (!supplied(p,power)) return 3 + fault
  const processor = p.tripped || p.reset ? 6 : power.economy ? 16 : 34
  const comms = !bus.radio || p.antenna === 'off' ? 0 : p.antenna === 'dish' ? 40 : 8
  const life = bus.life && p.occupants ? 15 + p.occupants * (p.recycle ? 75 : 20) + clamp(289-p.cabinK,0,12)*15 : 0
  const wheels = bus.wheels ? 10 + (f.rig && (norm(f.rig.torque) || norm(f.rig.omega) > .01) ? 65 : 0) : 0
  return 3 + processor + comms + life + wheels + fault + ionWatts + (f.rig?.hull?.watts ?? 0) + (p.work ? 90 : 0) +
    (bus.coolant ? 14 : 0) + (bus.payload ? power.economy ? 8 : 79 : 0) + (f.controls.throttle && f.stages[0]?.fuel ? 120 : 0)
}

// Three thermal masses (J/K). Backward Euler on a star conductance network;
// the two internal heat flows cancel. Linearize T⁴ as a secant to the sink
// at the previous T so even long surface steps remain passive and positive.
function thermal(f: Flight, dt: number, watts: number, sun: number, side: number) {
  const p = f.plant!, heat = p.computerK, wall = p.cabinK, rad = p.radiatorK
  const crew = p.occupants, modules = f.rig?.hull?.radiators ?? count(f,'radiator')
  const pump = p.powered && p.bus.coolant && !p.faults.coolant
  const kr = pump ? 22 + modules*6 + crew*10 : .35
  const kw = 6 + 12*crew
  const area = (p.radiatorOpen ? 1.15 + .7*modules + .75*crew : .08) * clamp((rad-255)/25, .08, 1)
  const sink = 230, radiation = .86 * 5.670374419e-8 * area * (rad + sink) * (rad*rad + sink*sink)
  const kc = 1.2 + .8*crew // hull insulation conductance to the effective environment
  const cr = (7000 + 2000*modules)/dt, cw = (20000 + 6000*crew)/dt, ch = 4800/dt
  const engine = f.controls.throttle * 700, entry = 1200*f.heat
  const electronics = .75*watts + engine + entry
  const cabin = .25*watts + 80*crew + 25*sun
  const solar = area * 80 * sun * side
  const radSource = cr*rad + radiation*sink + solar
  const wallSource = cw*wall + kc*270 + cabin
  const dr = cr+kr+radiation, dw = cw+kw+kc
  p.computerK = (ch*heat + electronics + kr*radSource/dr + kw*wallSource/dw) / (ch + kr + kw - kr*kr/dr - kw*kw/dw)
  p.radiatorK = (radSource + kr*p.computerK)/dr
  p.cabinK = (wallSource + kw*p.computerK)/dw
  p.heatW = electronics + cabin + solar
  p.rejectedW = radiation*(p.radiatorK - sink) + kc*(p.cabinK - 270)
}

/** Post-flight energy/thermal step. Operations owns battery Wh and passes
 * actual battery discharge (Wh), dissipated load and relative irradiance. */
export function advancePlant(f: Flight, power: Operations, dt: number, discharge: number, watts: number, sun: number, side: number): void {
  const p = f.plant!, bus = p.bus
  p.powered = supplied(p,power)
  thermal(f, dt, watts, sun, side)
  const nominal = 300 + 1200 * (f.rig?.hull?.batteries ?? count(f,'battery'))
  // 20% permanent loss over 1000 discharge cycles at room temperature;
  // hot calendar aging and cold/overheated cells also reduce usable charge.
  p.health = Math.max(.45, p.health - .0002*discharge/nominal - dt/(30*365*day)*2**clamp((p.cabinK-298)/10,-4,8))
  const derate = clamp(1 - .006*Math.max(0, 275-p.cabinK, p.cabinK-315), .45, 1)
  power.capacity = nominal*p.health*derate
  power.charge = Math.min(power.capacity,power.charge)
  if (p.powered) {
    p.reset = p.reset > dt + 1e-8 ? p.reset - dt : 0
    if (p.work && (p.work.left -= dt) <= 1e-8) {
      delete p.faults[p.work.system]
      p.work = null
      event(f,'Service complete')
    }
    const dose = f.precision?.radiationDose ?? 0
    if (dose >= p.nextUpset) {
      p.memoryErrors++
      p.nextUpset += 20000*p.severity
      if (p.memoryErrors % 4 === 0) {
        p.faults.memory = true
        p.boots++
        p.reset = 8
        shed(f,power)
        event(f,'Memory parity trap · recovery boot')
      }
    }
  }
  if (!p.tripped && p.computerK >= 348) {
    p.tripped = true
    p.boots++
    shed(f,power)
    p.antenna = 'omni'
    event(f,'Thermal trip · survival power')
  } else if (p.tripped && p.computerK <= 325) {
    p.tripped = false
    p.reset = 8
    event(f,'Thermal interlock released')
  }
  if (!p.powered) shed(f,power)
  p.silence = budget(f,power) < 0 ? p.silence + dt : 0
  if (p.silence >= 30 - 1e-8) {
    if (!p.powered) { bus.A = false; bus.B = true }
    p.antenna = 'omni'
    bus.radio = true
    p.silence = 0
    p.powered = supplied(p,power)
  }
  if (f.precision && !bus.payload) f.precision.ionWatts = 0
  p.settled = f.status !== 'flying' || f.controls.throttle ? 120 : p.settled > dt + 1e-8 ? p.settled - dt : 0
  const stage = f.stages[0]
  if (stage && p.feedOpen && p.faults.leak) {
    if(f.rig?.hull) leak(f,dt*.04*p.severity)
    else stage.fuel = Math.max(0,stage.fuel - dt*.04*p.severity)
    if (!stage.fuel) cut(f)
  }
}

function takePower(power: Operations, wh: number) {
  if (power.charge <= wh) throw new Error(`Need more than ${wh} Wh`)
  power.charge -= wh
}

function jets(f: Flight, kg: number) {
  if (!f.plant!.feedOpen) throw new Error('Propellant manifold isolated')
  const stage = f.stages[0]
  if (!stage || stage.fuel < kg) throw new Error('Insufficient active-stage jet propellant')
  stage.fuel -= kg
}

function chamber(f: Flight, stage: number) {
  let kelvin = 288
  if (f.rig) for (const part of f.rig.parts) {
    if (part.kind === 'engine' && part.stage === stage && !part.failed) kelvin = Math.max(kelvin,part.temperature)
  }
  return kelvin
}

/** Called before assigning throttle. Redundant commands and throttle changes
 * on an already firing engine are not additional ignitions. */
export function ignition(s: Stored, throttle: number): void {
  const { flight:f, power } = s, p = f.plant
  if (!p || !throttle) return
  if (!(throttle >= (f.rig?.hull ? 0 : .1) && throttle <= 1)) throw new Error(f.rig?.hull ? 'Throttle range is 0–1' : 'Throttle range is 0 or 0.1–1')
  if (f.rig?.hull?.pump) throw new Error('Stop the transfer pump before ignition')
  if (!computerOnline(s)) throw new Error('Flight computer offline')
  if (!p.feedOpen) throw new Error('Open propellant feed before ignition')
  if (p.work) throw new Error('Service underway')
  const stage = f.stages[0], index = f.design.stages.length - f.stages.length
  if (!stage?.fuel || !engineFactor(f)) throw new Error('No live engine or propellant')
  if (f.controls.throttle) return
  if (!p.startsLeft[index]) throw new Error('Igniters exhausted')
  if (!p.settled && f.status === 'flying') throw new Error('Settle propellant before ignition')
  if (chamber(f,index) > 850/p.severity) throw new Error('Nozzle too hot for reliable restart')
  takePower(power,.25*stage.engines)
  p.startsLeft[index]--
}

export function service(s: Stored, a: Service): void {
  const { flight:f, ship, power } = s, p = f.plant!
  if (!computerOnline(s)) throw new Error('Flight computer offline')
  switch (a.op) {
    case 'bus':
      if (a.on && ((a.circuit === 'A' && p.work?.system === 'short') || (a.circuit === 'coolant' && p.work?.system === 'coolant'))) throw new Error('Keep circuit isolated during service')
      p.bus[a.circuit] = a.on
      p.powered = supplied(p,power)
      if (!p.powered) shed(f,power)
      if (!p.bus.payload && f.precision) f.precision.ionWatts = 0
      break
    case 'antenna':
      if (a.mode === 'dish' && p.work?.system === 'antenna') throw new Error('Dish under service')
      p.antenna = a.mode
      break
    case 'radiator': p.radiatorOpen = a.open; break
    case 'valve':
      if (a.open && p.work?.system === 'leak') throw new Error('Manifold under service')
      p.feedOpen = a.open
      if (!a.open) cut(f)
      break
    case 'recycle': p.recycle = a.on; break
    case 'reset':
      takePower(power,.2)
      cut(f)
      p.boots++
      p.reset = 8
      p.memoryErrors = 0
      delete p.faults.memory
      break
    case 'settle': {
      if (f.status !== 'flying' || f.controls.throttle) throw new Error('Ullage requires free coast')
      jets(f, -mass(f)*Math.expm1(-.05/(240*G0)))
      f.v = add(f.v,scale(f.axis,.05))
      f.expended += .05
      p.settled = 120
      break
    }
    case 'desaturate': {
      if (!count(f,'rcs') || !p.bus.wheels) throw new Error('Need working RCS and powered wheels')
      const h = norm(p.momentum)
      if (!h) throw new Error('No stored momentum')
      jets(f,h/(2*240*G0))
      p.momentum = [0,0,0]
      break
    }
    case 'service': {
      if (a.system === 'memory') return service(s,{op:'reset'})
      if (p.work || f.controls.throttle || f.precision?.ionWatts) throw new Error('Service requires idle engines and repair unit')
      if (!ship.spares) throw new Error('A spare kit is required')
      if (a.system === 'short' && p.bus.A) throw new Error('Isolate A before servicing')
      if (a.system === 'coolant' && p.bus.coolant) throw new Error('Isolate coolant before servicing')
      if (a.system === 'leak' && p.feedOpen) throw new Error('Close feed before servicing')
      if (a.system === 'antenna' && p.antenna === 'dish') throw new Error('Switch off dish before servicing')
      // A blind replacement costs the same even when the diagnosis is wrong.
      p.work = { system:a.system, left:60 }
      ship.spares--
      if (f.rig) f.rig.cargo -= 5
      break
    }
  }
}

export function plantMass(f: Flight): number {
  const p = f.plant
  return p ? p.oxygen + p.water + p.co2 : 0
}

/** The caller checks vessel connectivity. Tanks are sized by working seats. */
export function pump(source: Stored, dest: Stored, resource: 'oxygen'|'water', kg: number): void {
  const a = source.flight.plant!, b = dest.flight.plant!
  if (a === b || !(kg > 0 && kg <= a[resource])) throw new Error('Invalid transfer or insufficient stores')
  if (!supplied(a,source.power) || !a.bus.life) throw new Error('Source life-support pumps offline')
  if (b[resource] + kg > seats(dest.flight)*(resource === 'oxygen' ? 4 : 14)) throw new Error('Receiving tank capacity exceeded')
  takePower(source.power,.1*kg)
  a[resource] -= kg
  b[resource] += kg
  if (source.flight.rig) source.flight.rig.cargo -= kg
  if (dest.flight.rig) dest.flight.rig.cargo += kg
}

// Three cubic metres of breathing space per occupied bunk, ideal-gas partial
// pressures. The regulated O2 bottle backs the cabin up to 21 kPa.
function pressures(p: Plant) {
  const rt = 8.314*p.cabinK/(3*Math.max(1,p.occupants))
  return { oxygenPa: Math.min(21000,p.oxygen*rt/.032), co2Pa:p.co2*rt/.044 }
}

/** Food is already debited in universe.provisions; CO2 includes metabolic
 * carbon from that food. Unrecovered water and scrubber waste are vented. */
export function lifeSupport(s: Stored, dt: number): void {
  const { flight:f, ship, power } = s, p = f.plant
  if (!p || f.status === 'destroyed') return
  p.occupants = ship.crew.length
  if (f.status === 'pad') return
  const before = plantMass(f), live = p.bus.life && supplied(p,power)
  const breaths = Math.min(p.occupants*dt/day,p.oxygen/.84)
  const removed = live ? Math.min(p.co2+breaths,1.3*seats(f)*dt/day) : 0
  p.co2 = p.co2 + breaths - removed
  p.oxygen = Math.max(0,p.oxygen - .84*breaths + (live && p.recycle ? .65*removed : 0))
  p.water = Math.max(0,p.water - 3*p.occupants*dt/day*(live && p.recycle ? .08 : 1))
  if (f.rig) f.rig.cargo += plantMass(f)-before
  const { oxygenPa, co2Pa } = pressures(p)
  const danger = oxygenPa < 14000 || co2Pa >= 2000 || p.cabinK < 255 || p.cabinK > 322
  const stress = danger ? 1 : !p.water ? 1/144 : -2
  p.stress = p.occupants ? Math.max(0,p.stress + stress*dt) : 0
  if (!p.incapacitated && p.stress >= 120) event(f,'Crew incapacitated')
  p.incapacitated = p.stress >= 120
  if (p.stress >= 600) {
    event(f,'Cabin conditions fatal · crew lost')
    if (f.rig) f.rig.cargo -= 85*ship.crew.length
    ship.lost.push(...ship.crew)
    ship.crew.length = p.occupants = 0
  }
}

/** Raw channels only; no injected-fault labels. Sensor noise and availability
 * are applied by the instrument layer, not by polling the plant. */
export function readings(s: Stored): Record<string,number> {
  const { flight:f, power } = s, p = f.plant!, bus = p.bus, v = battery(p,power)
  const loadW = plantDraw(f,power,f.precision?.ionWatts ?? 0)
  const stage = f.stages[0], index = f.design.stages.length - f.stages.length
  const engine = stage && engines[stage.engine]
  const linkDb = budget(f,power)
  let jointDamage = 0
  for (const part of f.rig!.parts) jointDamage = Math.max(jointDamage,part.fatigue??0)
  const leakKgS = p.faults.leak && p.feedOpen && stage?.fuel ? .04*p.severity : 0
  return {
    vibration: f.rig!.vibration??0, jointDamage,
    busAV: bus.A && v ? p.faults.short ? 1.5 : v : 0, busBV: bus.B ? v : 0, batteryV:v, mainA:v ? loadW/v : 0,
    loadW, solarW:panelPower(f,power).watts, capacityWh:power.capacity,
    computerK:p.computerK, radiatorK:p.radiatorK, cabinK:p.cabinK, heatW:p.heatW, rejectedW:p.rejectedW,
    oxygenKg:p.oxygen, waterKg:p.water, co2Kg:p.co2, ...pressures(p),
    feedKgS:leakKgS + (stage?.fuel ? f.controls.throttle * stage.engines * engine.thrust * engineFactor(f)/(engine.isp*G0) : 0),
    settledS:p.settled, startsLeft:p.startsLeft[index] ?? 0, chamberK:chamber(f,index), restartLimitK:850/p.severity,
    momentumNms:norm(p.momentum), limitNms:4800+10800*count(f,'wheel'), resetS:p.reset,
    memoryErrors:p.memoryErrors, serviceS:p.work?.left ?? 0, linkDb, radioBps:bitrate(linkDb),
    computerOn:+computerOnline(s), crewAble:+!p.incapacitated, feedOpen:+p.feedOpen, recycleOn:+p.recycle,
    radiatorOpen:+p.radiatorOpen, payloadOn:+bus.payload, wheelsOn:+bus.wheels, radioOn:+bus.radio,
    coolantOn:+bus.coolant, lifeOn:+bus.life, backupOn:+bus.B, primaryOn:+bus.A, dishOn:+(p.antenna==='dish'),
  }
}
