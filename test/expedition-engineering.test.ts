import assert from 'node:assert/strict'
import test from 'node:test'
import { executeTool } from '../ops/endurance/core.ts'
import { audit, quantity } from '../ops/endurance/custody.ts'
import { advance } from '../ops/endurance/physics.ts'
import { defaultAccess } from '../ops/endurance/world.ts'
import { create, withSystem, yard } from '../ops/expedition/profile.ts'
import { draw, drawing, separate, tools } from '../ops/expedition/engineering.ts'
import { compile, fit, type Draft } from '../ops/expedition/drawing.ts'
import { boosterDesign, divide } from '../ops/expedition/separation.ts'
import { groundVelocity } from '../sim/environment.ts'
import { createFlight, engines, mass, step, telemetry } from '../sim/flight.ts'
import { feed, leak, refresh, serviceSpan, stepServices, syncTanks } from '../sim/hardware.ts'
import { add, cross, G0, norm, scale, sub } from '../sim/math.ts'
import { initialPower, panelPower } from '../sim/operations.ts'
import { bodies } from '../sim/orbit.ts'
import { advancePlant, ignition, makePlant, plantDraw } from '../sim/plant.ts'
import { manifest, type Stored } from '../sim/program.ts'
import { engineFactor, finishRig, properties, steer } from '../sim/rig.ts'
import { apply, toBody } from '../sim/rotation.ts'
import type { Flight, Vec } from '../sim/types.ts'

function near(a:number,b:number,tolerance=1e-8) {
  assert.ok(Math.abs(a-b)<tolerance,`${a} vs ${b}`)
}
function assemble(options:Partial<Draft>={}) {
  const d=compile({drawing:'test',...options}),f=createFlight(d.design),power=initialPower()
  const ship=manifest('test',f),s:Stored={flight:f,power,ship,samples:[],sent:[]}
  makePlant(s,12)
  fit(f,d,Object.fromEntries(d.parts.map(c=>[c.id,`serial-${c.id}`])))
  f.status='flying';f.controls.mode='hold'
  f.r=[bodies.haven.radius+100000,0,0];f.v=[0,Math.sqrt(bodies.haven.mu/f.r[0]),0]
  return s
}

test('interface repair changes the quote, not the earlier assembly; loops, disconnections and overlapping cylinders rejected',()=>{
  const draft:Draft={drawing:'tug',modules:['lab']},before=compile(draft)
  draft.mounts=[{part:'module:0',plug:'micro',at:[3,0,0]}]
  assert.throws(()=>compile(draft),/cannot mate/)
  draft.adapters=[{parent:'hub',at:[2,0,0],plug:'spine',socket:'micro',axialN:90000}]
  draft.mounts[0].parent='adapter:0'
  const after=compile(draft,2)
  near(after.dryKg-before.dryKg,80);assert.ok(after.price>before.price)
  assert.equal(before.parts.at(-1)!.parent,'hub');assert.equal(after.parts.at(-1)!.axialN,90000)
  assert.throws(()=>compile({...draft,mounts:[{part:'tank:0:0',parent:'engine:0:0'}]}),/loop/)
  assert.throws(()=>compile({...draft,mounts:[{part:'module:0',parent:'tank:3:1'}]}),/disconnected/)
  assert.throws(()=>compile({...draft,mounts:[{part:'module:0',at:[0,0,0]}]}),/intersects/)
  assert.throws(()=>compile({...draft,lines:[{id:'bad',from:'hub',to:'module:0',rate:1,service:'data',unit:'W'}]}),/units/)
})

test('wet mass first and second moments follow the actual tank, including partial port draws',()=>{
  const f=assemble({modules:[],stages:[{engine:'needle',engines:1,tank:'pod',tanks:2}],
    mounts:[{part:'tank:0:0',at:[2,0,-2.5]},{part:'tank:0:1',at:[-2,0,-2.5]}]}).flight
  const before=properties(f)
  near(before.center[0],0)
  f.stages[0].fuel-=120;syncTanks(f)
  const after=properties(f),x=after.center[0]
  near(after.kg,before.kg-120);near(x*after.kg,-240)
  near(before.inertia[2]-after.inertia[2],120*(4+.5*Math.cbrt(450/5400)**2)+after.kg*x*x)
})

test('offset thrust produces a signed moment, propagates to its parent and fails only the weak mount',()=>{
  const fire=(x:number,bendingNm:number)=>{
    const f=assemble({modules:[],mounts:[{part:'engine:0:0',at:[x,0,-5],bendingNm}]}).flight
    const shape=properties(f),force=engines.wisp.thrust,pose=steer(f,shape,.02,f.axis,force)
    finishRig(f,shape,pose,.02,force/shape.kg,force)
    const h=f.rig!.hull!
    near(h.thrustMoment[1],-(x-shape.center[0])*force)
    assert.ok(h.mounts['tank:0:0'].forceN>0)
    return {f,h}
  }
  const straight=fire(0,1000),weak=fire(2,1000),reinforced=fire(2,1e7)
  near(straight.h.thrustMoment[1],0);near(weak.h.thrustMoment[1],reinforced.h.thrustMoment[1])
  assert.ok(straight.h.mounts['engine:0:0'].momentNm<weak.h.mounts['engine:0:0'].momentNm)
  near(engineFactor(weak.f),0);near(engineFactor(reinforced.f),1)
  near(mass(weak.f),mass(reinforced.f))
})

test('a starved engine cannot burn or leak isolated stock; opening the line needs a fresh ignition',()=>{
  const s=assemble({stages:[{engine:'wisp',engines:1,tank:'pod',tanks:2}],replace:['fuel'],lines:[
    {id:'left',from:'tank:0:0',to:'engine:0:0',service:'fuel',rate:40},
    {id:'right',from:'tank:0:1',to:'engine:0:0',service:'fuel',rate:40,open:false}]}),f=s.flight,h=f.rig!.hull!
  f.stages[0].fuel=451;syncTanks(f)
  near(telemetry(f).stageDeltaV,-360*G0*Math.log1p(-1/mass(f)))
  ignition(s,1);f.controls.throttle=1;step(f,.1)
  near(f.stages[0].fuel,450);near(h.mounts['tank:0:1'].fuel!,450)
  assert.equal(f.controls.throttle,0);assert.throws(()=>ignition(s,1),/live engine/)
  leak(f,20);near(f.stages[0].fuel,450)
  h.lines.find(l=>l.id==='right')!.open=true;refresh(f)
  const starts=f.plant!.startsLeft[0]
  step(f,.1);near(f.stages[0].fuel,450)
  ignition(s,1);assert.equal(f.plant!.startsLeft[0],starts-1)
  f.controls.throttle=1;step(f,.1);near(f.stages[0].fuel,450-11200/(360*G0))
})

test('the final fuel pulse loads its mount even when the tank empties inside the tick',()=>{
  const f=assemble({modules:[],mounts:[{part:'engine:0:0',axialN:50000}]}).flight
  f.stages[0].fuel=2;syncTanks(f)
  f.controls.throttle=1
  const split=structuredClone(f)
  step(f,.1)
  step(split,.02);step(split,.08)
  for(const craft of [f,split]) {
    const rig=craft.rig!,h=rig.hull!
    assert.ok(rig.parts[h.index['engine:0:0']].failed)
    assert.ok(h.mounts['engine:0:0'].forceN>50000)
    near(h.mounts['tank:0:0'].fuel!,craft.stages[0].fuel)
  }
  near(f.stages[0].fuel,0)
})

test('a nozzle failure on the pad cannot erase the fuel already drawn from its tank',()=>{
  const f=assemble({modules:[],mounts:[{part:'engine:0:0',axialN:3000}]}).flight
  f.status='pad';f.r=[bodies.haven.radius,0,0];f.v=groundVelocity(bodies.haven,f.r)
  const start=f.stages[0].fuel,e=engines.wisp
  f.controls.throttle=.1;step(f,.1)
  assert.equal(f.status,'pad');assert.equal(engineFactor(f),0)
  near(start-f.stages[0].fuel,.01*e.thrust/(e.isp*G0))
  near(f.rig!.hull!.mounts['tank:0:0'].fuel!,f.stages[0].fuel)
})

test('an idle engine cannot reserve a shared line ahead of a powered transfer',()=>{
  const f=assemble({modules:['brace'],stages:[{engine:'wisp',engines:1,tank:'pod',tanks:2}],replace:['fuel'],lines:[
    {id:'shared',from:'tank:0:1',to:'module:0',service:'fuel',rate:5},
    {id:'nozzle',from:'module:0',to:'engine:0:0',service:'fuel',rate:40},
    {id:'cross',from:'module:0',to:'tank:0:0',service:'fuel',rate:10}]}).flight
  f.stages[0].fuel-=10;syncTanks(f)
  const h=f.rig!.hull!,kg=mass(f)
  h.pump={from:'tank:0:1',to:'tank:0:0',rate:0,wh:0,left:1};refresh(f)
  const pump=h.pump
  for(let i=0;i<2;i++)stepServices(f,serviceSpan(f),150,150)
  near(h.mounts['tank:0:1'].fuel!,449);near(h.mounts['tank:0:0'].fuel!,441)
  near(mass(f),kg);near(pump.wh,20/3600)
  assert.equal(h.pump,undefined)
  near(h.flow,5)
})

test('competing engines share a directed residual; recirculation cannot multiply throughput; transfer consumes pump Wh',()=>{
  const f=assemble({modules:['brace'],stages:[{engine:'wisp',engines:2,tank:'pod',tanks:2}],replace:['fuel'],lines:[
    {id:'plate',from:'tank:0:1',to:'module:0',service:'fuel',rate:50,loss:.2},
    {id:'first',from:'module:0',to:'engine:0:0',service:'fuel',rate:20},
    {id:'second',from:'module:0',to:'engine:0:1',service:'fuel',rate:40},
    {id:'outbound',from:'tank:0:1',to:'tank:0:0',service:'fuel',rate:5},
    {id:'return',from:'tank:0:0',to:'tank:0:1',service:'fuel',rate:100}]}).flight
  const h=f.rig!.hull!
  near(h.flow,40);near(h.mounts['engine:0:0'].flow,20);near(h.mounts['engine:0:1'].flow,20)
  f.controls.throttle=1;step(f,.1)
  near(f.stages[0].fuel,896)
  f.controls.throttle=0;f.stages[0].fuel-=10;syncTanks(f)
  h.pump={from:'tank:0:1',to:'tank:0:0',rate:0,wh:0,left:4};refresh(f)
  near(h.pump.rate,5)
  const before=h.mounts['tank:0:0'].fuel!,kg=mass(f)
  stepServices(f,serviceSpan(f),150,150)
  near(h.mounts['tank:0:0'].fuel!,before+.5);near(mass(f),kg);near(h.pump.wh,10/3600)
  h.lines.find(l=>l.id==='outbound')!.open=false;feed(f)
  stepServices(f,.1,150,150);near(h.mounts['tank:0:0'].fuel!,before+.5)
})

test('a moving array stops on first contact or a power crossing; the stored pose sets generation and inertia after reload',()=>{
  const s=assemble({modules:['wing','battery'],mounts:[{part:'module:0',at:[-3,0,0],joint:{travel:[6,0,0],seconds:6,watts:60}}]})
  const f=s.flight,h=f.rig!.hull!,id='module:0',j=h.mounts[id].joint!
  f.r=scale(f.r,-1) // Day side of the reference Haven orbit.
  j.target=1;j.latched=false;h.moving=id;refresh(f)
  const watts=panelPower(f,s.power).watts,initial=properties(f).center
  assert.ok(watts>0)
  stepServices(f,.2,200,100)
  near(j.position,1/60);near(j.wh,6/3600);assert.equal(j.reason,'unpowered');assert.ok(!j.latched)
  const copy:Flight=JSON.parse(JSON.stringify(f)),loaded=copy.rig!.hull!,joint=loaded.mounts[id].joint!
  near(panelPower(copy,s.power).watts,watts*(1+.5/60));assert.ok(properties(copy).center[0]>initial[0])
  loaded.moving=id;delete joint.reason;refresh(copy)
  for(let i=0;i<60&&loaded.moving;i++)stepServices(copy,serviceSpan(copy),200,200)
  assert.equal(joint.reason,'obstruction');assert.ok(!joint.latched)
  near(copy.rig!.parts[loaded.index[id]].at[0],-1.5-Math.cbrt(90/480))
})

test('wing deployment changes the accelerometer and aerodynamic moment together',()=>{
  const f=assemble({modules:['wing'],mounts:[{part:'module:0',at:[3,0,0],joint:{travel:[2,0,0],seconds:1,watts:60}}]}).flight
  f.r=[bodies.haven.radius+2000,0,0];f.v=add(groundVelocity(bodies.haven,f.r),[100,0,0])
  const h=f.rig!.hull!,id='module:0',j=h.mounts[id].joint!
  j.target=1;j.latched=false;h.moving=id;refresh(f)
  near(properties(f).pressure[0],0)
  for(let i=0;i<=10;i++) {
    const t=telemetry(f)
    // Axial flow gives 1.35 m² of stack drag plus 0.08 m² per deployed fin pair.
    near(t.g*G0*t.mass/t.q,1.35+.08*i/10)
    if(i<10)stepServices(f,.1,200,200)
  }
  assert.ok(properties(f).pressure[0]>0)
})

test('failed payload opens its breaker without losing wheels; coolant and data isolation have distinct effects',()=>{
  const s=assemble({modules:['lab','radiator','wheel']}),f=s.flight,h=f.rig!.hull!,rig=f.rig!
  const lab=rig.parts[h.index['module:0']];lab.temperature=650
  const shape=properties(f),pose=steer(f,shape,.1,f.axis)
  finishRig(f,shape,pose,.1)
  assert.ok(h.lines.find(l=>l.to===lab.id&&l.service==='power')!.tripped)
  near(properties(f).wheels,1);near(properties(f).radiators,1)
  const unisolated=structuredClone(s)
  h.lines.find(l=>l.service==='coolant')!.open=false;refresh(f)
  near(properties(f).wheels,1);near(properties(f).radiators,0)
  for(const sample of [s,unisolated]) {
    sample.flight.plant!.computerK=337
    const watts=plantDraw(sample.flight,sample.power,0)
    advancePlant(sample.flight,sample.power,30,0,watts,0,0)
  }
  assert.ok(f.plant!.computerK>unisolated.flight.plant!.computerK)
  h.lines.find(l=>l.service==='data'&&l.to==='module:2')!.open=false;refresh(f)
  near(properties(f).wheels,0);assert.ok(lab.failed)
})

test('asymmetric spinning release preserves dry mass, translated momentum and original angular impulse',()=>{
  const f=assemble({stages:[{engine:'torrent',engines:1,tank:'heavy',tanks:1},{engine:'needle',engines:1,tank:'slim',tanks:1}],
    mounts:[{part:'engine:0:0',at:[3,0,-14]}]}).flight,rig=f.rig!
  rig.omega=[.1,.2,.05]
  const before=properties(f),angular=apply(before,rig.omega),v=f.v,r=f.r,g=createFlight(boosterDesign(f,0))
  const charge=f.stages[0].fuel;f.stages[0].fuel=0
  const result=divide(f,g,0,before,{'tank:0:0':charge})
  near(result.massErrorKg,0,1e-6);assert.ok(result.springJ>0)
  let L:Vec=[0,0,0],P:Vec=[0,0,0]
  for(const craft of [f,g]) {
    const shape=properties(craft),p=scale(sub(craft.v,v),shape.kg)
    P=add(P,p);L=add(L,add(apply(shape,craft.rig!.omega),toBody(rig.q,cross(sub(craft.r,r),p))))
  }
  near(norm(P)/before.kg,0,.001);near(norm(sub(L,angular))/norm(angular),0,.0001)
  assert.ok(!rig.hull!.serials['hub:0']);assert.equal(g.rig!.hull!.serials.hub,'serial-hub:0')
})

test('a survivable contact still overloads an undersized attachment and leaves its branch unavailable',()=>{
  const f=assemble({modules:[],mounts:[{part:'engine:0:0',axialN:3000}]}).flight
  f.r=[bodies.haven.radius+.2,0,0]
  f.v=add(groundVelocity(bodies.haven,f.r),[-4,0,0])
  step(f,.1)
  assert.equal(f.status,'landed');near(engineFactor(f),0)
  assert.ok(f.rig!.hull!.mounts['engine:0:0'].forceN>3000)
  assert.ok(f.rig!.parts.find(p=>p.kind==='engine')!.failed)
  assert.ok(!f.rig!.parts.find(p=>p.kind==='tank')!.failed)
})

test('an isolated battery preserves inaccessible charge without charging it from the connected bus',()=>{
  const w=create('cells',{family:'sandbox',seed:42})
  withSystem(w.x!.system,()=>{
    const a=yard.existing(w,{id:'probe',altitude:10000},{drawing:'isolator',modules:['battery']})
    const h=a.flight.rig!.hull!,line=h.lines.find(l=>l.service==='power'&&l.to==='module:0')!
    const operate=tools.find(t=>t.name==='operate_circuit')!
    a.power.charge=750
    executeTool(operate,w,defaultAccess(w),{asset:a.id,line:line.id,open:false})
    near(a.power.capacity,300);near(a.power.charge,150);near(h.mounts['module:0'].isolatedWh!,600)
    a.power.charge-=100
    executeTool(operate,w,defaultAccess(w),{asset:a.id,line:line.id,open:true})
    near(a.power.capacity,1500);near(a.power.charge,650)
  })
})

test('a revision cannot alter an open order, old pressure stores, or the serial and propellant split',()=>{
  const w=create('revision',{family:'sandbox',seed:42})
  withSystem(w.x!.system,()=>{
    const home=w.assets.home,draft:Draft={drawing:'survey',payloadKg:25000,waterKg:500,oxygenKg:1000,modules:['cabin','port'],
      stages:[{engine:'torrent',engines:1,tank:'heavy',tanks:1},{engine:'wisp',engines:1,tank:'core',tanks:1}]}
    const a=yard.existing(w,{id:'orbiter',altitude:10000,inventory:{water:584,oxygen:1024}},draft)
    const before=drawing(w,'survey'),stock=structuredClone(home.stock)
    const quote=executeTool(yard.tools.find(t=>t.name==='quote_vehicle')!,w,defaultAccess(w),{drawing:'survey'})
    assert.deepEqual(home.stock,stock)
    const receipt=executeTool(yard.tools.find(t=>t.name==='fabricate_vehicle')!,w,defaultAccess(w),
      {yard:'home',drawing:'survey',drawingRevision:1,ships:['sister']})
    const committed=structuredClone(home.stock)
    const next=draw(w,{drawing:'survey',modules:['lab']})
    next.design.payload=0;next.parts[0].kg=0
    assert.notEqual(drawing(w,'survey',2).parts[0].kg,0)
    assert.deepEqual(drawing(w,'survey',1),before);assert.deepEqual(home.stock,committed)
    const batch=w.x!.yard.jobs[String(receipt.job)].batch!
    assert.equal(batch.revision,1);assert.equal(batch.quote.dryKg,quote.dryKg)
    const kg=mass(a.flight),fuel=quantity(a,'fuel'),serial=a.flight.rig!.hull!.serials['engine:0:0']
    const b=separate(w,a)
    near(mass(a.flight)+mass(b.flight),kg,1e-6)
    near(quantity(a,'fuel')+quantity(b,'fuel'),fuel,1e-6)
    assert.equal(w.x!.yard.hardware[serial].owner,b.id)
    assert.equal(b.flight.rig!.hull!.serials['engine:0:0'],serial)
    assert.ok(audit(w).balanced)
  })
})

test('joint energy passes through the ordinary power calendar within 0.01 Wh including circuit losses',()=>{
  const w=create('deploy',{family:'sandbox',seed:42})
  withSystem(w.x!.system,()=>{
    const a=yard.existing(w,{id:'relay',altitude:10000},{drawing:'boom',modules:['relay'],
      mounts:[{part:'module:0',joint:{travel:[2,0,0],watts:72,seconds:1}}],
      replace:['power'],lines:[{id:'jack',from:'hub',to:'module:0',service:'power',rate:100,loss:.2}]})
    const f=a.flight,h=f.rig!.hull!
    a.power.arrays='stowed';a.power.charge=100
    executeTool(tools.find(t=>t.name==='move_joint')!,w,defaultAccess(w),{asset:a.id,part:'module:0',position:1})
    near(h.watts,73/.8)
    const before=a.power.charge,watts=plantDraw(f,a.power,0)
    let generation=0
    for(let i=1;i<=10;i++) {
      generation+=panelPower(f,a.power).watts*.1
      w.now=i/10;advance(w,.1)
    }
    near(a.power.charge,before+(generation-watts)/3600,.01)
    const j=h.mounts['module:0'].joint!
    near(j.wh,72/3600);assert.ok(j.latched)
  })
})
