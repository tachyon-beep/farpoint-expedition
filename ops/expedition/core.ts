import { z } from 'zod'
import { DAY, LIMIT, fail, name, optionsSchema, type Access, type Asset, type Data, type Role, type Signal, type Tool, type World } from '../endurance/core.ts'
import type { System } from '../../sim/system.ts'

export const versions={world:'expedition/1',rules:1,physics:1,evidence:1,protocol:1,generator:1,economy:1,policy:1,score:1} as const
export type ExpeditionVersions=typeof versions
export const families=['sandbox','unknown-moon','empty-launchpad','hundredth-flight','broken-supply-chain','winter-colony','stranded-fleet','false-economy','automation-accident','successor','necessary-retreat','first-thousand-days'] as const
export type Family=typeof families[number]
export const optionsSchemaX=z.strictObject({family:z.enum(families),seed:z.int().min(0).max(0xffffffff),roles:optionsSchema.shape.roles,
  attempts:optionsSchema.shape.attempts,horizon:optionsSchema.shape.horizon,epoch:optionsSchema.shape.epoch,mode:optionsSchema.shape.mode,
  precision:optionsSchema.shape.precision,cadence:optionsSchema.shape.cadence,ships:optionsSchema.shape.ships,sites:optionsSchema.shape.sites,
  generator:z.strictObject({maxAttempts:z.int().min(1).max(64).optional(),asteroids:z.int().min(2).max(8).optional(),
    binarySeparation:z.number().positive().max(1e8).optional(),havenDistance:z.number().positive().max(3e10).optional()}).optional(),
  variant:z.enum(['standard','relief','high']).optional()})
export type Options=z.infer<typeof optionsSchemaX>
export interface Fact {id:number;time:number;tag:string;asset?:string;data:Data;parents:number[]}
export interface Expedition {
  family:Family;variant:NonNullable<Options['variant']>;system:System
  survey:ReturnType<typeof import('./survey.ts').init>
  workforce:ReturnType<typeof import('./workforce.ts').init>
  finance:ReturnType<typeof import('./finance.ts').init>
  market:ReturnType<typeof import('./market.ts').init>
  engineering:ReturnType<typeof import('./engineering.ts').init>
  yard:ReturnType<typeof import('./yard.ts').init>
  launch:ReturnType<typeof import('./launch.ts').init>
  flight:ReturnType<typeof import('./flight.ts').init>
  cadence:ReturnType<typeof import('./cadence.ts').init>
  automation:ReturnType<typeof import('./automation.ts').init>
  research:ReturnType<typeof import('./research.ts').init>
  network:ReturnType<typeof import('./network.ts').init>
  facts:Fact[];situation:Data;isolated:boolean;shifted:boolean;failed:Record<string,number>
}
export function x(w:World):Expedition {
  if(!w.x)fail('PROFILE','Require an Expedition assignment')
  return w.x
}
/** Physical causal record. Not visible to participants until explicitly reported. */
export function record(w:World,tag:string,data:Data,asset?:string,parents:number[]=[]){
  const facts=x(w).facts,id=facts.length+1
  if(parents.some(n=>!Number.isSafeInteger(n)||n<1||n>=id))fail('PROVENANCE','Expected an earlier incident')
  facts.push({id,time:w.now,tag,asset,data:structuredClone(data),parents:[...parents]})
  return id
}
export const pageFields={offset:z.int().nonnegative().optional(),limit:z.int().min(1).max(100).optional()}
export function page<T>(items:T[],p:{offset?:number;limit?:number}){
  const offset=p.offset??0,end=offset+(p.limit??20)
  return {items:items.slice(offset,end),more:end<items.length,nextOffset:end<items.length?end:undefined}
}
export interface Domain {
  tools?:Tool[];setup?:(w:World)=>void;limit?:(w:World)=>number;advance?:(w:World,dt:number)=>void;due?:(w:World)=>void
  receive?:(w:World,s:Signal,seq:number)=>void;sample?:(w:World,a:Asset)=>Data;summary?:(w:World,who:Access)=>Data
  cost?:(w:World,tool:string,p:Data)=>number;report?:(w:World)=>Data
}
export type RunKind='positive'|'adverse'|'alternative'
export interface Desk {
  query:(tool:string,args?:Data)=>Data; issue:(tool:string,args:Data)=>Data
  wait:(time:number)=>void;now:()=>number;switch:(role?:Role)=>void
}
export interface Challenge {
  title:string;brief:string;days:number;objectives:string[];rules?:Data;setup?:(w:World)=>void
  limit?:(w:World)=>number;monitor?:(w:World,dt:number)=>void;evaluate:(w:World)=>Record<string,boolean>
  plan:(desk:Desk,kind:RunKind)=>void
}
export function breach(w:World,condition:string){x(w).failed[condition]??=w.now}
export const day=DAY
export const calendar=z.number().nonnegative().max(LIMIT)
export const reason=z.string().trim().min(1).max(512)
export const address=z.strictObject({asset:name})
