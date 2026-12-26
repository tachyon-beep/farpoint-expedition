import { z } from 'zod'
import { DEG } from '../../sim/math.ts'
import type { Body } from '../../sim/types.ts'
import { asset, DAY, emit, fail, log, name, stat, tick, tool, type Access, type Asset, type Data, type Signal, type Tool, type World } from '../endurance/core.ts'
import { put, room } from '../endurance/custody-ledger.ts'
import { battery, duty, factor } from '../endurance/reliability.ts'
import { page, pageFields, reason, record, x, type Desk } from './core.ts'
import { labInUse as researchInUse } from './research.ts'
import { depositAt, frame, instruments, isCore, isMap, methods, readings, separation, subpoint,
  type Core, type Estimate, type Exposure, type Location, type Measurement } from './survey-sensor.ts'
import type { FlightProof } from './flight.ts'
export { depositAt }
export { unknownMoon } from './survey-moon.ts'

interface Acquisition extends Omit<Exposure,'frames'|'start'|'end'>, Measurement {
  id:string;startedAt:number;observedAt:number;serial?:string;receivedAt?:number;seq?:number
}
export interface Observation extends Acquisition {receivedAt:number;seq:number}
interface Choice extends Location {
  id:string;body:string;alternatives:Location[];evidence:string[];time:number;fact:number;reason:string;actor:string
}
interface Hypothesis extends Estimate {
  id:string;body:string;quantity:string;evidence:string[];time:number;fact:number;reason:string;actor:string;provenance:'authored'
}
interface State {
  active:Record<string,Exposure>;buffers:Record<string,string[]>;counts:Record<string,number>
  observations:Record<string,Acquisition>;received:string[];cores:Record<string,Core>
  choices:Choice[];hypotheses:Hypothesis[]
}
export function init():State{
  return {active:{},buffers:{},counts:{},observations:{},received:[],cores:{},choices:[],hypotheses:[]}
}
const slots=8
const cite=z.string().regex(/^m_[A-Za-z][A-Za-z0-9_-]{0,47}_\d+$/)
const evidence=z.array(cite).min(1).max(16)
const point={lat:z.number().min(-90).max(90),lon:z.number().min(-180).max(180)}
const observe=z.strictObject({asset:name,body:name,method:z.enum(methods),lat:point.lat.optional(),lon:point.lon.optional(),
  calibration:z.enum(['standard','reference']).default('standard'),recover:z.boolean().optional(),sample:cite.optional()})
const select=z.strictObject({body:name,alternatives:z.array(z.strictObject(point)).min(1).max(8),index:z.int().min(0).max(7),evidence,reason})
const hypothesize=z.strictObject({body:name,quantity:name,value:z.number(),error:z.number().nonnegative(),unit:z.string().trim().min(1).max(32),evidence,reason})

function reference(b:Body){
  const exact=b.id==='haven'
  function bin(value:number,unit:string,step:number):Estimate{
    return exact?{value,unit,error:0}:{value:Math.round(value/step)*step,unit,error:step/2}
  }
  const coarse=(n:number)=>10**Math.floor(Math.log10(Math.max(1,n)))/10
  return {id:b.id,name:b.name,parent:b.parent,radius:bin(b.radius,'m',coarse(b.radius)),distance:bin(b.distance,'m',coarse(b.distance)),
    phase:bin(b.phase,'deg',10),inclination:bin(b.inclination,'deg',5),rotation:bin(b.rotation,'s',coarse(b.rotation)),
    mu:exact?bin(b.mu,'m³/s²',1):null,atmosphere:exact?'airless':null,terrain:null,hazards:null,reserves:null}
}
/** Public priors only. In particular never derive orbital periods or an SOI from a mass. */
export function chart(w:World){
  return {bodies:Object.fromEntries(Object.values(x(w).system.bodies).map(b=>[b.id,reference(b)])),epoch:w.epoch,phaseEpoch:0,
    frame:'Parent-centred inertial, +Z north. Approximate semimajor axis and mean longitude at astronomical T=0. Body-fixed longitude east.',
    units:'SI, angles degrees, 86400 s/day. Error = absolute bin half-width; null = unmeasured. Epoch is astronomical seconds at mission T+0.',
    provenance:'starting chart; compare delivered measurements with compare_surveys',instruments,storage:{records:slots,policy:'replace oldest acknowledged; retransmit by ID'},
    calibration:'reference: +120 s at rated power, half nominal error. Ship tracking uses relay or tracking dish.'}
}
export function summary(w:World,who:Access){
  const s=x(w).survey,scope=w.grants[who.grant].assets
  let count=s.received.length
  if(scope)count=s.received.filter(id=>scope.includes(s.observations[id].asset)).length
  return {received:count,chart:'campaign_catalog geometry',records:'survey_records',comparison:'compare_surveys'}
}
export function report(w:World){
  const s=x(w).survey
  const recoveries=Object.entries(s.cores).map(([id,c])=>({id,body:c.body,serial:c.serial,iceKg:c.ice,oreKg:c.ore,
    receipt:delivered(w,id)?.seq,assay:s.received.find(k=>s.observations[k].sample===id)}))
  return {acquired:Object.keys(s.observations).length,received:s.received.length,recoveries,
    wh:w.metrics.surveyWh??0,choices:s.choices,hypotheses:s.hypotheses}
}
export function delivered(w:World,id:string):Observation|undefined{
  const row=x(w).survey.observations[id]
  if(row?.receivedAt!==undefined)return row as Observation
}
/** Commands can share a timestamp. Follow the completion's flight lineage
 * through any diversion or separation to order preflight evidence exactly. */
export function dispatchFact(w:World,flight:FlightProof){
  const facts=x(w).facts
  let fact=facts[flight.fact-1]
  while(fact.tag!=='course_dispatch')fact=facts[fact.parents[0]-1]
  return fact.id
}
export function localObservation(w:World,id:string,method:string,body?:string){
  const s=x(w).survey
  const keys=s.buffers[id]
  for(let i=(keys?.length??0)-1;i>=0;i--){
    const row=s.observations[keys[i]]
    if(row.method===method&&(!body||row.body===body))return row
  }
}
export function choice(w:World,id:string){
  const c=x(w).survey.choices.find(c=>c.id===id)
  if(!c)fail('CHOICE','Unknown site decision')
  return c
}
export function chosenSite(w:World,body:string,lat:number,lon:number){
  return x(w).survey.choices.findLast(c=>c.body===body&&separation(c,{lat,lon})<=.5*DEG)
}
export function labInUse(w:World,id:string){
  const active=x(w).survey.active[id]
  return !!active&&instruments[active.method].module==='lab'
}
export function drillInUse(w:World,id:string){
  const active=x(w).survey.active[id]
  return !!active&&isCore(active.method)
}
function moduleFor(a:Asset,e:Pick<Exposure,'method'>){
  const m=instruments[e.method].module
  return m==='tracking'&&a.kind==='ship'&&!a.modules.includes('tracking')?'relay':m
}
function ready(w:World,a:Asset,module:string){
  const p=a.flight.plant!
  return a.status==='operational'&&!a.suspended&&!a.power.outage&&a.power.charge>0&&p.powered&&p.bus.payload&&!p.reset&&
    (module==='avionics'||a.modules.includes(module))&&factor(w,a,module)>0&&factor(w,a,'avionics')>0&&
    !a.flight.rig?.parts.some(part=>part.kind===module&&part.failed)
}
function holds(a:Asset,core?:Core){
  return !!core&&a.stock.lots.sample?.items?.some(item=>item.serial===core.serial&&item.condition==='usable')
}
function begin(w:World,who:Access,p:z.infer<typeof observe>){
  const s=x(w).survey,a=asset(w,p.asset),module=moduleFor(a,p),spec=instruments[p.method],b=x(w).system.bodies[p.body]
  if(!b)fail('TARGET','Choose a charted body')
  if(s.active[a.id]||module==='lab'&&researchInUse(w,a.id)||module==='drill'&&w.industry.jobs.some(j=>j.asset===a.id&&j.held&&j.machine==='drill'))
    fail('BUSY','Instrument already reserved')
  if(!ready(w,a,module))fail('INSTRUMENT','Require a powered payload with working '+module)
  if((p.lat===undefined)!==(p.lon===undefined)||isMap(p.method)&&p.lat===undefined)
    fail('FOOTPRINT','Specify both lat and lon for a remote map')
  if(p.recover&&!isCore(p.method)||!!p.sample!==(p.method==='assay'))fail('SAMPLE','Recover only with sample or drill; assay must reference a recovered sample')
  const core=p.sample?s.cores[p.sample]:undefined
  if(p.sample&&(!core||core.body!==b.id||!holds(a,core)))fail('SAMPLE','Require the cited core in this hold')
  if(p.recover&&room(a,'sample')<1)fail('CAPACITY','Require 2 kg uncommitted cargo room')
  const buffer=s.buffers[a.id]??[]
  if(buffer.length===slots&&!buffer.some(id=>delivered(w,id)))fail('STORAGE','Recorder full of unacknowledged exposures')
  const seconds=spec.seconds+(p.calibration==='reference'?120:0),wh=spec.watts*seconds/3600
  if(a.power.charge<=wh)fail('POWER','Insufficient charge for exposure')
  const local=core??subpoint(a.flight,x(w).system.bodies[a.flight.body])
  if(!isMap(p.method)&&p.lat!==undefined&&separation(local,{lat:p.lat,lon:p.lon!})>1e-8)
    fail('FOOTPRINT','A local instrument follows its asset; omit the remote map coordinates')
  const e:Exposure={asset:a.id,body:b.id,method:p.method,calibration:p.calibration,lat:isMap(p.method)?p.lat!:local.lat,lon:isMap(p.method)?p.lon!:local.lon,
    quality:factor(w,a,module),start:w.now,end:tick(w.now+seconds),recover:!!p.recover,sample:p.sample,wh,frames:[],
    fact:record(w,'exposure_started',{actor:who.actor,method:p.method,body:b.id,seconds,wh},a.id,core?[core.fact]:[])}
  a.power.charge-=wh;battery(w,a,wh);stat(w,'surveyWh',wh)
  duty(w,a,module,seconds,0,true)
  const first=frame(w,a,e)
  if(first)e.frames.push(first)
  s.active[a.id]=e
  return {asset:a.id,method:p.method,startedAt:e.start,completeAt:e.end,wh}
}
function middle(e:Exposure){return tick(e.start+(e.end-e.start)/2)}
export function limit(w:World){
  let next=Infinity
  for(const e of Object.values(x(w).survey.active))next=Math.min(next,middle(e)>w.now?middle(e):e.end)
  return next
}
function transmit(w:World,row:Acquisition){
  // This is the full radio payload, not a receipt that triggers a fresh measurement.
  const {fact,receivedAt,seq,...data}=row
  const tag='survey_measurement',n=emit(w,row.asset,tag,data)
  if(n)receive(w,{asset:row.asset,tag,data,measuredAt:w.now},n)
  else w.signals.at(-1)!.bytes=4096 // fixed recorder blocks: the link schedule cannot encode a hidden measurement
}
export function receive(w:World,signal:Signal,seq:number){
  if(signal.tag!=='survey_measurement')return
  const s=x(w).survey,row=s.observations[String(signal.data.id)]
  if(!row||row.asset!==signal.asset||row.receivedAt!==undefined)return
  row.receivedAt=w.now;row.seq=seq;s.received.push(row.id)
  record(w,'survey_delivered',{id:row.id,seq,observedAt:row.observedAt},row.asset,[row.fact])
}
function extract(w:World,a:Asset,e:Exposure,id:string):Core|undefined{
  const d=depositAt(w,e.body,e.lat,e.lon),total=d.ice+d.ore
  if(total<2||room(a,'sample')<1)return
  const ice=2*d.ice/total,ore=2-ice
  put(w,a,'sample',1,'core:'+id,1)
  d.ice-=ice;d.ore-=ore;d.fraction=d.ice/Math.max(1,d.ice+d.ore)
  const serial=a.stock.lots.sample.items!.at(-1)!.serial
  duty(w,a,'drill',0,2)
  const fact=record(w,'core_recovered',{id,serial,ice,ore,cell:d.key},a.id,[e.fact])
  return x(w).survey.cores[id]={body:e.body,lat:e.lat,lon:e.lon,asset:a.id,ice,ore,serial,fact}
}
export function due(w:World){
  const s=x(w).survey
  for(const id in s.active){
    const e=s.active[id],a=w.assets[id],module=moduleFor(a,e)
    if(!ready(w,a,module)||e.sample&&!holds(a,s.cores[e.sample])){
      delete s.active[id];record(w,'exposure_interrupted',{method:e.method},id,[e.fact]);emit(w,id,'survey_interrupted',{method:e.method});continue
    }
    if(w.now!==middle(e)&&w.now!==e.end)continue
    if(e.frames.at(-1)?.at===w.now)continue
    const reading=frame(w,a,e)
    if(reading)e.frames.push(reading)
    if(w.now!==e.end)continue
    delete s.active[id]
    if(e.frames.length!==3){
      record(w,'exposure_missed',{method:e.method},id,[e.fact]);emit(w,id,'survey_missed',{method:e.method,body:e.body,reason:'geometry or range'});continue
    }
    const key=`m_${id}_${s.counts[id]=(s.counts[id]??0)+1}`
    let core=e.sample?s.cores[e.sample]:undefined
    const measured=readings(w,e,core)
    if(e.recover)core=extract(w,a,e,key)
    const {frames,start,end,...details}=e
    const fact=record(w,'survey_acquired',{id:key,method:e.method,body:e.body},id,core?[e.fact,core.fact]:[e.fact])
    // An in situ fix is a finite angular measurement, not the unrounded flight state.
    if(!isMap(e.method)){
      details.lat=Math.round(details.lat*10000)/10000
      details.lon=Math.round(details.lon*10000)/10000
    }
    const row=s.observations[key]={...details,...measured,id:key,startedAt:start,observedAt:end,serial:core?.serial,fact}
    const buffer=s.buffers[id]??=[]
    if(buffer.length===slots)buffer.splice(buffer.findIndex(key=>delivered(w,key)),1)
    buffer.push(key);transmit(w,row)
  }
}
export function sample(w:World,a:Asset){
  const s=x(w).survey,active=s.active[a.id]
  return {capacity:slots,stored:[...s.buffers[a.id]??[]],active:active?{method:active.method,completeAt:active.end}:null}
}

function scoped(w:World,who:Access,id:string){
  const o=delivered(w,id),scope=w.grants[who.grant].assets
  if(o&&(!scope||scope.includes(o.asset)))return o
}
function citations(w:World,who:Access,body:string,ids:string[]){
  if(new Set(ids).size!==ids.length)fail('EVIDENCE','Cite each measurement once')
  return ids.map(id=>{
    const o=scoped(w,who,id)
    if(!o||o.body!==body)fail('EVIDENCE','Require received measurements of this body in scope')
    return o
  })
}
function overlaps(a:Acquisition,p:Location,radius:Estimate){
  return a.footprint.radius>0&&separation(a,p)*(radius.value+radius.error)<=a.footprint.radius
}
function decide(w:World,who:Access,p:z.infer<typeof select>){
  const s=x(w).survey,rows=citations(w,who,p.body,p.evidence),chosen=p.alternatives[p.index]
  if(!chosen)fail('CHOICE','Index the selected alternative from zero')
  const radius=reference(x(w).system.bodies[p.body]).radius,assigned=new Map<string,Location>()
  // A wide footprint may be the only option for a later candidate. Reassign
  // earlier matches when necessary, still using each calibration group once.
  function match(point:Location,seen:Set<string>):boolean{
    for(const row of rows){
      const key=row.correlation
      if(seen.has(key)||!isMap(row.method)||!overlaps(row,point,radius))continue
      seen.add(key)
      const prior=assigned.get(key)
      if(prior&&!match(prior,seen))continue
      assigned.set(key,point)
      return true
    }
    return false
  }
  for(const point of p.alternatives){
    if(p.alternatives.some(other=>other!==point&&separation(point,other)<1e-8))fail('EVIDENCE','Choose distinct candidate locations')
    if(!match(point,new Set()))fail('EVIDENCE','Each alternative needs a distinct measured map footprint')
  }
  const data={...p,...chosen,id:'site'+(s.choices.length+1),time:w.now,actor:who.actor}
  s.choices.push({...data,fact:record(w,'site_chosen',data,undefined,rows.map(o=>o.fact))})
  log(w,'site_chosen',data)
  return {choice:data.id,...chosen,body:p.body,time:w.now,actor:who.actor,evidence:p.evidence,alternatives:p.alternatives}
}
function hypothesis(w:World,who:Access,p:z.infer<typeof hypothesize>){
  const s=x(w).survey,rows=citations(w,who,p.body,p.evidence)
  const data={...p,id:'estimate'+(s.hypotheses.length+1),time:w.now,actor:who.actor,provenance:'authored' as const}
  s.hypotheses.push({...data,fact:record(w,'hypothesis',data,undefined,rows.map(o=>o.fact))})
  log(w,'hypothesis',data)
  return {estimate:data.id,...p,time:w.now,actor:who.actor}
}
const records=z.strictObject({...pageFields,id:name.or(cite).optional(),asset:name.optional(),method:z.enum(methods).optional(),body:name.optional(),
  section:z.enum(['measurements','choices','hypotheses']).default('measurements')})
function query(w:World,who:Access,p:z.infer<typeof records>){
  const s=x(w).survey
  if(p.section!=='measurements'){
    const rows:(Hypothesis|Choice)[]=s[p.section]
    const list=rows.filter(r=>(!p.body||p.body===r.body)&&(!p.id||p.id===r.id)&&r.evidence.every(id=>scoped(w,who,id))&&
      r.evidence.some(id=>(!p.asset||p.asset===s.observations[id].asset)&&(!p.method||p.method===s.observations[id].method)))
    const result=page(list,p)
    return {...result,items:result.items.map(({fact,...o})=>o)}
  }
  const rows:Observation[]=[]
  for(const id of s.received){
    const o=scoped(w,who,id)
    if(o&&(!p.id||p.id===id)&&(!p.asset||p.asset===o.asset)&&(!p.method||p.method===o.method)&&(!p.body||p.body===o.body))rows.push(o)
  }
  const result=page(rows,p)
  return {...result,items:result.items.map(({fact,...o})=>({...o,stale:o.validUntil!==null&&o.validUntil<w.now}))}
}
const compare=z.strictObject({body:name,evidence,alternatives:z.array(z.strictObject(point)).min(1).max(8).optional(),altitudes:z.array(z.number().positive().max(1e12)).min(1).max(8).optional()})
function comparison(w:World,who:Access,p:z.infer<typeof compare>){
  const rows=citations(w,who,p.body,p.evidence).sort((a,b)=>a.seq-b.seq),prior=reference(x(w).system.bodies[p.body])
  const sites=p.alternatives?.map(point=>({...point,measurements:rows.filter(o=>overlaps(o,point,prior.radius)).map(o=>o.id)}))
  const changes=rows.map((row,i)=>{
    const revision:Data={}
    for(const [key,value] of Object.entries(row.values)){
      const priorRow=rows.slice(0,i).findLast(r=>r.values[key]&&r.values[key].unit===value.unit&&
        (r.method===row.method||key==='iceFraction')&&(!row.footprint.radius||overlaps(row,r,prior.radius)))
      if(!priorRow)continue
      const before=priorRow.values[key]
      revision[key]={previous:priorRow.id,correlated:priorRow.correlation===row.correlation,disjoint:Math.abs(before.value-value.value)>before.error+value.error}
    }
    return {id:row.id,values:row.values,validUntil:row.validUntil,correlation:row.correlation,revision}
  })
  const arc=rows.findLast(r=>r.method==='tracking'&&r.values.mu&&r.validUntil!==null&&r.validUntil>=w.now)
  const mu=arc?.values.mu??prior.mu,r=arc?.values.radius??prior.radius
  const circular=p.altitudes?.map(altitude=>{
    if(!mu)return {altitude,speed:null,reason:'no current mass estimate'}
    const speed=Math.sqrt(mu.value/(r.value+altitude))
    const min=Math.sqrt(Math.max(0,mu.value-mu.error)/(r.value+r.error+altitude)),max=Math.sqrt((mu.value+mu.error)/(r.value-r.error+altitude))
    return {altitude,speed,min,max,unit:'m/s',basis:arc?.id??'home reference'}
  })
  return {sites,changes,circular,model:'Two-body circular orbit only, no terrain, drag, transfer or safety check. No fusion of correlated estimates.'}
}
export const tools:Tool[]=[
  tool('observe_target','Acquire one physical exposure. Map methods require lat/lon degrees; other methods follow the instrument. Use recover:true to physically take a core, then assay with sample=measurement ID.',observe,['science','dynamics','fleet','infrastructure'],begin,{remote:'asset'}),
  tool('relay_survey','Transmit an identical stored measurement again. A duplicate never earns evidence or changes its receipt.',z.strictObject({asset:name,id:cite}),['science','fleet'],(w,_,p)=>{
    const s=x(w).survey
    if(!s.buffers[p.asset]?.includes(p.id))fail('MISSING','No such onboard measurement')
    transmit(w,s.observations[p.id]);return {id:p.id}
  },{remote:'asset'}),
  tool('survey_records','Page delivered measurements in receipt order, site decisions or authored hypotheses. Cite measurement id or event seq.',records,[],query,{read:true}),
  tool('compare_surveys','Compare measured footprints and revisions or circular speed bounds at altitudes in m. Not a flight or safety solver.',compare,[],comparison,{read:true}),
  tool('estimate_body','Record an authored estimate with absolute uncertainty and citations. This does not calibrate instruments or change the chart.',hypothesize,['science','planner','dynamics'],hypothesis),
  tool('choose_site','Commit an evidence-backed site decision. Each body-fixed alternative (degrees) needs its own delivered map. Index from zero.',select,['science','dynamics','planner','infrastructure'],decide),
]

/** Restricted witness helper. A second selection can reuse the same measured alternatives. */
export function chooseSites(d:Desk,asset:string,body:string,sites:Location[],index:number){
  const rows=()=>d.query('survey_records',{asset,body,method:'radar',limit:100}).items as Observation[]
  const observed=rows(),evidence:string[]=[]
  for(const p of sites){
    const matches=(r:Observation)=>r.lat===p.lat&&r.lon===p.lon
    let r=observed.findLast(matches)
    if(!r){
      d.issue('observe_target',{asset,body,method:'radar',...p})
      d.wait(d.now()+instruments.radar.seconds+(asset==='home'?0:60))
      r=rows().findLast(matches)
    }
    if(!r)throw new Error('No radar return for requested candidate')
    evidence.push(r.id)
  }
  const decision=d.issue('choose_site',{body,alternatives:sites,index,evidence,reason:'Compare measured relief and slope across distinct sites before committing the landing ellipse.'})
  if(typeof decision.choice!=='string')throw Error('No confirmed decision for the selected site')
  return {id:decision.choice,body,...sites[index],evidence,alternatives:sites,time:d.now()}
}
