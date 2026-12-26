import { engines, event } from './flight.ts'
import { add, clamp, cross, G0, norm, scale, sub } from './math.ts'
import type { Operations } from './frontier.ts'
import type { Rig, Shape } from './rig.ts'
import type { Rotation } from './rotation.ts'
import type { Flight, Vec } from './types.ts'

type Part = Rig['parts'][number]
export interface Joint {
  travel: Vec; seconds: number; watts: number; position: number; target: number
  latched: boolean; reason?: 'obstruction'|'unpowered'|'limit'; wh: number
}
export interface Mount {
  parent: string; axialN: number; bendingNm: number; base: Vec; joint?: Joint
  forceN: number; momentNm: number; fuel?: number; capacity?: number
  powered: boolean; linked: boolean; flow: number; cooling: number; watts: number
  connected?: boolean; isolatedWh?: number
}
export interface Line {
  id: string; from: string; to: string; service: 'fuel'|'power'|'coolant'|'data'
  rate: number; loss: number; open: boolean; tripped: boolean; flow: number
}
export interface Hull {
  drawing: string; revision: number; payloadKg: number; serials: Record<string,string>
  mounts: Record<string,Mount>; lines: Line[]; index: Record<string,number>; order: string[]
  thrustMoment: Vec; watts: number; solar: number; radiators: number; batteries: number
  rebalance?: boolean; excessWh?: number
  flow: number; throttle: number; moving?: string; pump?: {from:string;to:string;left:number;rate:number;wh:number}
}
const origin: Vec = [0,0,0]
const hub = {at:origin, radius:1.5,height:3}
export function overlaps(a:Pick<Part,'radius'|'height'|'at'>, b:Pick<Part,'radius'|'height'|'at'>=hub) {
  return Math.abs(a.at[2]-b.at[2]) < (a.height+b.height)/2-1e-8 &&
    Math.hypot(a.at[0]-b.at[0],a.at[1]-b.at[1]) < a.radius+b.radius-1e-8
}
export function reindex(rig:Rig) {
  const h=rig.hull!
  h.index={}
  for(let i=0;i<rig.parts.length;i++)h.index[rig.parts[i].id]=i
  // Children first. The release tree was checked when the drawing was compiled.
  const depth=(id:string):number=>id==='hub'?0:1+depth(h.mounts[id].parent)
  h.order=Object.keys(h.mounts).sort((a,b)=>depth(b)-depth(a))
}

// Allocate directed paths in catalogue order, shortest residual route first.
// A path is simple, every source and edge has one shared residual, and DC
// losses are charged upstream. Fluid loss is pressure drop (not lost mass).
interface Sources { [id:string]: number }
function route(rig:Rig, service:Line['service'], sources:Sources, sink:string, need:number) {
  const h=rig.hull!
  let delivered=0, used=0
  while(need-delivered>1e-9) {
    const via:Record<string,Line>={}, queue=[sink]
    let source:string|undefined
    for(const id of queue) {
      if((sources[id]??0)>1e-9){source=id;break}
      for(const l of h.lines) {
        if(l.to!==id||l.service!==service||!l.open||l.tripped||l.from===sink||via[l.from])continue
        if(l.from!=='hub'&&rig.parts[h.index[l.from]].failed)continue
        if(l.rate*(service==='power'?1:1-l.loss)-l.flow<=1e-9)continue
        via[l.from]=l;queue.push(l.from)
      }
    }
    if(!source)break
    let limit=sources[source],efficiency=1
    for(let id=source;id!==sink;) {
      const l:Line=via[id]
      limit=Math.min(limit,(l.rate*(service==='power'?1:1-l.loss)-l.flow)/efficiency)
      if(service==='power')efficiency*=1-l.loss
      id=l.to
    }
    let n=Math.min(limit,(need-delivered)/efficiency)
    if(!(n>1e-9))break
    sources[source]-=n;used+=n
    if(service==='fuel'&&source!=='hub')h.mounts[source].flow+=n
    for(let id=source;id!==sink;) {
      const l:Line=via[id]
      l.flow+=n
      if(service==='power')n*=1-l.loss
      id=l.to
    }
    delivered+=n
  }
  return {delivered,used}
}

export function feed(f:Flight) {
  const rig=f.rig!,h=rig.hull!,s=f.stages[0],active=f.design.stages.length-f.stages.length
  h.flow=0;h.throttle=f.controls.throttle||1
  const supply:Sources={}
  for(const l of h.lines)if(l.service==='fuel')l.flow=0
  for(const p of rig.parts) {
    const m=h.mounts[p.id]
    m.flow=0
    if(!p.failed&&p.kind==='tank'&&p.stage===active&&m.fuel!>1e-8)supply[p.id]=Infinity
  }
  if(!s)return
  // Ignition and pumping are mutually exclusive. Reserve the actual transfer
  // before estimating what an idle engine could draw on the remaining lines.
  if(h.pump) {
    const pump=h.pump,m=h.mounts[pump.from],to=h.mounts[pump.to]
    pump.rate=0
    if(m?.powered&&to?.powered&&m.linked&&to.linked&&!rig.parts[h.index[pump.from]].failed&&!rig.parts[h.index[pump.to]].failed)
      pump.rate=route(rig,'fuel',{[pump.from]:100},pump.to,100).delivered
    // Pump withdrawals are settled separately from engine draws.
    if(m)m.flow=0
  }
  const e=engines[s.engine],demand=e.thrust/(e.isp*G0)*h.throttle*(rig.upgrade?.thrust??1)
  for(const p of rig.parts)if(p.kind==='engine'&&p.stage===active&&!p.failed) {
    const m=h.mounts[p.id]
    if(!m.powered||!m.linked)continue
    m.flow=route(rig,'fuel',supply,p.id,demand).delivered
    h.flow+=m.flow
  }
}

/** Redistribute only the change made at the service port, never existing contents. */
export function syncTanks(f:Flight) {
  const rig=f.rig!,h=rig.hull!,active=f.design.stages.length-f.stages.length
  for(let i=0;i<f.stages.length;i++) {
    let change=f.stages[i].fuel
    for(const p of rig.parts)if(p.kind==='tank'&&p.stage===active+i)change-=h.mounts[p.id].fuel!
    if(!change)continue
    for(const p of rig.parts)if(p.kind==='tank'&&p.stage===active+i) {
      const m=h.mounts[p.id],d=clamp(change,-m.fuel!,m.capacity!-m.fuel!)
      m.fuel!+=d;change-=d
      if(!change)break
    }
  }
  feed(f)
}
export function feedMass(f:Flight) {
  const rig=f.rig!,h=rig.hull!
  let limit=Infinity
  for(const p of rig.parts)if(p.kind==='tank') {
    const m=h.mounts[p.id]
    if(m.flow)limit=Math.min(limit,m.fuel!*h.flow/m.flow)
  }
  return limit
}

// During a burn the nozzles and the tanks must use the same flow split.
// Keep it intact until the loads for this interval have been applied.
export function withdrawFuel(f:Flight,kg:number) {
  const rig=f.rig!,h=rig.hull!
  let depleted=false
  for(const p of rig.parts)if(p.kind==='tank') {
    const m=h.mounts[p.id]
    if(!m.flow)continue
    m.fuel=Math.max(0,m.fuel!-kg*m.flow/h.flow)
    if(m.fuel<=1e-8)depleted=true
  }
  return depleted
}
export function resolveDepletion(f:Flight) {
  feed(f)
  if(!f.rig!.hull!.flow&&f.stages[0].fuel>1e-8) {
    f.controls.throttle=0
    event(f,'Feed starvation · isolated propellant retained')
  }
}
export function consumeFuel(f:Flight,kg:number) {
  if(withdrawFuel(f,kg))resolveDepletion(f)
}
export function leak(f:Flight,kg:number) {
  const h=f.rig!.hull!,s=f.stages[0]
  while(kg>0&&s.fuel&&h.flow) {
    const loss=Math.min(kg,feedMass(f),s.fuel)
    s.fuel-=loss;kg-=loss;consumeFuel(f,loss)
  }
}

function draw(p:Part,m:Mount,h:Hull) {
  const moving=p.id===h.moving?m.joint!.watts:0
  const pump=p.id===h.pump?.from?100:0
  const equipment=p.kind==='wheel'?15:p.kind==='radiator'?5:p.kind==='engine'?8:p.kind==='rcs'?2:1
  return moving+pump+equipment
}
// Isolated cells remain physical stores. Split a well-mixed bank at its
// current state of charge; reconnecting cannot restore a full pack for free.
export function balanceCells(f:Flight,power:Operations) {
  const rig=f.rig!,h=rig.hull!
  if(!h.rebalance)return
  delete h.rebalance
  let old=300
  for(const p of rig.parts)if(p.kind==='battery'&&h.mounts[p.id].isolatedWh===undefined)old+=1200
  const share=power.charge*1200/old
  for(const p of rig.parts)if(p.kind==='battery') {
    const m=h.mounts[p.id]
    if(!m.powered||!m.linked) {
      if(m.isolatedWh===undefined){m.isolatedWh=share;power.charge-=share}
    } else if(m.isolatedWh!==undefined) {
      power.charge+=m.isolatedWh;delete m.isolatedWh
    }
  }
  power.capacity*=(300+1200*h.batteries)/old
  if(power.charge>power.capacity) {
    h.excessWh=(h.excessWh??0)+power.charge-power.capacity
    power.charge=power.capacity
  }
}

export function refresh(f:Flight) {
  const rig=f.rig!,h=rig.hull!
  h.watts=0;h.solar=1;h.radiators=0;h.batteries=0
  const source={hub:Infinity}
  for(const l of h.lines)l.flow=0
  for(const p of rig.parts) {
    const m=h.mounts[p.id]
    m.watts=0;m.powered=false;m.linked=false;m.cooling=0
    if(p.failed) {
      if(p.kind==='battery'&&m.isolatedWh===undefined)h.rebalance=true
      continue
    }
    m.linked=route(rig,'data',source,p.id,1).delivered>=1-1e-9
    const demand=draw(p,m,h),power=route(rig,'power',source,p.id,demand)
    h.watts+=power.used;m.watts=power.delivered
    m.powered=power.delivered>=demand-1e-9
    if(p.kind==='battery'&&(m.powered&&m.linked)!==(m.isolatedWh===undefined))h.rebalance=true
    if(!m.powered||!m.linked)continue
    const extension=m.joint?.position??1
    if(p.kind==='battery')h.batteries++
    if(p.kind==='radiator') {
      m.cooling=route(rig,'coolant',source,p.id,1000).delivered/1000
      h.radiators+=extension*m.cooling
    }
    if(p.kind==='wing'&&m.joint)h.solar+=.5*extension
  }
  // Velocity estimates exclude every isolated tank, not merely the
  // contents remaining when the last open path reaches starvation.
  const active=f.design.stages.length-f.stages.length
  for(let stage=active;stage<f.design.stages.length;stage++) {
    const reachable=new Set<string>()
    for(const p of rig.parts)if(p.stage===stage&&p.kind==='engine'&&!p.failed&&h.mounts[p.id].powered&&h.mounts[p.id].linked)reachable.add(p.id)
    for(const id of reachable)for(const l of h.lines)if(l.service==='fuel'&&l.open&&!l.tripped&&l.to===id&&
      (l.from==='hub'||!rig.parts[h.index[l.from]].failed))reachable.add(l.from)
    for(const p of rig.parts)if(p.stage===stage&&p.kind==='tank')h.mounts[p.id].connected=reachable.has(p.id)
  }
  feed(f)
}

// Intersection of the swept axial and radial intervals of two finite cylinders.
function travelLimit(p:Part,delta:Vec,other:Pick<Part,'at'|'radius'|'height'>) {
  const [x,y,z]=sub(p.at,other.at),[u,v,w]=delta,r=p.radius+other.radius,h=(p.height+other.height)/2
  let lo=0,hi=1
  if(w) {
    const t=-z/w,b=h/Math.abs(w)
    lo=Math.max(lo,t-b);hi=Math.min(hi,t+b)
  } else if(Math.abs(z)>=h-1e-9)return 1
  const a=u*u+v*v,b=x*u+y*v,c=x*x+y*y-r*r
  if(a) {
    const d=b*b-a*c
    if(d<=0)return 1
    const q=Math.sqrt(d)
    lo=Math.max(lo,(-b-q)/a);hi=Math.min(hi,(-b+q)/a)
  } else if(c>=-1e-9)return 1
  return hi>lo+1e-10?lo:1
}
export function clearance(rig:Rig,id:string) {
  const h=rig.hull!,p=rig.parts[h.index[id]],j=h.mounts[id].joint!,delta=scale(j.travel,j.target-j.position)
  let t=travelLimit(p,delta,hub)
  for(const other of rig.parts)if(other!==p)t=Math.min(t,travelLimit(p,delta,other))
  return t*(j.target-j.position)
}
export function serviceSpan(f:Flight) {
  const rig=f.rig!,h=rig.hull!
  let dt=Infinity
  if(h.moving) {
    const j=h.mounts[h.moving].joint!
    dt=Math.min(.1,Math.abs(clearance(rig,h.moving))*j.seconds)
  }
  if(h.pump) {
    const p=h.pump,from=h.mounts[p.from],to=h.mounts[p.to]
    dt=Math.min(dt,.1,p.rate?Math.min(p.left,from.fuel!,to.capacity!-to.fuel!)/p.rate:0)
  }
  return Math.max(.000001,dt)
}
export function stepServices(f:Flight,dt:number,drawW:number,delivered:number) {
  const rig=f.rig!,h=rig.hull!
  if(!h.moving&&!h.pump)return
  const live=!f.plant||f.plant.powered&&!f.plant.reset&&!f.plant.tripped
  const fraction=live&&drawW?clamp(delivered/drawW,0,1):0
  if(h.moving) {
    const id=h.moving,m=h.mounts[id],j=m.joint!,p=rig.parts[h.index[id]]
    const room=clearance(rig,id),allowed=m.powered&&m.linked?fraction*dt/j.seconds:0
    const move=clamp(room,-allowed,allowed)
    j.position=clamp(j.position+move,0,1);j.wh+=Math.abs(move)*j.seconds*j.watts/3600
    p.at=add(m.base,scale(j.travel,j.position))
    if(f.berth)f.berth.radius=Math.max(f.berth.radius,norm(p.at)+Math.max(p.radius,p.height/2))
    if(Math.abs(j.position-j.target)<1e-9) {
      j.latched=j.target===0||j.target===1
      if(j.latched)delete j.reason;else j.reason='limit'
    } else if(Math.abs(room-move)<1e-9)j.reason='obstruction'
    else if(!allowed||fraction<1-1e-9)j.reason='unpowered'
    if(j.latched||j.reason) {delete h.moving;event(f,`${id} · ${j.reason??'latched'}`)}
  }
  if(h.pump) {
    const pump=h.pump,from=h.mounts[pump.from],to=h.mounts[pump.to]
    const n=Math.min(pump.left,from.fuel!,to.capacity!-to.fuel!,f.plant?.feedOpen===false?0:pump.rate*dt*fraction)
    if(n>0) {
      const active=f.design.stages.length-f.stages.length
      const source=f.stages[rig.parts[h.index[pump.from]].stage!-active],dest=f.stages[rig.parts[h.index[pump.to]].stage!-active]
      from.fuel!-=n;to.fuel!+=n;pump.left-=n;pump.wh+=100*n/(pump.rate*3600)
      if(source!==dest){source.fuel-=n;dest.fuel+=n}
    }
    if(!n||fraction<1-1e-9||pump.left<1e-8||from.fuel!<1e-8||to.capacity!-to.fuel!<1e-8) {
      delete h.pump;event(f,`Transfer stopped · ${pump.left.toFixed(6)} kg outstanding, ${pump.wh.toFixed(6)} Wh`)
    }
  }
  refresh(f)
}

// Net inertial minus applied force on each subtree. Shift the resultant from
// child to parent once, so an offset nozzle still bends the mount even if a
// wheel or trim actuator exactly cancels the vehicle's angular acceleration.
export function loadTree(f:Flight,shape:Shape,pose:Rotation,dt:number,accel:number,thrust:number,axis:Vec,pressure:number,flux:number,contact=false) {
  const rig=f.rig!,h=rig.hull!,result:Record<string,{force:Vec;moment:Vec}>={}
  h.thrustMoment=scale(cross(sub(shape.thrust,shape.center),axis),thrust)
  let changed=false
  const cooling=180/(1+.85*shape.radiators),vibration=rig.vibration??0
  for(const id of h.order) {
    const p=rig.parts[h.index[id]],m=h.mounts[id],arm=sub(p.at,shape.center)
    const mass=p.mass+(m.fuel??0),lever=sub(p.at,m.parent==='hub'?origin:rig.parts[h.index[m.parent]].at)
    const fraction=p.kind==='engine'&&p.stage===shape.active&&h.flow?m.flow/h.flow:0
    const force=thrust*fraction,torqueForce=scale(axis,mass*accel-force)
    if(!contact) {
      const spin=add(cross(pose.alpha,arm),cross(pose.omega,cross(pose.omega,arm)))
      for(let i=0;i<3;i++)torqueForce[i]+=mass*spin[i]
      torqueForce[2]+=pressure*p.radius*p.height
    }
    const child=result[id],net=child?add(child.force,torqueForce):torqueForce
    let moment=cross(lever,net)
    if(child)moment=add(moment,child.moment)
    if(m.parent!=='hub') {
      const parent=result[m.parent]
      if(parent){parent.force=add(parent.force,net);parent.moment=add(parent.moment,moment)}
      else result[m.parent]={force:net,moment}
    }
    if(p.failed)continue
    m.forceN=norm(net);m.momentNm=norm(moment)
    const latch=m.joint&&!m.joint.latched?.2:1
    p.load=Math.hypot(m.forceN/m.axialN,m.momentNm/m.bendingNm)/latch
    if(!contact) {
      const power=force?force/engines[f.stages[0].engine].thrust:0
      const heat=flux*(1+Math.min(1,Math.hypot(p.at[0],p.at[1])/6))/(p.kind==='engine'?35000:p.kind==='tank'?22000:15000)+power*5.7
      p.temperature+= -Math.expm1(-dt/cooling)*(288+cooling*heat-p.temperature)
      if(vibration&&p.load>.1)p.fatigue=Math.min(1,(p.fatigue??0)+dt*((p.load-.1)*Math.min(vibration,1))**4/60)
    }
    const hot=p.temperature>=(p.kind==='engine'?1250:p.kind==='tank'?620:p.kind==='radiator'?800:570)
    if(hot||p.load>=1||p.fatigue===1) {
      p.failed=true;changed=true
      event(f,`${id} failed · ${hot?'overheat':p.fatigue===1?'fatigue':contact?'landing load':'joint overload'}`)
    }
  }
  if(!changed)return
  for(let i=h.order.length-1;i>=0;i--) {
    const id=h.order[i],parent=h.mounts[id].parent,p=rig.parts[h.index[id]]
    if(parent!=='hub'&&rig.parts[h.index[parent]].failed)p.failed=true
    if(p.failed)for(const l of h.lines)if(l.to===id&&l.service==='power')l.tripped=true
  }
  refresh(f)
  if(!h.flow)f.controls.throttle=0
}
