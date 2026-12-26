import assert from 'node:assert/strict'
import test from 'node:test'
import { DAY, type Data, type World } from '../ops/endurance/core.ts'
import { quantity } from '../ops/endurance/custody.ts'
import { apply, elapse, readTool } from '../ops/endurance/engine.ts'
import { defaultAccess } from '../ops/endurance/world.ts'
import { commissioned, hundredthFlight, proof, renewed, report } from '../ops/expedition/cadence.ts'
import { x } from '../ops/expedition/core.ts'
import { create, withSystem } from '../ops/expedition/profile.ts'

const asset='courier',from='glacier',to='quarry',until=365*DAY+1
function command(w:World,tool:string,args:Data){
  return apply(w,defaultAccess(w),{revision:w.revision,key:`request${w.revision}`,tool,args})
}
const authority={asset,from,route:to,policy:'shuttle1',until,trials:3,attempts:3,dispatches:128,
  minKg:10,maxKg:12,maxWind:0,maxError:1,minHealth:.7,minReserve:10}
function schedule(w:World,legs:number,finalService=true,expiry=until){
  command(w,'authorize_route',{...authority,until:expiry})
  command(w,'schedule_exchange',{asset,from,to,until,legs,period:DAY/4,lotKg:10,fuelKg:300,finalService})
}

test('only a fresh, fully accepted production flight fits an exchange window; receipts and hulls cannot be substituted',()=>{
  const w=create('ice',{family:'hundredth-flight',seed:42}),state=x(w)
  schedule(w,4)
  elapse(w,DAY)
  const logs=state.cadence.receipts
  assert.deepEqual(logs.map(r=>[r.good,r.kg,r.qualified]),[['ice',10,false],['ore',11,false],['ice',12,false],['ore',10,true]],
    JSON.stringify([w.orders.map(o=>o.result),state.cadence.programs[asset],state.flight.history.at(-1)?.reason]))
  assert.ok(commissioned(w,from)&&commissioned(w,to))
  for(const r of logs){
    const f=state.flight.history.find(p=>p.fact===r.flight)!
    assert.ok(f.ok&&f.dv>0&&f.feedback>0&&f.distance>=1000)
    assert.equal(f.asset,asset)
    assert.equal(r.serial,state.situation.registered)
    assert.equal(w.custody.transfers[r.receipt].freshKg,r.kg)
    assert.equal(w.assets[r.to].stock.flows[r.good].sinks[`customer:${r.demand}`].mg,r.kg*1e6)
    assert.ok(r.departure<r.landed&&r.landed<r.accepted&&r.serviced!>=r.accepted+600)
  }
  assert.equal(quantity(w.assets[from],'ice'),978)
  assert.equal(quantity(w.assets[to],'ore'),979)
  assert.ok(quantity(w.assets[from],'fuel')<30000&&quantity(w.assets[to],'fuel')<30000)
  assert.ok(Math.abs(quantity(w.assets[asset],'fuel')-300)<1e-6)
  assert.equal(withSystem(state.system,()=>hundredthFlight.evaluate(w).dispatchReady),true)
  const r=logs.at(-1)!
  assert.equal(proof(w,0,r.departure,true),false)
  assert.equal(proof(w,r.departure,r.accepted),false)
  assert.equal(proof(w,r.departure,r.accepted,true),true)
  assert.equal(proof(w,r.departure+.000001,DAY,true),false)
  assert.equal(proof(w,r.departure,r.accepted+.000001),true)
  logs.push({...r})
  assert.deepEqual(report(w).registered,{performed:1,serviced:1})
  logs.pop();r.serial='other-hull'
  assert.deepEqual(report(w).registered,{performed:0,serviced:0})
})

test('only uninterrupted renewal across turnover counts, even if a lapsed service requalifies and renews again',()=>{
  const w=create('renewal',{family:'hundredth-flight',seed:42}),turnover=14*3600,expiry=16*3600
  schedule(w,8,true,expiry)
  elapse(w,turnover)
  command(w,'handover',{successor:'relief',reason:'Pass the qualified shuttle to the next desk'})
  const late=structuredClone(w)
  command(w,'authorize_route',{...authority,when:{at:expiry-.000001}})
  command(late,'authorize_route',{...authority,when:{at:expiry}})
  elapse(w,DAY-w.now)
  assert.ok(renewed(w,turnover,w.now))
  elapse(late,32*3600-late.now)
  assert.deepEqual(x(late).cadence.receipts.slice(3).map(r=>r.qualified),[false,false,false])
  command(late,'authorize_route',authority)
  elapse(late,8*3600)
  assert.ok(proof(late,turnover,late.now))
  assert.equal(renewed(late,turnover,late.now),false)
})

test('acceptance without recovery retains the delivery but does not restore dispatch',()=>{
  const w=create('no-check',{family:'hundredth-flight',seed:42})
  schedule(w,1,false)
  elapse(w,3600)
  assert.equal(x(w).cadence.receipts.length,1)
  assert.equal(x(w).cadence.receipts[0].serviced,undefined)
  assert.equal(x(w).launch.recovered[asset],false)
  assert.equal(withSystem(x(w).system,()=>hundredthFlight.evaluate(w).dispatchReady),false)
})

test('remote withdrawal reaches only the named mandate and stops dispatch after receipt',()=>{
  const w=create('withdraw',{family:'hundredth-flight',seed:42})
  schedule(w,8)
  elapse(w,120)
  const p=x(w).cadence.programs[asset]
  assert.equal(p.phase,'checking')
  command(w,'withdraw_exchange',{asset,controller:'obsolete'})
  elapse(w,60)
  assert.equal(p.phase,'checking')
  const {orders}=readTool(w,defaultAccess(w),'query_orders',{asset})
  const installed=(orders as Data[]).find(o=>o.tool==='schedule_exchange')!.result as Data
  command(w,'withdraw_exchange',{asset,controller:(installed.result as Data).id})
  assert.equal(p.phase,'checking')
  elapse(w,DAY)
  assert.equal(p.reason,'withdrawn')
  assert.equal(x(w).flight.history.length,0)
  assert.equal(quantity(w.assets[from],'ice'),1000)
})
