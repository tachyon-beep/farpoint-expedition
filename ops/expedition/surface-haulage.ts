import { asset, emit, fail, tick, uid, type Access, type Asset, type World } from '../endurance/core.ts'
import { free, quantity, room, take } from '../endurance/custody.ts'
import { acceptFreight, type Stock } from '../endurance/custody-ledger.ts'
import { service } from '../endurance/industry.ts'
import { battery, duty, factor } from '../endurance/reliability.ts'
import { interlock, scope } from './bridge.ts'
import { record, x } from './core.ts'
import { available, charge, transfer } from './finance.ts'
import { freeRobots, release, reserveRobot, staffed } from './labor.ts'

// Contracted surface tramways, not flying spacecraft. An exclusive car per
// track. Positions are signed metres along a surveyed equatorial right of way.
export interface Corridor {
  id:string;source:string;to:string;resource:'fuel'|'food';price:number;capacity:number
  speed:number;stops:Record<string,number>;permits:number;carrier:string;claim?:string
}
export interface Obligation {
  id:string;beneficiary:string;asset:string;resource:Corridor['resource'];amount:number;quality:string
  from:number;deadline:number;priority:number;source:string;corridor:string;job?:string;dependsOn:string[]
  automatic:boolean;bookAt?:number;attempted?:number;penalty:number;version:number
  state:'open'|'met'|'missed'|'displaced';accepted:number;fulfilled?:number;missed?:number
  blockers:number[];attemptFact?:number;settlementFact?:number;interruptedKg?:number
}
export interface Journey {
  id:string;corridor:string;carrier:string;source:string;to:string;resource:Corridor['resource'];duty:string
  amount:number;loaded:number;ordered:number;departed?:number;arrives?:number;accepted:number
  state:'loading'|'rolling'|'held'|'unloading'|'returning'|'ready';due?:number
  at:number;metres:number;traveled:number;chargedWh:number;tractionWhPerM:number;handlingSeconds:number
  cargo:Stock['batches'][string];parent:number;reason?:string;remaining?:number
}
export function requireAuthority(w:World,who:Access,assets:string[]){
  const p={assets}
  scope(w,w.grants[who.grant],'dispatch_relief',p)
  for(const asset of assets)interlock(w,'dispatch_relief',{asset})
}
export function corridor(w:World,id:string){
  return x(w).network.corridors.find(c=>c.id===id)??fail('CORRIDOR','No such permitted corridor')
}
export function obligation(w:World,id:string){
  return x(w).network.duties.find(d=>d.id===id)??fail('DUTY','No such duty')
}
export function funds(w:World){
  const s=x(w).network
  return Math.min(available(w),s.budget-s.spent)
}
export function spend(w:World,n:number,reason:string,kind:'freight'|'maintenance'|'fee'='freight'){
  if(n>funds(w))fail('FUND','Insufficient unrestricted treasury or service appropriation')
  if(x(w).finance.executing)charge(w,n,reason)
  else transfer(w,'agency','freight',n,kind,reason)
  x(w).network.spent+=n
}
export function stock(w:World,c:Corridor){
  const a=asset(w,c.source)
  const claim=c.claim?w.custody.claims[c.claim]:undefined
  if(claim)return claim.state==='confirmed'&&claim.expires>w.now?Math.min(claim.remaining,quantity(a,c.resource)):0
  return free(w,a,c.resource)
}
export function cycleSeconds(c:Corridor,n:number){return tick(n*2+Math.abs(c.stops[c.to])/c.speed)}
export function carAvailable(w:World,c:Corridor){
  return c.permits>0&&!x(w).network.journeys.some(j=>j.carrier===c.carrier&&j.state!=='ready')
}
function terminal(w:World,a:Asset,resource:string,operator?:string){
  if(a.status!=='operational'||a.suspended||a.stock.lost)return 'inactive terminal'
  if(a.stock.line||!service(w,a,'port')||!factor(w,a,'seal')||!service(w,a,'robot'))return 'port or handling equipment'
  if(resource==='fuel'&&(!service(w,a,'pump')||!a.flight.plant!.feedOpen))return 'pump or manifold'
  if(!service(w,a,'warehouse'))return 'warehouse'
  if(!(operator&&staffed(w,operator))&&!freeRobots(w,a.id))return 'handling shift'
}
// A 400 kg empty car, 0.02 Wh per tonne-metre. Charge a return ticket on
// the same battery including a diversion allowance to any authorized siding.
function energy(c:Corridor,n:number){
  const tractionWhPerM=.02*(400+n)/1000
  const chargedWh=.2*n+4*Math.max(...Object.values(c.stops).map(Math.abs))*tractionWhPerM
  return {tractionWhPerM,chargedWh}
}
export function impediment(w:World,c:Corridor,n:number){
  const a=asset(w,c.source),b=asset(w,c.to)
  return !carAvailable(w,c)?'car or permit':n>c.capacity?'capacity':n>stock(w,c)+1e-9?'free certified '+c.resource:
    terminal(w,a,c.resource)??terminal(w,b,c.resource)??(n>room(b,c.resource)+1e-9?'storage':
      a.power.charge<=energy(c,n).chargedWh?'traction charge':funds(w)<c.price?'funding':undefined)
}
export function launch(w:World,d:Obligation,c:Corridor,n:number,who?:Access){
  if(who)requireAuthority(w,who,[d.asset,c.source])
  if(d.state!=='open'||w.now<d.from||w.now>=d.deadline||d.asset!==c.to||d.resource!==c.resource)
    fail('DUTY','No matching open demand in this dispatch window')
  const reason=impediment(w,c,n)
  if(reason)fail('HAULAGE',reason)
  const s=x(w).network,a=asset(w,c.source),id=uid(w,'car'),e=energy(c,n)
  spend(w,c.price,`Rail ticket ${id} ${c.id}`)
  // Pre-pack into the car's loading cradle. Neither the crated remainder
  // nor the loaded portion can be sold, pumped or dispatched a second time.
  take(w,a,c.resource,n,'freight:'+id,c.claim,id)
  const cargo=a.stock.batches[id];delete a.stock.batches[id]
  a.power.charge-=e.chargedWh;battery(w,a,e.chargedWh)
  w.industry.sites[a.id].meter.loadWh+=e.chargedWh
  const handlingSeconds=tick(n/Math.min(factor(w,a,'port'),c.resource==='fuel'?factor(w,a,'pump'):1))
  reserveRobot(w,a.id,w.horizon+1,id)
  if(c.resource==='fuel')duty(w,a,'pump',handlingSeconds,n,true)
  const data={id,corridor:c.id,duty:d.id,carrier:c.carrier,amount:n,resource:c.resource,source:c.source,to:c.to,price:c.price,...e}
  const producer=c.source===d.source&&d.job?s.facts[d.job]:undefined
  const parent=record(w,'haulage_committed',{...data,authority:who??'standing order'},c.source,producer?[producer]:[])
  const journey:Journey={...data,ordered:w.now,loaded:0,accepted:0,state:'loading',due:tick(w.now+handlingSeconds),
    handlingSeconds,at:w.now,metres:0,traveled:0,cargo,parent}
  s.journeys.push(journey);c.permits--
  emit(w,c.source,'freight_packed',{...data,readyAt:journey.due})
  return {journey:id,carrier:c.carrier,price:c.price,packed:n}
}
function position(w:World,j:Journey,c:Corridor){
  const destination=j.state==='returning'?0:c.stops[j.to]
  if(j.state!=='rolling'&&j.state!=='returning')return j.metres
  const leg=destination-j.metres
  return j.metres+Math.sign(leg)*Math.min(Math.abs(leg),(w.now-j.at)*c.speed)
}
export function view(w:World,j:Journey){
  const {cargo,parent,...row}=j
  const metres=position(w,j,corridor(w,j.corridor))
  return {...row,metres,traveled:j.traveled+Math.abs(metres-j.metres),cargoKg:cargo.mg/1e6,
    loaded:j.state==='loading'?j.amount*(1-(j.remaining??Math.max(0,j.due!-w.now))/j.handlingSeconds):j.loaded}
}
function roll(w:World,j:Journey,c:Corridor){
  j.departed??=w.now;j.at=w.now;j.state='rolling'
  j.due=j.arrives=tick(w.now+Math.abs(c.stops[j.to]-j.metres)/c.speed)
  j.parent=record(w,'haulage_departed',{journey:j.id,to:j.to,atMetres:j.metres,arrives:j.due,kg:j.loaded},j.source,[j.parent])
  emit(w,j.source,'freight_departed',{journey:j.id,atMetres:j.metres,to:j.to,arrives:j.due,kg:j.loaded})
}
export function reroute(w:World,who:Access,id:string,to:string,reason:string){
  const j=x(w).network.journeys.find(j=>j.id===id)??fail('HAULAGE','Unknown consignment')
  const c=corridor(w,j.corridor)
  requireAuthority(w,who,[j.source,j.to,to])
  if(!['loading','rolling','held'].includes(j.state)||j.to===to||!Object.hasOwn(c.stops,to))fail('CORRIDOR','Require an authorized different siding before unload')
  const now=view(w,j),distance=now.traveled+Math.abs(now.metres-c.stops[to])+Math.abs(c.stops[to])
  if(distance*j.tractionWhPerM+.2*j.amount>j.chargedWh+1e-9)fail('RANGE','Diversion exceeds the paid return range')
  const displaced={journey:id,duty:j.duty,from:j.to,to,loaded:now.loaded,metres:now.metres,amount:j.amount,reason,...who}
  j.traveled=now.traveled;j.metres=now.metres;j.at=w.now;j.to=to
  j.parent=record(w,'consignment_diverted',displaced,j.source,[j.parent]);delete j.reason
  obligation(w,j.duty).blockers.push(j.parent)
  if(j.state!=='loading')roll(w,j,c)
  emit(w,j.source,'freight_diverted',displaced)
  return displaced
}
function receive(w:World,j:Journey,c:Corridor){
  const a=asset(w,j.to),q=free(w,a,j.resource)
  const fresh=acceptFreight(w,a,j.resource,j.id,j.cargo)
  const d=obligation(w,j.duty),usable=Math.min(fresh,Math.max(0,free(w,a,j.resource)-q))
  if(j.to===d.asset&&d.state==='open'&&w.now>=d.from&&w.now<=d.deadline){
    j.accepted=Math.min(d.amount-d.accepted,usable)
    if(j.accepted>0){
      d.accepted+=j.accepted
      // Industrial fuel is expended by the external user. Provisions are
      // actually stocked in the habitat and consumed by its residents.
      if(j.resource==='fuel')take(w,a,'fuel',j.accepted,`service:${d.id}`)
      if(d.accepted+1e-9>=d.amount){d.state='met';d.fulfilled=w.now}
    }
  }
  const data={journey:j.id,duty:d.id,to:a.id,resource:j.resource,kg:j.amount,fresh,accepted:j.accepted}
  j.parent=record(w,'haulage_unloaded',data,a.id,[j.parent]);emit(w,a.id,'freight_receipt',data)
  if(j.accepted)d.settlementFact=j.parent
  else if(j.to===d.asset)d.blockers.push(j.parent)
  j.state='returning';j.at=w.now;j.due=tick(w.now+Math.abs(j.metres)/c.speed)
}
export function progress(w:World,j:Journey){
  if(j.state==='ready')return
  const c=corridor(w,j.corridor)
  if(j.state==='loading'||j.state==='unloading'){
    const end=asset(w,j.state==='loading'?j.source:j.to)
    const reason=terminal(w,end,j.resource,j.id)
    if(reason){
      if(j.due!==undefined){
        j.remaining=tick(Math.max(0,j.due-w.now));delete j.due
        release(w,j.id);j.reason=reason
        emit(w,end.id,'handling_stopped',{journey:j.id,remaining:j.remaining,reason})
      }
      return
    }
    if(j.remaining!==undefined){
      if(!staffed(w,j.id))reserveRobot(w,end.id,w.horizon+1,j.id)
      j.due=tick(w.now+j.remaining);delete j.remaining;delete j.reason
      emit(w,end.id,'handling_resumed',{journey:j.id,until:j.due})
    }
  }
  if(j.due!==undefined&&j.due>w.now)return
  if(j.state==='loading'){
    release(w,j.id);j.loaded=j.amount;roll(w,j,c);return
  }
  if(j.state==='returning'){
    j.traveled+=Math.abs(j.metres);j.metres=0;j.state='ready';delete j.due
    emit(w,j.source,'car_returned',{journey:j.id,carrier:c.carrier,travelM:j.traveled,
      tractionWh:j.traveled*j.tractionWhPerM,paidWh:j.chargedWh});return
  }
  if(j.state==='rolling'){
    j.traveled+=Math.abs(c.stops[j.to]-j.metres);j.metres=c.stops[j.to];j.at=w.now
    j.parent=record(w,'haulage_arrived',{journey:j.id,to:j.to,kg:j.amount,travelM:j.traveled},j.to,[j.parent])
  }
  const a=asset(w,j.to),reason=terminal(w,a,j.resource,j.id)??(room(a,j.resource)+1e-9<j.amount?'storage':
    x(w).network.journeys.some(k=>k!==j&&k.to===a.id&&k.state==='unloading')?'berth':undefined)
  if(reason){
    if(j.reason!==reason){
      j.reason=reason;emit(w,a.id,'freight_held',{journey:j.id,reason})
      j.parent=record(w,'haulage_held',{journey:j.id,reason},a.id,[j.parent])
    }
    release(w,j.id);j.state='held';delete j.due;return
  }
  if(j.state==='unloading'){
    release(w,j.id);return receive(w,j,c)
  }
  reserveRobot(w,a.id,w.horizon+1,j.id)
  j.state='unloading';delete j.reason;j.due=tick(w.now+j.amount/factor(w,a,'port'))
}
