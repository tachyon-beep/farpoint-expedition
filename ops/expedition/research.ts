import { z } from 'zod'
import { DAY, EPS, asset, emit, fail, log, name, tick, tool, type Access, type Amounts, type Asset, type Data, type Signal, type Tool, type World } from '../endurance/core.ts'
import { refresh as refreshHardware } from '../../sim/hardware.ts'
import { free, hold, peek, put, take } from '../endurance/custody.ts'
import { request, type Grid } from '../endurance/grid.ts'
import { maintain, service, staff } from '../endurance/industry.ts'
import { massOf } from '../endurance/recipes.ts'
import { duty, factor } from '../endurance/reliability.ts'
import { page, pageFields, reason, record, x, type Desk } from './core.ts'
import { available, charge } from './finance.ts'
import { delivered, dispatchFact, labInUse as surveying } from './survey.ts'
import { separation } from './survey-sensor.ts'
import { builds, catalogue, measure, paths, services, verdict, type Conditions, type Construction, type Path, type Reading, type Verdict } from './technology.ts'
import { qualified, release, reserve, staffed, supported } from './labor.ts'
import { checkAccess, connected, invalidate } from './yard.ts'

const claimSchema=z.strictObject({claim:name,revises:name.optional(),path:z.enum(paths),construction:z.enum(['reinforced','light']),
  body:name.optional(),engine:z.enum(['torrent','forge','spire','wisp','needle']).optional(),
  predictionPct:z.number().positive().max(100),minimumPct:z.number().positive().max(100)})
const observation=z.string().regex(/^m_[A-Za-z][A-Za-z0-9_-]{0,47}_\d+$/)
const trialSchema=z.strictObject({asset:name,claim:name,observations:z.array(observation).max(2).optional(),flight:z.string().min(1).max(80).optional()})
const buildSchema=z.strictObject({asset:name,path:z.enum(paths),process:name.optional()})
const unitSchema=z.strictObject({asset:name,target:name.optional(),serial:z.string().regex(/^unit:[A-Za-z][A-Za-z0-9_-]{0,47}:\d+$/),operation:z.enum(['commission','inspect','service','refine'])})
type Claim=z.infer<typeof claimSchema>&{version:number;at:number;author:string;fact:number}
interface Process {id:string;at:number;basis:string[];state:'released'|'suspended';reason?:string;fact:number;source?:string}
type Operation='trial'|'build'|keyof typeof services
interface Work {
  id:string;asset:string;target:string;op:Operation;path:Path;construction:Construction;claim?:string;serial?:string
  start:number;end:number;shiftEnd:number;watts:number;Wh:number;fee:number;input:Amounts;specimen?:string;instrument?:string
  staff:boolean;problem?:string;fact:number;observations:string[];flight?:string;conditions:Conditions;waterMeter:number
  source?:string;occupied:number;personSeconds:number;mount?:string;keys:string[];technician:string;staffSeconds:Amounts
}
interface Unit {
  serial:string;path:Path;construction:Construction;owner:string;process?:string;state:'ready'|'installed'|'failed'|'removed'|'lost'
  fact:number;installed?:number;expires?:number;failures:number;effect:number;firstEffect?:number;meter?:number
}
interface Finding {
  id:string;asset:string;op:Operation|'failure'|'effect'|'transfer';path:Path;end:number;claim?:string;outcome:Verdict|'accepted'|'failed'|'measured'|'moved'
  serial?:string;source?:string;start?:number;reading?:Reading;[key:string]:unknown
}
export interface Receipt extends Finding {seq:number;receivedAt:number;independent:boolean}
interface State {
  claims:Record<string,Claim>;processes:Record<string,Process>;work:Record<string,Work>;counter:Amounts
  units:Record<string,Unit>;installed:Record<string,Partial<Record<Path,string>>>;used:Record<string,string>
  results:Record<string,{fact:number;received:boolean;keys:string[]}>;receipts:Receipt[];reviews:Record<string,string>
}
export function init():State {
  return {claims:{},processes:{},work:{},counter:{},units:{},installed:{},used:{},results:{},receipts:[],reviews:{}}
}
export function labInUse(w:World,id:string){return x(w).research.work[id]?.op==='trial'}
export function refineryInUse(w:World,id:string){
  const j=x(w).research.work[id]
  return j?.op==='refine'||j?.op==='trial'&&j.path==='propellant'
}

function register(w:World,author:string,p:z.infer<typeof claimSchema>){
  const r=x(w).research,prior=p.revises?r.claims[p.revises]:undefined
  if(r.claims[p.claim]||p.revises&&(!prior||prior.path!==p.path))fail('CLAIM','Use a new claim id and a predecessor on the same line')
  if(!!p.engine!==(p.path==='propulsion')||!!p.body!==['entry','propellant','landing'].includes(p.path))
    fail('CLAIM','Specify engine for propulsion; body for entry, propellant or landing only')
  if(p.minimumPct>p.predictionPct)fail('CLAIM','Prediction must reach the acceptance threshold')
  const row={...p,version:(prior?.version??0)+1,at:w.now,author},protocol=catalogue[p.path]
  const fact=record(w,'technology_claim',{...row,protocol},undefined,prior?[prior.fact]:[])
  r.claims[p.claim]={...row,fact}
  log(w,'technology_claim',row)
  return {...row,protocol}
}
function accept(w:World,id:string){
  const r=x(w).research,c=r.claims[id]
  if(!c||r.processes[id]||r.reviews[id])fail('CLAIM','Need an unchallenged, unreleased claim')
  const good=r.receipts.filter(t=>t.op==='trial'&&t.claim===id&&t.outcome==='supported'&&t.independent)
  // A late packet can arrive out of order or straddle two other runs. Use
  // the earliest finishing interval, not the first packet to reach ground.
  const first=good.reduce<Receipt|undefined>((a,b)=>!a||b.end<a.end?b:a,undefined)
  const second=first&&good.find(t=>t.start!>=first.end&&t.source===first.source)
  if(!first||!second)fail('REPLICATION','Require two received independent non-overlapping supported trials')
  const basis=[first.id,second.id],row={id,basis,at:w.now,source:first.source}
  const fact=record(w,'technology_released',row,undefined,[c.fact,...basis.map(k=>r.results[k].fact)])
  r.processes[id]={...row,state:'released',fact}
  log(w,'technology_released',row)
  return {process:id,basis,build:builds[c.construction],ratingPct:catalogue[c.path].certifiedPct}
}
function suspend(w:World,id:string,why:string,parent?:number){
  const r=x(w).research,p=r.processes[id]
  r.reviews[id]=why
  if(p?.state==='released'){
    p.state='suspended';p.reason=why
    record(w,'technology_suspended',{process:id,reason:why},undefined,[p.fact,...parent?[parent]:[]])
  }
  log(w,'technology_review',{claim:id,reason:why,process:p?.state})
  return {claim:id,review:why}
}

/** Physical packets cannot qualify a process until this exact record arrives.
 * The private fact id stays on the ledger, not in the downlink payload. */
export function receive(w:World,s:Signal,seq:number){
  if(s.tag!=='technology_result')return
  const r=x(w).research,t=s.data as Finding,entry=r.results[t.id]
  if(!entry||entry.received||t.asset!==s.asset)return
  entry.received=true
  // A remote booking is not itself a downlink. Only completed packets
  // establish global priority over a shared control at another laboratory.
  const independent=!entry.keys.some(k=>r.used[k])
  for(const key of entry.keys)r.used[key]??=t.id
  entry.fact=record(w,'technology_received',{id:t.id,measuredAt:s.measuredAt,seq,independent},s.asset,[entry.fact])
  r.receipts.push({...t,seq,receivedAt:w.now,independent})
  if(t.claim&&(t.outcome==='contradicted'||t.op==='failure'))suspend(w,t.claim,`${t.op}: ${t.id}`,entry.fact)
}
function publish(w:World,t:Finding,parents:number[],keys:string[]=[]){
  const r=x(w).research,fact=record(w,'technology_'+t.op,{...t},t.asset,parents)
  r.results[t.id]={fact,received:false,keys}
  const seq=emit(w,t.asset,'technology_result',t)
  if(seq)receive(w,{asset:t.asset,tag:'technology_result',data:t,measuredAt:w.now},seq)
  return fact
}

function evidence(w:World,a:Asset,c:Claim,p:z.infer<typeof trialSchema>,conditions:Conditions,scope?:string[]){
  const r=x(w).research,protocol=catalogue[c.path],ids=p.observations??[],keys:string[]=[],parents=[c.fact]
  if(ids.length!==protocol.observations.length||!!p.flight!==protocol.flight)fail('EVIDENCE','Supply exactly the registered evidence methods and flight control')
  const flight=p.flight&&x(w).flight.history.find(t=>t.id===p.flight&&t.received&&t.mode==='land'&&t.ok&&t.body===c.body&&c.fact<dispatchFact(w,t))
  if(protocol.flight){
    if(!flight||!flight.feedback||!flight.dv||scope&&!scope.includes(flight.asset))
      fail('EVIDENCE','Need a received controlled touchdown on this body after registration')
    keys.push('flight:'+flight.id);parents.push(flight.fact)
    if(c.path==='entry'){
      if(!(flight.peakHeat>0))fail('EVIDENCE','Control lacks measured thermal exposure')
      conditions.peakHeat=flight.peakHeat
    }else conditions.distance=flight.error
  }
  let source:string|undefined
  for(const [i,id] of ids.entries()){
    const o=delivered(w,id)
    if(!o||scope&&!scope.includes(o.asset)||o.method!==protocol.observations[i]||o.body!==(c.body??a.flight.body))
      fail('EVIDENCE','Need received matching observations in catalogue order')
    conditions.quality=Math.min(conditions.quality,o.quality)
    keys.push('observation:'+id,'correlation:'+o.method+':'+o.correlation);parents.push(o.fact)
    if(o.method==='radiation')conditions.doseRate=o.values.doseRate.value
    if(o.method==='profile'){
      if(!(o.values.density.value>o.values.density.error))fail('EVIDENCE','Profile lacks resolved atmospheric density')
      conditions.density=o.values.density.value
    }
    if(o.method==='assay'){
      const sample=o.sample&&delivered(w,o.sample)
      if(!sample||!o.serial||o.serial!==sample.serial||sample.asset!==a.id||o.asset!==a.id||a.flight.body!==c.body||
         !(o.values.iceFraction.value>o.values.iceFraction.error))fail('ASSAY','Require received local core and ice assay from this refinery site')
      keys.push('sample:'+o.serial);parents.push(sample.fact);source=a.id;conditions.iceFraction=o.values.iceFraction.value
    }
    if(o.method==='radar'&&flight){
      const navigation=delivered(w,ids[1])
      if(navigation?.method!=='tracking'||navigation.body!==flight.body||scope&&!scope.includes(navigation.asset))
        fail('EVIDENCE','Require a delivered tracking calibration')
      const radius=navigation.values.radius
      if(o.receivedAt>flight.start||separation(o,flight)*(radius.value+radius.error)>o.footprint.radius)
        fail('TERRAIN','Control must land inside a previously mapped footprint')
      keys.push(`terrain:${o.body}:${Math.round(flight.lat*100)}:${Math.round(flight.lon*100)}`)
      conditions.slope=o.values.slope.value
    }
    if(o.method==='tracking'&&flight&&(o.receivedAt>flight.start||o.validUntil!<flight.start||!(o.values.range.value>o.values.range.error)))
      fail('EVIDENCE','Need a resolved tracking arc valid at flight start')
  }
  if(c.path==='propellant'&&r.receipts.some(t=>t.claim===c.claim&&t.op==='trial'&&t.source!==source))fail('ASSAY','Validate one source per claim')
  if(keys.some(k=>r.used[k]||r.used[`local:${a.id}:${k}`]))fail('REPLICATION','Control, sample, terrain cell or correlated observation already used')
  return {keys,parents,source}
}
function installed(w:World,id:string,path:Path){
  const r=x(w).research,serial=r.installed[id]?.[path]
  return serial?r.units[serial]:undefined
}
function active(w:World,id:string,path:Path){
  const u=installed(w,id,path)
  if(u?.state==='installed'&&u.process)return u
}
export function waterFactor(w:World,id:string){return active(w,id,'habitation') ? .8 : 1}
export function equipmentFactor(w:World,id:string,kind:string){
  // The grid dispatches the *next* interval before the fault bulletin.
  const u=kind==='solar'?active(w,id,'solar'):undefined
  return u&&u.expires!>w.now?1.12:1
}
export function landingMargin(w:World,id:string){
  const u=active(w,id,'landing')
  return u&&x(w).research.claims[u.process!].body===w.assets[id].flight.body?1.25:1
}
function refresh(w:World,a:Asset){
  const rig=a.flight.rig!,engine=active(w,a.id,'propulsion'),shield=active(w,a.id,'entry')
  const claims=x(w).research.claims
  const upgrade=rig.upgrade??={},thrust=engine&&claims[engine.process!].engine===a.flight.stages[0]?.engine?1.05:1
  if(upgrade.thrust!==thrust){
    upgrade.thrust=thrust
    if(rig.hull)refreshHardware(a.flight)
  }
  upgrade.shield=shield&&claims[shield.process!].body===a.flight.body?1/.85:1
}
function fieldEffect(w:World,u:Unit,delta:number,unit:string){
  if(!(delta>0))return
  u.effect+=delta
  if(u.firstEffect!==undefined||u.effect<.01)return
  u.firstEffect=w.now
  publish(w,{id:'effect:'+u.serial,op:'effect',asset:u.owner,serial:u.serial,claim:u.process,path:u.path,end:w.now,
    outcome:'measured',installedAt:u.installed,unit,improvement:u.effect},[u.fact])
}
export function propulsion(w:World,id:string,delivered:number){
  const engine=active(w,id,'propulsion')
  if(engine)fieldEffect(w,engine,delivered*.05/1.05,'m/s at fixed throttle-time')
}
export function recycled(w:World,id:string,savedKg:number){
  const u=active(w,id,'habitation')
  if(u)fieldEffect(w,u,savedKg,'kg water saved')
}
export function operational(w:World,id:string){
  const r=x(w).research
  for(const path of paths){
    const u=active(w,id,path)
    if(!u||u.firstEffect===undefined)continue
    const p=r.processes[u.process!]
    if(p.state==='released'&&p.basis.length>=2&&p.at<=u.installed!&&u.installed!<=u.firstEffect&&
       r.receipts.some(t=>t.op==='effect'&&t.serial===u.serial&&t.receivedAt<=900*DAY))return true
  }
  return false
}

export function cost(w:World,key:string,p:Data):number {
  if(key==='trial_technology'){
    const c=x(w).research.claims[String(p.claim)]
    return c?catalogue[c.path].fee:0
  }
  if(key==='produce_technology')return builds[x(w).research.claims[String(p.process??'')]?.construction??'mature'].fee
  if(key==='use_technology')return services[p.operation as keyof typeof services].fee
  return 0
}
function checkLine(w:World,a:Asset){
  const water=a.stock.lots.water,local=water?.origins[a.id]?.local??0
  if(!(local>0)||!water||local/(water.mg+water.residual)<.01)fail('FEED','Require at least 1% locally extracted water at its assayed source')
  if(w.industry.jobs.some(j=>j.asset===a.id&&j.held&&j.machine==='refinery')||!service(w,a,'refinery'))fail('REFINERY','Require an idle working local refinery')
}
function compatible(w:World,a:Asset,path:Path,c?:Claim){
  switch(path){
    case 'entry':return a.kind==='ship'&&a.flight.design.shield
    case 'landing':return a.kind==='ship'&&!!factor(w,a,'avionics')
    case 'propulsion':return a.kind==='ship'&&a.flight.stages.length===1&&!!factor(w,a,'engine')&&(!c||a.flight.stages[0].engine===c.engine)
    case 'solar':return a.kind!=='ship'&&a.modules.includes('solar')&&!!factor(w,a,'solar')
    case 'habitation':return a.kind!=='ship'&&service(w,a,'habitat')&&!!a.flight.plant!.recycle
    case 'propellant':return a.kind==='site'&&service(w,a,'refinery')&&(!c||x(w).research.processes[c.claim].source===a.id)
  }
}
function instruments(w:World,a:Asset,path:Path){
  return service(w,a,'lab')&&!!a.flight.plant!.bus.payload&&!a.flight.plant!.reset&&
    catalogue[path].required.every(m=>m==='solar'?a.modules.includes(m)&&factor(w,a,m)>0:service(w,a,m))
}
function start(w:World,a:Asset,p:z.infer<typeof trialSchema>|z.infer<typeof buildSchema>|z.infer<typeof unitSchema>,scope?:string[]){
  const r=x(w).research
  if(a.kind==='ship'||a.suspended||a.status!=='operational'||r.work[a.id])fail('FACILITY','Require an available operational research facility')
  const conditions:Conditions={waterKg:0,personDays:0,lab:1,quality:1,inputLocal:0}
  let path:Path,construction:Construction,claim:string|undefined,op:Operation,source:string|undefined
  let spec:{input:Amounts;watts:number;fee:number;seconds:number},target=a,keys:string[]=[],parents:number[]=[]
  if('claim'in p){
    const c=r.claims[p.claim]
    if(!c)fail('CLAIM','Register the claim before testing')
    op='trial';claim=c.claim;path=c.path;construction=c.construction;spec=catalogue[path];conditions.engine=c.engine
    if(!instruments(w,a,path)||surveying(w,a.id))
      fail('LAB','Require an idle powered lab and the registered instruments')
    if(path==='habitation'&&(!a.ship.crew.length||!a.flight.plant!.recycle||active(w,a.id,path)))fail('CONTROL','Need occupied baseline recycling duty')
    if(path==='propellant')checkLine(w,a)
    ;({keys,parents,source}=evidence(w,a,c,p,conditions,scope))
  }else if('path'in p){
    op='build';claim=p.process;path=p.path
    if(claim&&(r.processes[claim]?.state!=='released'||r.claims[claim].path!==path))fail('PROCESS','No released process for this application')
    construction=claim?r.claims[claim].construction:'mature';spec={...builds[construction],watts:500}
    if(claim)parents.push(r.processes[claim].fact)
  }else{
    op=p.operation;spec=services[op];target=asset(w,p.target??a.id)
    const u=r.units[p.serial]
    if(!u||u.owner!==(op==='commission'?a.id:target.id)||!(op==='commission'?u.state==='ready':u.state==='installed'||u.state==='failed'))
      fail('SERIAL','Require the specified available local serial')
    claim=u.process;construction=u.construction;path=u.path;parents=[u.fact]
    if(target!==a){
      checkAccess(w,a,target)
      const range=x(w).launch
      if(!x(w).yard.hulls[target.id]||range.slot?.ship===target.id||range.inspections[target.id]||range.deploying[target.id]||
         Object.values(r.work).some(j=>j.target===target.id))fail('MOUNT','Require a serialized vehicle clear of other commitments')
    }
    if(!compatible(w,target,path,claim?r.claims[claim]:undefined))fail('MOUNT','Incompatible application or unavailable control')
    if(op==='commission'&&claim&&r.processes[claim].state!=='released')fail('PROCESS','Process suspended')
    if(op==='refine'){
      if(path!=='propellant'||u.state!=='installed')fail('PROCESS','Commission and maintain a local propellant process first')
      checkLine(w,a)
    }
  }
  const skill=op==='trial'?'scientist':'engineer',workshop=op!=='trial'&&op!=='refine'
  if(workshop&&(!service(w,a,'workshop')||!staff(w,a)))fail('WORKSHOP','Require available powered workshop capacity')
  if(!qualified(w,a.id,skill))fail('STAFF','No free qualified '+skill)
  if(available(w)<spec.fee)fail('FUNDS','Insufficient trial or fabrication funds')
  for(const [id,n] of Object.entries(spec.input))if(free(w,a,id)+1e-9<n)fail('INPUT','Insufficient uncommitted '+id)
  const n=(r.counter[a.id]??0)+1,id=`research:${a.id}:${n}`,end=tick(w.now+spec.seconds),shiftEnd=Math.min(end,tick(w.now+14400))
  const specimen=peek(a,'electronics')?.serial,instrument=w.reliability.parts[a.id].lab?.serial
  reserve(w,a.id,skill,shiftEnd,id)
  charge(w,spec.fee,`${op} ${path} at ${a.id}`)
  if(workshop)maintain(w,a,1)
  r.counter[a.id]=n
  for(const k of keys)r.used[`local:${a.id}:${k}`]=id
  for(const [resource,amount] of Object.entries(spec.input)){
    const local=take(w,a,resource,amount,id,undefined,op==='build'||resource==='fuel'?undefined:id)
    if(resource==='water')conditions.inputLocal=local
  }
  const kg=massOf(spec.input)
  if(kg)hold(w,a,id,kg,kg)
  const serial='serial'in p?p.serial:op==='build'?`unit:${a.id}:${n}`:undefined
  const technician=x(w).workforce.jobs[id].worker!
  const terms={id,op,path,asset:a.id,target:target.id,claim,construction,serial,start:w.now,end,shiftEnd,technician,fee:spec.fee,input:spec.input,watts:spec.watts,
    observations:'observations'in p?p.observations??[]:[],flight:'flight'in p?p.flight:undefined,source,
    specimen:op==='trial'?specimen:undefined,instrument:op==='trial'?instrument:undefined}
  const fact=record(w,'technology_start',terms,a.id,parents)
  r.work[a.id]={...terms,fact,keys,staff:true,staffSeconds:{},conditions,waterMeter:w.checks[a.id+':waterConsumed']??0,occupied:0,personSeconds:0,Wh:0,
    mount:target!==a?w.reliability.parts[target.id].engine?.serial:undefined}
  emit(w,a.id,'technology_start',terms)
  return terms
}

/** Runs at the end of grid arbitration, before the remaining energy is
 * offered to battery chargers. An interrupted test is not a paused success. */
export function reservePower(w:World,grid:Grid){
  const r=x(w).research
  for(const id in r.work){
    const j=r.work[id],a=w.assets[id],target=w.assets[j.target]
    if(j.problem||w.now>=j.end)continue
    if(!grid.has(id)||a.suspended||a.power.outage||target.status!=='operational')j.problem='facility unavailable'
    else if(j.staff&&w.now<j.shiftEnd&&!staffed(w,j.id))j.problem='shift lost'
    else if(j.op==='trial'){
      j.conditions.lab=Math.min(j.conditions.lab,factor(w,a,'lab'))
      if(!instruments(w,a,j.path)||w.reliability.parts[id].lab?.serial!==j.instrument)j.problem='instrument unavailable'
      if(j.path==='habitation'){
        j.occupied=a.ship.crew.length
        if(!j.occupied||!a.flight.plant!.recycle||!supported(w,id)||active(w,id,'habitation'))j.problem='occupied control interrupted'
      }
    }else if(j.op!=='refine'&&!service(w,a,'workshop'))j.problem='workshop unavailable'
    else if(target!==a&&(!connected(w,a,target)||j.mount!==w.reliability.parts[target.id].engine?.serial))j.problem='access changed'
    else if(j.op!=='build'&&!compatible(w,target,j.path,j.claim?r.claims[j.claim]:undefined))j.problem='mount unavailable'
    else if(j.op==='refine'&&r.units[j.serial!].state!=='installed')j.problem='processor unavailable'
    if(!j.problem)j.problem=request(grid,a,j.watts,.8*j.watts)||undefined
  }
}

function install(w:World,j:Work,u:Unit){
  const r=x(w).research,a=w.assets[j.asset],target=w.assets[j.target],old=installed(w,target.id,j.path)
  if(old){
    old.state='removed';delete old.expires
    hold(w,target,old.serial,0,0);hold(w,a,old.serial,builds[old.construction].kg,0);old.owner=a.id
  }
  hold(w,a,u.serial,0,0);hold(w,target,u.serial,builds[u.construction].kg,0)
  u.owner=target.id;u.state='installed';u.installed=w.now;u.expires=tick(w.now+builds[u.construction].lifeDays*DAY)
  ;(r.installed[target.id]??={})[u.path]=u.serial
  if(target.kind==='ship'){
    if(u.path==='entry')u.meter=target.flight.ablator
    refresh(w,target);invalidate(w,target.id,'technology commission '+u.serial)
  }
  return old?.serial
}
function settle(w:World,j:Work){
  const a=w.assets[j.asset],r=x(w).research,target=w.assets[j.target],kg=massOf(j.input)
  if(j.staff)release(w,j.id)
  if(j.op!=='trial'&&j.op!=='refine')maintain(w,a,-1)
  if(a.status!=='operational'||target.status!=='operational')j.problem='asset unavailable'
  if(j.claim&&(j.op==='commission'||j.op==='build')&&r.processes[j.claim].state==='suspended')j.problem='process suspended'
  const t:Finding={id:j.id,asset:a.id,target:j.target,op:j.op,path:j.path,start:j.start,end:w.now,claim:j.claim,construction:j.construction,
    serial:j.serial,fee:j.fee,input:j.input,Wh:j.Wh,technician:j.technician,attendance:j.staffSeconds,
    staffSeconds:tick(Object.values(j.staffSeconds).reduce((total,seconds)=>total+seconds,0)),source:j.source,
    outcome:j.problem?'interrupted':'accepted',reason:j.problem}
  let unit=j.serial?r.units[j.serial]:undefined
  if(kg&&!a.stock.lost){
    hold(w,a,j.id,0,0)
    if(j.op==='build'&&!j.problem)hold(w,a,j.serial!,kg,kg)
    else if(j.op==='refine'){
      const fuel=j.problem?0:j.claim?75.2:72
      put(w,a,'fuel',fuel,j.id,0,j.id);put(w,a,'waste',kg-fuel,j.id,0,j.id)
      t.lot=j.id;t.compatibleKg=fuel;t.inputLocal=j.conditions.inputLocal
      if(fuel){w.checks[a.id+':made']+=fuel;if(j.claim)fieldEffect(w,unit!,fuel-72,'kg compatible fuel')}
    }else{
      const vented=j.op==='trial'&&j.path==='propulsion'&&!j.problem?12:0
      put(w,a,'waste',kg-vented,j.id,0,j.id);t.wasteKg=kg-vented;t.exhaustKg=vented
    }
  }
  if(j.op==='trial'){
    t.observations=j.observations;t.flight=j.flight;t.specimen=j.specimen;t.instrument=j.instrument
    if(!j.problem){
      j.conditions.personDays=j.personSeconds/DAY
      j.conditions.waterKg=tick((w.checks[j.asset+':waterConsumed']??0)-j.waterMeter)
      t.reading=measure(j.path,j.conditions,w.options.seed,j.specimen!,j.instrument!,j.start)
      t.outcome=verdict(j.path,r.claims[j.claim!].minimumPct,t.reading)
    }
  }else if(!j.problem){
    if(j.op==='build'){
      unit=r.units[j.serial!]={serial:j.serial!,path:j.path,construction:j.construction,process:j.claim,owner:j.asset,state:'ready',failures:0,effect:0,fact:j.fact}
    }else if(j.op==='commission')t.removed=install(w,j,unit!)
    else if(j.op==='service'){
      unit!.state='installed';unit!.expires=tick(w.now+builds[unit!.construction].lifeDays*DAY)
      if(unit!.path==='entry')unit!.meter=target.flight.ablator
      if(target.kind==='ship'){refresh(w,target);invalidate(w,target.id,'technology service '+unit!.serial)}
    }
    t.state=unit!.state;t.failures=unit!.failures;t.expires=unit!.expires;t.effect=unit!.effect
  }
  const fact=publish(w,t,[j.fact],j.keys)
  if(unit&&!j.problem)unit.fact=fact
  delete r.work[j.asset]
}
export function limit(w:World){
  const r=x(w).research
  let next=Infinity
  for(const id in r.work){
    const j=r.work[id]
    next=Math.min(next,j.problem?tick(w.now+1e-6):j.staff?j.shiftEnd:j.end)
  }
  for(const id in r.installed)for(const path in r.installed[id]){
    const serial=r.installed[id][path as Path]!
    next=Math.min(next,r.units[serial].expires??Infinity)
  }
  return next
}
export function advance(w:World,dt:number){
  const r=x(w).research
  for(const id in r.work){
    const j=r.work[id]
    if(j.problem)continue
    if(j.staff){
      const worker=x(w).workforce.jobs[j.id]?.worker
      if(!worker){j.problem='shift lost';continue}
      j.staffSeconds[worker]=tick((j.staffSeconds[worker]??0)+dt)
    }
    // Power is constant until a trip, not a sum over client wait slices.
    j.Wh=tick(w.now-j.start)*j.watts/3600
    if(j.occupied)j.personSeconds=tick(j.personSeconds+j.occupied*dt)
    if(j.op==='refine'||j.op==='trial'&&j.path==='propellant')duty(w,w.assets[id],'pump',dt,j.input.water*dt/(j.end-j.start))
  }
  for(const id in r.installed){
    const solar=active(w,id,'solar')
    if(solar){
      const d=w.industry.sites[id].dispatch
      fieldEffect(w,solar,Math.max(0,d.generated-d.solarW/1.12-d.reactorW)*dt/3600,'additional harvested Wh')
    }
    const a=w.assets[id]
    if(a.kind!=='ship')continue
    const shield=active(w,id,'entry')
    if(shield){
      if((a.flight.rig!.upgrade?.shield??1)>1)fieldEffect(w,shield,(shield.meter!-a.flight.ablator)*75*.15/.85,'MJ/m² on shield')
      shield.meter=a.flight.ablator
    }
    const nav=active(w,id,'landing'),leg=x(w).flight.active[id]
    if(nav&&leg?.course.mode==='land'&&leg.feedback>0&&leg.phase==='descend'&&landingMargin(w,id)>1)
      fieldEffect(w,nav,dt,'s guided descent within expanded envelope')
  }
  // Complete elapsed work before the next interval's grid dispatch.
  for(const id in r.work){
    const j=r.work[id]
    if(j.problem||w.now+EPS>=j.end)settle(w,j)
    else if(j.staff&&w.now+EPS>=j.shiftEnd){release(w,j.id);j.staff=false}
  }
}
export function due(w:World){
  const r=x(w).research
  for(const id in r.work)if(r.work[id].problem)settle(w,r.work[id])
  for(const owner in r.installed){
    const a=w.assets[owner]
    if(a.status!=='operational'){retire(w,owner);continue}
    let failed=false
    for(const path in r.installed[owner]){
      const serial=r.installed[owner][path as Path]!,u=r.units[serial]
      if(u.expires===undefined||u.expires>w.now+EPS)continue
      u.state='failed';u.failures++;delete u.expires
      u.fact=publish(w,{id:`failure:${serial}:${u.failures}`,op:'failure',asset:owner,serial,claim:u.process,path:u.path,end:w.now,
        outcome:'failed',construction:u.construction,installedAt:u.installed,failures:u.failures},[u.fact])
      failed=true
    }
    if(a.kind==='ship'){
      refresh(w,a)
      if(failed)invalidate(w,owner,'technology failure')
    }
  }
}
export function transplant(w:World,a:Asset,b:Asset){
  const r=x(w).research,left=installed(w,a.id,'propulsion'),right=installed(w,b.id,'propulsion')
  if(!left&&!right)return
  for(const [from,to,u] of [[a,b,left],[b,a,right]] as const){
    const dst=r.installed[to.id]??={}
    if(!u){delete dst.propulsion;continue}
    dst.propulsion=u.serial;u.owner=to.id
    hold(w,from,u.serial,0,0);hold(w,to,u.serial,builds[u.construction].kg,0)
    u.fact=publish(w,{id:`transfer:${u.serial}:${w.now}:${to.id}`,asset:from.id,op:'transfer',outcome:'moved',path:u.path,serial:u.serial,claim:u.process,end:w.now,to:to.id},[u.fact])
  }
  refresh(w,a);refresh(w,b)
}
export function retire(w:World,id:string){
  const r=x(w).research
  for(const serial of Object.values(r.installed[id]??{})){
    const u=r.units[serial];u.state='lost';delete u.expires
    record(w,'technology_retired',{serial,process:u.process},id,[u.fact])
  }
  delete r.installed[id]
}

export function sample(w:World,a:Asset){
  const r=x(w).research,j=r.work[a.id]
  return {work:j?{op:j.op,end:j.end,Wh:j.Wh}:null,installed:Object.values(r.installed[a.id]??{}).map(serial=>{
    const {fact:_,meter:__,...row}=r.units[serial];return row
  })}
}
export function summary(w:World,who?:Access){
  const r=x(w).research,scope=who&&w.grants[who.grant].assets
  const results=scope?r.receipts.filter(t=>scope.includes(t.asset)).length:r.receipts.length
  return {catalogue:'technology_records',claims:Object.keys(r.claims).length,results,reviews:Object.keys(r.reviews).length}
}
export function report(w:World){
  const r=x(w).research
  return {...summary(w),processes:r.processes,units:r.units,missingResults:Object.values(r.results).filter(e=>!e.received).length}
}
const remote={remote:'asset'}
export const tools:Tool[]=[
  tool('technology_records','Protocols, independent controls and costs; immutable claims, processes or delivered trials and serial histories.',
    z.strictObject({section:z.enum(['catalogue','claims','processes','results']),asset:name.optional(),claim:name.optional(),...pageFields}),[],(w,who,p)=>{
      const r=x(w).research,scope=w.grants[who.grant].assets
      switch(p.section){
        case 'catalogue':return {catalogue,builds,services,validation:'Two non-overlapping supported trials with fresh controls. A contradiction or field failure suspends the line on receipt.'}
        case 'claims':return page(Object.values(r.claims).filter(c=>!p.claim||c.claim===p.claim).map(({fact:_,...c})=>({...c,review:r.reviews[c.claim]})),p)
        case 'processes':return page(Object.values(r.processes).filter(c=>!p.claim||c.id===p.claim).map(({fact:_,...c})=>c),p)
        case 'results':return page(r.receipts.filter(t=>(!scope||scope.includes(t.asset))&&(!p.asset||t.asset===p.asset)&&(!p.claim||t.claim===p.claim)),p)
      }
    },{read:true}),
  tool('register_technology','Preregister a versioned line, forecast and gain threshold (% relative to catalogue control). Body for entry/propellant/landing; engine for propulsion.',claimSchema,['science'],(w,who,p)=>register(w,who.actor,p)),
  tool('trial_technology','Run one bounded paired trial. Supply fresh delivered observations in catalogue order and the flight control when required.',trialSchema,['science'],(w,who,p)=>start(w,asset(w,p.asset),p,w.grants[who.grant].assets),remote),
  tool('accept_technology','Release a process from two independent received successful replications; no hardware is changed.',z.strictObject({claim:name}),['engineering','science'],(w,_,p)=>accept(w,p.claim)),
  tool('suspend_technology','Stop a process without deleting installed units or prior failures.',z.strictObject({process:name,reason}),['safety','engineering'],(w,_,p)=>{
    if(x(w).research.processes[p.process]?.state!=='released')fail('PROCESS','No released process')
    return suspend(w,p.process,p.reason)
  }),
  tool('produce_technology','Make one serialized retrofit in an available workshop. Omit process for mature baseline.',buildSchema,['engineering'],(w,_,p)=>start(w,asset(w,p.asset),p),remote),
  tool('use_technology','Commission, inspect, service or run a local fuel lot. Target defaults to this facility. A flight refit requires vehicle reacceptance.',unitSchema,['engineering'],(w,_,p)=>start(w,asset(w,p.asset),p),remote),
]

/** Restricted reference pilot: no state reads, assumed serials or destination
 * privileges. In particular, commissioning waits for the production receipt. */
export function develop(d:Desk,site:string){
  const claim='condensate',path='habitation'
  d.issue('register_technology',{claim,path,construction:'reinforced',predictionPct:26,minimumPct:20})
  for(let run=0;run<2;run++){
    d.issue('trial_technology',{asset:'home',claim})
    d.wait(d.now()+2*DAY)
  }
  d.issue('accept_technology',{claim})
  const end=d.now()+2*DAY
  d.issue('produce_technology',{asset:site,process:claim,path})
  let serial:string|undefined
  while(d.now()<end){
    d.wait(Math.min(end,d.now()+10800))
    const rows=d.query('technology_records',{section:'results',asset:site,claim}).items as Receipt[]
    if(!serial){
      serial=rows.find(t=>t.op==='build'&&t.outcome==='accepted')?.serial
      if(serial)d.issue('use_technology',{asset:site,serial,operation:'commission'})
    }else if(rows.some(t=>t.op==='effect'))return
  }
  throw Error('No field recycling effect returned within the observation window')
}
