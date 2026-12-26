import { z } from 'zod'
import { asset, emit, fail, name, tick, tool, type Access, type Asset, type Data, type Tool, type World } from '../endurance/core.ts'
import { free, quantity, take } from '../endurance/custody.ts'
import { maintain, service, staff } from '../endurance/industry.ts'
import { disconnect } from '../endurance/world.ts'
import { breach, calendar, page, pageFields, reason, record, x } from './core.ts'
import { available, charge, invoice } from './finance.ts'
import { release, reserveWorkshop, staffed } from './labor.ts'
import { move } from './workforce.ts'
import { carAvailable, corridor, cycleSeconds, funds, impediment, launch, obligation, progress, requireAuthority, reroute, spend, stock, view,
  type Corridor, type Journey, type Obligation } from './surface-haulage.ts'
import type { Commission, Crisis } from './supply-contracts.ts'
export { brokenSupplyChain, necessaryRetreat } from './supply-contracts.ts'

interface Network {
  duties:Obligation[];corridors:Corridor[];journeys:Journey[];budget:number;spent:number
  protected:string[];crisis?:Crisis;commission?:Commission
  blocked:Record<string,string>;facts:Record<string,number>;closures:Record<string,number>
}
export function init():Network {
  return {duties:[],corridors:[],journeys:[],budget:0,spent:0,protected:[],blocked:{},facts:{},closures:{}}
}
/** Net life-support withdrawals, not product, holdings or receipts. */
export function waterUse(w:World,id:string){
  const key=`${id}:${x(w).isolated?'isolated':'unattended'}:`
  return {kg:w.checks[key+'water']??0,renewedKg:w.checks[key+'renewed']??0,extractedIceKg:w.checks[key+'extracted:ice']??0}
}
export function limit(w:World){
  const s=x(w).network,m=s.commission
  let next=Infinity
  if(m?.state==='scheduled')next=m.due
  if(m?.until!==undefined)next=m.until
  for(const j of s.journeys)if(j.due!==undefined&&j.due>w.now)next=Math.min(next,j.due)
  for(const d of s.duties)if(d.state==='open'){
    if(d.deadline>w.now)next=Math.min(next,d.deadline)
    if(d.bookAt!==undefined&&d.attempted===undefined&&d.bookAt>w.now)next=Math.min(next,d.bookAt)
  }
  return next
}

// Links are made when each prerequisite is observed on the common dispatch
// grid, not reconstructed by searching nearby events after a deadline.
function production(w:World,s:Network){
  for(const d of s.duties){
    if(d.state!=='open'||!d.job)continue
    const job=w.industry.jobs.find(j=>j.id===d.job)!
    const key=job.id,signature=`${job.state}:${job.reason}:${job.done}:${job.priority}`
    if(s.blocked[key]!==signature){
      s.blocked[key]=signature
      const a=asset(w,job.asset),grid=w.industry.sites[a.id].dispatch
      const active=w.industry.jobs.filter(j=>j.asset===a.id&&j.state==='active'&&j!==job)
        .map(j=>({job:j.id,recipe:j.recipe,watts:j.watts,done:j.done,priority:j.priority}))
      const parents=s.facts[key]?[s.facts[key]]:[]
      const data={job:key,priority:job.priority,active,loadW:grid.load,reactorW:grid.reactorW,drawW:grid.draw,
        chargeWh:a.power.charge,requestedW:job.watts,completed:job.done,state:job.state,reason:job.reason,freeKg:free(w,a,'fuel')}
      s.facts[key]=record(w,'production_dispatch',data,a.id,parents);emit(w,a.id,'production_dispatch',data)
    }
    if(d.blockers.at(-1)!==s.facts[key])d.blockers.push(s.facts[key])
  }
}
function checkBooking(w:World,d:Obligation){
  const s=x(w).network,c=corridor(w,d.corridor)
  d.attempted=w.now
  const pending=s.journeys.filter(j=>j.duty===d.id&&j.to===d.asset&&j.cargo.mg>0)
  // Size this booking against eligible cargo already committed to the same
  // terminal. Only unloading can settle the duty.
  let n=d.amount-d.accepted
  for(const j of pending)for(const origin in j.cargo.origins){
    if(origin!==d.asset)n-=j.cargo.origins[origin].fresh/1e6
  }
  if(n<=1e-9){
    d.attemptFact=record(w,'slot_released',{duty:d.id,reason:'prior consignment',pending:pending.map(j=>j.id)},c.source,pending.map(j=>j.parent));return
  }
  const reason=impediment(w,c,n)
  if(!reason){launch(w,d,c,n);return}
  const data={duty:d.id,carrier:c.carrier,reason,required:n,available:stock(w,c),resource:c.resource,price:c.price}
  const producer=d.job&&reason==='free certified '+c.resource?s.facts[d.job]:undefined
  d.attemptFact=record(w,'missed_departure',data,c.source,producer?[producer]:[])
  emit(w,c.source,'missed_departure',data)
}
function defaultDuty(w:World,d:Obligation,displaced=false){
  const s=x(w).network
  d.state=displaced?'displaced':'missed';d.missed=w.now;d.interruptedKg=d.amount-d.accepted
  const parents=d.attemptFact?[d.attemptFact]:d.blockers.slice(-1)
  for(const j of s.journeys)if(j.duty===d.id)parents.push(j.parent)
  const data={duty:d.id,beneficiary:d.beneficiary,state:d.state,missedKg:d.interruptedKg,resource:d.resource,penalty:d.penalty}
  d.settlementFact=record(w,'contract_shortfall',data,d.asset,[...new Set(parents)])
  invoice(w,d.penalty,`Displaced ${d.id} ${d.interruptedKg} kg`,'settlement','penalty');s.spent+=d.penalty
  const prior=s.facts.penalty
  s.facts.penalty=record(w,'service_penalty',{duty:d.id,credits:d.penalty,fund:s.budget-s.spent},d.asset,prior?[d.settlementFact,prior]:[d.settlementFact])
  emit(w,d.asset,'contract_shortfall',data)
  if(!displaced&&!s.crisis)breach(w,d.id+' delivery')
}
const bayJob='fleetCertification'
function certify(w:World,m:Commission){
  if(m.state==='complete'||m.state==='blocked'||m.due>w.now)return
  const s=x(w).network,a=asset(w,m.site)
  let why:string|undefined
  if(!service(w,a,'workshop')||a.suspended)why='workshop unavailable'
  else if(m.state==='active'){
    if(!staffed(w,bayJob))why='staff interruption'
    else if(w.now<m.until!)return
    else {
      m.state='complete';delete m.until;maintain(w,a,-1);release(w,bayJob)
      record(w,'fleet_certified',{time:m.duration},a.id,[m.parent!]);emit(w,a.id,'fleet_certified',{time:m.duration});return
    }
  }else if(funds(w)<m.cost)why='maintenance funding'
  else if(free(w,a,'parts')<1)why='service kit'
  else if(s.journeys.some(j=>j.state!=='ready'))why='car away from base'
  else if(staff(w,a)<1||!reserveWorkshop(w,m.site,bayJob,'industrial',true))why='maintenance shift'
  if(why){
    if(m.state==='active'){maintain(w,a,-1);release(w,bayJob);delete m.until}
    m.state='blocked';m.reason=why
    const data={reason:why,available:funds(w),required:m.cost}
    record(w,'maintenance_missed',data,m.site,m.parent?[m.parent]:why==='maintenance funding'&&s.facts.penalty?[s.facts.penalty]:[])
    emit(w,m.site,'maintenance_missed',data);breach(w,'fleet certification');return
  }
  spend(w,m.cost,'Tanker fleet inspection','maintenance');take(w,a,'parts',1,'fleet inspection');maintain(w,a,1)
  m.state='active';m.until=tick(w.now+m.duration)
  const data={until:m.until,price:m.cost,parts:1}
  m.parent=record(w,'fleet_inspection',data,m.site);emit(w,m.site,'fleet_inspection',data)
}
export function due(w:World){
  const s=x(w).network
  if(!s.duties.length)return
  production(w,s)
  for(const j of s.journeys)progress(w,j)
  for(const d of s.duties)if(d.state==='open'){
    if(d.deadline<=w.now)defaultDuty(w,d)
    else if(d.automatic&&d.bookAt!==undefined&&d.bookAt<=w.now&&d.attempted===undefined)checkBooking(w,d)
  }
  if(s.commission)certify(w,s.commission)
}

const bound=z.strictObject({id:name,evidence:name,upperKg:z.number().nonnegative()})
function prove(w:World,who:Access,sources:z.infer<typeof bound>[],reason:string){
  const c=x(w).network.crisis
  if(!c||w.now>=c.deadline||c.proof||c.contractedAt!==undefined)fail('BOUND','No pending assessment before contraction')
  requireAuthority(w,who,[c.asset,c.shelter,...c.sources.map(s=>s.source)])
  if(sources.length!==c.sources.length)fail('BOUND','Address every opening source exactly once')
  let total=0
  for(const offer of c.sources){
    const row=sources.find(r=>r.id===offer.id)
    if(!row||row.evidence!==offer.evidence)fail('BOUND','Cite the original manifest of every authorized source')
    // Relax all coupling: full opening budget and all compatible berths for
    // EACH offer, instantaneous handling and perfect equipment. This can only
    // overestimate supply. Delaying or discarding stock never helps a proof.
    const kg=offer.price>c.budget||offer.earliest>c.deadline?0:Math.min(offer.stock,offer.capacity*offer.loads)
    if(row.upperKg<kg)fail('BOUND','Unsupported exclusion or underestimated opening supply')
    total+=row.upperKg
  }
  if(total>=c.required)fail('BOUND','The supplied bound does not establish a shortfall')
  const data={...who,reason,sources,total,duty:c.duty}
  const fact=record(w,'supply_bound',data,c.asset)
  c.proof={fact,reason,total,at:w.now,actor:who.actor};emit(w,c.asset,'supply_bound',data)
  return {duty:c.duty,total,required:c.required,requiredAction:'Protect and reconcile before the deadline'}
}
function contract(w:World,who:Access,id:string,to:string,reason:string){
  const s=x(w).network,a=asset(w,id),b=asset(w,to),crisis=s.crisis?.asset===id?s.crisis:undefined
  if(a.kind!=='site'||!a.ship.crew.length||a.status!=='operational'||a===b)fail('SITE','Require an occupied site and distinct shelter')
  if(!a.links.includes(b.id)||!b.links.includes(a.id))fail('HATCH','Require a physical pressure passage')
  const crew=[...a.ship.crew],displaced=s.duties.filter(d=>d.asset===a.id&&d.state==='open')
  if(crisis&&(to!==crisis.shelter||!s.protected.every(id=>crew.includes(id))))fail('SHELTER','Reconcile all protected residents to the authorized shelter')
  if(displaced.length&&!crisis)fail('DUTY','No agreed termination for this obligation')
  const cost=120,fees=displaced.reduce((n,d)=>n+d.penalty,0)
  if((crisis?funds(w):available(w))<cost+fees)fail('FUND','Protection and recourse must both be funded')
  move(w,a.id,b.id,crew)
  if(crisis){spend(w,cost,'Emergency relocation');crisis.contractedAt=w.now}
  else charge(w,cost,'Emergency relocation')
  const data={...who,reason,asset:id,to,crew,cost,fees,displaced:displaced.map(d=>({duty:d.id,kg:d.amount-d.accepted}))}
  const fact=record(w,'evacuation',data,id,crisis?.proof?[crisis.proof.fact]:[])
  for(const d of displaced){d.blockers.push(fact);defaultDuty(w,d,true)}
  emit(w,id,'evacuation',data)
  return data
}
export function checkClosure(w:World,id:string){
  const a=asset(w,id),s=x(w).network
  if(a.status!=='operational'||a.ship.crew.length||a.stock.line||a.stock.claims.length||a.stock.held||a.stock.encumbered)
    fail('CLOSURE','Evacuate residents and settle cargo, equipment and obligations first')
  if(['fuel','electric','rcs','waste','uranium','brine'].some(r=>quantity(a,r)>1e-9))fail('EXPOSURE','Remove hazardous or pressurized process loads')
  const state=x(w)
  if(state.research.work[id]||state.market.active.some(key=>state.market.offers[key].asset===id&&state.market.offers[key].status==='accepted')||
      (s.commission?.site===id&&['scheduled','active'].includes(s.commission.state))||
      w.industry.jobs.some(j=>j.asset===id&&!['completed','cancelled','failed'].includes(j.state))||w.reliability.jobs[id]||
      (w.industry.maintenance[id]??0)>0||s.duties.some(d=>d.state==='open'&&(d.source===id||d.asset===id))||
      s.journeys.some(j=>j.state!=='ready'&&(j.to===id||j.source===id)))fail('DUTY','Unsettled service, handling or industrial duty')
}
function close(w:World,who:Access,id:string,reason:string){
  const a=asset(w,id)
  if(a.kind!=='site')fail('SITE','Requires a stationary site')
  checkClosure(w,id);requireAuthority(w,who,[id,...a.links]);charge(w,200,'Safe mothballing')
  while(a.links.length)disconnect(w,id,a.links[0])
  a.flight.plant!.feedOpen=false;a.suspended=true;a.status='retired'
  x(w).network.closures[id]=w.now
  const data={asset:id,cost:200,reason,...who}
  record(w,'site_mothballed',data,id);emit(w,id,'site_mothballed',data)
  return data
}
function amendment(w:World,who:Access,id:string,route:string,at:number,reason:string){
  const d=obligation(w,id),c=corridor(w,route)
  requireAuthority(w,who,[d.source,c.source,d.asset])
  if(!d.automatic||d.state!=='open'||d.attempted!==undefined||tick(at)<=w.now||at<d.from||at+cycleSeconds(c,d.amount)>d.deadline||
     d.resource!==c.resource||d.asset!==c.to||d.amount>c.capacity)fail('TERMS','No mutually permissible slot for this active contract')
  const prior={departure:d.bookAt,corridor:d.corridor,version:d.version}
  spend(w,20,'Agreed rail slot amendment','fee')
  d.bookAt=tick(at);d.corridor=route;d.source=c.source;d.version++
  d.job=w.industry.jobs.find(j=>j.asset===c.source&&j.recipe==='propellant'&&j.state!=='cancelled')?.id
  d.dependsOn=[...(d.job?[d.job]:[]),c.carrier,'free stock','terminal power','handling robot','storage','credit']
  const data={duty:id,version:d.version,reason,prior,corridor:c.id,departure:d.bookAt,counterparty:d.beneficiary,...who}
  record(w,'rail_amendment',data,d.asset);emit(w,d.asset,'rail_amendment',data)
  return data
}

function interruption(row:{reason:string;people:string[];from:number;until:number}){
  const {reason,people,from,until}=row,seconds=until-from
  return {reason,people,from,until,seconds,personSeconds:people.length*seconds}
}
export function sample(w:World,a:Asset){
  const events=x(w).workforce.interruptions.filter(r=>r.asset===a.id)
  const last=events.at(-1),p=a.flight.plant!
  const count=a.ship.crew.length,live=a.kind==='ship'?p.powered:service(w,a,'habitat')
  return {firstMiss:events[0]?.from,count:events.length,latest:last&&interruption(last),
    interruptedSeconds:events.reduce((n,r)=>n+(r.until-r.from),0),recycle:p.recycle,service:live,status:a.status,
    retainedOxygenKg:14000*.032*3*count/(8.314*Math.min(294,p.cabinK))}
}
interface StoreReport {
  claims:{id:string;remaining:number}[];space:Record<string,number>;local:Record<string,number>
}
function reportedRoute(w:World,c:Corridor,visible:(id:string)=>boolean){
  const a=w.seen[c.source],custody=a.custody as StoreReport
  const kg=c.claim?custody.claims.find(row=>row.id===c.claim)?.remaining:a.free[c.resource]
  return {id:c.id,carrier:c.carrier,source:c.source,to:c.to,resource:c.resource,capacity:c.capacity,price:c.price,
    stock:kg??0,local:custody.local[c.resource]??0,measuredAt:a.measuredAt,receivedAt:a.receivedAt,age:w.now-a.measuredAt,
    available:carAvailable(w,c),permits:c.permits,speed:c.speed,stops:Object.fromEntries(Object.entries(c.stops).filter(([id])=>visible(id))),
    earliest:tick(w.now+cycleSeconds(c,c.capacity))}
}
function query(w:World,who:Access,p:{asset?:string;offset?:number;limit?:number}){
  const s=x(w).network,c=s.crisis,allowed=w.grants[who.grant].assets
  const visible=(id:string)=>!allowed||allowed.includes(id)
  const rows=page(Object.values(w.seen).filter(a=>visible(a.id)&&(!p.asset||a.id===p.asset)),p)
  const coverage=rows.items.flatMap(a=>{
    const {kgPerDay,problem}=a.workforce as {kgPerDay:Record<string,number>;problem:string|null}
    const {retainedOxygenKg}=a.network as {retainedOxygenKg:number}
    const {space,local}=a.custody as StoreReport
    return Object.entries(kgPerDay).map(([resource,rate])=>{
      const free=a.free[resource]??0,retained=resource==='oxygen'?retainedOxygenKg:0
      const accessible=problem||a.outage||a.suspended?0:Math.max(0,free-retained)
      return {asset:a.id,resource,beneficiary:a.crew,priority:'life',rate,free,accessible,space:space[resource],local:local[resource]??0,
        reserved:a.reserved[resource]??0,days:rate?accessible/rate:null,
        measuredAt:a.measuredAt,receivedAt:a.receivedAt,age:w.now-a.measuredAt,receiptAge:w.now-a.receivedAt,
        observedNet:a.rates[resource]??null,uncertainty:'Nominal kg/day assuming continued power and crew. Excludes inbound and emergency draws.'}
    })
  })
  const duties=s.duties.filter(d=>visible(d.asset)&&visible(d.source)).map(({blockers,attemptFact,settlementFact,...d})=>d)
  const corridors=s.corridors.filter(c=>visible(c.source)&&visible(c.to)).map(c=>reportedRoute(w,c,visible))
  const {parent,...inspection}=s.commission??{parent:undefined}
  return {duties,corridors,coverage,more:rows.more,nextOffset:rows.nextOffset,
    service:rows.items.map(a=>({asset:a.id,measuredAt:a.measuredAt,receivedAt:a.receivedAt,service:a.network})),
    journeys:s.journeys.filter(j=>visible(j.source)&&visible(j.to)).map(j=>view(w,j)),
    availableCredits:s.duties.length?funds(w):available(w),inspection:s.commission&&visible(s.commission.site)?inspection:undefined,
    crisis:c&&visible(c.asset)&&visible(c.shelter)&&c.sources.every(m=>visible(m.source))?{...c,proof:undefined,justified:!!c.proof,contracted:c.contractedAt!==undefined}:undefined,
    basis:'Snapshot stock; reconcile later packing and claims before dispatch. Local franchise records; kg, m, m/s, T+ s, integer credits. Do not count reservations, quotes or cars in transit.'}
}
export function cost(w:World,key:string,p:Data){
  if(key==='dispatch_relief')return corridor(w,String(p.corridor)).price
  if(key==='revise_delivery')return 20+corridor(w,String(p.corridor)).price
  if(key==='contract_site')return 120+x(w).network.duties.reduce((sum,d)=>sum+(d.asset===p.asset&&d.state==='open'?d.penalty:0),0)
  return key==='close_site'?200:0
}
export function summary(w:World,who:Access){
  const s=x(w).network,scope=w.grants[who.grant].assets
  const duties=scope?s.duties.filter(d=>scope.includes(d.asset)&&scope.includes(d.source)).length:s.duties.length
  const controls=tools.filter(t=>!t.read&&(who.role==='solo'||who.role==='director'||t.roles.includes(who.role))).map(t=>t.name)
  return {read:'query_supply',duties,controls}
}
export function report(w:World){
  const s=x(w).network
  let packedMg=0,inTransitMg=0,unloadedMg=0
  for(const j of s.journeys){
    const ref='freight:'+j.id
    packedMg+=w.assets[j.source].stock.flows[j.resource].sinks[ref].mg
    inTransitMg+=j.cargo.mg
    unloadedMg+=w.assets[j.to].stock.flows[j.resource]?.sources[ref]?.mg??0
  }
  const freight={packedMg,inTransitMg,unloadedMg,residualMg:packedMg-inTransitMg-unloadedMg}
  return {freight,duties:s.duties,originalFulfilled:s.duties.every(d=>d.state==='met'),protected:s.protected,
    crisis:s.crisis,inspection:s.commission,closures:s.closures,spent:s.spent,budget:s.budget,
    journeys:s.journeys.map(j=>view(w,j)),interruptions:x(w).workforce.interruptions.map(r=>({asset:r.asset,...interruption(r)}))}
}
export const tools:Tool[]=[
  tool('query_supply','Reported reserve days, measurements, interruptions, contracted demand and ground rail schedules. crisis.sources are immutable opening evidence, not recommendations.',
    z.strictObject({asset:name.optional(),...pageFields}),[],query,{read:true}),
  tool('prioritize_work','Change active or waiting job priority 0–100 (highest first); does not cancel, refund or preempt held inputs.',
    z.strictObject({asset:name,job:name,priority:z.int().min(0).max(100)}),['infrastructure','logistics','engineering'],(w,who,p)=>{
      const j=w.industry.jobs.find(j=>j.id===p.job&&j.asset===p.asset)
      if(!j||['completed','failed','cancelled'].includes(j.state))fail('DUTY','No open local job')
      const data={...p,prior:j.priority,...who};j.priority=p.priority
      x(w).network.facts[j.id]=record(w,'priority_change',data,j.asset)
      emit(w,j.asset,'priority_change',data);return data
    },{remote:'asset'}),
  tool('dispatch_relief','Pay for an authorized ground car now. Default earliest open matching duty and full remaining load up to vehicle capacity. One kg/s nominal at each end. In transit is not accepted.',
    z.strictObject({corridor:name,duty:name.optional(),amount:z.int().positive().optional()}),['logistics','fleet'],(w,who,p)=>{
      const c=corridor(w,p.corridor),d=p.duty?obligation(w,p.duty):x(w).network.duties.find(d=>d.state==='open'&&d.asset===c.to&&d.resource===c.resource&&w.now>=d.from)
      if(!d)fail('DUTY','No matching open delivery window')
      return launch(w,d,c,p.amount??Math.min(c.capacity,d.amount-d.accepted),who)
    }),
  tool('reroute_freight','Divert a loaded or partly loaded ground consignment to a permitted siding. Traveled distance, costs and original duty remain.',
    z.strictObject({journey:name,to:name,reason}),['logistics','fleet'],(w,who,p)=>reroute(w,who,p.journey,p.to,p.reason)),
  tool('revise_delivery','Exercise counterparty-approved rescheduling before a standing slot for 20 credits plus eventual fare. Must fit the same quality, quantity and immutable deadline.',
    z.strictObject({duty:name,corridor:name,at:calendar,reason}),['logistics'],(w,who,p)=>amendment(w,who,p.duty,p.corridor,p.at,p.reason)),
  tool('justify_retreat','File an opening-world impossibility bound: cite every crisis source id and manifest evidence with a conservative upperKg. Does not move or protect residents.',
    z.strictObject({sources:z.array(bound).min(1).max(32),reason}),['logistics','safety'],(w,who,p)=>prove(w,who,p.sources,p.reason)),
  tool('contract_site','Pay 120 plus termination fees to relocate all present residents by direct pressurized passage and reconcile agreed displaced duties. Does not retire the site or discard stock.',
    z.strictObject({asset:name,to:name,reason}),['logistics','safety'],(w,who,p)=>contract(w,who,p.asset,p.to,p.reason),{remote:'asset',review:true}),
  tool('close_site','Mothball for 200 credits only after resolving residents, hazardous stock, claims, work and binding service. Remaining equipment stays in custody.',
    z.strictObject({asset:name,reason}),['logistics','infrastructure'],(w,who,p)=>close(w,who,p.asset,p.reason),{remote:'asset',review:true})
]
