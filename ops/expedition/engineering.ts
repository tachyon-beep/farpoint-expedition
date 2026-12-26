import { z } from 'zod'
import { balanceCells, clearance, refresh, serviceSpan } from '../../sim/hardware.ts'
import { properties } from '../../sim/rig.ts'
import { asset, emit, fail, log, name, tick, tool, uid, type Asset, type Data, type Role, type Tool, type World } from '../endurance/core.ts'
import { free } from '../endurance/custody.ts'
import { move } from '../endurance/custody-ledger.ts'
import { addAsset } from '../endurance/world.ts'
import { page, pageFields, record, x } from './core.ts'
import { compile, draftSchema, draw, drawing, installed, type Drawing } from './drawing.ts'
import { boosterDesign, divide } from './separation.ts'
import { identityTaken, split } from './yard.ts'

export { draw, drawing, init, install, installed, type Draft, type Drawing, type Component } from './drawing.ts'
export type { Hull } from '../../sim/hardware.ts'

export function serviceable(a:Asset):boolean {
  const f=a.flight,rig=f.rig!,h=rig.hull,p=f.plant!
  if(!h)return !rig.parts.some(c=>c.failed)
  if(!p.powered||p.reset||p.tripped||!p.feedOpen||p.work||h.pump||h.moving)return false
  const active=f.design.stages.length-f.stages.length
  for(const c of rig.parts) {
    const m=h.mounts[c.id]
    if(m.joint&&!m.joint.latched)return false
    if(c.kind==='engine'&&c.stage===active&&(c.failed||!m.powered||!m.linked))return false
  }
  return !!f.stages[0]&&(!f.stages[0].fuel||h.flow>0)
}

export function separate(w:World,a:Asset):Asset {
  const f=a.flight,rig=f.rig!,h=rig.hull,index=f.design.stages.length-f.stages.length
  if(!h||f.stages.length<2||a.status!=='operational'||f.status!=='flying'||a.links.length||a.stock.line||h.pump||h.moving||
    a.suspended||a.power.outage||!f.plant!.powered||f.plant!.work||f.precision?.ionWatts)fail('STAGE','Need a powered, free staged hull with idle service lines')
  const kg=f.stages[0].fuel,design=boosterDesign(f,index)
  if(free(w,a,'fuel')+1e-9<kg)fail('CLAIM','Release protected fuel before separation')
  const fuel:Record<string,number>={}
  for(const p of rig.parts)if(p.kind==='tank'&&p.stage===index)fuel[p.id]=h.mounts[p.id].fuel!
  const before=properties(f)
  // The public registry and the generated ID sequence share a namespace.
  let id=uid(w,'booster')
  while(identityTaken(w,id))id=uid(w,'booster')
  const booster=addAsset(w,{id,design,body:'haven',altitude:0,capacity:0,modules:['radio','solar','engine','port'],
    cadence:a.cadence,precision:f.precision?.mode==='perturbed',
    inventory:{fuel:0,water:0,oxygen:0,rcs:0,electric:0}})
  if(kg)move(w,a,booster,'fuel',kg)
  // The recovery computer draws its starting charge from the actual bank.
  booster.power.charge=Math.min(300,a.power.charge*.2);a.power.charge-=booster.power.charge
  booster.flight.env!.gear=false
  const outcome=divide(f,booster.flight,index,before,fuel)
  a.stock.stages=f.stages.length;a.stock.dry=f.stages.reduce((n,s)=>n+s.dry,0)
  w.physics.firing[a.id]=false
  split(w,a,booster,index)
  const data={...outcome,booster:id,fuelKg:kg,chargeWh:booster.power.charge}
  record(w,'stage_release',data,a.id);emit(w,a.id,'stage_release',data)
  return booster
}

export function limit(w:World) {
  let dt=Infinity
  for(const id in w.assets) {
    const a=w.assets[id],h=installed(a)
    if(a.status==='operational'&&h&&(h.moving||h.pump))dt=Math.min(dt,serviceSpan(a.flight))
  }
  return tick(w.now+dt)
}

export function due(w:World) {
  for(const id in w.assets) {
    const a=w.assets[id]
    if(a.status==='operational'&&installed(a)?.rebalance)balanceCells(a.flight,a.power)
  }
}

export function sample(_w:World,a:Asset):Data {
  const h=installed(a)
  if(!h||a.status==='retired')return {}
  const rig=a.flight.rig!,shape=properties(a.flight)
  const parts=rig.parts.map(p=>{
    const m=h.mounts[p.id]
    return {id:p.id,serial:h.serials[p.id],kind:p.id.startsWith('hub:')?'hub':p.id.startsWith('adapter:')?'adapter':p.kind,
      at:[...p.at],kg:p.mass+(m.fuel??0),temperature:p.temperature,load:p.load,failed:p.failed,fatigue:p.fatigue??0,parent:m.parent,
      fuel:m.fuel,forceN:m.forceN,bendingNm:m.momentNm,joint:m.joint&&structuredClone(m.joint),power:m.powered,data:m.linked,
      flowKgS:m.flow,connected:m.connected,isolatedWh:m.isolatedWh,watts:m.watts,cooling:m.cooling}
  })
  return {drawing:h.drawing,revision:h.revision,hub:h.serials.hub,parts,lines:structuredClone(h.lines),shape,torqueNm:[...h.thrustMoment],
    wheelNm:a.flight.plant!.powered&&a.flight.plant!.bus.wheels?2400+5400*shape.wheels:0,payloadKg:h.payloadKg,serviceable:serviceable(a),
    pump:h.pump&&{...h.pump},serviceWatts:h.watts,solarFactor:h.solar,connectedBatteries:h.batteries,excessWh:h.excessWh??0}
}
function brief(d:Drawing) {
  return {drawing:d.drawing,drawingRevision:d.revision,dryKg:d.dryKg,payloadKg:d.payloadKg,price:d.price,capacity:d.capacity,
    parts:d.parts.length,lines:d.lines.length,stages:d.design.stages.length}
}
function hardware(w:World,id:string) {
  const a=asset(w,id),h=installed(a)
  if(!h||a.status!=='operational'||a.power.outage||!a.flight.plant!.powered||a.suspended)fail('HARDWARE','Require commissioned powered hardware')
  return {a,h,rig:a.flight.rig!}
}
const roles:Role[]=['engineering','fleet'],inspect:Role[]=[...roles,'dynamics','safety','planner','infrastructure','logistics']
const read={read:true},remote={remote:'asset'}
const detail=z.enum(['parts','lines'])
export const tools:Tool[]=[
  tool('check_drawing','Compile a drawing without release, reservation or stock change. SI coordinates in metres; inspect interfaces, ratings, release groups and quote.',
    draftSchema,inspect,(_w,_who,p)=>{const d=compile(p);return {quote:brief(d),parts:d.parts,lines:d.lines}},read),
  tool('release_drawing','Append an immutable revision to this drawing name. Supply the entire design; no reservation or debit.',
    draftSchema,roles,(w,who,p)=>{const d=draw(w,p),result=brief(d);log(w,'drawing_released',result,{actor:who.actor});return result}),
  tool('drawing_catalog','Released design revisions and quote totals, in release order within each name.',z.strictObject(pageFields),inspect,
    (w,_who,p)=>page(Object.values(x(w).engineering.drawings).flatMap(book=>book.map(brief)),p),read),
  tool('inspect_drawing','Recover a released revision, its source or paged mechanical and circuit tables.',
    z.strictObject({drawing:name,drawingRevision:z.int().positive().optional(),section:z.enum(['parts','lines','draft']).optional(),...pageFields}),inspect,
    (w,_who,p)=>{
      const d=drawing(w,p.drawing,p.drawingRevision)
      return {quote:brief(d),...(p.section==='draft'?{draft:d.draft}:p.section==='lines'?page(d.lines,p):page(d.parts,p))}
    },read),
  tool('vehicle_engineering','Last received rigid tensor, live actuators, moments and local loads, valves and breaker telemetry.',
    z.strictObject({asset:name,section:detail.optional(),...pageFields}),inspect,(w,_who,p)=>{
      const s=w.seen[p.asset],snapshot=s?.engineering as Data|undefined
      if(!snapshot?.drawing)fail('TELEMETRY','No delivered engineering packet')
      const {lines,parts,...header}=snapshot
      return {measuredAt:s.measuredAt,receivedAt:s.receivedAt,...header,...page((p.section==='lines'?lines:parts) as Data[],p)}
    },read),
  tool('operate_circuit','Connect or isolate a directed line. Reset an opened protective breaker only after correcting the failed load.',
    z.strictObject({asset:name,line:name,open:z.boolean(),reset:z.boolean().optional()}),roles,(w,_who,p)=>{
      const {a,h,rig}=hardware(w,p.asset),l=h.lines.find(line=>line.id===p.line)
      if(!l)fail('CIRCUIT','Unknown installed line')
      if(p.reset) {
        if(rig.parts[h.index[l.to]]?.failed||rig.parts[h.index[l.from]]?.failed)fail('BREAKER','Repair failed circuit before reset')
        l.tripped=false
      }
      if(l.tripped&&p.open)fail('BREAKER','Reset the tripped breaker first')
      l.open=p.open;refresh(a.flight)
      balanceCells(a.flight,a.power)
      if(!h.flow)a.flight.controls.throttle=0
      const result={line:l.id,open:l.open,tripped:l.tripped,flow:l.flow}
      emit(w,a.id,'line_switched',result);return result
    },remote),
  tool('move_joint','Move a translating end effector to a fraction of full travel. Only stops at 0 and 1 latch.',
    z.strictObject({asset:name,part:z.string().max(48),position:z.number().min(0).max(1)}),roles,(w,_who,p)=>{
      const {a,h,rig}=hardware(w,p.asset),j=h.mounts[p.part]?.joint
      if(!j||rig.parts[h.index[p.part]].failed)fail('JOINT','No working joint at this mount')
      if(h.moving&&h.moving!==p.part)fail('JOINT','Stop the active drive first')
      j.target=p.position;j.latched=false;delete j.reason;h.moving=p.part
      if(j.target===j.position||!clearance(rig,p.part)) {
        j.latched=j.target===j.position&&(j.position===0||j.position===1)
        if(!j.latched)j.reason=j.target===j.position?'limit':'obstruction'
        delete h.moving
      }
      refresh(a.flight)
      return {part:p.part,position:j.position,target:j.target,latched:j.latched,reason:j.reason}
    },remote),
  tool('pump_propellant','Pump between installed tanks on a rated path. Set kg to zero to stop. Engine and external line must be idle.',
    z.strictObject({asset:name,inlet:z.string().max(48),outlet:z.string().max(48),kg:z.number().min(0).max(100000)}),roles,(w,_who,p)=>{
      const {a,h}=hardware(w,p.asset),from=h.mounts[p.inlet],to=h.mounts[p.outlet]
      if(!p.kg){delete h.pump;refresh(a.flight);return {stopped:true}}
      if(h.pump||a.stock.line||a.flight.controls.throttle||!a.flight.plant!.feedOpen)fail('PUMP','Require open manifold and idle feed')
      if(from===to||from?.fuel===undefined||to?.fuel===undefined||from.fuel<p.kg||to.capacity!-to.fuel<p.kg)fail('TANK','Check tank identity, stock and free volume')
      h.pump={from:p.inlet,to:p.outlet,left:p.kg,rate:0,wh:0};refresh(a.flight)
      if(!h.pump.rate){delete h.pump;refresh(a.flight);fail('PUMP','No powered feed path')}
      return {...h.pump}
    },remote),
]
export function summary(w:World) {
  return {drawings:Object.keys(x(w).engineering.drawings).length,design:'check_drawing → release_drawing → fabricate_vehicle',
    units:'SI, body +Z nose; kg, N, N m, K, Wh; directed lines, open = connected'}
}
