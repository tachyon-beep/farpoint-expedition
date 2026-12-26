import { z } from 'zod'
import { engines, tanks } from '../../sim/flight.ts'
import { G0, norm, sub } from '../../sim/math.ts'
import { count, equipment, seats } from '../../sim/program.ts'
import { engineFactor, properties } from '../../sim/rig.ts'
import type { Vec } from '../../sim/types.ts'
import { Rejection } from '../model.ts'
import { asset, emit, EPS, fail, name, tick, tool, uid, type Asset, type Grant, type World } from './core.ts'
import { cargo, free, hold, peek, room, sync, take } from './custody.ts'
import { battery, factor, refit } from './reliability.ts'

// A single side rack, independent of the axial engine and hub avionics sockets.
// The rack always owns the last module (or an additional, like-for-like tank).
const mounts={cargo:'hopper',battery:'battery',pod:'cabin',science:'lab',tug:'port'} as const
const at:Vec=[-5,0,0]
const starts={wisp:16,needle:24,spire:8}
const spec=z.enum(['cargo','battery','avionics','pod','science','tug','tank','engine'])
type Kind=z.infer<typeof spec>
type Motor=keyof typeof starts
interface Unit {
  serial:string;batch:string;kind:Kind;mass:number;model?:string;starts?:number;failed?:boolean;temperature?:number;fatigue?:number;fraction?:number
}
interface RackJob {asset:string;yard:string;unit:Unit;end:number;mount:'engine'|'avionics'|'rack'}
export interface Yard {
  jobs:Record<string,RackJob>;mounted:Record<string,Unit>;stored:Record<string,Unit & {yard:string}>;changes:Record<string,number>
}
export function yard():Yard {return {jobs:{},mounted:{},stored:{},changes:{}}}

function bay(w:World,a:Asset,b:Asset) {
  if(a.kind!=='ship'||b.kind==='ship'||!a.links.includes(b.id)||!b.links.includes(a.id)||a.status!=='operational'||b.status!=='operational'||a.suspended||b.suspended)
    fail('YARD','Require a live, linked vessel and installation')
  if(!b.modules.includes('workshop')||!factor(w,b,'workshop')||b.power.outage||b.power.charge<=0||!factor(w,a,'port')||!factor(w,b,'port')||
     !(b.ship.crew.length||b.modules.includes('robot')&&factor(w,b,'robot'))||w.reliability.jobs[a.id]||w.reliability.jobs[b.id])
    fail('YARD','Require powered working bay, interface, staff or robot and no maintenance conflict')
  if(a.flight.stages.length!==1||a.flight.design.stages.length!==1||a.flight.controls.throttle||a.flight.precision?.ionWatts||a.computer.guide)
    fail('MOUNT','Only idle single-stage reusable hulls have this rack')
}
function validate(w:World,a:Asset,j:RackJob) {
  const f=a.flight,s=f.stages[0],old=w.transport.yard.mounted[a.id],u=j.unit
  if(a.stock.line)fail('BUSY','Close the transfer line before exchange')
  if(j.mount==='avionics')return
  if(j.mount==='engine') {
    if(s.engines!==1||!Object.hasOwn(starts,s.engine)||!u.model||!Object.hasOwn(starts,u.model))fail('MOUNT','A single light bell is required')
    return
  }
  if(old?.kind==='cargo'&&cargo(a)+a.stock.encumbered>a.stock.capacity-500+EPS)fail('STORAGE','Empty the cargo rack first')
  if(old?.kind==='pod'){
    const remaining=seats(f)-4,p=f.plant!
    if(a.ship.crew.length>remaining||p.occupants>remaining||p.water>14*remaining||p.oxygen>4*remaining||p.co2>4*remaining)fail('SEATS','Evacuate crew and drain pod stores first')
  }
  if(old?.kind==='battery'&&a.power.charge>a.power.capacity-1200+EPS)fail('POWER','Discharge the removable battery first')
  if(old?.kind==='tank'&&s.fuel>s.capacity-tanks[s.tank].capacity+EPS)fail('STORAGE','Drain the removable tank first')
  if(old?.kind==='tug'&&(a.links.length>=count(f,'port')||f.berth!.mates.some(x=>x.port===count(f,'port')-1)))fail('MOUNT','Rack port in use')
  if(u.kind==='tank'&&u.model!==s.tank)fail('MOUNT','Tank must match active feed geometry')
  const radius=u.kind==='tank'?Math.cbrt(tanks[s.tank].capacity/5400)*1.2:Math.cbrt(u.mass/480)
  const oldId=old?.kind==='tank'?`tank:0:${s.tanks-1}`:`module:${(f.design.build!.modules?.length??0)-1}`
  for(const p of f.rig!.parts)if((!old||p.id!==oldId)&&norm(sub(p.at,at))<radius+Math.max(p.radius,p.height/2))fail('MOUNT','Rack fouled by existing hardware')
}

function partData(u:Unit) {
  return {mass:u.mass,temperature:u.temperature??288,load:0,failed:u.failed??false,fatigue:u.fatigue??0}
}
function swap(w:World,a:Asset,b:Asset,j:RackJob) {
  const y=w.transport.yard,f=a.flight,rig=f.rig!,build=f.design.build!,s=f.stages[0],d=f.design.stages[0],u=j.unit
  let old:Unit|undefined
  if(j.mount==='avionics') {
    // The control box already contributes to the hub's dry mass. Exchange
    // the actual controller serial, not an additional radio on the rack.
    const serial=refit(w,a,b,'avionics',u)!
    old={serial,kind:'avionics',mass:equipment.relay.mass,batch:w.reliability.removed[serial].part.batch}
  } else if(j.mount==='engine') {
    const p=rig.parts.find(x=>x.kind==='engine')!,motor=u.model as Motor
    const serial=refit(w,a,b,'engine',u)!
    old={serial,kind:'engine',model:s.engine,mass:p.mass,starts:f.plant!.startsLeft[0],batch:w.reliability.removed[serial].part.batch,
      failed:p.failed,temperature:p.temperature,fatigue:p.fatigue}
    s.dry+=u.mass-p.mass;s.engine=d.engine=motor
    const radius=.35+.6*Math.sqrt(engines[motor].thrust/1e6)
    Object.assign(p,partData(u),{radius,height:radius*2});f.plant!.startsLeft[0]=u.starts??starts[motor]
  } else {
    old=y.mounted[a.id]
    if(old) {
      const tank=old.kind==='tank',id=tank?`tank:0:${s.tanks-1}`:`module:${build.modules!.length-1}`
      const p=rig.parts.splice(rig.parts.findIndex(x=>x.id===id),1)[0]
      old.failed=p.failed;old.temperature=p.temperature;old.fatigue=p.fatigue
      if(tank) {
        d.tanks=--s.tanks;s.dry-=p.mass;s.capacity-=tanks[s.tank].capacity;build.mounts!.pop()
      } else {
        rig.moduleMass-=p.mass;build.modules!.pop()
        if(old.kind==='cargo')a.stock.capacity-=500
        if(old.kind==='battery')a.power.capacity-=1200
      }
      a.modules.splice(a.modules.lastIndexOf(p.kind),1)
      refit(w,a,b,'rack')
    }
    refit(w,a,b,'rack',u);y.mounted[a.id]=u
    if(u.kind==='tank') {
      const radius=Math.cbrt(tanks[s.tank].capacity/5400),index=s.tanks
      ;(build.mounts??=[]).push({stage:0,index,kind:'tank',at})
      rig.parts.splice(s.tanks+s.engines,0,{id:`tank:0:${index}`,stage:0,kind:'tank',at,radius,height:radius*2.4,...partData(u)})
      d.tanks=++s.tanks;s.dry+=u.mass;s.capacity+=tanks[s.tank].capacity;a.modules.push('tank')
    } else {
      const kind=mounts[u.kind as keyof typeof mounts],mods=build.modules??=[],radius=Math.cbrt(u.mass/480)
      if(u.kind==='cargo')a.stock.capacity+=500
      if(u.kind==='battery')a.power.capacity+=1200
      rig.parts.push({id:`module:${mods.length}`,kind,at,radius,height:radius*2,...partData(u)})
      mods.push({kind,at});rig.moduleMass+=u.mass;a.modules.push(kind)
    }
    f.berth!.radius=rig.parts.reduce((r,p)=>Math.max(r,norm(p.at)+Math.max(p.radius,p.height/2)),1.5)
  }
  if(u.fraction!==undefined)w.reliability.parts[a.id][j.mount].fraction=u.fraction
  delete y.stored[u.serial];hold(w,b,u.serial,0,0)
  if(old){y.stored[old.serial]={...old,yard:b.id};hold(w,b,old.serial,old.mass,old.mass)}
  y.changes[a.id]=(y.changes[a.id]??0)+1
  a.stock.dry=s.dry;sync(w,a);sync(w,b)
  const shape=properties(f,true),e=engines[s.engine]
  emit(w,a.id,'refitted',{yard:b.id,kind:u.kind,serial:u.serial,removed:old?.serial??null,mass:shape.kg,center:shape.center,
    inertia:shape.inertia,products:shape.products,ports:count(f,'port')-a.links.length,thrust:e.thrust*s.engines*engineFactor(f),
    deltaV:G0*e.isp*Math.log(shape.kg/(shape.kg-s.fuel)),fuelCapacity:s.capacity,cargoCapacity:a.stock.capacity,powerCapacity:a.power.capacity})
}

export const refitTool=tool('refit_vehicle','Exchange the side rack, avionics or single light engine at a linked workshop. Specify a stored serial, or consume floor(dry kg/25) equipment + structural kg remainder. 60 s + 2 s/kg; .1 Wh/kg.',
  z.strictObject({asset:name,yard:name,kind:spec,engine:z.enum(['wisp','needle','spire']).optional(),serial:z.string().min(1).max(128).optional()}),['engineering','fleet'],(w,who,p)=>{
    const a=asset(w,p.asset),b=asset(w,p.yard),y=w.transport.yard
    bay(w,a,b)
    if(y.jobs[a.id]||Object.values(y.jobs).some(j=>j.yard===b.id)||w.transport.active.some(id=>w.transport.flights[id].asset===a.id)||w.transport.approaches[a.id])fail('BUSY','Occupied bay or vehicle')
    const stored=p.serial&&Object.hasOwn(y.stored,p.serial)?y.stored[p.serial]:undefined
    if(p.serial&&(!stored||stored.yard!==p.yard||stored.kind!==p.kind))fail('REFIT','No matching local serial')
    if((p.kind==='engine'&&!stored)!==!!p.engine)fail('MOUNT','Only a new engine requires an engine model')
    const s=a.flight.stages[0],model=p.kind==='tank'?s.tank:p.engine
    const kg=stored?.mass??(p.kind==='tank'?tanks[s.tank].dry:p.kind==='engine'?engines[p.engine!].mass:
      p.kind==='avionics'?equipment.relay.mass:equipment[mounts[p.kind]].mass)
    const moduleCount=Math.floor(kg/25),remainder=kg-25*moduleCount
    if(!stored&&(free(w,b,'equipment')<moduleCount||free(w,b,'structural')<remainder))fail('STOCK','Not enough local hardware')
    const end=tick(w.now+60+2*kg),returnMass=p.kind==='engine'?engines[s.engine].mass:p.kind==='avionics'?kg:y.mounted[a.id]?.mass??0
    if(room(b,'structural')+kg<returnMass-EPS||b.power.charge<=kg*.1)fail('YARD','Insufficient bay space or energy')
    const expiry=('until' in who?who as Grant:w.grants[who.grant]).until
    if(end>Math.min(w.horizon,expiry))fail('AUTHORITY','Job would outlast authority')
    const unit:Unit=stored??{serial:'',batch:peek(b,'equipment')!.batch,kind:p.kind,mass:kg,model}
    const job:RackJob={asset:a.id,yard:b.id,unit,end,mount:p.kind==='engine'||p.kind==='avionics'?p.kind:'rack'}
    validate(w,a,job)
    if(!stored){
      unit.serial=uid(w,'unit')
      let local=25*moduleCount*take(w,b,'equipment',moduleCount,unit.serial)
      if(remainder)local+=remainder*take(w,b,'structural',remainder,unit.serial)
      unit.fraction=local/kg
      y.stored[unit.serial]={...unit,yard:b.id};hold(w,b,unit.serial,kg,kg)
    }
    b.power.charge-=kg*.1;battery(w,b,kg*.1);y.jobs[a.id]=job
    emit(w,a.id,'refit_started',{yard:b.id,serial:unit.serial,kind:p.kind,end})
    return {serial:unit.serial,end}
  },{remote:'asset',review:true})

export function finishRefits(w:World) {
  for(const j of Object.values(w.transport.yard.jobs)) {
    const a=w.assets[j.asset],b=w.assets[j.yard]
    try {
      bay(w,a,b)
      if(w.now<j.end)continue
      validate(w,a,j)
      const returned=j.mount==='engine'?engines[a.flight.stages[0].engine].mass:j.mount==='avionics'?j.unit.mass:w.transport.yard.mounted[a.id]?.mass??0
      if(room(b,'structural')+j.unit.mass<returned-EPS)fail('STORAGE','Return space no longer available')
    } catch(e) {
      if(!(e instanceof Rejection))throw e
      delete w.transport.yard.jobs[a.id]
      emit(w,a.id,'refit_interrupted',{serial:j.unit.serial,reason:e.message,yard:b.id});continue
    }
    swap(w,a,b,j);delete w.transport.yard.jobs[a.id]
  }
}
