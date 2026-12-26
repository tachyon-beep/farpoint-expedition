import assert from 'node:assert/strict'
import { deserialize, serialize } from 'node:v8'
import test from 'node:test'
import { DAY, type World } from '../ops/endurance/core.ts'
import { audit, free, quantity, take } from '../ops/endurance/custody.ts'
import { apply, elapse, readTool } from '../ops/endurance/engine.ts'
import { due as grid } from '../ops/endurance/industry.ts'
import { genesis } from '../ops/endurance/radio.ts'
import { addAsset, connect, defaultAccess, facilityModules } from '../ops/endurance/world.ts'
import { x, type Desk } from '../ops/expedition/core.ts'
import { installed, separate } from '../ops/expedition/engineering.ts'
import { available } from '../ops/expedition/finance.ts'
import { create, withSystem } from '../ops/expedition/profile.ts'
import { existing, ready, strandedFleet } from '../ops/expedition/yard.ts'
import { mass } from '../sim/flight.ts'
import { add, cross, norm, scale, sub } from '../sim/math.ts'
import { properties } from '../sim/rig.ts'
import { apply as angular, fromBody } from '../sim/rotation.ts'

function desk(w:World):Desk {
  const who=defaultAccess(w)
  return {issue:(tool,args)=>apply(w,who,{tool,args,revision:w.revision,key:'yard'+w.revision}),
    query:(tool,args={})=>readTool(w,who,tool,args),now:()=>w.now,wait:at=>elapse(w,at-w.now),
    switch:()=>assert.fail('Unexpected role change')}
}
const drawing='Tender',drawingRevision=1,yard='home'
const sandbox={family:'sandbox',seed:42} as const

test('a paid run releases independent sisters in sequence, survives an outage and keeps its drawing',()=>{
  const w=create('sisters',sandbox),d=desk(w),home=w.assets.home
  d.issue('release_drawing',{drawing})
  const original=structuredClone(home.stock),funds=available(w)
  const q=d.query('quote_vehicle',{drawing}),seconds=Number(q.seconds)
  assert.deepEqual(home.stock,original)
  const {job}=d.issue('fabricate_vehicle',{yard,drawing,drawingRevision,ships:['One','Two']})
  assert.equal(available(w),funds-2*Number(q.price))
  assert.equal(home.stock.held,2*Number(q.inputKg))
  assert.throws(()=>d.issue('fabricate_vehicle',{yard,drawing,drawingRevision,ships:['Three']}),/assembly lines/)
  d.issue('release_drawing',{drawing,modules:['port','battery','cabin','rcs']})
  d.wait(seconds+123)
  assert.ok(ready(w,'One'));assert.equal(w.assets.Two,undefined)
  assert.equal(mass(w.assets.One.flight),q.acceptedKg)
  assert.equal(home.stock.held,q.inputKg)
  const remaining=seconds-123,atOutage=x(w).yard.jobs[String(job)].spentWh
  home.flight.plant!.bus.A=false
  d.wait(w.now+120)
  const restarted:World=deserialize(serialize(w)),h=restarted.assets.home,j=x(restarted).yard.jobs[String(job)]
  assert.equal(j.remaining,remaining);assert.equal(j.spentWh,atOutage)
  assert.equal(h.stock.held,q.inputKg)
  h.flight.plant!.bus.A=true
  // Restoring the bus does not skip the plant's restart interval.
  elapse(restarted,remaining+120)
  assert.ok(ready(restarted,'Two'));assert.equal(available(restarted),funds-2*Number(q.price))
  assert.equal(h.stock.held,0);assert.equal(quantity(h,'scrap'),2*Number(q.scrapKg))
  assert.equal(quantity(h,'fuel'),500000-2*6000)
  const first=installed(restarted.assets.One)!,second=installed(restarted.assets.Two)!
  assert.equal(second.revision,1);assert.equal(mass(restarted.assets.Two.flight),q.acceptedKg)
  assert.ok(Object.values(first.serials).every(s=>!Object.values(second.serials).includes(s)))
  assert.ok(Math.abs(j.spentWh-2*Number(q.energyWh))<.01)
  assert.ok(audit(restarted).balanced)

  const next=desk(restarted),cabin=next.query('quote_vehicle',{drawing})
  const run=next.issue('fabricate_vehicle',{yard,drawing,drawingRevision:2,ships:['Crew']})
  assert.equal(h.stock.held,cabin.inputKg);assert.ok(Number(cabin.dryKg)>Number(q.dryKg))
  elapse(restarted,Number(run.seconds))
  assert.ok(ready(restarted,'Crew'));assert.equal(h.stock.held,0)
  assert.equal(mass(restarted.assets.Crew.flight),cabin.acceptedKg)
  assert.equal(Number(cabin.inputKg),Number(cabin.acceptedKg)+Number(cabin.scrapKg)+Number(cabin.testFuelKg))
  assert.equal(available(restarted),funds-2*Number(q.price)-Number(cabin.price))
  assert.ok(audit(restarted).balanced)
})

test('orbital assembly cannot spend a kit in the next hold; cancellation scraps only staged material',()=>{
  const w=create('orbital',sandbox),d=desk(w)
  withSystem(x(w).system,()=>{
    const station=addAsset(w,{kind:'station',id:'Platform',altitude:20000,ground:true,modules:[...facilityModules,'assembler'],
      inventory:{uranium:1,water:100,oxygen:100,metal:5000,structural:5000,fuel:12000,rcs:50,electronics:10,parts:10}})
    const supply=addAsset(w,{id:'Freight',altitude:20000,ground:true,inventory:{equipment:2}})
    connect(w,station.id,supply.id);grid(w);genesis(w)
    d.issue('release_drawing',{drawing})
    const terms={yard:'Platform',drawing,drawingRevision,ships:['Orbiter','Canceled']},q=d.query('quote_vehicle',{drawing})
    const stock=quantity(station,'metal'),cash=available(w)
    d.issue('release_drawing',{drawing:'NoPort',modules:['wheel','battery']})
    assert.throws(()=>d.issue('fabricate_vehicle',{...terms,drawing:'NoPort'}),/compatible exposed powered ports/)
    assert.throws(()=>d.issue('fabricate_vehicle',terms),/equipment/)
    d.issue('transfer_resources',{asset:'Freight',to:'Platform',resource:'equipment',amount:2})
    d.wait(49)
    assert.throws(()=>d.issue('fabricate_vehicle',terms),/equipment/)
    assert.equal(quantity(station,'metal'),stock);assert.equal(available(w),cash)
    d.wait(50)
    const run=d.issue('fabricate_vehicle',terms)
    d.wait(50+Number(run.seconds)+123)
    const orbiter=w.assets.Orbiter
    assert.equal(orbiter.flight.status,'flying');assert.ok(station.links.includes(orbiter.id))
    assert.equal(quantity(supply,'equipment')+quantity(station,'equipment'),0)
    assert.equal(mass(orbiter.flight),q.acceptedKg)
    assert.equal(orbiter.flight.plant!.startsLeft[0],15)
    station.flight.plant!.bus.A=false
    elapse(w,120)
    station.flight.plant!.bus.A=true
    elapse(w,600)
    d.issue('control_yard',{yard:'Platform',job:run.job,action:'cancel'})
    const receipts=w.events.filter(e=>e.data.job===run.job)
    const stops=receipts.filter(e=>e.tag==='yard_progress'&&e.data.completed===1)
    const outage=stops.find(e=>e.data.stop==='workshop, seal, pressure or power')!
    const resume=stops.at(-1)!
    assert.ok(resume.data.rate===1&&resume.seq>outage.seq)
    assert.equal(outage.data.spentWh,resume.data.spentWh)
    assert.equal(resume.data.remaining,Number(q.seconds)-123)
    const order=receipts.filter(e=>e.tag==='yard_staged'),bill=receipts.at(-1)!.data
    const powered=Number(bill.spentWh)*3600/Number(q.watts)
    assert.ok(Math.abs(powered-(Number(q.seconds)+123+w.now-resume.time))<1e-6)
    assert.equal(order.reduce((n,e)=>n+Number(e.data.price),0),bill.price)
    const charged=order.reduce((n,e)=>n+Number(e.data.inputKg),0)
    const reject=receipts.find(e=>e.tag==='yard_rejected')!.data
    assert.equal(reject.scrapKg,Number(q.dryKg)+Number(q.scrapKg))
    assert.deepEqual(reject.recovered,q.load)
    const returned=Object.values(reject.recovered as Record<string,number>).reduce((a,b)=>a+b,0)
    assert.equal(charged,mass(orbiter.flight)+1+Number(q.scrapKg)+Number(reject.scrapKg)+returned)
    assert.equal(quantity(station,'fuel'),6000);assert.equal(station.stock.held,0)
    assert.equal(quantity(station,'scrap'),Number(q.dryKg)+2*Number(q.scrapKg))
    assert.equal(w.assets.Canceled,undefined);assert.ok(audit(w).balanced)
    assert.throws(()=>d.issue('control_yard',{yard:'Platform',job:run.job,action:'cancel'}),/active job/)
    assert.equal(d.issue('orbital_berth',{asset:orbiter.id,peer:station.id,action:'radar'}).latched,1)
    d.issue('orbital_berth',{asset:orbiter.id,peer:station.id,action:'separate'})
    assert.deepEqual(orbiter.links,[]);assert.deepEqual(station.links,[supply.id])
    assert.ok(norm(sub(orbiter.flight.v,station.flight.v))>.2)
    assert.equal(mass(orbiter.flight),q.acceptedKg);assert.ok(audit(w).balanced)
  })
})

test('a failed loaded test retains the rejected hull and consumes the actual test impulse',()=>{
  const w=create('rejection',sandbox),d=desk(w)
  d.issue('release_drawing',{drawing,mounts:[{part:'engine:0:0',axialN:100}]})
  const q=d.query('quote_vehicle',{drawing})
  const r=d.issue('fabricate_vehicle',{yard,drawing,drawingRevision,ships:['Weak']})
  d.wait(Number(r.seconds))
  const a=w.assets.Weak
  assert.equal(ready(w,a.id),false);assert.ok(a.flight.rig!.parts.some(p=>p.failed))
  assert.equal(mass(a.flight),q.acceptedKg);assert.equal(quantity(a,'fuel'),5999)
  assert.ok(audit(w).balanced)
  assert.throws(()=>d.issue('fly_course',{asset:a.id,mode:'orbit'}),/serviceable/)
})

test('the last accessible kilogram still loads the nozzle and a failed proof leaves isolated fuel intact',()=>{
  const w=create('proof',sandbox),d=desk(w)
  withSystem(x(w).system,()=>{
    const a=existing(w,{id:'Weak',altitude:0,ground:true,inventory:{fuel:451}},
      {drawing,stages:[{engine:'wisp',engines:1,tank:'pod',tanks:2}],mounts:[{part:'engine:0:0',axialN:100}],
        replace:['fuel'],lines:[{id:'feed',service:'fuel',from:'tank:0:1',to:'engine:0:0',rate:100}]})
    connect(w,yard,a.id)
    const kg=mass(a.flight),starts=a.flight.plant!.startsLeft[0],h=installed(a)!
    const run=d.issue('test_vehicle',{yard,ship:a.id})
    d.wait(Number(run.seconds))
    const proof=w.events.find(e=>e.tag==='yard_test'&&e.data.ship===a.id)!.data
    assert.equal(proof.passed,false)
    assert.equal(ready(w,a.id),false)
    assert.ok(a.flight.rig!.parts.find(p=>p.id==='engine:0:0')!.failed)
    // The stand follows Haven's rotation, adding a small inertial load.
    assert.ok(Math.abs(h.mounts['engine:0:0'].forceN-Number(proof.thrustN))<.001)
    assert.equal(a.flight.plant!.startsLeft[0],starts-1)
    assert.equal(proof.fuelKg,1)
    assert.equal(proof.kg,kg-1)
    assert.equal(mass(a.flight),kg-1)
    assert.equal(h.mounts['tank:0:0'].fuel,450)
    assert.equal(h.mounts['tank:0:1'].fuel,0)
    assert.equal(quantity(a,'fuel'),450)
    assert.ok(audit(w).balanced)
  })
})

test('engine wear, heat history and serial change custody once; test before dispatch and salvage the donor once',()=>{
  const w=create('donor',{family:'stranded-fleet',seed:42}),d=desk(w),a=w.assets.Swift,b=w.assets.Drake
  const engine=w.reliability.parts.Drake.engine,prior=installed(a)!.serials['engine:0:0']
  const swap={yard,ship:a.id,donor:b.id,kind:'engine'}
  assert.throws(()=>d.issue('exchange_hardware',swap),/crew/)
  d.issue('move_people',{asset:a.id,to:'home',crew:['Noor','Ivo']})
  d.issue('exchange_hardware',swap)
  assert.equal(ready(w,a.id),false);assert.equal(ready(w,b.id),false)
  d.wait(3600)
  assert.equal(w.reliability.parts.Swift.engine,engine);assert.ok(engine.fatigue>=.12);assert.ok(engine.dose>0)
  assert.equal(installed(a)!.serials['engine:0:0'],engine.serial)
  assert.equal(w.reliability.parts.Drake.engine.serial,prior);assert.equal(ready(w,a.id),false)
  d.issue('test_vehicle',{yard,ship:a.id});d.wait(4500)
  assert.ok(ready(w,a.id));assert.equal(ready(w,b.id),false)
  const y=w.assets.home,fuel=quantity(y,'fuel')+quantity(b,'fuel'),dry=properties(b.flight,true).kg-quantity(b,'fuel')-quantity(b,'rcs')-quantity(b,'electric')-quantity(b,'water')-quantity(b,'oxygen')
  const job=d.issue('salvage_vehicle',{yard,ship:b.id});d.wait(d.now()+Number(job.seconds))
  assert.equal(b.status,'retired');assert.equal(quantity(y,'fuel'),fuel)
  assert.ok(Math.abs(quantity(y,'waste')+quantity(y,'scrap')-dry)<1e-6)
  assert.equal(x(w).yard.hardware[prior].state,'scrapped');assert.equal(x(w).yard.hardware[engine.serial].owner,'Swift')
  assert.throws(()=>d.issue('salvage_vehicle',{yard,ship:b.id}),/idle/)
  assert.throws(()=>addAsset(w,{id:b.id}),/previously commissioned/)
  assert.ok(audit(w).balanced)
})

test('surface wrecks stay fixed in the terrain frame; salvage cannot restore impact losses or reach distant debris',()=>{
  const w=create('wreck',sandbox),d=desk(w)
  withSystem(x(w).system,()=>{
    for(const [id,lon] of [['Near',0],['Distant',.1]] as const){
      const f=existing(w,{id,lon,altitude:0,ground:true},{drawing}).flight
      f.status='flying';f.r[0]+=5;f.v[0]-=100
    }
    elapse(w,2)
    const a=w.assets.Near,home=w.assets.home,dry=mass(a.flight),fuel=quantity(home,'fuel')
    assert.equal(a.status,'lost');assert.equal(w.assets.Distant.status,'lost')
    assert.throws(()=>d.issue('salvage_vehicle',{yard,ship:'Distant'}),/20 m/)
    const recovery=d.issue('salvage_vehicle',{yard,ship:a.id})
    elapse(w,Number(recovery.seconds))
    assert.equal(a.status,'retired');assert.equal(quantity(home,'fuel'),fuel)
    assert.equal(quantity(home,'scrap'),dry*35/100)
    assert.equal(quantity(home,'waste'),dry*65/100)
    assert.ok(audit(w).balanced)
  })
})

test('tank exchange preserves residual contents and their original serials, not the opposite hull’s fill level',()=>{
  const w=create('banks',sandbox),d=desk(w)
  withSystem(x(w).system,()=>{
    const a=existing(w,{id:'A',altitude:0,ground:true},{drawing}),b=existing(w,{id:'B',altitude:0,ground:true},{drawing})
    connect(w,yard,a.id);connect(w,yard,b.id)
    const serial=installed(a)!.serials['tank:0:0']
    take(w,a,'fuel',311.25,'metered drain')
    d.issue('exchange_hardware',{yard,ship:a.id,donor:b.id,kind:'tank'});d.wait(3600)
    assert.equal(quantity(b,'fuel'),5688.75);assert.equal(quantity(a,'fuel'),6000)
    assert.equal(installed(b)!.serials['tank:0:0'],serial);assert.equal(installed(b)!.mounts['tank:0:0'].fuel,5688.75)
    assert.equal(ready(w,a.id),false);assert.equal(ready(w,b.id),false)
    assert.ok(audit(w).balanced)
  })
})

test('stage release cannot take the identity of an existing ship or a paid hull awaiting assembly',()=>{
  const w=create('registry',sandbox),d=desk(w)
  withSystem(x(w).system,()=>{
    const bank={engine:'wisp',engines:1,tank:'pod',tanks:1} as const
    const stack=existing(w,{id:'Stack',altitude:20000},{drawing:'Carrier',stages:[bank,bank]})
    const occupied=addAsset(w,{id:'booster1000',altitude:30000}),ordered='booster1001'
    d.issue('release_drawing',{drawing})
    const run=d.issue('fabricate_vehicle',{yard,drawing,drawingRevision,ships:[ordered]})
    w.nextId=999
    const booster=separate(w,stack)
    assert.notEqual(booster.id,ordered)
    assert.equal(w.assets[occupied.id],occupied)
    assert.equal(w.assets[ordered],undefined)
    d.wait(Number(run.seconds))
    assert.ok(ready(w,ordered))
    assert.equal(installed(w.assets[ordered])!.drawing,drawing)
    assert.equal(installed(booster)!.drawing,'Carrier')
    assert.ok(audit(w).balanced)
  })
})

test('an asymmetric split preserves net angular and linear momentum, active bank and residual tank lot',()=>{
  const w=create('release',sandbox)
  withSystem(x(w).system,()=>{
    const a=existing(w,{id:'Stack',altitude:20000},{drawing,stages:[{engine:'wisp',engines:1,tank:'pod',tanks:1},{engine:'wisp',engines:1,tank:'core',tanks:1}],
      mounts:[{part:'engine:0:0',at:[2.5,0,-10]}]})
    const f=a.flight,rig=f.rig!,serial=installed(a)!.serials['engine:0:0'],before=properties(f),v=f.v,r=f.r
    rig.omega=[.025,.05,-.012]
    const prior=fromBody(rig.q,angular(before,rig.omega))
    const b=separate(w,a),g=b.flight
    assert.equal(w.reliability.parts[b.id].engine.serial,serial)
    assert.equal(installed(b)!.serials['engine:0:0'],serial)
    assert.equal(quantity(b,'fuel'),450);assert.equal(quantity(a,'fuel'),6000)
    const momentum=(s:typeof f)=>scale(sub(s.v,v),mass(s))
    const angularMomentum=(s:typeof f)=>add(fromBody(s.rig!.q,angular(properties(s),s.rig!.omega)),cross(sub(s.r,r),momentum(s)))
    assert.ok(norm(add(momentum(f),momentum(g)))/before.kg<.001)
    assert.ok(norm(sub(prior,add(angularMomentum(f),angularMomentum(g))))<1e-4*norm(prior))
    assert.ok(Math.abs(mass(f)+mass(g)-before.kg)<1e-6);assert.ok(audit(w).balanced)
  })
})

test('Stranded Fleet requires crew service, a tested retained tender and a delivered post-repair cargo flight',()=>{
  for(const kind of ['positive','adverse'] as const){
    const w=create('rescue',{family:'stranded-fleet',seed:42})
    strandedFleet.plan(desk(w),kind);elapse(w,w.horizon-w.now)
    assert.equal(w.roster.Ivo,'home');assert.equal(w.roster.Noor,'home')
    if(kind==='positive'){
      assert.equal(w.outcome,'success',w.unmet.join(', '));assert.equal(quantity(w.assets.Swift,'module'),1)
      assert.ok(x(w).flight.history.some(p=>p.asset==='Swift'&&p.ok&&p.dv>0&&p.received))
    }else{
      assert.equal(w.outcome,'failed');assert.ok(w.unmet.includes('reported field delivery'))
      const order=x(w).market.service.road.haul!
      assert.equal(free(w,w.assets.home,'equipment'),0)
      assert.equal(order.status,'in transit');assert.equal(order.arrives,31*DAY)
    }
  }
})
