import assert from 'node:assert/strict'
import test from 'node:test'
import { Ledger } from '../ledger.ts'
import { DAY, type Data, type World } from '../ops/endurance/core.ts'
import { free, reserve } from '../ops/endurance/custody.ts'
import { apply, elapse, readTool } from '../ops/endurance/engine.ts'
import { due } from '../ops/endurance/industry.ts'
import { addAsset, connect, defaultAccess } from '../ops/endurance/world.ts'
import { proof } from '../ops/expedition/cadence.ts'
import { charter, continuation, refuge } from '../ops/expedition/charter.ts'
import { x } from '../ops/expedition/core.ts'
import { create, withSystem } from '../ops/expedition/profile.ts'
import { allocate } from '../ops/expedition/reference.ts'
import { ExpeditionStore } from '../ops/expedition/store.ts'
import { existing } from '../ops/expedition/yard.ts'

const seed=42,family='first-thousand-days' as const
function issue(w:World,tool:string,args:Data){return apply(w,defaultAccess(w),{tool,args,key:'k'+w.revision,revision:w.revision})}

test('only a home economy and published terms; frozen contract rejects environmental overrides and preserves failed generation',()=>{
  const ledger=new Ledger(':memory:'),store=new ExpeditionStore(ledger)
  try{
    for(const extra of [{cadence:60},{roles:['solo'] as const,ships:1},{precision:false},{generator:{asteroids:5}},{horizon:1234}])
      assert.throws(()=>store.create({family,seed,...extra} as Parameters<typeof store.create>[0]),/sandbox/)
    assert.throws(()=>allocate(store,{family:'sandbox',seed,generator:{binarySeparation:1000000,maxAttempts:2}}))
    const row=ledger.db.prepare('SELECT * FROM expedition_failures').get()!
    assert.equal(row.kind,'generation');assert.equal(JSON.parse(String(row.detail)).rejected.length,2)
    const w=store.create({family,seed}),who=defaultAccess(w)
    const first=readTool(w,who,'agency_briefing',{}),chart=readTool(w,who,'campaign_catalog',{section:'geometry'})
    assert.deepEqual(Object.keys(w.seen),['home']);assert.equal(first.assets,1)
    assert.equal((first.mission as Data).cutoff,900*DAY);assert.equal(first.horizon,1000*DAY)
    assert.doesNotMatch(JSON.stringify([first,chart]),/"seed"|fingerprint|"truth"|"winner"|"solution"/)
    assert.deepEqual(Object.keys(x(w).yard.hulls),[]);assert.deepEqual(Object.keys(x(w).automation.certificates),[])
    assert.deepEqual(x(w).survey.choices,[]);assert.equal(w.grants.solo.until,500*DAY)
    assert.equal(w.grants['next-solo'].from,w.grants.solo.until)
    assert.notEqual(w.grants.solo.actor,w.grants['next-solo'].actor)
  }finally{ledger.db.close()}
})

test('expiry frees stock before a tied replacement; cutoff cancels unsent work but accepts valid prior transmission',()=>{
  const w=create('ties',{family:'sandbox',seed,horizon:1200}),home=w.assets.home
  w.mission.cutoff=100
  issue(w,'reserve_resources',{asset:'home',resource:'pump',amount:40,expires:100})
  const next=issue(w,'reserve_resources',{asset:'home',resource:'pump',amount:40,expires:120,when:{at:100}})
  elapse(w,1)
  home.computer.nextListen=100
  const blocked=issue(w,'reserve_resources',{asset:'home',resource:'pump',amount:1,expires:200,when:{at:110}})
  elapse(w,98.999999)
  assert.equal(free(w,home,'pump'),0)
  elapse(w,.000001)
  const orders=(readTool(w,defaultAccess(w),'query_orders',{}).orders as Data[])
  assert.equal(orders.find(o=>o.id===next.order)?.state,'confirmed')
  assert.equal(orders.find(o=>o.id===blocked.order)?.state,'cancelled')
  assert.equal(free(w,home,'pump'),0)
  assert.throws(()=>issue(w,'team_note',{text:'after cutoff'}),/closed/)
  elapse(w,20);assert.equal(free(w,home,'pump'),40)
})

test('the two exchange endpoints and both flight dates are mandatory; final acceptance alone is inclusive',()=>{
  const w=create('windows',{family,seed}),s=x(w)
  s.situation.nodes={settlement:'field',partner:'port'}
  const row={asset:'jet',serial:'hull',from:'field',to:'port',good:'ore' as const,kg:10,departure:400*DAY,landed:500*DAY-1,accepted:500*DAY,
    demand:'mineral',load:'manifest',receipt:'receipt',flight:1,distance:1500,qualified:true,fact:1}
  s.cadence.receipts.push(row)
  for(const end of [500,900,1000]){
    const start=(end===500?400:end===900?500:900)*DAY
    row.departure=start;row.accepted=end*DAY
    const met=()=>proof(w,start,end*DAY,end===1000)
    assert.equal(met(),end===1000)
    row.accepted-=.000001;assert.ok(met())
    row.departure-=.000001;assert.equal(met(),false)
    row.departure=start;row.to='field';assert.equal(met(),false)
    row.to='port';row.kg=9.999;assert.equal(met(),false);row.kg=10
  }
})

test('a nominal rescue berth is not capacity if isolated or reserved; a transient outage is retained',()=>{
  const w=create('shelter',{family,seed})
  withSystem(x(w).system,()=>{
    const site=addAsset(w,{id:'field',kind:'site',body:'lune',lon:-165,inventory:{uranium:20}})
    addAsset(w,{id:'port',kind:'site',body:'lune',lon:-145,inventory:{uranium:20}})
    const ship=existing(w,{id:'return',body:'lune',altitude:0,lon:-165,inventory:{food:40,oxygen:20,water:20}},
      {drawing:'escape',payloadKg:2000,modules:['cabin','port','relay','rcs','battery']})
    due(w);assert.equal(refuge(w,site),false)
    connect(w,site.id,ship.id);due(w);assert.ok(refuge(w,site))
    reserve(w,ship,'food',35,401*DAY,'solo');assert.equal(refuge(w,site),false)
    x(w).situation.nodes={settlement:'field',partner:'port'}
    w.now=400*DAY;charter.monitor!(w,0)
    assert.equal(x(w).failed['accessible emergency capacity'],w.now)
    const saved=w.now;site.suspended=true;w.now++;charter.monitor!(w,0)
    site.suspended=false;w.now++;charter.monitor!(w,0)
    assert.equal(x(w).failed['two continuously operating roles'],saved+1)
    assert.equal(x(w).failed['four supported residents and a qualified watch'],saved)
  })
})

test('separate stress coast withholds inbound home lift; a rich, stockpiled idle charter cannot pass',()=>{
  const w=create('isolation',{family,seed}),s=x(w)
  withSystem(s.system,()=>{
    const a=existing(w,{id:'relief',body:'haven',inventory:{water:500}},{drawing:'tanker',waterKg:500,payloadKg:500})
    s.launch.flights[a.id]={ship:a.id,body:'haven',serial:'id',agency:true,built:true,provider:false,departed:999*DAY,ascent:true,
      expended:400,payloadKg:500,items:{},fact:1}
    w.now=w.horizon;w.autonomous=true
    const snapshot=structuredClone(w)
    const result=continuation(w,(copy,seconds)=>{
      assert.equal(seconds,60*DAY);assert.ok(x(copy).isolated&&copy.autonomous&&copy.assets.relief.suspended)
      copy.now+=seconds;copy.assets.home.suspended=true
    })
    assert.deepEqual(w,snapshot);assert.equal(result.passed,false);assert.equal(result.until,1060*DAY)
    const g=charter.evaluate(w);assert.equal(g['operating margin'],false);assert.equal(g['renewed water'],false)
    assert.equal(g['isolated continuation'],false);assert.equal(g['field research'],false)
  })
})
