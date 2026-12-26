import { z } from 'zod'
import { spin, suspendedDust } from '../../sim/environment.ts'
import { mass } from '../../sim/flight.ts'
import { norm } from '../../sim/math.ts'
import { bodies } from '../../sim/orbit.ts'
import { plantGuide } from '../../sim/plant.ts'
import { radiationRate } from '../../sim/precision.ts'
import { DAY, EPS, asset, emit, fail, name, random, stat, tick, tool, uid,
  type Access, type Amounts, type Asset, type Setup, type Tool, type World } from './core.ts'
import { free, hold, kg, peek, put, take } from './custody.ts'
import { maintain, service, staff } from './industry.ts'
import { disconnect } from './world.ts'
import { profile } from '../expedition/bridge.ts'

// A serial represents a line-replaceable unit (e.g. the battery bank, not each cell).
// Limits are additive equivalents: simultaneous loading spends both allowances.
interface Rating {
  signal:string; spare:string; hours:number; continuous?:boolean; kg?:number; starts?:number; cycles?:number
}
const ratings:Record<string,Rating>={
  engine:{signal:'chamber pressure',spare:'equipment',hours:180,kg:750000,starts:240},
  tank:{signal:'proof pressure',spare:'equipment',hours:95000,continuous:true,cycles:650},
  port:{signal:'latch preload',spare:'equipment',hours:80000,cycles:450},
  seal:{signal:'pressure retention',spare:'seal',hours:80000,continuous:true,cycles:500},
  rcs:{signal:'jet thrust',spare:'equipment',hours:85000,continuous:true},
  reactor:{signal:'generator capacity',spare:'equipment',hours:90000,continuous:true},
  assembler:{signal:'assembly rate',spare:'parts',hours:86000,continuous:true},
  tracking:{signal:'tracking gain',spare:'electronics',hours:83000,continuous:true},
  avionics:{signal:'valid processor frames',spare:'electronics',hours:85000,continuous:true},
  radio:{signal:'receiver sensitivity',spare:'electronics',hours:85000,continuous:true},
  solar:{signal:'reference array current',spare:'equipment',hours:95000,continuous:true},
  battery:{signal:'discharge capacity',spare:'equipment',hours:96000,continuous:true,cycles:60000},
  radiator:{signal:'heat rejection',spare:'equipment',hours:80000,continuous:true,cycles:18000},
  filter:{signal:'scrubber flow',spare:'filter',hours:54000,continuous:true},
  pump:{signal:'delivery head',spare:'pump',hours:36000,kg:150000,starts:20000},
  drill:{signal:'bit penetration',spare:'equipment',hours:30000,kg:240000,starts:20000},
  lab:{signal:'reference sensitivity',spare:'electronics',hours:78000,continuous:true},
  robot:{signal:'servo force',spare:'parts',hours:82000,continuous:true},
  workshop:{signal:'tool torque',spare:'parts',hours:89000,continuous:true},
}
const general:Rating={signal:'rated capacity',spare:'equipment',hours:98000,continuous:true}
const rating=(kind:string)=>ratings[kind]??general
const actions=['service','repair','replace','overhaul','recover','retire','retest'] as const
type Action=typeof actions[number]|'inspect'
const duration:Record<Action,number>={inspect:900,service:3600,repair:7200,replace:14400,overhaul:28800,recover:10800,retire:3600,retest:900}
const checkSeconds=900, windowSeconds=45*DAY
interface RecordEntry {action:Action;time:number;passed:boolean;job:string;previous?:string;inspected?:number}
interface Reading {time:number;estimate:number;low:number;high:number}
interface Part {
  kind:string;serial:string;batch:string;origin:string;hours:number;starts:number;hotStarts:number;throughput:number
  launches:number;landings:number;latches:number;pressureCycles:number;thermalCycles:number;deepCycles:number
  dose:number;dust:number;cycles:number;lastFiring?:number;fatigue:number;failure:number;episode:number
  defect:boolean;triggered:boolean;output:number;checkedCycles:number;pending?:Action;fraction:number
  history:RecordEntry[];readings:Reading[]
}
interface Trace {
  links:string[];flying:boolean;hot:boolean;moduleCount:number;protected:boolean;brownouts:number
}
interface Job {
  id:string;bay:string;target:string;part:string;action:Action;owner:Access;started:number;remaining:number
  state:'active'|'suspended';installed:boolean;energyLeft:number;input?:{serial:string;batch:string;kg:number;fraction:number}
}
export interface Reliability {
  ids:string[];parts:Record<string,Record<string,Part>>;traces:Record<string,Trace>;inspected:Amounts
  removed:Record<string,{location:string;part:Part;retired:boolean}>;jobs:Record<string,Job>
  slot:number;storm:number
}
export function init():Reliability {return {ids:[],parts:{},traces:{},inspected:{},removed:{},jobs:{},slot:0,storm:0}}

// Stratified event epochs need no saved PRNG cursor per vessel. No controller, job,
// observation, world identifier or number of assets participates in any draw.
function epoch(w:World,i:number) {
  return tick((i+.1+.8*random(w.options.seed,'storm-epoch',i))*windowSeconds-w.epoch)
}
function failure(w:World,serial:string,episode:number) {
  return .92+.08*random(w.options.seed,'fatigue',serial,episode)
}
function make(w:World,a:Asset,kind:string,source?:{serial:string;batch:string}):Part {
  const serial=source?.serial??`${a.id}:${kind}`
  const batch=source?.batch??`${kind}-${Math.floor(4*random(w.options.seed,'foundry',kind,a.id))}`
  return {kind,serial,batch,origin:a.id,hours:0,starts:0,hotStarts:0,throughput:0,launches:0,landings:0,latches:0,
    pressureCycles:0,thermalCycles:0,deepCycles:0,dose:0,dust:0,cycles:0,fatigue:0,failure:failure(w,serial,0),episode:0,
    defect:random(w.options.seed,'inclusion',batch)<.25,triggered:false,output:1,checkedCycles:0,fraction:0,history:[],readings:[]}
}
function commission(w:World,a:Asset) {
  const parts=w.reliability.parts[a.id]
  for(const kind of a.modules)if(Object.hasOwn(ratings,kind))parts[kind]??=make(w,a,kind)
  if(a.modules.includes('refinery'))parts.pump??=make(w,a,'pump')
  if(a.modules.includes('habitat')||a.kind==='ship')parts.filter??=make(w,a,'filter')
}
export function setup(w:World,a:Asset,_config:Setup) {
  const r=w.reliability
  if(!r.ids.length){
    r.slot=Math.floor((w.epoch+w.now)/windowSeconds)
    if(epoch(w,r.slot)<=w.now)r.slot++
    r.storm=epoch(w,r.slot)
  }
  r.ids.push(a.id);r.ids.sort()
  r.parts[a.id]={}
  for(const kind of ['avionics','seal','battery'])r.parts[a.id][kind]=make(w,a,kind)
  if(a.kind==='ship')for(const kind of ['tank','engine'])r.parts[a.id][kind]=make(w,a,kind)
  commission(w,a)
  r.traces[a.id]={links:[...a.links],flying:a.flight.status==='flying',hot:false,moduleCount:a.modules.length,
    protected:false,brownouts:a.power.brownouts}
}
function refreshWear(w:World,a:Asset) {
  let worst=0
  const parts=w.reliability.parts[a.id]
  for(const kind in parts)worst=Math.max(worst,parts[kind].fatigue)
  a.wear=worst
}
function rate(w:World,a:Asset,p:Part) {
  const before=p.output
  p.output=p.fatigue>=p.failure-1e-11?0:p.fatigue>=.85-1e-11?.4:p.fatigue>=.7-1e-11?.72:1
  if(before!==p.output){
    emit(w,a.id,'equipment_limit',{part:p.kind,signal:rating(p.kind).signal,capacity:p.output})
    if(!p.output)stat(w,'equipmentFailures')
  }
}
function stress(w:World,a:Asset,p:Part,delta:number) {
  if(delta<=0)return
  p.fatigue=Math.min(1,p.fatigue+delta)
  a.wear=Math.max(a.wear,p.fatigue)
  stat(w,'wear',delta)
  if(p.fatigue>=.7-1e-11)rate(w,a,p)
}
/** Commissioning input for used equipment. Never exposed to controllers. */
export function degrade(w:World,a:Asset,kind:string,fatigue:number) {
  const p=w.reliability.parts[a.id][kind]
  if(!p||!Number.isFinite(fatigue)||fatigue<0||fatigue>1)fail('RATING','Invalid component or prior use')
  stress(w,a,p,fatigue)
}
function nextLimit(p:Part) {return p.output===1?.7:p.output===.72?.85:p.output===.4?p.failure:Infinity}
function operated(p:Part,r:Rating) {return p.hours/r.hours+(r.kg?p.throughput/r.kg:0)}
// Inclusions propagate under accumulated loaded duty, never under calendar age alone.
export function dutyLimit(w:World,a:Asset,kind:string,kgPerSecond:number) {
  const p=w.reliability.parts[a.id]?.[kind]
  if(!p||!p.output)return Infinity
  const r=rating(kind),perSecond=1/(3600*r.hours)+(r.kg?kgPerSecond/r.kg:0)
  let margin=nextLimit(p)-p.fatigue
  if(p.defect&&!p.triggered)margin=Math.min(margin,.5-operated(p,r))
  return Math.max(1e-6,tick(margin/perSecond))
}
export function duty(w:World,a:Asset,kind:string,seconds:number,throughputKg:number,start=false) {
  const p=w.reliability.parts[a.id][kind]
  if(!p)return
  const r=rating(kind)
  p.hours+=seconds/3600;p.throughput+=throughputKg
  if(start)p.starts++
  let delta=seconds/(3600*r.hours)+(r.kg?throughputKg/r.kg:0)+(start&&r.starts?1/r.starts:0)
  if(p.defect&&!p.triggered&&operated(p,r)>=.5-1e-11){p.triggered=true;delta+=.23}
  stress(w,a,p,delta)
}
export function ignition(w:World,a:Asset,kgBurned:number,seconds=0,start=true) {
  const p=w.reliability.parts[a.id].engine
  if(start){
    p.thermalCycles++
    if(p.lastFiring!==undefined&&w.now-seconds-p.lastFiring<180){p.hotStarts++;stress(w,a,p,2/ratings.engine.starts!)}
  }
  p.lastFiring=w.now
  duty(w,a,'engine',seconds,kgBurned,start)
}
/** Gross discharge matters even when net Wh over an eclipse sequence is zero. */
export function battery(w:World,a:Asset,dischargedWh:number,deepCycles=0) {
  const p=w.reliability.parts[a.id]?.battery
  if(!p||a.power.capacity<=0)return
  const cycles=dischargedWh/a.power.capacity
  p.throughput+=dischargedWh;p.cycles+=cycles;p.deepCycles+=deepCycles
  stress(w,a,p,(cycles+deepCycles*5)/ratings.battery.cycles!)
}
function mechanical(w:World,a:Asset,t:Trace) {
  const parts=w.reliability.parts[a.id],flying=a.flight.status==='flying'
  if(flying!==t.flying){
    t.flying=flying
    for(const kind of ['engine','tank','seal','port']){
      const p=parts[kind];if(!p)continue
      if(flying)p.launches++;else p.landings++
      if(kind==='tank'||kind==='seal')p.pressureCycles++
      stress(w,a,p,1/900)
    }
  }
  let changed=t.links.length!==a.links.length
  for(let i=0;i<a.links.length&&!changed;i++)changed=t.links[i]!==a.links[i]
  if(changed){
    for(const id of a.links)if(!t.links.includes(id)){
      const load=1+Math.min(3,mass(a.flight)/20000),port=parts.port
      if(port){port.latches++;stress(w,a,port,load/ratings.port.cycles!)}
      parts.seal.pressureCycles++;stress(w,a,parts.seal,1/ratings.seal.cycles!)
    }
    t.links=[...a.links]
  }
  const temperature=a.flight.plant!.computerK
  if(!t.hot&&temperature>=328){
    t.hot=true
    for(const kind of ['radiator','avionics','seal']){
      const p=parts[kind];if(p){p.thermalCycles++;stress(w,a,p,1/(rating(kind).cycles??10000))}
    }
  }else if(temperature<313)t.hot=false
}
function storm(w:World,a:Asset,slot:number,t:Trace) {
  const f=a.flight,b=bodies[f.body],seed=w.options.seed,radius=norm(f.r),landed=f.status==='landed'||f.status==='pad'
  const intensity=.25+random(seed,'storm',b.id,slot)
  const latitude=Math.asin(f.r[2]/radius),longitude=Math.atan2(f.r[1],f.r[0])-spin(b)*f.t
  const cell=`${Math.round(latitude*12/Math.PI)}:${(Math.round(longitude*12/Math.PI)%24+24)%24}`
  const local=landed?random(seed,'dust',b.id,cell,slot)+suspendedDust(f,b,f.r,radius,f.t):0
  const protection=t.protected?.15:1
  const dose=protection*intensity*(60+6*radiationRate(f))*(landed?.55:1)
  const dust=protection*local
  for(const p of Object.values(w.reliability.parts[a.id])){
    p.dose+=dose
    const outside=['solar','drill','radiator','port','filter'].includes(p.kind)
    if(outside)p.dust+=dust
    const sensitive=['solar','avionics','radio','lab'].includes(p.kind)
    const exposure=(sensitive?dose/140000:dose/1400000)+(outside?dust*.004:0)
    stress(w,a,p,exposure*(.75+.5*random(seed,'shielding',p.serial,slot)))
  }
  const attenuation=intensity*(landed?.85:1)+.2*local
  if(attenuation*protection>1&&a.modules.includes('radio'))
    a.offlineUntil=Math.max(a.offlineUntil,tick(w.now+60+300*(attenuation-1)))
  emit(w,a.id,'environment_stress',{body:b.id,intensity,dust:local,protected:t.protected,doseMicroSv:Math.round(dose)})
}

/** Physical factors are never a query into unreceived telemetry. */
export function factor(w:World,a:Asset,kind:string):number {
  const r=w.reliability,p=r.parts[a.id]?.[kind]
  if(!p)return 1
  const job=r.jobs[a.id]
  if(p.pending||job?.part===kind&&job.action!=='inspect')return 0
  return r.traces[a.id].protected&&['solar','pump','drill','lab','engine'].includes(kind)?p.output*.5:p.output
}
export function condition(w:World,a:Asset):Amounts {
  const result:Amounts={}
  for(const kind in w.reliability.parts[a.id])result[kind]=factor(w,a,kind)
  return result
}
export function lastInspection(w:World,a:Asset):number|null {return w.reliability.inspected[a.id]??null}
const cycles=(p:Part)=>p.kind==='port'?p.latches:p.launches
export function clearance(w:World,a:Asset):'failed'|'inspection'|'overhaul'|'ready' {
  if(a.status!=='operational'||w.reliability.jobs[a.id])return 'failed'
  const f=a.flight
  let check=false,overhaul=f.plant!.startsLeft[f.design.stages.length-f.stages.length]===0
  for(const kind of ['engine','tank','port','avionics','battery','seal']){
    const p=w.reliability.parts[a.id][kind];if(!p)continue
    if(!factor(w,a,kind))return 'failed'
    if(p.fatigue>=.85)overhaul=true
    if((kind==='engine'||kind==='port')&&cycles(p)-p.checkedCycles>=12)check=true
  }
  return overhaul?'overhaul':check?'inspection':'ready'
}
/** The yard owns mount compatibility, moves the mass and settles stock. Here we
 * move the same serial's history, including private failure thresholds. */
export function refit(w:World,ship:Asset,yard:Asset,kind:string,incoming?:{serial:string;batch:string}):string|undefined {
  const r=w.reliability,parts=r.parts[ship.id],old=parts[kind],stored=incoming&&r.removed[incoming.serial]
  if(r.jobs[ship.id]||stored&&(stored.retired||stored.location!==yard.id||stored.part.kind!==kind))fail('REFIT','Component unavailable for this mount')
  if(old)r.removed[old.serial]={location:yard.id,part:old,retired:false}
  if(incoming){
    parts[kind]=stored?.part??make(w,yard,kind,incoming)
    delete r.removed[incoming.serial]
  }else delete parts[kind]
  refreshWear(w,ship)
  emit(w,yard.id,'equipment_refit',{asset:ship.id,kind,removed:old?.serial??null,installed:incoming?.serial??null})
  return old?.serial
}
export function transferPart(w:World,src:Asset,dst:Asset,partId:string):void {
  const r=w.reliability,from=r.parts[src.id],to=r.parts[dst.id]
  const p=Object.values(from).find(x=>x.kind===partId||x.serial===partId)
  if(!p||src===dst||r.jobs[src.id]||r.jobs[dst.id])fail('REFIT','Component unavailable for exchange')
  const other=to[p.kind]
  if(p.kind==='engine'){
    const left=src.flight,right=dst.flight
    if(!other||!left.stages.length||left.stages[0].engine!==right.stages[0]?.engine)
      fail('REFIT','Direct exchange requires matching engine types')
    const i=left.design.stages.length-left.stages.length,j=right.design.stages.length-right.stages.length
    const remaining=left.plant!.startsLeft[i]
    left.plant!.startsLeft[i]=right.plant!.startsLeft[j]
    right.plant!.startsLeft[j]=remaining
  }
  if(other)from[p.kind]=other;else delete from[p.kind]
  to[p.kind]=p
  refreshWear(w,src);refreshWear(w,dst)
  emit(w,src.id,'equipment_transfer',{to:dst.id,part:p.kind,serial:p.serial,returned:other?.serial??null})
}

function inspect(w:World,bay:Asset,j:Job,p:Part) {
  const uncertainty=.05
  const estimate=Math.round(100*Math.min(1,Math.max(0,p.fatigue+.08*(random(w.options.seed,'gauge',p.serial,w.now)-.5))))/100
  const low=Math.max(0,estimate-uncertainty),high=Math.min(1,estimate+uncertainty)
  const reading={time:w.now,estimate,low,high}
  p.readings.push(reading)
  p.checkedCycles=cycles(p)
  w.reliability.inspected[j.target]=w.now
  const r=rating(p.kind)
  const usable=p.output>0&&!p.pending
  emit(w,bay.id,'inspection',{target:j.target,part:p.kind,serial:p.serial,batch:p.batch,job:j.id,
    signal:r.signal,ratedFraction:p.output,needsTest:!!p.pending,limits:r,fatigue:reading,
    trend:p.readings.slice(-5),history:p.history.slice(-5),risk:!usable?'offline':high>=.85?'critical':high>=.7?'derated risk':'nominal',
    equivalentHours:usable?[Math.floor(Math.max(0,.92-high)*r.hours),Math.ceil((1-low)*r.hours)]:[0,0],
    hours:Math.round(p.hours),starts:p.starts,hotStarts:p.hotStarts,launches:p.launches,landings:p.landings,
    latches:p.latches,pressureCycles:p.pressureCycles,thermalCycles:p.thermalCycles,deepCycles:p.deepCycles,
    throughput:Math.round(p.throughput),throughputUnit:p.kind==='battery'?'Wh':'kg',doseMicroSv:Math.round(p.dose)})
  stat(w,'inspections')
}
function settleInput(w:World,bay:Asset,j:Job,fraction:number) {
  const input=j.input!
  hold(w,bay,j.id,0,0)
  put(w,bay,'scrap',input.kg,'maintenance',fraction,j.id)
  delete j.input
}
function install(w:World,bay:Asset,j:Job,p:Part) {
  const a=w.assets[j.target],r=w.reliability,old=p
  if(j.action==='replace'){
    const input=j.input!
    r.removed[p.serial]={location:bay.id,part:p,retired:true}
    p=make(w,bay,j.part,input)
    p.fraction=input.fraction
    r.parts[j.target][j.part]=p
    settleInput(w,bay,j,old.fraction)
  }else{
    if(j.input)settleInput(w,bay,j,j.input.fraction)
    if(j.action==='service'){
      p.dust=0
      p.fatigue=Math.max(0,p.fatigue-.15)
      if(p.kind==='solar'&&a.flight.precision)a.flight.precision.dustFilm=0
    }else if(j.action==='overhaul'||j.action==='repair'||j.action==='recover'){
      p.fatigue=Math.min(p.fatigue,j.action==='overhaul'?.12:j.action==='recover'?.58:.45)
      p.failure=failure(w,p.serial,++p.episode)
    }
  }
  // Until the powered test succeeds, even an already installed replacement
  // stays out of service. Cancelling here cannot recover or duplicate a kit.
  if(j.action!=='retest')p.pending=j.action
  p.history.push({job:j.id,time:w.now,action:j.action,passed:false,...(old!==p?{previous:old.serial,inspected:old.readings.at(-1)!.time}:{})})
  j.installed=true
  refreshWear(w,a)
  emit(w,bay.id,'service_test',{job:j.id,target:a.id,part:p.kind,serial:p.serial,action:j.action})
}
function release(w:World,bay:Asset,j:Job) {
  if(j.input){
    if(bay.status==='lost')hold(w,bay,j.id,0,0)
    else settleInput(w,bay,j,j.input.fraction)
  }
  maintain(w,bay,-1)
  if(w.x)profile().labor.release(w,j.id)
  delete w.reliability.jobs[j.target]
}
function finish(w:World,bay:Asset,j:Job,p:Part) {
  const a=w.assets[j.target]
  let passed=true
  if(j.action==='inspect'){
    inspect(w,bay,j,p)
    p.history.push({job:j.id,time:w.now,action:'inspect',passed:true})
  }else{
    // A loaded run on this unit, not a blanket reset of its neighbors.
    const test=p.history.at(-1)!
    if(j.action==='retire'){
      passed=!a.ship.crew.length&&!a.flight.controls.throttle
      if(passed){
        a.flight.plant!.feedOpen=false
        while(a.links.length)disconnect(w,a.id,a.links[0])
        a.status='retired'
        stat(w,'retirements')
      }
    }else{
      const hot=p.kind==='radiator'?a.flight.plant!.radiatorK:a.flight.plant!.computerK
      passed=p.fatigue<.7&&hot<348
      if(passed){
        rate(w,a,p)
        p.checkedCycles=cycles(p)
        if(p.kind==='engine'&&(p.pending==='replace'||p.pending==='overhaul')){
          const f=a.flight,stage=f.stages[0]
          if(stage)f.plant!.startsLeft[f.design.stages.length-f.stages.length]=plantGuide.propulsion.starts[stage.engine]
        }
        if(p.pending==='replace')stat(w,'replacements')
        if(p.pending==='recover')stat(w,'recoveries')
      }
    }
    if(passed)delete p.pending
    test.time=w.now;test.passed=passed
    stat(w,passed?'serviceChecks':'failedChecks')
  }
  release(w,bay,j)
  emit(w,bay.id,'service_complete',{job:j.id,target:a.id,part:p.kind,serial:p.serial,action:j.action,passed})
}
function interrupt(w:World,bay:Asset,j:Job,reason:string) {
  release(w,bay,j)
  emit(w,bay.id,'service_stopped',{job:j.id,target:j.target,part:j.part,action:j.action,reason,remaining:j.remaining,installed:j.installed})
}
function available(w:World,bay:Asset,a:Asset) {
  return !bay.suspended&&!a.suspended&&service(w,bay,'workshop')&&
    (a===bay||bay.links.includes(a.id))&&!a.flight.controls.throttle
}
function powered(w:World,bay:Asset,a:Asset,j:Job) {
  return (!w.x||profile().labor.staffed(w,j.id))&&available(w,bay,a)&&(bay.kind!=='ship'||j.energyLeft>EPS||j.remaining<=EPS||bay.power.charge>50)
}
function jobsDue(w:World) {
  const r=w.reliability
  for(const id of r.ids){
    const j=r.jobs[id];if(!j)continue
    const a=w.assets[id],bay=w.assets[j.bay]
    if(a.status!=='operational'||bay.status!=='operational'||(j.action==='retire'&&a.ship.crew.length)){
      interrupt(w,bay,j,'asset unavailable');continue
    }
    if(!powered(w,bay,a,j)){
      if(j.state!=='suspended'){
        j.state='suspended'
        emit(w,bay.id,'service_suspended',{job:j.id,target:id,remaining:j.remaining})
      }
      continue
    }
    if(j.state==='suspended'){
      j.state='active'
      emit(w,bay.id,'service_resumed',{job:j.id,target:id,remaining:j.remaining})
    }
    const p=r.parts[id][j.part]
    if(!j.installed&&j.action!=='inspect'&&j.remaining<=checkSeconds+EPS)install(w,bay,j,p)
    if(j.remaining<=EPS)finish(w,bay,j,r.parts[id][j.part])
    else if(bay.kind==='ship'&&j.energyLeft<=EPS){
      // Ship tools draw a 50 Wh capacitor charge per 15-minute block.
      bay.power.charge-=50
      battery(w,bay,50)
      j.energyLeft=checkSeconds
    }
  }
}
export function limit(w:World) {
  const r=w.reliability
  let dt=Infinity
  for(const id of r.ids){
    const a=w.assets[id]
    if(a.status!=='operational')continue
    const j=r.jobs[id]
    // Grid dispatch and command execution can change after the maintenance
    // phase at this same boundary. Reconcile before paying any work time.
    if(j&&(j.state==='active')!==powered(w,w.assets[j.bay],a,j))return tick(w.now+1e-6)
    if(j?.state==='active'){
      dt=Math.min(dt,j.remaining)
      if(j.energyLeft>EPS)dt=Math.min(dt,j.energyLeft)
      if(!j.installed&&j.action!=='inspect')dt=Math.min(dt,j.remaining-checkSeconds)
    }
    if(a.offlineUntil>w.now+EPS)dt=Math.min(dt,a.offlineUntil-w.now)
    const parts=r.parts[id]
    for(const kind in parts){
      const p=parts[kind],spec=rating(kind)
      if(spec.continuous&&p.output)dt=Math.min(dt,(nextLimit(p)-p.fatigue)*spec.hours*3600)
    }
  }
  return Math.min(r.ids.length?r.storm:Infinity,tick(w.now+Math.max(1e-6,dt)))
}
export function advance(w:World,dt:number) {
  const r=w.reliability,hours=dt/3600
  for(const id of r.ids){
    const a=w.assets[id]
    if(a.status!=='operational'||a.commissioned>=w.now)continue
    const t=r.traces[id],parts=r.parts[id],job=r.jobs[id]
    if(job?.state==='active'&&powered(w,w.assets[job.bay],a,job)){
      job.remaining=tick(Math.max(0,job.remaining-dt))
      if(job.energyLeft>0)job.energyLeft=tick(Math.max(0,job.energyLeft-dt))
    }
    if(a.kind!=='ship'&&a.power.brownouts>t.brownouts){
      battery(w,a,0,a.power.brownouts-t.brownouts)
      t.brownouts=a.power.brownouts
    }
    // Continuous units have calendar lives, even on an isolated bus. Loaded
    // motors and propellant pumps accrue operating time only through duty().
    for(const kind in parts){
      const p=parts[kind],spec=rating(kind)
      p.dose+=hours*8
      if(spec.continuous&&p.output){
        p.hours+=hours
        stress(w,a,p,hours/spec.hours)
      }
    }
  }
}
export function due(w:World) {
  const r=w.reliability,shock=r.ids.length>0&&w.now>=r.storm-EPS
  for(const id of r.ids){
    const a=w.assets[id],t=r.traces[id]
    if(a.status!=='operational')continue
    if(t.moduleCount!==a.modules.length){commission(w,a);t.moduleCount=a.modules.length}
    mechanical(w,a,t)
    if(shock)storm(w,a,r.slot,t)
  }
  if(shock)r.storm=epoch(w,++r.slot)
  jobsDue(w)
}

interface Work {asset:string;target?:string;part:string}
function access(w:World,who:Access,args:{asset:string;target?:string}) {
  const scope=w.grants[who.grant].assets
  if(scope&&(!scope.includes(args.asset)||!scope.includes(args.target??args.asset)))fail('ASSIGNMENT','Outside maintenance scope')
}
export function maintenanceInput(part:string,action:string) {
  const resource=action==='replace'?rating(part).spare:'parts'
  const count=action==='inspect'||action==='retest'?0:action==='overhaul'?3:action==='repair'||action==='recover'?2:1
  return {resource,count}
}
function request(w:World,who:Access,args:Work,action:Action) {
  access(w,who,args)
  const bay=asset(w,args.asset),a=asset(w,args.target??bay.id),r=w.reliability,p=r.parts[a.id][args.part]
  if(!p||a.status!=='operational'||bay.status!=='operational'||!available(w,bay,a))
    fail('SERVICE','Require a connected idle unit and powered workshop')
  if(r.jobs[a.id]||staff(w,bay)<1)fail('BUSY','Target, staff or workshop berth busy')
  if(bay.kind==='ship'&&bay.power.charge<=50)fail('POWER','Need over 50 Wh for tool startup')
  if(bay===a&&action!=='inspect'&&['workshop','avionics','battery'].includes(args.part))
    fail('SERVICE','Use a second workshop for the bay controller, storage or tooling')
  if(action==='service'&&(p.fatigue>=.7||p.pending))fail('LIMIT','Preventive service requires an in-limit unit')
  if(action==='replace'&&!p.readings.length)fail('DIAGNOSIS','Inspect this serial before replacement')
  if(action==='recover'&&(bay===a||a.kind!=='ship'||p.output>0))fail('RECOVERY','Latch a disabled ship to an external workshop')
  if(action==='retire'&&(a.ship.crew.length||a.kind!=='ship'))fail('RETIRE','Only an uncrewed ship can be retired')
  if(action==='retest'&&!p.pending)fail('CHECK','No outstanding acceptance test')
  if((action==='repair'||action==='overhaul'||action==='recover')&&p.fatigue>=1)fail('LIMIT','Beyond repair; replace this unit')
  const {resource,count}=maintenanceInput(p.kind,action)
  if(count&&free(w,bay,resource)<count)fail('MATERIAL',`Need ${count} free ${resource} at workshop`)
  const j:Job={id:uid(w,'service'),bay:bay.id,target:a.id,part:p.kind,action,owner:who,started:w.now,remaining:duration[action],
    state:'active',installed:false,energyLeft:0}
  if(w.x&&!profile().labor.reserveWorkshop(w,bay.id,j.id,'engineer',true))fail('BUSY','Engineering shift unavailable')
  if(count){
    const unit=peek(bay,resource)!,massKg=kg(resource)*count
    const fraction=take(w,bay,resource,count,'maintenance',undefined,j.id)
    hold(w,bay,j.id,massKg,massKg)
    j.input={serial:unit.serial,batch:unit.batch,kg:massKg,fraction}
  }
  maintain(w,bay,1)
  r.jobs[a.id]=j
  emit(w,bay.id,'service_started',{job:j.id,target:a.id,part:p.kind,action,owner:who.actor,seconds:j.remaining,resource,count})
  jobsDue(w)
  return {job:j.id,state:j.state,seconds:j.remaining}
}
const work={asset:name,target:name.optional(),part:name}
export const tools:Tool[]=[
  tool('inspect_equipment','Order a 900 s powered inspection at asset workshop; target defaults to asset or must be directly latched. Part by kind. Read inspection in query_history.',
    z.strictObject(work),['engineering'],(w,who,args)=>request(w,who,args,'inspect'),{remote:'asset'}),
  tool('maintain_equipment','Work at asset workshop on part kind aboard asset or linked target. Uses one worker and parts; includes 900 s acceptance. Inspect before replacement.',
    z.strictObject({...work,action:z.enum(actions)}),['engineering'],(w,who,args)=>request(w,who,args,args.action),{remote:'asset'}),
  tool('cancel_maintenance','Stop this workshop job. Installed parts and consumed kits stay spent; retest any installed but unchecked unit.',
    z.strictObject({asset:name,target:name.optional(),job:name}),['engineering'],(w,who,args)=>{
      access(w,who,args)
      const j=w.reliability.jobs[args.target??args.asset]
      if(!j||j.id!==args.job||j.bay!==args.asset)fail('JOB','No such active workshop job')
      interrupt(w,asset(w,j.bay),j,'cancelled')
      return {job:j.id,state:'cancelled',remaining:j.remaining,installed:j.installed}
    },{remote:'asset'}),
  tool('protect_equipment','Shelter equipment against radiation, dust and storm radio loss. Halves available solar, drill, pump, lab and engine output while enabled.',
    z.strictObject({asset:name,enabled:z.boolean()}),['engineering','safety'],(w,who,args)=>{
      access(w,who,args)
      const a=asset(w,args.asset)
      if(a.status!=='operational')fail('ASSET','Not operational')
      w.reliability.traces[a.id].protected=args.enabled
      emit(w,a.id,'equipment_protection',{enabled:args.enabled})
      return {enabled:args.enabled}
    },{remote:'asset'}),
  tool('query_maintenance','Last received functional capacity (0–1), age in seconds, rated equivalent allowances, intervention times and parts. See inspection events for measured serial trends.',
    z.strictObject({asset:name,part:name.optional()}),['engineering','fleet','safety','infrastructure'],(w,who,args)=>{
      access(w,who,args)
      const s=w.seen[args.asset]
      if(!s)return {state:'unknown',revision:w.revision}
      const kinds=args.part?[args.part]:Object.keys(s.condition).sort()
      const equipment=kinds.filter(k=>Object.hasOwn(s.condition,k)).map(k=>({part:k,output:s.condition[k],limits:rating(k)}))
      return {revision:w.revision,asset:s.id,measuredAt:s.measuredAt,receivedAt:s.receivedAt,ageSeconds:w.now-s.measuredAt,
        equipment,inspectionIntervalSeconds:365*DAY,inspectionCycles:12,derate:.7,overhaul:.85,seconds:duration,
        parts:{inspect:0,service:1,repair:2,overhaul:3,recover:2,retire:1,retest:0,replace:'one specified spare'},
        evidence:'query_history tag inspection at workshop; estimates exclude additional load and shocks'}
    },{read:true})
]
