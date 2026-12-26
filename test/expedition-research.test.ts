import assert from 'node:assert/strict'
import test from 'node:test'
import { DAY, type Data, type World } from '../ops/endurance/core.ts'
import { audit, local, quantity } from '../ops/endurance/custody.ts'
import { apply, elapse, readTool } from '../ops/endurance/engine.ts'
import { due as dispatch } from '../ops/endurance/industry.ts'
import { genesis } from '../ops/endurance/radio.ts'
import { degrade } from '../ops/endurance/reliability.ts'
import { addAsset, connect, defaultAccess, disconnect, facilityModules } from '../ops/endurance/world.ts'
import { x, type Desk } from '../ops/expedition/core.ts'
import { available } from '../ops/expedition/finance.ts'
import { create, withSystem } from '../ops/expedition/profile.ts'
import { develop, operational, waterFactor, type Receipt } from '../ops/expedition/research.ts'
import { unknownMoon, type Observation } from '../ops/expedition/survey.ts'
import { builds, catalogue, measure, verdict, type Conditions, type Path } from '../ops/expedition/technology.ts'
import { setup } from '../ops/expedition/workforce.ts'
import { existing, ready } from '../ops/expedition/yard.ts'
import { elevation, groundVelocity } from '../sim/environment.ts'
import { mass } from '../sim/flight.ts'
import { DEG, sub } from '../sim/math.ts'
import { bodies, ephemeris } from '../sim/orbit.ts'
import { engineFactor } from '../sim/rig.ts'

function desk(w:World):Desk{
  const who=defaultAccess(w)
  return {issue:(tool,args)=>apply(w,who,{tool,args,revision:w.revision,key:'research'+w.revision}),query:(tool,args={})=>readTool(w,who,tool,args),
    wait:at=>elapse(w,at-w.now),now:()=>w.now,switch:()=>assert.fail('Unexpected turnover')}
}
function laboratory(remote=false){
  const w=create('lab',{family:'sandbox',seed:42,horizon:78*DAY})
  withSystem(x(w).system,()=>{
    const a=addAsset(w,{id:'bench',kind:'site',ground:!remote,crew:['Jas','Len'],modules:[...facilityModules,'drill','solar','refinery','tracking'],
      inventory:{uranium:10,food:300,water:50,oxygen:80,metal:60,parts:60,equipment:20,electronics:30,fuel:100}})
    a.flight.plant!.recycle=true
    setup(w);dispatch(w);genesis(w)
  })
  return w
}
function claim(d:Desk,path:Path,id:string,extra:Data={}){
  return d.issue('register_technology',{claim:id,path,construction:'reinforced',minimumPct:catalogue[path].certifiedPct,predictionPct:35,...extra})
}
function trial(d:Desk,id:string,extra:Data={}){
  const order=d.issue('trial_technology',{asset:'home',claim:id,...extra})
  d.wait(Number(order.end))
  return d.query('technology_records',{section:'results',claim:id}).items as Receipt[]
}
function install(d:Desk,path:Path,process?:string,asset='home',target=asset){
  const batch=d.issue('produce_technology',{asset,path,process})
  d.wait(Number(batch.end))
  const acceptance=d.issue('use_technology',{asset,serial:batch.serial,operation:'commission',target})
  d.wait(Number(acceptance.end))
  return String(batch.serial)
}
function observe(d:Desk,method:string,extra:Data={}){
  const t=d.issue('observe_target',{asset:'bench',method,body:'haven',...extra})
  d.wait(Number(t.completeAt))
  return (d.query('survey_records',{method,asset:'bench'}).items as Observation[]).at(-1)!
}

test('a positive but insufficient result stays contradicted; only two fresh occupied runs can lower measured demand',()=>{
  const w=laboratory(),d=desk(w),a=w.assets.home
  claim(d,'habitation','dry',{minimumPct:35})
  const [initial]=trial(d,'dry')
  assert.equal(initial.outcome,'contradicted');assert.ok(initial.reading!.gainPct>0)
  assert.equal(initial.reading!.control,.24);assert.equal(initial.reading!.diagnostics.personDays,16)
  assert.equal(initial.Wh,5760);assert.equal(initial.staffSeconds,14400)
  assert.throws(()=>claim(d,'habitation','dry'),/new claim/)
  assert.equal(claim(d,'habitation','loop',{revises:'dry'}).version,2)
  assert.throws(()=>d.issue('accept_technology',{claim:'dry'}),/unchallenged/)
  const [one]=trial(d,'loop')
  assert.notEqual(one.specimen,initial.specimen)
  assert.throws(()=>d.issue('accept_technology',{claim:'loop'}),/independent/)
  const [,two]=trial(d,'loop')
  assert.notEqual(one.specimen,two.specimen)
  d.issue('accept_technology',{claim:'loop'})
  assert.equal(waterFactor(w,a.id),1)
  assert.equal(operational(w,a.id),false)
  const serial=install(d,'habitation','loop')
  assert.equal(operational(w,a.id),false)
  const water=quantity(a,'water')
  elapse(w,DAY)
  assert.ok(Math.abs(water-quantity(a,'water')-8*.24*.8)<1e-6)
  assert.equal(operational(w,a.id),true)
  assert.ok(Math.abs(x(w).research.units[serial].effect-8*.24*.2)<1e-6)
  assert.equal(x(w).research.receipts[0].outcome,'contradicted');assert.ok(audit(w).balanced)
})

test('splitting an occupied experiment across setup, delivery reads and restart preserves its paired measurements and resource costs',()=>{
  const w=laboratory(),d=desk(w)
  claim(d,'habitation','water')
  d.issue('trial_technology',{asset:'home',claim:'water'})
  elapse(w,3900.123456)
  const branch=structuredClone(w)
  d.wait(2*DAY)
  const other=desk(branch)
  for(const time of [14399.999999,14400,20021.765432,DAY,2*DAY]){
    other.wait(time)
    other.query('technology_records',{section:'results'})
  }
  const read=(s:World)=>{
    const {reading,Wh,attendance,staffSeconds,fee,outcome}=x(s).research.receipts[0]
    return {reading,Wh,attendance,staffSeconds,fee,outcome}
  }
  assert.deepEqual(read(w),read(branch))
})

test('one powered lab, an interrupted calorimeter and permanent material, worker and energy costs',()=>{
  const w=laboratory(),d=desk(w),a=w.assets.home,before=available(w),parts=quantity(a,'parts')
  claim(d,'habitation','loop')
  d.issue('trial_technology',{asset:'home',claim:'loop'})
  assert.throws(()=>d.issue('observe_target',{asset:'home',body:'haven',method:'profile'}),/reserved/)
  assert.throws(()=>d.issue('trial_technology',{asset:'home',claim:'loop'}),/available operational/)
  elapse(w,1800)
  d.issue('configure_facility',{asset:'home',radiator:false})
  const [row]=x(w).research.receipts
  assert.equal(row.outcome,'interrupted');assert.equal(row.Wh,60);assert.equal(row.staffSeconds,1800)
  assert.equal(available(w),before-catalogue.habitation.fee);assert.equal(quantity(a,'parts'),parts-1)
  assert.equal(quantity(a,'waste'),6);assert.ok(audit(w).balanced)
  assert.throws(()=>d.issue('accept_technology',{claim:'loop'}),/independent/)
})

test('an installed improvement needs its own field result downlinked before it qualifies',()=>{
  const w=laboratory(true),d=desk(w),asset='bench'
  claim(d,'habitation','loop')
  trial(d,'loop');trial(d,'loop')
  d.issue('accept_technology',{claim:'loop'})
  d.issue('produce_technology',{asset,path:'habitation',process:'loop'})
  elapse(w,7800)
  const [build]=d.query('technology_records',{section:'results',asset}).items as Receipt[]
  const start=w.now
  d.issue('use_technology',{asset,serial:build.serial,operation:'commission'})
  w.blackout=[[start+60,start+20000]]
  d.wait(start+16000)
  assert.equal(waterFactor(w,asset),.8)
  assert.ok(x(w).research.units[build.serial!].effect>=.01)
  assert.equal(operational(w,asset),false)
  d.wait(start+21000)
  const effect=x(w).research.receipts.find(t=>t.op==='effect'&&t.serial===build.serial)!
  assert.ok(effect.receivedAt>effect.end)
  assert.equal(operational(w,asset),true)
})

test('field deployment and a late negative downlink: no unlock or suspension by physical truth alone',()=>{
  const w=laboratory(true),d=desk(w),r=x(w).research
  develop(d,'bench')
  assert.ok(operational(w,'bench'))
  claim(d,'propulsion','nozzle',{engine:'wisp'})
  trial(d,'nozzle')
  d.issue('trial_technology',{asset:'bench',claim:'nozzle'})
  const begin=w.now
  w.blackout=[[begin+60,begin+20000]]
  d.wait(begin+15000)
  assert.equal(r.receipts.filter(t=>t.claim==='nozzle').length,1)
  assert.throws(()=>d.issue('accept_technology',{claim:'nozzle'}),/independent/)
  d.wait(begin+21000)
  d.issue('accept_technology',{claim:'nozzle'})
  degrade(w,w.assets.bench,'lab',.75)
  const t=w.now
  d.issue('trial_technology',{asset:'bench',claim:'nozzle'})
  w.blackout=[[t+60,t+20000]]
  d.wait(t+15000)
  assert.equal(r.processes.nozzle.state,'released')
  assert.equal((d.query('technology_records',{section:'results',claim:'nozzle'}).items as Data[]).length,2)
  d.wait(t+21000)
  const negative=r.receipts.find(e=>e.claim==='nozzle'&&e.outcome==='contradicted')!
  assert.ok(negative.receivedAt>negative.end&&negative.reading!.diagnostics.restarts<3)
  assert.equal(r.processes.nozzle.state,'suspended');assert.ok(operational(w,'bench'))
})

test('array exposure uses independent calibrated observations; accepting a light process never upgrades a sibling or erases a failure',()=>{
  const w=laboratory(),d=desk(w),a=w.assets.bench
  claim(d,'solar','coating',{construction:'light'})
  const first=observe(d,'radiation'),correlated=observe(d,'radiation')
  assert.equal(first.correlation,correlated.correlation)
  trial(d,'coating',{asset:a.id,observations:[first.id]})
  for(const o of [first,correlated])assert.throws(()=>d.issue('trial_technology',{asset:a.id,claim:'coating',observations:[o.id]}),/already used/)
  const second=observe(d,'radiation')
  const readings=trial(d,'coating',{asset:a.id,observations:[second.id]})
  assert.ok(readings.every(t=>t.reading!.candidate>t.reading!.control))
  d.issue('accept_technology',{claim:'coating'})
  assert.throws(()=>d.issue('produce_technology',{asset:a.id,path:'entry',process:'coating'}),/application/)
  const other=install(d,'solar',undefined,a.id),r=x(w).research
  const light=install(d,'solar','coating',a.id)
  assert.equal(r.units[other].state,'removed');assert.equal(r.units[other].construction,'mature')
  assert.ok(a.stock.holds[light].mass<a.stock.holds[other].mass)
  const s=w.industry.sites[a.id]
  for(let i=0;i<33&&s.dispatch.solarW===0;i++)elapse(w,900)
  assert.ok(s.dispatch.solarW>0);assert.ok(Math.abs(s.dispatch.solarW/s.meter.solarW-1.12)<1e-9)
  d.wait(r.units[light].expires!)
  assert.equal(r.units[light].state,'failed');assert.equal(r.processes.coating.state,'suspended')
  assert.throws(()=>d.issue('produce_technology',{asset:a.id,path:'solar',process:'coating'}),/released process/)
  const inspected=d.issue('use_technology',{asset:a.id,serial:light,operation:'inspect'})
  d.wait(Number(inspected.end))
  assert.equal(r.receipts.at(-1)!.failures,1)
  const next=install(d,'solar',undefined,a.id)
  assert.equal(r.units[next].construction,'mature');assert.equal(r.units[light].failures,1)
  assert.equal(r.units[other].failures,0);assert.ok(audit(w).balanced)
})

test('endurance and restart evidence follows a retained motor; a refit consumes mass and clears vehicle acceptance',()=>{
  const w=laboratory(),d=desk(w)
  claim(d,'propulsion','throat',{engine:'wisp'})
  const before=quantity(w.assets.home,'fuel')
  trial(d,'throat');const [run]=trial(d,'throat')
  assert.equal(before-quantity(w.assets.home,'fuel'),24);assert.equal(run.reading!.diagnostics.restarts,3)
  const {controlKg,candidateKg}=run.reading!.diagnostics
  assert.equal(controlKg+candidateKg,12)
  assert.ok(Math.abs(run.reading!.candidate/run.reading!.control-candidateKg/controlKg)<1e-6)
  assert.ok(run.reading!.diagnostics.fullScaleN>112000)
  d.issue('accept_technology',{claim:'throat'})
  const a=withSystem(x(w).system,()=>{
    const a=existing(w,{id:'tug',body:'haven',altitude:0,ground:true,inventory:{electric:2}},{drawing:'tender',ignitions:30})
    connect(w,'home',a.id);genesis(w);return a
  })
  const initial=mass(a.flight),prior=engineFactor(a.flight)
  const serial=install(d,'propulsion','throat','home',a.id)
  assert.equal(x(w).research.units[serial].owner,a.id)
  assert.ok(Math.abs(mass(a.flight)-initial-builds.reinforced.kg)<1e-6)
  assert.ok(Math.abs(engineFactor(a.flight)/prior-1.05)<1e-6);assert.equal(ready(w,a.id),false)
  d.issue('test_vehicle',{yard:'home',ship:a.id});elapse(w,901)
  assert.ok(ready(w,a.id));assert.ok(audit(w).balanced)
  // Isolate the flight test from the launch profile. Only the improved
  // chemical motor may earn field credit, never the auxiliary drive.
  const f=a.flight,unit=x(w).research.units[serial]
  withSystem(x(w).system,()=>{
    disconnect(w,'home',a.id)
    const b=bodies.haven,r=b.radius+20000
    f.status='flying';f.r=[r,0,0];f.v=[0,Math.sqrt(b.mu/r),0]
    f.plant!.settled=120
  })
  const drive=(action:Data)=>d.issue('flight_command',{asset:a.id,action})
  const beforeIon=f.expended
  drive({op:'ion',watts:500});elapse(w,10);drive({op:'cut'})
  assert.ok(f.expended>beforeIon);assert.equal(unit.effect,0)
  const beforeMain=f.expended
  drive({op:'control',throttle:.5});elapse(w,1);drive({op:'cut'})
  assert.ok(unit.effect>.01)
  assert.ok(Math.abs(unit.effect-(f.expended-beforeMain)*.05/1.05)<1e-9)
})

test('a local fuel lot requires measured source, extraction, two distinct cores and refinery compatibility',()=>{
  const w=laboratory(),d=desk(w),a=w.assets.bench
  claim(d,'propellant','fuel',{body:'haven'})
  assert.throws(()=>d.issue('trial_technology',{asset:a.id,claim:'fuel'}),/locally extracted/)
  for(const recipe of ['survey','mine_ice','separate_ice','water']){
    d.issue('create_work_order',{asset:a.id,recipe});elapse(w,3601)
  }
  assert.ok(local(a,'water')>79)
  const core=observe(d,'drill',{recover:true}),assay=observe(d,'assay',{sample:core.id})
  trial(d,'fuel',{asset:a.id,observations:[assay.id]})
  const repeated=observe(d,'assay',{sample:core.id,calibration:'reference'})
  assert.throws(()=>d.issue('trial_technology',{asset:a.id,claim:'fuel',observations:[repeated.id]}),/already used/)
  d.wait(DAY)
  const another=observe(d,'drill',{recover:true}),fresh=observe(d,'assay',{sample:another.id})
  const data=trial(d,'fuel',{asset:a.id,observations:[fresh.id]})
  assert.ok(data.every(t=>t.reading!.diagnostics.purity>=.99))
  d.issue('accept_technology',{claim:'fuel'})
  const serial=install(d,'propellant','fuel',a.id),before=quantity(a,'fuel')
  const lot=d.issue('use_technology',{asset:a.id,serial,operation:'refine'})
  d.wait(Number(lot.end))
  assert.ok(Math.abs(quantity(a,'fuel')-before-75.2)<1e-6);assert.ok(local(a,'fuel')>0)
  assert.equal(x(w).research.receipts.at(-1)!.lot,lot.id);assert.ok(audit(w).balanced)
})

test('controlled touchdown, mapped terrain and valid tracking must all refer to the flight; playback cannot qualify a new envelope',()=>{
  const w=create('nav',{family:'unknown-moon',seed:42}),d=desk(w)
  claim(d,'landing','nav',{body:'lune'})
  unknownMoon.plan(d,'positive')
  const flight=(d.query('query_courses',{asset:'probe'}).items as Data[]).at(-1)!
  const observations=d.query('survey_records',{body:'lune'}).items as Observation[]
  const map=observations.find(o=>o.method==='radar'&&Math.abs(o.lon-Number(flight.lon))<1)!
  const tracking=observations.find(o=>o.method==='tracking')!
  const evidence={asset:'home',claim:'nav',flight:flight.id,observations:[map.id,tracking.id]}
  assert.throws(()=>d.issue('trial_technology',{...evidence,observations:[map.id,map.id]}),/tracking/)
  const [t]=trial(d,'nav',evidence)
  assert.equal(t.outcome,'supported');assert.ok(t.reading!.diagnostics.residualM<10)
  assert.throws(()=>d.issue('trial_technology',evidence),/already used/)
  assert.throws(()=>d.issue('accept_technology',{claim:'nav'}),/independent/)
})

test('a delivered pressure profile and actual atmospheric descent drive the paired shield test, not an array test',()=>{
  const w=laboratory(),d=desk(w),body='vesper'
  claim(d,'entry','foil',{body})
  claim(d,'solar','array')
  // Begin just above touchdown approach with zero ground-relative speed.
  // Position the fixture on the near hemisphere so the flight and profile
  // have the ordinary radio path back to the testing bench.
  const lon=withSystem(x(w).system,()=>{
    const line=sub(ephemeris('haven',0).r,ephemeris(body,0).r)
    const lon=Math.atan2(line[1],line[0])/DEG
    const a=existing(w,{id:'entry',body,phase:lon*DEG,altitude:elevation(body,0,lon)+500,ground:true},
      {drawing:'sonde',modules:['lab','battery','rcs','relay','port','wheel','radiator'],ignitions:24})
    a.flight.v=groundVelocity(x(w).system.bodies[body],a.flight.r)
    genesis(w)
    return lon
  })
  d.issue('observe_target',{asset:'entry',body,method:'profile'})
  d.issue('fly_course',{asset:'entry',mode:'land',body,lat:0,lon,mu:4e11})
  claim(d,'entry','late',{body})
  w.assets.entry.ground=false
  elapse(w,600)
  const flight=(d.query('query_courses',{asset:'entry'}).items as Data[])[0]
  const profile=(d.query('survey_records',{body,method:'profile'}).items as Observation[])[0]
  assert.ok(flight?.ok&&Number(flight.peakHeat)>0,JSON.stringify(flight))
  const p={observations:[profile.id],flight:flight.id}
  assert.throws(()=>d.issue('trial_technology',{asset:'home',claim:'late',...p}),/after registration/)
  assert.throws(()=>d.issue('trial_technology',{asset:'bench',claim:'array',...p}),/registered evidence/)
  const [test]=trial(d,'foil',p)
  assert.equal(test.outcome,'supported');assert.equal(test.flight,flight.id)
  assert.equal(test.reading!.diagnostics.densityKgM3,profile.values.density.value)
  assert.ok(test.reading!.control>test.reading!.candidate)
})

test('the calorimeter reports paired heat and mass loss, not generation; overlapping bounds do not certify',()=>{
  const conditions:Conditions={peakHeat:.4,density:.24,personDays:0,waterKg:0,quality:1,lab:1,inputLocal:0}
  const reading=measure('entry',conditions,42,'coupon','calorimeter',10)
  assert.ok(reading.candidate<reading.control);assert.equal(reading.control,.04)
  assert.equal(reading.diagnostics.heatMJ,3);assert.ok(reading.diagnostics.absorbedMJ<3)
  assert.equal(verdict('entry',reading.gainPct,reading),'inconclusive')
  assert.equal(verdict('entry',15,reading),'supported')
  assert.equal(verdict('entry',30,reading),'contradicted')
})
