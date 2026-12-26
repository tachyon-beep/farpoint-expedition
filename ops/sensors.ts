import { relativeReadings } from '../sim/berth.ts'
import { density, weather } from '../sim/environment.ts'
import { telemetry } from '../sim/flight.ts'
import { surveyedSite } from '../sim/industry.ts'
import { add, clamp, DEG, dot, G0, norm, scale, sub, unit } from '../sim/math.ts'
import { home } from '../sim/operations.ts'
import { bodies, elements, ephemeris } from '../sim/orbit.ts'
import { computerOnline, plantGuide, radioLink, readings } from '../sim/plant.ts'
import { environmentReadings, ION_NEWTONS_PER_WATT } from '../sim/precision.ts'
import { count, type Stored } from '../sim/program.ts'
import { fromBody, toBody, type Quaternion } from '../sim/rotation.ts'
import type { Flight, Vec } from '../sim/types.ts'

export type Mode = 'engineering' | 'operational' | 'scientific' | 'contingency'
export interface Reading {
  value: number | null; unit: string; uncertainty: number; measuredAt: number
  instrument: string; frame: string; quality: string
}
export type Frame = Record<string, Reading>

const instruments = {
  star: 'axisX axisY axisZ quatX quatY quatZ quatW', imu: 'omegaX omegaY omegaZ acceleration',
  radar: 'radar', doppler: 'vertical surfaceSpeed', optical: 'targetAz targetEl',
  fuel: 'fuel mass thrust drive', thermal: 'temperature heat ablator', panel: 'charge throttle contact',
  air: 'density pressure q airspeed', survey: 'elevation slope limbDensity2 limbDensity12 surfaceDensity scaleHeight',
  nav: 'altitude lat lon x y z vx vy vz speed vertical surfaceSpeed periapsis apoapsis',
  tracking: 'groundRange groundRate x y z vx vy vz speed vertical periapsis apoapsis',
  inventory: 'spares supplies crew ore made mined grade remaining ignitions',
  plant: 'busAV busBV batteryV mainA loadW solarW capacityWh computerK radiatorK cabinK heatW rejectedW oxygenKg waterKg co2Kg co2Pa oxygenPa feedKgS settledS startsLeft chamberK restartLimitK momentumNms limitNms resetS serviceS memoryErrors linkDb radioBps computerOn crewAble feedOpen recycleOn radiatorOpen payloadOn wheelsOn radioOn coolantOn lifeOn backupOn primaryOn dishOn vibration jointDamage',
  environment: 'ionWatts ionThrust solarFlux radiationRate radiationDose dust season bearing traction j2Accel tideAccel photonAccel',
  berth: 'range rangeRate portX portY portZ gap lateral portVx portVy portVz closing pitchError yawError rollError alignment spin compatible corridor captured latched settle',
}
type Instrument = keyof typeof instruments
const hz: Record<Instrument, number> = {
  star:5, imu:50, radar:10, doppler:10, optical:2, fuel:5, thermal:1, panel:10,
  air:10, survey:1, nav:10, tracking:1, inventory:1, plant:5, environment:1, berth:10,
}
export const sensorGuide = {
  instruments, hz,
  data: 'T+ s, SI. measuredAt tags start of clock bin (hz); instantaneous signal, common bias and noise within bin. uncertainty is nominal absolute tolerance, not a fault guarantee. Null = unavailable. Calibrate by instrument to reset bias and recover electronics.',
  frames: 'BCI body-centred inertial +Z north. Axis = nose; quaternion xyzw craft to BCI. Body rates rad/s, other angles deg. Camera +Z forward, az right / el up. Port axes +Z out; relative vectors target minus own.',
  flight: 'radar AGL ≤20 km, vertical radial Doppler ≤50 km, point nose within 55° of up for both. Above Doppler range use navigation. contact=1 on ground. fuel active stage; thrust available, drive firing. temperature hottest part K. pressure static estimate; q dynamic.',
  science: 'Scientific vectors need a scheduled tracking pass and link; no conic solution. Request multiple coasting fixes. Lab radar maps subpoint ≤1000 km. Sunlit limb spectroscopy from 12–2000 km fits a mean exponential profile at 2/12 km. Enable payload and steady attitude.',
  inventory: 'Mass in kg. made = propellant produced, mined = ore extracted. grade fraction and remaining ore require a prospect record for this cell. ignitions cumulative across stages, startsLeft on active stage.',
}

type Fault = 'offline' | 'bias' | 'intermittent'
export interface Sensors {
  mode: Mode; key: number; trackingFrom: number; trackingUntil: number
  faults: Partial<Record<Instrument, Fault>>; calibrated: Partial<Record<Instrument, number>>
}

function hash(seed: number, name: string) {
  for (let i=0; i<name.length; i++) seed = Math.imul(seed ^ name.charCodeAt(i), 16777619)
  return seed
}

// Counter-based samples: independent of query count/order, subscriber and scheduler subdivision.
function noise(key: number, epoch: number) {
  let x = key ^ Math.imul(epoch, 0x7f4a7c15) ^ Math.floor(epoch / 2**32)
  x = Math.imul(x ^ x>>>16, 0x7feb352d)
  x = Math.imul(x ^ x>>>15, 0x846ca68b)
  return ((x ^ x>>>16)>>>0) / 2**31 - 1
}

export function makeSensors(seed: number, vessel: string, mode: Mode): Sensors {
  return { mode, key:hash(seed,vessel), trackingFrom:0, trackingUntil:0, faults:{}, calibrated:{} }
}

function check(name: string): asserts name is Instrument {
  if (!Object.hasOwn(instruments,name)) throw new Error(`Unknown instrument: ${name}`)
}

export function addFault(state: Sensors, instrument: string, fault: Fault = 'offline'): void {
  check(instrument)
  state.faults[instrument] = fault
}

export function calibrate(s: Stored, state: Sensors, instrument: string): void {
  check(instrument)
  if (!computerOnline(s)) throw new Error('Calibration requires a powered flight computer')
  if (instrument === 'survey' && (!count(s.flight,'lab') || s.flight.plant?.bus.payload === false))
    throw new Error('Survey calibration needs a powered lab')
  if (instrument === 'imu' && s.flight.rig && norm(s.flight.rig.omega) > .05)
    throw new Error('Stabilize to 0.05 rad/s before IMU calibration')
  state.calibrated[instrument] = s.flight.t
  delete state.faults[instrument]
}

// The scheduler admits the command on a live link. Reacquisition inside the pass is allowed.
export function requestTracking(s: Stored, state: Sensors, seconds: number): void {
  if (!computerOnline(s)) throw new Error('Tracking requires a powered receiver')
  if (!(seconds > 0 && Number.isFinite(seconds))) throw new Error('Tracking duration must be positive and finite')
  state.trackingFrom = s.flight.t
  state.trackingUntil = s.flight.t + seconds
}

// A calibration cancels the repeatable term, not ADC noise. Offset slowly returns over six
// hours; correlated thermal wander is interpolated between one-minute knots. Never encode
// unrounded truth in resolution, uncertainty, quality or any part of an unavailable reading.
function meter(frame: Frame, state: Sensors, t: number, instrument: Instrument, reference: string, unavailable = '') {
  const engineering = state.mode === 'engineering'
  const key = hash(state.key,instrument), fault = state.faults[instrument]
  const clock = hz[instrument], tick = Math.floor(t*clock + 1e-8)
  const measuredAt = engineering ? t : Math.min(t, tick/clock)
  const cal = state.calibrated[instrument]
  const drift = cal === undefined ? 1 : clamp((measuredAt-cal)/21600,0,1)
  const gain = state.mode === 'contingency' ? 1.8 : 1
  const minute = Math.floor(measuredAt/60), u = measuredAt/60 - minute
  const lost = fault === 'offline' || (fault === 'intermittent' && noise(key,Math.floor(t/2)) < 0)
  const problem = engineering ? '' : unavailable || (lost ? 'no signal' : '')
  return (name: string, signal: number | null, unit: string, absolute = 0, fractional = 0,
          min = -Infinity, max = Infinity, reason = 'unavailable') => {
    let value = signal, uncertainty = 0, quality = 'ok'
    if (problem || signal === null || !Number.isFinite(signal)) {
      value = null
      quality = problem || reason
    } else if (engineering) quality = 'exact'
    else if (absolute || fractional) {
      const k = hash(key,name), w = k ^ 0x390dcfc1
      const wander = noise(w,minute)*(1-u) + noise(w,minute+1)*u
      const error = .45*drift*noise(k,-1) + .2*wander + .25*noise(k,tick)
      const offset = fault === 'bias' ? (noise(k,-2) < 0 ? -6 : 6) : 0
      const scale = Math.max(1,Math.round(10/absolute))
      value = clamp(Math.round((signal + (gain*error+offset)*(absolute+fractional*Math.abs(signal)))*scale)/scale,min,max) || 0
      uncertainty = Math.ceil((absolute + fractional*Math.abs(value))*gain*(.55+.45*drift)*scale)/scale
    }
    frame[name] = { value, unit, uncertainty, measuredAt, instrument, frame:reference, quality }
    return value
  }
}

// Instrument extension bus. Exact discrete switches and counters; analogue transducers
// share their instrument's clock, outage and calibration. Bounds are physical display stops.
type Spec = [unit: string, absolute?: number, fractional?: number, min?: number, max?: number]
const bit: Spec = ['bit']
const plantUnits: Record<string,Spec> = {
  V:['V',.02,.002,0], A:['A',.02,.004], W:['W',.2,.005,0], Wh:['Wh',.1,.002,0],
  K:['K',.35,0,0], Kg:['kg',.001,.005,0], Pa:['Pa',1,.005,0], KgS:['kg/s',.00001,.01,0],
  S:['s',.01,0,0], Nms:['N·m·s',.01,.003], Db:['dB',.1], Bps:['bit/s',1,.005,0],
}
const external: Record<string,Spec> = {
  startsLeft:['count'], memoryErrors:['count'], vibration:['1',.002,.01,0], jointDamage:['1',.001,.01,0,1],
  ionWatts:['W',.2,.002,0], ionThrust:['N',.00001,.004,0], solarFlux:['W/m²',.1,.01,0],
  radiationRate:['µSv/h',.01,.025,0], radiationDose:['µSv',.01,.01,0], dust:['1',.005,.01,0],
  season:['deg',.2], bearing:['Pa',100,.02,0], traction:['1',.01,0,0,1],
  j2Accel:['m/s²'], tideAccel:['m/s²'], photonAccel:['m/s²'],
  range:['m',.005,.00005,0], rangeRate:['m/s',.001,.0001], gap:['m',.005], lateral:['m',.005,0,0],
  closing:['m/s',.001], spin:['deg/s',.01], settle:['s'], compatible:bit, corridor:bit, captured:bit, latched:bit,
  alignment:['deg',.05,0,0],
}
const displacement: Spec = ['m',.005], velocity: Spec = ['m/s',.001], angle: Spec = ['deg',.05]
function specification(key: string): Spec {
  if (Object.hasOwn(external,key)) return external[key]
  if (key.endsWith('On') || key === 'crewAble' || key.endsWith('Open')) return bit
  if (key.startsWith('port')) return key.startsWith('portV') ? velocity : displacement
  if (key.endsWith('Error')) return angle
  const suffix = key.match(/(KgS|Nms|Bps|Wh|Db|Pa|Kg|[VAWKS])$/)
  if (!suffix) throw new Error(`No sensor specification: ${key}`)
  return plantUnits[suffix[0]]
}

export function channels(frame: Frame, state: Sensors, t: number, group: string, measurements: Record<string,number>, unavailable = ''): void {
  check(group)
  const put = meter(frame,state,t,group,group === 'berth' ? 'own port' : 'local',unavailable)
  for (const key in measurements) {
    // These are force-model diagnostics, not independent onboard observations.
    if (state.mode !== 'engineering' && key.endsWith('Accel')) continue
    if (group === 'berth' && (key === 'portZ' || key === 'closing')) continue
    put(key,measurements[key],...specification(key))
  }
  if (group === 'berth' && frame.gap) {
    // The display and Cartesian forms use the same physical transducer.
    frame.portZ = { ...frame.gap }
    frame.closing = { ...frame.portVz, value:frame.portVz.value === null ? null : -frame.portVz.value || 0 }
  }
}

function inventory(s: Stored, state: Sensors, frame: Frame, power: string) {
  const { flight:f, ship } = s
  const put = meter(frame,state,f.t,'inventory','craft',power)
  put('crew',ship.crew.length,'count')
  put('spares',ship.spares,'kits')
  put('supplies',ship.supplies,'kg',.001,.001,0)
  put('ore',ship.ore,'kg',.01,.001,0)
  put('made',ship.made,'kg',.01,.001,0)
  put('mined',ship.mined,'kg',.01,.001,0)
  const site = ship.surveyed.length ? surveyedSite(f,ship) : undefined
  const assay = meter(frame,state,f.t,'inventory','surveyed cell',power)
  assay('grade',site?.grade ?? null,'1',.001,.005,0,1,'not surveyed')
  assay('remaining',site?.remaining ?? null,'kg',.1,.005,0,Infinity,'not surveyed')
  if (f.plant) {
    let ignitions = 0
    for (const [i,stage] of f.design.stages.entries()) ignitions += plantGuide.propulsion.starts[stage.engine]-f.plant.startsLeft[i]
    put('ignitions',ignitions,'count')
  }
}

function downlink(s: Stored, state: Sensors, frame: Frame, online: boolean, link?: boolean) {
  const f = s.flight, t = f.t, b = bodies[f.body], scientific = state.mode === 'scientific'
  const pass = state.mode === 'engineering' || (t >= state.trackingFrom && t < state.trackingUntil)
  const station = pass && online && link !== false ? home(f,t) : null
  const direct = station !== null && Number.isFinite(station.distance)
  const visible = link ?? (direct && (!f.plant || radioLink(s).downlink))
  const track = !online ? 'power' : !pass ? 'not scheduled' : !visible ? 'no link' : ''
  const ground = meter(frame,state,t,'tracking','ground station',track)
  let rate = null
  if (!track && direct && station.distance > 1) {
    // Symmetric differential of squared range cancels transverse motion at close pass.
    // A handover is not a Doppler jump: discard differences across station changes.
    const dt = .05, delta = scale(f.v,dt)
    const last = home({ body:f.body, r:sub(f.r,delta), precision:f.precision },t-dt)
    const next = home({ body:f.body, r:add(f.r,delta), precision:f.precision },t+dt)
    if (last.label === station.label && next.label === station.label)
      rate = (next.distance-last.distance)*(next.distance+last.distance)/(4*dt*station.distance)
  }
  ground('groundRange',direct ? station.distance : null,'m',2)
  ground('groundRate',rate,'m/s',.015)
  const source = scientific || !track ? 'tracking' : 'nav'
  const put = meter(frame,state,t,source,'BCI',source === 'tracking' ? track : !online ? 'power' : '')
  const age = Math.max(0,t-state.trackingUntil)
  const pos = source === 'tracking' ? 3 : 20+Math.min(180,age*.02)
  const vel = source === 'tracking' ? .02 : .12+Math.min(.8,age*.0001)
  const x = put('x',f.r[0],'m',pos), y = put('y',f.r[1],'m',pos), z = put('z',f.r[2],'m',pos)
  const vx = put('vx',f.v[0],'m/s',vel), vy = put('vy',f.v[1],'m/s',vel), vz = put('vz',f.v[2],'m/s',vel)
  const fix = x !== null && y !== null && z !== null && vx !== null && vy !== null && vz !== null
  const r: Vec = [x!,y!,z!], v: Vec = [vx!,vy!,vz!]
  const speed = fix ? norm(v) : null
  const orbit = fix && !scientific ? elements({r,v},b) : null
  const derive = (key: string, value: number | null, unit: string, spread: number, reason = 'no solution') => {
    const uncertainty = value === null || state.mode === 'engineering' ? 0 : spread
    frame[key] = { ...frame.x, value, unit, uncertainty, quality:value === null ? reason : frame.x.quality }
  }
  const dv = 2*frame.vx.uncertainty, dr = 2*frame.x.uncertainty
  derive('speed',speed,'m/s',dv)
  if (!frame.vertical) derive('vertical',fix ? dot(v,unit(r)) : null,'m/s',fix ? dv+dr*speed!/norm(r) : 0)
  // First-order element uncertainty grows steeply on approach to escape energy.
  const radius = fix ? norm(r) : 0
  const spread = orbit ? 4*(dr+dv*radius/Math.sqrt(b.mu/radius)) : 0
  const ratio = orbit?.apoapsis == null ? 1 : (orbit.apoapsis+b.radius)/radius
  const reason = scientific ? 'unknown gravity' : 'no solution'
  derive('periapsis',orbit?.periapsis ?? null,'m',spread,reason)
  derive('apoapsis',orbit?.apoapsis ?? null,'m',spread*ratio*ratio,reason)
}

// Direction toward the Sun in inertial axes. Account for the planet as well as the
// local horizon on a moon; never publish ephemeris or source body identifiers.
function sky(f: Flight) {
  let b = bodies[f.body], position = f.r, lit = true
  const local = b.parent ? add(position,ephemeris(b.id,f.t,f.precision).r) : position
  if (b.parent) {
    b = bodies[b.parent]
    position = b.parent ? add(local,ephemeris(b.id,f.t,f.precision).r) : local
  }
  const sun = scale(unit(position),-1)
  const clear = (r: Vec, radius: number) => dot(sun,r) >= -Math.sqrt(Math.max(0,dot(r,r)-radius**2))
  if (b.parent) lit = clear(local,b.radius)
  return { sun, lit:lit && clear(f.r,bodies[f.body].radius) }
}

function optical(f: Flight, target: Stored | undefined, state: Sensors, frame: Frame, power: string, rate: number, glare: boolean) {
  let az = null, el = null
  let loss = power || (glare ? 'glare' : rate > .1 ? 'motion blur' : '')
  const other = target?.flight
  if (other && other.body === f.body && f.rig && (!loss || state.mode === 'engineering')) {
    const ray = sub(other.r,f.r), d = norm(ray)
    const closest = add(f.r,scale(ray,d ? clamp(-dot(f.r,ray)/(d*d),0,1) : 0))
    const [x,y,z] = toBody(f.rig.q,ray)
    if (!d || d > 1e6) loss = 'out of range'
    else if (norm(closest) < bodies[f.body].radius-.01) loss = 'occulted'
    else if (z/d < Math.cos(25*DEG)) loss = 'outside field'
    else if (!sky(other).lit) loss = 'dark target'
    az = Math.atan2(x,z)/DEG
    el = Math.atan2(y,Math.hypot(x,z))/DEG
  }
  const camera = meter(frame,state,f.t,'optical','craft',loss)
  camera('targetAz',az,'deg',.015)
  camera('targetEl',el,'deg',.015)
}

function survey(f: Flight, state: Sensors, frame: Frame, disabled: string, lit: boolean, altitude: number, height: number, slope: number) {
  const power = disabled || (!count(f,'lab') ? 'no lab' : '')
  const map = meter(frame,state,f.t,'survey','subpoint',power || (altitude > 1e6 ? 'out of range' : ''))
  map('elevation',height,'m',2,.002,0)
  map('slope',slope,'deg',.25,0,0,90)
  const reason = power || (!lit ? 'dark limb' : altitude < 12000 || altitude > 2e6 ? 'out of range' : '')
  const spectrum = meter(frame,state,f.t,'survey','atmosphere',reason)
  const body = bodies[f.body]
  const low = spectrum('limbDensity2',density(body,2000),'kg/m³',.00001,.012,0)
  const high = spectrum('limbDensity12',density(body,12000),'kg/m³',.00001,.012,0)
  // Invert two measured limb bins, not the atmosphere constants. A non-detection is
  // an upper limit, never a zero scale height or a second exact observation.
  const h = low && high && low > high && high > .0001 ? 10000/Math.log(low/high) : null
  const rho = h === null ? null : low!*Math.exp(2000/h)
  const base = frame.limbDensity2, error = base.uncertainty/Math.max(.0001,low ?? 0) + frame.limbDensity12.uncertainty/Math.max(.0001,high ?? 0)
  const quality = h === null && low !== null ? 'unresolved' : base.quality
  frame.scaleHeight = { ...base, quality, unit:'m', value:h, uncertainty:h ? error*h*h/10000 : 0 }
  frame.surfaceDensity = { ...base, quality, value:rho, uncertainty:rho ? error*rho : 0 }
}

/** Pure onboard snapshot. Pass trackingLink for the live network including relays;
 * absent a network model, only direct station visibility enables a scheduled fix. */
export function sense(s: Stored, state: Sensors, target?: Stored, trackingLink?: boolean): Frame {
  const f = s.flight, t = f.t, frame: Frame = {}, rig = f.rig
  const engineering = state.mode === 'engineering', online = engineering || computerOnline(s)
  const power = online ? '' : 'power', payload = power || (f.plant?.bus.payload === false ? 'payload off' : '')
  const contact = f.status === 'landed' || f.status === 'pad'
  const panel = meter(frame,state,t,'panel','craft',f.status === 'destroyed' ? 'no signal' : '')
  panel('contact',+contact,'bit')
  panel('throttle',f.controls.throttle,'1')
  panel('charge',s.power.charge,'Wh',.15,.002,0,s.power.capacity)
  inventory(s,state,frame,power)
  if (f.plant) channels(frame,state,t,'plant',readings(s),f.status === 'destroyed' ? 'no signal' : '')
  const m = telemetry(f), w = weather(f), {sun,lit} = sky(f)
  const glare = lit && dot(f.axis,sun) > Math.cos(22*DEG)
  const rate = rig ? norm(rig.omega) : 0, radial = dot(f.axis,unit(f.r))
  const belowLimb = radial < -Math.sqrt(Math.max(0,1-(bodies[f.body].radius/norm(f.r))**2))
  const star = meter(frame,state,t,'star','BCI',power || (rate > .05 ? 'motion blur' : belowLimb ? 'occulted' : glare ? 'glare' : ''))
  const imu = meter(frame,state,t,'imu','craft',power)
  const q: Quaternion = [0,0,0,0]
  for (let i=0; i<4; i++) q[i] = star('quat'+'XYZW'[i],rig?.q[i] ?? null,'1',.00008,0,-1,1) ?? 0
  const length = Math.hypot(...q)
  if (length && !engineering) {
    for (let i=0; i<4; i++) frame['quat'+'XYZW'[i]].value = q[i] /= length
  }
  const axis = length && !engineering ? fromBody(q,[0,0,1]) : f.axis
  for (let i=0; i<3; i++) {
    const name = 'XYZ'[i], omega = rig?.omega[i] ?? null
    if (rig) frame['axis'+name] = { ...frame.quatW, value:length ? axis[i] : null, uncertainty:4*frame.quatW.uncertainty }
    else star('axis'+name,f.axis[i],'1',.00015,0,-1,1)
    imu('omega'+name,omega === null || engineering || Math.abs(omega) < 8 ? omega : null,'rad/s',.00005,.001,-8,8,rig ? 'saturated' : 'not fitted')
  }
  imu('acceleration',m.g < 16 || engineering ? m.g*G0 : null,'m/s²',.003,.001,0,16*G0,'saturated')
  optical(f,target,state,frame,payload,rate,glare)

  const pointing = radial < Math.cos(55*DEG) ? 'off nadir' : w.slope > 55 ? 'steep terrain' : ''
  const radar = meter(frame,state,t,'radar','terrain',power || (w.radar > 20000 ? 'out of range' : pointing))
  radar('radar',w.radar,'m',.02,.0004,0)
  const nav = meter(frame,state,t,'nav','body fixed',power)
  nav('altitude',m.altitude,'m',3,.00002,0)
  nav('lat',m.lat,'deg',.001,0,-90,90)
  nav('lon',m.lon,'deg',.001,0,-180,180)
  if (w.radar <= 50000 || engineering) {
    const doppler = meter(frame,state,t,'doppler','terrain',power || pointing)
    doppler('vertical',m.vertical,'m/s',.03)
    doppler('surfaceSpeed',m.surfaceSpeed,'m/s',.03,0,0)
  } else if (state.mode !== 'scientific') nav('surfaceSpeed',m.surfaceSpeed,'m/s',.2,0,0)
  downlink(s,state,frame,online,trackingLink)

  const tank = meter(frame,state,t,'fuel','active stage',power)
  const slosh = f.status === 'flying' && (m.g < .02 || rate > .2)
  tank('fuel',m.fuel,'kg',.02,slosh ? .015 : .004,0,f.stages[0]?.capacity ?? 0)
  tank('mass',m.mass,'kg',.1,slosh ? .008 : .003,0)
  tank('thrust',m.thrust,'N',1,.002,0)
  const electric = (f.precision?.ionWatts ?? 0)*ION_NEWTONS_PER_WATT
  tank('drive',(m.thrust-electric)*f.controls.throttle+electric,'N',.0001,.002,0)
  const thermal = meter(frame,state,t,'thermal','craft',power)
  // These probes read the thermally lagged hardware state, not incident flux.
  let hottest: number | null = null
  if (rig) for (const p of rig.parts) if (hottest === null || p.temperature > hottest) hottest = p.temperature
  thermal('temperature',hottest,'K',.5,.001,0)
  thermal('heat',f.heat,'1',.002,0,0)
  thermal('ablator',f.design.shield ? f.ablator : null,'1',.002,0,0,1)
  const air = meter(frame,state,t,'air','ambient',power)
  air('density',m.density,'kg/m³',.000001,.007,0)
  air('pressure',m.density*w.soundSpeed**2/1.4,'Pa',.1,.008,0)
  air('q',m.q,'Pa',.5,.005,0)
  air('airspeed',m.density ? w.airspeed : null,'m/s',.2,.005,0)
  survey(f,state,frame,payload || (rate > .1 ? 'motion blur' : ''),lit,m.altitude,w.elevation,w.slope)
  if (f.precision) {
    const env = environmentReadings(f)
    if (!engineering && w.radar > 100) { delete env.bearing; delete env.traction }
    channels(frame,state,t,'environment',env,power)
  }
  if (target && online) channels(frame,state,t,'berth',relativeReadings(s,target))
  return frame
}
