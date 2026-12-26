import { z } from 'zod'
import { Rejection } from '../model.ts'
import { mass } from '../../sim/flight.ts'
import { DAY, asset, fail, log, name, tick, tool, uid, type Asset, type Data, type Tool, type World } from '../endurance/core.ts'
import { free, hold, kg, put, release, reserve, room, take } from '../endurance/custody.ts'
import { service } from '../endurance/industry.ts'
import { battery } from '../endurance/reliability.ts'
import { breach, page, pageFields, record, x, type Challenge } from './core.ts'
import { available, funds, invoice, pledge, release as unpledge, statement, transfer, collect } from './finance.ts'
import { handover, lock } from './launch.ts'
import { release as relieve, reserve as staff } from './labor.ts'

const lift={grossKg:60000,interface:'idle port; directly attached to home; uncrewed',location:'Haven home',
  delivery:'25,000 ±50 m prograde equatorial circular Haven parking orbit over home; no rendezvous, agency ascent or reuse',
  slots:1,seconds:2*DAY,fee:500,price:6000,recourse:'Booking fee sunk. Release balance and return surviving home freight on scrub or cancellation.'}
interface Booking {id:string;asset:string;owner:'agency'|'freight';due:number;massKg:number;status:'queued'|'cancelled'|'failed'|'inserted';r?:number[];v?:number[];body?:string}
const imports={filter:200,equipment:1000,metal:15} as const
type Import=keyof typeof imports
interface Haul {id:string;resource:Import;amount:number;massKg:number;price:number;arrives:number;status:'in transit'|'delivered'|'rejected'}
interface Demand {
  id:string;amount:number;ceiling:number;next:number;periods:number;accepted:number;revenue:number;misses:number
  imports:number;local:number;batches:number;claims:string[];downDays:number
}
interface Mill {id:string;at:number;state:'installing'|'operating'|'retired';ready:number;batch?:{ends:number;amount:number};maintenance:number}
export interface Services {
  ramp:{next:number;crew:number;fuelKg:number;boosters:number;payloads:number;queue?:Booking;history:Booking[]}
  road:{crew:number;fuelKg:number;inventory:Record<Import,number>;haul?:Haul;history:Haul[]}
  demand?:Demand;mill?:Mill
}
export function services():Services{
  return {ramp:{next:5*DAY,crew:3,fuelKg:1200000,boosters:60,payloads:6,history:[]},
    road:{crew:2,fuelKg:400,inventory:{filter:200,equipment:12,metal:2000},history:[]}}
}
function book(w:World,owner:Booking['owner'],serial:string,kg:number){
  const r=x(w).market.service.ramp
  if(x(w).isolated||r.queue||r.crew<3||!r.boosters||r.fuelKg<20000)fail('RAMP','No staffed, fueled provider slot')
  if((owner==='agency'?available(w):funds(w,owner))<lift.fee+lift.price)fail('CREDIT','Insufficient available lift funds')
  if(owner==='agency')lock(w,asset(w,serial),true)
  else r.payloads--
  const id=uid(w,'lift')
  transfer(w,owner,'launch',lift.fee,'fee',id);pledge(w,owner,id,lift.price,'provider insertion')
  const b:Booking={id,owner,asset:serial,massKg:kg,status:'queued',due:tick(w.now+lift.seconds)}
  r.queue=b;log(w,'lift_custody',{...b});return {...b}
}
function finishLift(w:World,cancel=false){
  const ramp=x(w).market.service.ramp,b=ramp.queue!
  const a=b.owner==='agency'?asset(w,b.asset):undefined
  b.status=cancel?'cancelled':'failed'
  if(!cancel&&!x(w).isolated){
    ramp.fuelKg-=20000;ramp.boosters--
    transfer(w,'launch','employees',300,'labor',b.id)
    if(a){
      try{handover(w,a);b.status='inserted';b.body=a.flight.body;b.r=[...a.flight.r];b.v=[...a.flight.v]}
      catch(e){if(!(e instanceof Rejection))throw e}
    }else{
      // The carrier's own instrument leaves its inventory. The dedicated
      // provider rail is not a participant asset or a customer depot.
      const home=w.assets.home,R=x(w).system.bodies.haven.radius+25000
      const angle=Math.atan2(home.flight.r[1],home.flight.r[0]),v=Math.sqrt(x(w).system.bodies.haven.mu/R)
      b.r=[R*Math.cos(angle),R*Math.sin(angle),0];b.v=[-v*Math.sin(angle),v*Math.cos(angle),0];b.body='haven';b.status='inserted'
    }
  }
  unpledge(w,b.id)
  if(b.status==='inserted')transfer(w,b.owner,'launch',lift.price,'freight',b.id)
  else if(a){lock(w,a,false);collect(w)}
  delete ramp.queue;ramp.history.push(b);log(w,'lift_result',{...b});record(w,'provider_handover',{...b},a?.id)
  return {...b}
}
const freightSchema=z.strictObject({asset:z.literal('home'),resource:z.enum(['equipment','filter','metal']),amount:z.int().min(1).max(100)})
function dispatch(w:World,p:z.infer<typeof freightSchema>){
  const road=x(w).market.service.road,price=imports[p.resource]*p.amount,massKg=kg(p.resource)*p.amount
  if(x(w).isolated||!w.assets.home||road.haul||road.crew<2||road.fuelKg<10||road.inventory[p.resource]<p.amount||massKg>100)fail('FREIGHT','Need stock and the staffed 100 kg Haven road carrier')
  if(available(w)<price)fail('CREDIT','Insufficient freight funds')
  const id=uid(w,'haul'),arrives=tick(w.now+3*DAY)
  const h:Haul={id,price,massKg,resource:p.resource,amount:p.amount,arrives,status:'in transit'}
  const deposit=Math.ceil(price/5)
  transfer(w,'agency','freight',deposit,'freight',id);pledge(w,'agency',id,price-deposit,'freight acceptance')
  road.fuelKg-=10;road.inventory[p.resource]-=p.amount;road.haul=h
  transfer(w,'freight','employees',20,'labor',id)
  log(w,'freight_dispatch',{...h});return {...h}
}
function certify(w:World,n:number){
  const d=x(w).market.service.demand!
  // Segregate the accepted quantity in the receiving tank. An unlicensed
  // spare in ordinary inventory is not a certificate of production.
  d.claims.push(reserve(w,w.assets.home,'filter',n,w.horizon+1,'market:'+d.id))
}
function deliver(w:World){
  const s=x(w).market.service,r=s.road,h=r.haul!,a=w.assets.home
  const ok=!x(w).isolated&&a.status==='operational'&&!a.suspended&&service(w,a,'warehouse')&&room(a,h.resource)>=h.amount
  unpledge(w,h.id)
  if(ok){
    put(w,a,h.resource,h.amount,'freight:'+h.id)
    transfer(w,'agency','freight',h.price-Math.ceil(h.price/5),'freight',h.id)
    if(s.demand&&h.resource==='filter'&&free(w,a,'filter')>=h.amount){certify(w,h.amount);s.demand.imports+=h.amount}
    h.status='delivered'
  }else{
    // Rejected consignments remain with the carrier at the unloading yard.
    // Do not put them back in the origin depot without a return journey.
    h.status='rejected';collect(w)
  }
  r.history.push(h);delete r.haul;log(w,'freight_result',{...h});record(w,'freight_'+h.status,{...h},a.id)
}
const line={installation:6000,retirement:500,upkeepEveryDays:30,maintenance:100,batchSize:8,unitLabor:15,unitWh:30,
  setupSeconds:2*DAY,batchSeconds:3600,cleaning:150,cleanEveryBatches:4,downtimeSeconds:DAY}
function energy(w:World,a:Asset,wh:number){
  a.power.charge-=wh;battery(w,a,wh);w.industry.sites[a.id].meter.loadWh+=wh
}
function commission(w:World){
  const s=x(w).market.service,a=asset(w,'home')
  if(!s.demand||s.mill||!service(w,a,'workshop')||a.suspended||a.power.charge<100||free(w,a,'equipment')<1)fail('LINE','Require licensed tender, free 25 kg kit, 100 Wh and an available home workshop')
  if(available(w)<line.installation+line.retirement)fail('CREDIT','Need both installation and retirement funding')
  const id=uid(w,'mill'),ready=tick(w.now+line.setupSeconds)
  staff(w,'home','engineer',ready+1,id)
  transfer(w,'agency','suppliers',line.installation,'capital',id);pledge(w,'agency',id,line.retirement,'line retirement')
  take(w,a,'equipment',1,'mill:'+id);hold(w,a,id,25,25);energy(w,a,100)
  s.mill={id,ready,at:w.now,state:'installing',maintenance:w.now+line.upkeepEveryDays*DAY}
  log(w,'line_ordered',{...s.mill});return {...s.mill}
}
function batch(w:World,n:number){
  const s=x(w).market.service,a=asset(w,'home'),m=s.mill
  if(!m||m.state!=='operating'||m.ready>w.now||m.batch||a.suspended||!service(w,a,'workshop')||a.power.charge<n*line.unitWh||free(w,a,'metal')<3*n)fail('LINE','Need online line, power and 3 kg free metal per unit')
  if(available(w)<n*line.unitLabor)fail('CREDIT','Need free batch labor funds')
  const ends=tick(w.now+line.batchSeconds)
  staff(w,'home','industrial',ends+1,m.id)
  transfer(w,'agency','employees',line.unitLabor*n,'labor',m.id)
  take(w,a,'metal',3*n,'mill-feed',undefined,m.id);hold(w,a,m.id,25+3*n,25+3*n);energy(w,a,line.unitWh*n)
  m.batch={amount:n,ends};log(w,'line_batch',{...m.batch});return {...m.batch}
}
function retire(w:World){
  const s=x(w).market.service,m=s.mill,a=w.assets.home
  if(!m||m.batch||m.state!=='operating')fail('LINE','Require idle commissioned line')
  unpledge(w,m.id);transfer(w,'agency','suppliers',line.retirement,'retirement',m.id)
  hold(w,a,m.id,0,0);put(w,a,'scrap',25,'retire:'+m.id);m.state='retired';log(w,'line_retired',{id:m.id});return {id:m.id}
}
function processMill(w:World,m:Mill){
  const a=w.assets.home,d=x(w).market.service.demand!,j=x(w).workforce.jobs[m.id]
  if(m.maintenance<=w.now){
    invoice(w,line.maintenance,m.id,'suppliers','maintenance');m.maintenance+=line.upkeepEveryDays*DAY
  }
  if(m.state==='installing'&&m.ready<=w.now){
    if(!j||j.seconds<line.setupSeconds||a.suspended||!service(w,a,'workshop')){
      m.ready=w.now+DAY;d.downDays++;invoice(w,line.cleaning,m.id,'suppliers','downtime')
      if(j)j.until=m.ready+1
      return
    }
    relieve(w,m.id);m.state='operating';log(w,'line_accepted',{id:m.id})
  }
  if(!m.batch||m.batch.ends>w.now)return
  const n=m.batch.amount,ok=j&&j.seconds>=line.batchSeconds&&!a.suspended&&service(w,a,'workshop')
  relieve(w,m.id);delete m.batch;hold(w,a,m.id,25,25)
  if(ok){
    put(w,a,'filter',n,'certified:'+m.id,0,m.id);put(w,a,'scrap',n,'line-scrap',0,m.id)
    if(free(w,a,'filter')>=n){certify(w,n);d.local+=n}
    if(++d.batches%line.cleanEveryBatches===0){
      invoice(w,line.cleaning,m.id,'suppliers','downtime');m.ready=w.now+line.downtimeSeconds;d.downDays++
    }
  }else{put(w,a,'scrap',3*n,'failed-batch',0,m.id);invoice(w,line.cleaning,m.id,'suppliers','downtime');d.downDays++}
  log(w,'line_output',{id:m.id,accepted:ok?n:0,ready:m.ready})
}
const unitReward=220
function demand(w:World,d:Demand){
  let n=d.amount
  const a=w.assets.home
  while(n&&d.claims.length&&!a.suspended&&service(w,a,'warehouse')){
    const c=w.custody.claims[d.claims[0]],used=Math.min(n,c.remaining)
    if(used){take(w,a,'filter',used,'settlement service',c.id);n-=used}
    if(!c.remaining)d.claims.shift()
  }
  d.periods++;d.next+=15*DAY
  const delivered=d.amount-n,reward=delivered*unitReward
  unpledge(w,d.id,d.amount*unitReward)
  if(n){d.misses++;breach(w,'on-time service');invoice(w,500*n,d.id,'settlement','penalty')}
  if(reward){transfer(w,'settlement','agency',reward,'accepted',d.id);d.revenue+=reward;d.accepted+=delivered}
  const data={period:d.periods,delivered,missed:n,reward}
  log(w,'material_service',data);record(w,'material_service',data,a.id)
}
export function serviceLimit(w:World){
  const {ramp,road,mill,demand}=x(w).market.service
  let next=Math.min(ramp.next,ramp.queue?.due??Infinity,road.haul?.arrives??Infinity,demand?.next??Infinity)
  if(mill&&mill.state!=='retired')next=Math.min(next,mill.state==='installing'?mill.ready:Infinity,mill.batch?.ends??Infinity,mill.maintenance)
  return next
}
export function serviceDue(w:World){
  const {ramp,road,mill,demand:d}=x(w).market.service
  if(ramp.queue&&w.now>=ramp.queue.due)finishLift(w)
  if(road.haul&&w.now>=road.haul.arrives)deliver(w)
  if(mill&&mill.state!=='retired')processMill(w,mill)
  if(ramp.next<=w.now){
    ramp.next+=30*DAY
    if(!x(w).isolated&&w.assets.home&&!ramp.queue&&ramp.boosters&&ramp.payloads&&funds(w,'freight')>=lift.price+lift.fee&&road.crew>=2&&!road.haul)
      book(w,'freight',`freight-instrument-${ramp.payloads}`,250)
  }
  if(d&&d.next<=w.now){demand(w,d);if(d.periods===12&&mill?.state==='operating'&&!mill.batch)retire(w)}
}
function lifecycle(w:World){
  const {demand,mill,road}=x(w).market.service,s=statement(w)
  // Unpaid expenses are already accrued. Only outstanding principal and
  // collateral add to the all-in cost, even after a loan matures in arrears.
  let totalCost=s.expenses+s.outstanding
  for(const bill of x(w).finance.arrears)if(bill.kind!=='principal'&&bill.kind!=='internal')totalCost-=bill.amount
  return {demand,mill,line,imports,dispatch:road.haul,expenses:s.expenses,costs:s.costs,remainingLiabilities:s.outstanding,
    totalCost,operatingMargin:(demand?.revenue??0)-totalCost}
}
export function serviceCost(key:string,p:Data){
  if(key==='lift_book')return lift.price+lift.fee
  if(key==='order_freight')return imports[p.resource as Import]*Number(p.amount)
  if(key==='commission_line')return line.installation+line.retirement
  if(key==='run_line')return line.unitLabor*Number(p.amount)+line.cleaning
  return 0
}
export const serviceTools:Tool[]=[
  tool('lift_board','Commercial provider rate card, custody, queue and historical measured insertions.',z.strictObject(pageFields),['fleet','planner','logistics'],(w,_,p)=>{
    const r=x(w).market.service.ramp
    return {terms:lift,queue:r.queue,available:!x(w).isolated&&!r.queue&&!!r.boosters&&!!w.assets.home,...page(r.history,p)}
  },{read:true}),
  tool('lift_book','Release a home-berthed carrier to a paid commercial provider. Neither self-flight nor reuse.',z.strictObject({asset:name}),['fleet','logistics'],(w,_,p)=>{
    if(!w.seen[p.asset]?.links.includes('home')&&!w.assets.home?.links.includes(p.asset))fail('LOCATION','Require a reported home berth')
    const a=asset(w,p.asset),kg=mass(a.flight)-a.flight.rig!.attached
    if(a.kind!=='ship'||a.ship.crew.length||kg>lift.grossKg||!a.modules.includes('port')||!a.links.includes('home'))fail('LIFT','Require uncrewed port-equipped carrier ≤60,000 kg at home')
    return book(w,'agency',a.id,kg)
  }),
  tool('lift_cancel','Recover a queued payload at home; forfeit only the booking fee.',z.strictObject({asset:name}),['fleet','logistics'],(w,_,p)=>{
    const b=x(w).market.service.ramp.queue
    if(!b||b.owner!=='agency'||b.asset!==p.asset)fail('LIFT','No cancellable booking here')
    return finishLift(w,true)
  }),
  tool('freight_board','Haven road carrier, 100 kg, 3 days, one load. 20% dispatch deposit rounded up, rest on working-warehouse receipt. No off-world delivery.',z.strictObject(pageFields),['planner','logistics'],(w,_,p)=>{
    const r=x(w).market.service.road
    return {unitPrices:imports,remaining:r.inventory,available:!x(w).isolated&&!r.haul&&r.fuelKg>=10,dispatched:r.haul,...page(r.history,p)}
  },{read:true}),
  tool('order_freight','Dispatch equipment, certified filters or metal from a finite outlying Haven depot to home.',freightSchema,['logistics'],(w,_,p)=>dispatch(w,p)),
  tool('lifecycle_report','Tender terms, accepted quantities and revenue, actual costs, commissioning, capacity, downtime and liabilities.',z.strictObject({}),['logistics','infrastructure','planner'],w=>lifecycle(w),{read:true}),
  tool('commission_line','Install a licensed filter mill at home. One equipment kit, 100 Wh, 2 staffed days; fund retirement now.',z.strictObject({asset:z.literal('home')}),['infrastructure'],w=>commission(w)),
  tool('run_line','Produce 1–8 certified 2 kg filters and 1 kg scrap each: 3 kg metal, 30 Wh and 15 labor credits per unit, one industrial hour per batch.',z.strictObject({asset:z.literal('home'),amount:z.int().min(1).max(8)}),['infrastructure'],(w,_,p)=>batch(w,p.amount)),
  tool('retire_line','Dismantle an idle production line and settle its retirement liability.',z.strictObject({asset:z.literal('home')}),['infrastructure'],w=>retire(w)),
]
export const falseEconomy:Challenge={
  title:'The False Economy',days:180,
  brief:'Haven municipality needs certified scrubber cartridges every 15 days, including day 180. Standard: 1 per period, 18,700 credits all-in. High: 8, 27,000 credits. Compare the road carrier with licensed manufacture. Generic untested spares are ineligible.',
  objectives:['on-time service','lifecycle ceiling','closed liabilities'],
  rules:{periodDays:15,periods:12,standard:{amount:1,ceiling:18700},high:{amount:8,ceiling:27000},rewardPerUnit:unitReward,cost:'All agency outlays (including payroll and installation) plus still committed exposure, no revenue offset.'},
  setup(w){
    const high=x(w).variant==='high',amount=high?8:1,id=uid(w,'tender')
    pledge(w,'settlement',id,12*amount*unitReward,'municipal cartridge service')
    x(w).market.service.demand={id,amount,ceiling:high?27000:18700,next:15*DAY,periods:0,accepted:0,revenue:0,misses:0,imports:0,local:0,batches:0,claims:[],downDays:0}
  },
  evaluate(w){
    const {demand:d,totalCost,remainingLiabilities}=lifecycle(w)
    return {'on-time service':d!.periods===12&&d!.accepted===12*d!.amount&&!d!.misses,'lifecycle ceiling':totalCost<=d!.ceiling,'closed liabilities':remainingLiabilities===0}
  },
  plan(d,kind){
    const report=d.query('lifecycle_report'),demand=report.demand as Demand,terms=report.line as typeof line
    const n=demand.amount,cost=12*n*(report.imports as typeof imports).filter
    const local=kind==='alternative'||kind==='positive'&&cost>terms.installation+terms.retirement+12*n*terms.unitLabor+6*terms.maintenance+3*terms.cleaning
    if(local){d.issue('commission_line',{asset:'home'});d.wait(d.now()+terms.setupSeconds)}
    for(let i=0;i<12;i++){
      if(i)d.wait(15*i*DAY)
      if(local)d.issue('run_line',{asset:'home',amount:n})
      else d.issue('order_freight',{asset:'home',resource:'filter',amount:n})
    }
  },
}
