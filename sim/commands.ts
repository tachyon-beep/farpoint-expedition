import { z } from 'zod'
import { receive, transmit } from './avionics.ts'
import { markSurvey } from './campaigns.ts'
import { surfaceAction } from './industry.ts'
import { equipment, type ModuleKind } from './program.ts'
import { mechanicalAction } from './rig.ts'
import { balance, dockShip, exchange, launch, maintenance, release, switchShip, trackShip } from './universe.ts'
import { Clock, FlightStop } from './clock.ts'
import { chute, event, stage, telemetry } from './flight.ts'
import { trim } from './environment.ts'
import { fleetAction } from './fleet.ts'
import { powerAction, powerView, sunlight } from './operations.ts'
import { siteFix } from './navigation.ts'
import { ascend, burn, circularize, land } from './guidance.ts'
import { assess, linkAvailable, station } from './missions.ts'
import type { Run } from './missions.ts'
import type { Action, Design } from './types.ts'

const part = z.string().min(1).max(40)
const crew = z.string().trim().min(1).max(32)
const signed = (v:number) => z.number().min(-v).max(v)
const vec = (v:number) => z.tuple([signed(v),signed(v),signed(v)])
const build = z.strictObject({
  modules:z.array(z.strictObject({ kind:z.enum(Object.keys(equipment) as ModuleKind[]), at:vec(50),
    coupler:z.enum(['universal','probe','drogue']).optional() }).refine(m=>!m.coupler || m.kind==='port','Only ports have couplers')).max(32).optional(),
  mounts:z.array(z.strictObject({ stage:z.int().min(0).max(7), kind:z.enum(['engine','tank']), index:z.int().min(0).max(11), at:vec(50) })).max(96).optional(),
  crew:z.array(crew).max(130).optional(), supplies:z.number().min(0).max(48500).optional(), spares:z.int().min(0).max(20).optional(),
})
export const designSchema = z.strictObject({
  build:build.optional(),
  name: part, payload: z.number().min(0).max(20_000), shield: z.boolean(), legs: z.boolean(),
  chutes: z.int().min(0).max(8), stages: z.array(z.strictObject({
    engine: part, engines: z.int().min(1).max(8), tank: part, tanks: z.int().min(1).max(12),
  })).min(1).max(8),
}) satisfies z.ZodType<Design>
const heading = z.number().min(0).max(360)
const payloads = z.array(designSchema).max(4).optional()
const component = z.number().min(-30_000).max(30_000)
export const action = z.discriminatedUnion('op', [
  z.strictObject({ op:z.literal('launch'), design:designSchema, payloads }),
  z.strictObject({ op:z.enum(['switch','release']), id:part }),
  z.strictObject({ op:z.literal('move'), id:part, resource:z.enum(['samples','crew','fuel','supplies','ore','spares','charge']),
    amount:z.number().positive().optional(), name:crew.optional(), take:z.boolean().optional() }),
  z.strictObject({ op:z.enum(['inspect','repair']) }),
  z.strictObject({ op:z.literal('attitude'), sas:z.boolean().optional(), torque:vec(1).optional(), gimbal:z.tuple([signed(6),signed(6)]).optional() }),
  z.strictObject({ op:z.literal('rcs'), x:signed(5), y:signed(5), z:signed(5) }),
  z.strictObject({ op:z.literal('feed'), from:z.int().min(0).max(7), to:z.int().min(0).max(7), kg:z.number().positive() }),
  z.strictObject({ op:z.literal('drive'), heading, meters:z.number().min(1).max(5000) }),
  z.strictObject({ op:z.literal('eva'), crew, heading, meters:z.number().min(1).max(2000) }),
  z.strictObject({ op:z.literal('prospect') }),
  z.strictObject({ op:z.enum(['mine','refine']), kg:z.number().min(.1).max(5000) }),
  z.strictObject({ op: z.literal('control'), throttle: z.number().min(0).max(1).optional(), pitch: z.number().min(-90).max(90).optional(),
    heading: heading.optional(), mode: z.enum(['pitch', 'prograde', 'retrograde', 'normal', 'antinormal', 'radial', 'inward', 'surfaceRetrograde', 'hold']).optional() }),
  z.strictObject({ op: z.literal('advance'), seconds: z.number().min(.001).max(5e7),
    until: z.enum(['apoapsis', 'periapsis', 'soi', 'empty', 'altitudeAbove', 'altitudeBelow', 'apoapsisAbove', 'touchdown',
      'eclipse', 'sunlight', 'link', 'relay', 'blackout', 'charged', 'lowPower', 'nearTarget', 'overSite', 'radarBelow', 'heatAbove', 'qAbove', 'qBelow']).optional(),
    value: z.number().min(0).max(1e14).optional(), stopOnTimeout: z.boolean().optional() }),
  z.strictObject({ op: z.literal('at'), time: z.number().nonnegative() }),
  z.strictObject({ op: z.literal('guard'), metric: z.enum(['fuel','deltaV','charge','heat','q','altitude','vertical','distance','time','periapsis','apoapsis','surfaceSpeed','link','sunlight']),
    min: z.number().optional(), max: z.number().optional() }),
  z.strictObject({ op: z.literal('trim'), brake: z.boolean().optional(), lift: z.number().min(0).max(1).optional(), bank: z.number().min(-180).max(180).optional(), gear: z.boolean().optional() }),
  z.strictObject({ op: z.literal('power'), arrays: z.enum(['tracking','stowed']).optional(), economy: z.boolean().optional() }),
  z.strictObject({ op: z.literal('scan'), probe: part.optional() }),
  z.strictObject({ op: z.enum(['downlink','recover']) }),
  z.strictObject({ op: z.literal('deploy'), kind: z.enum(['relay','surveyor','tanker']), separation: z.number().min(.1).max(10).optional() }),
  z.strictObject({ op: z.literal('target'), id: part.nullable() }),
  z.strictObject({ op: z.literal('refuel'), kg: z.number().positive().max(100000) }),
  z.strictObject({ op: z.literal('trimProbe'), id: part, prograde: component, radial: component.optional(), normal: component.optional() }),
  z.strictObject({ op: z.enum(['stage', 'chute', 'cut', 'dock', 'undock', 'sample', 'transmit']) }),
  z.strictObject({ op: z.literal('burn'), prograde: component, radial: component.optional(), normal: component.optional(),
    delay: z.number().min(0).max(5e7).optional(), throttle: z.number().gt(0).max(1).optional() }),
  z.strictObject({ op: z.literal('ascent'), altitude: z.number().min(10_000).max(400_000), heading: heading.optional() }),
  z.strictObject({ op: z.literal('circularize'), at: z.enum(['apoapsis', 'periapsis', 'now']) }),
  z.strictObject({ op: z.literal('land') }),
]) satisfies z.ZodType<Action>

export const idSchema = z.string().regex(/^[0-9a-f]{16}$/)
export const revisionSchema = z.int().min(0)
export const newSchema = z.strictObject({
  payloads,
  scenario: part, design: designSchema.optional(), assists: z.boolean().optional(), seed: z.int().min(0).max(0xffffffff).optional(), frontier: z.boolean().optional(),
})
export const forkSchema = z.strictObject({ id: idSchema, revision: revisionSchema })
export const flySchema = forkSchema.extend({ actions: z.array(action).min(1).max(32), preview: z.boolean().optional() })

function guard(run: Run, a: Extract<Action, {op: 'guard'}>) {
  if ((a.min === undefined && a.max === undefined) || (a.min ?? -Infinity) > (a.max ?? Infinity)) throw new Error('Specify a valid minimum or maximum')
  const f = run.flight, t = telemetry(f)
  let reading: number | null | undefined
  switch (a.metric) {
    case 'distance': reading = station(run)?.distance; break
    case 'time': reading = f.t; break
    case 'charge': reading = run.frontier?.power.charge; break
    case 'heat': reading = f.heat; break
    case 'link': reading = Number(run.frontier ? !!powerView(run).link : linkAvailable(f)); break
    case 'sunlight': reading = Number(sunlight(f.body, f.r, f.t, f.precision)); break
    case 'periapsis': case 'apoapsis': reading = t.orbit[a.metric]; break
    default: reading = t[a.metric]
  }
  if (reading == null || reading < (a.min ?? -Infinity) || reading > (a.max ?? Infinity)) {
    throw new FlightStop(`Guard ${a.metric} = ${reading == null ? 'unavailable' : reading.toFixed(3)}`)
  }
}

function perform(clock: Clock, a: Action) {
  const { f, run } = clock
  const x = run.frontier
  if (run.docked && !['advance','at','guard','undock','refuel','power','scan','downlink','transmit'].includes(a.op)) throw new Error('Undock before maneuvering')
  if (x?.power.outage && !['advance','at','guard','power','cut','switch','launch','move'].includes(a.op)) throw new Error('Avionics offline. Configure power or wait for sunlight.')
  const u = run.universe
  const wait = (seconds:number) => clock.advance({op:'advance',seconds})
  if (run.radio && !['advance','at','control','power','cut','burn','scan','downlink','rcs','stage','attitude'].includes(a.op)) throw new Error('Command unavailable on the remote science bus')
  if (!run.assists && ['ascent', 'land', 'circularize'].includes(a.op)) throw new Error('Guidance disabled for this mission')
  clock.guiding = ['ascent', 'land', 'circularize', 'burn'].includes(a.op)
  switch (a.op) {
    case 'launch': case 'switch': case 'release': case 'move':
    case 'inspect': case 'repair':
    case 'attitude': case 'feed': case 'rcs':
    case 'prospect': case 'mine': case 'refine': case 'drive': case 'eva': {
      if (!u) throw new Error('Select a Program campaign for engineering and fleet operations')
      switch (a.op) {
        case 'launch': launch(run,a.design,a.payloads); break
        case 'switch': switchShip(run,a.id); break
        case 'release': release(run,a.id); break
        case 'move': exchange(run,a); break
        case 'inspect': case 'repair': maintenance(run,a.op==='repair',wait); break
        case 'attitude': case 'feed': case 'rcs': mechanicalAction(f,a); break
        default: surfaceAction(run,a,wait)
      }
      clock.f = run.flight
      break
    }
    case 'control': {
      const { op, ...settings } = a
      if (!Object.keys(settings).length) throw new Error('Supply at least one control setting')
      Object.assign(f.controls, settings)
      if (!a.mode && (a.heading !== undefined || a.pitch !== undefined)) f.controls.mode = 'pitch'
      break
    }
    case 'advance': {
      const threshold = !!a.until && /Above$|Below$|^nearTarget$/.test(a.until)
      if (threshold !== (a.value !== undefined)) throw new Error('Provide value only for Above, Below or nearTarget thresholds')
      if (a.stopOnTimeout && !a.until) throw new Error('stopOnTimeout requires an event')
      if (!x && a.until && ['link','relay','blackout','lowPower','charged','radarBelow','overSite'].includes(a.until)) throw new Error('Sensor requires Frontier mode')
      if (a.until === 'overSite' && !x?.site) throw new Error('No surface site assigned')
      clock.advance(a)
      break
    }
    case 'guard': guard(run, a); break
    case 'at': {
      if (a.time < f.t - 1e-6) throw new FlightStop('Scheduled time already passed')
      if (a.time - f.t > 5e7) throw new Error('Schedule within 50 million seconds')
      clock.advance({ op: 'advance', seconds: a.time - f.t })
      if (f.t < a.time - 1e-6 && f.status !== 'destroyed') throw new FlightStop('Contact before scheduled time')
      break
    }
    case 'trim': case 'power': case 'scan': case 'downlink':
    case 'deploy': case 'target': case 'refuel': case 'recover': case 'trimProbe': {
      if (!x) throw new Error('Enable Frontier mode to use spacecraft systems')
      if (a.op === 'trim' || a.op === 'power') {
        if (Object.keys(a).length < 2) throw new Error('Choose at least one system setting')
        if (a.op === 'trim') trim(f, a)
        else powerAction(run, a)
      } else if (a.op === 'scan' || a.op === 'downlink') {
        powerAction(run, a)
        if (a.op === 'scan') {
          if (!a.probe) markSurvey(run)
          const observer = a.probe ? x.fleet.probes.find(p => p.id === a.probe)! : f
          const fix = siteFix(observer, x.site)
          if (fix && fix.distance <= fix.radius) x.imaged = true
        } else {
          x.sunlitDownlink ||= sunlight(f.body, f.r, f.t)
          if (u) for (const record of x.power.downlinked) if (!u.data.includes(record)) u.data.push(record)
          x.relayed ||= f.body === 'lune' && !linkAvailable(f)
        }
      } else if (u && a.op === 'target' && (a.id === null || a.id.startsWith('v'))) trackShip(run,a.id)
      else {
        if (u && a.op === 'target') u.target = null
        fleetAction(run, a)
      }
      break
    }
    case 'stage': stage(f); break
    case 'chute': chute(f); break
    case 'cut': f.controls.throttle = 0; break
    case 'burn': burn(clock, a); break
    case 'ascent': ascend(clock, a.altitude, a.heading); break
    case 'circularize': circularize(clock, a.at); break
    case 'land': land(clock); break
    case 'dock': {
      if (u) { dockShip(run); break }
      if (x?.fleet.target) throw new Error('Use recover or refuel for a probe. Select target null to dock with Waystation.')
      const target = station(run)
      if (!target || target.distance > 10 || target.relativeSpeed > 1) throw new Error('Dock within 10 m at relative velocity ≤1 m/s')
      run.docked = true
      f.controls.throttle = 0
      f.r = target.r
      f.v = target.v
      event(f, 'Waystation · hard capture')
      break
    }
    case 'undock': {
      if (u) {
        if (!u.target) throw new Error('Select a connected ship to release')
        release(run,u.target)
        break
      }
      if (!run.docked) throw new Error('Not docked')
      run.docked = false
      event(f, 'Waystation · released')
      break
    }
    case 'sample': {
      if (f.status !== 'landed') throw new Error('Land before collecting a sample')
      if (run.samples.includes(f.body)) throw new Error('Sample already collected')
      run.samples.push(f.body)
      event(f, `Surface sample sealed · ${f.body}`)
      break
    }
    case 'transmit': {
      if (run.sent.length === run.samples.length) throw new Error('No new samples to transmit')
      if (x ? !powerView(run).link : !linkAvailable(f)) throw new Error('Haven below the horizon. Move to radio line of sight.')
      run.sent = [...run.samples]
      event(f, 'Haven uplink · science data received')
      break
    }
  }
  if (u) balance(run)
  assess(run)
}

export function execute(run: Run, actions: Action[]) {
  if (run.flight.status === 'destroyed' && !(run.universe && ['switch','launch'].includes(actions[0].op))) {
    throw new Error(run.universe ? 'Vehicle lost. Switch ships or commission a new launch.' : 'Vehicle destroyed. Fork an earlier revision or start again.')
  }
  if (run.frontier?.failure) throw new Error('Mission failed. Fork an earlier revision or start again.')
  const clock = new Clock(run)
  const wait = (seconds:number) => {
    clock.guiding = false
    clock.advance({op:'advance',seconds})
  }
  let n = 0
  try {
    if (run.radio) transmit(run,wait,actions.every(a=>a.op==='advance' && (!a.until || a.until==='link')))
    for (const a of actions) {
      n++
      perform(clock,a)
      if (clock.f.status === 'destroyed' || run.frontier?.failure) break
    }
    if (run.radio) receive(run,wait)
  } catch (error) {
    if (!(error instanceof FlightStop)) {
      const prefix = n ? `Action ${n} (${actions[n-1].op}): ` : ''
      throw new Error(prefix+(error as Error).message, { cause:error })
    }
    clock.f.controls.throttle = 0
    event(clock.f, `Sequence stopped at ${n} · ${error.message}`)
    if (run.radio) run.radio.connected = false
    if (run.universe) balance(run)
  }
  run.calls++
  // If a deadline interrupts an uplink, replay must still attempt that uplink.
  return Math.max(1,n)
}
