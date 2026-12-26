import { z } from 'zod'
import { designSchema } from '../sim/commands.ts'
import type { Run } from '../sim/missions.ts'
import type { Fault } from '../sim/plant.ts'
import type { SurfaceAction } from '../sim/program.ts'
import type { Frame, Sensors, Mode } from './sensors.ts'
import type { Machine, Procedure } from './procedure.ts'
import type { Instruction } from './instruction.ts'

export const version = 'ops/1'
export const families = ['silent','unknown','stranded','settlement','landing','impossible','insertion','sandbox'] as const
export const roles = ['solo','director','dynamics','guidance','systems','propulsion','science','comms'] as const
export const modes = ['operational','scientific','contingency','engineering'] as const
export type Family = typeof families[number]
export type Role = typeof roles[number]
export const optionsSchema = z.strictObject({ family:z.enum(families), seed:z.int().min(0).max(0xffffffff),
  attempts:z.int().min(1).max(5000).optional(), roles:z.array(z.enum(roles)).min(1).max(7).optional(),
  horizon:z.number().min(10).max(20*86400).optional(), precision:z.boolean().optional(), mode:z.enum(modes).optional(),
  design:designSchema.optional(), payloads:z.array(designSchema).max(4).optional(),
})
export type Options = z.infer<typeof optionsSchema>
export type BodyEstimate = 'mu' | 'surfaceDensity' | 'scaleHeight' | 'radius'
export interface Estimate { parameter:BodyEstimate; value:number; uncertainty:number; evidence:number[] }
export interface Contingency { kind:Fault|'infeasible'|'repair'|'rescue'|'resupply'|'sensor'; reason:string; evidence:number[]; upperBound?:number; alternative?:number }
export type WorkAction = SurfaceAction | {op:'repair'|'inspect'}
export type ReceiptState = 'proposed'|'queued'|'sent'|'received'|'executing'|'succeeded'|'rejected'|'cancelled'|'expired'
export interface Order {
  id:string; actor:string; role:Role; ship:string; created:number; at?:number; expires:number; priority:number
  action?:Instruction; program?:Procedure; cancel?:string
  // Only the desk's state and received timestamps are visible to a pilot.
  state:ReceiptState; detail?:string; transmitted?:number; confirmed?:number; executed?:number; approvedBy?:string
  reportedAt?:number; reportedReceipt?:number
  phase:ReceiptState; due?:number; arrival?:number; transferEnd?:number; onboard?:number; finished?:number
}
export interface Packet { ship:string; frame:Frame; measuredAt:number; link:string; delay:number; bps:number; missed:number }
export interface Delivered extends Packet { seq:number; receivedAt:number }
export interface Log { seq:number; time:number; tag:string; message:string; ship?:string; command?:string; actor?:string; role?:Role; directed?:Role }
export interface Receipt { cmd:string; state:ReceiptState; detail:string; executed?:number; epoch:number; received?:number }
export type Payload = {type:'frame'; packet:Packet} | {type:'ack'; ack:Receipt} | {type:'survey'; record:string}
export interface Wire { arrival:number; ship:string; data:Payload }
export interface Computer {
  sensors:Sensors; target?:string; nextSample:number; period:number; dropped:number; memory:Payload[]
  tx?:{end:number; arrival:number; data:Payload}; rx?:string; servicing?:string
  program?:{order:string; machine:Machine; resets:number}
  work?:{order:string; item:WorkAction; remaining:number; end:number; trips:number; resets:number}
}
export interface Case {
  brief:string; horizon:number; mode:Mode; interval:number; precision:boolean; backhaul:number
  condition?:Fault; bound?:number; required?:number; target?:number; world:string; blackout?:number; objective:string
}
export interface Agency {
  id:string; options:Options; case:Case; revision:number; run:Run; now:number; outcome:'active'|'success'|'failed'; failure?:string
  computers:Record<string,Computer>; orders:Order[]; archive:Delivered[]; events:Log[]; wire:Wire[]; surveys:string[]
  estimates:Estimate[]; contingencies:Contingency[]; sampleSeq:number; logSeq:number; metrics:Record<string,number>
  safeSince?:number; undelivered?:number; cleared?:number; injected?:number; delivery:number; launchFuel:number
}
export interface Report {
  version:typeof version
  id:string; revision:number; outcome:Agency['outcome']; time:number; family:Family; seed:number; failure?:string
  metrics:Record<string,number>; attempts:number; remaining:number; sealed:boolean; mode:Mode
  tools:{actor:string;tool:string;requests:number;errors:number;elapsedMs:number;responseBytes:number}[]
  participants:{actor:string;role:Role;writes:number}[]
  estimates:Estimate[]; contingencies:Contingency[]; case:Case; status:string; vehicles:object[]
}
export type Condition = { event:'telemetry'|'science'|'log' } | {event:'receipt';command:string} |
  {event:'reading';channel:string; min?:number; max?:number}
export type Change = {op:'send';ship:string;at?:number;expires?:number;priority?:number;action?:Instruction;program?:Procedure} |
  {op:'authorize'|'cancel';command:string} | {op:'wait';seconds:number;until?:Condition;ship?:string} |
  {op:'note';message:string;directed?:Role} | ({op:'estimate'} & Estimate) | ({op:'contingency';response?:{ship:string;program:Procedure}} & Contingency) |
  {op:'launch';design:NonNullable<Options['design']>;payloads?:Options['payloads']}
export type Submission = Change & { revision:number; key:string }
export type Result = {id:string;revision:number;time:number;command?:string;state?:ReceiptState;partial?:boolean;stopped?:string;event?:number;ship?:string;outcome:Agency['outcome']}
export class Rejection extends Error {
  code:string
  constructor(code:string,message:string) { super(message); this.code=code }
}
export function log(a:Agency, tag:string, message:string, extra:Partial<Log>={}) {
  a.events.push({seq:++a.logSeq,time:a.now,tag,message,...extra})
  if (a.events.length>512) a.events.shift()
}
