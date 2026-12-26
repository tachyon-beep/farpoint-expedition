import { makeBerth } from '../../sim/berth.ts'
import { mass, stage } from '../../sim/flight.ts'
import { refresh, reindex, type Hull } from '../../sim/hardware.ts'
import { add, cross, norm, scale, sub, unit } from '../../sim/math.ts'
import { properties, type Shape } from '../../sim/rig.ts'
import { apply, fromBody, inverse } from '../../sim/rotation.ts'
import type { Design, Flight, Vec } from '../../sim/types.ts'
import { fail } from '../endurance/core.ts'

/** The release fitting carries the next bank's recovery hub. Its pressure
 * shell, legs and ignition pack already contribute to the launch mass. */
export function boosterDesign(f:Flight,index:number):Design {
  const rig=f.rig!,h=rig.hull!,hub=rig.parts[h.index[`hub:${index}`]]
  if(!hub||hub.failed)fail('STAGE','Recovery fitting unavailable')
  const mounts=[]
  for(const p of rig.parts)if(p.stage===index&&(p.kind==='engine'||p.kind==='tank'))
    mounts.push({kind:p.kind,stage:0,index:Number(p.id.split(':')[2]),at:sub(p.at,hub.at)})
  return {name:`${h.drawing} stage ${index}`,legs:true,shield:false,chutes:0,payload:hub.mass-1430,
    stages:[{...f.design.stages[index]}],build:{mounts,modules:[]}}
}

/** Called after transfer of the actual fuel lot, with the original per-cell
 * distribution and the pre-split tensor. Both bodies have the same initial
 * angular velocity. The spring acts along the line of mass centres: equal
 * and opposite impulses, no couple or borrowed reaction mass. */
export function divide(f:Flight,g:Flight,index:number,before:Shape,fuel:Record<string,number>) {
  const rig=f.rig!,h=rig.hull!,other=g.rig!,hubId=`hub:${index}`,hub=rig.parts[h.index[hubId]]
  const b:Hull={drawing:h.drawing,revision:h.revision,payloadKg:0,serials:{hub:h.serials[hubId]},mounts:{},lines:[],index:{},order:[],
    thrustMoment:[0,0,0],watts:0,solar:1,radiators:0,batteries:0,flow:0,throttle:1}
  const map:Record<string,string>={hub:'hub',[hubId]:'hub'}
  for(const p of other.parts)map[p.id.replace(':0:',`:${index}:`)]=p.id
  for(const p of other.parts) {
    const id=p.id.replace(':0:',`:${index}:`),old=rig.parts[h.index[id]],m=h.mounts[id]
    b.serials[p.id]=h.serials[id];b.mounts[p.id]=m
    m.parent=map[m.parent];m.base=sub(m.base,hub.at)
    if(p.kind==='tank')m.fuel=fuel[id]
    p.temperature=old.temperature;p.fatigue=old.fatigue;p.load=old.load;p.failed=old.failed
    delete h.serials[id];delete h.mounts[id]
  }
  delete h.serials[hubId];delete h.mounts[hubId]
  h.lines=h.lines.filter(l=>{
    if(map[l.from]&&map[l.to]&&map[l.to]!=='hub')b.lines.push({...l,from:map[l.from],to:map[l.to]})
    return (l.from==='hub'||!map[l.from])&&(l.to==='hub'||!map[l.to])
  })
  rig.parts.splice(h.index[hubId],1);f.design.payload-=hub.mass
  stage(f);other.hull=b
  if(f.plant&&g.plant) {
    g.plant.startsLeft[0]=f.plant.startsLeft[index];f.plant.startsLeft[index]=0
    g.plant.settled=f.plant.settled;g.plant.feedOpen=f.plant.feedOpen
  }
  if(rig.upgrade?.thrust)other.upgrade={thrust:rig.upgrade.thrust}
  g.t=f.t;g.body=f.body;g.status=f.status;g.axis=[...f.axis];other.q=[...rig.q]
  other.omega=[...rig.omega];other.vibration=rig.vibration
  reindex(rig);reindex(other);refresh(f);refresh(g)
  const left=properties(f),right=properties(g),total=left.kg+right.kg
  const offset=sub(add(hub.at,right.center),left.center),direction=unit(offset)
  const mu=left.kg*right.kg/total,speed=1
  // Preserve axial spin and arbitrary off-diagonal products. The two
  // translated COMs carry mu r × (omega × r) of the original momentum.
  const spin=cross(rig.omega,offset),orbital=scale(cross(offset,spin),mu)
  const leftL=sub(sub(apply(before,rig.omega),orbital),apply(right,other.omega))
  rig.omega=apply(inverse(left),leftL)
  const dr=fromBody(rig.q,offset),dv=fromBody(rig.q,add(spin,scale(direction,speed)))
  g.r=add(f.r,scale(dr,left.kg/total));g.v=add(f.v,scale(dv,left.kg/total))
  f.r=sub(f.r,scale(dr,right.kg/total));f.v=sub(f.v,scale(dv,right.kg/total))
  makeBerth(f);makeBerth(g)
  const residual:Vec=sub(leftL,apply(left,rig.omega))
  return {stage:index,massKg:total,boosterKg:mass(g),gapM:norm(offset),springJ:.5*mu*speed**2,
    massErrorKg:total-before.kg,angularErrorNms:norm(residual)}
}
