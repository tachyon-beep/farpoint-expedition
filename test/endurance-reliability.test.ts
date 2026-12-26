import assert from 'node:assert/strict'
import test from 'node:test'
import { DAY, executeTool, random, type Asset, type Data, type World } from '../ops/endurance/core.ts'
import { quantity } from '../ops/endurance/custody.ts'
import { apply, create, elapse, readTool } from '../ops/endurance/engine.ts'
import { genesis } from '../ops/endurance/radio.ts'
import { battery, clearance, condition, degrade, due, duty, factor, ignition, limit, tools, transferPart } from '../ops/endurance/reliability.ts'
import { addAsset, connect, defaultAccess } from '../ops/endurance/world.ts'

function world(seed=2) {
  return create('engineering',{family:'sandbox',seed,epoch:0,ships:0,sites:0,horizon:100*DAY,roles:['engineering','infrastructure']})
}
const modules=['refinery','radio','reactor','robot','pump','battery','warehouse','radiator','workshop','port']
function site(w:World,id:string,ground=true) {
  return addAsset(w,{id,kind:'site',modules,ground,inventory:{uranium:100,parts:6,ice:100}})
}
function order(w:World,tool:string,args:Data) {
  return apply(w,defaultAccess(w,tool==='create_work_order'?'infrastructure':'engineering'),
    {tool,revision:w.revision,key:`work-order-${w.revision}`,args})
}

test('hot starts, pressure, docking and deep discharge belong to the hardware exchanged',()=>{
  const w=world(),active=addAsset(w,{id:'active',altitude:0}),idle=addAsset(w,{id:'idle',altitude:0})
  const dock=site(w,'dock')
  ignition(w,active,4,2);ignition(w,active,5,1)
  battery(w,active,active.power.capacity,1)
  connect(w,active.id,dock.id);due(w)
  const left=w.reliability.parts.active,right=w.reliability.parts.idle
  assert.equal(left.engine.hotStarts,1)
  assert.ok(left.engine.fatigue>right.engine.fatigue&&left.battery.fatigue>right.battery.fatigue)
  assert.equal(left.port.latches,1);assert.equal(left.seal.pressureCycles,1)
  due(w);assert.equal(left.port.latches,1)
  const before=structuredClone(left.engine)
  transferPart(w,active,idle,before.serial)
  assert.deepEqual(right.engine,before);assert.equal(left.engine.starts,0)
  assert.equal(left.battery.deepCycles,1);assert.equal(right.battery.deepCycles,0)
  assert.equal(right.engine.throughput,9)
})

test('shared fields survive checkpoint, different warp, reads and mitigation on one asset',()=>{
  let seed=0
  while(random(seed,'storm','haven',0)<.96)seed++
  const w=world(seed),exposed=site(w,'plant');site(w,'peer')
  genesis(w)
  const storm=limit(w)
  assert.ok(storm>0&&storm<45*DAY)
  const other=structuredClone(w),who=defaultAccess(other,'engineering')
  order(other,'protect_equipment',{asset:'plant',enabled:true})
  assert.equal(factor(other,other.assets.plant,'pump'),.5)
  elapse(other,storm/3)
  readTool(other,who,'query_maintenance',{asset:'plant'})
  const restored:World=JSON.parse(JSON.stringify(other))
  elapse(restored,storm+1-restored.now);elapse(w,storm+1)
  const event=(s:World)=>s.events.find(e=>e.asset==='plant'&&e.tag==='environment_stress')!
  assert.equal(event(w).time,event(restored).time)
  assert.equal(event(w).data.intensity,event(restored).data.intensity)
  assert.equal(event(w).data.dust,event(restored).data.dust)
  assert.ok(exposed.offlineUntil>w.now)
  assert.ok(restored.assets.plant.offlineUntil<=restored.now)
  assert.ok(w.reliability.parts[exposed.id].avionics.dose>restored.reliability.parts.plant.avionics.dose)
  assert.ok(w.reliability.parts.plant.radiator.dust>restored.reliability.parts.plant.radiator.dust)
  assert.ok(Math.abs(w.reliability.parts.peer.avionics.fatigue-restored.reliability.parts.peer.avionics.fatigue)<1e-10)
  assert.equal(w.reliability.storm,restored.reliability.storm)
})

test('one manufacturing lot propagates an inclusion across sites only after sufficient loaded duty',()=>{
  // Select a world containing both susceptible and unaffected lots; no fault injection.
  let seed=0
  while(random(seed,'inclusion','pump-0')>=.25||random(seed,'inclusion','pump-1')<.25)seed++
  const w=world(seed),affected:Asset[]=[]
  let control:Asset|undefined
  for(let i=0;i<60&&(affected.length<2||!control);i++){
    const a=site(w,'mill'+i),batch=w.reliability.parts[a.id].pump.batch
    if(batch==='pump-0')affected.push(a)
    if(batch==='pump-1')control=a
  }
  assert.ok(control&&affected.length>=2)
  const [first,second]=affected
  duty(w,first,'pump',0,75000);duty(w,control,'pump',0,75000)
  assert.ok(factor(w,first,'pump')<1)
  assert.equal(factor(w,second,'pump'),1);assert.equal(factor(w,control,'pump'),1)
  duty(w,second,'pump',0,75000)
  assert.equal(factor(w,second,'pump'),factor(w,first,'pump'))
})

test('pump wear reached mid-run delays real production past the healthy delivery time',()=>{
  const w=world(),old=site(w,'old'),fresh=site(w,'fresh')
  degrade(w,old,'pump',.6998)
  genesis(w);elapse(w,1)
  for(const a of [old,fresh])order(w,'create_work_order',{asset:a.id,recipe:'separate_ice'})
  elapse(w,3800)
  assert.equal(quantity(fresh,'brine'),90)
  assert.ok(factor(w,old,'pump')<1)
  assert.equal(quantity(old,'brine'),0)
  elapse(w,2000)
  assert.equal(quantity(old,'brine'),90)
})

test('restricted diagnostic queries cannot see a latent or newly measured remote fault in blackout',()=>{
  const w=world(),a=site(w,'remote',false),who=defaultAccess(w,'engineering')
  genesis(w);w.blackout=[[0,DAY]];elapse(w,1)
  const query=()=>readTool(w,who,'query_maintenance',{asset:a.id,part:'pump'})
  const before=query()
  degrade(w,a,'pump',1)
  assert.deepEqual(query(),before)
  // Start locally, as for an order already accepted before loss of signal.
  executeTool(tools.find(t=>t.name==='inspect_equipment')!,w,who,{asset:a.id,part:'pump'})
  elapse(w,900)
  const report=w.signals.find(s=>s.tag==='inspection'&&s.asset===a.id)!
  assert.equal(report.data.ratedFraction,0)
  assert.equal(w.events.some(e=>!e.private&&e.tag==='inspection'),false)
  assert.deepEqual(query().equipment,before.equipment)
  assert.equal(query().ageSeconds,901)
  assert.ok(!('defect' in report.data)&&!('failure' in report.data))
  const interval=report.data.fatigue as {low:number;high:number}
  assert.ok(interval.low<interval.high&&interval.high>=1)
})

test('inspections retain a measured trend across loaded service and distinguish a corrective repair',()=>{
  const w=world(),a=site(w,'shop'),part={asset:a.id,part:'pump'}
  genesis(w);elapse(w,1)
  order(w,'inspect_equipment',part);elapse(w,900)
  duty(w,a,'pump',3600,110000,true)
  order(w,'inspect_equipment',part);elapse(w,900)
  const [first,second]=w.events.filter(e=>e.tag==='inspection'&&e.asset===a.id&&!e.private)
  const trend=second.data.trend as {low:number;high:number}[]
  assert.deepEqual(trend[0],first.data.fatigue)
  assert.ok(trend[0].high<trend[1].low)
  assert.ok(Number(second.data.ratedFraction)<1)
  order(w,'maintain_equipment',{...part,action:'repair'})
  elapse(w,7200)
  assert.equal(condition(w,a).pump,1)
  assert.equal(w.reliability.parts.shop.pump.throughput,110000)
  assert.equal(quantity(a,'parts'),4)
})

test('single spare is committed once; suspension, interrupted retest and correct isolation of radiator fault',()=>{
  const w=world(),bay=addAsset(w,{kind:'site',id:'bay',modules:[...modules,'workshop','robot'],inventory:{uranium:100,pump:1}})
  const a=site(w,'client'),b=site(w,'other')
  for(const target of [a,b]){connect(w,bay.id,target.id);degrade(w,target,'pump',1)}
  degrade(w,a,'radiator',1)
  genesis(w);elapse(w,1)
  const client={asset:bay.id,target:a.id,part:'pump'}
  assert.throws(()=>order(w,'maintain_equipment',{...client,action:'replace'}),/inspect/i)
  for(const target of [a,b]){
    order(w,'inspect_equipment',{...client,target:target.id});elapse(w,900)
  }
  const serial=w.reliability.parts.client.pump.serial
  order(w,'maintain_equipment',{...client,action:'replace'})
  const job=w.reliability.jobs.client.id
  assert.equal(quantity(bay,'pump'),0)
  assert.throws(()=>order(w,'maintain_equipment',{...client,target:b.id,action:'replace'}),/pump|staff|busy/i)
  elapse(w,3600)
  a.suspended=true;due(w);elapse(w,1800)
  assert.equal(w.reliability.jobs.client.remaining,10800)
  a.suspended=false;due(w);elapse(w,9900)
  assert.notEqual(w.reliability.parts.client.pump.serial,serial)
  assert.equal(w.reliability.removed[serial].retired,true)
  order(w,'cancel_maintenance',{asset:bay.id,target:a.id,job})
  assert.equal(condition(w,a).pump,0);assert.equal(quantity(bay,'pump'),0)
  assert.equal(quantity(bay,'scrap'),10)
  order(w,'maintain_equipment',{...client,action:'retest'});elapse(w,900)
  assert.equal(condition(w,a).pump,1);assert.equal(condition(w,a).radiator,0)
  assert.equal(condition(w,b).pump,0)
})

test('an overhauled engine retains starts and does not clear an unrelated departure hold',()=>{
  const w=world(),bay=site(w,'yard'),ship=addAsset(w,{id:'shuttle',altitude:0})
  connect(w,bay.id,ship.id);ignition(w,ship,4,1);degrade(w,ship,'engine',.86)
  genesis(w);elapse(w,1)
  assert.equal(clearance(w,ship),'overhaul')
  order(w,'maintain_equipment',{asset:bay.id,target:ship.id,part:'engine',action:'overhaul'})
  assert.equal(clearance(w,ship),'failed')
  degrade(w,ship,'port',1)
  elapse(w,28800)
  assert.equal(w.reliability.parts.shuttle.engine.starts,1)
  assert.equal(condition(w,ship).engine,1)
  assert.equal(clearance(w,ship),'failed')
  assert.equal(quantity(bay,'parts'),3)
})

test('a latched workshop can recover a disabled craft, but retirement is terminal and attributable',()=>{
  const w=world(),bay=site(w,'serviceBay'),ship=addAsset(w,{id:'tug',altitude:0})
  const p=w.reliability.parts.tug.engine
  degrade(w,ship,'engine',p.failure)
  genesis(w);elapse(w,1)
  const action=(action:string)=>order(w,'maintain_equipment',{asset:bay.id,target:ship.id,part:'engine',action})
  assert.throws(()=>action('recover'),/connected/)
  connect(w,bay.id,ship.id)
  action('recover');elapse(w,10800)
  assert.equal(clearance(w,ship),'ready')
  action('service');elapse(w,3600)
  assert.ok(p.fatigue<.58)
  action('retire');elapse(w,3600)
  assert.equal(ship.status,'retired')
  assert.equal(bay.links.includes(ship.id),false)
  assert.equal(clearance(w,ship),'failed')
  assert.equal(p.history.at(-1)?.action,'retire')
  assert.equal(p.history.at(-1)?.passed,true)
  assert.equal(quantity(bay,'parts'),2)
})
