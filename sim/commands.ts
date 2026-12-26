import { z } from 'zod'
import { Clock } from './clock.ts'
import { chute, event, stage } from './flight.ts'
import { ascend, burn, circularize, land } from './guidance.ts'
import { assess, linkAvailable, station } from './missions.ts'
import type { Run } from './missions.ts'
import type { Action, Design } from './types.ts'

const part = z.string().min(1).max(40)
export const designSchema = z.strictObject({
  name: part, payload: z.number().min(0).max(20_000), shield: z.boolean(), legs: z.boolean(),
  chutes: z.int().min(0).max(8), stages: z.array(z.strictObject({
    engine: part, engines: z.int().min(1).max(8), tank: part, tanks: z.int().min(1).max(12),
  })).min(1).max(8),
}) satisfies z.ZodType<Design>
const heading = z.number().min(0).max(360)
const component = z.number().min(-30_000).max(30_000)
const action = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('control'), throttle: z.number().min(0).max(1).optional(), pitch: z.number().min(-90).max(90).optional(),
    heading: heading.optional(), mode: z.enum(['pitch', 'prograde', 'retrograde', 'normal', 'antinormal', 'radial', 'inward', 'surfaceRetrograde', 'hold']).optional() }),
  z.strictObject({ op: z.literal('advance'), seconds: z.number().min(.001).max(5e7),
    until: z.enum(['apoapsis', 'periapsis', 'soi', 'empty', 'altitudeAbove', 'altitudeBelow', 'apoapsisAbove', 'touchdown']).optional(),
    value: z.number().min(0).max(1e14).optional() }),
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
  scenario: part, design: designSchema.optional(), assists: z.boolean().optional(), seed: z.int().min(0).max(0xffffffff).optional(),
})
export const forkSchema = z.strictObject({ id: idSchema, revision: revisionSchema })
export const flySchema = forkSchema.extend({ actions: z.array(action).min(1).max(32), preview: z.boolean().optional() })

function perform(clock: Clock, a: Action) {
  const { f, run } = clock
  if (run.docked && a.op !== 'advance' && a.op !== 'undock') throw new Error('Undock before maneuvering')
  if (!run.assists && ['ascent', 'land', 'circularize'].includes(a.op)) throw new Error('Guidance disabled for this mission')
  switch (a.op) {
    case 'control': {
      const { op, ...settings } = a
      if (!Object.keys(settings).length) throw new Error('Supply at least one control setting')
      Object.assign(f.controls, settings)
      if (!a.mode && (a.heading !== undefined || a.pitch !== undefined)) f.controls.mode = 'pitch'
      break
    }
    case 'advance': {
      const threshold = a.until === 'altitudeBelow' || a.until === 'altitudeAbove' || a.until === 'apoapsisAbove'
      if (threshold !== (a.value !== undefined)) throw new Error('Supply value in metres only for altitude or apoapsis thresholds')
      clock.advance(a)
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
      if (!linkAvailable(f)) throw new Error('Haven below the horizon. Move to radio line of sight.')
      run.sent = [...run.samples]
      event(f, 'Haven uplink · science data received')
      break
    }
  }
  assess(run)
}

export function execute(run: Run, actions: Action[]) {
  if (run.flight.status === 'destroyed') throw new Error('Vehicle destroyed. Fork an earlier revision or start again.')
  const clock = new Clock(run)
  for (const [i, a] of actions.entries()) {
    try {
      perform(clock, a)
    } catch (error) {
      throw new Error(`Action ${i + 1} (${a.op}): ${(error as Error).message}`, { cause: error })
    }
    if (clock.f.status === 'destroyed') break
  }
  run.calls++
}
