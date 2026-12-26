import { z } from 'zod'
import { computerOnline } from '../../sim/plant.ts'
import { Rejection } from '../model.ts'
import { DAY, asset, emit, executeTool, fail, log, name, tick, tool,
  type Access, type Asset, type Data, type Grant, type Signal, type Tool, type World } from '../endurance/core.ts'
import { free, quantity } from '../endurance/custody.ts'
import { validate } from '../endurance/custody-ledger.ts'
import { permitted, registry } from '../endurance/engine.ts'
import { battery, factor, maintenanceInput } from '../endurance/reliability.ts'
import { addAsset, connect } from '../endurance/world.ts'
import { breach, calendar, page, pageFields, reason, record, x, type Challenge } from './core.ts'
import { charge } from './finance.ts'
import { interlock } from './bridge.ts'
import { localObservation } from './survey.ts'

// A service program has a single statically addressed output. The local clock,
// sampled input, outstanding operation and its receipt are persistent registers.
// No event handler can synchronously fire another program.
const count=z.int().min(1).max(256),amount=z.number().positive(),minimum=z.number().nonnegative()
const goods={resource:name,amount}
const action=z.discriminatedUnion('op',[
  z.strictObject({op:z.literal('transfer'),to:name,...goods}),
  z.strictObject({op:z.literal('reserve'),...goods,seconds:z.number().min(1).max(30*DAY)}),
  z.strictObject({op:z.literal('inspect'),target:name,part:name}),
  z.strictObject({op:z.literal('maintain'),target:name,part:name,work:z.enum(['service','repair','replace','overhaul','retest'])}),
  z.strictObject({op:z.literal('isolate'),reason}),
  z.strictObject({op:z.literal('scrub')}),
])
const sensor=z.discriminatedUnion('channel',[
  z.strictObject({channel:z.literal('free'),resource:name}),
  z.strictObject({channel:z.literal('condition'),part:name}),
  z.strictObject({channel:z.literal('charge')}),
  z.strictObject({channel:z.literal('correctable')}),
  z.strictObject({channel:z.literal('density'),body:name}),
])
const identity={asset:name,controller:name,version:z.int().positive()}
const program=z.strictObject({...identity,recipients:z.array(name).max(8),action,minimum,
  at:calendar.optional(),until:calendar,interval:z.number().min(30).max(30*DAY),
  sensor,sampleEvery:z.number().min(1).max(30*DAY),maxAge:calendar,comparison:z.enum(['at_least','at_most']),threshold:z.number(),
  reset:z.enum(['resume','halt']),failure:z.enum(['retry','halt']),emergency:z.boolean().optional(),
  cycles:z.int().min(1).max(4096),dispatches:count,budget:z.int().nonnegative().max(256),trials:z.int().min(1).max(8)})
type Program=z.infer<typeof program>
type Action=Program['action']
interface Reading {at:number;value:number|null;readAt?:number;source?:string;error?:number;validUntil?:number|null}
interface Request {id:string;fact:number;trial:boolean;input:Reading}
interface Controller {
  terms:Program;owner:Access;installed:number;state:'running'|'disabled'|'expired'|'halted'|'exhausted'|'replaced'
  next:number;cycles:number;spent:number;boots:number;brownouts:number;interrupted:boolean
  input?:Reading;pending?:Request;last?:string;fact:number;accepted:number;production:number
  trials:number[];qualified?:number;staleRefused?:number;lastUsed?:number;reused?:number
}

// SI limits except payload in kg, uncertainty in m and relative engine output
// in [0,1]. Unknown is never a permissive zero, even for an airless destination.
const routeIdentity={asset:name,route:name,policy:name}
const envelope=z.strictObject({...routeIdentity,from:name.optional(),until:calendar,
  trials:z.int().min(2).max(10),attempts:z.int().min(2).max(20),dispatches:z.int().min(1).max(1024),
  minKg:minimum,maxKg:amount,maxWind:minimum,maxError:minimum,minHealth:z.number().min(0).max(1),minReserve:minimum})
type Envelope=z.infer<typeof envelope>
export interface RouteReading {
  from?:string;configuration:string;environment:string;payloadKg:number;crosswind:number;uncertainty:number;health:number;reserve:number
}
interface Certificate {
  terms:Envelope;version:number;owner:Access;fact:number;authority:number;engine?:string;configuration?:string;environment?:string
  trials:{flight:number;receipt:string;fact:number;reading:RouteReading}[];attempts:number;dispatches:number
  approved?:number;withdrawn?:{at:number;reason:string};active?:number
}
interface Flight {key:string;trial:boolean;at:number;reading:RouteReading}
interface Notice {asset:string;seq:number;measuredAt:number;receivedAt:number;data:Data}
interface State {
  controllers:Record<string,Controller>;certificates:Record<string,Certificate>;flights:Record<number,Flight>
  received:Record<string,Notice[]>;diagnosis?:{fact:number;at:number;version:number;actor:string}
}
export function init():State {return {controllers:{},certificates:{},flights:{},received:{}}}
const service=(w:World)=>x(w).automation
const principal=({actor,role,grant}:Access):Access=>({actor,role,grant})
const leader=(who:Access)=>who.role==='solo'||who.role==='director'
function scope(w:World,who:Access,ids:string[]) {
  const g='assets' in who?who as Grant:w.grants[who.grant]
  if(g?.assets&&ids.some(id=>!g.assets!.includes(id)))fail('FORBIDDEN','Outside controller mandate')
}
const slot=(asset:string,id:string)=>`${asset}:${id}`
const key=(p:Pick<Program,'asset'|'controller'>)=>slot(p.asset,p.controller)

/** A separate, delivered-only index. No local counters, flight IDs or private
 * causal fact numbers are used as public page keys. Preserve the installation,
 * first incident and certificate alongside the recent decision ring. */
export function receive(w:World,s:Signal,seq:number) {
  if(s.tag!=='automation')return
  const data=s.data,channel=data.controller?'service':'route'
  const id=[s.asset,channel,data.controller??data.route,data.version].join(':')
  const list=service(w).received[id]??=[]
  if(list.at(-1)?.seq===seq)return
  list.push({asset:s.asset,seq,measuredAt:s.measuredAt,receivedAt:w.now,data})
  if(list.length>64){
    const pinned=new Set(['installed','authorized','qualified','reset','refused','withdrawn','stale'])
    const first=list.findIndex(n=>!pinned.delete(String(n.data.event)))
    list.splice(first,1)
  }
}
function publish(w:World,id:string,data:Data) {
  const seq=emit(w,id,'automation',data)
  if(seq)receive(w,{tag:'automation',asset:id,measuredAt:w.now,data},seq)
}
function status(c:Controller) {
  const p=c.terms
  return {controller:p.controller,version:p.version,owner:c.owner.actor,role:c.owner.role,state:c.state,
    next:c.state==='running'?c.next:null,until:p.until,cycles:c.cycles,spent:c.spent,pending:c.pending?.id,
    accepted:c.accepted,trials:c.trials.length,qualified:c.qualified,production:c.production}
}
function notice(w:World,c:Controller,event:string,details:Data={},parents:number[]=[]) {
  const data={...status(c),event,...details}
  c.fact=record(w,'controller_'+event,data,c.terms.asset,c.fact?[c.fact,...parents.filter(n=>n!==c.fact)]:parents)
  c.last=event
  publish(w,c.terms.asset,data)
  return c.fact
}
function routeNotice(w:World,c:Certificate,event:string,details:Data={}) {
  const p=c.terms
  publish(w,p.asset,{event,route:p.route,from:p.from,policy:p.policy,version:c.version,owner:c.owner.actor,
    until:p.until,attempts:c.attempts,trials:c.trials.length,dispatches:c.dispatches,approved:c.approved,withdrawn:c.withdrawn,...details})
}

function output(w:World,a:Action) {
  const names={transfer:'transfer_resources',reserve:'reserve_resources',inspect:'inspect_equipment',maintain:'maintain_equipment',isolate:'suspend',scrub:'scrub_memory'}
  const t=registry(w).get(names[a.op])
  if(!t||t.read||t.remote!=='asset')fail('SCOPE','Unavailable local operation')
  return t
}
function admit(w:World,owner:Access,p:Program) {
  const a=p.action,t=output(w,a)
  if(!permitted(owner.role,t))fail('FORBIDDEN','Operation outside installing role')
  scope(w,owner,[p.asset,...p.recipients])
  const recipient='to' in a?a.to:'target' in a?a.target:p.asset
  if(recipient!==p.asset&&!p.recipients.includes(recipient))fail('SCOPE','Action requires an explicit recipient')
  if(p.emergency&&a.op!=='reserve'&&a.op!=='isolate')fail('SCOPE','Emergency priority only permits isolation or a local safety hold')
  if(p.minimum&&(a.op==='isolate'||a.op==='inspect'||a.op==='scrub'))fail('TERMS','This operation does not draw stock')
  if('resource' in a){validate(a.resource,a.amount);validate(a.resource,p.minimum,true)}
  if(p.sensor.channel==='free')validate(p.sensor.resource,0,true)
  if(p.trials>p.dispatches||p.dispatches>p.cycles)fail('TERMS','Trials require available dispatches and evaluation cycles')
  return t
}
export function cost(_w:World,label:string,p:Data){return label==='install_controller'?Number(p.budget):0}
function install(w:World,who:Access,p:Program,inherited=false) {
  const s=service(w),k=key(p),prior=s.controllers[k],a=asset(w,p.asset)
  const next=tick(p.at??w.now)
  if(!computerOnline(a)||a.suspended||a.status!=='operational'||!factor(w,a,'avionics'))fail('OFFLINE','Controller unavailable')
  if(next<w.now||next>=tick(p.until))fail('SCHEDULE','Require an unexpired first cycle on receipt')
  if(p.version!==(prior?.terms.version??0)+1)fail('VERSION','Expected the next consecutive local version')
  if(prior){
    if(!leader(who)&&who.role!==prior.owner.role)fail('FORBIDDEN','Replacement requires the responsible desk')
    if(prior.pending)fail('PENDING','Settle the outstanding operation before replacing the program')
  }else if(Object.values(s.controllers).filter(c=>c.terms.asset===p.asset).length>=8)fail('MEMORY','Eight local service slots already allocated')
  admit(w,who,p)
  // Prepaid dispatch vouchers: automatic actions never gain a treasury key.
  if(!inherited&&p.budget)charge(w,p.budget,`Controller ${p.asset}/${p.controller} v${p.version}`)
  if(prior){prior.state='replaced';notice(w,prior,'replaced',{successor:p.version})}
  const c:Controller={terms:p,owner:principal(who),installed:w.now,state:'running',next,cycles:0,spent:0,
    boots:a.flight.plant!.boots,brownouts:a.power.brownouts,interrupted:false,fact:0,accepted:0,production:0,trials:[]}
  s.controllers[k]=c
  notice(w,c,'installed',{terms:p,prepaid:p.budget},prior?[prior.fact]:[])
  return status(c)
}
function disable(w:World,who:Access,p:z.infer<typeof stop>) {
  const c=service(w).controllers[key(p)]
  if(!c||c.terms.version!==p.version)fail('VERSION','No matching local installation')
  if(!leader(who)&&who.role!=='safety'&&who.role!==c.owner.role)fail('FORBIDDEN','Not the responsible desk')
  c.state='disabled';notice(w,c,'disabled',{actor:who.actor,reason:p.reason})
  return status(c)
}
function sampleInput(w:World,a:Asset,s:Program['sensor']):Reading {
  if(s.channel==='density'){
    const row=localObservation(w,a.id,'profile',s.body),density=row?.values.density
    return {at:row?.observedAt??w.now,readAt:w.now,source:row?.id,value:density?.value??null,error:density?.error,validUntil:row?.validUntil}
  }
  if(s.channel==='correctable'){
    const p=a.flight.plant!
    return {at:w.now,value:a.kind==='ship'&&!p.faults.memory?p.memoryErrors:null}
  }
  const value=s.channel==='free'?free(w,a,s.resource):s.channel==='charge'?a.power.charge:
    Object.hasOwn(w.reliability.parts[a.id],s.part)?factor(w,a,s.part):null
  return {at:w.now,value}
}
function dispatch(w:World,c:Controller,a:Asset) {
  const p=c.terms,op=p.action,t=admit(w,c.owner,p)
  const input='resource' in op?{resource:op.resource,count:op.amount}:op.op==='maintain'?maintenanceInput(op.part,op.work):undefined
  if(input&&free(w,a,input.resource)-input.count<p.minimum-1e-9)fail('RESERVE',`Insufficient free ${input.resource} after protected margin`)
  let args:Data={asset:a.id}
  switch(op.op){
    case 'reserve':args={...args,resource:op.resource,amount:op.amount,expires:Math.min(tick(p.until),tick(w.now+op.seconds))};break
    case 'transfer':args={...args,resource:op.resource,amount:op.amount,to:op.to};break
    case 'inspect':args={...args,target:op.target,part:op.part};break
    case 'maintain':args={...args,target:op.target,part:op.part,action:op.work};break
    case 'isolate':args.reason=op.reason;break
    case 'scrub':break
  }
  interlock(w,t.name,args)
  const result=executeTool(t,w,c.owner,args)
  return String(result.transfer??result.job??result.claim??`${p.controller}:${p.version}:${c.spent}`)
}
function settle(w:World,c:Controller) {
  const request=c.pending!,op=c.terms.action
  let ok=true,detail:Data={}
  if(op.op==='transfer'){
    const line=w.custody.transfers[request.id]
    if(line.state==='active')return
    ok=line.state==='complete'&&line.delivered===op.amount
    detail={amount:line.delivered,to:line.to,resource:line.resource,ended:line.ended,reason:line.reason}
  }else if(op.op==='maintain'||op.op==='inspect'){
    if(w.reliability.jobs[op.target]?.id===request.id)return
    const test=w.reliability.parts[op.target][op.part]?.history.findLast(h=>h.job===request.id)
    ok=test?.passed===true
    detail={part:op.part,target:op.target,ended:test?.time}
  }
  delete c.pending
  if(!ok){
    if(c.state==='running'&&c.terms.failure==='halt')c.state='halted'
    notice(w,c,'interrupted',{request:request.id,...detail});return
  }
  c.accepted++
  if(!request.trial)c.production++
  const fact=notice(w,c,'completed',{request:request.id,trial:request.trial,input:request.input,...detail},[request.fact])
  if(request.trial&&c.state==='running'&&w.now<tick(c.terms.until)){
    c.trials.push(fact)
    if(c.trials.length===c.terms.trials){c.qualified=w.now;notice(w,c,'qualified',{action:c.terms.action},c.trials.slice(0,-1))}
  }
}
function stopped(w:World,c:Controller) {
  if(c.state!=='running')return true
  if(tick(c.terms.until)<=w.now){c.state='expired';notice(w,c,'expired');return true}
  const cap=c.spent>=c.terms.dispatches?'dispatches':c.spent>=c.terms.budget?'budget':c.cycles>=c.terms.cycles?'cycles':null
  if(cap&&!c.pending){c.state='exhausted';notice(w,c,'exhausted',{limit:cap});return true}
  return false
}
function cycle(w:World,c:Controller) {
  const p=c.terms,a=w.assets[p.asset]
  const online=computerOnline(a)&&!a.suspended&&a.status==='operational'&&!!factor(w,a,'avionics')
  if((!online||a.flight.plant!.boots!==c.boots||a.power.brownouts!==c.brownouts)&&!c.interrupted){
    c.interrupted=true
    if(p.reset==='halt'&&c.state==='running')c.state='halted'
    notice(w,c,'reset',{policy:p.reset})
  }
  if(online&&c.interrupted){
    c.interrupted=false;c.boots=a.flight.plant!.boots;c.brownouts=a.power.brownouts
    notice(w,c,'recovered')
  }
  if(online&&c.pending)settle(w,c)
  if(stopped(w,c)||!online||c.pending||c.next>w.now)return
  // A blocked controller does not keep waking the calendar. On recovery
  // discard missed slots rather than replaying a backlog or shifting phase.
  const period=Math.round(p.interval*1e6)
  if(c.next<w.now){
    const slots=Math.ceil(Math.round((w.now-c.next)*1e6)/period)
    c.next=tick(c.next+slots*period/1e6)
    if(c.next>w.now)return
  }
  c.next=tick(w.now+period/1e6)
  c.cycles++
  if(!c.input||w.now>=tick((c.input.readAt??c.input.at)+p.sampleEvery))c.input=sampleInput(w,a,p.sensor)
  const input=c.input,stale=w.now>Math.min(tick(input.at+p.maxAge),input.validUntil??Infinity)
  if(input.value===null||stale){
    if(p.failure==='halt')c.state='halted'
    if(stale)c.staleRefused=w.now
    const event=stale?'stale':'unknown'
    if(c.last!==event)notice(w,c,event,{input,maxAge:p.maxAge})
  }else if(p.comparison==='at_least'?input.value<p.threshold:input.value>p.threshold){
    if(c.last!=='waiting')notice(w,c,'waiting',{input,threshold:p.threshold})
  }else{
    c.spent++
    try {
      const id=dispatch(w,c,a),trial=c.qualified===undefined
      if(c.lastUsed===input.at)c.reused=w.now
      c.lastUsed=input.at
      c.pending={id,fact:0,trial,input}
      c.pending.fact=notice(w,c,'dispatched',{request:id,trial,input,age:tick(w.now-input.at),action:p.action})
      settle(w,c)
    }catch(error){
      if(!(error instanceof Rejection))throw error
      if(p.failure==='halt')c.state='halted'
      notice(w,c,'refused',{input,code:error.code,reason:error.message})
    }
  }
  stopped(w,c)
}
function run(w:World,emergency:boolean) {
  const controllers=service(w).controllers
  // Record insertion order is the accepted installation order. Replacement
  // retains its original slot, so it cannot jump other pending commitments.
  for(const id in controllers){
    const c=controllers[id]
    const watch=c.state==='running'||c.pending||c.state==='exhausted'&&w.now<c.terms.until
    if(watch&&(c.terms.action.op==='isolate'||!!c.terms.emergency)===emergency)cycle(w,c)
  }
}
export function safety(w:World){run(w,true)}
export function due(w:World){
  run(w,false)
  for(const k in service(w).certificates){
    const c=service(w).certificates[k],id=c.terms.asset
    if(c.withdrawn)continue
    if(w.now>=tick(c.terms.until))invalidate(w,c,'authority expired')
    else if(c.engine!==undefined){
      if(w.reliability.parts[id]?.engine?.serial!==c.engine)invalidate(w,c,'engine exchanged')
      else if(!w.reliability.jobs[id]&&hardware(w,w.assets[id])<c.terms.minHealth)invalidate(w,c,'equipment below health limit')
    }
  }
}
export function limit(w:World) {
  const s=service(w)
  let t=Infinity
  for(const k in s.controllers){
    const c=s.controllers[k]
    if(c.state==='running')t=Math.min(t,c.interrupted||c.pending?Infinity:c.next,tick(c.terms.until))
  }
  for(const k in s.certificates){
    const c=s.certificates[k]
    if(!c.withdrawn)t=Math.min(t,tick(c.terms.until))
  }
  return t<=w.now?tick(w.now+.000001):t
}

function invalidate(w:World,c:Certificate,reason:string) {
  if(c.withdrawn)return
  c.withdrawn={at:w.now,reason}
  c.fact=record(w,'route_withdrawn',{reason,route:c.terms.route,version:c.version},c.terms.asset,[c.fact])
  routeNotice(w,c,'withdrawn')
}
export function withdraw(w:World,id:string,reason:string) {
  for(const c of Object.values(service(w).certificates))if(c.terms.asset===id)invalidate(w,c,reason)
}
function authorize(w:World,who:Access,p:Envelope) {
  scope(w,who,p.from?[p.asset,p.route,p.from]:[p.asset,p.route])
  const a=asset(w,p.asset),s=service(w),k=slot(p.asset,p.route),prior=s.certificates[k]
  if(!computerOnline(a)||a.kind!=='ship'||a.suspended||a.status!=='operational')fail('OFFLINE','No available flight computer')
  if(p.from===p.route||p.asset===p.route||p.asset===p.from||p.minKg>p.maxKg||p.trials>p.attempts||tick(p.until)<=w.now)fail('TERMS','Require distinct endpoints, valid trial limits and unexpired inclusive bounds')
  // A timed uplink can execute before due() records expiry at this same tick.
  const renewed=prior&&!prior.withdrawn&&prior.approved!==undefined&&w.now<tick(prior.terms.until)&&
    Object.keys(p).every(k=>k==='until'||k==='dispatches'||p[k as keyof Envelope]===prior.terms[k as keyof Envelope])&&prior.terms.from===p.from
  if(prior?.active)fail('ACTIVE','Finish the active flight before changing its terms')
  if(!prior&&Object.values(s.certificates).filter(c=>c.terms.asset===p.asset).length>=16)fail('MEMORY','Sixteen route slots already allocated')
  if(prior&&!renewed)invalidate(w,prior,'authorization superseded')
  const version=(prior?.version??0)+1,owner=principal(who)
  const fact=record(w,'route_authorized',{terms:p,version,owner,renewed:!!renewed},p.asset,prior?[prior.fact]:[])
  const c:Certificate=renewed?{...prior,terms:p,owner,version,fact,authority:fact,dispatches:0}:
    {terms:p,owner,version,fact,authority:fact,trials:[],attempts:0,dispatches:0}
  s.certificates[k]=c
  routeNotice(w,c,'authorized',{terms:p,renewed:!!renewed})
  return {route:p.route,version,renewed:!!renewed,approved:c.approved}
}
function outside(c:Certificate,r:RouteReading) {
  const p=c.terms
  if(!r||!r.configuration||!r.environment||![r.payloadKg,r.crosswind,r.uncertainty,r.health,r.reserve].every(Number.isFinite))return 'unknown critical measurement'
  if(p.from!==undefined&&p.from!==r.from)return 'different origin'
  if(c.configuration!==undefined&&c.configuration!==r.configuration)return 'configuration changed'
  if(c.environment!==undefined&&c.environment!==r.environment)return 'environment revision changed'
  if(r.payloadKg<p.minKg||r.payloadKg>p.maxKg)return 'payload outside envelope'
  if(Math.abs(r.crosswind)>p.maxWind)return 'crosswind outside envelope'
  if(r.uncertainty<0||r.uncertainty>p.maxError)return 'navigation uncertainty outside envelope'
  if(r.health<=0||r.health>1||r.health<p.minHealth)return 'engine below health limit'
  if(r.reserve<p.minReserve)return 'insufficient reserve'
}
function hardware(w:World,a:Asset){
  return Math.min(factor(w,a,'engine'),factor(w,a,'avionics'),factor(w,a,'tank'),factor(w,a,'port'),factor(w,a,'seal'))
}
function eligible(w:World,c:Certificate|undefined,policy:string,r:RouteReading) {
  if(!c||c.withdrawn||c.active||c.terms.policy!==policy||w.now>=tick(c.terms.until))return false
  const p=c.terms,a=w.assets[p.asset]
  if(!computerOnline(a)||a.suspended||a.status!=='operational'||w.reliability.jobs[p.asset])return false
  const health=hardware(w,a)
  if(!health||health<p.minHealth)return false
  if(c.engine!==undefined&&c.engine!==w.reliability.parts[p.asset]?.engine?.serial)return false
  return !outside(c,r)&&(c.approved!==undefined?c.dispatches<p.dispatches:c.attempts<p.attempts)
}
// Physical preflight records a changed configuration even if it prevents
// loading. Readiness queries below are passive and cannot withdraw anything.
export function authorized(w:World,id:string,route:string,policy:string,r:RouteReading) {
  const c=service(w).certificates[slot(id,route)]
  if(c?.configuration&&!c.withdrawn&&c.terms.policy===policy&&r&&(!c.terms.from||c.terms.from===r.from)){
    if(r.configuration&&r.configuration!==c.configuration)invalidate(w,c,'configuration changed')
    else if(r.environment&&r.environment!==c.environment)invalidate(w,c,'environment revision changed')
    else if(r.health<c.terms.minHealth)invalidate(w,c,'engine below health limit')
  }
  return eligible(w,c,policy,r)
}
export function ready(w:World,id:string,route:string,policy:string,r:RouteReading) {
  const c=service(w).certificates[slot(id,route)]
  return c?.approved!==undefined&&eligible(w,c,policy,r)
}
/** Called only by physical dispatch, never by a participant-supplied reading. */
export function beginRoute(w:World,id:string,route:string,policy:string,r:RouteReading) {
  const s=service(w),key=slot(id,route),c=s.certificates[key]
  if(!authorized(w,id,route,policy,r))fail('QUALIFICATION','No current test or production authority within this envelope')
  c.configuration??=r.configuration;c.environment??=r.environment;c.engine??=w.reliability.parts[id].engine?.serial
  const trial=c.approved===undefined
  if(trial)c.attempts++;else c.dispatches++
  const fact=record(w,'route_dispatch',{route,policy,trial,version:c.version,reading:r,authority:c.authority},id,[c.fact])
  s.flights[fact]={key,at:w.now,trial,reading:{...r}};c.active=fact
  routeNotice(w,c,'departure',{trial,reading:r})
  return fact
}
/** The physical flight loop cuts its actuators on false. Withdrawal affects
 * further outputs, never the already integrated trajectory or the paid load. */
export function guardRoute(w:World,id:number,r:RouteReading) {
  const s=service(w),flight=s.flights[id],c=flight&&s.certificates[flight.key]
  if(!c||c.active!==id||c.withdrawn)return false
  const reason=w.now>=tick(c.terms.until)?'authority expired':outside(c,r)
  if(!reason)return true
  invalidate(w,c,reason);return false
}
export function finishRoute(w:World,id:number,success:boolean,physicalFact:number) {
  const s=service(w),f=s.flights[id],c=f&&s.certificates[f.key]
  if(!c||c.active!==id)fail('EVIDENCE','No outstanding flight for this acceptance')
  const p=c.terms,e=x(w).facts[physicalFact-1]
  if(!e||e.id<=id||e.asset!==p.asset||e.data.authorization!==id||e.data.route!==p.route||!e.parents.includes(id))fail('EVIDENCE','Unrelated acceptance record')
  let varied=false
  if(success){
    const d=e.data,line=w.custody.transfers[String(d.receipt)],proof=x(w).flight.history.findLast(v=>v.fact===d.flight)
    const base=p.from??f.reading.from
    if(e.tag!=='shuttle_accepted'||!(d.from===base&&d.to===p.route||d.to===base&&d.from===p.route)||
      !line||line.asset!==p.asset||line.to!==d.to||line.state!=='complete'||line.delivered!==d.kg||d.kg!==f.reading.payloadKg||
      !proof||!proof.ok||proof.asset!==p.asset||proof.mode!=='land'||proof.authorization!==id||proof.start<f.at||proof.end<=proof.start||line.started<proof.end||
      !e.parents.includes(proof.fact)||c.trials.some(t=>t.flight===proof.fact||t.receipt===line.id))fail('EVIDENCE','Require unique physical flight and complete unloading')
    const r=f.reading
    varied=c.trials.every(t=>t.reading.payloadKg!==r.payloadKg||t.reading.crosswind!==r.crosswind||t.reading.uncertainty!==r.uncertainty)
    if(f.trial&&varied&&!c.withdrawn&&w.now<tick(p.until))c.trials.push({flight:proof.fact,receipt:line.id,fact:physicalFact,reading:r})
  }
  delete c.active;delete s.flights[id]
  c.fact=record(w,'route_acceptance',{success,trial:f.trial,varied,route:p.route,version:c.version},p.asset,[physicalFact])
  routeNotice(w,c,success?'accepted':'interrupted',{trial:f.trial,varied})
  if(!c.withdrawn&&c.approved===undefined&&c.trials.length===p.trials){
    c.approved=w.now
    c.fact=record(w,'route_qualified',{terms:p,version:c.version},p.asset,c.trials.map(t=>t.fact))
    routeNotice(w,c,'qualified',{terms:p})
  }
}

export function sample(w:World,a:Asset) {
  const s=service(w)
  const controllers=[],routes=[]
  for(const k in s.controllers){
    const c=s.controllers[k]
    if(c.terms.asset===a.id)controllers.push({...status(c),last:c.last,input:c.input})
  }
  for(const k in s.certificates){
    const c=s.certificates[k]
    if(c.terms.asset===a.id)routes.push({route:c.terms.route,policy:c.terms.policy,version:c.version,
      until:c.terms.until,trials:c.trials.length,approved:c.approved,withdrawn:c.withdrawn,dispatches:c.dispatches})
  }
  return {controllers,routes}
}
function visible(w:World,who:Access) {
  const allowed=w.grants[who.grant]?.assets
  return Object.values(service(w).received).filter(list=>!allowed||allowed.includes(list[0].asset))
}
export function summary(w:World,who:Access) {
  const rows=visible(w,who)
  return {receivedVersions:rows.length,inspect:'query_automation',priority:'committed work, automatic safety, manual queue, ordinary slots in installation order'}
}
export function report(w:World) {
  const s=service(w)
  return {controllers:Object.values(s.controllers).map(c=>({asset:c.terms.asset,...status(c),last:c.last,reused:c.reused,staleRefused:c.staleRefused})),
    certificates:Object.values(s.certificates).map(c=>({asset:c.terms.asset,route:c.terms.route,version:c.version,policy:c.terms.policy,
      trials:c.trials.length,attempts:c.attempts,dispatches:c.dispatches,approved:c.approved,withdrawn:c.withdrawn})),diagnosis:s.diagnosis}
}
const stop=z.strictObject({...identity,reason})
const inspection=z.strictObject({...pageFields,asset:name.optional(),controller:name.optional(),version:z.int().positive().optional(),route:name.optional()})
const diagnosis=z.strictObject({...identity,condition:z.enum(['reused_inventory','late_receipt','offline','reserve']),
  evidence:z.tuple([z.int().positive(),z.int().positive()]),reason})
function diagnose(w:World,who:Access,p:z.infer<typeof diagnosis>) {
  scope(w,who,[p.asset])
  const list=service(w).received[[p.asset,'service',p.controller,p.version].join(':')]??[]
  const [first,second]=p.evidence.map(seq=>list.find(n=>n.seq===seq))
  if(!first||!second||first.seq===second.seq)fail('EVIDENCE','Cite two distinct received records of this version')
  const a=first.data,b=second.data,r=a.input as Reading|undefined,q=b.input as Reading|undefined
  const supported=p.condition==='reused_inventory'&&a.event==='completed'&&b.event==='completed'&&a.request!==b.request&&
    a.resource===b.resource&&a.resource!==undefined&&r&&q&&r.at===q.at&&r.value===q.value&&first.measuredAt!==second.measuredAt
  log(w,'controller_diagnosis',{...p,actor:who.actor},{asset:p.asset})
  if(supported&&p.asset==='depot'&&p.controller==='supply'&&p.version===1){
    const fact=record(w,'controller_diagnosis',{...p,actor:who.actor},p.asset)
    service(w).diagnosis={fact,at:w.now,version:p.version,actor:who.actor}
  }
  return {recorded:p.evidence}
}
const serviceRoles=['logistics','engineering','safety'] as const
export const tools:Tool[]=[
  tool('scrub_memory','Correct 1–3 accumulated bit errors in powered standby avionics (0.2 Wh/error). A parity trap needs an actual reset and breaker recovery.',
    z.strictObject({asset:name}),['engineering','fleet','safety'],(w,_,p)=>{
      const a=asset(w,p.asset),f=a.flight,b=f.plant!,errors=b.memoryErrors,wh=.2*errors
      if(a.kind!=='ship'||!computerOnline(a)||!factor(w,a,'avionics')||f.status!=='landed'||!a.links.length||!a.links.some(id=>w.assets[id].kind==='site'))
        fail('STANDBY','Require powered avionics at a surface berth')
      if(b.faults.memory||!errors||errors>=4)fail('ECC','Require one to three correctable errors before a parity trap')
      if(a.power.charge<=wh)fail('POWER','Insufficient charge for the memory pass')
      a.power.charge-=wh;battery(w,a,wh);b.memoryErrors=0
      const result={errors,wh,dose:f.precision!.radiationDose}
      record(w,'corrected_memory',result,a.id);emit(w,a.id,'corrected_memory',result)
      return result
    },{remote:'asset'}),
  tool('install_controller','Review and upload one local service rule. First version 1; replace with next version. Absolute T+ seconds, inclusive maxAge; budget prepaid at one unit per attempted action. minimum is additional free stock after each draw.',
    program,[...serviceRoles],(w,who,p)=>install(w,who,p),{remote:'asset',review:true}),
  tool('disable_controller','Disable one local version on receipt. Already accepted physical work and charges stand.',
    stop,[...serviceRoles],disable,{remote:'asset'}),
  tool('query_automation','Delivered service and route records only. Latest 64 records per version including pinned incidents, by receipt sequence. Input time and measuredAt are T+ s; compare with receivedAt.',
    inspection,[],(w,who,p)=>{
      const rows=visible(w,who).flat().filter(n=>(!p.asset||p.asset===n.asset)&&(!p.controller||p.controller===n.data.controller)&&
        (!p.version||p.version===n.data.version)&&(!p.route||p.route===n.data.route)).sort((a,b)=>a.seq-b.seq)
      return page(rows,p)
    },{read:true}),
  tool('report_automation_fault','Identify a version and triggering condition. Cite two distinct query_automation receipt sequences. This records a diagnosis, not a disable order.',
    diagnosis,[...serviceRoles],diagnose),
  tool('authorize_route','Review bounded supervised shuttle trials, then production on varied physical acceptance. route is the opposite pad, from the base. Limits inclusive: kg, absolute wind m/s, uncertainty m, health fraction and remaining delta-v m/s. Expiry exclusive.',
    envelope,['fleet','dynamics'],authorize,{remote:'asset',review:true}),
  tool('revoke_route','Revoke one current flight qualification or test authorization on receipt. This does not reverse a flight.',
    z.strictObject({...routeIdentity,version:z.int().positive(),reason}),['safety','fleet','dynamics'],(w,who,p)=>{
      const c=service(w).certificates[slot(p.asset,p.route)]
      if(!c||c.version!==p.version||c.terms.policy!==p.policy)fail('VERSION','No matching authorization')
      invalidate(w,c,who.actor+': '+p.reason)
      return {route:p.route,version:c.version,withdrawn:c.withdrawn}
    },{remote:'asset'}),
]

const inherited:Program={
  asset:'depot',controller:'supply',version:1,recipients:['works'],action:{op:'transfer',resource:'metal',amount:10,to:'works'},
  minimum:0,at:60,until:30*DAY,interval:1800,sensor:{channel:'free',resource:'metal'},sampleEvery:DAY,maxAge:DAY,
  comparison:'at_least',threshold:40,reset:'resume',failure:'halt',cycles:20,dispatches:12,budget:12,trials:1,
}
export const automationAccident:Challenge={
  title:'The Automation Accident',days:30,
  brief:'Audit the inherited metal feed at depot. Never go below 20 kg. Contain the unsafe version and explain repeated dispatch from two received completion records. Qualify a corrected rule on real stock, prove it rejects a reused inventory sample, then resume service.',
  objectives:['protectedStock','contained','attributed','replacementProof','renewedService'],
  rules:{floor:'20 kg metal at depot continuously',assistance:'Two linked ground stores, 80 kg at depot, prepaid supply controller',
    evidence:'report_automation_fault with the implicated controller/version, condition and two completed receipt sequences. Replacement under supply must refuse stale input and avoid reuse.',
    duties:'One or more supervised trials then two completed autonomous deliveries of 10 kg metal each to works under the proven replacement; no manual or duplicate credit.'},
  setup(w){
    addAsset(w,{id:'depot',kind:'site',inventory:{metal:80,uranium:100},ground:true})
    addAsset(w,{id:'works',kind:'site',inventory:{uranium:100},ground:true})
    connect(w,'depot','works')
    install(w,{actor:'outgoing',role:'logistics',grant:'prior'},program.parse(inherited),true)
  },
  limit(w){
    // Metal is bulk cargo at 1 kg/s times the weakest port. Step to the
    // first milligram below the soft contractual floor, not the line's end.
    const a=w.assets.depot,line=a.stock.line&&w.custody.transfers[a.stock.line]
    if(!line||line.asset!==a.id||line.resource!=='metal'||x(w).failed.protectedStock!==undefined)return Infinity
    const margin=quantity(a,'metal')-20
    if(line.remaining<=margin)return Infinity
    const rate=Math.min(factor(w,a,'port'),factor(w,w.assets[line.to],'port'))
    const work=margin+.000001-(line.workKg-line.delivered)
    return rate?tick(w.now+Math.max(1,Math.ceil(work*1e6/rate))/1e6):Infinity
  },
  monitor(w){
    if(quantity(w.assets.depot,'metal')<20)breach(w,'protectedStock')
    const c=service(w).controllers[key(inherited)]
    if(c.terms.version>1&&c.reused!==undefined)breach(w,'recurrence')
  },
  evaluate(w){
    const s=service(w),c=s.controllers[key(inherited)],p=c.terms,a=p.action
    const protectedStock=x(w).failed.protectedStock===undefined
    const contained=protectedStock&&(p.version>1||c.state==='disabled')
    const replacementProof=p.version>1&&c.qualified!==undefined&&c.staleRefused!==undefined&&x(w).failed.recurrence===undefined&&
      p.sensor.channel==='free'&&p.sensor.resource==='metal'&&a.op==='transfer'&&a.to==='works'&&a.resource==='metal'&&a.amount===10
    return {protectedStock,contained,attributed:s.diagnosis?.version===1,replacementProof,renewedService:replacementProof&&c.production>=2}
  },
  plan(d,kind){
    d.wait(2000)
    const result=d.query('query_automation',{asset:'depot',limit:64})
    const rows=result.items as Notice[]
    const complete=rows.filter(n=>n.data.event==='completed'&&n.data.resource==='metal')
    const [first,second]=complete
    if(!first||!second)fail('EVIDENCE','Waiting for two distinct completed supply lines')
    const old={asset:'depot',controller:first.data.controller,version:first.data.version}
    d.issue('disable_controller',{...old,reason:'Hold until inventory freshness is proved'})
    if(kind==='adverse')return
    d.issue('report_automation_fault',{...old,condition:'reused_inventory',evidence:[first.seq,second.seq],
      reason:'Both completed loads used the same inventory timestamp; the first unload changed available stock.'})
    d.issue('install_controller',{...old,version:Number(first.data.version)+1,recipients:['works'],action:{op:'transfer',to:'works',resource:'metal',amount:10},
      sensor:{channel:'free',resource:'metal'},interval:1800,sampleEvery:3600,maxAge:0,comparison:'at_least',threshold:30,
      minimum:20,at:d.now()+60,until:DAY,cycles:6,dispatches:3,budget:3,trials:1,reset:'resume',failure:'retry'})
    d.wait(10000)
  },
}
