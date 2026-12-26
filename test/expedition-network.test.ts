import test from 'node:test'
import assert from 'node:assert/strict'
import { DAY, executeTool, type Data, type World } from '../ops/endurance/core.ts'
import { audit, free, local, put, quantity, take } from '../ops/endurance/custody.ts'
import { move } from '../ops/endurance/custody-ledger.ts'
import { apply, readTool } from '../ops/endurance/engine.ts'
import * as industry from '../ops/endurance/industry.ts'
import { addAsset, defaultAccess, facilityModules } from '../ops/endurance/world.ts'
import { x, type Desk } from '../ops/expedition/core.ts'
import { brokenSupplyChain, necessaryRetreat, report, waterUse } from '../ops/expedition/network.ts'
import { create, withSystem } from '../ops/expedition/profile.ts'
import type { Crisis } from '../ops/expedition/supply-contracts.ts'
import { charge } from '../ops/expedition/finance.ts'

function desk(w:World):Desk {
  let who=defaultAccess(w)
  const issue=(tool:string,args:Data)=>apply(w,who,{tool,args,revision:w.revision,key:`test-${w.revision}`})
  return {query:(tool,args={})=>readTool(w,who,tool,args),issue,now:()=>w.now,switch:role=>{who=defaultAccess(w,role)},
    wait:time=>{while(w.now<time)issue('advance_to_decision',{seconds:time-w.now})}}
}
const make=(family:'broken-supply-chain'|'necessary-retreat',variant:'standard'|'relief'='standard')=>create('supply',{seed:42,family,variant})

test('industrial contention causes a lost departure and foregone maintenance; two different interventions sever the chain',()=>{
  for(const kind of ['adverse','positive','alternative'] as const){
    const w=make('broken-supply-chain'),d=desk(w),s=x(w).network
    brokenSupplyChain.plan(d,kind);d.wait(2*DAY+3601)
    const facts=x(w).facts
    assert.ok(facts.some(e=>e.tag==='production_dispatch'&&e.data.reason==='power'&&
      (e.data.active as Data[]).some(a=>a.recipe==='mine_ore'&&Number(a.watts)>0)))
    if(kind==='adverse'){
      const path=['maintenance_missed','service_penalty','contract_shortfall','missed_departure','production_dispatch']
      let event=facts.find(e=>e.tag===path[0])!
      for(const tag of path){assert.equal(event.tag,tag);event=facts[event.parents[0]-1]}
      assert.equal(s.duties[0].interruptedKg,72)
      assert.ok(x(w).finance.postings.some(p=>p.kind==='penalty'&&p.amount===600))
    }else{
      assert.deepEqual(s.duties.map(d=>d.accepted),[72,72])
      assert.equal(s.commission?.state,'complete')
      assert.ok(Object.values(brokenSupplyChain.evaluate(w)).every(Boolean))
      assert.equal(s.journeys[0].source,kind==='positive'?'works':'reserve')
      assert.ok(s.journeys.every(j=>j.state==='ready'&&j.traveled>0&&j.chargedWh>0))
      assert.equal(w.assets.camp.stock.flows.fuel.sinks['service:first'].mg,72e6)
    }
    assert.ok(audit(w).balanced)
  }
})

test('a paid, partly loaded diversion retains the original commitment, mass and traveled distance',()=>{
  const w=make('broken-supply-chain'),d=desk(w),s=x(w).network
  const {journey}=d.issue('dispatch_relief',{corridor:'spur'})
  d.wait(36)
  const change=d.issue('reroute_freight',{journey,to:'works',reason:'Return to a compatible alternative terminal'})
  assert.equal(change.loaded,36);assert.equal(free(w,w.assets.reserve,'fuel'),144)
  assert.deepEqual(report(w).freight,{packedMg:72e6,inTransitMg:72e6,unloadedMg:0,residualMg:0})
  assert.equal(s.duties[0].accepted,0);assert.equal(s.spent,190)
  d.wait(172)
  const diverted=d.issue('reroute_freight',{journey,to:'camp',reason:'Restore booked service'})
  assert.equal(diverted.metres,150)
  const eta=s.journeys[0].arrives!
  d.wait(eta);assert.equal(s.duties[0].accepted,0)
  d.wait(eta+72);assert.equal(s.duties[0].accepted,72)
  assert.deepEqual(report(w).freight,{packedMg:72e6,inTransitMg:0,unloadedMg:72e6,residualMg:0})
  assert.equal(s.journeys[0].traveled,2500);assert.ok(audit(w).balanced)
})

test('a partial relief load reduces the standing booking without counting as delivered in transit',()=>{
  const w=make('broken-supply-chain'),d=desk(w),s=x(w).network
  put(w,w.assets.works,'fuel',60,'opening reserve')
  d.issue('revise_delivery',{duty:'first',corridor:'trunk',at:120,reason:'Coordinate the two carriers'})
  d.issue('dispatch_relief',{corridor:'spur',amount:12})
  d.wait(120)
  assert.deepEqual(s.journeys.map(j=>[j.source,j.amount]),[['reserve',12],['works',60]])
  assert.equal(s.duties[0].accepted,0);assert.equal(s.spent,310)
  d.wait(3600)
  assert.equal(s.duties[0].state,'met');assert.equal(s.duties[0].accepted,72)
  assert.equal(report(w).freight.residualMg,0);assert.ok(audit(w).balanced)
})

test('scheduled contraction settles both the ticket and recourse from its own approved envelope',()=>{
  const w=make('necessary-retreat'),d=desk(w),s=x(w).network
  d.issue('contract_site',{asset:'pit',to:'refuge',reason:'Shelter the residents',when:{at:60}})
  assert.equal(d.query('finance_report').pledged,220)
  charge(w,Number(d.query('finance_report').available),'other infrastructure')
  d.wait(60)
  assert.equal(w.orders[0].state,'confirmed');assert.equal(w.roster.Jan,'refuge')
  assert.equal(s.spent,220);assert.equal(s.duties[0].state,'displaced')
  assert.deepEqual(x(w).finance.postings.slice(-2).map(p=>[p.to,p.kind,p.amount]),[['freight','freight',120],['settlement','penalty',100]])
  assert.equal(d.query('finance_report').cash,0);assert.equal(d.query('finance_report').pledged,0)
})

test('a new slot and supplier are binding, but not a deadline waiver or free reservation',()=>{
  const w=make('broken-supply-chain'),d=desk(w)
  assert.throws(()=>d.issue('revise_delivery',{duty:'first',corridor:'spur',at:5*3600,reason:'late'}),/slot/)
  d.issue('revise_delivery',{duty:'first',corridor:'spur',at:60,reason:'Use a commissioned alternate source'})
  d.wait(59);assert.equal(x(w).network.spent,20)
  d.wait(60);assert.equal(x(w).network.spent,210)
  assert.equal(x(w).network.duties[0].accepted,0)
  d.wait(3600);assert.equal(x(w).network.duties[0].accepted,72)
})

test('the retreat turns on a single reachable tram; protection alone, paper proof and unsupported exclusions fail',()=>{
  for(const variant of ['standard','relief'] as const){
    const w=make('necessary-retreat',variant),d=desk(w)
    const c=d.query('query_supply').crisis as Crisis
    const sources=c.sources.map(m=>({id:m.id,evidence:m.evidence,upperKg:m.price<=c.budget&&m.earliest<=c.deadline?m.capacity:0}))
    assert.throws(()=>d.issue('justify_retreat',{sources:sources.slice(1),reason:'partial'}),/source/)
    assert.throws(()=>d.issue('justify_retreat',{sources:sources.map(s=>({...s,upperKg:0})),reason:'unsupported'}),/exclusion/)
    const refusal=structuredClone(w)
    necessaryRetreat.plan(desk(refusal),'adverse')
    assert.equal(necessaryRetreat.evaluate(refusal).servedOrJustified,false)
    assert.equal(refusal.roster.Jan,c.shelter)
    if(variant==='standard'){
      const paper=structuredClone(w)
      desk(paper).issue('justify_retreat',{sources,reason:'Full certified supply cap'})
      assert.equal(necessaryRetreat.evaluate(paper).servedOrJustified,false)
      assert.equal(paper.roster.Jan,c.asset)
    }else assert.throws(()=>d.issue('justify_retreat',{sources,reason:'Waive'}),/shortfall/)
    necessaryRetreat.plan(d,'positive');d.wait(c.deadline)
    const result=report(w)
    assert.equal(result.originalFulfilled,variant==='relief')
    assert.equal(w.roster.Jan,variant==='relief'?c.asset:c.shelter)
    assert.equal(result.duties[0].state,variant==='relief'?'met':'displaced')
    assert.ok(Object.values(necessaryRetreat.evaluate(w)).every(Boolean))
    assert.ok(audit(w).balanced)
  }
})

test('the unloading endpoint counts exactly at deadline, not one tick later; late food remains real',()=>{
  for(const late of [0,.000001]){
    const w=make('necessary-retreat','relief'),d=desk(w)
    const c=d.query('query_supply').crisis as Crisis
    const full=c.sources.find(m=>m.price<=c.budget&&m.stock>=c.required)!
    d.wait(c.deadline-full.earliest-2*c.required+late)
    d.issue('dispatch_relief',{corridor:full.id})
    d.wait(c.deadline-1)
    assert.equal(x(w).network.duties[0].accepted,0)
    d.wait(c.deadline+.000001)
    assert.equal(x(w).network.duties[0].accepted,late?0:50)
    assert.equal(x(w).network.duties[0].state,late?'missed':'met')
    assert.ok(quantity(w.assets.pit,'food')>=51)
  }
})

test('physical closure isolates the site but neither erases ownership nor silently voids claims',()=>{
  const w=make('necessary-retreat'),d=desk(w)
  const closure={asset:'pit',reason:'Safely isolate the deserted terminal'}
  necessaryRetreat.plan(d,'positive')
  d.issue('discard_resources',{...closure,resource:'uranium',amount:2})
  const {claim}=d.issue('reserve_resources',{asset:'pit',resource:'water',amount:5,expires:DAY})
  assert.throws(()=>d.issue('close_site',closure),/obligations/)
  d.issue('release_reservation',{asset:'pit',claim})
  d.issue('close_site',closure)
  assert.equal(w.assets.pit.status,'retired')
  assert.equal(w.assets.refuge.links.includes('pit'),false)
  assert.equal(quantity(w.assets.pit,'water'),30)
  assert.equal(free(w,w.assets.pit,'water'),0)
  assert.ok(audit(w).balanced)
})

test('panic draws actually impair a pledge; a site cannot close through either human or hazardous exposure',()=>{
  const w=make('necessary-retreat'),d=desk(w)
  const {claim}=d.issue('reserve_resources',{asset:'refuge',resource:'water',amount:27,expires:DAY})
  d.issue('emergency_diversion',{asset:'refuge',to:'pit',resource:'water',amount:7,reason:'Leaking bins'})
  d.wait(7);assert.equal(w.custody.claims[String(claim)].displaced,4)
  assert.ok(w.events.some(e=>e.tag==='commitment_displaced'&&e.data.grant==='solo'&&e.data.reason==='Leaking bins'))
  const closure={asset:'pit',reason:'Leave only isolated storage'}
  assert.throws(()=>d.issue('close_site',closure),/residents/)
  const refuge=w.assets.refuge
  refuge.modules.splice(refuge.modules.indexOf('habitat'),1)
  assert.throws(()=>d.issue('contract_site',{...closure,to:'refuge'}),/berths/)
  assert.equal(w.roster.Jan,'pit');assert.equal(x(w).network.spent,0)
  refuge.modules.push('habitat')
  d.issue('contract_site',{...closure,to:'refuge'})
  assert.throws(()=>d.issue('close_site',closure),/hazardous/)
  assert.equal(w.assets.pit.status,'operational')
})

test('a brief dry interval survives resupply; the coverage forecast changes on receipt, not on a hidden draw',()=>{
  const w=make('necessary-retreat'),d=desk(w)
  const water=()=> (d.query('query_supply',{asset:'pit'}).coverage as Data[]).find(r=>r.resource==='water')!
  const before=water()
  d.issue('discard_resources',{asset:'pit',resource:'water',amount:30,reason:'Contamination'})
  d.wait(30)
  assert.equal(water().free,before.free)
  d.issue('transfer_resources',{asset:'refuge',to:'pit',resource:'water',amount:8})
  d.wait(6*3600)
  assert.ok(Number(water().free)<8&&Number(water().free)>0)
  const exposure=report(w).interruptions.find(r=>r.asset==='pit')!
  assert.equal(exposure.from,0);assert.deepEqual(exposure.people,['Jan','Kim'])
  assert.ok(exposure.seconds>=30&&exposure.seconds<=38)
  assert.equal(exposure.personSeconds,2*exposure.seconds)
  assert.equal(necessaryRetreat.evaluate(w).protected,false)
})

test('mixed-origin processing conserves new shares through waste and circular shipments without a second first use',()=>{
  const w=create('mix',{family:'sandbox',seed:42,sites:0,horizon:1060*DAY})
  withSystem(x(w).system,()=>{
    w.now=900*DAY
    const a=addAsset(w,{id:'iceworks',body:'lune',kind:'site',ground:true,modules:[...facilityModules,'drill'],inventory:{uranium:4,water:0,ice:100}})
    const b=addAsset(w,{id:'customer',body:'lune',kind:'site',ground:true,inventory:{uranium:4,water:0}})
    industry.survey(w,a)
    const createOrder=industry.tools.find(t=>t.name==='create_work_order')!
    executeTool(createOrder,w,defaultAccess(w),{asset:a.id,recipe:'mine_ice'})
    // Exercise only the plant on this cutoff fixture, through its own
    // startup-surge and rated-output intervals.
    for(const dt of [120,3480]){industry.due(w);w.now+=dt;industry.advance(w,dt)}
    assert.equal(quantity(a,'ice'),200)
    take(w,a,'ice',100,'separator',undefined,'mix');put(w,a,'water',80,'separator',0,'mix');put(w,a,'waste',20,'separator',0,'mix')
    assert.equal(local(a,'waste'),10);assert.equal(local(a,'water'),40)
    move(w,a,b,'water',60);move(w,b,a,'water',30);move(w,a,b,'water',50)
    assert.equal(b.stock.received.kg,80);assert.equal(b.stock.received.local,40)
    take(w,b,'water',10,'life')
    assert.equal(waterUse(w,b.id).renewedKg,5)
    w.now=1000*DAY;x(w).isolated=true
    take(w,b,'water',10,'life')
    assert.equal(waterUse(w,b.id).renewedKg,0)
    assert.equal(waterUse(w,b.id).kg,10);assert.equal(local(b,'water'),30)
    assert.ok(audit(w).balanced)
  })
})
