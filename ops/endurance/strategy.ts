import { z } from 'zod'
import { designSchema } from '../../sim/commands.ts'
import { vehicleCost } from '../../sim/contracts.ts'
import { spin } from '../../sim/environment.ts'
import { createFlight, mass } from '../../sim/flight.ts'
import { bodies } from '../../sim/orbit.ts'
import { radioLink } from '../../sim/plant.ts'
import { count, seats } from '../../sim/program.ts'
import type { Design } from '../../sim/types.ts'
import { DAY, EPS, YEAR, asset, emit, fail, log, name, stat, tick, tool, uid } from './core.ts'
import type { Access, Amounts, Asset, Data, Setup, Tool, World } from './core.ts'
import { delivered, free, kg, put, quantity, room, take } from './custody.ts'
import { due as dispatchGrid, service, survey } from './industry.ts'
import { battery, clearance, factor, lastInspection } from './reliability.ts'
import { busy } from './transport.ts'
import { addAsset } from './world.ts'

// One indivisible credit is the smallest denomination. Haven supplies made-to-order
// kits, not an infinite well of free default spacecraft or operating inventory.
const catalog={
  food:{stock:8000,price:3},water:{stock:8000,price:2},oxygen:{stock:3000,price:4},fuel:{stock:40000,price:2},
  parts:{stock:120,price:500},pump:{stock:25,price:850},filter:{stock:100,price:90},module:{stock:18,price:2400},
  electronics:{stock:100,price:240},metal:{stock:3000,price:5},seal:{stock:200,price:50},vehicle:{stock:8,price:0},
} as const
const items=Object.keys(catalog) as (keyof typeof catalog)[]
const booking=100, bond=1000, daily=3, padTime=8*DAY, liftKg=60000, lead=2*DAY, rate=10000
const purchase=z.strictObject({item:z.enum(items),asset:name.optional(),quantity:z.int().positive().max(40000).optional(),
  design:designSchema.optional(),freight:z.array(name).max(12).optional()})
type Purchase=z.output<typeof purchase>
type Status='assembly'|'waiting'|'pad'|'delivered'|'cancelled'|'failed'
interface Order {
  id:string;owner:string;asset:string;consignee?:string;item:Purchase['item'];quantity:number;design?:Design;freight:string[]
  massKg:number;materials:Amounts;toolingScrapKg:number;made:boolean;storage:'works'|'warehouse'|'loaded'|'released';bound?:string
  placed:number;started:number;worked:number;duration:number;due:number;status:Status;launchAt?:number;ship?:string
  fabrication:number;launch:number;incurred:number;held:number;reason?:string
}
const studies={
  survey:{powerWh:75,oreKg:0,seconds:1800,epochs:1,accuracy:.1},
  assay:{powerWh:225,oreKg:1,seconds:5400,epochs:1,accuracy:.02},
  season:{powerWh:300,oreKg:1,seconds:3600,epochs:2,accuracy:.04},
} as const
type Study=keyof typeof studies
interface Experiment {
  id:string;asset:string;owner:string;study:Study;started:number;until:number;phase:'observing'|'waiting'|'stored';observations:Data[]
}
interface Receipt {id:string;asset:string;study:Study;owner:string;started:number;receivedAt:number;observations:Data[]}
const terms={
  science:{unit:'returned season study',goal:1,reward:5500,owner:'science'},
  coverage:{unit:'powered radio seconds',goal:2*DAY,reward:2600,owner:'infrastructure'},
  transportation:{unit:'first-delivered imported kg',goal:50,reward:3200,owner:'logistics'},
  independence:{unit:'first-delivered local kg',goal:20,reward:4600,owner:'logistics'},
  readiness:{unit:'standby seconds',goal:DAY,reward:2400,owner:'fleet'},
} as const
type OfferKind=keyof typeof terms
interface Offer {
  id:OfferKind;asset:string;owner:string;start:number;closes:number;due:number;status:'open'|'accepted'|'declined'|'deferred'|'abandoned'|'missed'|'fulfilled'|'expired'
  acceptedAt?:number;reason?:string;actor?:string;progress:number;evidenceAt?:number
}
const rates={food:1,oxygen:.19,water:.24}, resources=['food','oxygen','water'] as const
type Need=typeof resources[number]|'habitat'|'rotation'|'inspection'
interface Demand {
  kind:Need;required:number;due:number;period:number;shortSeconds:number;deficitSeconds:number;missed:number
  short:boolean;intervalShort:boolean;opening:number;flowing?:boolean;firstMiss?:number
}
interface Ledger {asset:string;from:number;crew:string[];needs:Demand[]}
interface Commitment {id:string;asset:string;owner:string;status:string;due:number}
interface Packet {needs:(Commitment&Data)[];evidence:Amounts}
export interface Strategy {
  credits:number;committed:number;incurred:number;earned:number;upkeepPerDay:number;nextBill:number;insolvent:boolean
  stock:Amounts;orders:Order[];assembly?:number;pads:number[];ports:string[];offers:Offer[]
  // The fields below (except receipts) belong to the physical ledger, never the agency projection.
  ledgers:Record<string,Ledger>;studies:Experiment[];receipts:Receipt[];baseline:Amounts;seconds:Amounts;active:Record<string,boolean>
}
export function init():Strategy {
  return {credits:350000,committed:0,incurred:0,earned:0,upkeepPerDay:0,nextBill:DAY,insolvent:false,
    stock:Object.fromEntries(items.map(i=>[i,catalog[i].stock])),orders:[],pads:[],ports:[],offers:[],
    ledgers:{},studies:[],receipts:[],baseline:{},seconds:{},active:{}}
}
export function spent(w:World){return w.strategy.incurred+w.strategy.committed}
export function funded(w:World){return !w.strategy.insolvent && w.strategy.credits>=0}
function book(w:World,ref:string,expense:number,hold:number,earned=0) {
  const s=w.strategy
  s.credits+=earned-expense-hold;s.committed+=hold;s.incurred+=expense;s.earned+=earned
  w.metrics.incidentalCost=spent(w)
  if(s.credits<0)s.insolvent=true
  log(w,'funding',{ref,expense,hold,earned,credits:s.credits,committed:s.committed,incurred:s.incurred})
}
// The agency validates grant limits and exact reviews before execution.
function requireCredit(w:World,amount:number){
  if(w.strategy.credits<amount)fail('CREDITS','Insufficient uncommitted credits')
}
function order(w:World,id:string){return w.strategy.orders.find(o=>o.id===id)??fail('ORDER','Unknown purchase')}
function quote(w:World|undefined,p:Purchase){
  if(p.item!=='vehicle'){
    if(!p.quantity||p.design||p.freight)fail('PURCHASE','Goods need a quantity only; no design or freight')
    return {massKg:p.quantity*kg(p.item),fabrication:catalog[p.item].price*p.quantity,launch:0,materials:{[p.item]:p.quantity} as Amounts}
  }
  if(!p.design||p.quantity!==undefined||p.asset)fail('PURCHASE','Specify one uncrewed design for fixed Haven launch')
  const design=p.design,b=design.build
  if(b?.crew?.length)fail('CREW','Crew cannot be purchased')
  if(!Number.isInteger(b?.supplies??0))fail('CARGO','Order food in whole kg')
  let f
  try{f=createFlight(design)}catch(e){fail('DESIGN',(e as Error).message)}
  let freight=0
  if(p.freight){
    if(new Set(p.freight).size!==p.freight.length)fail('CARGO','Each lot can be loaded only once')
    for(const id of p.freight){
      if(!w)fail('CARGO','Quote freight against the Haven inventory')
      const lot=order(w,id)
      if(lot.item==='vehicle'||lot.storage!=='warehouse'||lot.bound||['fuel','water','oxygen'].includes(lot.item))fail('CARGO','Only unbound packaged dry goods in the Haven warehouse can be launched')
      freight+=lot.massKg
    }
  }
  if(freight+(b?.supplies??0)+5*(b?.spares??0)>500+1500*count(f,'cabin'))fail('CARGO','Rated cargo mass exceeded')
  const massKg=Math.ceil(mass(f)+freight)
  if(massKg>liftKg)fail('LIFT','Haven pad limit is 60000 kg')
  const materials:Amounts={vehicle:1,fuel:f.stages.reduce((sum,s)=>sum+s.fuel,0),food:b?.supplies??0,parts:b?.spares??0}
  return {massKg,fabrication:vehicleCost(design),launch:5000+Math.ceil(massKg/2),materials}
}
function paidWork(o:Order,now:number){
  const elapsed=o.worked+(o.status==='assembly'?now-o.started:0)
  return Math.ceil(o.fabrication*(.5+.5*Math.min(1,elapsed/o.duration)))
}
export function cost(args:Data,w?:World):number {
  if(args.offer)return args.decision==='accept'?bond:0
  if(args.order&&w){
    if(args.reason||args.asset)return 0 // cancellation or pickup, not a rebooking
    const o=order(w,String(args.order));return booking+o.fabrication-paidWork(o,w.now)+o.launch
  }
  const q=quote(w,args as Purchase);return booking+q.fabrication+q.launch
}
export function target(w:World,label:string,args:Data):string|undefined {
  if(label==='opportunity')return w.strategy.offers.find(o=>o.id===args.offer)?.asset
  if(label==='cancel_order'||label==='resume_order')return w.strategy.orders.find(o=>o.id===args.order)?.asset
  if(label==='place_order'&&!args.asset)return 'haven'
  return args.asset as string|undefined
}
function schedulePad(w:World){
  const s=w.strategy
  let freeAt=w.now
  for(const index of s.pads){
    const o=s.orders[index]
    if(o.status!=='pad'){
      const start=Math.max(o.started+o.duration-o.worked,freeAt)
      o.launchAt=tick(start+padTime)
      if(start<=w.now+EPS && o.status==='waiting'){
        o.status='pad';log(w,'pad',{order:o.id,launchAt:o.launchAt})
      }
    }
    freeAt=o.launchAt!
  }
}
function start(w:World,o:Order,amount:number){
  const s=w.strategy
  o.held=amount-booking;o.incurred+=booking;o.started=w.now;o.status=o.made?'waiting':'assembly';delete o.reason
  o.due=tick(w.now+o.duration-o.worked)
  book(w,o.id,booking,o.held)
  const index=s.orders.indexOf(o)
  if(!o.made)s.assembly=index
  for(const id of o.freight)order(w,id).bound=o.id
  if(o.item==='vehicle'){s.pads.push(index);schedulePad(w)}
  log(w,'purchase',{order:o.id,owner:o.owner,item:o.item,quantity:o.quantity,status:o.status,amount,due:o.due,launchAt:o.launchAt??null})
  return {order:o.id,cost:amount,assembledAt:o.due,launchAt:o.launchAt??null}
}
function place(w:World,who:Access,p:Purchase){
  const s=w.strategy
  if(s.assembly!==undefined)fail('BAY','Haven assembly bay is occupied')
  if(p.asset&&!s.ports.includes(p.asset))fail('PORT','Only an agency Haven ground spaceport can receive procurement')
  const q=quote(w,p),n=p.quantity??1,amount=booking+q.fabrication+q.launch
  for(const item in q.materials)if(s.stock[item]<q.materials[item])fail('STOCK',`Haven ${item} stock exhausted`)
  requireCredit(w,amount)
  const o:Order={...q,id:uid(w,'purchase'),owner:who.actor,asset:p.asset??'haven',...(p.asset?{consignee:p.asset}:{}),item:p.item,quantity:n,
    ...(p.design?{design:p.design}:{}),freight:p.freight??[],toolingScrapKg:p.design?Math.ceil(q.massKg/100):0,
    placed:w.now,started:w.now,worked:0,duration:lead+Math.ceil(q.massKg/rate*DAY),due:0,status:'assembly',
    made:false,storage:'works',incurred:0,held:0}
  for(const item in q.materials)s.stock[item]-=q.materials[item]
  s.orders.push(o)
  return start(w,o,amount)
}
function cancel(w:World,id:string,reason:string){
  const s=w.strategy,o=order(w,id)
  if(!['assembly','waiting','pad'].includes(o.status))fail('STATUS','No active purchase')
  const fee=o.status==='pad'?Math.ceil(o.launch/4):0
  const before=paidWork(o,w.now)
  if(o.status==='assembly'){
    delete s.assembly;o.worked+=w.now-o.started
  }
  const refund=o.fabrication-before+o.launch-fee
  o.incurred+=o.held-refund;book(w,id,o.held-refund,-o.held);o.held=0
  o.status='cancelled';o.reason=reason;delete o.launchAt
  for(const lot of o.freight)delete order(w,lot).bound
  if(o.item==='vehicle'){s.pads.splice(s.pads.indexOf(s.orders.indexOf(o)),1);schedulePad(w)}
  const retained=o.made?'complete':'work in progress'
  log(w,'cancelled',{order:id,reason,refund,incurred:o.incurred,retained,scrapKg:o.toolingScrapKg})
  return {order:id,refund,incurred:o.incurred,retained}
}
function resume(w:World,who:Access,id:string){
  const o=order(w,id)
  if(o.status!=='cancelled')fail('STATUS','Only cancelled work can resume')
  if(!o.made&&w.strategy.assembly!==undefined)fail('BAY','Haven assembly bay is occupied')
  for(const lot of o.freight){const l=order(w,lot);if(l.storage!=='warehouse'||l.bound)fail('CARGO','Original consignment is no longer available')}
  const amount=cost({order:id},w);requireCredit(w,amount);o.owner=who.actor
  return start(w,o,amount)
}
function releaseGoods(w:World,o:Order,a:Asset,scrap:boolean){
  const item=scrap?'scrap':o.item,n=scrap?o.toolingScrapKg:o.quantity
  if(a.status!=='operational'||room(a,item)<n)return false
  put(w,a,item,n,`Haven:${o.id}`)
  if(scrap)o.toolingScrapKg=0
  else {o.status='delivered';o.storage='released';o.asset=a.id}
  log(w,'collection',{order:o.id,item,quantity:n},{asset:a.id});return true
}
function settle(w:World,o:Order){
  book(w,o.id,o.held,-o.held);o.incurred+=o.held;o.held=0
  log(w,'procured',{order:o.id,item:o.item,quantity:o.quantity,storage:o.storage,status:o.status,ship:o.ship??null})
}
function finish(w:World){
  const s=w.strategy
  if(s.assembly!==undefined){
    const o=s.orders[s.assembly]
    if(o.due<=w.now+EPS){
      delete s.assembly;o.made=true;o.worked=o.duration;o.storage='warehouse'
      if(o.item==='vehicle'){
        o.status='waiting';log(w,'assembled',{order:o.id,launchAt:o.launchAt});schedulePad(w)
      }else{
        o.status='delivered'
        if(o.consignee&&!releaseGoods(w,o,asset(w,o.consignee),false))o.status='failed'
        settle(w,o)
      }
    }
  }
  if(s.pads.length){
    const o=s.orders[s.pads[0]]
    if(o.status==='pad'&&o.launchAt!<=w.now+EPS){
      const design=o.design!,inventory:Amounts={food:design.build?.supplies??0,parts:design.build?.spares??0,
        water:0,oxygen:0,co2:0,rcs:0,electric:0}
      for(const id of o.freight){const lot=order(w,id);inventory[lot.item]=(inventory[lot.item]??0)+lot.quantity}
      const capacity=500+1500*(design.build?.modules?.filter(m=>m.kind==='cabin').length??0)
      // The pad inserts above the rotating spaceport, not alongside an
      // arbitrary client-selected craft. Setup phase is relative to T+0.
      const b=bodies.haven,r=b.radius+100000
      const phase=spin(b)*(w.epoch+w.now)-w.now*Math.sqrt(b.mu/r**3)
      const a=addAsset(w,{kind:'ship',body:'haven',altitude:100000,phase,design,name:design.name,crew:[],inventory,capacity})
      s.upkeepPerDay+=daily
      for(const id of o.freight){const lot=order(w,id);lot.storage='loaded';lot.ship=a.id;delete lot.bound}
      o.status='delivered';o.ship=a.id;o.storage='released';s.pads.shift();settle(w,o);schedulePad(w)
    }
  }
}

// A lab dedicates a recorder slot and charges its exposure pack up front. The
// instrument must remain in service during each exposure, not just at readout.
function research(w:World,who:Access,id:string,study:Study){
  const a=asset(w,id),s=w.strategy,rule=studies[study]
  if(a.ground||a.kind!=='site'||!instrument(w,a))fail('LAB','Deploy a powered lab at a remote surface site')
  if(study==='season'&&(w.now<DAY||w.now+2*rule.seconds+DAY>30*DAY))fail('SEASON','Both one-hour observations and the 24 h gap must fit days 1–30')
  const local=s.studies.filter(e=>e.asset===id)
  if(local.length>=2)fail('RECORDER','Both local data slots occupied')
  if(local.some(e=>e.phase!=='stored'))fail('BUSY','Instrument already deployed')
  if(local.some(e=>e.study===study)||s.receipts.some(e=>e.asset===id&&e.study===study))fail('DUPLICATE','This study has already been acquired at this site')
  if(a.power.charge<rule.powerWh||free(w,a,'ore')<rule.oreKg)fail('SAMPLE','Insufficient free sample or exposure energy')
  const e:Experiment={id:uid(w,'study'),asset:id,owner:who.actor,started:w.now,study,phase:'observing',until:tick(w.now+rule.seconds),observations:[]}
  a.power.charge-=rule.powerWh;battery(w,a,rule.powerWh)
  w.industry.sites[id].meter.loadWh+=rule.powerWh
  if(rule.oreKg)take(w,a,'ore',rule.oreKg,e.id)
  s.studies.push(e);emit(w,id,'research',{id:e.id,study,owner:e.owner,firstRead:e.until})
  return {id:e.id,firstRead:e.until}
}
function instrument(w:World,a:Asset){
  return a.status==='operational'&&!a.suspended&&a.modules.includes('lab')&&service(w,a,'lab')&&factor(w,a,'lab')>0
}
function observe(w:World){
  const list=w.strategy.studies
  for(let i=list.length-1;i>=0;i--){
    const e=list[i],a=asset(w,e.asset),rule=studies[e.study]
    if(e.phase==='stored'||(e.phase==='waiting'&&e.until>w.now+EPS))continue
    if(!instrument(w,a)){
      emit(w,a.id,'research_failed',{id:e.id,study:e.study,reason:'Instrument out of service',completed:e.observations.length})
      list.splice(i,1);continue
    }
    if(e.until>w.now+EPS)continue
    if(e.phase==='waiting'){e.phase='observing';e.until=tick(w.now+rule.seconds);continue}
    const v=survey(w,a,rule.accuracy)
    e.observations.push({measuredAt:w.now,claim:v.key,body:a.flight.body,lat:a.lat,lon:a.lon,iceKg:v.ice,oreKg:v.ore,
      bearingKPa:v.bearing,iceFraction:v.fraction,relativeUncertainty:rule.accuracy,chargeWh:a.power.charge,labFactor:factor(w,a,'lab')})
    if(e.observations.length<rule.epochs){e.phase='waiting';e.until=tick(w.now+DAY);continue}
    e.phase='stored'
    sendStudy(w,e)
  }
}
function sendStudy(w:World,e:Experiment){
  emit(w,e.asset,'science',{id:e.id,study:e.study,owner:e.owner,started:e.started,observations:e.observations})
  return {id:e.id,observations:e.observations.length}
}
/** Called by the radio receiver only. Repeated packets cannot mint discoveries. */
export function receive(w:World,id:string,data:Data):boolean {
  const s=w.strategy,i=s.studies.findIndex(e=>e.id===data.id&&e.asset===id&&e.phase==='stored')
  if(i<0)return false
  const e=s.studies[i]
  s.studies.splice(i,1)
  s.receipts.push({id:e.id,study:e.study,asset:e.asset,owner:e.owner,started:e.started,receivedAt:w.now,observations:e.observations})
  return true
}

const rotation=180*DAY
function demand(kind:Need,required:number,from:number,period=DAY):Demand {
  return {kind,required,period,due:tick(from+period),shortSeconds:0,deficitSeconds:0,missed:0,short:false,opening:0,intervalShort:false}
}
function staff(l:Ledger,a:Asset,now:number){
  const n=a.ship.crew.length
  l.crew=a.ship.crew.slice()
  for(const k of resources)l.needs.push(demand(k,(rates[k]+(k==='oxygen'?.56:0))*n,now))
  l.needs.push(demand('habitat',n,now),demand('rotation',n,now,rotation))
}
export function setup(w:World,a:Asset,_config:Setup){
  const s=w.strategy
  const l:Ledger={asset:a.id,from:w.now,crew:[],needs:[demand('inspection',1,w.now,YEAR)]}
  if(a.ship.crew.length)staff(l,a,w.now)
  s.ledgers[a.id]=l
  // Haven licenses cover the public genesis roster and purchased launches.
  // Construction at an unreported remote yard cannot affect the ground books.
  if(w.now>0)return
  s.upkeepPerDay+=daily
  if(a.ground&&a.flight.body==='haven'&&a.kind==='site')s.ports.push(a.id)
  if(a.ground)return
  for(const id of Object.keys(terms) as OfferKind[]){
    if(s.offers.some(o=>o.id===id))continue
    if(id==='readiness'?a.kind!=='ship':id==='science'?a.kind!=='site':a.kind==='ship')continue
    const due=Math.min(w.horizon,id==='science'?30*DAY:w.now+60*DAY)
    if(due<=w.now)continue
    s.offers.push({id,asset:a.id,owner:terms[id].owner,start:w.now,closes:tick(w.now+(due-w.now)/2),due,status:'open',progress:0})
  }
}
const passengers=z.array(z.string().trim().min(1).max(32)).min(1).max(130)
const rotationAction=z.strictObject({asset:name,to:name,crew:passengers,relief:passengers.optional()})
function manifestAfter(w:World,a:Asset,outgoing:string[],incoming:string[]){
  const p=a.flight.plant!
  if(a.status!=='operational'||a.suspended||a.power.outage||p.incapacitated||!p.bus.life||
      !a.modules.includes('port')||!factor(w,a,'port')||!factor(w,a,'seal')||busy(w,a))
    fail('HATCH','A crew hatch or its transfer bus is unavailable')
  if(new Set(outgoing).size!==outgoing.length||outgoing.some(c=>!a.ship.crew.includes(c)))
    fail('CREW','Each listed occupant must be aboard the indicated asset exactly once')
  const crew=a.ship.crew.filter(c=>!outgoing.includes(c)).concat(incoming),n=crew.length
  if(!n)return crew
  if(n>seats(a.flight))fail('SEATS','Insufficient seats')
  if(a.kind!=='ship'&&(!p.bus.coolant||p.faults.coolant||!factor(w,a,'filter')||!factor(w,a,'habitat')||
      n>4*a.modules.filter(m=>m==='habitat').length))
    fail('HABITAT','Crew require a compatible working habitat')
  const rt=8.314*p.cabinK/(3*n)
  if(p.oxygen<.56*n||p.oxygen*rt/.032<14000||p.co2*rt/.044>=2000||p.cabinK<255||p.cabinK>322||p.water<=0||a.ship.supplies<=0)
    fail('LIFE','Supply and pressurize the occupied berths before transferring crew')
  return crew
}
function rotate(w:World,_who:Access,p:z.infer<typeof rotationAction>){
  const a=asset(w,p.asset),b=asset(w,p.to)
  if(!a.links.includes(b.id)||!b.links.includes(a.id))fail('HATCH','Direct physical connection required')
  const relief=p.relief??[],left=manifestAfter(w,a,p.crew,relief),right=manifestAfter(w,b,relief,p.crew)
  // A transfer cannot clear accrued physiological exposure. In a shared
  // cabin model retain the worst exposure of the arriving and resident groups.
  const stress=Math.max(a.flight.plant!.stress,b.flight.plant!.stress)
  const hunger=Math.max(a.ship.starvation,b.ship.starvation)
  for(const [end,crew,incoming] of [[a,left,relief],[b,right,p.crew]] as const){
    const delta=85*(crew.length-end.ship.crew.length),rig=end.flight.rig!,plant=end.flight.plant!
    rig.cargo+=delta
    if(rig.attached)rig.attached-=delta
    end.ship.crew=crew;plant.occupants=crew.length
    if(incoming.length){plant.stress=stress;end.ship.starvation=hunger}
    if(!crew.length){plant.stress=0;end.ship.starvation=0}
    for(const c of incoming)w.roster[c]=end.id
    const l=w.strategy.ledgers[end.id]
    if(crew.length&&!l.crew.length)staff(l,end,w.now)
    const occupancy=Math.max(crew.length,l.crew.length)
    for(const need of l.needs)if(need.kind==='food'||need.kind==='water'||need.kind==='oxygen')
      need.required=(rates[need.kind]+(need.kind==='oxygen'?.56:0))*occupancy
    emit(w,end.id,'crew_rotation',{asset:a.id,to:b.id,aboard:[...crew]})
  }
  // A radio-delivered rotation can execute after the regular grid dispatch.
  // Reallocate habitat and cooling before the next elapsed interval.
  if(a.kind!=='ship'||b.kind!=='ship')dispatchGrid(w)
  return {moved:p.crew,relief}
}
function available(w:World,l:Ledger,d:Demand,a:Asset){
  if(a.status!=='operational')return 0
  switch(d.kind){
    case 'inspection':return Number((lastInspection(w,a)??-1)>d.due-d.period)
    case 'rotation':return a.ship.crew.reduce((n,c)=>n+Number(!l.crew.includes(c)),0)
    case 'habitat':return (a.kind==='ship'?!a.power.outage:service(w,a,'habitat'))?a.ship.crew.length:0
    default:return quantity(a,d.kind)
  }
}
function recurring(d:Demand){return d.kind==='rotation'||d.kind==='inspection'}
function serviceOwner(k:Need){return k==='inspection'?'engineering':k==='rotation'?'fleet':k==='habitat'?'infrastructure':'logistics'}
function measure(w:World,l:Ledger,d:Demand,a:Asset){
  const q=available(w,l,d,a),short=recurring(d)?d.short:q<d.required
  return {id:`${a.id}-${d.kind}`,asset:a.id,owner:serviceOwner(d.kind),status:short?'short':d.due<w.now?'overdue':'covered',
    due:d.due,from:l.from,period:d.period,kind:d.kind,required:d.required,available:q,priority:recurring(d)?2:1,
    dependency:d.kind==='inspection'?'inspection record':d.kind==='rotation'?'replacement crew':d.kind==='habitat'?'grid and occupancy':'local stores',
    unit:recurring(d)||d.kind==='habitat'?'count':'kg',shortSeconds:d.shortSeconds,deficitSeconds:d.deficitSeconds,
    missedIntervals:d.missed,firstMiss:d.firstMiss??null}
}
function transition(w:World,l:Ledger,d:Demand,short:boolean,at:number){
  if(d.short===short)return
  d.short=short
  if(short)d.firstMiss??=at
  emit(w,l.asset,'service',{kind:d.kind,short,at,required:d.required,owner:serviceOwner(d.kind),shortSeconds:d.shortSeconds,missed:d.missed})
}
function settleService(w:World,l:Ledger,a:Asset,d:Demand,dt:number){
  let seconds=0,deficit=0
  if(recurring(d)){
    if(d.short){seconds=dt;deficit=dt*Math.max(0,d.required-d.opening)}
  }else{
    // Metabolism and a connected transfer line change stores continuously.
    // Products from discrete work at the right boundary cannot cover the past.
    const initial=d.required-d.opening
    let final=initial
    if(d.kind!=='habitat'&&(d.opening>0||d.flowing)){
      const end=available(w,l,d,a)
      const maxUse=dt*a.ship.crew.length*(d.kind==='water'?3:d.kind==='oxygen'?.84:1)/DAY
      const maxRecovery=d.kind==='oxygen'?dt*3.38*a.modules.length/DAY:0
      if(d.flowing||(end-d.opening<=maxRecovery+.000002&&d.opening-end<=maxUse+.000002))final=d.required-end
    }
    if(initial>0||final>0){
      seconds=initial<0?dt*final/(final-initial):final<0?dt*initial/(initial-final):dt
      deficit=seconds*(Math.max(0,initial)+Math.max(0,final))/2
    }
    transition(w,l,d,seconds>0,tick(w.now-dt+(initial<0&&seconds>0?dt-seconds:0)))
  }
  if(seconds>0){
    d.shortSeconds=tick(d.shortSeconds+seconds);d.deficitSeconds+=deficit;d.intervalShort=true
    stat(w,'serviceShortSeconds',seconds)
    if(!recurring(d)&&seconds<dt&&d.opening<d.required)transition(w,l,d,false,tick(w.now-dt+seconds))
  }
  if(d.due>w.now+EPS)return
  if(recurring(d)){
    const missed=available(w,l,d,a)<d.required
    transition(w,l,d,missed,w.now)
    if(missed)d.intervalShort=true
    else if(d.kind==='rotation')l.crew=a.ship.crew.slice()
  }
  if(d.intervalShort)d.missed++
  d.intervalShort=false;d.due=tick(d.due+d.period)
}
function evidence(w:World,o:Offer,a:Asset){
  if(o.id==='independence'||o.id==='transportation'){
    const v=delivered(w,a)
    return (o.id==='independence'?v.local:v.kg-v.local)-w.strategy.baseline[o.id]
  }
  return w.strategy.seconds[o.id]??0
}
/** This is a local measurement. Only the receiver's copy may feed agency reads. */
export function snapshot(w:World,a:Asset):Packet {
  const s=w.strategy,l=s.ledgers[a.id],needs:(Commitment&Data)[]=l.needs.map(d=>measure(w,l,d,a)),e:Amounts={}
  for(const o of s.offers)if(o.asset===a.id&&o.status==='accepted'&&o.id!=='science')e[o.id]=evidence(w,o,a)
  for(const j of w.industry.jobs)if(j.asset===a.id&&(j.recipe==='install'||j.recipe==='assemble')&&!['completed','failed','cancelled'].includes(j.state)){
    needs.push({id:j.id,asset:a.id,owner:j.owner,status:j.state,due:j.at,priority:2,required:j.count-j.done,dependency:j.input,kind:j.module??j.recipe,reason:j.reason})
  }
  for(const x of s.studies)if(x.asset===a.id)needs.push({id:x.id,asset:a.id,owner:x.owner,status:x.phase,due:x.until,
    kind:x.study,priority:3,required:studies[x.study].epochs-x.observations.length,dependency:x.phase==='stored'?'downlink':'powered lab'})
  return {needs,evidence:e}
}
function decide(w:World,who:Access,id:OfferKind,decision:'accept'|'defer'|'decline'|'abandon',reason:string){
  const s=w.strategy,o=s.offers.find(x=>x.id===id)??fail('OFFER','Unknown opportunity')
  if(decision==='abandon'){
    if(o.status!=='accepted')fail('STATUS','No accepted contract')
    o.status='abandoned';book(w,id,bond,-bond);stat(w,'brokenContracts')
  }else{
    if(!['open','deferred'].includes(o.status)||w.now>=o.closes)fail('STATUS','Offer no longer open')
    if(decision==='accept'){
      requireCredit(w,bond);book(w,id,0,bond)
      o.status='accepted';o.acceptedAt=w.now
      if(id==='transportation'||id==='independence'){
        const v=delivered(w,asset(w,o.asset));s.baseline[id]=id==='transportation'?v.kg-v.local:v.local
      }
    }else if(decision==='decline'){o.status='declined';stat(w,'declinedOffers')}
    else o.status='deferred'
  }
  o.reason=reason;o.actor=who.actor;log(w,'opportunity',{...o});return {...o}
}
/** Run after radio arrivals, including evidence stamped exactly at the deadline. */
export function settleOffers(w:World){
  const s=w.strategy
  for(const o of s.offers){
    if((o.status==='open'||o.status==='deferred')&&w.now>=o.closes){
      o.status='expired';log(w,'opportunity',{...o});continue
    }
    if(o.status!=='accepted')continue
    if(o.id==='science'){
      const r=s.receipts.find(r=>r.asset===o.asset&&r.study==='season'&&r.started>=o.acceptedAt!&&r.receivedAt<=o.due)
      if(r){o.progress=1;o.evidenceAt=r.receivedAt}
    }else{
      const m=w.seen[o.asset],value=(m?.service as Packet|undefined)?.evidence[o.id]
      if(value!==undefined&&m.receivedAt<=o.due&&m.measuredAt>=o.acceptedAt!){o.progress=value;o.evidenceAt=m.measuredAt}
    }
    const ok=o.progress>=terms[o.id].goal
    if(!ok&&w.now<o.due)continue
    o.status=ok?'fulfilled':'missed';book(w,o.id,ok?0:bond,-bond,ok?terms[o.id].reward:0)
    stat(w,ok?'fulfilledContracts':'brokenContracts');log(w,'opportunity',{...o})
  }
}
function standby(w:World,a:Asset){
  if(a.status!=='operational'||a.suspended||a.power.outage||free(w,a,'fuel')<500||seats(a.flight)<=a.ship.crew.length||
      !a.modules.includes('port')||busy(w,a)||clearance(w,a)!=='ready')return false
  for(const f of Object.values(w.transport.flights))if(f.asset===a.id&&f.departure>=w.now&&['assigned','scheduled','loading','loaded'].includes(f.phase))return false
  return true
}
/** The calendar calls limit at the opening of each interval, before any physics. */
export function limit(w:World){
  const s=w.strategy
  let next=s.nextBill
  if(s.assembly!==undefined)next=Math.min(next,s.orders[s.assembly].due)
  if(s.pads.length)next=Math.min(next,s.orders[s.pads[0]].launchAt!)
  for(const e of s.studies)if(e.phase!=='stored')next=Math.min(next,e.until)
  for(const o of s.offers){
    if(o.status==='open'||o.status==='deferred')next=Math.min(next,o.closes)
    if(o.status!=='accepted')continue
    next=Math.min(next,o.due)
    const a=asset(w,o.asset)
    if(o.id==='coverage')s.active.coverage=a.status==='operational'&&a.offlineUntil<=w.now&&service(w,a,'radio')&&
      !w.blackout.some(([from,to])=>from<=w.now&&w.now<to)&&radioLink(a).downlink
    if(o.id==='readiness')s.active.readiness=standby(w,a)
  }
  for(const id in s.ledgers){
    const l=s.ledgers[id],a=w.assets[id]
    if(!l.crew.length&&a.ship.crew.length)staff(l,a,w.now)
    for(const d of l.needs){
      next=Math.min(next,d.due);d.opening=available(w,l,d,a)
      d.flowing=!!a.stock.line&&w.custody.transfers[a.stock.line].resource===d.kind
      if(recurring(d)&&d.short&&d.opening>=d.required){
        transition(w,l,d,false,w.now)
        if(d.kind==='rotation')l.crew=a.ship.crew.slice()
      }
    }
  }
  return next
}
export function advance(w:World,dt:number){
  const s=w.strategy
  for(const id in s.ledgers){
    const l=s.ledgers[id]
    for(const d of l.needs)settleService(w,l,w.assets[id],d,dt)
  }
  for(const o of s.offers)if(o.status==='accepted'&&s.active[o.id])s.seconds[o.id]=tick((s.seconds[o.id]??0)+dt)
}
export function due(w:World){
  const s=w.strategy
  if(w.now>=s.nextBill){book(w,'upkeep',s.upkeepPerDay,0);s.nextBill+=DAY}
  finish(w);observe(w)
}
function* knownServices(w:World){
  for(const id in w.seen){
    const m=w.seen[id],v=m.service as Packet|undefined
    if(v)for(const d of v.needs)yield {...d,measuredAt:m.measuredAt,receivedAt:m.receivedAt}
  }
}
export function commitments(w:World):Commitment[]{
  const rows:Commitment[]=[]
  for(const {id,asset,owner,status,due} of knownServices(w))rows.push({id,asset,owner,status,due})
  for(const {id,asset,owner,status,due,launchAt} of w.strategy.orders)rows.push({id,asset,owner,status,due:launchAt??due})
  for(const {id,asset,owner,status,due} of w.strategy.offers)rows.push({id,asset,owner,status,due})
  return rows
}
export function summary(w:World):Data {
  const s=w.strategy
  let obligations=0,short=0,earliest:number|undefined
  for(const d of knownServices(w)){
    obligations++;if(d.status==='short')short++
    if(earliest===undefined||d.due<earliest)earliest=d.due
  }
  return {credits:s.credits,committed:s.committed,spent:spent(w),earned:s.earned,upkeepPerDay:s.upkeepPerDay,
    obligations,short,earliestDue:earliest??null,service:'One day food, water and oxygen + 0.56 kg O2/person, powered habitat continuously; 180 d crew rotation, annual inspection.',
    pending:s.pads.length+Number(s.assembly!==undefined&&s.orders[s.assembly].item!=='vehicle'),offers:s.offers.map(o=>({id:o.id,status:o.status,due:o.status==='accepted'?o.due:o.closes})),
    returned:s.receipts.length,details:'query_strategy'}
}
const reason=z.string().trim().min(1).max(300)
const decision=z.strictObject({offer:z.enum(Object.keys(terms) as OfferKind[]),decision:z.enum(['accept','defer','decline','abandon']),reason})
const query=z.strictObject({section:z.enum(['services','orders','offers','research','catalog']),offset:z.int().nonnegative().optional(),limit:z.int().min(1).max(100).optional()})
const all=['planner','dynamics','fleet','logistics','infrastructure','engineering','science','safety'] as const
export const tools:Tool[]=[
  tool('rotate_crew','Move named crew through directly connected powered ports; optionally exchange named relief. Both resulting manifests require seats, safe cabin conditions and supplies.',rotationAction,['fleet'],rotate,{review:true,remote:'asset'}),
  tool('place_order','Commit credits and the sole Haven assembly bay. Goods: item, integer quantity (kg or pieces), optional ground asset. Vehicle: uncrewed design and optional dry freight order IDs; reserves 8 d pad for 100 km Haven launch.',purchase,['logistics'],place,{review:true}),
  tool('quote_order','Quote integer credit cost and assembly seconds without reserving Haven stock or capacity.',purchase,[...all],(w,_,p)=>{
    const q=quote(w,p);return {...q,booking,total:booking+q.fabrication+q.launch,assemblySeconds:lead+Math.ceil(q.massKg/rate*DAY)}
  },{read:true}),
  tool('cancel_order','Cancel a Haven purchase. Charges started work and pad abort fee; goods, tooling scrap and WIP stay at Haven.',z.strictObject({order:name,reason}),['logistics'],(w,_,p)=>cancel(w,p.order,p.reason)),
  tool('resume_order','Rebook the original Haven work at remaining price plus 100 credits; requires the original dry freight.',z.strictObject({order:name}),['logistics'],(w,who,p)=>resume(w,who,p.order),{review:true}),
  tool('collect_order','Collect a retained lot or tooling scrap into a Haven ground store with free capacity.',z.strictObject({asset:name,order:name,scrap:z.boolean().optional()}),['logistics'],(w,_,p)=>{
    const o=order(w,p.order)
    if(!w.strategy.ports.includes(p.asset))fail('PORT','Haven ground pickup only')
    if(p.scrap?!o.toolingScrapKg||!o.worked:o.item==='vehicle'||o.bound||o.storage!=='warehouse')fail('LOT','No such recoverable lot')
    if(!releaseGoods(w,o,asset(w,p.asset),!!p.scrap))fail('CAPACITY','Not enough working ground storage')
    return {order:o.id,asset:p.asset}
  }),
  tool('opportunity','Decide on a time-limited service contract. Accept locks 1000 credits; abandon or miss forfeits, decline/defer costs nothing.',decision,['planner','logistics','science'],(w,who,p)=>decide(w,who,p.offer,p.decision,p.reason)),
  tool('research','Deploy a powered remote surface lab. Survey 1800 s/75 Wh; assay 5400 s/225 Wh/1 kg ore; season days 1–30, 2×3600 s 24 h apart, 300 Wh/1 kg ore. Credit on return only.',z.strictObject({asset:name,study:z.enum(['survey','assay','season'])}),['science'],(w,who,p)=>research(w,who,p.asset,p.study),{remote:'asset'}),
  tool('return_research','Requeue an undelivered study from the two-slot local recorder after packet loss. Resending cannot duplicate credit.',z.strictObject({asset:name,study:z.enum(['survey','assay','season'])}),['science'],(w,_,p)=>{
    const e=w.strategy.studies.find(x=>x.asset===p.asset&&x.study===p.study&&x.phase==='stored')
    if(!e)fail('RECORDER','No such stored result')
    if(w.signals.some(x=>x.tag==='science'&&x.data.id===e.id))fail('PENDING','Result queued or transmitting')
    return sendStudy(w,e)
  },{remote:'asset'}),
  tool('query_strategy','Agency evidence only: services, Haven catalog, purchases, opportunities or returned research. Elapsed seconds; row offset, limit 1–100.',query,[...all],(w,_,p)=>{
    const s=w.strategy,offset=p.offset??0,n=p.limit??20
    let rows:object[]
    switch(p.section){
      case 'catalog':rows=items.map(item=>({item,...catalog[item],price:item==='vehicle'?'quote_order':catalog[item].price,available:s.stock[item],unit:['food','water','oxygen','fuel','metal'].includes(item)?'kg':'pieces'}));break
      case 'services':rows=[...knownServices(w)];break
      case 'offers':rows=s.offers.map(o=>({...o,...terms[o.id],bond}));break
      case 'orders':rows=s.orders;break
      case 'research':rows=s.receipts;break
    }
    const more=rows.length>offset+n
    return {...summary(w),rows:rows.slice(offset,offset+n),more,nextOffset:more?offset+n:null,
      ...(p.section==='catalog'?{booking,assemblyBays:1,pads:1,padTime,lead,kgPerDay:rate,liftKg,ports:s.ports,upkeepPerAssetDay:daily}:{}),
      ...(p.section==='research'?{studies,seasonWindow:[DAY,30*DAY],gap:DAY,localRecorderSlots:2}:{})}
  },{read:true}),
]
