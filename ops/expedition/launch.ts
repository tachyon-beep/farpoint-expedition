import { spin } from '../../sim/environment.ts'
import { mass } from '../../sim/flight.ts'
import { cross, dot, norm, unit } from '../../sim/math.ts'
import { elements } from '../../sim/orbit.ts'
import { alignRig } from '../../sim/rig.ts'
import type { Vec } from '../../sim/types.ts'
import { DAY, emit, fail, random, stat, tick, type Asset, type Signal, type Tool, type World } from '../endurance/core.ts'
import { kg, quantity } from '../endurance/custody.ts'
import { request, type Grid } from '../endurance/grid.ts'
import { factor } from '../endurance/reliability.ts'
import { connect, disconnect } from '../endurance/world.ts'
import { record, x, type Challenge } from './core.ts'
import { commissioning, deployTool, type Deployment, type Installation } from './launch-base.ts'
import { berth, contactLimit, settle } from './launch-berth.ts'
import { board, clearanceCheck, groundDue, inspectTool, needsRecovery, pad, rangeOrder, ready, retrieve, type Inspection, type Slot } from './launch-ground.ts'
import { build, origin, ready as yardReady } from './yard.ts'

export { deploy, starter } from './launch-base.ts'
export { cost, inspect, pad, ready } from './launch-ground.ts'

interface Revolution {at:number;normal:Vec;previous:Vec;radians:number;next:number;floor:number}
interface FlightRecord {
  ship:string;body:string;serial:string;agency:boolean;built:boolean;provider:boolean;departed:number
  ascent:boolean;expended:number;payloadKg:number;items:Record<string,number>;fact:number;airborne?:number
  orbit?:number;received?:number;landed?:number;lost?:number;stageOf?:string;arc?:Revolution
}
interface Range {
  slot?:Slot;locked:Record<string,boolean>;contacts:Record<string,string>;shore:Record<string,number>
  flights:Record<string,FlightRecord>;active:string[];history:FlightRecord[]
  recovered:Record<string,boolean>;diagnosed:Record<string,boolean>;inspections:Record<string,Inspection>
  deploying:Record<string,Deployment>;sites:Record<string,Installation>
}
export function init():Range {
  return {locked:{},contacts:{},shore:{},flights:{},active:[],history:[],recovered:{},diagnosed:{},inspections:{},deploying:{},sites:{}}
}
export const tools:Tool[]=[rangeOrder,board,inspectTool,retrieve,berth,deployTool]

// Fixed-current service umbilical, downstream of essential loads and work.
// Dispatch at the grid barrier, not once per ship integrator substep. Only
// spare local generation may power the lead; never flatten a habitat pack.
export function shoreDispatch(w:World,grid:Grid){
  const shore=x(w).launch.shore
  for(const id in shore)delete shore[id]
  for(const node of grid.values()){
    const {a:site,d}=node
    if(site.kind!=='site'||site.suspended||!site.links.length||!d.services.includes('port'))continue
    for(const id of site.links){
      const a=w.assets[id],p=a.flight.plant!,watts=a.ship.crew.length?800:400
      if(a.kind!=='ship'||a.status!=='operational'||a.flight.status!=='landed'||a.links.length!==1||!a.modules.includes('port')
        ||!(p.bus.B||p.bus.A&&!p.faults.short)||!factor(w,a,'port')||!factor(w,a,'battery'))continue
      if(node.supply>=watts&&node.cooling>=watts/10&&!request(grid,site,watts,watts/10))shore[id]=watts
    }
  }
}
export function shoreWatts(w:World,a:Asset){
  return a.links.length?(x(w).launch.shore[a.id]??0)*.9:0
}

// Use physical equipment serials, not a drawing's payload rating, mass at
// cutoff, or a later receipt of equivalent goods. Only the retained subset
// can count; a discarded item cannot be restored by reloading it later.
const useful=['module','equipment','electronics','filter','pump','parts','seal','sample']
function payload(a:Asset){
  const items:Record<string,number>={}
  let payloadKg=0
  for(const r of useful){
    const units=a.stock.lots[r]?.items
    if(units)for(const item of units){items[item.serial]=kg(r);payloadKg+=kg(r)}
  }
  return {items,payloadKg}
}
function reconcilePayload(a:Asset,row:FlightRecord){
  const retained=payload(a).items
  for(const serial in row.items)if(!retained[serial]){row.payloadKg-=row.items[serial];delete row.items[serial]}
}
function begin(w:World,a:Asset,provider=false,parent?:Asset){
  const state=x(w).launch,f=a.flight,hull=x(w).yard.hulls[a.id],previous=state.flights[a.id]
  if(previous){
    state.history.push(previous)
    const index=state.active.indexOf(a.id)
    if(index>=0)state.active.splice(index,1)
  }
  const event={ship:a.id,body:f.body,serial:hull?.serial??a.id,agency:!provider&&!parent,built:origin(w,a.id),provider,
    departed:w.now,expended:f.expended,stageOf:parent?.id,...payload(a)}
  const tag=parent?'stage_released':provider?'provider_insertion':'agency_departure'
  const parents=hull?[hull.fact]:[]
  if(parent&&state.flights[parent.id])parents.push(state.flights[parent.id].fact)
  const fact=record(w,tag,{...event,r:f.r,v:f.v,massKg:mass(f)},a.id,parents)
  const row:FlightRecord=state.flights[a.id]={...event,ascent:false,fact}
  if(provider||parent)row.airborne=w.now
  state.active.push(a.id)
  const {items,...publicEvent}=event
  emit(w,a.id,tag,{...publicEvent,serials:Object.keys(items).length})
  a.reportAt=w.now
}
/** Called only when the local flight controller commits a surface departure. */
export function depart(w:World,a:Asset){
  if(a.links.some(id=>w.assets[id].kind!=='site')||a.links.length>1)fail('CONNECTED','Clear other latches before departure')
  clearanceCheck(w,a)
  if(a.links.length)disconnect(w,a.id,a.links[0])
  begin(w,a);a.ground=false
}
export function separated(w:World,a:Asset,booster:Asset){begin(w,booster,false,a)}
export function touchdown(w:World,a:Asset){
  const state=x(w).launch,row=state.flights[a.id]
  if(a.flight.status!=='landed'||a.status!=='operational'||row?.landed!==undefined)return
  state.recovered[a.id]=false;delete state.diagnosed[a.id]
  const event={ship:a.id,body:a.flight.body,fuel:quantity(a,'fuel'),heat:a.flight.heat,damaged:a.flight.env!.damaged,serial:row?.serial??a.id}
  if(row){
    row.landed=w.now;delete row.arc
    row.fact=record(w,'recovery_required',event,a.id,[row.fact])
  }
  emit(w,a.id,'recovery_required',event);a.reportAt=w.now
}
export function assetLocked(w:World,id:string){return x(w).launch.locked[id]===true}
/** Provider custody is a physical stand, separate from the agency pad. */
export function lock(w:World,a:Asset,locked:boolean){
  const state=x(w).launch
  if(!locked){
    if(!assetLocked(w,a.id))fail('CUSTODY','Not a provider consignment')
    delete state.locked[a.id];a.suspended=false
    if(a.status==='operational')connect(w,'home',a.id)
    return
  }
  if(a.kind!=='ship'||a.status!=='operational'||a.flight.status!=='landed'||a.suspended||a.links.length!==1||a.links[0]!=='home'
    ||state.slot?.ship===a.id||state.inspections[a.id]||a.ship.crew.length||a.stock.line||a.computer.guide||!yardReady(w,a.id)
    ||!a.modules.includes('port')||!factor(w,a,'port')||mass(a.flight)-a.flight.rig!.attached>60000)fail('LIFT','Need idle uncrewed home payload with working port, no other holds and gross mass ≤60 t')
  disconnect(w,'home',a.id);a.suspended=true;state.locked[a.id]=true
}
export function handover(w:World,a:Asset){
  const state=x(w).launch,f=a.flight,b=x(w).system.bodies.haven
  if(!assetLocked(w,a.id)||a.status!=='operational'||a.links.length||f.status!=='landed'||f.body!=='haven'||!factor(w,a,'port')||a.ship.crew.length||mass(f)>60000)fail('LIFT','No eligible provider consignment at this stand')
  const altitude=25000+100*(random(w.options.seed,'insertion',a.id,w.now)-.5),r=b.radius+altitude
  const phase=spin(b)*f.t,c=Math.cos(phase),s=Math.sin(phase),speed=Math.sqrt(b.mu/r)
  f.r=[r*c,r*s,0];f.v=[-speed*s,speed*c,0];f.status='flying';f.axis=unit(f.v);alignRig(f)
  f.maxAltitude=Math.max(f.maxAltitude,altitude);f.controls.throttle=0;f.controls.mode='hold';f.env!.gear=false
  delete w.physics.arcs[a.id];delete state.locked[a.id];a.suspended=false
  begin(w,a,true)
  emit(w,'home','provider_handover',{ship:a.id,body:f.body,r:f.r,v:f.v,altitude,massKg:mass(f),fuelKg:quantity(a,'fuel')})
  a.ground=false
}

const turn=2*Math.PI
function revolution(w:World,a:Asset,row:FlightRecord){
  const f=a.flight,b=x(w).system.bodies[f.body]
  if(f.body!==row.body||a.links.length||f.controls.throttle||f.precision!.ionWatts){delete row.arc;return}
  const o=elements(f,b),floor=Math.max(b.atmosphere,x(w).system.fields[f.body].relief)
  if(!o.period||o.apoapsis===null||o.periapsis<=floor||o.apoapsis+b.radius>=b.soi){delete row.arc;return}
  const h=cross(f.r,f.v),arc:Revolution=row.arc??={at:w.now,previous:f.r,normal:unit(h),radians:0,next:0,floor:o.periapsis}
  const step=Math.atan2(dot(cross(arc.previous,f.r),arc.normal),dot(arc.previous,f.r))
  if(step< -1e-9||dot(unit(h),arc.normal)<.999){delete row.arc;return}
  arc.radians+=step;arc.previous=[...f.r];arc.floor=Math.min(arc.floor,o.periapsis)
  // Bound angular advance by the maximum at periapsis, sampling at least
  // eight points even for a circular coast. No angle alias across long waits.
  const angular=norm(h)/(b.radius+o.periapsis)**2
  arc.next=tick(w.now+Math.max(.000001,Math.min(turn/8,turn-arc.radians)/angular))
  if(arc.radians<turn-1e-10)return
  reconcilePayload(a,row)
  row.orbit=w.now;delete row.arc
  const event={ship:a.id,serial:row.serial,agency:row.agency,departed:row.departed,payloadKg:row.payloadKg,started:arc.at,minimumPeriapsis:arc.floor}
  row.fact=record(w,'safe_revolution',event,a.id,[row.fact]);emit(w,a.id,'safe_revolution',event)
  stat(w,'safeRevolutions')
}
function trace(w:World,a:Asset,row:FlightRecord){
  const f=a.flight
  if(a.status!=='operational'||f.status==='destroyed'){
    row.lost=w.now;delete row.arc
    row.fact=record(w,'flight_ended',{status:a.status,body:f.body},a.id,[row.fact]);return false
  }
  if(f.status!=='flying'){
    if(row.airborne===undefined)return true
    touchdown(w,a);return false
  }
  row.airborne??=w.now
  if(row.agency&&!row.ascent&&f.expended>row.expended&&norm(f.r)>x(w).system.bodies[row.body].radius+1){
    row.ascent=true
    const event={ship:a.id,serial:row.serial,body:row.body,departed:row.departed,expended:f.expended-row.expended}
    row.fact=record(w,'agency_ascent',event,a.id,[row.fact]);emit(w,a.id,'agency_ascent',event)
  }
  if(!row.orbit&&!row.stageOf&&(row.ascent||row.provider)){
    if(a.links.length&&row.payloadKg)reconcilePayload(a,row)
    revolution(w,a,row)
  }
  return true
}
export function receive(w:World,s:Signal,seq:number){
  if(s.tag!=='safe_revolution')return
  const state=x(w).launch,current=state.flights[s.asset]
  const row=current?.departed===s.data.departed?current:state.history.find(r=>r.ship===s.asset&&r.departed===s.data.departed)
  if(row&&row.orbit===s.measuredAt)row.received=seq
}
export function limit(w:World){
  const state=x(w).launch,p=state.slot
  let next=contactLimit(w)
  if(p?.phase==='loading'&&p.readyAt>w.now)next=Math.min(next,p.readyAt)
  if(p?.phase==='armed')next=Math.min(next,p.expires!)
  for(const id in state.inspections)next=Math.min(next,state.inspections[id].at)
  for(const id in state.deploying)next=Math.min(next,state.deploying[id].at)
  for(const id of state.active){const arc=state.flights[id].arc;if(arc)next=Math.min(next,arc.next)}
  return next
}
export function advance(w:World,dt:number){
  settle(w,dt)
  const shore=x(w).launch.shore
  for(const id in shore){
    const supplied=shore[id]*dt/3600
    stat(w,'shoreInputWh',supplied);stat(w,'shoreLossWh',supplied*.1)
  }
}
export function due(w:World){
  groundDue(w);commissioning(w)
  const state=x(w).launch
  for(let i=state.active.length-1;i>=0;i--){
    const id=state.active[i]
    if(!trace(w,w.assets[id],state.flights[id]))state.active.splice(i,1)
  }
}
export function sample(w:World,a:Asset){
  const state=x(w).launch,row=state.flights[a.id]
  return {ready:a.kind==='ship'&&ready(w,a),inspectionUntil:state.inspections[a.id]?.at,recoveryDue:a.kind==='ship'&&needsRecovery(w,a),shoreW:shoreWatts(w,a),
    deployment:state.deploying[a.id]?.phase,landed:row?.landed,departed:row?.departed,agency:row?.agency,orbit:row?.orbit}
}
export function summary(w:World){return {pad:x(w).launch.slot?.phase??'free',bulletin:'range_board'}}
export function report(w:World){
  const state=x(w).launch
  return {flights:[...state.history,...Object.values(state.flights)],sites:state.sites,slot:state.slot,inspections:state.inspections,recovered:state.recovered}
}
export const emptyLaunchpad:Challenge={
  title:'The Empty Launchpad',days:30,
  brief:'From an empty home range, design, fabricate and self-launch a useful load. Commercial insertion is available but proves no agency ascent.',
  objectives:['Agency drawing and accepted build','Independent powered departure from Haven','Retain at least 100 kg of useful serialized equipment through one complete safe revolution and return the record'],
  rules:{useful,minimumKg:100,orbit:'Uninterrupted independent coast around Haven; periapsis above atmosphere and maximum terrain, apoapsis inside SOI. Downlinked revolution record required.',commercialInsertion:'permitted, no launch credit'},
  evaluate(w){
    const state=x(w).launch,rows=[...state.history,...Object.values(state.flights)],built=rows.filter(row=>row.built&&row.body==='haven'&&!row.stageOf)
    const flown=built.filter(row=>row.agency&&row.ascent),safe=flown.filter(row=>row.orbit!==undefined)
    return {'agency fabrication':Object.values(x(w).yard.hulls).some(h=>h.origin==='agency'&&h.commissioned!==undefined),
      'agency ascent':flown.length>0,'safe independent orbit':safe.length>0,
      '100 kg retained and reported':safe.some(row=>row.payloadKg>=100&&row.received!==undefined)}
  },
  plan(d,kind){
    const ship='Beacon'
    build(d,ship,{drawing:'ResearchCarrier',ignitions:24,stages:[{engine:'wisp',engines:1,tank:'pod',tanks:1},{engine:'wisp',engines:1,tank:'core',tanks:1}]})
    if(kind==='adverse'){
      d.issue('transfer_resources',{asset:'home',to:ship,resource:'module',amount:1})
      d.wait(d.now()+120);d.issue('lift_book',{asset:ship})
    }else{
      pad(d,ship,{module:1});d.issue('fly_course',{asset:ship,mode:'orbit',altitude:10000,separateAt:40})
    }
    d.wait(d.now()+DAY)
  }
}
