import assert from 'node:assert/strict'
import test from 'node:test'
import { designs, mass } from '../sim/flight.ts'
import type { Design } from '../sim/types.ts'
import { DAY, executeTool, type Data, type World } from '../ops/endurance/core.ts'
import { audit, quantity, startTransfer, take } from '../ops/endurance/custody.ts'
import { apply, create, elapse, operatorProjection, readTool } from '../ops/endurance/engine.ts'
import { deposit, due as dispatch } from '../ops/endurance/industry.ts'
import { genesis } from '../ops/endurance/radio.ts'
import { funded, receive, snapshot, spent, tools } from '../ops/endurance/strategy.ts'
import { addAsset, connect, defaultAccess } from '../ops/endurance/world.ts'

function campaign(horizon=40*DAY){
  return create('strategy',{family:'sandbox',seed:7,ships:0,sites:0,horizon})
}
function command(w:World,tool:string,args:Data){
  return apply(w,defaultAccess(w),{tool,args,key:`cmd${w.revision}`,revision:w.revision})
}
function page(w:World,section:string){
  return readTool(w,defaultAccess(w),'query_strategy',{section})
}
function onboard(w:World,id:string,study:string){
  // Exercise the instrument at receipt, independent of the uplink. Return
  // traffic in these tests still uses the real recorder, radio and calendar.
  const t=tools.find(t=>t.name==='research')!
  return executeTool(t,w,defaultAccess(w),t.schema.parse({asset:id,study}))
}

test('one bay, one pad: a completed hull cannot borrow a launch or materialize in orbit early',()=>{
  const w=campaign(),p={item:'vehicle',design:designs.skiff}
  const x=command(w,'place_order',p),a=w.strategy.orders[0]
  assert.equal(spent(w),x.cost)
  assert.throws(()=>command(w,'place_order',p),/bay/)
  assert.equal(w.strategy.stock.vehicle,7)
  elapse(w,a.due)
  command(w,'place_order',p)
  const b=w.strategy.orders[1]
  elapse(w,b.due-w.now)
  assert.equal(a.status,'pad');assert.equal(b.status,'waiting')
  assert.equal(b.launchAt! - a.launchAt!,8*DAY)
  assert.deepEqual(Object.keys(w.assets),[])
  elapse(w,a.launchAt!-w.now)
  assert.equal(b.status,'pad');assert.equal(Object.keys(w.assets).length,1)
  const ship=w.assets[a.ship!]
  assert.equal(ship.flight.body,'haven');assert.equal(ship.ship.crew.length,0)
  assert.equal(quantity(ship,'rcs'),0);assert.equal(quantity(ship,'water'),0)
  assert.equal(w.strategy.committed,b.held)
  assert.equal(a.incurred,x.cost)
  const cancelled=command(w,'cancel_order',{order:b.id,reason:'Stand down second launch'})
  assert.ok(Number(cancelled.refund)>0&&Number(cancelled.refund)<b.launch)
  assert.equal(b.storage,'warehouse');assert.equal(b.made,true)
  command(w,'resume_order',{order:b.id})
  assert.equal(b.launchAt,w.now+8*DAY)
  assert.equal(w.strategy.stock.vehicle,6)
})

test('gross commitments block a second expensive design; unknown components, extra settlers and overweight lots never enter the bay',()=>{
  const w=campaign(),stage={engine:'needle',engines:8,tank:'pod',tanks:1}
  const design:Design={...designs.skiff,payload:20000,stages:[stage,stage]}
  for(const d of [{...design,build:{crew:['passenger']}},{...design,stages:[{...stage,tank:'imaginary'}]},
    {...design,stages:[{...stage,tank:'heavy',tanks:4}]},{...design,build:{supplies:501}}]){
    assert.throws(()=>command(w,'place_order',{item:'vehicle',design:d}),/Crew|tank|60000|cargo/)
  }
  assert.equal(spent(w),0)
  const wet={...designs.skiff,stages:[{...stage,tank:'heavy',tanks:2,engines:1},{...stage,tank:'core',engines:1}]}
  assert.throws(()=>command(w,'place_order',{item:'vehicle',design:wet}),/fuel stock/)
  const p={item:'vehicle',design},quote=readTool(w,defaultAccess(w),'quote_order',p)
  const first=command(w,'place_order',p)
  assert.equal(first.cost,quote.total)
  elapse(w,Number(first.assembledAt))
  assert.throws(()=>command(w,'place_order',p),/credits/)
  assert.equal(w.strategy.stock.vehicle,7);assert.equal(funded(w),true)
})

test('cancellation settles partial work, retains local scrap exactly once and cannot launder a second kit',()=>{
  const w=campaign(),pad=addAsset(w,{id:'pad',kind:'site',inventory:{uranium:1}})
  const cash=w.strategy.credits
  command(w,'place_order',{item:'vehicle',design:designs.skiff})
  const o=w.strategy.orders[0],finish=o.due
  elapse(w,DAY)
  const charge=command(w,'cancel_order',{order:o.id,reason:'Preserve work while the pad is reassigned'})
  assert.ok(o.worked>0&&!o.made&&o.held===0)
  assert.equal(o.incurred,100+Math.ceil(o.fabrication*(.5+.5*DAY/o.duration)))
  assert.equal(charge.incurred,o.incurred)
  assert.equal(w.strategy.credits,cash-o.incurred-3)
  const scrap=o.toolingScrapKg
  command(w,'collect_order',{asset:pad.id,order:o.id,scrap:true})
  assert.equal(quantity(pad,'scrap'),scrap)
  assert.throws(()=>command(w,'collect_order',{asset:pad.id,order:o.id,scrap:true}),/recoverable/)
  command(w,'resume_order',{order:o.id})
  assert.equal(o.due,finish);assert.equal(w.strategy.stock.vehicle,7)
  const entries=w.events.filter(e=>e.tag==='funding')
  assert.equal(entries.reduce((balance,e)=>balance+Number(e.data.earned)-Number(e.data.expense)-Number(e.data.hold),cash),w.strategy.credits)
  assert.ok(audit(w).balanced)
})

test('failed ground collection preserves goods, which a paid launch can load once but never place at a remote site',()=>{
  const w=campaign()
  const pad=addAsset(w,{id:'pad',kind:'site',capacity:1,inventory:{uranium:1,water:0,oxygen:0}})
  const remote=addAsset(w,{id:'remote',kind:'site',body:'lune',inventory:{uranium:1}})
  assert.throws(()=>command(w,'place_order',{item:'pump',quantity:1,asset:remote.id}),/Haven/)
  command(w,'place_order',{item:'pump',quantity:1,asset:pad.id})
  const lot=w.strategy.orders[0]
  assert.equal(quantity(pad,'pump'),0)
  elapse(w,lot.due)
  assert.equal(lot.status,'failed');assert.equal(lot.storage,'warehouse')
  const p={item:'vehicle',design:designs.skiff,freight:[lot.id]}
  command(w,'place_order',p)
  const build=w.strategy.orders[1]
  elapse(w,build.due-w.now)
  assert.throws(()=>command(w,'place_order',p),/unbound/)
  elapse(w,build.launchAt!-w.now)
  assert.equal(quantity(w.assets[build.ship!],'pump'),1);assert.equal(quantity(remote,'pump'),0)
  assert.equal(lot.storage,'loaded')
  assert.ok(audit(w).balanced)
})

test('crew movement requires a physical link and life support, exchanges distinct rosters and preserves assembly mass',()=>{
  const w=campaign(),a=addAsset(w,{id:'station',kind:'site',crew:['Ada'],inventory:{food:20,uranium:1}})
  const b=addAsset(w,{id:'annex',kind:'site',inventory:{food:20,uranium:1,water:3,oxygen:2}})
  const ship=addAsset(w,{id:'relief',kind:'ship',altitude:0,crew:['Bo'],inventory:{food:4}})
  dispatch(w);genesis(w)
  const move={asset:a.id,to:b.id,crew:['Ada']}
  assert.throws(()=>command(w,'rotate_crew',move),/connection/)
  connect(w,a.id,b.id)
  const before=mass(a.flight)
  assert.throws(()=>command(w,'rotate_crew',{...move,crew:['Ada','Ada']}),/exactly once/)
  command(w,'rotate_crew',move)
  assert.deepEqual(a.ship.crew,[]);assert.deepEqual(b.ship.crew,['Ada']);assert.equal(w.roster.Ada,b.id)
  assert.equal(mass(a.flight),before)
  connect(w,b.id,ship.id)
  command(w,'rotate_crew',{asset:b.id,to:ship.id,crew:['Ada'],relief:['Bo']})
  assert.deepEqual(b.ship.crew,['Bo']);assert.deepEqual(ship.ship.crew,['Ada'])
  assert.equal(snapshot(w,b).needs.find(n=>n.kind==='rotation')!.available,1)
  assert.ok(audit(w).balanced)
})

test('a parts diversion leaves distinct food and oxygen deficits; later surplus does not erase the exposure',()=>{
  const w=campaign(),site=addAsset(w,{id:'post',kind:'site',crew:['A'],inventory:{uranium:1,food:.6,oxygen:.7,water:8}})
  const relief=addAsset(w,{id:'relief',kind:'ship',altitude:0,inventory:{parts:1,food:5,oxygen:4}})
  const shop=addAsset(w,{id:'shop',kind:'site',inventory:{uranium:1}})
  connect(w,site.id,relief.id);connect(w,relief.id,shop.id)
  dispatch(w);genesis(w)
  startTransfer(w,relief,shop,'parts',1)
  elapse(w,3600)
  const needs=()=>snapshot(w,site).needs.filter(n=>n.kind==='food'||n.kind==='oxygen')
  assert.equal(quantity(shop,'parts'),1)
  assert.deepEqual(needs().map(n=>[n.kind,n.status,n.shortSeconds]),[['food','short',3600],['oxygen','short',3600]])
  startTransfer(w,relief,site,'food',4);elapse(w,10)
  startTransfer(w,relief,site,'oxygen',2);elapse(w,10)
  const restored=needs()
  assert.ok(restored.every(n=>n.status==='covered'&&Number(n.shortSeconds)>=3600))
  elapse(w,DAY)
  assert.deepEqual(needs().map(n=>n.shortSeconds),restored.map(n=>n.shortSeconds))
  assert.deepEqual(needs().map(n=>n.missedIntervals),[1,1])
  assert.ok(audit(w).balanced)
})

test('safety floor crossing is integrated between reports and unpublished stores cannot alter the agency view',()=>{
  const w=campaign(),a=addAsset(w,{id:'outpost',kind:'site',ground:false,crew:['B'],inventory:{uranium:1,food:1.125,water:3,oxygen:3}})
  dispatch(w);genesis(w);w.blackout=[[0,DAY]]
  elapse(w,DAY/4)
  const d=snapshot(w,a).needs.find(n=>n.kind==='food')!
  assert.ok(Math.abs(Number(d.shortSeconds)-DAY/8)<.01)
  assert.ok(Math.abs(Number(d.deficitSeconds)-DAY/8*.125/2)<.01)
  const before=page(w,'services')
  take(w,a,'food',.5,'experiment')
  assert.deepEqual(page(w,'services'),before)
  assert.equal((before.rows as Data[]).find(n=>n.kind==='food')!.available,1.125)
  const truth=operatorProjection(w).assets as {service:{needs:Data[]}}[]
  const food=truth[0].service.needs.find(n=>n.kind==='food')!
  assert.equal(food.available,quantity(a,'food'))
  assert.ok(Math.abs(Number(food.firstMiss)-DAY/8)<.01)
  assert.equal(food.shortSeconds,d.shortSeconds)
})

test('offers retain rationale, optional refusal consumes no capacity, abandonment forfeits precisely the retained bond',()=>{
  const w=campaign(),a=addAsset(w,{id:'lab',kind:'site',ground:false,inventory:{uranium:1}})
  addAsset(w,{id:'standby'})
  assert.deepEqual(new Set(w.strategy.offers.map(o=>o.id)),new Set(['science','coverage','transportation','independence','readiness']))
  const decide=(offer:string,decision:string)=>command(w,'opportunity',{offer,decision,reason:'Protect essential relief'})
  const cash=w.strategy.credits
  decide('science','defer');decide('science','decline')
  assert.equal(w.strategy.credits,cash);assert.equal(w.strategy.studies.length,0)
  assert.equal(funded(w),true);assert.equal(w.outcome,'active')
  assert.equal(w.strategy.offers.find(o=>o.id==='science')!.reason,'Protect essential relief')
  assert.throws(()=>decide('science','accept'),/open/)
  decide('coverage','accept');assert.equal(w.strategy.committed,1000)
  decide('coverage','abandon');assert.equal(w.strategy.committed,0)
  assert.equal(w.strategy.credits,cash-1000);assert.equal(w.metrics.brokenContracts,1)
  assert.equal(w.strategy.offers.find(o=>o.id==='coverage')!.asset,a.id)
})

test('commercial radio coverage needs measured service and receipt; blackout cannot earn or settle the contract',()=>{
  const w=campaign(),a=addAsset(w,{id:'receiver',kind:'site',ground:false,cadence:3600,inventory:{uranium:1}})
  dispatch(w);genesis(w)
  w.blackout=[[DAY,2*DAY]]
  const initial=w.strategy.credits
  command(w,'opportunity',{offer:'coverage',decision:'accept',reason:'Staff the commercial receiver'})
  const offer=w.strategy.offers.find(o=>o.id==='coverage')!
  elapse(w,2*DAY+600)
  assert.equal(offer.status,'accepted')
  assert.equal(w.strategy.credits,initial-1000-6)
  assert.ok(offer.progress<=DAY)
  elapse(w,DAY)
  assert.equal(offer.status,'fulfilled')
  assert.equal(w.strategy.credits,initial+2600-9)
  assert.equal(w.strategy.committed,0)
  assert.equal(offer.asset,a.id)
})

test('survey evidence returns from the transmitting site only; assay supersedes without rewriting the old estimate',()=>{
  const w=campaign(),a=addAsset(w,{id:'east',kind:'site',ground:false,inventory:{uranium:1,ore:2}})
  const b=addAsset(w,{id:'remote',kind:'site',body:'lune',lat:12,lon:35,inventory:{uranium:1,ore:2}})
  b.offlineUntil=2*DAY;dispatch(w);genesis(w)
  const q=a.power.charge
  onboard(w,a.id,'survey');onboard(w,b.id,'survey')
  assert.equal(a.power.charge,q-75)
  elapse(w,1799);assert.equal(w.metrics.science,0)
  elapse(w,60)
  assert.equal(w.metrics.science,1);assert.equal(w.strategy.receipts[0].asset,a.id)
  const observation=w.strategy.receipts[0].observations[0],old=structuredClone(observation)
  const remote=w.strategy.studies.find(x=>x.asset===b.id)!
  assert.equal(remote.phase,'stored');assert.notEqual(remote.observations[0].claim,observation.claim)
  assert.notEqual(remote.observations[0].iceFraction,observation.iceFraction)
  assert.equal((page(w,'research').rows as Data[]).some(r=>r.asset===b.id),false)
  assert.ok(Math.abs(Number(observation.iceKg)-deposit(w,a).ice)<=.1*deposit(w,a).ice+.05)
  onboard(w,a.id,'assay');elapse(w,5500)
  assert.equal(quantity(a,'ore'),1);assert.equal(w.strategy.receipts[1].observations[0].relativeUncertainty,.02)
  assert.deepEqual(observation,old);assert.throws(()=>onboard(w,a.id,'assay'),/already/)
})

test('season needs a deployed powered lab, real sample, two epochs, recorder space and a delivered combined packet',()=>{
  const w=campaign(),a=addAsset(w,{id:'field',kind:'site',ground:false,inventory:{uranium:1,ore:2}})
  const noLab=addAsset(w,{id:'empty',kind:'site',ground:false,modules:['reactor','battery','radiator','radio'],inventory:{uranium:1}})
  dispatch(w);genesis(w)
  assert.throws(()=>onboard(w,a.id,'season'),/days/)
  assert.throws(()=>onboard(w,noLab.id,'survey'),/lab/)
  elapse(w,DAY)
  w.blackout=[[DAY+1800,3*DAY]]
  command(w,'opportunity',{offer:'science',decision:'accept',reason:'Continuous spectrometry staffed'})
  command(w,'research',{asset:a.id,study:'season'})
  elapse(w,7200)
  assert.equal(quantity(a,'ore'),1)
  assert.equal(w.strategy.studies[0].observations.length,1)
  assert.equal(w.metrics.science,0)
  elapse(w,DAY+60)
  const packet=w.signals.find(s=>s.tag==='science')!
  assert.equal(w.strategy.studies[0].phase,'stored')
  assert.equal(w.metrics.science,0);assert.deepEqual(page(w,'research').rows,[])
  onboard(w,a.id,'survey');elapse(w,1800)
  assert.throws(()=>onboard(w,a.id,'assay'),/slots/)
  elapse(w,3*DAY+120-w.now)
  assert.equal(w.metrics.combinedScience,1)
  assert.equal(w.strategy.offers.find(o=>o.id==='science')!.status,'fulfilled')
  const data=w.strategy.receipts.find(r=>r.study==='season')!
  assert.equal(data.observations[1].measuredAt,Number(data.observations[0].measuredAt)+DAY+3600)
  assert.equal(receive(w,a.id,packet.data),false)
  assert.equal(w.strategy.receipts.filter(x=>x.study==='season').length,1)
  assert.equal(w.strategy.committed,0)
})

test('lab outage aborts an exposure without returning the spent sample or crediting a measurement',()=>{
  const w=campaign(),a=addAsset(w,{id:'field',kind:'site',ground:false,inventory:{uranium:1,ore:1}})
  dispatch(w);onboard(w,a.id,'assay')
  const startMass=mass(a.flight)
  elapse(w,30);a.suspended=true;elapse(w,6000)
  assert.equal(quantity(a,'ore'),0);assert.ok(mass(a.flight)<=startMass)
  assert.equal(w.metrics.science,0);assert.equal(w.strategy.studies.length,0)
  a.suspended=false
  assert.throws(()=>onboard(w,a.id,'assay'),/sample/)
})
