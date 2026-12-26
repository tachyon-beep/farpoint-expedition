import { z } from 'zod'
import type { Stored } from '../../sim/program.ts'
import type { Design } from '../../sim/types.ts'
import { Rejection } from '../model.ts'
import type { Custody, Stock } from './custody.ts'
import type { Industry } from './industry.ts'
import type { Reliability } from './reliability.ts'
import type { Transport } from './transport.ts'
import type { Strategy } from './strategy.ts'
import type { Agency } from './agency.ts'
import type { Physics } from './physics.ts'
import type { Computer } from './flight.ts'
import type { Expedition, ExpeditionVersions } from '../expedition/core.ts'

export const DAY=86400, YEAR=365*DAY, LIMIT=10*YEAR, EPS=.0000005
export const originalVersions={world:'endurance/1',rules:1,physics:1,evidence:1,protocol:1} as const
export const versions={...originalVersions,protocol:2} as const
export const families=['sandbox','night-shift','last-tanker','closed-loop','long-repair','silent-running','new-director','winter-reserve','second-window','beyond-haven'] as const
export const roles=['solo','director','planner','dynamics','fleet','logistics','infrastructure','engineering','science','safety'] as const
export type Role=typeof roles[number]
export type Family=typeof families[number]
export const name=z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_-]{0,47}$/).refine(s=>!Object.hasOwn(Object.prototype,s),'Reserved name')
export const optionsSchema=z.strictObject({family:z.enum(families),seed:z.int().min(0).max(0xffffffff),
  horizon:z.number().min(1).max(LIMIT).optional(),epoch:z.number().nonnegative().max(LIMIT).optional(),
  ships:z.int().min(0).max(256).optional(),sites:z.int().min(0).max(128).optional(),precision:z.boolean().optional(),
  mode:z.enum(['operational','engineering']).optional(),roles:z.array(z.enum(roles)).min(1).max(9).optional(),
  workload:z.enum(['stable','mixed','decade','telemetry']).optional(),
  attempts:z.int().min(1).max(100000).optional(),variant:z.enum(['standard','contraction','relief']).optional(),
  cadence:z.number().min(1).max(7*DAY).optional(),retention:z.number().min(60).max(LIMIT).optional()})
export type Options=z.infer<typeof optionsSchema>
export interface Access {actor:string;role:Role;grant:string}
export interface Request { revision:number;key:string;tool:string;args:Record<string,unknown> }
export interface Grant extends Access { from:number; until:number; assets?:string[]; spend?:number }
export type Data=Record<string,unknown>
export type Amounts=Record<string,number>
export interface Event { seq:number; time:number; tag:string; data:Data; asset?:string; measuredAt?:number; role?:Role; actor?:string; private?:boolean }
export interface Snapshot {
  id:string;name:string;kind:Asset['kind'];body:string;status:string;measuredAt:number;receivedAt:number;seq:number
  r:number[];v:number[];charge:number;capacity:number;outage:boolean;crew:string[];lost:string[];links:string[]
  inventory:Amounts; reserved:Amounts; free:Amounts; floors:Amounts; modules:string[]; condition:Amounts; rates:Amounts
  fuel:number;mass:number;mode:string; altitude:number; speed:number; [key:string]:unknown
}
export interface Setup {
  id?:string;name?:string;kind?:Asset['kind'];body?:string;altitude?:number;phase?:number;lon?:number;lat?:number
  design?:Design;crew?:string[];inventory?:Amounts;modules?:string[];capacity?:number;ground?:boolean;precision?:boolean;cadence?:number
}
export interface Asset extends Stored {
  id:string;name:string;kind:'ship'|'site'|'station';status:'operational'|'lost'|'retired';ground:boolean
  links:string[]; modules:string[];stock:Stock;computer:Computer;reportAt:number;cadence:number;commissioned:number
  lat:number;lon:number; wear:number; efficiency:number; suspended:boolean; offlineUntil:number
}
export interface Signal {asset:string;tag:string;data:Data;measuredAt:number;arrives?:number;role?:Role;actor?:string;bytes?:number}
export interface Order {
  id:string;asset:string;auth:Grant;tool:string;args:Data;created:number;arrival?:number;expires:number;at?:number
  priority:number;state:string;result?:Data;phase:'queue'|'air'|'onboard'|'done'
}
export interface Mission {title:string;brief:string;rules:Data;cutoff?:number;windows?:[number,number][];objectives:string[]}
export interface World {
  x?:Expedition
  id:string;versions:typeof originalVersions|typeof versions|ExpeditionVersions;options:Options;revision:number;now:number;epoch:number;horizon:number;serial:number;nextId:number
  mission:Mission;outcome:'active'|'success'|'failed';reason?:string;metrics:Amounts;assets:Record<string,Asset>
  custody:Custody;industry:Industry;reliability:Reliability;transport:Transport;strategy:Strategy;agency:Agency;physics:Physics
  grants:Record<string,Grant>;seen:Record<string,Snapshot>;orders:Order[];signals:Signal[];seq:number;privateSeq:number;events:Event[]
  pinned:number[]; budget:number;spent:number;sealed:boolean;idle:boolean;autonomous:boolean;checks:Record<string,number>
  pending?:{token:string;end:number;actor:string;revision:number;grant:string;until?:string}; blackout:[number,number][]
  roster:Record<string,string>; unmet:string[]; tail?:Data
}
export const tick=(t:number)=>Math.round(t*1e6)/1e6
export function fail(code:string,reason:string):never {throw new Rejection(code,reason)}
export function asset(w:World,id:string):Asset {
  if(!Object.hasOwn(w.assets,id)) fail('ASSET','Unknown asset')
  return w.assets[id]
}
export function uid(w:World,prefix:string) {return prefix+(++w.nextId)}
export function log(w:World,tag:string,data:Data,scope:Partial<Pick<Event,'asset'|'measuredAt'|'role'|'actor'|'private'>>={}) {
  const seq=scope.private?++w.privateSeq:++w.seq
  w.events.push({seq,time:w.now,tag,data,...scope});return seq
}
/** Physical evidence is buffered locally until the downlink delivers it. */
export function emit(w:World,id:string,tag:string,data:Data) {
  if(asset(w,id).ground) return log(w,tag,data,{asset:id,measuredAt:w.now})
  log(w,tag,data,{asset:id,private:true});w.signals.push({asset:id,tag,data,measuredAt:w.now});return 0
}
export function stat(w:World,key:string,n=1){w.metrics[key]=(w.metrics[key]??0)+n}
export function random(seed:number,...keys:(string|number)[]) {
  let s=seed^0x811c9dc5
  for(const key of keys){const k=':'+key;for(let i=0;i<k.length;i++)s=Math.imul(s^k.charCodeAt(i),16777619)}
  s=Math.imul(s^(s>>>16),0x7feb352d);s=Math.imul(s^(s>>>15),0x846ca68b)
  return ((s^(s>>>16))>>>0)/4294967296
}
export interface Tool {
  name:string; description:string; schema:z.ZodObject; roles:Role[];read?:boolean;remote?:string;review?:boolean
  run:(w:World,who:Access,args:never)=>object
}
export function tool<S extends z.ZodObject>(label:string,description:string,schema:S,roles:Role[],run:(w:World,who:Access,args:z.output<S>)=>object,flags:Pick<Tool,'read'|'remote'|'review'>={}):Tool {
  return {name:label,description,schema,roles,run,...flags}
}
export function executeTool(t:Tool,w:World,who:Access,p:Data):Data {return t.run(w,who,p as never) as Data}
