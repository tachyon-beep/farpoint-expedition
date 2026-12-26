import { z } from 'zod'
import { trim } from '../../sim/environment.ts'
import { chute, engines, mass, stage } from '../../sim/flight.ts'
import { add, G0, norm } from '../../sim/math.ts'
import { computerOnline, ignition, service } from '../../sim/plant.ts'
import { ion } from '../../sim/precision.ts'
import { count } from '../../sim/program.ts'
import { engineFactor, mechanicalAction } from '../../sim/rig.ts'
import type { Vec } from '../../sim/types.ts'
import { instructionSchema, type Instruction } from '../instruction.ts'
import { cycle, install, instructions, nextCycle, procedureSchema, type Machine } from '../procedure.ts'
import { calibrate, requestTracking, sense, type Sensors } from '../sensors.ts'
import { asset, emit, fail, name, stat, tick, tool, type Asset, type Data, type World } from './core.ts'
import { auxiliary, free, sync, take } from './custody.ts'
import { factor, ignition as wear } from './reliability.ts'
import { busy } from './transport.ts'
import { disconnect, linked } from './world.ts'
import { profile } from '../expedition/bridge.ts'

export interface Computer {
  sensors:Sensors;guide?:Machine;target?:string;resetAtInstall?:number
  nextListen:number;txFree:number;rxFree:number;dropped:number
}
function ready(w:World,a:Asset) {
  if(a.kind!=='ship'||a.status!=='operational'||a.suspended||!computerOnline(a)||!factor(w,a,'avionics'))fail('OFFLINE','No active flight controller')
}
/** Impulsive regime for explicitly supplied velocity discontinuities, not a
 * target seeker. Paired settling jets cancel their net impulse; their exhaust
 * and ignition energy still have to come from the departing vehicle. */
export function impulse(w:World,a:Asset,dv:Vec) {
  const f=a.flight,p=f.plant!,s=f.stages[0],speed=norm(dv)
  ready(w,a)
  if(!speed||!Number.isFinite(speed))fail('VECTOR','Require a finite nonzero BCI vector')
  if(a.links.length||f.controls.throttle||f.precision?.ionWatts) fail('CONNECTED','Release and cut drives before an impulse')
  if(!s||!engineFactor(f)||!factor(w,a,'engine')||!p.feedOpen)fail('ENGINE','No working engine and feed')
  const kg=mass(f),ullage=p.settled||f.status!=='flying'?0:-kg*Math.expm1(-.1/(240*G0))
  if(ullage&&(!count(f,'rcs')||free(w,a,'rcs')<ullage))fail('SETTLE','Unsettled propellant without auxiliary jets or gas')
  const fuel=-(kg-ullage)*Math.expm1(-speed/(G0*engines[s.engine].isp))
  if(fuel>s.fuel||fuel>free(w,a,'fuel'))fail('FUEL','Impulse exceeds available active-stage propellant')
  const previous=p.settled
  p.settled=120
  try {ignition(a,1)} catch(err){p.settled=previous;throw err}
  if(ullage)take(w,a,'rcs',ullage,'rcs')
  s.fuel-=fuel;f.status='flying';f.expended+=speed;f.v=add(f.v,dv)
  sync(w,a);wear(w,a,fuel);stat(w,'burns');stat(w,'deltaV',speed)
  emit(w,a.id,'impulse',{dv,fuel,ullage,body:f.body,remaining:s.fuel})
}

const controls=new Set(['stage','cut','chute','control','safe','ion','attitude','rcs','feed','power','trim','settle','desaturate',
  'calibrate','track','sampling','bus','antenna','valve','recycle','radiator','reset','target','release'])
export function validateControls(toolName:string,data:Data) {
  if(toolName!=='flight_command'&&toolName!=='load_guidance')return
  const actions=toolName==='load_guidance'?instructions(procedureSchema.parse(data.program)):[instructionSchema.parse(data.action)]
  for(const cmd of actions)if(!controls.has(cmd.op)||toolName==='load_guidance'&&cmd.op==='release')fail('SCOPE','Use a separately authorized work, service or custody operation')
}
function cut(w:World,a:Asset) {a.flight.controls.throttle=0;a.flight.precision!.ionWatts=0;w.physics.firing[a.id]=false}
function command(w:World,a:Asset,cmd:Instruction,automatic=false) {
  const f=a.flight,c=a.computer
  if(w.x){
    if(w.x.flight.active[a.id]){
      if(cmd.op!=='cut'&&cmd.op!=='safe')fail('BUSY','Abort active guidance before taking control')
      profile().abort(w,a)
    }
    if((cmd.op==='rcs'||cmd.op==='stage'||cmd.op==='ion'&&cmd.watts||cmd.op==='control'&&cmd.throttle)&&!profile().yard.ready(w,a.id))
      fail('SERIAL','Complete yard acceptance before dispatch')
    if(cmd.op==='release'||cmd.op==='rcs'||cmd.op==='settle'||automatic&&cmd.op==='stage'||
      f.status!=='flying'&&(cmd.op==='stage'||cmd.op==='ion'||cmd.op==='control'&&cmd.throttle))
      fail('CLEARANCE','Use the range, berth or supervised separation procedure')
  }
  if(cmd.op==='cut'||cmd.op==='safe') {
    cut(w,a);if(!automatic)delete c.guide
    if(cmd.op==='safe'){a.power.economy=true;f.plant!.antenna='omni';f.plant!.bus.payload=false}
    return
  }
  ready(w,a)
  if(busy(w,a)||(!automatic&&c.guide))fail('BUSY','Cut guidance or complete active flight first')
  if(a.links.length&&['stage','chute','rcs','ion','settle'].includes(cmd.op))fail('CONNECTED','Release before maneuvering')
  switch(cmd.op) {
    case 'target':if(cmd.id)asset(w,cmd.id);c.target=cmd.id??undefined;break
    case 'control': {
      const {op,...settings}=cmd
      if(!Object.keys(settings).length)fail('CONTROL','Specify an actuator')
      if(cmd.throttle){
        if(f.precision!.ionWatts||!factor(w,a,'engine')||linked(w,a.id).some(s=>s!==a&&(s.kind!=='ship'||s.flight.controls.throttle)))fail('ENGINE','No available thrust authority')
        ignition(a,cmd.throttle)
      }
      Object.assign(f.controls,settings)
      if(!cmd.mode&&(cmd.heading!==undefined||cmd.pitch!==undefined))f.controls.mode='pitch'
      break
    }
    case 'release':disconnect(w,a.id,cmd.id);break
    case 'stage':if(w.x)profile().separate(w,a);else stage(f);break
    case 'chute':chute(f);break
    case 'rcs':auxiliary(w,a,'rcs',()=>mechanicalAction(f,cmd));break
    case 'attitude': case 'feed':mechanicalAction(f,cmd);break
    case 'ion':
      if(cmd.watts&&f.controls.throttle)fail('ENGINE','Cut chemical propulsion first')
      if(cmd.watts)auxiliary(w,a,'electric',()=>ion(f,cmd.watts));else ion(f,0)
      break
    case 'trim':trim(f,cmd);break
    case 'power':if(cmd.arrays)a.power.arrays=cmd.arrays;if(cmd.economy!==undefined)a.power.economy=cmd.economy;break
    case 'sampling':a.cadence=cmd.seconds;a.reportAt=w.now;break
    case 'track':requestTracking(a,c.sensors,cmd.seconds);a.reportAt=w.now;break
    case 'calibrate':calibrate(a,c.sensors,cmd.instrument);break
    case 'settle':case 'desaturate':auxiliary(w,a,'rcs',()=>service(a,cmd));break
    case 'bus':case 'antenna':case 'valve':case 'recycle':case 'radiator':case 'reset':service(a,cmd);break
    default:fail('SCOPE','Unsupported actuator')
  }
  sync(w,a)
}
export function limit(w:World) {
  let next=Infinity
  for(const a of Object.values(w.assets))if(a.computer.guide)next=Math.min(next,tick(nextCycle(a.computer.guide)))
  return next
}
export function due(w:World) {
  for(const a of Object.values(w.assets)) {
    const c=a.computer,g=c.guide
    if(!g||tick(nextCycle(g))>w.now)continue
    if(!computerOnline(a)||a.suspended||c.resetAtInstall!==a.flight.plant!.boots){g.status='failed';g.reason='Interrupted by controller reset or hold';cut(w,a)}
    else cycle(g,w.now,sense(a,c.sensors,c.target?w.assets[c.target]:undefined),cmd=>command(w,a,cmd,true))
    if(g.status!=='running'){
      emit(w,a.id,'guidance',{status:g.status,reason:g.reason,cycles:g.cycles,executed:g.executed});delete c.guide
    }
  }
}
const vector=z.tuple([z.number(),z.number(),z.number()])
export const tools=[
  tool('flight_command','Issue a single physical actuator command, not a clock or resource transfer. See handbook for valid op codes.',z.strictObject({asset:name,action:instructionSchema}),['dynamics','fleet'],(w,_,p)=>{
    command(w,asset(w,p.asset),p.action);return {action:p.action.op}
  },{remote:'asset'}),
  tool('fire_impulse','Explicit unlinked impulsive maneuver; dv in current body inertial axes, m/s. Pays for ignition, settling and exhaust.',z.strictObject({asset:name,dv:vector}),['dynamics','fleet'],(w,_,p)=>{
    const a=asset(w,p.asset);if(busy(w,a)||a.computer.guide)fail('BUSY','Active flight procedure');impulse(w,a,p.dv);return {dv:p.dv}
  },{remote:'asset',review:true}),
  tool('load_guidance','Install a bounded onboard Mission Operations sensor/actuator program. Both primary and recovery paths must be authorized.',z.strictObject({asset:name,program:procedureSchema}),['dynamics','fleet'],(w,who,p)=>{
    const until='until' in who?Number(who.until):w.grants[who.grant].until
    if(tick(w.now+p.program.timeout)>=until)fail('LEASE','Guidance would outlive its grant')
    const a=asset(w,p.asset);ready(w,a)
    if(a.computer.guide||busy(w,a)||w.x?.flight.active[a.id])fail('BUSY','Active flight procedure')
    a.computer.guide=install(p.program,w.now);a.computer.resetAtInstall=a.flight.plant!.boots
    return {installed:w.now,deadline:tick(w.now+p.program.timeout)}
  },{remote:'asset',review:true}),
  tool('sample_instruments','Request actual timestamped onboard instrument channels by downlink.',z.strictObject({asset:name,channels:z.array(name).min(1).max(32)}),['dynamics','fleet','engineering','science'],(w,_,p)=>{
    const a=asset(w,p.asset),c=a.computer,frame=sense(a,c.sensors,c.target?w.assets[c.target]:undefined)
    return {readings:Object.fromEntries(p.channels.map(k=>[k,frame[k]??null]))}
  },{remote:'asset'}),
]
