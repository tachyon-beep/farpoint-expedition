import { z } from 'zod'
import { matingRotation, portPair, registerMate, type Pair } from '../../sim/assembly.ts'
import { relativeReadings } from '../../sim/berth.ts'
import { engines, mass } from '../../sim/flight.ts'
import { add, clamp, DEG, G0, norm, scale, sub } from '../../sim/math.ts'
import { computerOnline } from '../../sim/plant.ts'
import { count } from '../../sim/program.ts'
import { engineFactor, properties } from '../../sim/rig.ts'
import { compose, fromBody } from '../../sim/rotation.ts'
import type { Vec } from '../../sim/types.ts'
import { Rejection } from '../model.ts'
import { sense } from '../sensors.ts'
import { asset, emit, EPS, fail, LIMIT, log, name, stat, tick, tool, uid,
  type Access, type Asset, type Data, type Grant, type Tool, type World } from './core.ts'
import { cancelTransfer, free, kg, release, room, startTransfer, take } from './custody.ts'
import { validate } from './custody-ledger.ts'
import { impulse } from './flight.ts'
import { clearance, factor } from './reliability.ts'
import { finishRefits, refitTool, yard, type Yard } from './refit.ts'
import { connect, disconnect } from './world.ts'

export type Leg={from:string;to:string;duration:number;burns:{offset:number;dv:Vec}[]}
const time=z.number().min(0).max(LIMIT),amount=z.number().min(0).max(1e8),component=z.number().min(-1e6).max(1e6)
const quantity=amount.multipleOf(.000001)
const burns=z.array(z.strictObject({offset:time,dv:z.tuple([component,component,component])})).min(1).max(32)
const leg=z.strictObject({from:name,to:name,duration:time,burns})
const registration=z.strictObject({procedure:name,leg,reserve:amount.optional(),maxPayload:amount.optional(),maxMass:amount.optional(),
  maxHeat:z.number().min(0).max(1).optional(),minCharge:amount.optional(),sensor:name.optional(),validUntil:time.optional(),
  onFailure:z.enum(['hold','abort']).optional(),port:z.int().min(0).max(31).optional(),peerPort:z.int().min(0).max(31).optional(),
  cruiseRestarts:z.int().min(0).max(4).optional(),
  radiusTolerance:z.number().min(0).max(1000).optional(),burnTolerance:z.number().min(0).max(5).optional(),timeTolerance:z.number().min(0).max(60).optional()})
type Procedure=z.infer<typeof registration>&{version:number}
const obligation=z.strictObject({shipment:name,from:name,to:name,via:z.array(name).max(7).optional(),resource:name,amount:quantity,due:z.tuple([time,time]),owner:name.optional()})
type Shipment=z.infer<typeof obligation>&{via:string[];owner:string;accepted:number}
const reference={shipment:name,leg:z.int().min(0).max(7).optional()}
const version={procedure:name,version:z.int().positive()}
const assignment=z.strictObject({asset:name,...reference,departure:time,arrival:time,amount:quantity.optional(),claim:name.optional()})
const repeat=z.strictObject({...reference,burns:burns.optional()})
const schedule=z.strictObject({asset:name,...version,...repeat.shape,demonstration:z.boolean(),repeats:z.array(repeat).min(1).max(31).optional(),
  risk:z.string().trim().min(8).max(256).optional()})
interface Envelope {
  configuration:string;body:string;radius:number;angle:number;velocity:Vec;mass:number;payload:number;resource:string;crew:number;heat:number;fuel:number
}
type Phase='assigned'|'scheduled'|'loading'|'loaded'|'cruise'|'approach'|'latched'|'unloading'|'complete'|'held'|'aborted'|'cancelled'
interface Flight {
  flight:string;asset:string;shipment:string;leg:number;from:string;to:string;resource:string;amount:number;departure:number;arrival:number
  start:number;end:number;phase:Phase;time:number;step:number;next:number;auth:Grant;claim?:string;sourceFlight?:string;load?:string;unload?:string
  procedure?:string;version?:number;burns?:Leg['burns'];demonstration?:boolean;certificate?:string;risk?:string;envelope?:Envelope
  index:number;delivered:number;reason?:string;boots?:number;parity?:number;restarts?:number;departed?:number;rcs:number
}
interface Report {
  flight:string;asset:string;shipment:string;leg:number;phase:Phase;time:number;step:number;departure:number;arrival:number;amount:number;delivered:number
  reason?:string;procedure?:string;version?:number;demonstration?:boolean;envelope?:Envelope;receivedAt?:number
}
interface Delivery {
  ship:string;flight:string;shipment:string;leg:number;from:string;to:string;resource:string;amount:number;local:number;freshKg:number;time:number;departure:number;exit?:number
  due:[number,number];onTime:boolean;final:boolean;windows:number[]
}
interface Approach {asset:string;to:string;flight?:string;start:number;next:number;port:number;peerPort:number;rcs:number;ground:boolean}
export interface Transport {
  shipments:Record<string,Shipment>;procedures:Record<string,Procedure[]>;flights:Record<string,Flight>;active:string[]
  reports:Record<string,Report>;certificates:string[];approaches:Record<string,Approach>;deliveries:Delivery[];yard:Yard
}
export function init():Transport {
  return {shipments:{},procedures:{},flights:{},active:[],reports:{},certificates:[],approaches:{},deliveries:[],yard:yard()}
}
export function deliveries(w:World) {return w.transport.deliveries}
const terminal=(phase:Phase)=>phase==='complete'||phase==='held'||phase==='aborted'||phase==='cancelled'
export function busy(w:World,a:Asset) {
  const t=w.transport
  if(t.yard.jobs[a.id]||t.approaches[a.id])return true
  for(const id of t.active){const f=t.flights[id];if(f.asset===a.id&&f.phase!=='assigned'&&f.phase!=='scheduled'&&!terminal(f.phase))return true}
  return false
}
function shipment(w:World,id:string) {
  const s=w.transport.shipments[id]
  if(!s)fail('SHIPMENT','Unknown shipment')
  return s
}
function get(w:World,p:{procedure:string;version:number}) {
  const v=w.transport.procedures[p.procedure]?.[p.version-1]
  if(!v)fail('PROCEDURE','Unknown procedure version')
  return v
}
function grant(w:World,who:Access):Grant {return {...('until' in who?who as Grant:w.grants[who.grant])}}

// No booking, progress, shortfall or test result is projected from the private
// calendar. A delayed duplicate cannot roll a flight back or count it twice.
export function received(w:World,id:string,tag:string,data:Data) {
  if(tag!=='route_flight')return
  const r=data as unknown as Report,t=w.transport,prior=t.reports[r.flight]
  if(r.asset!==id||prior&&prior.step>=r.step)return
  t.reports[r.flight]={...r,receivedAt:w.now}
}
function report(w:World,f:Flight,phase:Phase,reason?:string) {
  f.phase=phase;f.reason=reason;f.time=w.now;f.step++
  const {flight,asset,shipment,leg,time,step,departure,arrival,amount,delivered,procedure,version,demonstration}=f
  const data={flight,asset,shipment,leg,phase,time,step,departure,arrival,amount,delivered,reason,procedure,version,demonstration,
    envelope:phase==='complete'&&demonstration?f.envelope:undefined,certificate:f.certificate,sourceFlight:f.sourceFlight,risk:f.risk,rcs:f.rcs}
  if(emit(w,asset,'route_flight',data))received(w,asset,'route_flight',data)
}
function publicShipment(w:World,s:Shipment,rows:Report[]) {
  let accepted=0,complete=false,latest:Report|undefined
  for(const r of rows) {
    if(r.leg===s.via.length){accepted+=r.delivered;complete||=r.phase==='complete'}
    if(!latest||r.time>=latest.time)latest=r
  }
  const status=(accepted>=s.amount-EPS&&(s.amount>0||complete))?'accepted':w.now>s.due[1]?'overdue':accepted?'partial':'pending'
  return {...s,accepted,status,latest}
}
export function summary(w:World):Data[] {
  const groups:Record<string,Report[]>={}
  for(const row of Object.values(w.transport.reports))(groups[row.shipment]??=[]).push(row)
  return Object.values(w.transport.shipments).map(s=>publicShipment(w,s,groups[s.shipment]??[]))
}
function endpoint(w:World,id:string) {
  if(!Object.hasOwn(w.seen,id))fail('ADDRESS','Unknown endpoint; await a telemetry address')
}
function validateBurns(list:Leg['burns'],duration:number) {
  let prior=-1
  for(const b of list){
    if(!norm(b.dv)||tick(b.offset)<=prior||tick(b.offset)>duration||prior<0&&tick(b.offset)!==0)fail('BURNS','Supply ordered nonzero burns from offset 0 through duration')
    prior=tick(b.offset)
  }
}
function vehicle(w:World,a:Asset) {
  if(a.kind!=='ship'||a.suspended||a.status!=='operational'||a.flight.status==='destroyed'||clearance(w,a)==='failed'||!engineFactor(a.flight))fail('DISABLED','Unavailable hull or failed hardware')
}
function assign(w:World,who:Access,p:z.infer<typeof assignment>) {
  const t=w.transport,a=asset(w,p.asset),s=shipment(w,p.shipment),i=p.leg??0,path=[s.from,...s.via,s.to],from=path[i],to=path[i+1]
  vehicle(w,a)
  if(!to||from===a.id||to===a.id)fail('LEG','Invalid leg or vehicle is an endpoint')
  const n=p.amount??s.amount,kgLoad=n*kg(s.resource),departure=tick(p.departure),arrival=tick(p.arrival),auth=grant(w,who)
  validate(s.resource,n,true)
  const start=tick(departure-kgLoad),end=tick(arrival+63+kgLoad)
  if(start<w.now||departure>=arrival||arrival>w.horizon||end>=auth.until)fail('WINDOW','Need 1 s/kg loading, positive flight and authority through latch and unload')
  if(n>s.amount||(!n&&s.amount)||p.claim&&i)fail('MANIFEST','Invalid amount, or a handoff cannot substitute an unrelated claim')
  if(n>room(a,s.resource)+EPS&&!t.active.some(id=>t.flights[id].asset===a.id&&t.flights[id].end<=start))fail('CAPACITY','Manifest does not fit the carrier')
  let promised=0
  for(const other of Object.values(t.flights)) {
    if(other.shipment===s.shipment&&other.leg===i) {
      promised+=terminal(other.phase)?other.delivered:other.amount
      if(!terminal(other.phase))fail('BOOKED','This leg already has an assignment')
    }
    if(terminal(other.phase))continue
    if(other.asset===a.id&&start<other.end&&other.start<end)fail('BOOKED','Vehicle calendar conflict')
    const blocks=(site:string,lo:number,hi:number)=>site===other.from&&lo<other.departure&&other.start<hi||site===other.to&&lo<other.end&&other.arrival<hi
    if(blocks(from,start,departure)||blocks(to,arrival,end))fail('BERTH','Conflicting loading or arrival reservation')
  }
  if(n+promised>s.amount+EPS)fail('MANIFEST','Exceeds outstanding quantity on leg')
  const flight=uid(w,'flight'),f:Flight={flight,asset:a.id,shipment:s.shipment,leg:i,from,to,resource:s.resource,amount:n,departure,arrival,start,end,
    auth,claim:p.claim,phase:'assigned',time:w.now,step:0,next:departure,index:0,delivered:0,rcs:0}
  t.flights[flight]=f;t.active.push(flight);report(w,f,'assigned')
  return {flight,start,departure,arrival,end}
}
function configuration(w:World,a:Asset) {
  const f=a.flight
  return JSON.stringify([w.transport.yard.changes[a.id]??0,f.design.stages,f.design.build?.modules,f.design.build?.mounts,
    f.stages.length,a.modules,f.precision?.mode,a.stock.capacity,f.rig!.parts.map(p=>[p.id,p.mass,p.failed]),
    Object.values(w.reliability.parts[a.id]).map(x=>x.serial).sort()])
}
function rotated(v:Vec,angle:number):Vec {
  const c=Math.cos(angle),s=Math.sin(angle)
  return [v[0]*c-v[1]*s,v[0]*s+v[1]*c,v[2]]
}
function matches(w:World,a:Asset,f:Flight,p:Procedure,actual?:Envelope) {
  for(const id of w.transport.certificates) {
    const r=w.transport.reports[id],e=r.envelope!
    if(r.asset!==a.id||r.procedure!==p.procedure||r.version!==p.version||e.resource!==f.resource||e.payload+EPS<f.amount*kg(f.resource)||e.configuration!==configuration(w,a))continue
    if(actual) {
      const angle=actual.angle-e.angle
      if(e.body!==actual.body||Math.abs(actual.radius-e.radius)>(p.radiusTolerance??5)||actual.mass>e.mass+EPS||actual.crew!==e.crew||norm(sub(actual.velocity,rotated(e.velocity,angle)))>.2)continue
      if(f.burns!.some((b,i)=>norm(sub(b.dv,rotated(p.leg.burns[i].dv,angle)))>(p.burnTolerance??.2)))continue
    }
    return id
  }
  fail('UNQUALIFIED','No returned demonstration covering this version, hull, load and geometry')
}
function scheduleFlights(w:World,who:Access,p:z.infer<typeof schedule>) {
  const a=asset(w,p.asset),procedure=get(w,p),t=w.transport,auth=grant(w,who)
  vehicle(w,a)
  if(p.demonstration&&p.repeats)fail('DEMONSTRATION','A test authorizes one observed flight only')
  const runs=[p,...p.repeats??[]],plan=[]
  let prior=-1
  for(const run of runs) {
    const f=t.active.map(id=>t.flights[id]).find(x=>x.asset===p.asset&&x.shipment===run.shipment&&x.leg===(run.leg??0)&&x.phase==='assigned')
    if(!f||f.from!==procedure.leg.from||f.to!==procedure.leg.to)fail('ASSIGNMENT','Require matching assigned leg and endpoints')
    if(f.start<prior||f.start<w.now||f.end>=Math.min(auth.until,procedure.validUntil??LIMIT+1))fail('WINDOW','Expired, overlapping or unordered route run')
    const duration=tick(f.arrival-f.departure),list=run.burns??procedure.leg.burns,tol=p.demonstration?0:procedure.timeTolerance??1
    validateBurns(list,duration)
    if(Math.abs(duration-tick(procedure.leg.duration))>tol+EPS||list.length!==procedure.leg.burns.length||list.some((b,i)=>{
      const original=procedure.leg.burns[i]
      return Math.abs(b.offset-original.offset)>tol+EPS||(p.demonstration?norm(sub(b.dv,original.dv))>EPS:Math.abs(norm(b.dv)-norm(original.dv))>(procedure.burnTolerance??.2))
    }))fail('ENVELOPE','Changes exceed versioned phase or burn limits')
    if(f.amount*kg(f.resource)>(procedure.maxPayload??Infinity))fail('PAYLOAD','Exceeds procedure payload limit')
    const certificate=p.demonstration?undefined:matches(w,a,f,procedure)
    plan.push({f,list,certificate});prior=f.end
  }
  for(const {f,list,certificate} of plan) {
    Object.assign(f,{auth,procedure:p.procedure,version:p.version,burns:list,demonstration:p.demonstration,certificate,risk:p.risk,next:f.start})
    report(w,f,'scheduled')
  }
  return {flights:plan.map(x=>x.f.flight),validUntil:Math.min(auth.until,procedure.validUntil??w.horizon)}
}

function monitor(w:World,a:Asset,p:Procedure) {
  if(a.status!=='operational'||a.suspended||!computerOnline(a)||!factor(w,a,'avionics')||a.computer.guide||a.flight.controls.throttle||a.flight.precision?.ionWatts)fail('CONTROLLER','Flight controller unavailable')
  if(a.power.charge<(p.minCharge??0)||a.flight.heat>(p.maxHeat??1))fail('ENVIRONMENT','Power or thermal limit exceeded')
  if(p.sensor&&sense(a,a.computer.sensors)[p.sensor]?.value==null)fail('SENSOR',`No ${p.sensor} reading`)
}
function requireDeparture(w:World,a:Asset,f:Flight,p:Procedure) {
  vehicle(w,a);monitor(w,a,p)
  const status=clearance(w,a)
  if(status!=='ready'&&!f.risk)fail('TURNAROUND',`${status} required`)
  const b=asset(w,f.from),g=a.flight
  if(a.links.length!==1||!a.links.includes(b.id)||!b.links.includes(a.id)||b.status!=='operational'||b.suspended||g.body!==b.flight.body||g.status!==b.flight.status||
    norm(sub(g.v,b.flight.v))>.2||norm(sub(g.r,b.flight.r))>20||!factor(w,b,'port')||!count(g,'port')||!count(b.flight,'port'))fail('ORIGIN','Require sole physical link at open departure terminal')
  if(g.status!=='flying'&&(!g.design.legs||g.env?.damaged))fail('LANDING','Unserviceable surface gear')
  const index=g.design.stages.length-g.stages.length,s=g.stages[0],payload=f.amount*kg(f.resource)
  if(g.plant!.startsLeft[index]<f.burns!.length||g.plant!.work||a.power.charge<=.25*s.engines*f.burns!.length)fail('ENGINE','Ignition budget unavailable')
  const m=mass(g)-g.rig!.attached+(f.load?0:payload)
  if(m>(p.maxMass??Infinity))fail('MASS','Exceeds gross mass limit')
  const demand=f.burns!.reduce((sum,b)=>sum+norm(b.dv),0),exhaust=G0*engines[s.engine].isp
  const needed=-m*Math.expm1(-demand/exhaust)
  if(Math.min(s.fuel,free(w,a,'fuel'))+EPS<needed+(p.reserve??0))fail('RESERVE','Insufficient usable stage propellant after protecting cargo and reserve')
  // Budget separate translation feed, including the worst permitted terminal
  // corrections. A consigned bottle is not a source of manoeuvring gas.
  const orbital=w.seen[f.to].status==='flying'
  const ullage=f.burns!.length-(g.status==='flying'&&!g.plant!.settled?0:1)
  const jets=-m*Math.expm1(-(.1*ullage+(orbital?1.5:0))/(G0*240))
  if(jets>0&&(!count(g,'rcs')||free(w,a,'rcs')+EPS<jets)||orbital&&!count(g,'wheel'))fail('RCS','Reserve jets and working attitude control for ignition and capture')
}
function load(w:World,a:Asset,f:Flight,p:Procedure) {
  requireDeparture(w,a,f,p)
  const origin=w.assets[f.from]
  if(f.amount) {
    let claim=f.claim
    if(f.leg) {
      const predecessor=Object.values(w.transport.flights).find(x=>{
        if(x.shipment!==f.shipment||x.leg!==f.leg-1||!x.unload||x.to!==origin.id)return false
        const id=w.custody.transfers[x.unload].resultClaim
        return id&&(w.custody.claims[id]?.remaining??0)+EPS>=f.amount
      })
      if(!predecessor)fail('HANDOFF','No sufficient reserved consignment at the intermediate terminal')
      f.sourceFlight=predecessor.flight;claim=w.custody.transfers[predecessor.unload!].resultClaim
    } else if(claim&&w.custody.claims[claim]?.owner!==f.auth.actor&&!['director','solo'].includes(f.auth.role))fail('CLAIM','No custody right to source claim')
    f.load=startTransfer(w,origin,a,f.resource,f.amount,claim,f.auth.actor)
    report(w,f,'loading')
  } else report(w,f,'loaded')
  f.next=f.departure
}
function checkCargo(w:World,f:Flight) {
  if(!f.load)return
  const x=w.custody.transfers[f.load],id=x.resultClaim
  if(x.state!=='complete'||!id||(w.custody.claims[id]?.remaining??0)+EPS<f.amount)fail('MANIFEST','Loaded consignment not intact')
}
function burn(w:World,a:Asset,f:Flight,p:Procedure) {
  const list=f.burns!,b=list[f.index]
  if(tick(f.departure+b.offset)!==w.now)fail('WINDOW','Missed ignition')
  checkCargo(w,f);monitor(w,a,p)
  if(!f.index) {
    requireDeparture(w,a,f,p)
    const g=a.flight,actual:Envelope={configuration:configuration(w,a),body:g.body,radius:norm(g.r),angle:Math.atan2(g.r[1],g.r[0]),velocity:[...g.v],
      mass:mass(g)-g.rig!.attached,payload:f.amount*kg(f.resource),resource:f.resource,crew:a.ship.crew.length,heat:g.heat,fuel:g.stages[0].fuel}
    if(!f.demonstration)f.certificate=matches(w,a,f,p,actual)
    f.envelope=actual;f.boots=g.plant!.boots;f.parity=Math.floor(g.plant!.memoryErrors/4)
    disconnect(w,a.id,f.from)
    if(g.design.legs&&g.env&&!g.env.damaged)g.env.gear=true
  }
  const s=a.flight.stages[0],cost=-mass(a.flight)*Math.expm1(-norm(b.dv)/(G0*engines[s.engine].isp))
  if(free(w,a,'fuel')+EPS<cost+(p.reserve??0))fail('RESERVE','Burn would invade reserve')
  try {impulse(w,a,b.dv)} catch(e) {
    if(e instanceof Error&&e.constructor===Error)fail('IGNITION',e.message)
    throw e
  }
  if(!f.index){f.departed=w.now;report(w,f,'cruise')}
  f.index++;f.next=f.index<list.length?tick(f.departure+list[f.index].offset):f.arrival
}

// Terminal control is intentionally short-range. Port positions use real mass
// centres and keyed mating rotations. No guidance or orbit planning outside
// this envelope, and no position correction until the physical hard latch.
function available(a:Asset,index:number) {
  const mates=a.flight.berth!.mates
  if(mates.some(m=>m.port===index))return false
  // Commissioned co-moving links predate individually indexed captures.
  let prior=0
  for(let i=0;i<index;i++)if(!mates.some(m=>m.port===i))prior++
  return prior>=a.links.length-mates.length
}
function pairAt(w:World,a:Asset,b:Asset,port?:number,peerPort?:number,own?:Approach):Pair {
  if(a.links.length||a.flight.body!==b.flight.body||a.status!=='operational'||b.status!=='operational'||a.suspended||b.suspended||!computerOnline(a)||
     !a.modules.includes('port')||!b.modules.includes('port')||!factor(w,a,'port')||!factor(w,b,'port')||b.kind!=='ship'&&b.power.outage)
    fail('PORT','No operating free interface')
  const left=a.flight.rig!.parts.filter(p=>p.kind==='port').length,right=b.flight.rig!.parts.filter(p=>p.kind==='port').length
  for(let i=port??0;i<left&&(port===undefined||i===port);i++)for(let k=peerPort??0;k<right&&(peerPort===undefined||k===peerPort);k++) {
    if(!available(a,i)||!available(b,k)||Object.values(w.transport.approaches).some(j=>j!==own&&j.to===b.id&&j.peerPort===k))continue
    const pair=portPair(a.flight,b.flight,i,k)
    if(pair)return pair
  }
  fail('PORT','Incompatible, occupied, failed or buried ports')
}
function trim(w:World,a:Asset,j:Approach,dv:Vec) {
  const speed=norm(dv),g=a.flight
  if(!g.plant!.feedOpen||!count(g,'rcs')||!factor(w,a,'rcs')||speed>.6||j.rcs+speed>1.5||a.power.charge<=.1)fail('RCS','Terminal correction exceeds jet, energy or velocity budget')
  if(speed>0) {
    const charge=Math.ceil(-mass(g)*Math.expm1(-speed/(G0*240))*1e6)/1e6
    if(free(w,a,'rcs')<charge)fail('RCS','No free translation propellant')
    take(w,a,'rcs',charge,'terminal');g.v=add(g.v,dv);j.rcs+=speed
  }
  a.power.charge-=.1
}
function steer(w:World,a:Asset,b:Asset,j:Approach,pair:Pair) {
  const f=a.flight,g=b.flight,rig=f.rig!,elapsed=tick(w.now-j.start),q=compose(g.rig!.q,matingRotation(pair.right,pair.left,0))
  const angle=2*Math.acos(clamp(Math.abs(q.reduce((sum,x,i)=>sum+x*rig.q[i],0)),0,1))
  if(!f.plant!.bus.wheels||!count(f,'wheel')||norm(rig.omega)>DEG||norm(g.rig!.omega)>DEG||!factor(w,a,'avionics'))fail('ALIGNMENT','Wheel or rate limit')
  if(elapsed) {
    if(angle>30*DEG*10||a.power.charge<=angle*.2)fail('ALIGNMENT','Insufficient slew margin')
    a.power.charge-=angle*.2;rig.q=q;f.axis=fromBody(q,[0,0,1]);rig.omega=[0,0,0]
  }
  const tipA=fromBody(q,sub(pair.left.tip,properties(f,true).center)),tipB=fromBody(g.rig!.q,sub(pair.right.tip,properties(g,true).center))
  const normal=fromBody(compose(q,pair.left.q),[0,0,1]),distance=add(sub(g.r,f.r),sub(tipB,tipA))
  const correction=elapsed<60?scale(sub(distance,scale(normal,.16)),1/(60-elapsed)):scale(normal,.005)
  trim(w,a,j,add(sub(g.v,f.v),correction))
  if(elapsed===60) {
    const r=relativeReadings(a,b)
    if(!r.compatible||!r.corridor||r.gap>.4||r.lateral>.12||r.closing<0||r.closing>.2||Math.hypot(r.portVx,r.portVy)>.05||r.alignment>5||Math.abs(r.rollError)>8||r.spin>1)
      fail('CAPTURE','Outside port corridor or contact rates')
    f.berth!.selection!.since=f.t
  }
  j.next=tick(w.now+(elapsed===60?3:10))
}
function startApproach(w:World,a:Asset,b:Asset,port?:number,peerPort?:number,flight?:string) {
  const ground=b.flight.status==='landed'||b.flight.status==='pad',f=a.flight
  if(a===b||f.body!==b.flight.body||norm(sub(f.r,b.flight.r))>(ground?5:8)||norm(sub(f.v,b.flight.v))>.2)fail('MISS','Not in the terminal position and speed envelope')
  if(ground?f.status!=='landed'||!f.design.legs||!f.env?.gear:f.status!=='flying')fail('CONTACT','Need matching orbital states or safe physical landing on gear')
  if(f.controls.throttle||f.precision?.ionWatts||a.computer.guide||!factor(w,a,'avionics'))fail('CONTROLLER','Approach requires idle drives and avionics')
  const pair=pairAt(w,a,b,port,peerPort),j:Approach={asset:a.id,to:b.id,flight,start:w.now,next:tick(w.now+3),ground,port:pair.left.index,peerPort:pair.right.index,rcs:0}
  if(!ground) {
    if(sense(a,a.computer.sensors,b).range?.value==null)fail('SENSOR','No rendezvous radar')
    steer(w,a,b,j,pair)
  }
  f.berth!.selection={id:b.id,port:j.port,peerPort:j.peerPort};w.transport.approaches[a.id]=j
  return j
}
function approach(w:World,j:Approach) {
  const a=w.assets[j.asset],b=w.assets[j.to],f=a.flight,g=b.flight,pair=pairAt(w,a,b,j.port,j.peerPort,j)
  if(j.ground) {
    if(f.status!=='landed'||g.status!=='landed'&&g.status!=='pad'||norm(sub(f.r,g.r))>5||norm(sub(f.v,g.v))>.2)fail('CONTACT','Ground connection lost')
  } else {
    if(f.status!=='flying'||g.status!=='flying'||sense(a,a.computer.sensors,b).range?.value==null)fail('SENSOR','Lost rendezvous radar')
    if(w.now<tick(j.start+63)){steer(w,a,b,j,pair);return false}
    const r=relativeReadings(a,b)
    if(!r.captured||r.settle<3-EPS||!r.compatible||!r.corridor||r.gap>.4||r.lateral>.12||r.alignment>5||Math.abs(r.rollError)>8||r.spin>1||norm(sub(g.v,f.v))>.05)fail('CAPTURE','Unsettled ports')
    trim(w,a,j,sub(g.v,f.v))
  }
  connect(w,a.id,b.id);registerMate(a,b,pair.left,pair.right,0)
  delete f.berth!.selection;delete w.transport.approaches[a.id]
  emit(w,a.id,'latch',{to:b.id,flight:j.flight,port:j.port,peerPort:j.peerPort,rcs:j.rcs})
  return true
}
function unload(w:World,a:Asset,f:Flight) {
  checkCargo(w,f)
  report(w,f,'latched')
  if(!f.amount){report(w,f,'complete');return}
  const claim=w.custody.transfers[f.load!].resultClaim
  f.unload=startTransfer(w,a,w.assets[f.to],f.resource,f.amount,claim,f.leg<shipment(w,f.shipment).via.length?f.auth.actor:undefined)
  report(w,f,'unloading');f.next=f.end
}
function accept(w:World,f:Flight) {
  const job=w.custody.transfers[f.unload!]
  if(!job.delivered||f.delivered)return
  const s=shipment(w,f.shipment),final=f.leg===s.via.length,exit=w.checks[`${f.asset}:departed:haven`]
  f.delivered=job.delivered
  if(final){s.accepted+=f.delivered;stat(w,'shipmentKg',f.delivered*kg(f.resource))}
  const evidence:Delivery={ship:f.asset,flight:f.flight,shipment:s.shipment,leg:f.leg,from:f.from,to:f.to,resource:f.resource,amount:f.delivered,local:job.local,time:w.now,
    freshKg:job.freshKg,departure:f.departed!,exit:exit>=f.departed!&&exit<=w.now?exit:undefined,due:s.due,final,onTime:w.now>=s.due[0]&&w.now<=s.due[1],
    windows:(w.mission.windows??[]).flatMap(([lo,hi],i)=>exit>=f.departed!&&exit>=lo&&exit<=hi?[i]:[])}
  w.transport.deliveries.push(evidence);emit(w,f.asset,'handoff',{...evidence,claim:job.resultClaim})
}
function stop(w:World,f:Flight,phase:'cancelled'|'held'|'aborted',reason:string) {
  const a=w.assets[f.asset],j=w.transport.approaches[a.id]
  if(j?.flight===f.flight){delete a.flight.berth!.selection;delete w.transport.approaches[a.id]}
  const id=f.unload??f.load
  if(id&&w.custody.transfers[id].state==='active')cancelTransfer(w,id)
  if(f.unload)accept(w,f)
  const claim=f.load&&w.custody.transfers[f.load].resultClaim
  if(claim&&phase!=='held'&&(w.custody.claims[claim]?.remaining??0)>0)release(w,a,claim)
  report(w,f,phase,reason)
}
function processFlight(w:World,f:Flight) {
  if(f.phase==='assigned') {
    if(w.now>=f.departure)stop(w,f,'cancelled','No scheduled procedure by departure')
    return
  }
  const a=w.assets[f.asset],p=get(w,{procedure:f.procedure!,version:f.version!})
  if(f.phase==='scheduled'&&w.now<f.start)return
  if(f.phase==='unloading') {
    const job=w.custody.transfers[f.unload!]
    if(job.state==='complete'){accept(w,f);report(w,f,'complete');return}
    if(job.state!=='active')fail('UNLOAD','Interrupted receipt')
  }
  if(w.now>f.end||w.now===f.end&&f.phase==='unloading'||w.now>=f.auth.until)fail('DEADLINE','Run limit reached')
  if(a.suspended||a.status!=='operational'||a.flight.status==='destroyed')fail('INTERRUPTED','Vehicle lost or suspended')
  const plant=a.flight.plant!
  if(f.boots!==undefined&&plant.boots!==f.boots) {
    const traps=plant.boots-f.boots,used=(f.restarts??0)+traps
    const parity=Math.floor(plant.memoryErrors/4)
    if(f.phase!=='cruise'||!plant.faults.memory||f.parity!==parity-traps||plant.tripped||a.power.outage||used>(p.cruiseRestarts??0))
      fail('INTERRUPTED','Controller reset without valid cruise recovery authority')
    // A parity trap cuts the drives and sheds wheels. Never fire late or
    // assume an approach survived a reset. Only resume the unchanged burn list.
    if(plant.reset&&w.now<f.next)return
    checkCargo(w,f);monitor(w,a,p)
    if(a.power.charge<=traps+(p.minCharge??0))fail('ENERGY','Insufficient energy for onboard plan reload')
    a.power.charge-=traps;plant.bus.wheels=true
    f.restarts=used;f.boots=plant.boots;f.parity=parity
    emit(w,a.id,'route_restart',{flight:f.flight,used,chargeWh:traps,next:f.next})
  }
  if(f.phase==='cruise'&&(a.power.charge<(p.minCharge??0)||a.flight.heat>(p.maxHeat??1)||!factor(w,a,'avionics')))fail('ENVIRONMENT','Cruise exceeded power, thermal or controller limit')
  if(f.phase==='scheduled')load(w,a,f,p)
  if(f.phase==='loading') {
    const job=w.custody.transfers[f.load!]
    if(job.state==='complete')report(w,f,'loaded')
    else if(job.state!=='active'||w.now>=f.departure)fail('LOAD','Incomplete loading at departure')
  }
  if(w.now<f.next)return
  if((f.phase==='loaded'||f.phase==='cruise')&&f.index<f.burns!.length)burn(w,a,f,p)
  if(f.phase==='cruise'&&w.now===f.arrival) {
    checkCargo(w,f);monitor(w,a,p)
    const j=startApproach(w,a,w.assets[f.to],p.port,p.peerPort,f.flight)
    report(w,f,'approach');f.next=j.next
  } else if(f.phase==='approach') {
    monitor(w,a,p)
    const j=w.transport.approaches[a.id]
    if(approach(w,j)){f.rcs=j.rcs;unload(w,a,f)}else f.next=j.next
  }
}
export function due(w:World) {
  finishRefits(w)
  const t=w.transport
  for(const j of Object.values(t.approaches))if(!j.flight&&w.now>=j.next) {
    try {approach(w,j)} catch(e) {
      if(!(e instanceof Rejection))throw e
      delete t.approaches[j.asset];delete w.assets[j.asset].flight.berth!.selection
      emit(w,j.asset,'recovery_failed',{to:j.to,reason:e.message})
    }
  }
  let left=0
  for(const id of t.active) {
    const f=t.flights[id]
    if(!terminal(f.phase))try {processFlight(w,f)} catch(e) {
      if(!(e instanceof Rejection))throw e
      const policy=f.procedure?t.procedures[f.procedure][f.version!-1].onFailure:undefined
      stop(w,f,policy==='abort'?'aborted':'held',`${e.code}: ${e.message}`)
    }
    if(!terminal(f.phase))t.active[left++]=id
  }
  t.active.length=left
}
export function limit(w:World) {
  const t=w.transport
  let next=Infinity
  for(const id of t.active){const f=t.flights[id];if(!terminal(f.phase)&&f.next>w.now)next=Math.min(next,f.next)}
  for(const id in t.approaches)if(t.approaches[id].next>w.now)next=Math.min(next,t.approaches[id].next)
  for(const id in t.yard.jobs)if(t.yard.jobs[id].end>w.now)next=Math.min(next,t.yard.jobs[id].end)
  return next
}

export const tools:Tool[]=[
  tool('create_shipment','Declare an obligation; from, via and to are terminals. One typed quantity (kg or integral pieces), due [earliest,latest] mission seconds. Zero is a ferry or empty test.',obligation,['logistics','fleet'],(w,who,p)=>{
    if(w.transport.shipments[p.shipment])fail('DUPLICATE','Shipment exists')
    validate(p.resource,p.amount,true)
    const path=[p.from,...p.via??[],p.to]
    if(new Set(path).size!==path.length||p.due[1]<p.due[0]||p.due[1]<w.now)fail('SHIPMENT','Need distinct terminals and open due interval')
    for(const id of path)endpoint(w,id)
    const s={...p,owner:p.owner??who.actor,via:p.via??[],accepted:0}
    w.transport.shipments[p.shipment]=s;log(w,'shipment',{...s});return {shipment:s.shipment,legs:path.length-1}
  }),
  tool('assign_vehicle','Reserve one carrier and terminal slots for a zero-based shipment leg. Departure and arrival are absolute mission seconds, exclusive of 1 s/kg loading, capture and unloading. Optional partial amount.',assignment,['fleet','logistics'],assign,{remote:'asset'}),
  tool('register_procedure','Register an immutable test version. One leg, duration and ordered burn offsets in s, BCI dv m/s. Limits: kg, Wh, heat fraction, sensor channel, absolute validity, ports, tolerances m, m/s, s. Optional cruiseRestarts permits 0–4 memory-trap reloads during coast at 1 Wh each, never late burns.',registration,['dynamics','fleet'],(w,_,p)=>{
    endpoint(w,p.leg.from);endpoint(w,p.leg.to)
    if(p.leg.from===p.leg.to||tick(p.leg.duration)<=0||p.validUntil!==undefined&&p.validUntil<=w.now)fail('PROCEDURE','Invalid procedure endpoints or validity')
    validateBurns(p.leg.burns,tick(p.leg.duration))
    const versions=w.transport.procedures[p.procedure]??=[],version=versions.length+1
    versions.push(structuredClone({...p,version}));log(w,'procedure',{procedure:p.procedure,version});return {procedure:p.procedure,version}
  }),
  tool('qualify_route','Cite a returned completed demonstration. Coverage is restricted to this version, vehicle, hardware and observed load class.',z.strictObject({asset:name,...version,flight:name}),['fleet','dynamics'],(w,_,p)=>{
    const r=w.transport.reports[p.flight],v=get(w,p)
    if(!r?.demonstration||r.phase!=='complete'||!r.envelope||r.asset!==p.asset||r.procedure!==p.procedure||r.version!==p.version||(v.validUntil??Infinity)<=w.now)fail('EVIDENCE','No matching completed demonstration received')
    if(!w.transport.certificates.includes(p.flight))w.transport.certificates.push(p.flight)
    const certificate={...p,payload:r.envelope.payload,resource:r.envelope.resource,mass:r.envelope.mass}
    log(w,'qualified',certificate);return certificate
  }),
  tool('schedule_route','Authorize one demonstration or finite qualified runs on this hull. Each repeat references a separate booking; supply rephased burns explicitly. Risk reason waives inspection limits only, not failed hardware.',schedule,['fleet','dynamics'],scheduleFlights,{remote:'asset',review:true}),
  tool('cancel_route','Stop onboard execution and release outstanding loaded claim; does not return stock or reverse motion.',z.strictObject({asset:name,flight:name,reason:z.string().trim().min(1).max(256)}),['fleet','safety'],(w,_,p)=>{
    const f=w.transport.flights[p.flight]
    if(!f||f.asset!==p.asset||terminal(f.phase)&&f.phase!=='held')fail('FLIGHT','No cancellable flight on this asset')
    stop(w,f,'cancelled',p.reason);return {flight:f.flight}
  },{remote:'asset'}),
  tool('recover_vehicle','Explicit local latch with a nearby ship or installation. Fly into range first (orbit 8 m or landed 5 m; ≤0.2 m/s). No tow, repair or transfer is implied.',z.strictObject({asset:name,to:name,port:registration.shape.port,peerPort:registration.shape.peerPort}),['fleet','dynamics'],(w,who,p)=>{
    const a=asset(w,p.asset)
    if(a.kind!=='ship'||busy(w,a)||w.now+63>=grant(w,who).until)fail('BUSY','Need idle ship and terminal authority')
    const j=startApproach(w,a,asset(w,p.to),p.port,p.peerPort)
    return {to:j.to,latch:tick(j.start+(j.ground?3:63))}
  },{remote:'asset',review:true}),
  refitTool,
  tool('query_transport','Ground-known obligation and last received flight milestones; or published procedure version. Offset and limit apply to returned rows.',z.strictObject({shipment:name.optional(),procedure:name.optional(),version:z.int().positive().optional(),offset:z.int().nonnegative().optional(),limit:z.int().min(1).max(100).optional()}),[],(w,_,p)=>{
    const offset=p.offset??0,end=offset+(p.limit??20)
    if(p.procedure){const rows=w.transport.procedures[p.procedure]??[];return {procedure:get(w,{procedure:p.procedure,version:p.version??rows.length})}}
    if(p.shipment){
      const s=shipment(w,p.shipment),rows=Object.values(w.transport.reports).filter(r=>r.shipment===s.shipment)
      return {shipment:publicShipment(w,s,rows),flights:rows.slice(offset,end).map(r=>({...r,qualified:w.transport.certificates.includes(r.flight)})),more:end<rows.length}
    }
    const rows=summary(w);return {shipments:rows.slice(offset,end),more:end<rows.length}
  },{read:true}),
]
