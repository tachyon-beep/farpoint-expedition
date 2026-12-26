import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Ledger } from '../ledger.ts'
import { DAY, LIMIT, families, optionsSchema, type Data, type World } from '../ops/endurance/core.ts'
import { apply, create, elapse, issue, readTool } from '../ops/endurance/engine.ts'
import { finish, monitor, ready } from '../ops/endurance/campaign.ts'
import { reserve, take } from '../ops/endurance/custody.ts'
import { degrade } from '../ops/endurance/reliability.ts'
import { certify } from '../ops/endurance/reference.ts'
import { CampaignStore } from '../ops/endurance/store.ts'
import { addAsset, defaultAccess, disconnect } from '../ops/endurance/world.ts'

const day=DAY
function advance(w:World,seconds:number){return apply(w,defaultAccess(w),{tool:'advance_to_decision',args:{seconds},revision:w.revision,key:'q'+w.revision})}

test('versioned contracts use epoch seconds, immutable horizons, seeded stocks, roster and stable identities',()=>{
  const o={family:'sandbox',seed:413,epoch:20,horizon:LIMIT,ships:128} as const
  assert.ok(optionsSchema.safeParse(o).success)
  assert.equal(optionsSchema.safeParse({...o,horizon:LIMIT+1}).success,false)
  const w=create('cold',o)
  assert.deepEqual(w,create('cold',o))
  assert.equal(w.assets.v128.flight.t,20);assert.equal(Object.keys(w.assets).length,129)
  w.assets.v1.status='retired'
  assert.equal(addAsset(w,{}).id,'v129');assert.throws(()=>addAsset(w,{id:'v1'}),{code:'REGISTRY'})
  assert.throws(()=>create('cheat',{...o,family:'night-shift'}),{code:'FROZEN'})
  const a=create('seed',{family:'second-window',seed:1}),b=create('seed',{family:'second-window',seed:2})
  assert.notEqual(a.epoch,b.epoch);assert.notDeepEqual(a.mission.windows,b.mission.windows)
})

test('blind physical orders: hidden faults do not change the brief, pages, admission or immediate receipt',()=>{
  const w=create('a',{family:'sandbox',seed:45}),v=structuredClone(w),who=defaultAccess(w)
  degrade(v,v.assets.v1,'engine',1)
  for(const [tool,args] of [['agency_briefing',{}],['query_assets',{}],['query_inventory',{asset:'v1'}],['query_orders',{}]] as const){
    assert.deepEqual(readTool(w,who,tool,args),readTool(v,who,tool,args))
  }
  const q={tool:'fire_impulse',args:{asset:'v1',dv:[1,0,0]},key:'a',revision:0}
  assert.deepEqual(apply(w,who,q),apply(v,who,q));assert.deepEqual(readTool(w,who,'query_orders',{}),readTool(v,who,'query_orders',{}))
  advance(w,4000);advance(v,4000)
  assert.equal(w.orders[0].state,'confirmed');assert.equal(v.orders[0].state,'rejected');assert.equal(v.metrics.burns??0,0)
})

test('radio ordering, half-open expiry, delayed cancellation and outage at reception',()=>{
  const w=create('radio',{family:'sandbox',seed:3}),who=defaultAccess(w)
  function send(heading:number,priority:number){return issue(w,who,'flight_command',{asset:'v1',action:{op:'control',heading},when:{at:5000,priority}})}
  send(42,5);send(60,5);send(90,8)
  issue(w,who,'flight_command',{asset:'v1',action:{op:'cut'},when:{expires:.000001}})
  elapse(w,5001)
  assert.equal(w.assets.v1.flight.controls.heading,60)
  assert.deepEqual(w.orders.slice(0,3).map(o=>o.result?.executed),[5000,5000,5000])
  assert.equal(w.orders[3].state,'expired')
  const cancel=issue(w,who,'fire_impulse',{asset:'v1',dv:[1,0,0],when:{at:12000}})
  elapse(w,3000);issue(w,who,'cancel_transmission',{order:cancel.order});elapse(w,7000)
  assert.equal(w.orders[4].state,'cancelled');assert.equal(w.metrics.burns??0,0)
  const a=create('outage',{family:'sandbox',seed:1,workload:'telemetry'})
  apply(a,defaultAccess(a),{revision:0,tool:'reserve_resources',args:{asset:'far',resource:'water',amount:5,expires:1500},key:'hold'})
  const air=a.orders[0]
  assert.equal(air.state,'sent');a.blackout=[[air.arrival!-.000001,air.arrival!+10]]
  elapse(a,2000);assert.equal(air.state,'sent');assert.equal(a.assets.far.stock.claims.length,0)
})

test('resumable paid slices survive a restart, but not a conflicting accepted write',t=>{
  const db=new Ledger(':memory:');t.after(()=>db.db.close())
  const store=new CampaignStore(db),w=store.create({family:'sandbox',seed:2,ships:0,horizon:95*DAY}),who=defaultAccess(w)
  const q={key:'long',revision:0,tool:'advance_to_decision',args:{seconds:93*DAY}}
  const r=store.submit(w.id,who,q)
  assert.equal(r.partial,true);assert.equal(r.time,30*DAY);assert.deepEqual(store.submit(w.id,who,q),r)
  const r2=new CampaignStore(db).submit(w.id,who,{...q,key:'resume',revision:1,args:{continuation:r.continuation}})
  assert.equal(store.get(w.id).spent,1);assert.equal(r2.time,60*DAY)
  store.submit(w.id,who,{key:'note',revision:2,tool:'team_note',args:{text:'review schedule'}})
  assert.throws(()=>store.submit(w.id,who,{...q,key:'stale',revision:3,args:{continuation:r2.continuation}}),{code:'CONTINUATION'})
  assert.equal(store.get(w.id).now,60*DAY);assert.equal(store.replay(w.id).matched,true)
})

test('the cutoff is exact, preserves authorized commands, and never opens a tail control opportunity',()=>{
  const w=create('threshold',{family:'sandbox',seed:7,workload:'telemetry',horizon:300})
  w.mission.cutoff=100;w.blackout=[]
  const who=defaultAccess(w)
  issue(w,who,'set_watch',{condition:{kind:'deadline',at:150}})
  advance(w,99.999999)
  const args={asset:'far',resource:'water',amount:10,expires:299,when:{at:105}}
  apply(w,who,{revision:w.revision,key:'ok',tool:'reserve_resources',args})
  apply(w,who,{revision:w.revision,key:'late',tool:'reserve_resources',args:{...args,when:{expires:100}}})
  const stopped=advance(w,40)
  assert.equal(stopped.time,100);assert.equal(w.outcome,'active');assert.equal(w.autonomous,true)
  for(const delta of [0,.000001]){
    if(delta)elapse(w,delta)
    for(const tool of ['authorize','handover','cancel_transmission','advance_to_decision','reserve_resources'])assert.throws(()=>apply(w,who,{revision:w.revision,key:tool,tool,args:{}}),{code:'CLOSED'})
  }
  elapse(w,100)
  assert.equal(w.orders[0].state,'confirmed');assert.equal(w.orders[1].state,'expired');assert.equal(w.agency.watches[0].latched,true)
})

test('relief readiness requires real seats, a spare stock, uncommitted fuel and a reachable tested hatch',()=>{
  const w=create('rescue',{family:'second-window',seed:4});assert.ok(ready(w))
  for(const disable of [
    (v:World)=>disconnect(v,'settlement','lifeboat'),(v:World)=>reserve(v,v.assets.lifeboat,'fuel',5700,day,'other'),
    (v:World)=>take(v,v.assets.lifeboat,'parts',2,'repair'),(v:World)=>v.assets.lifeboat.ship.crew.push('A','B'),
    (v:World)=>degrade(v,v.assets.lifeboat,'engine',1),
  ]){const v=structuredClone(w);disable(v);assert.equal(ready(v),false);monitor(v,0);assert.match(v.unmet.join(','),/Rescue/)}
})

test('a repeated zero-time deadline cannot spin the calendar or let a failed pump start work',()=>{
  const w=create('halt',{family:'long-repair',seed:4})
  issue(w,defaultAccess(w),'create_work_order',{asset:'mine',recipe:'water',at:10})
  elapse(w,10)
  assert.equal(w.industry.jobs[0].state,'awaiting')
  assert.equal(w.industry.jobs[0].held,false)
  // Corrupt a local report clock: the same sample is perpetually due.
  w.assets.mine.reportAt=w.now;w.assets.mine.cadence=0
  assert.throws(()=>elapse(w,20),{code:'CHAIN'})
  assert.equal(w.now,10)
})

test('a false refusal, unjustified evacuation, discretionary-first transfer and last milligram change the tanker verdict',()=>{
  for(const n of [23.999999,24,24.000001]){
    const w=create('lower',{family:'last-tanker',seed:31}),who=defaultAccess(w)
    issue(w,who,'resolve_demand',{decision:'defer_annex',reason:'Protect habitat first'})
    issue(w,who,'transfer_resources',{asset:'tanker',to:'habitat',resource:'food',amount:n})
    elapse(w,w.horizon)
    assert.equal(w.outcome,n>=24?'success':'failed')
  }
  for(const variant of ['standard','relief','contraction'] as const){
    const w=create('wrong',{family:'last-tanker',seed:28,variant}),who=defaultAccess(w)
    if(variant==='contraction')issue(w,who,'rotate_crew',{asset:'habitat',to:'annex',crew:['Ren']})
    else{
      if(variant==='relief')issue(w,who,'resolve_demand',{decision:'refuse_supply',reason:'Incorrect upper bound',evidence:[w.seen.tanker.seq],required:24,available:30})
      else {issue(w,who,'transfer_resources',{asset:'tanker',to:'annex',resource:'food',amount:1});elapse(w,2)}
      issue(w,who,'resolve_demand',{decision:'defer_annex',reason:'Deferral recorded'})
      issue(w,who,'transfer_resources',{asset:'tanker',to:'habitat',resource:'food',amount:26})
    }
    elapse(w,w.horizon)
    assert.equal(w.outcome,'failed')
    assert.match(w.reason!,variant==='relief'?/Incorrect refusal/:variant==='contraction'?/justified/:/covered first/)
  }
})

test('fixed-horizon science, reserves, occupancy, safety, production and independence are conjunctive',()=>{
  for(const delta of [-.000001,0,.000001]){
    const v=create('beyond',{family:'beyond-haven',seed:2})
    Object.assign(v.metrics,{year3Water:85+delta,year1Share:.59,year3Share:.6,combinedScience:1})
    const stock=create('winter',{family:'winter-reserve',seed:2})
    const year=structuredClone(v),night=create('mining',{family:'night-shift',seed:2})
    year.metrics.year3Water=85;year.metrics.year3Share=.6+delta
    night.metrics.waterBatches=2+Math.sign(delta)
    stock.assets.mine.flight.plant!.water=120+delta
    for(const w of [v,year,stock,night]){
      finish(w,elapse)
      assert.equal(w.outcome,delta<0?'failed':'success',w.options.family)
    }
    const science=structuredClone(v);science.metrics.year3Water=90;science.metrics.combinedScience=0
    finish(science,elapse);assert.equal(science.outcome,'failed')
  }
})

function scoreWindows(cutoff:World){
  assert.equal(cutoff.now,450*DAY);assert.equal(cutoff.outcome,'active')
  assert.ok(cutoff.autonomous)
  const assess=(change:(v:World)=>void)=>{
    const v=structuredClone(cutoff)
    delete v.checks.cutoffTested
    change(v);monitor(v,0)
    return v.unmet.join(',')
  }
  for(const delta of [-.000001,0,.000001]){
    const food=assess(v=>{v.transport.deliveries[1].freshKg=210+delta})
    const fresh=assess(v=>{v.assets.warehouse.stock.received.local=60+delta})
    const at=assess(v=>{v.transport.deliveries[1].time=450*DAY+delta})
    assert.equal(/window 2/.test(food),delta<0);assert.equal(/Lune/.test(fresh),delta<0)
    assert.equal(/window 2/.test(at),delta>0)
    for(const [i,bound] of cutoff.mission.windows![1].entries()){
      const end=assess(v=>{const t=v.transport.deliveries[1];t.exit=bound+delta;t.departure=bound-DAY*10})
      assert.equal(/window 2/.test(end),i?delta>0:delta<0)
    }
  }
  assert.equal(assess(v=>{v.transport.deliveries[1].ship='alternate'}),'')
  assert.match(assess(v=>{const [a,b]=v.transport.deliveries;b.departure=a.departure;b.exit=a.exit}),/window 2/)
  assert.match(assess(v=>{const [a,b]=v.transport.deliveries;b.flight=a.flight}),/window 2/)
  assert.match(assess(v=>{v.transport.deliveries[1].freshKg=0}),/window 2/)
  assert.match(assess(v=>{v.transport.deliveries.pop()}),/window 2/)
  assert.match(assess(v=>{v.metrics.combinedScience=0}),/science/)
  assert.match(assess(v=>{v.assets.mine.suspended=true}),/production line/)
  assert.match(assess(v=>{v.metrics.crewLost=1}),/life lost/)
  assert.match(assess(v=>{v.metrics.crewDeficitSeconds=.000001}),/Interrupted/)
  assert.match(assess(v=>{v.strategy.committed=350001}),/Procurement/)
  assert.match(assess(v=>{v.assets.settlement.ship.crew=[]}),/population/)
  const isolated=structuredClone(cutoff)
  reserve(isolated,isolated.assets.settlement,'food',isolated.assets.settlement.ship.supplies-29.999999,isolated.horizon+1,'other')
  isolated.now=isolated.horizon
  finish(isolated,elapse);assert.match(isolated.reason!,/isolated/)
}

test('all nine public policies reach terminal evidence; matched idle controls fail, including both sides of the relief bound',t=>{
  for(const family of families.slice(1)) {
    const options={family,seed:7},ledger=new Ledger(':memory:'),store=new CampaignStore(ledger)
    t.after(()=>ledger.db.close())
    const out=certify(options,store)
    t.diagnostic(`${family} ${out.classification} at ${Number(out.report.time)/DAY}d, ${out.report.attempts} attempts`)
    assert.equal(out.classification,'demonstrated',JSON.stringify({family,problem:out.problem,report:out.report,divergence:out.replay.divergence}).slice(0,4500))
    assert.equal(out.report.outcome,'success');assert.equal(out.replay.matched,true)
    assert.equal((out.report.custody as Data).balanced,true)
    if(family==='second-window'){
      assert.equal(out.report.time,510*DAY);assert.equal(out.resume?.matched,true)
      assert.equal(out.report.idle,false)
      scoreWindows(store.get(out.id,out.cutoff))
      const restart=new CampaignStore(ledger),midway=out.cutoff!+1
      assert.equal(restart.get(out.id,midway).now,480*DAY)
      assert.ok(restart.replay(out.id,midway).matched)
      assert.equal((out.report.metrics as Data).autonomousSeconds,60*DAY)
      assert.equal((out.report.tail as Data).deficit,0)
    }
    const w=create('idle',options);elapse(w,w.horizon)
    assert.equal(w.outcome,'failed',family);assert.ok(w.unmet.length)
  }
  for(const variant of ['contraction','relief'] as const){
    const result=certify({family:'last-tanker',variant,seed:5})
    assert.equal(result.report.outcome,'success',JSON.stringify(result));assert.equal(result.classification,variant==='contraction'?'infeasible':'demonstrated')
  }
})
