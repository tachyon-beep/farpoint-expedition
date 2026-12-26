import { dot, norm } from '../../sim/math.ts'
import { bodies } from '../../sim/orbit.ts'
import { dustDepth, irradiance, patchedSky, precisionSky } from '../../sim/precision.ts'
import { profile } from '../expedition/bridge.ts'
import { DAY, EPS, YEAR, emit, stat, tick, type Asset, type World } from './core.ts'
import { free, put, quantity, room, take } from './custody.ts'
import { sunlightLimit } from './physics.ts'
import { battery, factor } from './reliability.ts'

export interface Feeder {from:string;to:string;watts:number;cooling:number;flow:number;heat:number}
export interface Meter {
  reactorSeconds:number; solarW:number; refresh:number; dark:boolean; cutout:boolean
  generatedWh:number;loadWh:number;importWh:number;exportWh:number;lossWh:number;rejectedWh:number
  deficit:number; poweredSeconds:number
  irradiance?:number; darkness?:number; longestDark?:number
}
export function meter():Meter {
  return {reactorSeconds:0,solarW:0,refresh:0,dark:false,cutout:false,generatedWh:0,loadWh:0,importWh:0,exportWh:0,lossWh:0,rejectedWh:0,deficit:0,poweredSeconds:0}
}
export interface Dispatch {
  reactorW:number;solarW:number;generated:number;load:number;heat:number;rejected:number;charge:number;draw:number;incoming:number;outgoing:number
  services:string[]
}
export function idle():Dispatch {
  return {reactorW:0,solarW:0,generated:0,load:0,heat:0,rejected:0,charge:0,draw:0,incoming:0,outgoing:0,services:[]}
}
export function count(a:Asset,module:string){
  let n=0
  for(const id of a.modules)if(id===module)n++
  return n
}
export const operating=(w:World,a:Asset,module:string)=>a.status==='operational' && a.modules.includes(module) && factor(w,a,module)>0
const chargeEfficiency=.95, dischargeEfficiency=.9, fuelRate=.01/DAY, lifetime=8*YEAR
const solarPeriod=900
function solar(w:World,a:Asset,m:Meter){
  if(w.x){
    // Site weather is an absolute sample-and-hold process. The thermostat
    // sees darkness even when there is no deployed photovoltaic hardware.
    if(!a.ship.crew.length&&!a.modules.includes('solar'))return 0
    const f=a.flight
    if(w.now+EPS>=m.refresh){
      const sky=(f.precision?.mode==='perturbed'?precisionSky:patchedSky)(f.body,f.r,f.t)
      const incidence=a.kind==='site'?Math.max(0,-dot(f.r,sky.solar)/(norm(f.r)*sky.distance)):1
      m.irradiance=irradiance(f.body,f.r,f.t,sky)
      m.dark=m.irradiance<=0||incidence===0
      m.refresh=tick((Math.floor((w.epoch+w.now+EPS)/solarPeriod)+1)*solarPeriod-w.epoch)
      m.solarW=m.dark?0:4000*m.irradiance/1361*Math.exp(-dustDepth(f))*Math.sqrt(incidence)
    }
    return a.power.arrays==='tracking'&&operating(w,a,'solar')?
      m.solarW*count(a,'solar')*factor(w,a,'solar')*profile().research.equipmentFactor(w,a.id,'solar'):0
  }
  if(!operating(w,a,'solar')||a.power.arrays!=='tracking'){m.refresh=0;m.solarW=0;return 0}
  const f=a.flight, sky=(f.precision?.mode==='perturbed'?precisionSky:patchedSky)(f.body,f.r,f.t)
  const incidence=a.kind==='site'?-dot(f.r,sky.solar)/(norm(f.r)*sky.distance):1
  m.dark=sky.shadow>0 || incidence<=0
  if(m.dark){m.refresh=0;m.solarW=0;return 0}
  // Tracking inverter takes a new set point on the absolute sampling grid
  // or at acquisition of sunlight. A shadow opens its contactor immediately.
  if(w.now+EPS>=m.refresh){
    m.refresh=tick((Math.floor(f.t/solarPeriod)+1)*solarPeriod-w.epoch)
    m.solarW=4000*(bodies.haven.distance/sky.distance)**2*Math.exp(-dustDepth(f))*Math.sqrt(incidence)
  }
  const winter=w.options.family==='winter-reserve'&&w.now>=60*DAY&&w.now<200*DAY
  return m.solarW*count(a,'solar')*factor(w,a,'solar')*(winter ? .08 : 1)
}
interface Node {
  a:Asset; d:Dispatch; supply:number; battery:number; cooling:number
  edges:{peer:Node;line:Feeder}[]
}
export type Grid=Map<string,Node>
export function network(w:World,ids:string[]):Grid {
  const grid:Grid=new Map()
  for(const id of ids){
    const site=w.industry.sites[id],m=site.meter,a=w.assets[id],p=a.power,d=site.dispatch=idle()
    if(a.status!=='operational')continue
    const plant=a.flight.plant!
    const coolant=plant.radiatorOpen && plant.bus.coolant && !plant.faults.coolant
    const cooling=600+(coolant?6000*count(a,'radiator')*factor(w,a,'radiator'):0)
    const bus=plant.bus.B || (plant.bus.A && !plant.faults.short)
    if(w.x&&!bus)solar(w,a,m)
    if(bus){
      d.solarW=solar(w,a,m)
      if(operating(w,a,'reactor')&&m.reactorSeconds<lifetime-EPS&&free(w,a,'uranium')>1e-12)
        d.reactorW=8000*factor(w,a,'reactor')
    }
    if(p.charge<=1e-6)m.cutout=true
    else if(p.charge>=.2*p.capacity)m.cutout=false
    const battery=bus&&!m.cutout?2400*count(a,'battery')*factor(w,a,'battery'):0
    grid.set(id,{a,d,supply:d.solarW+d.reactorW,battery,cooling,edges:[]})
  }
  for(const line of w.industry.feeders){
    line.flow=line.heat=0
    const left=grid.get(line.from),right=grid.get(line.to)
    if(!left||!right||!left.a.links.includes(right.a.id)||!operating(w,left.a,'port')||!operating(w,right.a,'port'))continue
    left.edges.push({peer:right,line});right.edges.push({peer:left,line})
  }
  return grid
}

// Allocate one indivisible request along shortest available paths. Used
// capacity is unsigned even for opposing flows. Undo only this request if
// either the DC or coolant circuit cannot carry it. No disconnected pooling.
type Source='supply'|'battery'|'cooling'
interface Path {node:Node;parent?:Path;line?:Feeder}
interface Draw {path:Path;from:Source;amount:number}
function route(root:Node,from:Source,needed:number,draws:Draw[]){
  const heat=from==='cooling'
  const queue:Path[]=[{node:root}],visited=new Set([root])
  for(let i=0;i<queue.length&&needed>0;i++){
    const current=queue[i],node=current.node
    let amount=Math.min(needed,node[from])
    for(let p:Path|undefined=current;p?.line;p=p.parent){
      const e=p.line
      amount=Math.min(amount,heat?e.cooling-e.heat:e.watts-e.flow)
    }
    if(amount>0){
      for(let p:Path|undefined=current;p?.line;p=p.parent)if(heat)p.line.heat+=amount;else p.line.flow+=amount
      node[from]-=amount;needed-=amount;draws.push({path:current,from,amount})
    }
    if(needed>0)for(const {line,peer} of node.edges){
      if(visited.has(peer)||(heat?line.cooling<=line.heat:line.watts<=line.flow))continue
      visited.add(peer);queue.push({node:peer,parent:current,line})
    }
  }
  return needed
}
function settle(root:Node,draws:Draw[],accept:boolean){
  for(const {path,from,amount} of draws){
    const node=path.node,d=node.d
    if(!accept){
      node[from]+=amount
      for(let p:Path|undefined=path;p?.line;p=p.parent)if(from==='cooling')p.line.heat-=amount;else p.line.flow-=amount
    }else if(from==='cooling')d.rejected+=amount
    else {
      if(from==='supply')d.generated+=amount
      else d.draw+=amount
      if(node!==root){d.outgoing+=amount;root.d.incoming+=amount}
    }
  }
}
export function request(grid:Grid,a:Asset,watts:number,heat:number){
  const node=grid.get(a.id)!
  const d=node.d
  if(!node.edges.length){
    if(heat>node.cooling)return 'cooling'
    if(watts>node.supply+node.battery)return 'power'
    const direct=Math.min(watts,node.supply)
    node.supply-=direct;d.generated+=direct;node.battery-=watts-direct;d.draw+=watts-direct
    d.rejected+=heat;node.cooling-=heat
  }else{
    const draws:Draw[]=[]
    const reason=route(node,'cooling',heat,draws)>1e-8?'cooling':route(node,'battery',route(node,'supply',watts,draws),draws)>1e-8?'power':''
    settle(node,draws,!reason)
    if(reason)return reason
  }
  d.load+=watts;d.heat+=heat
  return ''
}
export function recharge(w:World,grid:Grid){
  for(const node of grid.values()){
    const {a,d}=node
    if(d.draw||a.power.charge>=a.power.capacity-1e-6||!operating(w,a,'battery'))continue
    const rate=1200*count(a,'battery')*factor(w,a,'battery')
    if(!node.edges.length){
      d.charge=Math.min(node.supply,rate);d.generated+=d.charge;node.supply-=d.charge
    }else{
      const draws:Draw[]=[]
      d.charge=rate-route(node,'supply',rate,draws);settle(node,draws,true)
    }
  }
}

// Habitat model follows sim/plant's crew-day metabolism, partial-pressure
// limits and stress law. The facility thermostat is a first-order cabin;
// constant controls admit an exact step and explicit threshold locations.
const cabin=(k:number,target:number,t:number)=>target+(k-target)*Math.exp(-t/1800)
function life(w:World,a:Asset,d:Dispatch){
  const p=a.flight.plant!,crew=a.ship.crew.length,live=d.services.includes('habitat')
  const target=live?294:270+20*crew
  const breath=p.oxygen>1e-12?crew/DAY:0
  const scrub=live?(p.co2>1e-12?1.3*4*count(a,'habitat')/DAY:breath):0
  const oxygen=.65*scrub*Number(p.recycle)-.84*breath,co2=breath-scrub
  const nominal=crew*3*(live&&p.recycle ? .08 : 1)/DAY,food=crew/DAY
  const water=w.x&&live&&p.recycle?nominal*profile().research.waterFactor(w,a.id):nominal
  const pressure=(t:number)=>{
    const rt=8.314*cabin(p.cabinK,target,t)/(3*Math.max(1,crew))
    return [(p.oxygen+oxygen*t)*rt/.032,(p.co2+co2*t)*rt/.044]
  }
  const [o,c]=pressure(.00001),k=cabin(p.cabinK,target,.00001)
  const danger=o<14000||c>=2000||k<255||k>322
  const dry=p.water<=1e-12,hungry=a.ship.supplies<=1e-12
  return {crew,live,target,oxygen,water,nominal,co2,food,pressure,danger,dry,hungry,stress:danger?1:dry?1/144:-2}
}
/** Use the same right-hand state at a localized crossing as the stress
 * integrator. A raw endpoint can still be safe by half a clock tick. */
export function facilityExposure(w:World,a:Asset){
  return life(w,a,w.industry.sites[a.id].dispatch).danger
}
function lifeLimit(w:World,a:Asset,d:Dispatch,dt:number){
  const p=a.flight.plant!,s=life(w,a,d)
  if(!s.crew)return dt
  if(!s.hungry)dt=Math.min(dt,a.ship.supplies/s.food)
  else dt=Math.min(dt,DAY-a.ship.starvation)
  if(!s.dry)dt=Math.min(dt,p.water/s.water)
  if(s.oxygen<0)dt=Math.min(dt,p.oxygen/-s.oxygen)
  if(s.co2<0)dt=Math.min(dt,p.co2/-s.co2)
  if(s.stress>0)dt=Math.min(dt,((p.stress<120-1e-6?120:600)-p.stress)/s.stress)
  else if(p.incapacitated)dt=Math.min(dt,Math.max(.000001,(p.stress-120)/2+.000001))
  const t0=.00001
  for(const threshold of [255,322]){
    if((p.cabinK-threshold)*(s.target-threshold)<0){
      const t=1800*Math.log((p.cabinK-s.target)/(threshold-s.target))
      if(t>t0)dt=Math.min(dt,t)
    }
  }
  // On warming/cooling, a changing gas inventory can produce an interior
  // pressure extremum. Bracket it by the derivative and bisect each arm.
  for(const i of [0,1]){
    const x=i?p.co2:p.oxygen,v=i?s.co2:s.oxygen,threshold=i?2000:14000
    const derivative=(t:number)=>{
      const k=cabin(p.cabinK,s.target,t)
      return v*k-(x+v*t)*(k-s.target)/1800
    }
    let turn=dt
    if(derivative(t0)*derivative(dt)<0){
      let lo=t0,hi=dt
      for(let n=0;n<48;n++){
        const mid=(lo+hi)/2
        if(derivative(mid)*derivative(t0)>0)lo=mid;else hi=mid
      }
      turn=hi
    }
    const side=s.pressure(t0)[i]>=threshold
    for(const end of [turn,dt])if((s.pressure(end)[i]>=threshold)!==side){
      let lo=t0,hi=end
      for(let n=0;n<48;n++){
        const mid=(lo+hi)/2
        if((s.pressure(mid)[i]>=threshold)===side)lo=mid;else hi=mid
      }
      dt=hi;break
    }
  }
  return dt
}
export function powerLimit(w:World,a:Asset){
  const {meter:m,dispatch:d}=w.industry.sites[a.id],p=a.power
  let dt=w.horizon-w.now
  if(d.reactorW)dt=Math.min(dt,lifetime-m.reactorSeconds,free(w,a,'uranium')/fuelRate)
  if(d.draw)dt=Math.min(dt,p.charge*3600*dischargeEfficiency/d.draw)
  if(d.charge){
    const target=m.cutout ? .2*p.capacity : p.capacity
    dt=Math.min(dt,(target-p.charge)*3600/(chargeEfficiency*d.charge))
  }
  if(w.x){
    if(m.refresh>w.now)dt=Math.min(dt,m.refresh-w.now)
  }else if(a.power.arrays==='tracking'&&operating(w,a,'solar')){
    dt=Math.min(dt,sunlightLimit(a))
    if(m.refresh>w.now)dt=Math.min(dt,m.refresh-w.now)
  }
  return a.ship.crew.length?lifeLimit(w,a,d,dt):dt
}
function metabolism(w:World,a:Asset,d:Dispatch,m:Meter,dt:number){
  const p=a.flight.plant!,s=life(w,a,d),ship=a.ship
  p.occupants=s.crew;p.cabinK=cabin(p.cabinK,s.target,dt)
  if(!s.crew){p.stress=0;p.incapacitated=false;return}
  if(!s.live||s.danger||s.hungry||s.dry){
    m.deficit+=dt;w.checks[a.id+':deficit']=m.deficit;stat(w,'crewDeficitSeconds',dt)
  }
  const consume=(r:string,n:number)=>{
    const q=quantity(a,r)
    if(n>0&&q>0)take(w,a,r,Math.min(q,n),'life')
  }
  if(w.x&&s.water<s.nominal&&!s.dry)profile().research.recycled(w,a.id,(s.nominal-s.water)*Math.min(dt,p.water/s.water))
  consume('food',s.food*dt);consume('water',s.water*dt)
  if(s.oxygen<0)consume('oxygen',-s.oxygen*dt)
  if(s.co2<0)consume('co2',-s.co2*dt)
  if(s.oxygen>0)put(w,a,'oxygen',s.oxygen*dt,'recycling')
  if(s.co2>0){
    // With the pantry and water both empty, the occupied cabin can run
    // out of headroom. The overpressure valve discharges the excess.
    const exhaled=s.co2*dt,stored=Math.min(exhaled,room(a,'co2'))
    if(stored>0)put(w,a,'co2',stored,'metabolism')
    if(exhaled>stored)stat(w,'ventedCO2',exhaled-stored)
  }
  ship.starvation=s.hungry?ship.starvation+dt:0
  p.stress=Math.max(0,p.stress+s.stress*dt)
  if(p.incapacitated!==(p.stress>=120-1e-6)){
    p.incapacitated=!p.incapacitated;emit(w,a.id,'crew_condition',{incapacitated:p.incapacitated})
  }
  if(p.stress>=600-1e-6||ship.starvation>=DAY-EPS){
    ship.lost.push(...ship.crew)
    emit(w,a.id,'crew_lost',{crew:[...ship.crew],reason:p.stress>=600-1e-6?'exposure':'starvation'})
    stat(w,'crewLost',s.crew);ship.crew.length=p.occupants=0
    if(a.flight.rig)a.flight.rig.cargo-=85*s.crew
  }
}
export function powerStep(w:World,a:Asset,dt:number){
  const {meter:m,dispatch:d}=w.industry.sites[a.id],power=a.power,p=a.flight.plant!,hours=dt/3600
  if(d.reactorW){
    m.reactorSeconds+=dt
    const amount=Math.min(free(w,a,'uranium'),fuelRate*dt)
    if(amount>0)take(w,a,'uranium',amount,'reactor')
  }
  if(m.dark)power.eclipseSeconds+=dt
  if(w.x&&m.irradiance!==undefined){
    m.darkness=m.dark?tick((m.darkness??0)+dt):0
    m.longestDark=Math.max(m.longestDark??0,m.darkness)
  }
  if(!power.outage)m.poweredSeconds+=dt
  const removed=d.draw*hours/dischargeEfficiency,added=d.charge*hours*chargeEfficiency
  const before=power.charge
  if(removed)battery(w,a,removed)
  power.capacity=Math.max(540*count(a,'battery'),power.capacity-.0002*removed)
  power.charge=Math.min(power.capacity,Math.max(0,before+added-removed))
  m.generatedWh+=d.generated*hours;m.loadWh+=d.load*hours;m.rejectedWh+=d.rejected*hours
  m.importWh+=d.incoming*hours;m.exportWh+=d.outgoing*hours
  m.lossWh+=(d.charge-d.draw)*hours-(power.charge-before)
  p.heatW=d.heat;p.rejectedW=d.rejected
  if(a.ship.crew.length||p.occupants)metabolism(w,a,d,m,dt)
}
