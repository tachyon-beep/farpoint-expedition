import { mass } from '../../sim/flight.ts'
import { syncTanks } from '../../sim/hardware.ts'
import { plantMass } from '../../sim/plant.ts'
import { seats, storesMass } from '../../sim/program.ts'
import { emit, fail, stat, type Amounts, type Asset, type Setup, type World } from './core.ts'

export const MG=1_000_000
interface Material {unit:'kg'|'each';kg:number;store:string;interface:'liquid'|'gas'|'cargo';litres?:number}
const bulk=(store:string,litres?:number,link:Material['interface']='cargo'):Material=>({unit:'kg',kg:1,store,litres,interface:link})
const piece=(kg:number,store='rack'):Material=>({unit:'each',kg,store,interface:'cargo'})
export const catalog:Record<string,Material>={
  fuel:bulk('chemical tank',1.2,'liquid'),rcs:bulk('translation tank',1,'liquid'),electric:bulk('ion feed',.5,'gas'),
  water:bulk('potable tank',1,'liquid'),oxygen:bulk('oxygen bottle',4,'gas'),co2:bulk('scrubber tank',2,'gas'),
  food:bulk('pantry',2),ice:bulk('cold bin',1.1),ore:bulk('hopper',.5),metal:bulk('bin',.15),structural:bulk('rack'),
  concentrate:bulk('bin'),brine:bulk('effluent tank',.9,'liquid'),uranium:bulk('shielded bin'),waste:bulk('waste bin'),scrap:bulk('bin'),
  parts:piece(5),pump:piece(10),filter:piece(2),module:piece(100),electronics:piece(1),seal:piece(1),sample:piece(2,'sample case'),equipment:piece(25),
}
export function kg(r:string) {
  if(!Object.hasOwn(catalog,r)) fail('RESOURCE','Unknown physical resource')
  return catalog[r].kg
}
export function validate(r:string,n:number,zero=false) {
  const unit=kg(r)
  if(!Number.isFinite(n)||n<0||(!zero&&!n)||n*unit*MG>Number.MAX_SAFE_INTEGER) fail('AMOUNT','Invalid physical quantity')
  if(catalog[r].unit==='each'&&!Number.isInteger(n)) fail('UNIT','Transfer whole items only')
}
// One mixture per compatible store. Fresh mass is eligible for one delivery,
// at a different installation from its origin. Locality survives that credit.
interface Share {
  mg:number;local:number;fresh:number;freshLocal:number
  // Extracted off-world during the charter's unattended and isolated periods.
  unattended?:number;isolated?:number
}
interface Mixture {mg:number;origins:Record<string,Share>}
interface Item {
  serial:string;source:string;batch:string;origin:string;condition:'usable';available:number;sample?:string
  lineage:Record<string,Share>
}
interface Lot {
  mg:number;residual:number;origins:Record<string,Share>;items?:Item[];available:number;condition:'usable'|'lost'
}
interface Entry {mg:number;localMg:number}
interface Account {sources:Record<string,Entry>;sinks:Record<string,Entry>}
export interface Stock {
  capacity:number;lots:Record<string,Lot>;flows:Record<string,Account>;floors:Amounts;claims:string[]
  holds:Record<string,{mass:number;space:number}>;held:number;encumbered:number;looseMg:number
  batches:Record<string,Mixture>;received:{kg:number;local:number};serial:number;stages:number;dry:number
  line?:string;incoming?:{resource:string;amount:number};lost?:boolean
  breath?:{at:number;food:number;oxygen:number;co2:number}
}
export function stock():Stock {
  return {capacity:0,lots:{},flows:{},floors:{},claims:[],holds:{},held:0,encumbered:0,looseMg:0,batches:{},
    received:{kg:0,local:0},serial:0,stages:0,dry:0}
}
function stages(a:Asset,key:'fuel'|'capacity'|'dry') {
  let value=0
  for(const stage of a.flight.stages) value+=stage[key]
  return value
}
const mapped=(a:Asset,r:string)=>r==='food'||r==='parts'||r==='ore'||r==='sample'||r==='oxygen'||r==='water'||r==='co2'||(r==='fuel'&&a.kind==='ship')
const tank=(a:Asset,r:string)=>a.kind==='ship'&&(r==='fuel'||r==='oxygen'||r==='water'||r==='co2')
export function quantity(a:Asset,r:string):number {
  const unit=kg(r)
  switch(r) {
    case 'fuel': if(a.kind==='ship') return stages(a,'fuel');break
    case 'food': return a.ship.supplies
    case 'parts': return a.ship.spares
    case 'ore': return a.ship.ore
    case 'sample': return a.samples.length
    case 'water': case 'oxygen': case 'co2': return a.flight.plant![r]
  }
  const lot=a.stock.lots[r]
  return lot?(lot.mg+lot.residual)/(MG*unit):0
}
function stores(a:Asset) {return storesMass(a.ship,a.samples)+a.stock.looseMg/MG}
export function weigh(w:World,a:Asset) {
  if(a.flight.rig) a.flight.rig.cargo=stores(a)+plantMass(a.flight)+a.stock.held
  if(!a.links.length) return
  // The assembly root already represents each attached member once. A
  // handoff within it must not change total mass before the next flight step.
  const members=new Set([a])
  let root:Asset|undefined
  for(const member of members) {
    if(member.flight.rig!.attached) root=member
    for(const id of member.links) members.add(w.assets[id])
  }
  if(root) {
    let attached=0
    for(const member of members) if(member!==root) attached+=mass(member.flight)
    root.flight.rig!.attached=attached
  }
}
/** Occupied common hold, not pressure vessels, crew, reserved space or installed mass. */
export function cargo(a:Asset) {
  return stores(a)-85*a.ship.crew.length+(a.kind==='ship'?0:plantMass(a.flight))
}
function space(a:Asset,r:string) {
  const s=a.stock
  if(!tank(a,r)) return s.capacity-cargo(a)-s.encumbered
  const build=a.flight.design.build as {oxygenKg?:number;waterKg?:number}|undefined
  const extra=r==='water'?build?.waterKg:r==='oxygen'?build?.oxygenKg:0
  const cap=r==='fuel'?stages(a,'capacity'):seats(a.flight)*(r==='water'?14:4)+(extra??0)
  return cap-quantity(a,r)
}
export function room(a:Asset,r:string):number {
  const unit=kg(r), held=a.stock.incoming
  let n=space(a,r)
  if(held&&(held.resource===r||(!tank(a,r)&&!tank(a,held.resource)))) n-=held.amount*kg(held.resource)
  return Math.max(0,catalog[r].unit==='each'?Math.floor(n/unit+1e-10):n)
}
/** A process may carry mass outside inventory while still occupying storage. */
export function hold(w:World,a:Asset,id:string,massKg:number,spaceKg:number) {
  const s=a.stock, prev=s.holds[id]
  s.held+=massKg-(prev?.mass??0);s.encumbered+=spaceKg-(prev?.space??0)
  if(massKg||spaceKg) s.holds[id]={mass:massKg,space:spaceKg}
  else delete s.holds[id]
  weigh(w,a)
}
export function local(a:Asset,r:string) {
  const unit=kg(r), lot=a.stock.lots[r]
  let n=0
  if(lot) for(const id in lot.origins) n+=lot.origins[id].local
  return n/(MG*unit)
}
export function peek(a:Asset,r:string) {return a.stock.lots[r]?.items?.[0]}
export function delivered(_w:World,a:Asset) {return {...a.stock.received}}

function writePhysical(a:Asset,r:string,n:number,deltaMg:number,items:Item[]|undefined) {
  if(!mapped(a,r)) {a.stock.looseMg+=deltaMg;return}
  switch(r) {
    case 'food': a.ship.supplies=n;break
    case 'parts': a.ship.spares=n;break
    case 'ore': a.ship.ore=n;break
    case 'sample':
      if(n<a.samples.length) a.samples.splice(0,a.samples.length-n)
      else for(let i=a.samples.length;i<n;i++) a.samples.push(items![i].sample!)
      break
    case 'oxygen': case 'water': case 'co2': a.flight.plant![r]=n;break
    case 'fuel': {
      // Never resize a physical stage. Fill or drain in firing order.
      let change=n-stages(a,'fuel')
      for(const stage of a.flight.stages) {
        const d=Math.max(-stage.fuel,Math.min(change,stage.capacity-stage.fuel))
        stage.fuel+=d;change-=d
        if(!change) break
      }
      if(a.flight.rig?.hull)syncTanks(a.flight)
    }
  }
}
function add(origins:Record<string,Share>,id:string,mg:number,local:number,fresh:number,freshLocal:number,unattended=0,isolated=0) {
  const part=origins[id]
  if(!part) origins[id]={mg,local,fresh,freshLocal}
  else {part.mg+=mg;part.local+=local;part.fresh+=fresh;part.freshLocal+=freshLocal}
  if(unattended) origins[id].unattended=(part?.unattended??0)+unattended
  if(isolated) origins[id].isolated=(part?.isolated??0)+isolated
}
// Withdraw the same fraction of every origin and credit class. Only the
// physical mass is quantized: rounding origin shares would allow selection by
// pumping repeatedly in small aliquots. A full drain takes all remainders.
function split(from:Record<string,Share>,fraction:number,to?:Record<string,Share>) {
  let local=0
  for(const id in from) {
    const part=from[id], n=part.local*fraction
    local+=n
    if(to) add(to,id,part.mg*fraction,n,part.fresh*fraction,part.freshLocal*fraction,
      (part.unattended??0)*fraction,(part.isolated??0)*fraction)
    if(fraction===1) delete from[id]
    else {
      part.mg*=1-fraction;part.local-=n;part.fresh*=1-fraction;part.freshLocal*=1-fraction
      if(part.unattended) part.unattended*=1-fraction
      if(part.isolated) part.isolated*=1-fraction
    }
  }
  return local
}
function account(a:Asset,r:string,reason:string,deltaMg:number,localMg:number,credit:boolean) {
  const f=a.stock.flows[r]??={sources:{},sinks:{}}
  const book=credit?f.sources:f.sinks
  const entry=book[reason]??={mg:0,localMg:0}
  entry.mg+=Math.abs(deltaMg);entry.localMg+=localMg
}
function settle(w:World,a:Asset,r:string,lot:Lot,mg:number,localMg:number,reason:string,credit:boolean,physical:boolean) {
  const prev=lot.mg, delta=mg-(prev+lot.residual)
  lot.mg=Math.round(mg);lot.residual=mg-lot.mg
  if(!physical) writePhysical(a,r,mg/(MG*kg(r)),delta,lot.items)
  account(a,r,reason,lot.mg-prev,localMg,credit)
  if(!credit&&(reason==='life'||reason==='scrubber')&&(r==='food'||r==='oxygen'||r==='co2')) {
    if(a.stock.breath?.at!==w.now) a.stock.breath={at:w.now,food:0,oxygen:0,co2:0}
    a.stock.breath[r]=localMg/-delta
  }
  if(!credit&&reason==='life'&&r==='water') {
    const key=a.id+':waterConsumed', k=a.id+':localWaterConsumed'
    stat(w,'waterConsumed',-delta/MG);stat(w,'localWaterConsumed',localMg/MG)
    w.checks[key]=(w.checks[key]??0)-delta/MG;w.checks[k]=(w.checks[k]??0)+localMg/MG
  }
}
interface Parcel extends Mixture {items?:Item[]}
function remove(w:World,a:Asset,r:string,n:number,reason:string,output?:Parcel,physical=false) {
  const lot=a.stock.lots[r], prior=lot.mg+lot.residual, mg=Math.min(prior,n*kg(r)*MG)
  if(w.x&&reason==='life'&&r==='water') {
    const phase=w.x.isolated?'isolated':'unattended'
    // A settlement of elapsed consumption at T belongs to the interval ending
    // at T. The common calendar splits exactly at both charter boundaries.
    if(w.x.isolated||w.now>900*86400) {
      let renewed=0
      for(const id in lot.origins) renewed+=lot.origins[id][phase]??0
      const key=`${a.id}:${phase}:`
      w.checks[key+'water']=(w.checks[key+'water']??0)+mg/MG
      w.checks[key+'renewed']=(w.checks[key+'renewed']??0)+renewed*(mg/prior)/MG
    }
  }
  let part=0
  if(lot.items) {
    // Whole pieces are FIFO, never blended with the next serial on the rack.
    const moved=lot.items.splice(0,n)
    for(const item of moved) for(const id in item.lineage) {
      const p=item.lineage[id]
      part+=p.local
      if(output) add(output.origins,id,p.mg,p.local,p.fresh,p.freshLocal,p.unattended,p.isolated)
      add(lot.origins,id,-p.mg,-p.local,-p.fresh,-p.freshLocal,-(p.unattended??0),-(p.isolated??0))
      if(lot.origins[id].mg<1e-7) delete lot.origins[id]
    }
    if(output&&'items' in output) output.items=moved
  } else part=split(lot.origins,mg/prior,output?.origins)
  if(output) output.mg+=mg
  settle(w,a,r,lot,prior-mg,part,reason,false,physical)
  return Math.min(1,Math.max(0,part/mg))
}
function receive(w:World,a:Asset,r:string,n:number,source:string,fraction:number,batch?:string,parcel?:Parcel,physical=false) {
  const s=a.stock, mg=parcel?.mg??n*kg(r)*MG
  const lot:Lot=s.lots[r]??={mg:0,residual:0,origins:{},available:w.now,condition:'usable'}
  if(!lot.mg&&!lot.residual) lot.available=w.now
  const incoming:Record<string,Share>=!parcel&&catalog[r].unit==='each'?{}:lot.origins
  let localMg=0
  if(parcel) {
    let fresh=0,freshLocal=0
    for(const id in parcel.origins) {
      const p=parcel.origins[id]
      if(a.kind!=='ship'&&id!==a.id) {fresh+=p.fresh;freshLocal+=p.freshLocal;p.fresh=p.freshLocal=0}
      add(lot.origins,id,p.mg,p.local,p.fresh,p.freshLocal,p.unattended,p.isolated);localMg+=p.local
    }
    if(fresh) {
      s.received.kg+=fresh/MG;s.received.local+=freshLocal/MG
      stat(w,'kgDelivered',fresh/MG);stat(w,'localDelivered',freshLocal/MG)
    }
  } else {
    const mix=batch?s.batches[batch]:undefined
    const used=mix?Math.min(mg,mix.mg):0
    if(mix&&used) {
      localMg+=split(mix.origins,used/mix.mg,incoming)
      mix.mg-=used
      if(mix.mg<1e-7) delete s.batches[batch!]
    }
    if(mg>used) {
      const breath=s.breath
      if(source==='metabolism'&&breath?.at===w.now) fraction=.84*breath.oxygen+.16*breath.food
      if(source==='recycling') {
        const co2=s.lots.co2
        if(breath?.at===w.now&&breath.co2) fraction=breath.co2
        else if(co2&&co2.mg+co2.residual>0) fraction=local(a,'co2')*MG/(co2.mg+co2.residual)
      }
      const rest=mg-used, localMgPart=rest*fraction
      // Breathing and recycling are internal flows, never new freight.
      const fresh=source==='metabolism'||source==='recycling'?0:rest
      // The deposit was actually debited at *start*, not batch completion.
      // This excludes old ice, conversion, scrap and recycling across a cutoff.
      if(w.x&&localMgPart&&a.flight.body!=='haven'&&(r==='ice'||r==='ore')&&source.startsWith('work:')) {
        const job=w.industry.jobs.find(j=>j.id===source.slice(5)&&j.asset===a.id&&j.batch===batch)
        const start=job?.started??-1
        if(job?.recipe==='mine_'+r&&start>=900*86400) {
          const phase=w.x.isolated&&start>=1000*86400?'isolated':'unattended'
          const key=`${a.id}:${phase}:extracted:${r}`
          w.checks[key]=(w.checks[key]??0)+localMgPart/MG
          add(incoming,a.id,rest,localMgPart,fresh,fresh*fraction,phase==='unattended'?localMgPart:0,phase==='isolated'?localMgPart:0)
        } else add(incoming,a.id,rest,localMgPart,fresh,fresh*fraction)
      } else add(incoming,a.id,rest,localMgPart,fresh,fresh*fraction)
      localMg+=localMgPart
    }
  }
  if(catalog[r].unit==='each') {
    const items:Item[]=lot.items??=[]
    if(parcel?.items) for(const item of parcel.items) {
      if(a.kind!=='ship') for(const id in item.lineage) {
        if(id!==a.id) item.lineage[id].fresh=item.lineage[id].freshLocal=0
      }
      item.available=w.now;items.push(item)
    } else {
      const run=batch??`${a.id}:${source}:${s.serial+1}`
      for(const id in incoming) {
        const p=incoming[id]
        add(lot.origins,id,p.mg,p.local,p.fresh,p.freshLocal,p.unattended,p.isolated)
      }
      for(let i=0;i<n;i++) {
        const serial=`${a.id}:${++s.serial}`
        const lineage:Record<string,Share>={}
        for(const id in incoming) {
          const p=incoming[id]
          add(lineage,id,p.mg/n,p.local/n,p.fresh/n,p.freshLocal/n,(p.unattended??0)/n,(p.isolated??0)/n)
        }
        const item:Item={serial,batch:run,source,origin:a.id,available:w.now,condition:'usable',lineage}
        if(r==='sample') item.sample=a.samples[items.length]??serial
        items.push(item)
      }
    }
  }
  settle(w,a,r,lot,lot.mg+lot.residual+mg,localMg,source,true,physical)
}
export function put(w:World,a:Asset,r:string,n:number,source:string,fraction=0,batch?:string) {
  validate(r,n,true)
  if(!n) return
  if(!source||!(fraction>=0&&fraction<=1)) fail('ORIGIN','Physical source and local share required')
  if(a.status==='lost'||a.stock.lost) fail('LOST','No receiving custodian')
  if(n>room(a,r)+1e-9) fail('CAPACITY','Insufficient compatible storage')
  receive(w,a,r,n,source,fraction,batch);weigh(w,a)
}
export function withdraw(w:World,a:Asset,r:string,n:number,sink:string,batch?:string) {
  const mix=batch?(a.stock.batches[batch]??={mg:0,origins:{}}):undefined
  const fraction=remove(w,a,r,n,sink,mix)
  weigh(w,a);return fraction
}
export function move(w:World,a:Asset,b:Asset,r:string,n:number) {
  const parcel:Parcel={mg:0,origins:{},items:undefined}
  const fraction=remove(w,a,r,n,'transfer:'+b.id,parcel)
  receive(w,b,r,n,'transfer:'+a.id,fraction,undefined,parcel)
  weigh(w,a);weigh(w,b)
  return fraction
}
/** Unload a sealed bulk consignment withdrawn through custody.take into a
 * batch. Keep its origin and exhaust first-use credit as for a local line. */
export function acceptFreight(w:World,a:Asset,r:string,id:string,parcel:Mixture) {
  if(!w.x||a.status!=='operational'||a.stock.lost||catalog[r].unit!=='kg'||!parcel.mg||parcel.mg/MG>room(a,r)+1e-9)
    fail('FREIGHT','No compatible receiving store')
  const before=a.stock.received.kg
  receive(w,a,r,parcel.mg/MG,'freight:'+id,0,undefined,parcel)
  parcel.mg=0;parcel.origins={}
  weigh(w,a)
  return a.stock.received.kg-before
}
export function setup(w:World,a:Asset,config:Setup) {
  const s=a.stock, ship=a.kind==='ship'
  s.capacity=config.capacity??(ship?5000:1_000_000)
  if(!Number.isFinite(s.capacity)||s.capacity<0||s.capacity*MG>Number.MAX_SAFE_INTEGER) fail('CAPACITY','Invalid storage mass limit')
  const initial:Amounts={fuel:ship?stages(a,'fuel'):0,food:a.ship.supplies,parts:a.ship.spares,sample:a.samples.length,
    ore:a.ship.ore,water:quantity(a,'water'),oxygen:quantity(a,'oxygen'),co2:quantity(a,'co2'),
    rcs:ship?25:0,electric:ship?10:0,...config.inventory}
  for(const r in initial) validate(r,initial[r],true)
  for(const stage of a.flight.stages) stage.fuel=0
  s.stages=a.flight.stages.length;s.dry=stages(a,'dry')
  if(ship&&initial.fuel>stages(a,'capacity')) fail('CAPACITY','Stage fuel capacity exceeded')
  if(initial.sample<a.samples.length) a.samples.length=initial.sample
  for(const r in initial) {
    if(initial[r]) receive(w,a,r,initial[r],'initial',0)
    else if(mapped(a,r)) writePhysical(a,r,0,0,undefined)
    if(tank(a,r)&&space(a,r)<-1e-9) fail('CAPACITY','Pressure vessel capacity exceeded')
  }
  if(cargo(a)>s.capacity+1e-9) fail('CAPACITY','Cargo mass limit exceeded')
  weigh(w,a)
}
const feeds=['fuel','food','parts','sample','ore','water','oxygen','co2']
const sinks:Record<string,string>={fuel:'exhaust',food:'life',parts:'service',sample:'assay',ore:'processing',water:'life',oxygen:'life',co2:'scrubber'}
/** Meter only the difference since the previous settlement. Stage fuel, plant
 * and manifest remain authoritative; the ledger is not a second usable tank. */
export function reconcile(w:World,a:Asset) {
  const s=a.stock
  if(s.lost) return false
  const staged=a.flight.stages.length<s.stages
  let changed=staged
  if(staged) {
    const dry=stages(a,'dry')
    stat(w,'stageDryLost',s.dry-dry);s.stages=a.flight.stages.length;s.dry=dry
  }
  for(const r of feeds) {
    if(r==='fuel'&&a.kind!=='ship') continue
    const lot=s.lots[r], mg=quantity(a,r)*kg(r)*MG, prev=lot?lot.mg+lot.residual:0
    if(Math.abs(mg-prev)<1e-7) continue
    const delta=(mg-prev)/(MG*kg(r))
    if(delta<0) remove(w,a,r,-delta,staged&&r==='fuel'?'stage':sinks[r],undefined,true)
    else receive(w,a,r,delta,r==='co2'?'metabolism':r==='oxygen'?'recycling':'recovery',0,undefined,undefined,true)
    changed=true
  }
  if(a.status==='lost'||a.flight.status==='destroyed') {
    const lost:Amounts={}
    for(const r in s.lots) {
      const n=quantity(a,r)
      if(n) {lost[r]=n;remove(w,a,r,n,'loss');stat(w,'cargoLost',n*kg(r))}
      s.lots[r].condition='lost'
    }
    emit(w,a.id,'stock_lost',{lost,heldKg:s.held})
    stat(w,'hardwareLost',s.held);s.held=s.encumbered=0;s.holds={};s.batches={};s.lost=true;changed=true
  }
  if(changed) weigh(w,a)
  return changed
}
/** Independent closure against physical balances, per custodian and material.
 * Held mass is not stock: it is checked against the loaded vehicle instead. */
export function audit(w:World) {
  let residualMg=0,inventoryMg=0,heldMg=0,physicalResidualMg=0,violations=0
  const serials=new Set<string>()
  for(const a of Object.values(w.assets)) {
    const s=a.stock
    for(const r in catalog) {
      const n=quantity(a,r), mg=Math.round(n*kg(r)*MG), flows=s.flows[r], lot=s.lots[r]
      let expected=0
      if(flows) {
        for(const k in flows.sources) expected+=flows.sources[k].mg
        for(const k in flows.sinks) expected-=flows.sinks[k].mg
      }
      inventoryMg+=mg;residualMg+=Math.abs(expected-mg)
      if(n<0||mg!==(lot?.mg??0)||space(a,r)<-1e-8) violations++
      if(!lot) continue
      let total=0
      for(const share of Object.values(lot.origins)) {
        total+=share.mg
        if(share.freshLocal>share.local+1e-5||share.fresh>share.mg+1e-5||share.local>share.mg+1e-5) violations++
      }
      if(Math.abs(total-lot.mg-lot.residual)>.5) violations++
      if(lot.items) {
        if(lot.items.length!==n) violations++
        for(const item of lot.items) {if(serials.has(item.serial)) violations++;serials.add(item.serial)}
      }
    }
    heldMg+=Math.round(s.held*MG)
    if(a.flight.rig) physicalResidualMg+=Math.round(MG*Math.abs(a.flight.rig.cargo-stores(a)-plantMass(a.flight)-s.held))
    for(const stage of a.flight.stages) if(stage.fuel<0||stage.fuel>stage.capacity) violations++
  }
  return {balanced:!residualMg&&!physicalResidualMg&&!violations,residualMg,physicalResidualMg,violations,inventoryMg,heldMg}
}
