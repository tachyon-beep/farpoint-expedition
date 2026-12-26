import { z } from 'zod'
import { portPair } from '../../sim/assembly.ts'
import { makeBerth } from '../../sim/berth.ts'
import { groundVelocity, spin } from '../../sim/environment.ts'
import { createFlight, engines, mass } from '../../sim/flight.ts'
import { feedMass, loadTree, refresh, resolveDepletion, syncTanks, withdrawFuel } from '../../sim/hardware.ts'
import { G0, norm, sub } from '../../sim/math.ts'
import { bodies } from '../../sim/orbit.ts'
import { ignition } from '../../sim/plant.ts'
import { engineFactor, properties } from '../../sim/rig.ts'
import { DAY, EPS, asset, emit, fail, name, stat, tick, tool, uid, type Amounts, type Asset, type Data, type Setup, type Tool, type World } from '../endurance/core.ts'
import { audit, free, hold, put, quantity, reserve, room, sync, take } from '../endurance/custody.ts'
import { move } from '../endurance/custody-ledger.ts'
import { count as modules, request, type Grid } from '../endurance/grid.ts'
import { due as dispatchGrid, maintain, service, staff } from '../endurance/industry.ts'
import { massOf } from '../endurance/recipes.ts'
import { battery, degrade, factor, ignition as wear, transferPart } from '../endurance/reliability.ts'
import { addAsset, connect, disconnect } from '../endurance/world.ts'
import { withdraw } from './automation.ts'
import { record, x, type Challenge, type Desk } from './core.ts'
import { fit } from './drawing.ts'
import { draw, drawing, install, installed, serviceable, type Draft, type Drawing } from './engineering.ts'
import { available, charge } from './finance.ts'
import { deficit, release, reserveWorkshop, staffed } from './labor.ts'
import { pad, separated } from './launch.ts'
import { canonical } from './launch-berth.ts'
import { retire, transplant } from './research.ts'

// Hardware identity is independent of the assembly, mount and current drawing.
// Moving a part changes its owner, never the immutable production record.
interface Hardware {
  serial:string;kind:string;model:string;kg:number;drawing:string;revision:number
  madeAt:number;origin:string;owner:string;state:'staged'|'installed'|'scrapped'|'lost'
}
interface Passport {
  serial:string;configuration:number;origin:'existing'|'agency';commissioned?:number
  accepted?:number;reason?:string;fact:number
}
interface Unit {ship:string;serials:Record<string,string>;kitSerials:string[]}
interface Job {
  id:string;yard:string;action:'build'|'engine'|'tank'|'test'|'salvage';ships:string[]
  price:number;remaining:number;duration:number;started:number;watts:number;heat:number;spentWh:number
  fact:number;rate:number;stop:string;paused:boolean;completed:number;ends?:number;cancelled?:boolean
  batch?:{drawing:string;revision:number;units:Unit[];quote:Quote}
}
interface Yard {
  hardware:Record<string,Hardware>;hulls:Record<string,Passport>;jobs:Record<string,Job>
  active:string[];claimed:Record<string,string>
}
export function init():Yard {return {hardware:{},hulls:{},jobs:{},active:[],claimed:{}}}
export function origin(w:World,id:string){return x(w).yard.hulls[id]?.origin==='agency'}
export function busy(w:World,id:string){return !!x(w).yard.claimed[id]}
export function identityTaken(w:World,id:string){
  if(Object.hasOwn(w.assets,id)||busy(w,id))return true
  const pending=x(w).launch.deploying
  for(const ship in pending)if(pending[ship].site===id)return true
  return false
}
export function ready(w:World,id:string){
  const a=w.assets[id],h=x(w).yard.hulls[id]
  return !!a&&a.status==='operational'&&!busy(w,id)&&(!h||h.accepted!==undefined)
}
export function invalidate(w:World,id:string,reason:string){
  const h=x(w).yard.hulls[id]
  if(h){
    h.configuration++;h.reason=reason;delete h.accepted
    h.fact=record(w,'yard_invalidation',{reason,configuration:h.configuration},id,[h.fact])
  }
  withdraw(w,id,reason)
}
function allocate(w:World,ship:string,d:Drawing,origin:string){
  const y=x(w).yard,serials:Record<string,string>={}
  for(const p of d.parts){
    const serial=uid(w,'unit');serials[p.id]=serial
    y.hardware[serial]={serial,owner:ship,origin,state:'staged',madeAt:w.now,kind:p.kind,model:p.model,
      kg:p.kg,drawing:d.drawing,revision:d.revision}
  }
  return serials
}
function mark(w:World,serials:Record<string,string>,state:Hardware['state']){
  const hw=x(w).yard.hardware
  for(const id in serials)hw[serials[id]].state=state
}
function mount(w:World,a:Asset,d:Drawing,serials:Record<string,string>,fact:number,origin:Passport['origin']){
  install(w,a,d,serials)
  mark(w,serials,'installed')
  const parts=w.reliability.parts[a.id]
  for(const kind of ['engine','tank'])if(serials[kind+':0:0'])parts[kind].serial=serials[kind+':0:0']
  x(w).yard.hulls[a.id]={serial:serials.hub,origin,configuration:1,fact}
}
/** Commissioned before T+0: a fixture is not evidence of agency production. */
export function existing(w:World,config:Setup & {id:string},p:Draft):Asset {
  const d=draw(w,p),a=addAsset(w,{capacity:d.payloadKg,...config,design:d.design})
  const serials=allocate(w,a.id,d,'existing')
  mount(w,a,d,serials,record(w,'yard_existing',{drawing:d.drawing,revision:d.revision,serials},a.id),'existing')
  const h=x(w).yard.hulls[a.id];h.commissioned=h.accepted=w.now
  return a
}
/** The flight solver has separated the stages, moved propellant and remapped
 * mounts. The former active propulsion and tank banks go with the booster. */
export function split(w:World,a:Asset,booster:Asset,stage:number){
  const y=x(w).yard,parent=y.hulls[a.id],left=installed(a),right=installed(booster)
  if(parent&&left&&right){
    const serials=right.serials
    for(const key in serials)y.hardware[serials[key]].owner=booster.id
    const fact=record(w,'yard_split',{parent:a.id,stage,serials},booster.id,[parent.fact])
    y.hulls[booster.id]={serial:serials.hub,configuration:1,origin:parent.origin,commissioned:parent.commissioned,
      accepted:parent.accepted,fact}
    parent.fact=fact
    for(const kind of ['engine','tank']){
      const previous=w.reliability.parts[a.id],next=w.reliability.parts[booster.id],fresh=next[kind]
      next[kind]=previous[kind];previous[kind]=fresh
      fresh.serial=left.serials[kind+':'+(stage+1)+':0'];fresh.origin=a.id
      // Upper banks were already on board during launch and environmental exposure.
      const spent=next[kind]
      fresh.dose=spent.dose;fresh.dust=spent.dust;fresh.launches=spent.launches
      if(kind==='tank'){fresh.hours=spent.hours;fresh.pressureCycles=spent.pressureCycles}
      degrade(w,a,kind,kind==='tank'?spent.fatigue:Math.min(spent.fatigue,spent.launches/900+spent.dose/1400000))
    }
    for(const end of [a,booster])end.wear=Math.max(...Object.values(w.reliability.parts[end.id]).map(p=>p.fatigue))
  }
  separated(w,a,booster)
}

const testSeconds=900
const charges={engine:450,tank:350,test:80,salvage:200}
interface Quote {
  drawing:string;revision:number;price:number;materials:Amounts;load:Amounts
  scrapKg:number;dryKg:number;inputKg:number;acceptedKg:number;seconds:number;watts:number
  heat:number;packWh:number;energyWh:number;testFuelKg:number;requires:string[]
}
function quote(d:Drawing):Quote {
  const engines=d.parts.filter(p=>p.kind==='engine').length
  const batteries=d.parts.filter(p=>p.kind==='battery').length
  const electronics=1+d.design.stages.length,parts=d.design.stages.length
  const scrapKg=Math.ceil(.02*d.dryKg),structural=Math.floor(d.dryKg*.45)
  const metal=d.dryKg+scrapKg-structural-25*engines-5*parts-electronics
  const materials={metal,structural,equipment:engines,parts,electronics}
  const load={fuel:d.capacity.fuel,water:d.capacity.water,oxygen:d.capacity.oxygen,
    rcs:d.parts.some(p=>p.kind==='rcs')?Math.min(25,d.payloadKg):0}
  const packWh=300+1200*batteries
  // At most 2 kW goes to charging, 95% DC efficiency. Remaining draw is
  // cutters, welders and the acceptance stand on the same power calendar.
  const seconds=Math.ceil(Math.max(3600+120*d.parts.length+.1*d.dryKg,packWh*3600/(2000*.95)))+testSeconds
  const charging=packWh*3600/(seconds*.95),watts=900+charging,heat=720+.05*charging
  return {drawing:d.drawing,revision:d.revision,price:d.price,materials,load,scrapKg,dryKg:d.dryKg,
    inputKg:massOf(materials)+massOf(load),acceptedKg:d.dryKg+massOf(load)-1,
    seconds,watts,heat,packWh,energyWh:watts*seconds/3600,testFuelKg:1,
    requires:['workshop','assembler','warehouse','port','pump','engineer or powered robot']}
}
export function cost(w:World,key:string,args:Data){
  if(key==='fabricate_vehicle')return drawing(w,String(args.drawing),Number(args.drawingRevision)).price*(args.ships as string[]).length
  if(key==='exchange_hardware')return args.kind==='tank'?charges.tank:charges.engine
  if(key==='test_vehicle')return charges.test
  if(key==='salvage_vehicle')return charges.salvage
  return 0
}
export function build(d:Desk,id:string,p:Draft){
  const terms=d.issue('release_drawing',{...p})
  const work=d.issue('fabricate_vehicle',{yard:'home',drawing:p.drawing,drawingRevision:terms.drawingRevision,ships:[id]})
  d.wait(d.now()+Math.max(21600,Number(work.seconds)+600))
}

function functioning(w:World,y:Asset){
  return y.kind!=='ship'&&y.status==='operational'&&!y.suspended&&service(w,y,'workshop')&&
    service(w,y,'port')&&factor(w,y,'seal')>0&&(!y.ship.crew.length||!deficit(w,y))
}
function accessible(w:World,y:Asset,a:Asset){
  const f=a.flight
  return functioning(w,y)&&a.kind==='ship'&&a.status==='operational'&&!a.suspended&&
    a.links.includes(y.id)&&y.links.includes(a.id)&&!a.stock.line&&!a.computer.guide&&!f.controls.throttle&&
    !f.precision?.ionWatts&&!f.plant!.work&&!w.reliability.jobs[a.id]&&!a.power.outage&&
    factor(w,a,'seal')>0&&factor(w,a,'port')>0&&(!a.ship.crew.length||!deficit(w,a))
}
export function connected(w:World,y:Asset,a:Asset){return !busy(w,a.id)&&accessible(w,y,a)}
export function checkAccess(w:World,y:Asset,a:Asset){
  if(!connected(w,y,a))fail('ACCESS','Need an idle, powered vessel directly latched to a working, sealed workshop')
}
function wreckAt(y:Asset,a:Asset){
  const f=a.flight,g=y.flight
  if(a.status!=='lost'||y.kind!=='site'||f.body!==g.body)return false
  const body=bodies[f.body],theta=spin(body)*(g.t-f.t),c=Math.cos(theta),s=Math.sin(theta),[u,v,z]=f.r
  return norm(sub(f.v,groundVelocity(body,f.r)))<.01&&norm(sub(g.r,[c*u-s*v,s*u+c*v,z]))<=20
}
function berth(w:World,y:Asset){
  return y.links.length<4*modules(y,'port')&&service(w,y,'assembler')&&service(w,y,'warehouse')&&service(w,y,'pump')
}
function open(w:World,y:Asset,action:Job['action'],ships:string[],price:number,duration:number,watts:number,heat:number){
  if(!functioning(w,y)||staff(w,y)<1)fail('YARD','Need a free powered workshop, service port and a worker or robot')
  if(available(w)<price)fail('FUNDS','Insufficient funds for this order')
  const state=x(w).yard,id=uid(w,'yard')
  if(!reserveWorkshop(w,y.id,id,'engineer',true))fail('DUTY','No free engineer or powered industrial robot')
  charge(w,price,'yard:'+id)
  maintain(w,y,1)
  const data={id,action,ships,price,seconds:duration,watts,heat}
  const fact=record(w,'yard_order',data,y.id)
  const j:Job={id,yard:y.id,action,ships,price,duration,remaining:duration,started:w.now,rate:0,
    stop:'queued',paused:false,completed:0,watts,heat,spentWh:0,fact}
  state.jobs[id]=j;state.active.push(id)
  for(const ship of ships)state.claimed[ship]=id
  emit(w,y.id,'yard_order',data)
  return j
}
function status(j:Job){
  return {job:j.id,action:j.action,ships:j.ships,completed:j.completed,price:j.price,seconds:j.duration,
    remaining:j.remaining,spentWh:j.spentWh,rate:j.rate,stop:j.stop,started:j.started,ends:j.ends,cancelled:j.cancelled}
}
function close(w:World,j:Job,cancelled=false){
  const s=x(w).yard
  release(w,j.id);maintain(w,w.assets[j.yard],-1)
  for(const ship of j.ships)if(s.claimed[ship]===j.id)delete s.claimed[ship]
  s.active.splice(s.active.indexOf(j.id),1);j.ends=w.now;j.cancelled=cancelled
  j.rate=0;j.stop=cancelled?'cancelled':'complete'
  emit(w,j.yard,'yard_closed',status(j))
}
function orbitalFit(y:Asset,d:Drawing){
  // Evaluate the drawing's actual service circuits before allocating hardware.
  const f=createFlight(d.design)
  makeBerth(f)
  fit(f,d,Object.fromEntries(d.parts.map(c=>[c.id,c.id])))
  return !!portPair(y.flight,f)
}
function stageRun(w:World,y:Asset,ships:string[],d:Drawing){
  if(!berth(w,y))fail('FACILITY','Require powered assembler, storage, pump and open service berth')
  if(y.flight.status==='flying'&&!orbitalFit(y,d))fail('PORT','Orbital assembly requires compatible exposed powered ports')
  const state=x(w)
  if(state.yard.active.filter(k=>state.yard.jobs[k].yard===y.id&&state.yard.jobs[k].batch).length>=modules(y,'assembler'))
    fail('BUSY','All assembly lines occupied')
  if(new Set(ships).size!==ships.length||ships.some(id=>identityTaken(w,id)))
    fail('REGISTRY','Reserve distinct unused hull identities')
  const q=quote(d),count=ships.length,all:Amounts={...q.materials,...q.load}
  for(const r in all)if(free(w,y,r)+1e-9<all[r]*count)fail('STOCK',`Need ${all[r]*count} free ${r} at yard`)
  const j=open(w,y,'build',ships,d.price*count,q.seconds,q.watts,q.heat)
  const units:Unit[]=[]
  for(const ship of ships){
    const serials=allocate(w,ship,d,j.id),unit=serials.hub
    const kitSerials=y.stock.lots.equipment.items!.slice(0,q.materials.equipment).map(item=>item.serial)
    for(const r in all)if(all[r])take(w,y,r,all[r],'yard:'+unit,undefined,Object.hasOwn(q.load,r)?unit+':'+r:unit)
    hold(w,y,unit,q.inputKg,q.inputKg)
    units.push({ship,serials,kitSerials})
    const row={job:j.id,ship,serials,kitSerials,...q}
    j.fact=record(w,'yard_staged',row,y.id,[j.fact]);emit(w,y.id,'yard_staged',row)
  }
  j.batch={drawing:d.drawing,revision:d.revision,units,quote:q}
  return status(j)
}
// The pressure vessel under test exists only once: a held charge moves into
// the new ledger with its original provenance, not an invented initial load.
function unpack(w:World,source:Asset,dest:Asset,batch:string,r:string,n:number){
  if(!n)return
  if(source!==dest){dest.stock.batches[batch]=source.stock.batches[batch];delete source.stock.batches[batch]}
  put(w,dest,r,n,'yard:'+batch,0,batch)
}
function staticTest(w:World,j:Job,a:Asset){
  const f=a.flight,p=f.plant!,s=f.stages[0],h=x(w).yard.hulls[a.id]
  let reason='',fuelKg=0,thrustN=0
  refresh(f)
  if(!s||s.fuel<1||free(w,a,'fuel')<1||engineFactor(f)<=0||!serviceable(a)||feedMass(f)<1)reason='feed, actuator or service topology'
  else if(!factor(w,a,'engine')||!factor(w,a,'tank')||!factor(w,a,'avionics'))reason='inoperative bank'
  else {
    // A positive-pressure ground fixture seats the propellant; symmetric
    // deflectors on the static stand cancel the net exhaust impulse.
    const settled=p.settled;p.settled=120
    try {ignition(a,1)}
    catch(e){if(!(e instanceof Error)||e instanceof TypeError||e instanceof RangeError)throw e;reason=e.message}
    finally {p.settled=settled}
    if(!reason){
      const motor=engines[s.engine],rated=motor.thrust*s.engines
      thrustN=rated*engineFactor(f)*factor(w,a,'engine');fuelKg=1
      const seconds=fuelKg*motor.isp*G0/thrustN,rig=f.rig!
      s.fuel-=fuelKg
      const depleted=withdrawFuel(f,fuelKg)
      sync(w,a);battery(w,a,.25*s.engines)
      wear(w,a,fuelKg,seconds,true)
      loadTree(f,properties(f,true),{q:rig.q,axis:f.axis,omega:rig.omega,tracking:false,saturated:false,alpha:[0,0,0]},
        seconds,0,thrustN,[0,0,1],0,0)
      if(depleted)resolveDepletion(f)
      if(thrustN<.9*rated||!factor(w,a,'engine')||p.computerK>=348||p.faults.leak||rig.parts.some(p=>p.failed))
        reason='loaded rating not met'
    }
  }
  if(reason){delete h.accepted;h.reason=reason;stat(w,'yardRejected')}
  else {h.commissioned??=w.now;h.accepted=w.now;delete h.reason;stat(w,'yardPassed')}
  const result={job:j.id,ship:a.id,serial:h.serial,configuration:h.configuration,passed:!reason,reason,
    fuelKg,thrustN,kg:mass(f)-f.rig!.attached,spentWh:j.spentWh}
  h.fact=record(w,'yard_test',result,a.id,[h.fact,j.fact]);emit(w,j.yard,'yard_test',result)
}
function assemble(w:World,j:Job,y:Asset){
  const run=j.batch!,{ship,serials}=run.units[j.completed],q=run.quote,unit=serials.hub
  const d=drawing(w,run.drawing,run.revision),f=y.flight
  hold(w,y,unit,0,0)
  const a=addAsset(w,{id:ship,design:d.design,capacity:d.payloadKg,body:f.body,ground:y.ground,
    altitude:f.status==='landed'?0:undefined,lat:y.lat,lon:y.lon,cadence:y.cadence,
    inventory:{fuel:0,oxygen:0,water:0,rcs:0,electric:0,food:0,parts:0}})
  a.flight.r=[...f.r];a.flight.v=[...f.v];a.flight.status=f.status
  mount(w,a,d,serials,j.fact,'agency')
  a.power.charge=Math.min(q.packWh,a.power.capacity)
  for(const [r,n] of Object.entries(q.load))unpack(w,y,a,unit+':'+r,r,n)
  put(w,y,'scrap',q.scrapKg,'yard:'+unit,0,unit)
  // The remaining stock mixture is embodied in the structure, not loose stock.
  delete y.stock.batches[unit]
  connect(w,y.id,a.id)
  if(f.status==='flying')canonical(w,y)
  staticTest(w,j,a)
  delete x(w).yard.claimed[ship]
  stat(w,'fabricatedKg',d.dryKg)
}

function exchangeable(w:World,a:Asset,b:Asset,kind:'tank'|'engine'){
  const s=a.flight.stages[0],t=b.flight.stages[0]
  if(a===b||!installed(a)||!installed(b)||!s||!t||a.ship.crew.length||b.ship.crew.length)return false
  if(kind==='engine')return s.engine===t.engine&&s.engines===t.engines
  return s.tank===t.tank&&s.tanks===t.tanks&&a.flight.stages.length===1&&b.flight.stages.length===1&&
    free(w,a,'fuel')===s.fuel&&free(w,b,'fuel')===t.fuel
}
function exchange(w:World,j:Job,kind:'tank'|'engine'){
  const [a,b]=j.ships.map(id=>w.assets[id]),left=installed(a)!,right=installed(b)!
  const y=x(w).yard,f=a.flight,g=b.flight
  const i=f.design.stages.length-f.stages.length,k=g.design.stages.length-g.stages.length
  const received:string[]=[],returned:string[]=[],tanks:{left:string;right:string;u:number;v:number}[]=[]
  // A complete bank travels with the original line-replaceable unit. The
  // mounting geometry and the recipient's upstream valve positions stay put.
  transferPart(w,b,a,kind)
  for(const p of f.rig!.parts){
    if(p.stage!==i||p.kind!==kind)continue
    const id=kind+':'+k+':'+p.id.split(':')[2]
    const q=g.rig!.parts.find(m=>m.id===id)!,u=left.serials[p.id],v=right.serials[id]
    if(kind==='tank')tanks.push({left:p.id,right:id,u:left.mounts[p.id].fuel!,v:right.mounts[id].fuel!})
    const condition={failed:p.failed,fatigue:p.fatigue,temperature:p.temperature,load:p.load}
    Object.assign(p,{failed:q.failed,fatigue:q.fatigue,temperature:q.temperature,load:q.load})
    Object.assign(q,condition)
    left.serials[p.id]=v;right.serials[id]=u
    y.hardware[u].owner=b.id;y.hardware[v].owner=a.id
    received.push(v);returned.push(u)
  }
  if(kind==='engine')transplant(w,a,b)
  else {
    const n=quantity(a,'fuel'),m=quantity(b,'fuel')
    // A pair of isolated slings: do not blend either tank through yard stock.
    take(w,a,'fuel',n,'tank:'+j.id,undefined,j.id+'a')
    take(w,b,'fuel',m,'tank:'+j.id,undefined,j.id+'b')
    unpack(w,b,a,j.id+'b','fuel',m)
    unpack(w,a,b,j.id+'a','fuel',n)
    for(const cell of tanks){
      left.mounts[cell.left].fuel=cell.v
      right.mounts[cell.right].fuel=cell.u
    }
  }
  syncTanks(f);syncTanks(g);refresh(f);refresh(g)
  const data={job:j.id,kind,ship:a.id,donor:b.id,received,returned}
  const fact=record(w,'yard_exchange',data,j.yard,[j.fact,y.hulls[a.id].fact,y.hulls[b.id].fact])
  for(const end of [a,b]){
    y.hulls[end.id].fact=fact;invalidate(w,end.id,kind+' bank exchanged');end.reportAt=w.now
  }
  emit(w,j.yard,'yard_exchange',data)
}
function recoverable(w:World,y:Asset,a:Asset){
  if(!functioning(w,y)||!service(w,y,'warehouse')||a.ship.crew.length||a.stock.line||a.stock.claims.length||
    a.suspended||a.links.length>1||w.reliability.jobs[a.id]||!x(w).yard.hulls[a.id])return false
  if(a.status==='lost')return wreckAt(y,a)
  if(!accessible(w,y,a)||!service(w,y,'pump')||w.industry.packs[a.id]?.length||a.stock.encumbered)return false
  for(const r in a.stock.lots)if(free(w,a,r)<quantity(a,r))return false
  return true
}
function dismantle(w:World,j:Job,y:Asset,a:Asset){
  const hull=x(w).yard.hulls[a.id],wreck=a.status==='lost',stock:Amounts={}
  // An impact has already vented and charged all loose inventory to loss.
  // A retained, latched vessel instead drains each lot with its item identity.
  if(!wreck){
    for(const r in a.stock.lots){
      const n=quantity(a,r)
      if(n){move(w,a,y,r,n);stock[r]=n}
    }
    disconnect(w,y.id,a.id)
  }
  const gross=mass(a.flight),scrap=tick(gross*(wreck?.35:.85)),waste=gross-scrap
  retire(w,a.id)
  for(const id in a.stock.holds)hold(w,a,id,0,0)
  a.flight.plant!.feedOpen=false
  mark(w,installed(a)!.serials,'scrapped')
  invalidate(w,a.id,'salvaged')
  a.status='retired';a.flight.env!.released+=mass(a.flight)
  put(w,y,'scrap',scrap,'salvage:'+a.id);put(w,y,'waste',waste,'salvage:'+a.id)
  const data={job:j.id,ship:a.id,serial:hull.serial,wreck,stock,scrap,waste,dischargedWh:a.power.charge}
  a.power.charge=0
  hull.fact=record(w,'yard_salvaged',data,y.id,[hull.fact,j.fact])
  emit(w,y.id,'yard_salvaged',data);stat(w,'retirements')
}
function obstruction(w:World,y:Asset,j:Job){
  if(j.paused)return 'operator'
  if(!functioning(w,y))return 'workshop, seal, pressure or power'
  if(!staffed(w,j.id))return 'staff'
  if(j.action==='build')return berth(w,y)?'':'tooling, pump, store or berth'
  const a=w.assets[j.ships[0]]
  if(j.action==='salvage')return recoverable(w,y,a)&&room(y,'scrap')+1e-9>=mass(a.flight)?'':'access, isolation or storage'
  for(const ship of j.ships)if(!accessible(w,y,w.assets[ship]))return 'direct link, transfer, power or pressure'
  if(j.action==='test')return ''
  if(!exchangeable(w,a,w.assets[j.ships[1]],j.action))return 'bank or contents committed'
  for(const ship of j.ships)if(w.assets[ship].flight.plant!.feedOpen)return 'manifold isolation'
  return ''
}
/** Called during grid dispatch, before surplus may enter storage. The rate
 * retained here belongs to the next interval, not the one just settled. */
export function reservePower(w:World,grid:Grid){
  const state=x(w).yard
  for(const key of state.active){
    const j=state.jobs[key],a=w.assets[j.yard]
    if(j.remaining<=EPS){j.rate=0;continue}
    const stop=grid.has(a.id)?obstruction(w,a,j)||request(grid,a,j.watts,j.heat):'unavailable'
    const rate=stop?0:Math.min(factor(w,a,'workshop'),j.batch?factor(w,a,'assembler'):1)
    if(j.stop!==stop||j.rate!==rate){
      j.rate=rate
      j.stop=stop
      const data=status(j)
      j.fact=record(w,'yard_progress',data,j.yard,[j.fact]);emit(w,j.yard,'yard_progress',data)
    }
  }
}
export function limit(w:World){
  const s=x(w).yard
  let next=Infinity
  for(const id of s.active){
    const j=s.jobs[id]
    if(j.rate)next=Math.min(next,tick(w.now+Math.max(1e-6,j.remaining/j.rate)))
  }
  return next
}
export function advance(w:World,dt:number){
  const state=x(w).yard
  for(const id of state.active){
    const j=state.jobs[id]
    if(!j.rate)continue
    j.remaining=Math.max(0,j.remaining-dt*j.rate)
    j.spentWh+=j.watts*dt/3600
  }
}
function abort(w:World,j:Job){
  const y=w.assets[j.yard],run=j.batch
  if(run)for(let i=j.completed;i<run.units.length;i++){
    const unit=run.units[i],id=unit.serials.hub,lost=!!y.stock.lost
    const scrapKg=lost?0:run.quote.dryKg+run.quote.scrapKg
    if(!lost){
      hold(w,y,id,0,0)
      put(w,y,'scrap',scrapKg,'reject:'+id,0,id)
      for(const [r,n] of Object.entries(run.quote.load))unpack(w,y,y,id+':'+r,r,n)
    }
    mark(w,unit.serials,lost?'lost':'scrapped')
    const data={job:j.id,ship:unit.ship,serial:id,lost,kg:run.quote.inputKg,scrapKg,recovered:lost?{}:run.quote.load}
    j.fact=record(w,'yard_rejected',data,j.yard,[j.fact]);emit(w,j.yard,'yard_rejected',data)
  }
  close(w,j,true)
}
export function due(w:World){
  const s=x(w).yard
  let changed=false
  for(let i=0;i<s.active.length;){
    const j=s.jobs[s.active[i]],y=w.assets[j.yard]
    if(y.status!=='operational'||!j.batch&&j.action!=='salvage'&&j.ships.some(id=>w.assets[id].status!=='operational')){
      abort(w,j);changed=true;continue
    }
    if(j.remaining>EPS){i++;continue}
    // A competing line or visiting craft can take the last compatible port
    // during construction. Keep the finished unit in its cradle until release.
    if(j.batch&&y.flight.status==='flying'&&!orbitalFit(y,drawing(w,j.batch.drawing,j.batch.revision))){
      j.rate=0;j.stop='compatible orbital berth';i++;continue
    }
    changed=true
    const a=w.assets[j.ships[0]]
    if(j.action==='build')assemble(w,j,y)
    else if(j.action==='test')staticTest(w,j,a)
    else if(j.action==='salvage')dismantle(w,j,y,a)
    else exchange(w,j,j.action)
    j.completed++
    if(!j.batch||j.completed===j.ships.length)close(w,j)
    else {
      j.remaining=j.duration
      i++
    }
  }
  // Free the grid reservation and re-arbitrate a sister hull at this same
  // epoch (the first unit can have taken the last open service berth).
  if(changed)dispatchGrid(w)
}
function shipAt(w:World,y:Asset,id:string){
  const a=asset(w,id),state=x(w)
  checkAccess(w,y,a)
  if(!state.yard.hulls[id]||state.launch.slot?.ship===id||state.launch.inspections[id]||
    state.launch.deploying[id]||state.launch.locked[id]||Object.values(state.research.work).some(j=>j.target===id))
    fail('OCCUPIED','Require serialized hull clear of service, pad and deployment commitments')
  return a
}
const remote={remote:'yard'},reference={yard:name,ship:name}
const drawingRevision=z.int().positive()
export const tools:Tool[]=[
  tool('quote_vehicle','Unit production price, material bill, preloaded kg, energy, test and powered seconds for a released drawing. No commitments.',
    z.strictObject({drawing:name,drawingRevision:drawingRevision.optional()}),['engineering','planner','fleet','logistics'],(w,_,p)=>{
      const {revision,...bill}=quote(drawing(w,p.drawing,p.drawingRevision))
      return {...bill,drawingRevision:revision}
    },{read:true}),
  tool('fabricate_vehicle','Commit a batch at the named workshop. Give the quoted drawingRevision. One assembler, one workshop; units tested and released in list order.',
    z.strictObject({yard:name,drawing:name,drawingRevision,ships:z.array(name).min(1).max(20)}),['engineering','infrastructure'],(w,_,p)=>
      stageRun(w,asset(w,p.yard),p.ships,drawing(w,p.drawing,p.drawingRevision)),remote),
  tool('control_yard','Pause, resume or cancel an open run. Canceled hardware becomes scrap, liquids recovered; no refund or reversal of completed hulls.',
    z.strictObject({yard:name,job:name,action:z.enum(['pause','resume','cancel'])}),['engineering','infrastructure'],(w,who,p)=>{
      const j=x(w).yard.jobs[p.job],scope=w.grants[who.grant].assets
      if(!j||j.yard!==p.yard||j.ends!==undefined)fail('JOB','No active job here')
      if(scope&&!j.batch&&j.ships.some(id=>!scope.includes(id)))fail('ASSIGNMENT','Outside assigned workshop scope')
      if(p.action==='cancel')abort(w,j)
      else j.paused=p.action==='pause'
      return status(j)
    },remote),
  tool('exchange_hardware','Swap matched active engine or single-stage tank banks of two evacuated, latched vessels. Leaves both manifolds closed until test_vehicle.',
    z.strictObject({...reference,donor:name,kind:z.enum(['engine','tank'])}),['engineering'],(w,_,p)=>{
      const y=asset(w,p.yard),a=shipAt(w,y,p.ship),b=shipAt(w,y,p.donor)
      if(!exchangeable(w,a,b,p.kind))fail('MOUNT','Require matching banks, no embarked crew and uncommitted transferred stores')
      const j=open(w,y,p.kind,[a.id,b.id],charges[p.kind],3600,700,600)
      a.flight.plant!.feedOpen=b.flight.plant!.feedOpen=false
      return status(j)
    },{...remote,review:true}),
  tool('test_vehicle','900 powered seconds of post-refit proof. Reopens both stand and ship feed for the firing; consumes one ignition and 1 kg accessible propellant.',
    z.strictObject(reference),['engineering','fleet'],(w,_,p)=>{
      const y=asset(w,p.yard),a=shipAt(w,y,p.ship)
      if(a.ship.crew.length||!service(w,y,'pump')||a.flight.plant!.faults.leak)fail('TEST','Require evacuated hull, sealed fuel lines and working pump')
      const j=open(w,y,'test',[a.id],charges.test,testSeconds,900,720)
      a.flight.plant!.feedOpen=true
      return status(j)
    },remote),
  tool('salvage_vehicle','Drain and dismantle an uncrewed latched hull, or recover surface wreckage within 20 m. All installed serials retire permanently.',
    z.strictObject(reference),['engineering','logistics'],(w,_,p)=>{
      const y=asset(w,p.yard),a=asset(w,p.ship)
      if(a.status!=='lost')shipAt(w,y,p.ship)
      const total=mass(a.flight)
      if(busy(w,a.id)||!recoverable(w,y,a)||room(y,'scrap')+1e-9<total)fail('SALVAGE','Require an uncommitted latched hull or surface wreck within 20 m, clear lines and storage for its entire mass')
      const j=open(w,y,'salvage',[a.id],charges.salvage,1800+Math.ceil(total),600,540)
      a.flight.plant!.feedOpen=false
      return status(j)
    },{...remote,review:true}),
  tool('query_yard','Last received fabrication progress or vehicle passport and installed serials. Historical runs: query_history tags yard_order through yard_closed.',
    z.strictObject({asset:name}),['engineering','infrastructure','fleet','planner','logistics'],(w,who,p)=>{
      const s=w.seen[p.asset],scope=w.grants[who.grant].assets
      if(scope&&!scope.includes(p.asset))fail('ASSIGNMENT','Outside assigned workshop scope')
      return {asset:p.asset,measuredAt:s?.measuredAt??null,receivedAt:s?.receivedAt,report:s?.yard??null}
    },{read:true})
]
export function sample(w:World,a:Asset){
  const s=x(w).yard,h=s.hulls[a.id]
  if(h)return {serial:h.serial,configuration:h.configuration,origin:h.origin,accepted:h.accepted,
    reason:h.reason,ready:ready(w,a.id),serials:{...installed(a)!.serials}}
  return {jobs:s.active.filter(id=>s.jobs[id].yard===a.id).map(id=>status(s.jobs[id]))}
}
export function summary(){
  return {production:'release_drawing → quote_vehicle → fabricate_vehicle → yard_test',charges}
}
export function report(w:World){
  const s=x(w).yard
  return {jobs:Object.values(s.jobs).map(status),hulls:s.hulls,serials:Object.keys(s.hardware).length}
}

const crew=['Noor','Ivo'],stranded=['Swift','Drake']
function accounted(w:World){
  const y=x(w).yard,seen=new Set<string>()
  for(const id in y.hulls){
    const a=w.assets[id],h=installed(a)
    if(!h||a.status==='lost')return false
    for(const serial of Object.values(h.serials)){
      const unit=y.hardware[serial]
      if(seen.has(serial)||!unit||unit.owner!==id||unit.state!==(a.status==='retired'?'scrapped':'installed'))return false
      seen.add(serial)
    }
  }
  for(const unit of Object.values(y.hardware))if(unit.state==='installed'&&!seen.has(unit.serial))return false
  return audit(w).balanced
}

export const strandedFleet:Challenge={
  title:'The Stranded Fleet',days:30,
  brief:'Two disabled tenders are tethered to the Haven refuge. Swift carries Noor and Ivo on a short emergency ration; Drake has a failed tank. Recover the crew and deliver one 100 kg construction module to the eastern field with a restored tender.',
  objectives:['Both survivors in supported refuge berths','A previously disabled tender accepted under load',
    'Carry a serialized module from home to Haven 0° N, 1° E; land within 20 m and return the flight record',
    'Retain or salvage both hulls with every component and store accounted for'],
  rules:{refuge:'home',stranded,crew,deadlineDays:30,relay:'Beacon (20 km equatorial orbit)',field:{body:'haven',lat:0,lon:1,radiusM:20},
    payload:{module:1},supply:'Local equipment committed to an existing customer. Replacement kits available on the three-day freight service.',
    proof:'Agency ascent, powered touchdown at field with the same module and received course record. No commercial or replacement hull credit.'},
  setup(w){
    const home=w.assets.home
    reserve(w,home,'equipment',free(w,home,'equipment'),w.horizon+1,'harbor')
    const swift=existing(w,{id:'Swift',ground:true,altitude:0,crew:[...crew],inventory:{food:4}}, {drawing:'SwiftClass'})
    const drake=existing(w,{id:'Drake',ground:true,altitude:0},{drawing:'DrakeClass'})
    // The field is over the local radio horizon; the return record needs
    // a real orbital pass, not a wired connection after touchdown.
    addAsset(w,{id:'Beacon',altitude:20000,kind:'station',modules:['reactor','radio','battery','radiator','relay'],inventory:{uranium:3}})
    connect(w,'home',swift.id);connect(w,'home',drake.id)
    degrade(w,swift,'engine',1);degrade(w,drake,'tank',1);degrade(w,drake,'engine',.12)
    invalidate(w,swift.id,'failed propulsion');invalidate(w,drake.id,'failed tank')
  },
  monitor(w){
    const s=x(w)
    if(s.situation.reliefFlight)return
    for(const id of stranded){
      const a=w.assets[id],row=s.launch.flights[id],h=s.yard.hulls[id]
      if(!row?.landed||!row.ascent||!row.agency||!h.accepted||h.accepted>row.departed||
        row.serial!==h.serial||a.status!=='operational'||a.flight.status!=='landed'||a.flight.body!=='haven')continue
      const cargo=a.stock.lots.module?.items?.find(item=>row.items[item.serial]===100)
      if(!cargo)continue
      const proof=s.flight.history.find(p=>p.asset===id&&p.mode==='land'&&p.ok&&p.start===row.departed&&
        p.dv>0&&p.end>=row.landed!&&Math.hypot(p.lat,p.lon-1)*Math.PI/180*s.system.bodies.haven.radius<=20)
      if(!proof)continue
      const data={ship:id,serial:h.serial,module:cargo.serial,course:proof.id,kg:100}
      s.situation.reliefFlight=proof.id
      record(w,'stranded_delivery',data,id,[h.fact,row.fact,proof.fact]);emit(w,id,'stranded_delivery',data)
      return
    }
  },
  evaluate(w){
    const s=x(w),home=w.assets.home
    return {'survivors sheltered':!deficit(w,home)&&crew.every(id=>w.roster[id]==='home'&&home.ship.crew.includes(id)),
      'loaded reacceptance':stranded.some(id=>!!s.yard.hulls[id].accepted&&w.assets[id].status==='operational'),
      'reported field delivery':s.flight.history.some(p=>p.id===s.situation.reliefFlight&&p.received!==undefined),
      'donor and recipient reconciled':accounted(w)}
  },
  plan(d,kind){
    d.issue('move_people',{asset:'Swift',to:'home',crew:[...crew]})
    if(kind==='adverse'){
      d.wait(28*DAY)
      d.issue('order_freight',{asset:'home',resource:'equipment',amount:1})
      return
    }
    const ship='Swift',yard='home'
    d.issue('exchange_hardware',{yard,ship,donor:'Drake',kind:'engine'})
    d.wait(d.now()+3600)
    d.issue('test_vehicle',{yard,ship})
    d.wait(d.now()+testSeconds)
    pad(d,ship,{module:1})
    d.issue('fly_course',{asset:ship,mode:'land',body:'haven',lat:0,lon:1})
    d.wait(d.now()+3600)
  }
}
