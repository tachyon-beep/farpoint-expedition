import test from 'node:test'
import assert from 'node:assert/strict'
import { designs, drift, mass, stage } from '../sim/flight.ts'
import { lifeSupport } from '../sim/plant.ts'
import { ion, ION_EXHAUST, ION_NEWTONS_PER_WATT } from '../sim/precision.ts'
import { mechanicalAction } from '../sim/rig.ts'
import { DAY, type Amounts, type Asset, type World } from '../ops/endurance/core.ts'
import { apply, create, elapse, readTool } from '../ops/endurance/engine.ts'
import { impulse } from '../ops/endurance/flight.ts'
import { genesis } from '../ops/endurance/radio.ts'
import { addAsset, connect, defaultAccess, disconnect } from '../ops/endurance/world.ts'
import { advance, audit, auxiliary, cancelTransfer, delivered, due, free, hold, limit, local, peek, put, quantity,
  release, reserve, room, setFloor, snapshot, startTransfer, sync, take, transfer } from '../ops/endurance/custody.ts'

const campaign=()=>create('custody',{family:'sandbox',seed:31,ships:0,sites:0,horizon:3*DAY})
function depot(w:World,id:string,inventory:Amounts={},capacity=10000) {
  return addAsset(w,{id,kind:'station',ground:true,inventory:{water:0,oxygen:0,...inventory},capacity})
}
function settle(w:World,dt:number) {
  w.now+=dt;advance(w,dt);due(w)
}
function own(a:Asset) {return mass(a.flight)-a.flight.rig!.attached}
function close(actual:number,expected:number,eps=1e-8) {
  assert.ok(Math.abs(actual-expected)<eps,`${actual} is not within ${eps} of ${expected}`)
}

test('electric and translation feeds carry inertia but cannot feed a chemical ignition',()=>{
  const w=campaign(), a=addAsset(w,{inventory:{fuel:0,rcs:2,electric:8}}), f=a.flight
  const kg=mass(f), stageCapacity=f.stages[0].capacity
  assert.throws(()=>impulse(w,a,[0,1,0]),/propellant/)
  assert.throws(()=>put(w,a,'fuel',stageCapacity+1,'refinery'),/storage/)
  assert.equal(f.stages[0].capacity,stageCapacity)
  assert.equal(quantity(a,'fuel'),0)
  auxiliary(w,a,'rcs',()=>mechanicalAction(f,{op:'rcs',x:0,y:0,z:.1}))
  const rcs=2-quantity(a,'rcs')
  assert.ok(rcs>0);close(kg-mass(f),rcs)
  auxiliary(w,a,'electric',()=>{ion(f,500);drift(f,10);ion(f,0)})
  const ions=5000*ION_NEWTONS_PER_WATT/ION_EXHAUST
  close(8-quantity(a,'electric'),ions,1e-11);close(kg-mass(f),rcs+ions)
  assert.equal(quantity(a,'fuel'),0)
  assert.equal(f.stages[0].capacity,stageCapacity)
  assert.ok(audit(w).balanced)
})

test('staging debits only the discarded stage and its live fuel; stock tracks real plant and manifest mass',()=>{
  const w=campaign(), a=addAsset(w,{design:{...designs.pioneer,build:{crew:['Inez'],supplies:4,spares:2}}})
  const f=a.flight, first=f.stages[0], before=own(a)
  stage(f);sync(w,a);sync(w,a)
  close(before-own(a),first.dry+first.fuel)
  assert.equal(a.stock.flows.fuel.sinks.stage.mg,first.fuel*1e6)
  assert.equal(quantity(a,'fuel'),f.stages[0].fuel)
  const crewMass=own(a)
  take(w,a,'food',.5,'life');lifeSupport(a,DAY/2);sync(w,a)
  close(crewMass-own(a),.5+.095+.12)
  close(quantity(a,'water'),14-.12);close(w.metrics.waterConsumed,.12)
  assert.equal(a.stock.flows.oxygen.sinks.life.mg,95000)
  f.plant!.bus.life=false
  lifeSupport(a,DAY/100);sync(w,a)
  close(quantity(a,'co2'),.01)
  f.plant!.bus.life=true;lifeSupport(a,DAY/100);sync(w,a)
  assert.equal(a.stock.flows.co2.sinks.scrubber.mg,10000)
  const kit=own(a)
  take(w,a,'parts',1,'installation');assert.equal(a.ship.spares,1);close(kit-own(a),5)
  assert.ok(audit(w).balanced)
})

test('serials, capacity, sample identity and temporary processing mass survive a real handoff',()=>{
  const w=campaign(), a=depot(w,'lander',{sample:1}), b=depot(w,'lab',{},12)
  const sample=a.samples[0]
  a.sent.push(sample);b.sent.push(sample)
  assert.throws(()=>take(w,b,'sample',1,'assay'),/stock/)
  assert.throws(()=>put(w,b,'scan',1,'downlink'),/resource/)
  assert.throws(()=>put(w,b,'module',.5,'workshop'),/whole/)
  assert.throws(()=>transfer(w,a,b,'sample',1),/connection/)
  connect(w,a.id,b.id)
  assert.equal(transfer(w,a,b,'sample',1),1)
  assert.deepEqual(a.samples,[]);assert.deepEqual(b.samples,[sample])
  put(w,a,'pump',1,'foundry',1,'run1');put(w,a,'pump',1,'procurement',0,'run2')
  const serial=peek(a,'pump')!.serial
  const id=startTransfer(w,a,b,'pump',1)
  assert.equal(limit(w),10);assert.equal(room(b,'metal'),0)
  settle(w,9);assert.equal(quantity(b,'pump'),0);assert.equal(quantity(a,'pump'),2)
  settle(w,1);assert.equal(w.custody.transfers[id].state,'complete')
  assert.equal(peek(b,'pump')!.serial,serial);assert.equal(peek(b,'pump')!.batch,'run1')
  assert.equal(peek(a,'pump')!.batch,'run2');assert.equal(local(a,'pump'),0);assert.equal(local(b,'pump'),1)
  assert.throws(()=>put(w,b,'waste',.1,'workshop'),/storage/)
  const loaded=own(b)
  take(w,b,'pump',1,'repair',undefined,'job');hold(w,b,'job',10,10)
  close(own(b),loaded);assert.equal(room(b,'food'),0)
  hold(w,b,'job',0,0);put(w,b,'scrap',10,'repair',1,'job')
  close(own(b),loaded);assert.equal(local(b,'scrap'),10)
  assert.ok(audit(w).balanced)
})

test('disconnect at 35 kg preserves both sides, stops the pump, and a resumed checkpoint cannot move the same kg twice',()=>{
  const w=campaign(), a=depot(w,'east',{fuel:100}), b=depot(w,'west',{},100)
  assert.throws(()=>startTransfer(w,a,b,'fuel',100),/connection/)
  connect(w,a.id,b.id)
  const src=own(a),dst=own(b),assembly=mass(a.flight),charge=a.power.charge
  const line=startTransfer(w,a,b,'fuel',100)
  assert.equal(limit(w),100);assert.equal(quantity(b,'fuel'),0);assert.equal(free(w,a,'fuel'),0)
  assert.throws(()=>startTransfer(w,a,b,'fuel',1),/active/)
  settle(w,15)
  const restarted:World=JSON.parse(JSON.stringify(w))
  for(const state of [w,restarted]) {
    settle(state,20)
    close(mass(state.assets.east.flight),assembly)
    disconnect(state,a.id,b.id);due(state);settle(state,65)
    const x=state.custody.transfers[line]
    assert.equal(x.state,'interrupted');assert.equal(x.remaining,65);assert.equal(x.delivered,35)
    assert.equal(quantity(state.assets.east,'fuel'),65);assert.equal(free(state,state.assets.east,'fuel'),65)
    assert.equal(quantity(state.assets.west,'fuel'),35);assert.equal(room(state.assets.west,'fuel'),65)
    close(own(state.assets.east),src-35);close(own(state.assets.west),dst+35)
    close(charge-state.assets.east.power.charge,3.5)
    assert.throws(()=>cancelTransfer(state,line),/active/)
    assert.ok(audit(state).balanced)
  }
  assert.equal(JSON.stringify(restarted.custody),JSON.stringify(w.custody))
})

test('a powered line stops on battery depletion; a time-bounded claim expends only its actual delivery',()=>{
  const w=campaign(), a=depot(w,'depot',{water:120}), b=depot(w,'habitat')
  connect(w,a.id,b.id)
  a.power.charge=2
  const line=startTransfer(w,a,b,'water',50)
  assert.equal(limit(w),20);settle(w,20)
  assert.equal(w.custody.transfers[line].remaining,30)
  assert.equal(a.power.charge,0);assert.equal(quantity(b,'water'),20)
  assert.throws(()=>startTransfer(w,a,b,'water',5),/unpowered/)
  a.power.charge=100;a.power.outage=false
  const claim=reserve(w,a,'water',80,w.now+5,'route')
  const next=startTransfer(w,a,b,'water',80,claim,'route')
  assert.equal(limit(w),25);settle(w,5)
  assert.equal(w.custody.claims[claim].state,'expired');assert.equal(w.custody.claims[claim].released,75)
  assert.equal(w.custody.transfers[next].remaining,75);assert.equal(free(w,a,'water'),95)
  assert.equal(quantity(b,'water'),25);assert.equal(free(w,b,'water'),20)
  assert.equal(release(w,b,w.custody.transfers[next].resultClaim!),5)
  assert.ok(audit(w).balanced)
})

test('ordinary commitments are local; exactly 200 kg free, exclusive last hold and unused-only expiry',()=>{
  const w=campaign(), a=depot(w,'depot',{fuel:4000})
  setFloor(w,a,'fuel',500)
  const first=reserve(w,a,'fuel',2500,100,'mission1'),second=reserve(w,a,'fuel',800,700,'mission2')
  assert.equal(free(w,a,'fuel'),200);assert.equal(snapshot(w,a).reserved.fuel,3300)
  assert.throws(()=>reserve(w,a,'fuel',201,500,'mission3'),/free/)
  const third=reserve(w,a,'fuel',200,120,'mission3')
  assert.throws(()=>reserve(w,a,'fuel',200,120,'mission4'),/free/)
  assert.throws(()=>take(w,a,'fuel',1,'load'),/stock/)
  assert.throws(()=>setFloor(w,a,'fuel',501),/displace/)
  take(w,a,'fuel',100,'load',first)
  assert.equal(limit(w),100);settle(w,100)
  assert.equal(w.custody.claims[first].used,100);assert.equal(w.custody.claims[first].released,2400)
  assert.equal(free(w,a,'fuel'),2400);assert.throws(()=>release(w,a,first),/outstanding/)
  assert.equal(release(w,a,second),800);assert.equal(release(w,a,third),200)
  assert.equal(free(w,a,'fuel'),3400)
})

test('remote reservation stays a ground intent through blackout, and unreported inventory stays unobservable',()=>{
  const w=campaign(),a=addAsset(w,{id:'remote',inventory:{food:50},ground:false})
  genesis(w);w.blackout=[[0,500]]
  const who=defaultAccess(w)
  apply(w,who,{revision:w.revision,key:'hold',tool:'reserve_resources',args:{asset:a.id,resource:'food',amount:25,expires:90}})
  take(w,a,'food',30,'life');elapse(w,2)
  assert.equal(free(w,a,'food'),20);assert.equal(snapshot(w,a).reserved.food,0)
  const report=readTool(w,who,'query_inventory',{asset:a.id})
  assert.equal((report.free as Amounts).food,50);assert.equal((report.pending as unknown[]).length,1)
  assert.equal(report.measuredAt,0)
})

test('a manual transfer records the responsible controller without locking the delivered goods',()=>{
  const w=campaign(),a=depot(w,'supply',{food:8}),b=depot(w,'habitat')
  connect(w,a.id,b.id);genesis(w)
  const who=defaultAccess(w)
  const result=apply(w,who,{revision:w.revision,key:'supply',tool:'transfer_resources',args:{asset:a.id,to:b.id,resource:'food',amount:8}})
  settle(w,8)
  const x=w.custody.transfers[String(result.transfer)]
  assert.equal(x.owner,who.actor);assert.equal(x.state,'complete')
  assert.equal(quantity(b,'food'),8);assert.equal(free(w,b,'food'),8)
})

test('authorized emergency pressure displaces every affected owner, records authority, and keeps the target floor',()=>{
  const w=campaign(),a=depot(w,'donor',{water:100}),b=depot(w,'rescue')
  connect(w,a.id,b.id);genesis(w);setFloor(w,a,'water',30)
  const c=reserve(w,a,'water',40,500,'clinic'),d=reserve(w,a,'water',30,500,'crew')
  const who=defaultAccess(w)
  apply(w,who,{revision:w.revision,key:'rescue',tool:'emergency_diversion',args:{asset:a.id,to:b.id,resource:'water',amount:80,reason:'evacuation'}})
  assert.equal(w.custody.claims[c].remaining,40)
  settle(w,80)
  assert.equal(w.custody.claims[c].displaced,40);assert.equal(w.custody.claims[d].displaced,30)
  assert.equal(quantity(a,'water'),20);assert.equal(free(w,a,'water'),0);assert.equal(snapshot(w,a).floors.water,30)
  const notices=w.events.filter(e=>e.tag==='commitment_displaced')
  assert.deepEqual(notices.map(e=>e.data.owner).sort(),['clinic','crew'])
  for(const e of notices) {assert.equal(e.data.grant,who.grant);assert.equal(e.data.reason,'evacuation')}
  assert.equal(w.metrics.floorDrawKg,10)
})

test('a 100:300 mixture burns proportionally and the remaining local 50 kg is never credited twice',()=>{
  const w=campaign(),a=addAsset(w,{id:'freighter',inventory:{fuel:300,rcs:0,electric:0,water:0,oxygen:0}}),b=depot(w,'receiver')
  put(w,a,'fuel',100,'refinery',1)
  a.flight.stages[0].fuel-=200;sync(w,a)
  assert.equal(local(a,'fuel'),50);assert.equal(a.stock.flows.fuel.sinks.exhaust.localMg,50e6)
  connect(w,b.id,a.id)
  for(let i=0;i<3;i++) {
    assert.equal(transfer(w,a,b,'fuel',200),200)
    assert.deepEqual(delivered(w,b),{kg:200,local:50})
    assert.equal(transfer(w,b,a,'fuel',200),200)
  }
  disconnect(w,b.id,a.id)
  const claim=reserve(w,a,'fuel',100,1000,'mission')
  a.status='lost';sync(w,a);sync(w,a)
  assert.equal(w.custody.claims[claim].displaced,100)
  assert.equal(w.metrics.cargoLost,200);assert.equal(w.metrics.localDelivered,50)
  assert.equal(quantity(a,'fuel'),0);assert.equal(quantity(b,'fuel'),0)
  assert.equal(a.stock.flows.fuel.sinks.loss.localMg,50e6)
  assert.ok(audit(w).balanced)
})

test('work, waste, and salvage cannot launder delivery credit; residual plant draws are conserved',()=>{
  const w=campaign(),a=depot(w,'source'),b=depot(w,'shop'),c=depot(w,'outpost')
  connect(w,a.id,b.id);connect(w,b.id,c.id)
  put(w,a,'scrap',20,'mine',1);transfer(w,a,b,'scrap',20)
  const fraction=take(w,b,'scrap',20,'smelter',undefined,'batch')
  put(w,b,'metal',16,'smelter',fraction,'batch');put(w,b,'waste',4,'smelter',fraction,'batch')
  transfer(w,b,c,'metal',16);transfer(w,b,c,'waste',4)
  assert.equal(local(c,'metal'),16);assert.equal(w.metrics.localDelivered,20)
  assert.deepEqual(delivered(w,c),{kg:0,local:0})
  put(w,c,'water',1,'separator',.25)
  for(let i=0;i<10;i++) take(w,c,'water',.0000003,'life')
  assert.equal(c.stock.flows.water.sinks.life.mg,3)
  close(w.checks['outpost:localWaterConsumed'],.00000075,1e-12)
  close(w.metrics.waterConsumed,.000003,1e-12)
  assert.ok(audit(w).balanced)
  c.flight.plant!.water+=.5
  assert.equal(audit(w).residualMg,500000)
})
