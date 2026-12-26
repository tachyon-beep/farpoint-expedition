import assert from 'node:assert/strict'
import test from 'node:test'
import { DAY, asset, executeTool, type Data, type World } from '../ops/endurance/core.ts'
import { quantity, startTransfer } from '../ops/endurance/custody.ts'
import { apply, elapse, readTool } from '../ops/endurance/engine.ts'
import { due as dispatch, service } from '../ops/endurance/industry.ts'
import { addAsset, connect, defaultAccess, disconnect } from '../ops/endurance/world.ts'
import { x, type Desk } from '../ops/expedition/core.ts'
import { separate } from '../ops/expedition/engineering.ts'
import { available } from '../ops/expedition/finance.ts'
import { go } from '../ops/expedition/flight.ts'
import { deploy, emptyLaunchpad, pad, ready, starter, tools, touchdown } from '../ops/expedition/launch.ts'
import { create, withSystem } from '../ops/expedition/profile.ts'
import { chooseSites } from '../ops/expedition/survey.ts'
import { build, existing } from '../ops/expedition/yard.ts'
import { groundVelocity } from '../sim/environment.ts'
import { makeBerth, relativeReadings } from '../sim/berth.ts'
import { mass } from '../sim/flight.ts'
import { add, norm, scale, sub } from '../sim/math.ts'
import { plantDraw } from '../sim/plant.ts'
import { alignRig, properties } from '../sim/rig.ts'
import type { Design } from '../sim/types.ts'

function desk(w:World):Desk {
  const who=defaultAccess(w)
  return {now:()=>w.now,wait:time=>{if(time>w.now)elapse(w,time-w.now)},switch:()=>assert.fail('Unexpected turnover'),
    query:(tool,args={})=>readTool(w,who,tool,args),issue:(tool,args)=>apply(w,who,{key:'test'+w.revision,tool,args,revision:w.revision})}
}
function local(w:World,name:string,p:Data){return executeTool(tools.find(t=>t.name===name)!,w,defaultAccess(w),p)}

test('weather closes at the range boundary; a scrub neither releases the stand nor reverses a real fill',()=>{
  const w=create('pad',{family:'sandbox',seed:42})
  withSystem(x(w).system,()=>{
    const d=desk(w),a=addAsset(w,{id:'A',altitude:0,ground:true,inventory:{fuel:100}}),b=addAsset(w,{id:'B',altitude:0,ground:true})
    connect(w,'home',a.id);connect(w,'home',b.id)
    const close=Number((d.query('range_board').window as Data).closes)
    d.wait(close-600)
    const initial=quantity(w.assets.home,'fuel'),book={action:'book',ship:a.id,load:{fuel:500,module:1}}
    d.issue('range_order',book);d.wait(close)
    assert.equal(quantity(a,'fuel'),500);assert.equal(quantity(a,'module'),1)
    assert.equal(quantity(w.assets.home,'fuel'),initial-400)
    assert.throws(()=>d.issue('range_order',{ship:'A',action:'arm'}),/weather/)
    d.issue('range_order',{ship:'A',action:'scrub'})
    assert.throws(()=>d.issue('range_order',{ship:'B',action:'book'}),/busy/)
    const credits=available(w)
    d.issue('range_order',{ship:'A',action:'clear'})
    assert.equal(credits-available(w),250);assert.equal(quantity(a,'fuel'),500)
    d.issue('range_order',{ship:'B',action:'book'})
    assert.equal((d.query('range_board').slot as Data).ship,'B')
  })
})

test('a failed recovery inspection requires spent parts and elapsed repair and proof before dispatch of the same hull',()=>{
  const w=create('reuse',{family:'sandbox',seed:42})
  withSystem(x(w).system,()=>{
    const d=desk(w),home=w.assets.home,a=addAsset(w,{id:'Booster',altitude:0,ground:true}),serial=w.reliability.parts[a.id].engine.serial
    a.flight.env!.damaged=true;touchdown(w,a);connect(w,home.id,a.id)
    const p={asset:home.id,ship:a.id},parts=quantity(home,'parts'),credits=available(w)
    d.issue('inspect_vehicle',p);d.wait(600)
    assert.equal(ready(w,a),false)
    d.issue('inspect_vehicle',{...p,repair:true});d.wait(8399)
    assert.equal(ready(w,a),false);assert.equal(quantity(home,'parts'),parts-2)
    d.wait(8400)
    assert.equal(ready(w,a),true);assert.equal(w.reliability.parts[a.id].engine.serial,serial)
    assert.equal(credits-available(w),1300)
  })
})

test('parked charge reconciles local surplus, converter loss and hotel load; pulling the lead ends support',()=>{
  const w=create('shore',{family:'sandbox',seed:42})
  withSystem(x(w).system,()=>{
    const a=addAsset(w,{id:'Bus',altitude:0}),meter=w.industry.sites.home.meter
    a.power.arrays='stowed';a.power.charge=10
    dispatch(w)
    const hotel=plantDraw(a.flight,a.power,0),base=w.industry.sites.home.dispatch.load
    connect(w,'home',a.id);dispatch(w)
    const start=a.power.charge
    elapse(w,60);elapse(w,300)
    const input=meter.loadWh-.1*base
    assert.ok(Math.abs(input-40)<.01)
    assert.ok(Math.abs(a.power.charge-start+.1*hotel+w.metrics.shoreLossWh-input)<.01)
    const charged=a.power.charge
    disconnect(w,'home',a.id);dispatch(w);elapse(w,60)
    assert.ok(a.power.charge<charged&&Math.abs(w.metrics.shoreInputWh-input)<.01)
  })
})

test('a separated stage overstrains a mount on impact and requires breaker reset and a powered firing on the original serial',()=>{
  const w=create('recovery',{family:'sandbox',seed:42})
  withSystem(x(w).system,()=>{
    const d=desk(w),stage={engine:'wisp',engines:1,tank:'pod',tanks:1} as const
    // A cross-track touchdown overloads the bending limit of a mount
    // that can sustain full axial thrust on the acceptance stand.
    const a=existing(w,{id:'Carrier',altitude:20},{drawing:'Split',stages:[stage,stage],mounts:[{part:'engine:0:0',bendingNm:250}]})
    const f=a.flight
    f.v=groundVelocity(x(w).system.bodies.haven,f.r);f.v[1]+=.3;f.axis=[1,0,0];alignRig(f)
    const booster=separate(w,a),ship=booster.id,serial=x(w).yard.hulls[ship].serial,params={ship,asset:'home'}
    d.wait(55)
    assert.equal(booster.flight.status,'landed')
    assert.equal(a.flight.status,'landed')
    assert.equal(ready(w,a),false)
    assert.ok(booster.flight.rig!.parts.some(p=>p.failed&&p.load>=1))
    d.issue('recover_vehicle',params);d.issue('inspect_vehicle',params);d.wait(w.now+600)
    assert.equal(ready(w,booster),false)
    d.issue('inspect_vehicle',{...params,repair:true});d.wait(w.now+7800)
    const line=booster.flight.rig!.hull!.lines.find(l=>l.tripped)!
    d.issue('operate_circuit',{asset:ship,line:line.id,open:true,reset:true})
    assert.equal(ready(w,booster),false)
    const fuel=quantity(booster,'fuel')
    d.issue('test_vehicle',{yard:'home',ship});d.wait(w.now+900)
    assert.equal(quantity(booster,'fuel'),fuel-1);assert.equal(ready(w,booster),true)
    assert.equal(x(w).yard.hulls[ship].serial,serial)
  })
})

test('port keys, settling and hard latch gate a serialized transfer and physical recoil',()=>{
  const w=create('berth',{family:'sandbox',seed:42})
  withSystem(x(w).system,()=>{
    function design(coupler:'probe'|'drogue'):Design {
      return {name:coupler,payload:0,legs:false,shield:false,chutes:0,stages:[{engine:'wisp',engines:1,tank:'pod',tanks:1}],
        build:{modules:[{kind:'port',at:[0,0,2.5],coupler}]}}
    }
    const a=addAsset(w,{id:'Ferry',design:design('probe'),inventory:{electronics:1},altitude:30000})
    const b=addAsset(w,{id:'Station',kind:'station',design:design('drogue'),altitude:30000,
      modules:['reactor','battery','port','radio','radiator'],inventory:{uranium:1}})
    dispatch(w)
    const bad=addAsset(w,{id:'Probe',design:design('probe'),altitude:30100})
    const request=(action:string,peer=b.id)=>local(w,'orbital_berth',{asset:a.id,action,peer})
    assert.throws(()=>request('approach',bad.id),/compatible/)
    const f=a.flight,g=b.flight
    f.axis=[0,0,1];g.axis=[0,0,-1];alignRig(f);alignRig(g)
    g.r[2]=30;g.r[2]+=.15-relativeReadings(a,b).gap;g.v[2]=-.01
    makeBerth(f);makeBerth(g)
    const total=mass(f)+mass(g),serial=a.stock.lots.electronics.items![0].serial
    request('approach');request('capture')
    assert.throws(()=>startTransfer(w,a,b,'electronics',1),/direct physical/)
    assert.throws(()=>request('latch'),/settling/)
    elapse(w,4);request('latch')
    assert.ok(properties(g).inertia.every(Number.isFinite))
    assert.ok(Math.abs(mass(g)-total)<1e-6)
    startTransfer(w,a,b,'electronics',1);elapse(w,2)
    assert.equal(quantity(a,'electronics'),0);assert.equal(b.stock.lots.electronics.items![0].serial,serial)
    const v=[...f.v] as typeof f.v
    request('separate')
    assert.ok(Math.abs(mass(f)+mass(g)-total)<1e-6)
    assert.ok(norm(sub(scale(add(scale(f.v,mass(f)),scale(g.v,mass(g))),1/total),v))<.001)
    assert.ok(norm(sub(f.v,g.v))>.2)
  })
})

test('a measured landing zone and a powered starter bus are physical prerequisites, not a site name',()=>{
  const w=create('base',{family:'sandbox',seed:42})
  withSystem(x(w).system,()=>{
    const d=desk(w),point={lat:0,lon:-165},a=addAsset(w,{id:'Pathfinder',altitude:0,body:'lune',...point,inventory:{...starter,uranium:2,metal:80}})
    const request=()=>local(w,'deploy_facility',{asset:a.id,site:'Crater',unload:{uranium:1,metal:80,fuel:100}})
    assert.throws(request,/measurements/)
    chooseSites(d,'home','lune',[point],0)
    a.flight.env!.damaged=true;assert.throws(request,/powered lander/);a.flight.env!.damaged=false
    request();elapse(w,1200);a.flight.plant!.bus.payload=false;elapse(w,50)
    assert.equal(w.assets.Crater,undefined);assert.equal(quantity(a,'module'),starter.module)
    a.flight.plant!.bus.payload=true
    const before=mass(a.flight),fuel=quantity(a,'uranium'),{ends}=request()
    d.wait(Number(ends)-1);assert.equal(w.assets.Crater,undefined)
    d.wait(Number(ends))
    const site=asset(w,'Crater')
    assert.ok(service(w,site,'radio')&&service(w,site,'reactor')&&service(w,site,'drill'))
    assert.equal(quantity(a,'module'),0);assert.equal(quantity(site,'metal'),80);assert.equal(quantity(site,'fuel'),100)
    const burn=fuel-quantity(a,'uranium')-quantity(site,'uranium')
    assert.ok(burn>0&&Math.abs(mass(site.flight)+burn-before)<1e-6)
    assert.throws(request,/powered lander/)
  })
})

test('a heavy crewed lander supports a surveyed Lune settlement and retains emergency provisions',()=>{
  const w=create('heavy',{family:'sandbox',seed:42})
  withSystem(x(w).system,()=>{
    const d=desk(w),crew=['Ada','Ben','Cy','Di'],ship='Horizon',point={lat:0,lon:-165}
    chooseSites(d,'home','lune',[point,{lat:0,lon:145}],0)
    build(d,ship,{drawing:'Atlas',oxygenKg:900,waterKg:150,payloadKg:10000,ignitions:24,
      modules:['port','rcs','wheel','radiator','battery','relay','cabin','battery','battery','battery','battery','battery']})
    pad(d,ship,{module:18,equipment:24,parts:84,food:4540,filter:20,electronics:60,uranium:16},crew)
    go(d,ship,{mode:'land',body:'lune',...point})
    const a=w.assets[ship],proof=x(w).flight.history.at(-1)!
    assert.ok(proof.ok&&proof.error<10,proof.reason)
    deploy(d,ship,'Shelter',{food:4500,oxygen:860,water:140,fuel:1800,parts:80,electronics:60,uranium:15,equipment:20,filter:20},crew)
    const site=w.assets.Shelter
    assert.ok(site,JSON.stringify(w.orders.at(-1)?.result))
    assert.deepEqual(site.ship.crew,crew);assert.equal(site.flight.body,'lune')
    assert.ok(service(w,site,'habitat')&&service(w,site,'radio')&&service(w,site,'refinery'))
    assert.ok(quantity(a,'fuel')>1000&&quantity(a,'food')>20&&quantity(a,'water')>10&&quantity(a,'oxygen')>10)
    assert.equal(quantity(site,'fuel'),1800)
  })
})

for(const kind of ['positive','adverse'] as const)test('empty range: '+kind+' uses the same retained load but only independent launch qualifies',()=>{
  const w=create('payload',{family:'empty-launchpad',seed:42})
  withSystem(x(w).system,()=>{
    emptyLaunchpad.plan(desk(w),kind)
    if(kind==='adverse')elapse(w,2*DAY)
    const row=x(w).launch.flights.Beacon
    assert.ok(row.orbit&&row.received&&row.built);assert.equal(row.payloadKg,100)
    assert.equal(row.provider,kind==='adverse')
    assert.equal(Object.values(emptyLaunchpad.evaluate(w)).every(Boolean),kind==='positive')
    if(kind==='positive')assert.ok(Object.values(x(w).launch.flights).some(stage=>stage.stageOf===row.ship))
  })
})
