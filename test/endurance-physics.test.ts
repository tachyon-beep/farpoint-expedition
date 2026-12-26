import assert from 'node:assert/strict'
import test from 'node:test'
import { advanceDomain } from '../sim/clock.ts'
import { elevation, groundVelocity, spin } from '../sim/environment.ts'
import { drift, engines, mass } from '../sim/flight.ts'
import { add, dot, G0, norm, scale, sub } from '../sim/math.ts'
import { advancePower } from '../sim/operations.ts'
import { bodies, elements, ephemeris, propagate } from '../sim/orbit.ts'
import { plantDraw } from '../sim/plant.ts'
import { provisions } from '../sim/universe.ts'
import { DAY, LIMIT, tick, type World } from '../ops/endurance/core.ts'
import { quantity, setFloor, transfer } from '../ops/endurance/custody.ts'
import { create, elapse, issue } from '../ops/endurance/engine.ts'
import { genesis } from '../ops/endurance/radio.ts'
import { advance, limit, sunlightLimit } from '../ops/endurance/physics.ts'
import { addAsset, connect, defaultAccess, disconnect } from '../ops/endurance/world.ts'

function sandbox(epoch=0) {
  return create('physical',{family:'sandbox',seed:41,epoch,ships:0,sites:0,horizon:LIMIT})
}
// Exercise just the physical calendar; unrelated radio, hazard and industrial
// events would conceal a missing physics boundary by shortening the interval.
function reach(w:World,end:number,quantum=Infinity) {
  let n=0
  while(w.now<end) {
    const before=w.now
    w.now=Math.min(end,limit(w),tick(before+quantum))
    assert.ok(w.now>before && ++n<100000,`calendar stalled at ${before}`)
    advance(w,w.now-before)
  }
}
function near(actual:number,expected:number,tolerance:number) {
  assert.ok(Math.abs(actual-expected)<=tolerance,`${actual} vs ${expected} ± ${tolerance}`)
}

test('single active vessel uses the same dynamic, power and crew transitions as the flight clock',()=>{
  const w=sandbox(600),a=addAsset(w,{crew:['Lane'],inventory:{food:3}}),f=a.flight
  f.controls.throttle=.25
  const reference=structuredClone(a)
  advanceDomain(reference.flight,.1)
  advancePower(reference.flight,reference.power,.1)
  provisions(reference.ship,reference.flight,.1,reference)
  reach(w,.1)
  near(norm(sub(f.r,reference.flight.r)),0,1e-8)
  near(norm(sub(f.v,reference.flight.v)),0,1e-8)
  near(f.stages[0].fuel,reference.flight.stages[0].fuel,1e-9)
  near(a.power.charge,reference.power.charge,1e-8)
  near(f.plant!.oxygen,reference.flight.plant!.oxygen,1e-10)
  near(a.ship.supplies,reference.ship.supplies,1e-10)
})

test('100 analytic revolutions survive wait partitions, serialization and a nonzero epoch',t=>{
  const w=sandbox(12345.678),a=addAsset(w,{id:'coaster',phase:.7}),f=a.flight
  const time=tick(100*elements(f,bodies.haven).period!),expected=propagate(f,bodies.haven.mu,time)
  const fragmented=structuredClone(w)
  reach(w,time)
  reach(fragmented,5000,137)
  const resumed:World=JSON.parse(JSON.stringify(fragmented))
  reach(resumed,time,989)
  for(const state of [w,resumed]) {
    const g=state.assets.coaster.flight,dr=norm(sub(g.r,expected.r)),dv=norm(sub(g.v,expected.v))
    t.diagnostic(`100 orbits: ${dr} m, ${dv} m/s`)
    assert.equal(g.t,time+w.epoch);assert.ok(dr<=1 && dv<=.001)
  }
  near(resumed.assets.coaster.power.eclipseSeconds,a.power.eclipseSeconds,.1)
  assert.equal(resumed.assets.coaster.power.brownouts,a.power.brownouts)
})

test('24 h perturbed coast preserves drag, J2, neighboring gravity and radiation pressure',t=>{
  const w=sandbox(4000),a=addAsset(w,{precision:true,altitude:180000,phase:.5}),f=a.flight
  const reference=structuredClone(f),patched=propagate(f,bodies.haven.mu,DAY)
  for(let i=0;i<DAY/5;i++) drift(reference,5)
  reach(w,DAY)
  const dr=norm(sub(f.r,reference.r)),dv=norm(sub(f.v,reference.v))
  t.diagnostic(`24 h perturbed vs 5 s: ${dr} m, ${dv} m/s`)
  assert.ok(dr<=100 && dv<=.1)
  assert.ok(norm(sub(f.r,patched.r))>1000)
  assert.ok(f.precision!.radiationDose>0)
})

test('distant perturbed transfer uses the full force field rather than a substituted Kepler arc',()=>{
  const w=sandbox(),f=addAsset(w,{precision:true,altitude:10000000}).flight
  f.v[0]=35
  const ref=structuredClone(f),patched=propagate(f,bodies.haven.mu,3600)
  for(let i=0;i<360;i++) drift(ref,10)
  reach(w,3600)
  assert.ok(norm(sub(f.r,ref.r))<1)
  assert.ok(norm(sub(f.r,patched.r))>1)
})

test('a decade on two different planets uses the same absolute epoch for rotation and orbital motion',()=>{
  const w=sandbox(91011.012),site=addAsset(w,{kind:'site',body:'lune',lon:65}),station=addAsset(w,{kind:'station',body:'vesper'})
  const expected=propagate(station.flight,bodies.vesper.mu,LIMIT),r=norm(site.flight.r)
  reach(w,LIMIT)
  assert.equal(site.flight.t,LIMIT+w.epoch);assert.equal(station.flight.t,site.flight.t)
  const angle=65*Math.PI/180+spin(bodies.lune)*site.flight.t
  near(site.flight.r[0],r*Math.cos(angle),1e-5)
  assert.ok(norm(sub(station.flight.r,expected.r))<.01)
})

test('a moving moon SOI exit is localized and reparented without injecting velocity',()=>{
  const w=sandbox(714),b=bodies.lune,a=addAsset(w,{id:'probe',body:b.id,altitude:b.soi-b.radius-40}),f=a.flight
  f.v=[500,0,0]
  let lo=0,hi=1
  for(let i=0;i<50;i++) {
    const mid=(hi+lo)/2
    if(norm(propagate(f,b.mu,mid).r)>b.soi) hi=mid
    else lo=mid
  }
  const at=limit(w),before=propagate(f,b.mu,at),origin=ephemeris(b.id,w.epoch+at)
  near(at,hi,.0000011)
  reach(w,at)
  assert.equal(f.body,'haven');assert.equal(w.checks['probe:departed:lune'],at)
  assert.equal(w.checks['probe:entered:haven'],at)
  near(norm(sub(f.v,add(before.v,origin.v))),0,1e-8)
  near(norm(sub(f.r,add(before.r,origin.r))),0,1e-7)
})

test('a grazing approach to atmosphere promotes the trajectory even when both ends are above it',()=>{
  const w=sandbox(),b=bodies.haven,a=addAsset(w,{altitude:90000}),f=a.flight
  const r=norm(f.r),peri=b.radius+b.atmosphere-10
  f.v=[0,Math.sqrt(2*b.mu*peri/(r*(r+peri))),0]
  const period=elements(f,b).period!
  assert.ok(limit(w)<period/2)
  reach(w,tick(period*.53))
  assert.ok(f.peakQ>0,'the vacuum arc skipped atmospheric drag')
})

test('unattended terrain impact and soft touchdown resolve during a separate powered flight',()=>{
  const w=sandbox(),b=bodies.lune,driver=addAsset(w,{id:'driver'}),start=driver.flight.stages[0].fuel
  driver.flight.controls.throttle=.2
  const lander=addAsset(w,{id:'soft',altitude:0,body:b.id}),fast=addAsset(w,{id:'fast',altitude:0,body:b.id,lon:180,crew:['Liu']})
  for(const [a,v] of [[lander,-.1],[fast,-90]] as const) {
    const f=a.flight,n=scale(f.r,1/norm(f.r))
    f.status='flying';f.r=scale(n,b.radius+elevation(b.id,0,a.lon)+.6)
    f.v=add(groundVelocity(b,f.r),scale(n,v))
  }
  reach(w,2)
  assert.equal(lander.flight.status,'landed');assert.equal(lander.status,'operational')
  assert.equal(fast.status,'lost');assert.deepEqual(fast.ship.lost,['Liu'])
  assert.ok(driver.flight.stages[0].fuel<start)
  assert.ok(w.checks['soft:landed:lune']>0 && w.checks['soft:landed:lune']<2)
})

test('swept opposing passes distinguish a miss, collision and departing overlap regardless of registry order',()=>{
  function pass(offset:number,reverse:boolean,departure=false) {
    const w=sandbox(),a=addAsset(w,{id:'alpha'}),b=addAsset(w,{id:'beta'})
    b.flight.r=add(a.flight.r,[offset,departure?0:1000,0]);b.flight.v=add(a.flight.v,[0,-5000,0])
    if(reverse) w.assets={beta:b,alpha:a}
    reach(w,.4)
    return {status:[a.status,b.status],events:w.events.filter(e=>e.tag==='collision')}
  }
  const direct=pass(0,false)
  assert.deepEqual(direct.status,['lost','lost']);assert.deepEqual(direct,pass(0,true))
  near(direct.events[0].time,(1000-3)/5000,.021)
  assert.deepEqual(pass(4,true).status,['operational','operational'])
  assert.deepEqual(pass(0,true,true).status,['operational','operational'])
})

test('compound thrust follows the selected actuator; internal pumping and split conserve momentum',()=>{
  const w=sandbox(),a=addAsset(w,{id:'a'}),b=addAsset(w,{id:'b',inventory:{fuel:3000}})
  b.flight.v[1]+=.2
  const momentum=add(scale(a.flight.v,mass(a.flight)),scale(b.flight.v,mass(b.flight))),combined=mass(a.flight)+mass(b.flight)
  connect(w,a.id,b.id)
  near(norm(sub(scale(a.flight.v,combined),momentum)),0,1e-6)
  assert.equal(transfer(w,a,b,'fuel',100),100)
  a.flight.controls.throttle=.1
  reach(w,.1)
  assert.deepEqual(a.flight.v,b.flight.v);near(mass(a.flight),combined-.01*engines.wisp.thrust/(engines.wisp.isp*G0),1e-6)
  a.flight.controls.throttle=0;b.flight.controls.throttle=.1
  reach(w,.2)
  assert.deepEqual(a.flight.v,b.flight.v);assert.equal(a.flight.rig!.attached,0)
  assert.equal(b.flight.rig!.attached,mass(a.flight))
  const joined=scale(b.flight.v,mass(b.flight))
  disconnect(w,a.id,b.id)
  near(norm(sub(joined,add(scale(a.flight.v,mass(a.flight)),scale(b.flight.v,mass(b.flight))))),0,1e-6)
})

test('a ship follows a rotating site without inheriting its grid or life support',()=>{
  const w=sandbox(),site=addAsset(w,{kind:'site',body:'lune'}),ship=addAsset(w,{body:'lune',altitude:0,crew:['Tang'],inventory:{food:1}})
  connect(w,site.id,ship.id)
  const start=site.power.charge
  reach(w,600)
  assert.deepEqual(ship.flight.r,site.flight.r);assert.deepEqual(ship.flight.v,site.flight.v)
  assert.equal(site.power.charge,start)
  near(ship.ship.supplies,1-600/DAY,1e-9)
})

test('eclipse → empty bus → full charge preserves the irreversible reset, gross discharge and partial exposure',()=>{
  const w=sandbox(),ship=addAsset(w,{id:'crew',crew:['Nora'],modules:['solar','radiator','port','engine'],inventory:{food:2}}),p=ship.flight.plant!
  const draw=plantDraw(ship.flight,ship.power,0)
  ship.power.charge=draw*5/3600
  const split=structuredClone(w)
  reach(w,1400);reach(split,1400,2)
  for(const world of [w,split]) {
    const a=world.assets.crew
    assert.equal(a.power.brownouts,1);assert.ok(!a.power.outage)
    near(a.power.charge,a.power.capacity,1e-6)
    assert.equal(a.flight.plant!.boots,1)
    assert.ok(a.power.eclipseSeconds>300 && a.power.eclipseSeconds<500)
    assert.ok(world.reliability.parts.crew.battery.throughput>0)
    near(world.events.find(e=>e.tag==='power_loss')!.time,5,.1)
    assert.ok(a.flight.plant!.water<14-.01)
    assert.ok(!a.flight.plant!.bus.payload)
  }
  assert.equal(p.reset,0)
  near(ship.power.eclipseSeconds,split.assets.crew.power.eclipseSeconds,.1)
  near(p.water,split.assets.crew.flight.plant!.water,.0001)
})

test('an eclipse shorter than a housekeeping step is not averaged away',()=>{
  const w=sandbox(),a=addAsset(w,{}),f=a.flight,b=bodies.haven
  const radius=norm(f.r),n=Math.sqrt(b.mu/radius**3),omega=Math.sqrt(bodies.sol.mu/b.distance**3)
  const limb=Math.asin(b.radius/radius)+Math.asin(b.radius/b.distance)
  // Tilt the plane until the maximum alignment is only 1e-5 inside
  // the shadow cone. Center the ~4 s eclipse at T+35 s.
  const x=Math.cos(limb)+1e-5,c=Math.cos(35*omega),s=Math.sin(35*omega)
  const mid={r:scale([c*x,s*x,Math.sqrt(1-x*x)],radius),v:scale([-s,c,0],radius*n)}
  Object.assign(f,propagate(mid,b.mu,-35))
  let lo=0,hi=10
  for(let i=0;i<40;i++) {
    const t=(lo+hi)/2
    if(x*Math.cos(n*t)*Math.cos(omega*t)+Math.sin(n*t)*Math.sin(omega*t)>Math.cos(limb)) lo=t
    else hi=t
  }
  near(sunlightLimit(a),35-hi,.01)
  reach(w,100)
  near(a.power.eclipseSeconds,2*hi,.01)
})

test('finite thrust respects chemistry reserves; ion thrust has independent feedstock and power',()=>{
  const w=sandbox(),a=addAsset(w,{phase:1,inventory:{fuel:100}}),b=addAsset(w,{phase:2,inventory:{fuel:0,electric:1}})
  setFloor(w,a,'fuel',99)
  a.flight.controls.throttle=.25
  b.flight.precision!.ionWatts=500
  const initial=quantity(b,'electric')
  reach(w,4)
  near(a.flight.stages[0].fuel,99,1e-8)
  assert.equal(a.flight.controls.throttle,0)
  assert.equal(b.flight.stages[0].fuel,0)
  near(initial-quantity(b,'electric'),4*500*1.28/30000**2,1e-9)
  assert.ok(b.flight.expended>0)
})

test('a short outage stops a real burn before a later recharge; a thermal trip sheds actuators',()=>{
  const w=sandbox(),a=addAsset(w,{phase:0}),f=a.flight
  f.controls.throttle=.25
  a.power.charge=plantDraw(f,a.power,0)*.2/3600
  const initial=f.stages[0].fuel
  reach(w,1)
  assert.equal(f.controls.throttle,0)
  assert.equal(a.power.brownouts,1)
  near(initial-f.stages[0].fuel,.2*.25*engines.wisp.thrust/(engines.wisp.isp*G0),.001)
  const hot=addAsset(w,{phase:2}),p=hot.flight.plant!
  p.computerK=347.999;p.cabinK=346;p.radiatorK=345
  hot.flight.controls.throttle=.5
  reach(w,1.2)
  assert.ok(p.tripped)
  assert.equal(hot.flight.controls.throttle,0)
  assert.ok(!p.bus.payload && !p.bus.wheels)
})

test('two simultaneous guidance programs stop at distinct commanded microseconds despite a split and restart',t=>{
  const initial=sandbox(507.314),who=defaultAccess(initial)
  const craft=[addAsset(initial,{phase:1,ground:true}),addAsset(initial,{phase:3,ground:true})]
  genesis(initial)
  const ends=[2.000001,2.000003]
  for(const [i,a] of craft.entries())issue(initial,who,'load_guidance',{asset:a.id,program:{period:.1,timeout:10,steps:[
    {op:'drive',channel:'throttle',value:[.5]},{op:'wait',seconds:ends[i]},{op:'act',action:{op:'cut'}},{op:'end'},
  ]}})
  const split=structuredClone(initial)
  elapse(split,.731234)
  const resumed=structuredClone(split)
  elapse(resumed,3-split.now);elapse(initial,3)
  const times=(world:World)=>world.events.filter(e=>e.tag==='guidance').map(e=>[e.asset,e.time,e.data.status])
  assert.deepEqual(times(resumed),times(initial))
  assert.deepEqual(times(initial),craft.map((a,i)=>[a.id,ends[i],'complete']))
  for(const a of craft) {
    assert.equal(a.flight.controls.throttle,0)
    near(a.flight.stages[0].fuel,resumed.assets[a.id].flight.stages[0].fuel,1e-8)
  }
  t.diagnostic(`Guidance cutoffs: ${JSON.stringify(times(resumed))}`)
})

test('simultaneous motors reach independent tank cutoffs and a starved crew cannot survive by partitioning time',()=>{
  const w=sandbox(),a=addAsset(w,{inventory:{fuel:1},phase:1}),b=addAsset(w,{inventory:{fuel:2},phase:2})
  a.flight.controls.throttle=b.flight.controls.throttle=.5
  const clock=1/(.5*engines.wisp.thrust/(engines.wisp.isp*G0))
  reach(w,tick(clock*1.5))
  assert.equal(a.flight.stages[0].fuel,0);assert.ok(b.flight.stages[0].fuel>0)
  reach(w,1)
  assert.equal(b.flight.stages[0].fuel,0);assert.ok(dot(b.flight.v,b.flight.v)>0)
  const depleted=sandbox(),stranded=addAsset(depleted,{crew:['Chen'],inventory:{oxygen:0,food:2}})
  reach(depleted,119.99);assert.ok(!stranded.flight.plant!.incapacitated)
  reach(depleted,120);assert.ok(stranded.flight.plant!.incapacitated)
  reach(depleted,600,17)
  assert.deepEqual(stranded.ship.lost,['Chen']);assert.equal(depleted.metrics.crewLost,1)
})
