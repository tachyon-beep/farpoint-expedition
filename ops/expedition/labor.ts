import { seats } from '../../sim/program.ts'
import { EPS, LIMIT, asset, fail, tick, type Asset, type World } from '../endurance/core.ts'
import { count, facilityExposure, operating } from '../endurance/grid.ts'
import { factor } from '../endurance/reliability.ts'
import { x } from './core.ts'

export const ratings=['engineer','scientist','pilot','medical','industrial'] as const
export type Rating=typeof ratings[number]
export type Skill=Rating|'resident'
export const hour=3600, tuition=8*hour, wage=10
export interface Person {
  id:string;skills:Rating[];joined:number;status:'employed'|'resigned'|'departed'|'dead'
  worked:number;fatigue:number;resting:boolean;overtime:boolean;extra:number
  injury:number;injuries:number;exposed:number;dose:number;morale:number;unpaid:number;billable:boolean
  registered:boolean;reportedAt:number
  credit:Partial<Record<Rating,number>>;job?:string
}
export interface Shift {
  id:string;asset:string;skill:Skill;until:number;since:number;seconds:number
  kind:'reservation'|'production'|'maintenance'|'robot'|'watch'|'shift'|'instruction'|'care'
  worker?:string;partner?:string;robot?:boolean;excluded?:string[]
}
export interface Interruption {asset:string;people:string[];reason:string;from:number;until:number;fact:number}
export interface Workforce {
  people:Record<string,Person>;jobs:Record<string,Shift>;interruptions:Interruption[]
  recent:Record<string,number>;meters:Record<string,number>;shortSeconds:number;personSeconds:number
}
export function init():Workforce {
  return {people:{},jobs:{},interruptions:[],recent:{},meters:{},shortSeconds:0,personSeconds:0}
}
export function enlist(w:World,id:string,skills:Rating[]){
  x(w).workforce.people[id]={id,skills,joined:w.now,status:'employed',worked:0,fatigue:0,resting:false,
    overtime:false,extra:0,injury:0,injuries:0,exposed:0,dose:0,morale:100,unpaid:0,billable:true,registered:true,reportedAt:w.now,credit:{}}
}
export function capacity(a:Asset){return a.kind==='ship'?seats(a.flight):4*count(a,'habitat')}
export function breathable(a:Asset,n:number){
  const p=a.flight.plant!,rt=8.314*p.cabinK/(3*n)
  return p.cabinK>=255&&p.cabinK<=322&&p.oxygen*rt/.032>=14000&&p.co2*rt/.044<2000
}
export function workingHatch(w:World,a:Asset){
  return operating(w,a,'port')&&factor(w,a,'seal')>0
}
export function habitable(w:World,a:Asset,n:number){
  const p=a.flight.plant!
  return a.status==='operational'&&!a.suspended&&!a.power.outage&&p.bus.life&&p.powered&&p.bus.coolant&&!p.faults.coolant&&
    factor(w,a,'filter')>0&&(a.kind==='ship'||operating(w,a,'habitat'))&&breathable(a,n)&&!p.incapacitated&&p.water>0&&a.ship.supplies>0
}
/** The physical manifest is the only population counter used by the plant. */
export function deficit(w:World,a:Asset){
  const p=a.flight.plant!,n=a.ship.crew.length
  if(a.status!=='operational'||n>capacity(a))return 'shelter'
  if(!n)return ''
  if(!p.bus.life||a.power.outage||!p.powered||!factor(w,a,'filter')||
    (a.kind!=='ship'&&!w.industry.sites[a.id].dispatch.services.includes('habitat')))return 'life power or heat'
  if(a.kind==='ship'?!breathable(a,n):facilityExposure(w,a))return 'exposure'
  if(p.water<=1e-12)return 'water'
  return a.ship.supplies<=1e-12?'food':''
}
export function supported(w:World,id:string){return !deficit(w,asset(w,id))}
export function employed(w:World,id:string){return x(w).workforce.people[id]?.status==='employed'}
export function ceiling(p:Person){
  return hour*Math.max(2,(p.overtime?12:8)-(p.morale<70?2:0)-(p.dose>=250000?2:0))
}
export function fit(p:Person,skill:Skill){
  return p.status==='employed'&&!p.resting&&p.injury<=EPS&&p.morale>=25&&p.fatigue<ceiling(p)-EPS&&
    (skill==='resident'||p.skills.includes(skill))
}
export function qualified(w:World,id:string,skill:Skill,excluded?:string[]){
  const a=asset(w,id),people=x(w).workforce.people
  if(a.suspended||deficit(w,a))return 0
  let n=0
  for(const id of a.ship.crew){const p=people[id];if(p&&!p.job&&!excluded?.includes(id)&&fit(p,skill))n++}
  return n
}
function robotCapacity(w:World,a:Asset){
  if(a.suspended||a.power.outage||!operating(w,a,'robot')||
    (a.kind==='ship'?a.power.charge<=0:!w.industry.sites[a.id].dispatch.services.includes('robot')))return 0
  return count(a,'robot')
}
export function freeRobots(w:World,id:string){
  let n=robotCapacity(w,asset(w,id))
  const jobs=x(w).workforce.jobs
  for(const key in jobs)if(jobs[key].asset===id&&jobs[key].robot)n--
  return Math.max(0,n)
}
export function staffed(w:World,jobId:string){
  const j=x(w).workforce.jobs[jobId]
  // Stable for the elapsed interval, including a fatigue or expiry endpoint.
  return Boolean(j&&(j.worker||j.robot))
}
function unbind(s:Workforce,j:Shift){
  if(j.worker)delete s.people[j.worker].job
  if(j.partner)delete s.people[j.partner].job
  delete j.worker;delete j.partner;delete j.robot
}
export function release(w:World,id:string){
  const s=x(w).workforce,j=s.jobs[id]
  if(j){unbind(s,j);delete s.jobs[id]}
}
function fill(w:World,j:Shift){
  const s=x(w).workforce,a=asset(w,j.asset)
  if(j.kind==='robot'||j.kind==='production'||j.kind==='maintenance'){
    if(freeRobots(w,j.asset)>0){j.robot=true;return true}
    if(j.kind==='robot')return false
  }
  if(a.suspended||deficit(w,a))return false
  let best:Person|undefined
  for(const id of a.ship.crew){
    const p=s.people[id]
    if(p&&!p.job&&!j.excluded?.includes(id)&&fit(p,j.skill)&&(!best||p.fatigue<best.fatigue))best=p
  }
  if(!best)return false
  best.job=j.id;j.worker=best.id
  return true
}
export function shift(w:World,id:string,site:string,skill:Skill,kind:Shift['kind'],until=LIMIT):Shift {
  if(x(w).workforce.jobs[id]||until<=w.now+EPS)fail('DUTY','Need a fresh assignment with positive duration')
  return {id,asset:site,skill,kind,since:w.now,until:tick(until),seconds:0}
}
function assign(w:World,id:string,site:string,skill:Skill,kind:Shift['kind'],until?:number,excluded?:string[]){
  const j=shift(w,id,site,skill,kind,until)
  if(excluded?.length)j.excluded=[...excluded]
  if(!fill(w,j))return false
  x(w).workforce.jobs[id]=j
  return true
}
export function reserve(w:World,site:string,skill:Skill,until:number,id:string,excluded?:string[]){
  if(!assign(w,id,site,skill,'reservation',until,excluded))fail('DUTY','No free qualified worker here')
  return x(w).workforce.jobs[id]
}
export function reserveRobot(w:World,site:string,until:number,id:string){
  if(!assign(w,id,site,'industrial','robot',until))fail('DUTY','No free powered industrial robot here')
}
export function reserveWorkshop(w:World,site:string,id:string,skill:'engineer'|'industrial',maintenance=false){
  const j=x(w).workforce.jobs[id]
  if(j){
    const a=asset(w,site)
    if(j.robot?robotCapacity(w,a)>0:j.worker&&fit(x(w).workforce.people[j.worker],skill)&&!deficit(w,a))return true
    release(w,id)
  }
  return assign(w,id,site,skill,maintenance?'maintenance':'production')
}
export function onWatch(w:World,site:string,skill:Skill='engineer'){
  if(staffed(w,`watch:${site}:${skill}`))return true
  const jobs=x(w).workforce.jobs
  for(const id in jobs){
    const j=jobs[id]
    if(j.kind==='shift'&&j.asset===site&&j.skill===skill&&j.worker)return true
  }
  return false
}
/** Reallocate only on an actual vacancy. Extra radio boundaries cannot rotate a
 * watch to a fresher worker, nor move a trainee's credit to a relief worker. */
export function rotate(w:World){
  const s=x(w).workforce,used:Record<string,number>={}
  for(const id in s.jobs){
    const j=s.jobs[id],a=asset(w,j.asset)
    if(j.until<=w.now+EPS||a.status!=='operational'){release(w,id);continue}
    if(j.robot){
      const n=used[a.id]??0
      if(n<robotCapacity(w,a)){used[a.id]=n+1;continue}
      delete j.robot
    }
    if(!j.worker)continue
    if(!a.suspended&&!deficit(w,a)&&w.roster[j.worker]===j.asset&&fit(s.people[j.worker],j.skill)&&
       (!j.partner||w.roster[j.partner]===j.asset&&(j.kind==='care'||fit(s.people[j.partner],'resident'))))continue
    if(j.kind==='instruction'||j.kind==='care'||j.kind==='shift')release(w,id)
    else unbind(s,j)
  }
  for(const id in s.jobs){
    const j=s.jobs[id]
    if(j.worker||j.robot)continue
    if(j.kind==='production')release(w,id)
    else fill(w,j)
  }
}
