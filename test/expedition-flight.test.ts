import assert from 'node:assert/strict'
import test from 'node:test'
import { mass } from '../sim/flight.ts'
import { norm, sub } from '../sim/math.ts'
import { elements } from '../sim/orbit.ts'
import { executeTool, type World } from '../ops/endurance/core.ts'
import { elapse, issue, registry } from '../ops/endurance/engine.ts'
import { genesis } from '../ops/endurance/radio.ts'
import { connect, defaultAccess } from '../ops/endurance/world.ts'
import { x } from '../ops/expedition/core.ts'
import { abort, dispatch } from '../ops/expedition/flight.ts'
import { inspect } from '../ops/expedition/launch.ts'
import { create, withSystem } from '../ops/expedition/profile.ts'
import { existing } from '../ops/expedition/yard.ts'

const skiff={engine:'wisp',engines:1,tank:'core',tanks:1} as const
function pad(w:World,staged=false){
  const a=existing(w,{id:'carrier',ground:true,altitude:0,inventory:{module:1}},
    {drawing:'ship',ignitions:16,stages:staged?[{...skiff,tank:'pod'},skiff]:[skiff]})
  connect(w,'home',a.id)
  const booking=registry(w).get('range_order')!,who=defaultAccess(w)
  executeTool(booking,w,who,{ship:a.id,action:'book'})
  elapse(w,6900)
  executeTool(booking,w,who,{ship:a.id,action:'arm'})
  return a
}

test('powered loaded insertion stages under feedback and withholds false orbit credit after shutdown',()=>{
  const w=create('insertion',{family:'sandbox',seed:42})
  withSystem(x(w).system,()=>{
    const a=pad(w,true),f=a.flight,start=f.stages[0].fuel,initial=mass(f),before=[...f.v]
    dispatch(w,a,{mode:'orbit',altitude:10000,separateAt:40})
    assert.deepEqual(f.v,before)
    elapse(w,10)
    assert.ok(f.stages[0].fuel<start&&f.stages.length===2&&mass(f)<initial)
    const bad=structuredClone(w),interrupted=bad.assets.carrier
    abort(bad,interrupted);elapse(bad,2)
    assert.equal(interrupted.flight.controls.throttle,0)
    assert.equal(x(bad).flight.history[0].ok,false)
    assert.ok(elements(interrupted.flight,x(bad).system.bodies.haven).periapsis<0)
    elapse(w,500)
    const proof=x(w).flight.history[0]
    assert.ok(proof?.ok,proof?.reason??JSON.stringify(x(w).flight.active.carrier?.trace.at(-1)))
    assert.ok(proof.feedback>5&&proof.trace.some(sample=>sample.effective?.changed))
    assert.equal(f.stages.length,1)
    assert.ok(Object.keys(w.assets).some(id=>id.startsWith('booster')))
    assert.ok(Math.abs(elements(f,x(w).system.bodies.haven).periapsis-10000)<40)
    assert.equal(a.stock.lots.module.items!.length,1)
  })
})

test('a course that outlives its grant leaves the armed stand and ignition intact',()=>{
  const w=create('lease',{family:'sandbox',seed:42})
  withSystem(x(w).system,()=>{
    const a=pad(w),starts=a.flight.plant!.startsLeft[0]
    issue(w,defaultAccess(w),'delegate',{role:'solo',until:w.now+5,reason:'End of shift'})
    const who=defaultAccess(w)
    assert.throws(()=>dispatch(w,a,{mode:'orbit',seconds:6},who),/full course interval/)
    assert.equal(x(w).launch.slot?.phase,'armed')
    assert.ok(a.links.includes('home'))
    assert.equal(a.flight.plant!.startsLeft[0],starts)
    assert.equal(x(w).flight.tests[a.id],undefined)
    dispatch(w,a,{mode:'orbit',seconds:5},who)
    assert.equal(a.flight.plant!.startsLeft[0],starts-1)
  })
})

test('a restricted fuel line cannot spend the course reserve when the pilot throttles down',()=>{
  const w=create('reserve',{family:'sandbox',seed:42})
  withSystem(x(w).system,()=>{
    const a=existing(w,{id:'hopper',body:'lune',altitude:0,inventory:{fuel:300}},
      {drawing:'hopper',replace:['fuel'],lines:[{id:'feed',service:'fuel',from:'tank:0:0',to:'engine:0:0',rate:1}]})
    dispatch(w,a,{mode:'orbit',reserveKg:299.9})
    elapse(w,1)
    const proof=x(w).flight.history[0]
    assert.ok(!proof.ok&&proof.dv>0)
    assert.ok(Math.abs(a.flight.stages[0].fuel-299.9)<1e-6)
    assert.equal(a.flight.controls.throttle,0)
  })
})

test('a requested split cannot send the course reserve away with the booster',()=>{
  const w=create('staged-reserve',{family:'sandbox',seed:42})
  withSystem(x(w).system,()=>{
    const a=pad(w,true)
    dispatch(w,a,{mode:'orbit',reserveKg:6100,separateAt:.01})
    elapse(w,1)
    const proof=x(w).flight.history[0]
    assert.ok(!proof.ok&&proof.dv>=.01)
    assert.match(proof.reason,/reserve/)
    assert.equal(a.flight.stages.length,2)
    assert.equal(a.flight.controls.throttle,0)
  })
})

test('a thrust-limited departure spends fuel on the stand; a superseded write proves no feedback',()=>{
  const w=create('limits',{family:'sandbox',seed:42})
  withSystem(x(w).system,()=>{
    const a=pad(w),f=a.flight,start=f.stages[0].fuel
    const interrupted=structuredClone(w),ship=interrupted.assets.carrier
    dispatch(interrupted,ship,{mode:'orbit'})
    abort(interrupted,ship)
    const proof=x(interrupted).flight.history[0]
    assert.equal(proof.feedback,0);assert.equal(proof.dv,0)
    dispatch(w,a,{mode:'orbit',throttle:.001})
    elapse(w,15)
    const failed=x(w).flight.history[0]
    assert.ok(!failed.ok&&failed.feedback===0&&failed.dv>0&&f.stages[0].fuel<start)
    assert.equal(f.status,'landed');assert.equal(f.controls.throttle,0)
    assert.equal(x(w).launch.flights.carrier.orbit,undefined)
  })
})

test('no impulsive tool or translation through an alias, and closing the feed cannot claim a successful restart',()=>{
  const w=create('guard',{family:'sandbox',seed:42,sites:0})
  withSystem(x(w).system,()=>{
    const a=existing(w,{id:'chaser',ground:true,altitude:20000},{drawing:'chaser'})
    genesis(w)
    assert.throws(()=>issue(w,defaultAccess(w),'fire_impulse',{asset:a.id,dv:[0,1,0]}),/No such write/)
    const before=[...a.flight.v]
    for(const action of [{op:'settle'},{op:'rcs',x:0,y:1,z:0}]){
      assert.throws(()=>issue(w,defaultAccess(w),'flight_command',{asset:a.id,action}),/range|clearance|instantaneous/i)
      assert.deepEqual(a.flight.v,before)
    }
    issue(w,defaultAccess(w),'load_guidance',{asset:a.id,program:{period:1,timeout:10,
      steps:[{op:'act',action:{op:'rcs',x:0,y:1,z:0}},{op:'end'}]}})
    elapse(w,.1)
    assert.equal(a.flight.expended,0)
    assert.ok(w.events.some(e=>e.tag==='guidance'&&e.data.status==='failed'))
    const starts=a.flight.plant!.startsLeft[0]
    elapse(w,125)
    dispatch(w,a,{mode:'orbit',altitude:20500})
    assert.equal(a.flight.controls.throttle,0)
    assert.equal(a.flight.plant!.startsLeft[0],starts)
    a.flight.plant!.feedOpen=false;elapse(w,3)
    assert.equal(x(w).flight.history[0].ok,false)
    assert.equal(a.flight.plant!.startsLeft[0],starts)
  })
})

test('continuous interbody guidance crosses two SOI boundaries, lands on rotating sites and retains the hull',()=>{
  const w=create('roundtrip',{family:'sandbox',seed:42})
  withSystem(x(w).system,()=>{
    const a=pad(w),f=a.flight,serial=x(w).yard.hulls[a.id].serial,initial=mass(f)
    dispatch(w,a,{mode:'land',body:'lune',lat:0,lon:-165})
    elapse(w,9500)
    const first=x(w).flight.history[0]
    assert.ok(first?.ok,first?.reason??JSON.stringify(x(w).flight.active.carrier?.trace.at(-1)))
    assert.equal(f.body,'lune');assert.equal(f.status,'landed')
    assert.ok(first.error<2&&first.dv>200&&mass(f)<initial)
    assert.throws(()=>dispatch(w,a,{mode:'land',body:'haven'}),/inspected/)
    inspect(w,a,a);elapse(w,600)
    dispatch(w,a,{mode:'land',body:'haven'})
    elapse(w,11500)
    const second=x(w).flight.history[1]
    assert.ok(second?.ok,second?.reason??JSON.stringify(x(w).flight.active.carrier?.trace.at(-1)))
    assert.equal(f.status,'landed');assert.equal(f.body,'haven');assert.ok(w.metrics.gravityTransfers>=2)
    assert.ok(norm(sub(f.r,w.assets.home.flight.r))<3)
    assert.equal(x(w).yard.hulls[a.id].serial,serial)
  })
})

test('low-g hopper steers on fresh readings during blackout; cuts on a closed feed and preserves protected fuel',()=>{
  const w=create('hop',{family:'sandbox',seed:43})
  withSystem(x(w).system,()=>{
    const a=existing(w,{id:'hopper',body:'lune',altitude:0,lon:-130,inventory:{fuel:300}},
      {drawing:'hopper',ignitions:512,stages:[{engine:'needle',engines:1,tank:'slim',tanks:1}]})
    w.blackout.push([0,600])
    dispatch(w,a,{mode:'land',lon:-120.45})
    elapse(w,15)
    const refined=structuredClone(w),bad=structuredClone(w),other=bad.assets.hopper
    const fuel=other.flight.stages[0].fuel
    other.flight.plant!.feedOpen=false;elapse(bad,2)
    assert.equal(other.flight.controls.throttle,0)
    assert.equal(other.flight.stages[0].fuel,fuel)
    assert.equal(x(bad).flight.history[0].ok,false)
    elapse(w,285)
    const proof=x(w).flight.history[0]
    assert.ok(proof?.ok,proof?.reason??JSON.stringify(x(w).flight.active.hopper?.trace.at(-1)))
    assert.ok(proof.feedback>10&&proof.distance>1900&&proof.error<2&&proof.dv<150)
    assert.equal(proof.received,undefined)
    // Off-grid interventions refine the dynamics without resampling the
    // controller. The same landing and reserve verdicts must survive.
    while(refined.now<300&&!x(refined).flight.history.length)elapse(refined,.079)
    const otherProof=x(refined).flight.history[0]
    assert.ok(otherProof.ok&&otherProof.error<2&&Math.abs(otherProof.dv-proof.dv)<1)
    assert.ok(Math.abs(otherProof.end-proof.end)<1)
  })
})

test('approach aligns real ports and waits through capture before hard latch',()=>{
  const w=create('dock',{family:'sandbox',seed:42,sites:0})
  withSystem(x(w).system,()=>{
    const a=existing(w,{id:'chaser',altitude:20000},{drawing:'chaser',coupler:'probe'})
    const b=existing(w,{id:'peer',altitude:20000,phase:.002},{drawing:'peer',coupler:'drogue'})
    dispatch(w,a,{mode:'approach',target:b.id},defaultAccess(w))
    elapse(w,500)
    const proof=x(w).flight.history[0]
    assert.ok(proof?.ok,proof?.reason??JSON.stringify(x(w).flight.active.chaser?.trace.at(-1)))
    assert.ok(proof.feedback>1&&a.links.includes(b.id)&&b.links.includes(a.id))
    const events=x(w).facts.filter(t=>t.tag==='orbital_berth')
    const capture=events.find(t=>t.data.action==='capture')!,latch=events.find(t=>t.data.action==='latch')!
    assert.ok(latch.time-capture.time>=3)
  })
})

test('a landing during blackout reacts to the local slope, not the original target alone',()=>{
  const w=create('diversion',{family:'sandbox',seed:42,sites:0})
  withSystem(x(w).system,()=>{
    const a=existing(w,{id:'probe',body:'lune',altitude:4000,phase:Math.PI},{drawing:'probe'})
    w.blackout.push([0,3000])
    dispatch(w,a,{mode:'land',lat:12,lon:-165,alternate:{lat:0,lon:-165},maxSlope:0})
    elapse(w,1500)
    const proof=x(w).flight.history[0]
    assert.ok(proof?.ok,proof?.reason??JSON.stringify(x(w).flight.active.probe?.trace.at(-1)))
    assert.ok(proof.diverted&&Math.abs(proof.lat)<.01&&proof.feedback>10)
    assert.equal(proof.received,undefined)
  })
})

test('eclipse exhausts the battery: no ion thrust until recharge, boot and reacquisition',()=>{
  const w=create('shade',{family:'sandbox',seed:42,sites:0})
  withSystem(x(w).system,()=>{
    const a=existing(w,{id:'shade',altitude:20000,phase:Math.PI/2,inventory:{electric:2}},{drawing:'probe'})
    a.power.charge=20
    dispatch(w,a,{mode:'electric',seconds:2200,watts:900})
    elapse(w,150)
    const coast=a.flight.expended
    assert.ok(a.power.outage&&coast>0)
    elapse(w,500)
    assert.equal(a.flight.expended,coast)
    assert.equal(a.flight.precision!.ionWatts,0)
    elapse(w,1400)
    assert.ok(a.flight.expended>coast&&a.power.charge>0)
    assert.equal(a.flight.precision!.ionWatts,900)
  })
})

test('electric guidance requires acquired attitude and stops spending propellant on an isolated bus',()=>{
  const w=create('ion',{family:'sandbox',seed:42,sites:0})
  withSystem(x(w).system,()=>{
    const a=existing(w,{id:'ion',altitude:20000,inventory:{electric:2}},{drawing:'probe'})
    dispatch(w,a,{mode:'electric',seconds:140,watts:700})
    assert.equal(a.flight.precision!.ionWatts,0)
    elapse(w,80)
    assert.ok(a.flight.expended>0)
    a.flight.plant!.bus.payload=false;elapse(w,10)
    const stop=a.flight.expended
    elapse(w,40)
    assert.equal(a.flight.precision!.ionWatts,0);assert.equal(a.flight.expended,stop)
  })
})
