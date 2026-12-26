import { z } from 'zod'
import { engines, mass } from '../../sim/flight.ts'
import { G0, norm, sub } from '../../sim/math.ts'
import { computerOnline } from '../../sim/plant.ts'
import { Rejection } from '../model.ts'
import { DAY, asset, emit, executeTool, fail, name, tick, tool, uid, type Access, type Asset, type Data, type Tool, type World } from '../endurance/core.ts'
import { free, quantity, release, startTransfer, take } from '../endurance/custody.ts'
import { service } from '../endurance/industry.ts'
import { factor, tools as maintenance } from '../endurance/reliability.ts'
import { addAsset, connect, facilityModules } from '../endurance/world.ts'
import { calendar, record, x, type Challenge, type Desk } from './core.ts'
import { interlock } from './bridge.ts'
import * as automation from './automation.ts'
import { charge } from './finance.ts'
import { dispatch } from './flight.ts'
import * as launch from './launch.ts'
import { acceptService } from './market.ts'
import { existing } from './yard.ts'

// Each customer workshop has one intake per six-hour shift, irrespective of
// how many competing routes, hulls, orders or controller versions there are.
const shift=DAY/4, policy='shuttle1', inspectionCost=100
const contract=z.strictObject({asset:name,from:name,to:name,until:calendar,legs:z.int().min(1).max(512),
  period:z.number().min(shift).max(365*DAY),lotKg:z.int().min(5).max(7998),fuelKg:z.int().min(1).max(100000),
  finalService:z.boolean()})
type Terms=z.infer<typeof contract>
type Phase='inspect'|'checking'|'refuel'|'waiting'|'loading'|'flight'|'unloading'|'complete'|'stopped'
type Good='ice'|'ore'
interface Leg {
  good:Good;kg:number;demand:string;load:string;unload?:string;authorization?:number;qualified?:boolean
  separated?:number;flight?:number;departure?:number;landed?:number;distance?:number
}
interface Program extends Terms {
  id:string;owner:Access;serial:string;environment:string;site:string;phase:Phase;next:number;completed:number
  budget:number;task?:string;line?:string;leg?:Leg;withdrawn?:boolean;reason?:string;last?:number
}
interface Receipt {
  asset:string;serial:string;from:string;to:string;good:Good;kg:number;departure:number;landed:number;accepted:number
  demand:string;load:string;receipt:string;flight:number;distance:number;qualified:boolean;fact:number;serviced?:number
}
interface State {programs:Record<string,Program>;receipts:Receipt[];used:Record<string,number>}
export function init():State {return {programs:{},receipts:[],used:{}}}
const underway=(p:Program)=>p.phase!=='stopped'&&p.phase!=='complete'
const target=(p:Program)=>p.site===p.from?p.to:p.from
const cargo=(p:Program):Good=>p.site===p.from?'ice':'ore'
const inspectionBudget=(legs:number)=>(legs+1)*inspectionCost
export function cost(_w:World,label:string,args:Data){return label==='schedule_exchange'?inspectionBudget(Number(args.legs)):0}

// Onboard manifest, switches, calibrated position tolerance and active feed.
// No survey truth or private fatigue thresholds enter flight authorization.
function reading(w:World,p:Program,a:Asset,kg:number):automation.RouteReading {
  const f=a.flight,stage=f.stages[0],sensors=a.computer.sensors
  const m=mass(f)-f.rig!.attached, usable=stage?Math.min(stage.fuel,free(w,a,'fuel')):0
  const reserve=stage&&!sensors.faults.fuel?G0*engines[stage.engine].isp*Math.log(m/(m-usable)):0
  return {from:p.from,configuration:`${p.serial}/${x(w).yard.hulls[a.id].configuration}`,environment:p.environment,
    payloadKg:kg,crosswind:0,uncertainty:sensors.faults.nav?Infinity:Math.sqrt(3)*.2,reserve,
    health:Math.min(factor(w,a,'engine'),factor(w,a,'avionics'),factor(w,a,'tank'),factor(w,a,'port'),factor(w,a,'seal'))}
}
/** Called by guidance on every controlled step, including during downlink loss. */
export function guard(w:World,assetId:string):boolean {
  const p=x(w).cadence.programs[assetId],leg=p?.leg,a=w.assets[assetId]
  return !!leg?.authorization&&p.phase==='flight'&&computerOnline(a)&&!a.suspended&&
    Math.abs(quantity(a,leg.good)-leg.kg)<1e-9&&automation.guardRoute(w,leg.authorization,reading(w,p,a,leg.kg))
}
function view(p:Program){
  return {id:p.id,asset:p.asset,policy,from:p.from,to:p.to,site:p.site,phase:p.phase,next:p.next,completed:p.completed,
    owner:p.owner.actor,legs:p.legs,until:p.until,lotKg:p.lotKg,fuelKg:p.fuelKg,period:p.period,finalService:p.finalService,
    withdrawn:p.withdrawn,reason:p.reason,inspectionCredits:p.budget,line:p.line,maintenance:p.task}
}
export function sample(w:World,a:Asset){const p=x(w).cadence.programs[a.id];return p?view(p):{}}
function disposition(w:World,p:Program,reason:string){
  const leg=p.leg
  if(leg?.authorization){
    const fact=record(w,'shuttle_interrupted',{route:p.to,authorization:leg.authorization,reason},p.asset,[leg.authorization])
    automation.finishRoute(w,leg.authorization,false,fact)
  }
  // A denial is not an undo. Leave completed work and cargo in place;
  // release this procedure's claims, including a partial delivery.
  if(leg)for(const id of [leg.load,leg.unload]){
    if(!id)continue
    const line=w.custody.transfers[id],claim=line.resultClaim
    if(claim&&w.custody.claims[claim].state==='confirmed')release(w,asset(w,line.to),claim)
  }
  p.phase='stopped';p.reason=reason
  emit(w,p.asset,'exchange_stopped',view(p))
}
function install(w:World,who:Access,t:Terms){
  const a=asset(w,t.asset),state=x(w),h=state.yard.hulls[a.id],old=state.cadence.programs[a.id]
  if(old&&underway(old))fail('BUSY','Withdraw the installed service before replacing it')
  if(t.lotKg>10&&state.family!=='sandbox')fail('DEMAND','Scored customers take at most 12 kg including trial variation')
  const left=w.seen[t.from],right=w.seen[t.to],body=state.system.bodies[a.flight.body]
  if(!left||!right||t.from===t.to||left.kind!=='site'||right.kind!=='site'||left.body!==body.id||right.body!==body.id||body.atmosphere)
    fail('PADS','Require two reported pads on the same airless body')
  if(!h||!computerOnline(a)||a.kind!=='ship'||a.flight.status!=='landed'||a.ship.crew.length||a.links.length>1)
    fail('CARRIER','Require an idle, powered, uncrewed registered hull on a pad')
  const site=[t.from,t.to].find(id=>a.links.includes(id)||norm(sub(a.flight.r,asset(w,id).flight.r))<=20)
  if(!site||a.links.some(id=>id!==site))fail('PADS','Carrier not at a specified service berth')
  if(tick(t.until)<=w.now)fail('EXPIRY','Local mandate expired')
  const budget=inspectionBudget(t.legs),p:Program={...t,until:tick(t.until),id:uid(w,'exchange'),serial:h.serial,
    site,environment:`${body.id}/${t.from}/${t.to}`,owner:{actor:who.actor,role:who.role,grant:who.grant},
    phase:'inspect',completed:0,next:tick(w.now+1),budget}
  if(!automation.authorized(w,a.id,p.to,policy,reading(w,p,a,t.lotKg)))fail('AUTHORITY','Authorize this pair and payload before installing service')
  charge(w,budget,`Prepaid inspection capacity ${p.id}`)
  state.cadence.programs[a.id]=p
  record(w,'exchange_installed',view(p),a.id)
  return view(p)
}
export const tools:Tool[]=[
  tool('schedule_exchange','Install shuttle1 on a carrier. Prepay 100 credits per inspection including start. A=ice source, B=ore source. Require prior authorize_route for from and route=to. Period and exclusive expiry in seconds.',contract,['fleet','dynamics'],install,{remote:'asset',review:true}),
  tool('withdraw_exchange','Withdraw one installed service by telemetry id. In-flight guidance and previously committed work are not reversed.',
    z.strictObject({asset:name,controller:name}),['fleet','dynamics','safety'],(w,who,t)=>{
      const p=x(w).cadence.programs[t.asset]
      if(!p||!underway(p)||p.id!==t.controller)fail('VERSION','No such operating version')
      if(!['director','solo','safety'].includes(who.role)&&who.role!==p.owner.role)fail('OWNER','Not the owning desk')
      p.withdrawn=true
      record(w,'exchange_withdrawn',{id:p.id,actor:who.actor},p.asset)
      if(p.phase!=='flight'&&(!p.line||w.custody.transfers[p.line].state!=='active'))disposition(w,p,'withdrawn')
      return view(p)
    },{remote:'asset'})
]

function berth(w:World,a:Asset,s:Asset){
  if(s.suspended||!service(w,s,'port')||!factor(w,a,'port')||a.flight.status!=='landed'||a.links.some(id=>id!==s.id))
    fail('ACCESS','No local transfer access')
  if(!a.links.includes(s.id))connect(w,s.id,a.id)
}
function serviceDue(w:World,p:Program,a:Asset,s:Asset){
  const parts=w.reliability.parts[a.id],f=a.flight,engine=parts.engine,port=parts.port
  const starts=f.plant!.startsLeft[f.design.stages.length-f.stages.length]
  // A conservative twelve-launch overhaul also covers the engine's mandatory
  // inspection interval. A port gets its own powered inspection and record.
  const action=starts<4||engine.launches-engine.checkedCycles>=12||factor(w,a,'engine')<1?'overhaul':
    port&&port.latches-port.checkedCycles>=12?'inspect':undefined
  if(!action)return false
  const name=action==='overhaul'?'maintain_equipment':'inspect_equipment'
  const args={asset:s.id,target:a.id,...(action==='overhaul'?{part:'engine',action}:{part:'port'})}
  interlock(w,name,args)
  const result=executeTool(maintenance.find(t=>t.name===name)!,w,p.owner,args)
  p.task=String(result.job)
  return true
}
function complete(w:World,p:Program){p.phase='complete';emit(w,p.asset,'exchange_complete',view(p))}
function serviced(w:World,p:Program,a:Asset,s:Asset){
  if(!launch.ready(w,a)||free(w,a,'fuel')<p.fuelKg-1e-6)fail('CLEARANCE','Inspection, fuel or hardware below dispatch limits')
  if(p.last!==undefined){
    const receipt=x(w).cadence.receipts[p.last]
    receipt.serviced=w.now
    record(w,'turnaround_complete',{receipt:receipt.receipt,site:s.id,serial:p.serial},a.id,[receipt.fact])
    emit(w,a.id,'turnaround_complete',{receipt:receipt.receipt,site:s.id,completed:p.completed})
  }
  if(p.completed>=p.legs)return complete(w,p)
  p.phase='waiting';p.next=tick(Math.max(w.now+1,p.next))
}
function beginLoading(w:World,p:Program,a:Asset,s:Asset){
  const good=cargo(p),kg=p.lotKg+p.completed%3
  if(!launch.ready(w,a)||free(w,a,'fuel')<p.fuelKg-1e-6||quantity(a,good)>1e-9)fail('PRECHECK','Need clearance, fuel and empty receiving compartment')
  if(!automation.authorized(w,a.id,p.to,policy,reading(w,p,a,kg)))fail('AUTHORITY','Procedure or operating envelope unavailable')
  // Demand is dated on ordering, not regenerated on landing. An old load
  // cannot be retagged for another slot, nor sold twice in the same slot.
  const demand=`${target(p)}/${Math.floor(w.now/shift)}`
  p.line=startTransfer(w,s,a,good,kg,undefined,p.id)
  p.leg={good,kg,demand,load:p.line};p.phase='loading'
  emit(w,a.id,'exchange_loading',{demand,site:s.id,good,kg,line:p.line})
}
function depart(w:World,p:Program,a:Asset,s:Asset){
  const leg=p.leg!,load=w.custody.transfers[leg.load],destination=w.seen[target(p)]
  if(!load.resultClaim||load.originKg<leg.kg-1e-9||Math.abs(quantity(a,leg.good)-leg.kg)>1e-9||!launch.ready(w,a))
    fail('MANIFEST','Need a first-use load from this site and current dispatch clearance')
  if(!a.links.includes(s.id))fail('BERTH','Disconnected before launch clearance')
  const input=reading(w,p,a,leg.kg)
  leg.qualified=automation.ready(w,a.id,p.to,policy,input)
  leg.authorization=automation.beginRoute(w,a.id,p.to,policy,input)
  p.phase='flight';p.next=tick(w.now+(leg.qualified?p.period:Math.min(p.period,2*shift)))
  dispatch(w,a,{mode:'land',body:destination.body,lat:Number(destination.lat),lon:Number(destination.lon),authorization:leg.authorization})
}
function landed(w:World,p:Program,a:Asset){
  const flight=x(w).flight
  if(flight.active[a.id])return
  const leg=p.leg!,proof=flight.history.findLast(f=>f.asset===a.id&&f.authorization===leg.authorization)
  if(!proof)fail('EVIDENCE','No physical disposition for the issued flight')
  if(p.withdrawn||w.now>=p.until)fail('MANDATE','No remaining authority to unload')
  const departure=x(w).launch.flights[a.id]
  if(!departure?.ascent||departure.serial!==p.serial||departure.departed!==proof.start||departure.landed===undefined||
    !proof.ok||proof.mode!=='land'||proof.body!==proof.from||proof.distance<1000||proof.dv<=0||
    leg.separated===undefined||leg.separated<=proof.start||leg.separated>=proof.end||a.flight.env?.damaged)
    fail('FLIGHT','No safe, separated, kilometre flight proved')
  const recipient=asset(w,target(p)),claim=w.custody.transfers[leg.load].resultClaim!
  berth(w,a,recipient)
  leg.flight=proof.fact;leg.departure=proof.start;leg.landed=proof.end;leg.distance=proof.distance
  p.line=leg.unload=startTransfer(w,a,recipient,leg.good,leg.kg,claim,p.id)
  p.phase='unloading'
}
function accept(w:World,p:Program,a:Asset,line:string){
  const state=x(w).cadence,leg=p.leg!,sale=w.custody.transfers[line],site=asset(w,target(p))
  if(state.used[leg.demand]||sale.freshKg<leg.kg-1e-9||!sale.resultClaim||!service(w,site,'workshop')||site.suspended)
    fail('DEMAND','Workshop slot unavailable, goods already used or receipt encumbered')
  take(w,site,leg.good,leg.kg,`customer:${leg.demand}`,sale.resultClaim)
  const fact=record(w,'shuttle_accepted',{route:p.to,authorization:leg.authorization,from:p.site,to:site.id,
    receipt:line,kg:leg.kg,flight:leg.flight,demand:leg.demand},a.id,[leg.flight!,leg.authorization!])
  automation.finishRoute(w,leg.authorization!,true,fact)
  state.used[leg.demand]=fact
  const receipt:Receipt={asset:a.id,serial:p.serial,from:p.site,to:site.id,good:leg.good,kg:leg.kg,
    departure:leg.departure!,landed:leg.landed!,accepted:w.now,demand:leg.demand,load:leg.load,receipt:line,
    flight:leg.flight!,distance:leg.distance!,qualified:leg.qualified!,fact}
  p.last=state.receipts.push(receipt)-1;p.completed++;p.site=site.id;delete p.leg
  emit(w,a.id,'exchange_accepted',{from:receipt.from,to:site.id,good:receipt.good,kg:receipt.kg,receipt:line,
    departure:receipt.departure,demand:receipt.demand,qualified:receipt.qualified,completed:p.completed})
  if(receipt.qualified&&x(w).family==='first-thousand-days')acceptService(w,site.id,receipt.kg,line)
  if(p.completed===p.legs&&!p.finalService)return complete(w,p)
  p.phase='inspect'
}
function progress(w:World,p:Program){
  const a=asset(w,p.asset)
  if(a.status!=='operational'||a.flight.status==='destroyed'||x(w).yard.hulls[a.id]?.serial!==p.serial)fail('HULL','Registered carrier unavailable')
  if(p.phase==='flight')return landed(w,p,a)
  if(p.line&&w.custody.transfers[p.line].state==='active')return
  if(p.withdrawn||w.now>=p.until)fail('MANDATE',p.withdrawn?'withdrawn':'expired')
  if(p.phase==='waiting'&&p.next>w.now)return
  if(a.suspended||!computerOnline(a))fail('INTERLOCK','Carrier suspended or controller offline')
  if(p.line){
    const id=p.line,line=w.custody.transfers[id]
    delete p.line
    if(line.state!=='complete')fail('LINE',line.reason??'Interrupted line')
    if(p.phase==='unloading')accept(w,p,a,id)
  }
  const s=asset(w,p.site)
  if(!underway(p))return
  if(p.phase==='loading')return depart(w,p,a,s)
  if(p.phase==='waiting')return beginLoading(w,p,a,s)
  if(p.phase==='inspect'){
    if(!p.completed&&p.next>w.now)return
    berth(w,a,s)
    if(p.budget<inspectionCost)fail('SPEND','Inspection budget exhausted')
    launch.inspect(w,a,s,true);p.budget-=inspectionCost
    p.phase='checking';p.task=undefined
    // The service timer and departure clock run independently.
    p.next=Math.max(p.next,tick(w.now+600))
    return
  }
  if(p.phase==='checking'){
    if(x(w).launch.inspections[a.id])return
    if(!x(w).launch.recovered[a.id])fail('SERVICE','Recovery inspection did not pass')
    if(p.task){
      if(w.reliability.jobs[a.id]?.id===p.task)return
      const parts=w.reliability.parts[a.id]
      if(![parts.engine,parts.port].some(part=>part?.history.at(-1)?.job===p.task&&part.history.at(-1)?.passed))fail('SERVICE','Workshop task did not pass')
      delete p.task
    }
    if(serviceDue(w,p,a,s))return
    const n=Math.floor((p.fuelKg-free(w,a,'fuel'))*1e6)/1e6
    if(n>0){p.line=startTransfer(w,s,a,'fuel',n);p.phase='refuel';return}
  }
  serviced(w,p,a,s)
}
export function advance(w:World,_dt:number){
  const state=x(w)
  for(const id in state.cadence.programs){
    const p=state.cadence.programs[id]
    if(p.phase!=='flight'||p.leg!.separated!==undefined)continue
    const a=w.assets[id],leg=p.leg!,f=a.flight
    if(f.status==='flying'&&norm(f.r)>state.system.bodies[f.body].radius+1&&Math.abs(quantity(a,leg.good)-leg.kg)<1e-9)
      leg.separated=w.now
  }
}
export function limit(w:World){
  let next=Infinity
  const programs=x(w).cadence.programs
  for(const id in programs){
    const p=programs[id]
    if(!underway(p))continue
    // Guidance can settle after the local dispatch phase. Observe its result
    // on the next clock tick, not at some unrelated telemetry or market round.
    if(p.phase==='flight'&&!x(w).flight.active[id])return tick(w.now+1e-6)
    if(p.until>w.now)next=Math.min(next,p.until)
    if((p.phase==='waiting'||p.phase==='inspect')&&p.next>w.now)next=Math.min(next,p.next)
  }
  return next
}
export function due(w:World){
  const programs=x(w).cadence.programs
  for(const id in programs){
    const p=programs[id]
    if(!underway(p))continue
    try{progress(w,p)}catch(e){
      if(!(e instanceof Rejection))throw e
      disposition(w,p,e.message)
    }
  }
}

function betweenNodes(w:World,from:string,to:string){
  const state=x(w),nodes=state.situation.nodes as {settlement:string;partner:string}|undefined
  if(state.family==='first-thousand-days')return !!nodes&&
    (nodes.settlement===from&&nodes.partner===to||nodes.settlement===to&&nodes.partner===from)
  return w.assets[from].flight.body!=='haven'&&w.assets[to].flight.body!=='haven'
}
/** A receipt is attributed to its actual physical flight and customer. A
 * flight straddling a boundary is excluded even if unloaded on the boundary. */
export function proof(w:World,from:number,until:number,inclusive=false){
  return x(w).cadence.receipts.some(r=>r.qualified&&r.kg>=10&&r.departure>=from&&
    (r.accepted<until||inclusive&&r.accepted===until)&&betweenNodes(w,r.from,r.to))
}
/** Only an authority actually used beyond the replaced permit's expiry
 * resolves a succession duty. A renewal message, trial or unused grant does not. */
export function renewed(w:World,from:number,until:number){
  const {cadence,facts}=x(w)
  return cadence.receipts.some(r=>{
    if(!r.qualified||r.kg<10||r.departure<from||r.accepted>=until||!betweenNodes(w,r.from,r.to))return false
    const dispatch=facts[Number(facts[r.fact-1].data.authorization)-1]
    const permit=facts[Number(dispatch.data.authority)-1]
    if(!permit?.data.renewed||permit.time<from||permit.time>r.departure)return false
    const owner=permit.data.owner as Access,grant=w.grants[owner.grant]
    if(!grant||grant.from<from||grant.actor!==owner.actor)return false
    const terms=permit.data.terms as Data
    // Follow this slot back through uninterrupted renewals. A fresh trial
    // series after turnover starts a different mandate, even on the same hull.
    for(let i=permit.id-2;i>=0;i--){
      const prior=facts[i]
      if(prior.asset!==r.asset||prior.tag!=='route_authorized'||(prior.data.terms as Data).route!==terms.route)continue
      if(prior.time<from)return tick(Number((prior.data.terms as Data).until))<=r.departure
      if(!prior.data.renewed)return false
    }
    return false
  })
}
export function commissioned(w:World,siteId:string){
  return x(w).cadence.receipts.some(r=>r.from===siteId||r.to===siteId)
}
function ready(w:World,p:Program){
  const a=w.assets[p.asset],s=w.assets[p.site]
  const kg=p.lotKg+p.completed%3,good=cargo(p)
  return (p.phase==='waiting'||p.phase==='complete')&&!p.withdrawn&&p.until>w.now&&
    a.flight.plant!.bus.payload&&!a.computer.sensors.faults.radar&&
    x(w).yard.hulls[a.id]?.serial===p.serial&&launch.ready(w,a)&&computerOnline(a)&&a.links.length===1&&a.links[0]===s.id&&
    !s.suspended&&!s.stock.line&&!a.stock.line&&service(w,s,'workshop')&&service(w,s,'port')&&free(w,s,good)>=kg&&
    quantity(a,good)<1e-9&&free(w,a,'fuel')>=p.fuelKg-1e-6&&automation.ready(w,a.id,p.to,policy,reading(w,p,a,kg))
}
export function readiness(w:World){
  const {cadence,automation}=x(w)
  for(const id in cadence.programs){
    const p=cadence.programs[id]
    if(p.phase!=='waiting'||p.next>=p.until||!betweenNodes(w,p.from,p.to)||!ready(w,p))continue
    const permit=automation.certificates[`${id}:${p.to}`]
    if(p.next<tick(permit.terms.until))return true
  }
  return false
}
export function report(w:World){
  const state=x(w).cadence
  return {services:Object.values(state.programs).map(view),receipts:state.receipts,qualified:state.receipts.filter(r=>r.qualified).length,
    registered:x(w).family==='hundredth-flight'?reuse(w):undefined}
}
export function summary(){return {policy,shiftSeconds:shift,demand:'Each workshop accepts one 5–12 kg lot per ordering shift (up to 8000 kg in sandbox); fresh ice outbound and ore on the return.',
  terms:'authorize_route from A route B, then schedule_exchange. Load cycles lotKg, +1, +2. Trials depart at most 12 h apart when ready. One prepaid inspection per leg plus initial. Stops on refusal.',
  envelope:'Airless two-pad service, ≥1 km. 0 m/s wind, position bound 0.35 m, rated hardware output and active-stage free delta-v. See carrier telemetry and exchange_accepted.'}}

export function protectAvionics(d:Desk,asset:string,until:number){
  d.issue('install_controller',{asset,controller:'parity',version:1,recipients:[],action:{op:'scrub'},
    sensor:{channel:'correctable'},comparison:'at_least',threshold:1,minimum:0,interval:3*DAY,sampleEvery:3*DAY,maxAge:0,
    reset:'resume',failure:'retry',cycles:256,dispatches:64,budget:64,trials:1,until})
}
function authorize(d:Desk,asset:string,from:string,to:string,until:number){
  d.issue('authorize_route',{asset,from,route:to,policy,until,trials:3,attempts:6,dispatches:256,minKg:10,maxKg:12,maxWind:0,maxError:1,minHealth:.7,minReserve:10})
}
export function renew(d:Desk,carrier:string,a:string,b:string){authorize(d,carrier,a,b,1060*DAY+1)}
export function route(d:Desk,carrier:string,a:string,b:string,periodDays=35){
  protectAvionics(d,carrier,1060*DAY+1)
  authorize(d,carrier,a,b,600*DAY)
  d.issue('schedule_exchange',{asset:carrier,from:a,to:b,until:1060*DAY+1,period:periodDays*DAY,legs:128,lotKg:10,fuelKg:300,finalService:true})
}
const carrier='courier',left='glacier',right='quarry'
function reuse(w:World){
  const state=x(w),seen=new Set<string>(),flights=new Set<number>()
  let performed=0,serviced=0
  for(const r of state.cadence.receipts){
    if(!r.qualified||r.asset!==carrier||r.serial!==state.situation.registered||r.kg<5||r.distance<1000||
      r.accepted>365*DAY||seen.has(r.load)||seen.has(r.receipt)||seen.has(r.demand)||flights.has(r.flight))continue
    if(!(r.from===left&&r.to===right||r.from===right&&r.to===left))continue
    seen.add(r.load);seen.add(r.receipt);seen.add(r.demand);flights.add(r.flight);performed++
    if(r.serviced!==undefined&&r.serviced>r.accepted&&r.serviced<=365*DAY)serviced++
  }
  return {performed,serviced}
}
export const hundredthFlight:Challenge={
  title:'The Hundredth Flight',days:365,
  brief:'One registered reusable carrier and two supplied Lune pads. Qualify a reversible service, satisfy 100 new customer intakes on that same hull and leave it ready to depart again.',
  objectives:['Demonstrate the route with distinct trial loads before production','Complete 100 qualified physical deliveries, ≥1 km and ≥5 kg fresh each','Inspect, replenish and restore dispatch clearance on that same carrier'],
  rules:{carrier,from:left,to:right,policy,trialLoadsKg:[10,11,12],minimumFlights:100,minimumDistanceM:1000,minimumFreshKg:5,
    inspectionCost,inspectionSeconds:600,customerShiftSeconds:shift,assistance:'Existing manufactured vehicle, ice and ore stocks, two powered workshops. Trials do not count.'},
  setup(w){
    const location={body:'lune',lat:0,lon:-130,cadence:shift}
    for(const id of [left,right])addAsset(w,{...location,id,kind:'site',lon:id===left?location.lon:-120.45,modules:[...facilityModules],
      inventory:{uranium:10,parts:90,fuel:30000,[id===left?'ice':'ore']:1000}})
    const a=existing(w,{...location,id:carrier,altitude:0,inventory:{fuel:300,ore:0}},
      {drawing:'hopper',stages:[{engine:'needle',engines:1,tank:'slim',tanks:1}],ignitions:512,shield:false,payloadKg:100,
        modules:['rcs','wheel','radiator','port','relay','battery','battery','battery','battery','battery','battery']})
    x(w).situation.registered=x(w).yard.hulls[a.id].serial
    x(w).situation.initialContacts=[left,right,a.id]
  },
  evaluate(w){
    const state=x(w),p=state.cadence.programs[carrier],count=reuse(w)
    return {hundredFlights:count.performed>=100,turnarounds:count.serviced>=100,dispatchReady:!!p&&p.serial===state.situation.registered&&ready(w,p)}
  },
  plan(d,kind){
    const until=365*DAY+1
    protectAvionics(d,carrier,until)
    authorize(d,carrier,left,right,until)
    d.issue('schedule_exchange',{asset:carrier,from:left,to:right,until,legs:103,period:DAY,lotKg:10,fuelKg:300,finalService:kind!=='adverse'})
  }
}
