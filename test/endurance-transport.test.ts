import test from 'node:test'
import assert from 'node:assert/strict'
import { mass, telemetry } from '../sim/flight.ts'
import { norm, sub } from '../sim/math.ts'
import { properties } from '../sim/rig.ts'
import { addFault } from '../ops/sensors.ts'
import { DAY, tick, type Data, type World } from '../ops/endurance/core.ts'
import { free, put, quantity, take } from '../ops/endurance/custody.ts'
import { apply, create, readTool } from '../ops/endurance/engine.ts'
import { lune, orbital, type Journey } from '../ops/endurance/navigation.ts'
import { genesis } from '../ops/endurance/radio.ts'
import { degrade } from '../ops/endurance/reliability.ts'
import { deliveries, summary } from '../ops/endurance/transport.ts'
import { addAsset, connect, defaultAccess } from '../ops/endurance/world.ts'

const low={altitude:40000,phase:0},high={altitude:110000,phase:.5}
function world(surface=false) {
  const w=create('transport',{family:'sandbox',mode:'operational',seed:2,ships:0,sites:0,horizon:3*DAY,epoch:0})
  const common={body:'lune',ground:true}
  const installation={...common,inventory:{uranium:1}}
  const depot=addAsset(w,{...installation,id:'depot',kind:'station',...low})
  addAsset(w,{...installation,id:'hub',kind:'station',...high})
  const tug=addAsset(w,{...common,id:'tug',...low})
  connect(w,tug.id,depot.id)
  if(surface) {
    const mine=addAsset(w,{...installation,id:'mine',kind:'site'})
    const shuttle=addAsset(w,{...common,id:'shuttle',altitude:0})
    connect(w,shuttle.id,mine.id);put(w,mine,'ice',20,'mine',1)
  } else put(w,depot,'ice',100,'mine',1)
  genesis(w);return w
}
function write(w:World,tool:string,args:Data) {
  return apply(w,defaultAccess(w),{revision:w.revision,key:`request${w.revision}`,tool,args})
}
function advance(w:World,until:number) {
  write(w,'advance_to_decision',{seconds:tick(until-w.now)})
  assert.equal(w.now,tick(until))
}
function promise(w:World,shipment:string,amount:number,from='depot',to='hub',via:string[]=[]) {
  write(w,'create_shipment',{shipment,amount,from,to,via,resource:'ice',due:[0,w.horizon]})
}
function book(w:World,shipment:string,j:Journey,asset='tug',leg=0,amount?:number) {
  return write(w,'assign_vehicle',{asset,shipment,leg,amount,departure:j.depart,arrival:tick(j.depart+j.duration)}).flight as string
}
function register(w:World,procedure:string,j:Journey,from='depot',to='hub',options:Data={}) {
  return write(w,'register_procedure',{procedure,leg:{from,to,duration:j.duration,burns:j.burns},...options}).version as number
}
function fly(w:World,shipment:string,procedure:string,options:Data={}) {
  return write(w,'schedule_route',{asset:'tug',shipment,procedure,version:1,demonstration:true,...options})
}
function qualify(w:World,flight:string,procedure:string,version=1) {
  return write(w,'qualify_route',{asset:'tug',procedure,version,flight})
}
function status(w:World,id:string,phase:string) {
  const f=w.transport.flights[id]
  assert.equal(f.phase,phase,JSON.stringify({phase:f.phase,reason:f.reason,id,now:w.now}))
}
const end=(j:Journey)=>tick(j.depart+j.duration+100)
const out=(from:number)=>orbital('lune',from,low,high)
const back=(from:number)=>orbital('lune',from,high,low)

test('a landed shuttle supplies a real intermediate berth; only the portion accepted at the second station counts',()=>{
  const w=world(true),up=lune(w.epoch,120),onward=out(end(up)+120)
  promise(w,'supply',20,'mine','hub',['depot'])
  const launch=book(w,'supply',up,'shuttle'),forward=book(w,'supply',onward,'tug',1,7)
  register(w,'ascent',up,'mine','depot');register(w,'transfer',onward)
  fly(w,'supply','ascent',{asset:'shuttle'});fly(w,'supply','transfer',{leg:1})
  advance(w,end(up));status(w,launch,'complete')
  assert.equal(quantity(w.assets.mine,'ice'),0);assert.equal(quantity(w.assets.depot,'ice'),20)
  assert.equal(free(w,w.assets.depot,'ice'),0);assert.equal(summary(w)[0].accepted,0)
  advance(w,end(onward));status(w,forward,'complete')
  assert.equal(quantity(w.assets.depot,'ice'),13);assert.equal(quantity(w.assets.hub,'ice'),7)
  assert.equal(w.transport.flights[forward].sourceFlight,launch)
  assert.deepEqual(deliveries(w).map(x=>[x.flight,x.from,x.to,x.amount,x.local,x.final]),[
    [launch,'mine','depot',20,20,false],[forward,'depot','hub',7,7,true]])
  const view=readTool(w,defaultAccess(w),'query_transport',{shipment:'supply'}).shipment as Data
  assert.equal(view.accepted,7);assert.equal(view.status,'partial')
  const down=lune(w.epoch,w.now+120,true)
  promise(w,'return',0,'depot','mine');register(w,'descent',down,'depot','mine')
  const home=book(w,'return',down,'shuttle');fly(w,'return','descent',{asset:'shuttle'})
  advance(w,end(down));status(w,home,'complete')
  assert.equal(w.assets.shuttle.flight.status,'landed');assert.deepEqual(w.assets.shuttle.links,['mine'])
})

test('reloading a verified coasting plan after a parity trap requires a finite explicit allowance',()=>{
  for(const [limit,traps] of [[0,1],[1,1],[1,2]]){
    const w=world(),j=out(120)
    promise(w,'aid',10)
    const id=book(w,'aid',j)
    register(w,'supply',j,'depot','hub',{cruiseRestarts:limit});fly(w,'aid','supply')
    advance(w,tick(j.depart+j.duration/3))
    for(let i=0;i<traps;i++){
      const g=w.assets.tug.flight,p=g.plant!
      p.memoryErrors=(i+1)*4-1;g.precision!.radiationDose=p.nextUpset
      advance(w,tick(w.now+1));advance(w,tick(w.now+14))
    }
    advance(w,end(j))
    status(w,id,traps<=limit?'complete':'held')
    assert.equal(quantity(w.assets.hub,'ice'),traps<=limit?10:0)
    assert.equal(w.events.filter(e=>e.tag==='route_restart').length,Math.min(limit,traps))
  }
})

test('missed braking burns never turn an ETA into delivery; bookings serialize the same hull',()=>{
  const w=world(),j=out(120)
  promise(w,'cargo',10);promise(w,'race',5)
  const id=book(w,'cargo',j)
  assert.throws(()=>book(w,'race',j),/calendar/)
  register(w,'miss',{...j,burns:j.burns.slice(0,1),duration:j.duration-50})
  assert.throws(()=>fly(w,'cargo','miss'),/phase/)
  const miss={...j,burns:[{offset:0,dv:[0,0,1] as [number,number,number]}]}
  register(w,'phasing',miss);fly(w,'cargo','phasing')
  advance(w,end(j));status(w,id,'held')
  assert.equal(quantity(w.assets.tug,'ice'),10);assert.equal(quantity(w.assets.hub,'ice'),0)
  assert.equal(deliveries(w).length,0);assert.equal(w.transport.shipments.cargo.accepted,0)
  assert.ok(norm(sub(w.assets.hub.flight.r,w.assets.tug.flight.r))>8)
  assert.throws(()=>qualify(w,id,'phasing'),/demonstration/)
  write(w,'cancel_route',{asset:'tug',flight:id,reason:'recover manually'})
  assert.equal(free(w,w.assets.tug,'ice'),10)
})

test('unavailable sensor, mandatory maintenance, fuel shortfall and closed interface stop only the authorized route',()=>{
  for(const fault of ['sensor','maintenance','fuel','port']) {
    const w=world(),j=out(120),a=w.assets.tug
    promise(w,'cargo',10);const id=book(w,'cargo',j)
    register(w,'ride',j,'depot','hub',{sensor:'fuel',onFailure:'abort',peerPort:0});fly(w,'cargo','ride')
    if(fault==='sensor')addFault(a.computer.sensors,'fuel')
    if(fault==='maintenance')degrade(w,a,'engine',.86)
    if(fault==='fuel')take(w,a,'fuel',quantity(a,'fuel')-1,'leak')
    if(fault==='port') {
      advance(w,tick(j.depart+j.duration/2))
      const dock=w.assets.hub,other=addAsset(w,{id:'other',body:'lune',...high})
      connect(w,other.id,dock.id)
    }
    advance(w,end(j));status(w,id,'aborted')
    assert.match(w.transport.flights[id].reason!,{sensor:/SENSOR/,maintenance:/TURNAROUND/,fuel:/RESERVE/,port:/PORT/}[fault]!)
    assert.equal(quantity(w.assets.hub,'ice'),0)
    assert.equal(quantity(a,'ice'),fault==='port'?10:0)
    assert.equal(a.flight.expended>0,fault==='port')
  }
})

test('recovery is an explicit powered approach; a close disabled craft neither self-rescues nor substitutes for the tug',()=>{
  const w=world(),a=w.assets.tug
  const disabled=addAsset(w,{...low,phase:6/norm(a.flight.r),id:'disabled',body:'lune',ground:true})
  degrade(w,disabled,'engine',1)
  write(w,'flight_command',{asset:a.id,action:{op:'release',id:'depot'}})
  advance(w,5)
  assert.deepEqual(disabled.links,[])
  assert.throws(()=>write(w,'recover_vehicle',{asset:a.id,to:'hub'}),/envelope/)
  const before=quantity(a,'rcs')
  write(w,'recover_vehicle',{asset:a.id,to:disabled.id})
  advance(w,67);assert.deepEqual(disabled.links,[])
  advance(w,68)
  assert.deepEqual(disabled.links,[a.id]);assert.deepEqual(a.links,[disabled.id])
  assert.ok(quantity(a,'rcs')<before)
  assert.equal(w.reliability.parts.disabled.engine.output,0)
})

test('a flight completed during a blackout cannot qualify until its actual evidence is returned',()=>{
  const w=world(),j=out(120)
  promise(w,'trial',12);register(w,'ride',j)
  const id=book(w,'trial',j);fly(w,'trial','ride')
  w.assets.tug.ground=false;w.blackout=[[0,end(j)+60]]
  advance(w,end(j));status(w,id,'complete')
  assert.equal(summary(w)[0].accepted,0)
  assert.throws(()=>qualify(w,id,'ride'),/demonstration/)
  advance(w,end(j)+4500)
  assert.equal(summary(w)[0].accepted,12);qualify(w,id,'ride')
})

test('manifest mass and translation reserves are independent of main-stage fuel',()=>{
  const w=world(),a=w.assets.tug,j=out(120)
  promise(w,'oversize',6000)
  assert.throws(()=>book(w,'oversize',j),/fit/)
  promise(w,'trial',10);register(w,'ride',j)
  const id=book(w,'trial',j);fly(w,'trial','ride')
  take(w,a,'rcs',quantity(a,'rcs'),'leak')
  advance(w,j.depart);status(w,id,'held')
  assert.match(w.transport.flights[id].reason!,/RCS/)
  assert.deepEqual(a.links,['depot']);assert.ok(quantity(a,'fuel')>0)
})

test('failed or retired hulls are not assignable, and empty or replaced procedures are not credentials',()=>{
  for(const failed of [false,true]) {
    const w=world();promise(w,'box',1)
    if(failed)degrade(w,w.assets.tug,'engine',1);else w.assets.tug.status='retired'
    assert.throws(()=>book(w,'box',out(120)),/failed hardware/)
  }
  const w=world(),j=out(120)
  promise(w,'test',0);const id=book(w,'test',j)
  register(w,'ride',j);fly(w,'test','ride')
  assert.throws(()=>qualify(w,id,'ride'),/demonstration/)
  advance(w,end(j));status(w,id,'complete');qualify(w,id,'ride')
  register(w,'ride',j,'depot','hub',{reserve:1})
  assert.throws(()=>qualify(w,id,'ride',2),/demonstration/)
  const next=out(w.now+120)
  promise(w,'service',10);book(w,'service',next)
  assert.throws(()=>fly(w,'service','ride',{demonstration:false,burns:next.burns}),/demonstration/)
})

test('actual side rack exchange keeps removed hardware in custody, changes mechanics and invalidates an otherwise covered service',()=>{
  const w=world(),j=out(120),a=w.assets.tug,b=w.assets.hub
  promise(w,'test',10);register(w,'ride',j);const id=book(w,'test',j);fly(w,'test','ride')
  advance(w,end(j));status(w,id,'complete');qualify(w,id,'ride')
  put(w,b,'equipment',30,'factory');put(w,b,'structural',100,'factory')
  const exchange=(kind:string,extra:Data={})=>write(w,'refit_vehicle',{asset:a.id,yard:b.id,kind,...extra})
  assert.throws(()=>exchange('tug',{engine:'wisp'}),/engine/)
  const initialCapacity=a.stock.capacity,container=exchange('cargo')
  advance(w,container.end as number);assert.equal(a.stock.capacity,initialCapacity+500)
  const shape=properties(a.flight,true),delta=telemetry(a.flight).deltaV
  const combined=mass(a.flight)+mass(b.flight)-b.flight.rig!.attached,reactant=quantity(b,'uranium')
  const tank=exchange('tank');advance(w,tank.end as number)
  assert.equal(a.stock.capacity,initialCapacity)
  assert.equal(w.transport.yard.stored[container.serial as string].yard,b.id)
  assert.equal(a.flight.stages[0].capacity,12000)
  const loaded=properties(a.flight,true)
  assert.ok(loaded.kg>shape.kg);assert.notDeepEqual(loaded.center,shape.center);assert.ok(loaded.inertia[1]>shape.inertia[1])
  assert.ok(telemetry(a.flight).deltaV<delta)
  const consumed=reactant-quantity(b,'uranium')
  assert.ok(Math.abs(combined-consumed-(mass(a.flight)+mass(b.flight)-b.flight.rig!.attached))<1e-6)
  const again=out(w.now+120);promise(w,'service',10);book(w,'service',again)
  assert.throws(()=>fly(w,'service','ride',{demonstration:false,burns:again.burns}),/demonstration/)
})

test('reinstalling an avionics serial restores its own wear instead of manufacturing an unused controller',()=>{
  const w=world(),a=w.assets.tug,b=w.assets.depot
  put(w,b,'equipment',1,'yard');put(w,b,'structural',10,'yard')
  degrade(w,a,'avionics',.74)
  const original=w.reliability.parts.tug.avionics.serial
  const change={asset:a.id,yard:b.id,kind:'avionics'}
  const first=write(w,'refit_vehicle',change)
  advance(w,first.end as number)
  assert.equal(w.reliability.parts.tug.avionics.serial,first.serial)
  assert.equal(w.reliability.parts.tug.avionics.output,1)
  const second=write(w,'refit_vehicle',{...change,serial:original})
  advance(w,second.end as number)
  assert.equal(w.reliability.parts.tug.avionics.serial,original)
  assert.ok(w.reliability.parts.tug.avionics.fatigue>=.74)
  assert.equal(w.transport.yard.stored[first.serial as string].yard,b.id)
})

function replay(restart:boolean) {
  let w=world()
  const first=out(120),return1=back(end(first)+120),second=out(end(return1)+120),return2=back(end(second)+120),third=out(end(return2)+120)
  register(w,'lift',first);register(w,'return',return1,'hub','depot')
  promise(w,'trial',12);promise(w,'empty',0,'hub','depot')
  const demo=book(w,'trial',first),ferry=book(w,'empty',return1)
  fly(w,'trial','lift');fly(w,'empty','return')
  advance(w,end(first));status(w,demo,'complete');qualify(w,demo,'lift')
  advance(w,end(return1));status(w,ferry,'complete');qualify(w,ferry,'return')
  promise(w,'second',10);promise(w,'empty2',0,'hub','depot');promise(w,'third',8)
  const secondFlight=book(w,'second',second),returnFlight=book(w,'empty2',return2),thirdFlight=book(w,'third',third)
  fly(w,'second','lift',{demonstration:false,burns:second.burns,repeats:[{shipment:'third',burns:third.burns}]})
  fly(w,'empty2','return',{demonstration:false,burns:return2.burns})
  advance(w,tick(second.depart+second.duration/2));status(w,secondFlight,'cruise')
  assert.equal(quantity(w.assets.tug,'ice'),10);assert.equal(quantity(w.assets.hub,'ice'),12)
  if(restart)w=JSON.parse(JSON.stringify(w)) as World
  advance(w,end(third));status(w,secondFlight,'complete');status(w,returnFlight,'complete');status(w,thirdFlight,'complete')
  const a=w.assets.tug
  assert.equal(a.ship.id,'tug');assert.equal(quantity(w.assets.hub,'ice'),30);assert.equal(quantity(w.assets.depot,'ice'),70)
  assert.equal(w.metrics.burns,10);assert.ok(a.wear>0);assert.ok(a.flight.expended>0)
  return JSON.parse(JSON.stringify({flight:a.flight,cargo:a.stock,port:w.assets.hub.stock,wear:w.reliability.parts.tug,transport:w.transport,
    custody:w.custody,energy:a.power,receipts:w.events,spent:w.spent,metrics:w.metrics,revision:w.revision}))
}
test('finite recurrence survives a second outbound mid-cruise restart and deterministic genesis replay without double charging',()=>{
  const continuous=replay(false)
  assert.deepEqual(replay(true),continuous)
  assert.deepEqual(replay(false),continuous)
})
