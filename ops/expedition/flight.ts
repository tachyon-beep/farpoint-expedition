import { z } from 'zod'
import { elevation, slopeAt, spin } from '../../sim/environment.ts'
import { engines, mass } from '../../sim/flight.ts'
import { clamp, dot, G0, norm, scale, sub, unit } from '../../sim/math.ts'
import { ephemeris } from '../../sim/orbit.ts'
import { computerOnline, ignition, service } from '../../sim/plant.ts'
import { ion } from '../../sim/precision.ts'
import { count } from '../../sim/program.ts'
import { engineFactor } from '../../sim/rig.ts'
import type { State, Vec } from '../../sim/types.ts'
import { Rejection } from '../model.ts'
import { asset, DAY, emit, fail, name, tick, tool, type Access, type Asset, type Signal, type Tool, type World } from '../endurance/core.ts'
import { auxiliary, free, take } from '../endurance/custody.ts'
import { factor } from '../endurance/reliability.ts'
import { guard } from './cadence.ts'
import { page, pageFields, record, x, type Desk } from './core.ts'
import { separate, serviceable } from './engineering.ts'
import { dock } from './flight-dock.ts'
import { depart } from './launch.ts'
import * as pilot from './pilot.ts'
import { landingMargin } from './research.ts'
import { choice } from './survey.ts'
import { separation, subpoint, type Location } from './survey-sensor.ts'
import { ready } from './yard.ts'

const latitude=z.number().min(-90).max(90),longitude=z.number().min(-180).max(180)
const site=z.strictObject({lat:latitude,lon:longitude})
const fields={mode:z.enum(['orbit','land','approach','electric']),body:name.optional(),lat:latitude.optional(),lon:longitude.optional(),
  choice:name.optional(),alternate:site.optional(),maxSlope:z.number().min(0).max(45).optional(),
  altitude:z.number().min(150).max(1e8).optional(),mu:z.number().positive().max(1e22).optional(),
  target:name.optional(),port:z.int().min(0).max(31).optional(),peerPort:z.int().min(0).max(31).optional(),
  watts:z.number().positive().max(1000).optional(),retrograde:z.boolean().optional(),
  seconds:z.number().min(1).max(DAY).optional(),separateAt:z.number().positive().max(100000).optional(),
  throttle:z.number().positive().max(1).optional(),reserveKg:z.number().nonnegative().optional()}
const flightSchema=z.strictObject({asset:name,...fields})
export type Course=Omit<z.infer<typeof flightSchema>,'asset'>&{authorization?:number}
interface Trace {
  at:number;phase:string;quality:'fresh'|'unavailable';body:string;r:Vec;v:Vec;error:number;kg:number;fuel:number;heat:number
  aim:Vec;throttle:number;watts:number;settled:number;startsLeft:number;axis:Vec;damage:number
  effective?:{at:number;dv:number;axis:Vec;changed:boolean}
}
interface Leg extends Location {
  id:string;asset:string;start:number;from:string;origin:Location;destination:string;course:Course;access?:Access
  due:number;until:number;fact:number;phase:string;dv:number;flying:boolean;feedback:number;cycles:number;peakHeat:number
  short:boolean;direct:boolean;diverted:boolean;staged:boolean;boots:number;pressurizing?:number
  resuming?:boolean;previous?:{axis:Vec;output:number;aim:Vec};pending?:Trace;lastDv:number;trace:Trace[]
}
export interface FlightProof extends Location {
  id:string;asset:string;mode:Course['mode'];from:string;body:string;start:number;end:number;distance:number;ok:boolean;fact:number
  received?:number;reason:string;choice?:string;dv:number;feedback:number;cycles:number;authorization?:number;peakHeat:number
  error:number;diverted:boolean;trace:Trace[]
}
interface Guidance {active:Record<string,Leg>;history:FlightProof[];tests:Record<string,number>}
export function init():Guidance{return {active:{},history:[],tests:{}}}

// Quantized optical-inertial fixes, including measured relative centre and
// centre rate. The local control head is not a lookup of a planet's mass.
function measure(v:Vec,resolution:number):Vec {
  return [Math.round(v[0]*resolution)/resolution,Math.round(v[1]*resolution)/resolution,Math.round(v[2]*resolution)/resolution]
}
function cut(w:World,a:Asset){
  const f=a.flight
  f.controls.throttle=f.precision!.ionWatts=0;w.physics.firing[a.id]=false
  delete f.rig!.swivel;f.rig!.torque=[0,0,0];f.controls.mode='hold'
}
function finish(w:World,a:Asset,l:Leg,ok:boolean,reason:string){
  const service=x(w).flight,f=a.flight,b=x(w).system.bodies[f.body],point=subpoint(f,b)
  cut(w,a);delete service.active[a.id]
  if(f.status==='landed'){a.lat=point.lat;a.lon=point.lon}
  const result={id:l.id,asset:a.id,mode:l.course.mode,start:l.start,end:w.now,from:l.from,body:f.body,...point,
    distance:l.from===f.body?separation(l.origin,point)*b.radius:0,ok,reason,choice:l.diverted?undefined:l.course.choice,dv:f.expended-l.dv,
    error:l.course.mode==='land'?separation(l,point)*b.radius:l.trace.at(-1)?.error??0,
    feedback:l.feedback,cycles:l.cycles,diverted:l.diverted,peakHeat:l.peakHeat}
  const fact=record(w,'course_complete',result,a.id,[l.fact])
  const proof:FlightProof={...result,fact,authorization:l.course.authorization,trace:l.trace}
  service.history.push(proof)
  const seq=emit(w,a.id,'course_complete',result)
  if(seq)proof.received=seq
  else {
    // Traces live once in the journal. The packet still pays the wire size
    // of the complete attachment before the ground index may expose it.
    w.signals.at(-1)!.bytes=24+Buffer.byteLength(JSON.stringify(result))+Buffer.byteLength(JSON.stringify(l.trace))
  }
  a.reportAt=w.now
}
export function abort(w:World,a:Asset){
  const l=x(w).flight.active[a.id]
  if(l)finish(w,a,l,false,'Interrupted by command')
}
export function receive(w:World,s:Signal,seq:number){
  if(s.tag!=='course_complete')return
  const proof=x(w).flight.history.find(p=>p.id===s.data.id&&p.asset===s.asset)
  if(proof)proof.received=seq
}
export function limit(w:World){
  let next=Infinity
  const active=x(w).flight.active
  for(const id in active){const l=active[id];next=Math.min(next,l.due,l.until)}
  return next
}

/** Settle the write after a real integration interval, never at issuance.
 * No delta-v means no feedback credit. Pinned initial and phase-change
 * samples share a bounded ring with decimated steady flight measurements. */
export function advance(w:World){
  const active=x(w).flight.active
  for(const id in active){
    const a=w.assets[id],f=a.flight,l=active[id],s=l.pending
    l.peakHeat=Math.max(l.peakHeat,f.heat)
    if(f.status==='flying')l.flying=true
    if(!s||w.now<=s.at)continue
    const dv=f.expended-l.lastDv,axis=f.rig!.swivel?.axis??f.axis,prev=l.previous
    const output=s.watts||s.throttle
    const effective=dv>0&&output>0&&f.status==='flying'&&s.throttle===f.controls.throttle&&s.watts===f.precision!.ionWatts
    const changed=!!prev&&s.quality==='fresh'&&effective&&(Math.abs(prev.output-output)>1e-7||
      norm(sub(prev.aim,s.aim))>1e-5&&norm(sub(prev.axis,axis))>1e-5)
    if(changed)l.feedback++
    if(effective)l.previous={axis,output,aim:s.aim}
    s.effective={at:w.now,dv,axis,changed}
    if(l.trace.length<4||s.phase!==l.trace.at(-1)?.phase||l.cycles%40===0||s.quality!=='fresh'){
      if(l.trace.length===32)l.trace.splice(4,1)
      l.trace.push(s)
    }
    delete l.pending
  }
}

function navigate(w:World,a:Asset,l:Leg,fix:pilot.Fix):pilot.Response {
  const f=a.flight,p=l.course,bodies=x(w).system.bodies,body=bodies[f.body],to=bodies[l.destination]
  if(p.mode==='approach')return dock(w,a,asset(w,p.target!),l.access!,fix.mu,p.port,p.peerPort)
  if(p.mode==='electric'){
    const aim=scale(unit(fix.v),p.retrograde?-1:1)
    const error=1-dot(aim,f.axis)
    return {phase:error>.005?'acquire':'electric',interval:error>.005?1:5,error,acceleration:aim,done:w.now>=l.until}
  }
  const altitude=norm(fix.r)-fix.radius
  if(!l.flying||altitude<6&&w.now-l.start<8&&l.phase!=='descend'){
    return {phase:'lift',interval:.5,error:altitude,acceleration:scale(unit(fix.r),l.short?.35:1.3)}
  }
  if(body!==to){
    const child=body.parent===to.id?body:to,direction=body===child?-1:1
    const rail=ephemeris(child.id,f.t,f.precision)
    const center:State={r:measure(scale(rail.r,direction),1),v:measure(scale(rail.v,direction),1000)}
    if(!l.direct&&dot(unit(fix.r),unit(sub(center.r,fix.r)))<.15)return pilot.depart(fix,center.r)
    l.direct=true
    return pilot.transfer(fix,center,to.radius)
  }
  // A patch can occur at high closing speed. Continue braking to the same
  // arrival shell in the translated frame before flying around the limb.
  if(l.direct&&altitude>1800)return pilot.transfer(fix,{r:[0,0,0],v:[0,0,0]},to.radius)
  l.direct=false
  if(p.mode==='orbit')return pilot.inject(fix,p.altitude??10000)
  if(a.computer.sensors.faults.radar||!f.plant!.bus.payload)fail('RADAR','Landing sensor unavailable')
  // The leg frame and radar must track local vertical independently from
  // thrust vectoring. Wheel saturation limits the real slew in the rig.
  f.controls.mode='radial'
  if(f.env&&f.design.legs&&!f.env.damaged)f.env.gear=true
  let point=pilot.surface(l.lat,l.lon,fix.spin*f.t)
  // Down-looking radar only; no terrain preview at dispatch or across a
  // limb. A diversion is limited to the second pre-authorized footprint.
  const range=pilot.separation(point,fix.r)*fix.radius
  if(altitude<20000&&range<Math.min(1500,2*altitude+20)&&!l.diverted&&p.alternate&&dot(unit(fix.r),f.axis)>.58){
    const slope=Math.round(10*slopeAt(to,l.lat,l.lon))/10
    if(slope>(p.maxSlope??8)*landingMargin(w,a.id)){
      l.lat=p.alternate.lat;l.lon=p.alternate.lon;l.diverted=true
      point=pilot.surface(l.lat,l.lon,fix.spin*f.t)
      const evidence={id:l.id,slope,lat:l.lat,lon:l.lon}
      l.fact=record(w,'course_diverted',evidence,a.id,[l.fact]);emit(w,a.id,'course_diverted',evidence)
    }
  }
  const final=range<10&&altitude<20000
  if(final&&altitude<100&&dot(unit(fix.r),f.axis)<.58)fail('RADAR','Leg frame outside radar field')
  const local=final?Math.round(elevation(to.id,l.lat,l.lon)*10)/10:0
  return pilot.land(fix,point,local,l.short,l.phase==='descend'&&final)
}

function actuate(w:World,a:Asset,l:Leg,fix:pilot.Fix,response:pilot.Response){
  const f=a.flight,rig=f.rig!,plant=f.plant!,s=f.stages[0],p=l.course,kg=mass(f)
  const aim=unit(response.acceleration)
  if(p.mode==='electric'){
    // Only restore shed circuits after an actual boot, with an energy
    // margin. A deliberate isolation is not a request for automatic reset.
    if(l.resuming&&a.power.charge>=5){
      service(a,{op:'bus',circuit:'wheels',on:true})
      service(a,{op:'bus',circuit:'payload',on:true})
      delete l.resuming
    }
    if(!plant.bus.payload||!plant.bus.wheels||!plant.feedOpen||a.power.charge<.5){
      ion(f,0);response.phase='shed';response.interval=1
    }else{
      f.controls.mode=p.retrograde?'retrograde':'prograde'
      const watts=response.error<=.005?p.watts??500:0
      if(watts){
        if(plant.work||!s||free(w,a,'electric')<=1e-8)fail('FEED','Ion supply or drive unavailable')
        auxiliary(w,a,'electric',()=>ion(f,watts))
      }else ion(f,0)
    }
  }else if(response.phase!=='capture'){
    const available=s&&factor(w,a,'engine')*engineFactor(f)*engines[s.engine].thrust*s.engines
    const budget=free(w,a,'fuel')-(p.reserveKg??0)
    if(!available||s.fuel<=1e-8||budget<=1e-8)fail('ENGINE','No free propellant or thrust path')
    if(!plant.settled&&f.status==='flying'){
      if(!l.pressurizing){
        if(!count(f,'rcs')||!factor(w,a,'rcs'))fail('FEED','Require a pressure-settling manifold')
        // Symmetric opposed vents compress a diaphragm; no velocity kick.
        take(w,a,'rcs',-kg*Math.expm1(-.1/(240*G0)),'rcs');l.pressurizing=tick(w.now+2);l.due=l.pressurizing;l.phase='settle';return
      }
      if(w.now<l.pressurizing)return
      plant.settled=120;delete l.pressurizing
    }
    const swivel=rig.swivel??={axis:f.axis,aim}
    swivel.aim=aim
    const alignment=clamp(dot(swivel.axis,aim),0,1)
    // An idling pilot flame keeps the engine lit during a finite slew.
    // Never assign a body axis, velocity or contact state in guidance.
    const desired=norm(response.acceleration)*kg/available*alignment**3
    // A restricted line can deliver a larger fraction of demand at lower
    // throttle. Bound a protected burn by rated flow, not the last fix's flow.
    const ceiling=p.reserveKg?engines[s.engine].thrust*s.engines*(rig.upgrade?.thrust??1):available
    const max=budget*engines[s.engine].isp*G0/(ceiling*response.interval)
    const throttle=Math.min(p.throttle??1,max,Math.max(1e-7,desired))
    if(!f.controls.throttle){
      try{ignition(a,throttle)}catch(e){
        if(!(e instanceof Error)||e.constructor!==Error)throw e
        fail('IGNITION',e.message)
      }
    }
    f.controls.throttle=throttle
  }
  const stage=f.design.stages.length-f.stages.length
  l.cycles++;l.phase=response.phase;l.due=tick(w.now+response.interval);l.lastDv=f.expended
  l.pending={at:w.now,phase:l.phase,quality:response.phase==='shed'?'unavailable':'fresh',r:fix.r,v:fix.v,body:fix.body,
    error:response.error,kg,fuel:s?.fuel??0,heat:f.heat,aim,throttle:f.controls.throttle,watts:f.precision!.ionWatts,
    settled:plant.settled,startsLeft:plant.startsLeft[stage],axis:f.axis,damage:rig.parts.reduce((n,p)=>n+Number(p.failed),0)}
}
function cycle(w:World,a:Asset,l:Leg){
  const f=a.flight,p=l.course,b=x(w).system.bodies[f.body]
  if(a.status!=='operational'||a.suspended||f.status==='destroyed')return finish(w,a,l,false,'Hull lost or suspended')
  if(!l.flying&&w.now-l.start>=12)return finish(w,a,l,false,'Failed to clear ground support')
  if(l.flying&&f.status==='landed'){
    const error=separation(l,subpoint(f,b))*b.radius
    const damaged=f.env?.damaged||f.rig!.parts.some(part=>part.failed)
    const ok=!damaged&&p.mode==='land'&&f.body===l.destination&&error<=10*landingMargin(w,a.id)
    return finish(w,a,l,ok,ok?'Touchdown':damaged?'Damaged on arrival':'Off-target touchdown')
  }
  if(w.now>=l.until){
    const ok=p.mode==='electric'&&f.expended>l.dv
    return finish(w,a,l,ok,ok?'Electric interval complete':'Time limit')
  }
  if(l.access&&w.now>=w.grants[l.access.grant].until)return finish(w,a,l,false,'Control authority expired')
  if(l.due>w.now)return
  if(p.authorization!==undefined&&!guard(w,a.id))return finish(w,a,l,false,'Route no longer eligible')
  if(!computerOnline(a)||!factor(w,a,'avionics')||l.boots!==f.plant!.boots){
    if(p.mode!=='electric')return finish(w,a,l,false,'Controller offline or reset')
    cut(w,a);l.resuming=true;l.boots=f.plant!.boots;l.due=tick(w.now+1);l.phase='shed';return
  }
  if(a.computer.sensors.faults.nav||a.computer.sensors.faults.imu||a.computer.sensors.faults.fuel)fail('CONTROL','Flight instrument unavailable')
  if(f.stages.length>1&&l.flying&&(!f.stages[0].fuel||!l.staged&&p.separateAt!==undefined&&f.expended-l.dv>=p.separateAt)){
    if(p.reserveKg&&free(w,a,'fuel')-f.stages[0].fuel<p.reserveKg-1e-9)fail('RESERVE','Separation would leave less than the fuel reserve')
    cut(w,a);const booster=separate(w,a);l.staged=true
    l.fact=record(w,'course_separation',{id:l.id,booster:booster.id},a.id,[l.fact])
  }
  const mu=p.mu&&l.destination===b.id?p.mu:b.id==='haven'?1e9:b.id==='lune'?1.2e6:0
  if(!mu&&p.mode!=='electric')fail('GRAVITY','Supply a navigation gravity estimate')
  const resolution=p.mode==='land'?landingMargin(w,a.id):1
  const fix={r:measure(f.r,50*resolution),v:measure(f.v,2000*resolution),body:f.body,spin:spin(b),mu,radius:b.radius}
  const response=navigate(w,a,l,fix)
  if(response.done)return finish(w,a,l,true,response.phase==='capture'?'Hard latch':'Insertion')
  actuate(w,a,l,fix,response)
}
export function due(w:World){
  const active=x(w).flight.active
  for(const id in active){
    const a=w.assets[id],l=active[id]
    try{cycle(w,a,l)}catch(e){
      if(!(e instanceof Rejection))throw e
      finish(w,a,l,false,e.message)
    }
  }
}

/** One explicit test authorization per supervised dispatch. The recurring
 * service path is private and must revalidate its qualified route in flight. */
export function dispatch(w:World,a:Asset,p:Course,access?:Access):void {
  const service=x(w).flight,f=a.flight,body=x(w).system.bodies[f.body],test=p.authorization===undefined
  if(!serviceable(a)||!ready(w,a.id)||a.kind!=='ship'||a.status!=='operational'||a.suspended||!computerOnline(a)||!factor(w,a,'avionics'))fail('OFFLINE','Require a serviceable, powered and released hull')
  if(service.active[a.id]||a.computer.guide||a.stock.line||f.controls.throttle||f.precision!.ionWatts||f.berth!.selection?.since!==undefined)fail('BUSY','Already under control, contact or transfer')
  if(test&&x(w).family!=='sandbox'&&(service.tests[a.id]??0)>=8)fail('TRIAL','Supervised flight allowance exhausted')
  const chosen=p.choice?choice(w,p.choice):undefined,destination=chosen?.body??p.body??f.body,to=x(w).system.bodies[destination]
  const origin=subpoint(f,body),lat=chosen?.lat??p.lat??0,lon=chosen?.lon??p.lon??0
  if(!to||body!==to&&to.parent!==body.id&&body.parent!==to.id)fail('ROUTE','Use local or parent–satellite guidance')
  if(p.choice&&(!chosen||p.mode!=='land'||p.body&&p.body!==destination||p.lat!==undefined&&p.lat!==lat||p.lon!==undefined&&p.lon!==lon))fail('CHOICE','Use the selected footprint')
  if(p.mode==='approach'&&(!access||!p.target||p.target===a.id))fail('TARGET','Name a separate peer for capture')
  if(p.mode!=='electric'&&!f.rig?.hull)fail('VECTOR','Require an engineered deep-throttle manifold')
  if(p.mode==='electric'||p.mode==='approach'){
    if(f.status!=='flying'||body!==to)fail('FLIGHT','Requires local free flight')
    if(p.mode==='electric'&&(!p.seconds||!free(w,a,'electric')||!f.plant!.bus.payload||!f.plant!.bus.wheels))
      fail('FEED','Specify electric duration, ion feed, active payload and wheels')
  }
  if(f.status==='flying'&&a.links.length)fail('LATCH','Release from the assembly first')
  const grant=access? w.grants[access.grant]:undefined
  const until=tick(w.now+(p.seconds??14400))
  if(until>w.horizon||grant&&until>grant.until)fail('LEASE','Require authority for the full course interval')
  if(f.status!=='flying')depart(w,a)
  const id=`course_${a.id}_${test?(service.tests[a.id]??0)+1:'d'+Math.round(w.now*1e6)}`
  const fact=record(w,'course_dispatch',{id,course:p,until,access},a.id,chosen?[chosen.fact]:[])
  const short=body===to&&f.status!=='flying'&&p.mode==='land'&&separation(origin,{lat,lon})*body.radius<5000
  f.controls.mode='hold'
  service.active[a.id]={id,asset:a.id,start:w.now,origin,from:f.body,lat,lon,destination,course:p,access,due:w.now,until,fact,
    phase:'armed',dv:f.expended,lastDv:f.expended,flying:f.status==='flying',feedback:0,cycles:0,peakHeat:f.heat,short,
    direct:false,diverted:false,staged:false,boots:f.plant!.boots,trace:[]}
  if(test)service.tests[a.id]=(service.tests[a.id]??0)+1
  emit(w,a.id,'course_armed',{id,mode:p.mode,until,destination});a.reportAt=w.now
  due(w)
}
export function sample(w:World,a:Asset){
  const l=x(w).flight.active[a.id]
  return l?{id:l.id,mode:l.course.mode,phase:l.phase,until:l.until,cycles:l.cycles,feedback:l.feedback,last:l.trace.at(-1)}:{}
}
export function report(w:World){
  const service=x(w).flight
  return {active:Object.keys(service.active),flights:service.history.map(({trace,...flight})=>flight)}
}
export const tools:Tool[]=[
  tool('fly_course','Authorize one bounded feedback flight. Orbit altitude m, land by choice or degrees, approach by peer, or electric by seconds and watts. Separate at integrated m/s. No guaranteed arrival.',flightSchema,['dynamics','fleet'],(w,who,{asset:id,...p})=>{
    dispatch(w,asset(w,id),p,who);return {asset:id,mode:p.mode,dispatched:w.now}
  },{remote:'asset',review:true}),
  tool('query_courses','Delivered course outcomes; request a course id for sampled guidance history.',z.strictObject({...pageFields,asset:name.optional(),id:z.string().max(80).optional()}),['dynamics','fleet','engineering','science','safety'],(w,who,p)=>{
    const scope=w.grants[who.grant].assets
    const history=x(w).flight.history.filter(l=>l.received&&(!scope||scope.includes(l.asset))&&(!p.asset||p.asset===l.asset)&&(!p.id||l.id===p.id))
    return page(history.map(({trace,fact,authorization,...l})=>p.id?{...l,trace}:l),p)
  },{read:true})]
export function go(d:Desk,asset:string,p:Course){
  d.issue('fly_course',{asset,...p});d.wait(d.now()+(p.seconds??14400)+60)
}
