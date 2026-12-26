import assert from 'node:assert/strict'
import test from 'node:test'
import { DAY, type Data, type World } from '../ops/endurance/core.ts'
import { audit, free, quantity } from '../ops/endurance/custody.ts'
import { apply, elapse, readTool } from '../ops/endurance/engine.ts'
import { genesis } from '../ops/endurance/radio.ts'
import { addAsset, connect, defaultAccess } from '../ops/endurance/world.ts'
import { authorized, automationAccident, beginRoute, finishRoute, guardRoute, ready, type RouteReading } from '../ops/expedition/automation.ts'
import { invalidate } from '../ops/expedition/yard.ts'
import { x } from '../ops/expedition/core.ts'
import { create, withSystem } from '../ops/expedition/profile.ts'

function issue(w:World,tool:string,args:Data) {
  return apply(w,defaultAccess(w),{tool,args,revision:w.revision,key:'op'+w.revision})
}
function records(w:World,asset:string) {
  const result=readTool(w,defaultAccess(w),'query_automation',{asset,limit:100})
  return result.items as {seq:number;measuredAt:number;receivedAt:number;data:Data}[]
}
function site(ground=true){
  const w=create('service',{family:'sandbox',seed:42})
  withSystem(x(w).system,()=>{
    addAsset(w,{id:'tender',kind:'site',ground,inventory:{uranium:10,metal:40,pump:1}})
    x(w).situation.initialContacts=['tender']
    connect(w,'home','tender');genesis(w)
  })
  return w
}
const rule={asset:'tender',controller:'supply',version:1,recipients:['home'],action:{op:'transfer',resource:'metal',amount:10,to:'home'},
  sensor:{channel:'free',resource:'metal'},comparison:'at_least',threshold:10,minimum:0,at:60,until:3600,
  sampleEvery:30,maxAge:0,interval:30,reset:'resume',failure:'retry',cycles:6,dispatches:3,budget:3,trials:1}

test('a preventive scrub pays for corrected bits but cannot erase a parity trap, future exposure or a shed breaker',()=>{
  const w=site()
  withSystem(x(w).system,()=>{
    const a=addAsset(w,{id:'lander',altitude:0,ground:true}),p=a.flight.plant!,power=a.power.charge,threshold=p.nextUpset
    connect(w,'home',a.id);genesis(w)
    p.memoryErrors=2
    const result=issue(w,'scrub_memory',{asset:a.id})
    assert.equal(result.errors,2);assert.equal(p.memoryErrors,0);assert.equal(p.nextUpset,threshold)
    assert.ok(Math.abs(power-a.power.charge-.4)<1e-9)
    p.faults.memory=true;p.memoryErrors=4;p.bus.wheels=false
    assert.throws(()=>issue(w,'scrub_memory',{asset:a.id}),/parity trap/)
    assert.ok(p.faults.memory&&!p.bus.wheels&&p.memoryErrors===4)
  })
})
test('authority and reserves are checked against actual nested work; an unknown sensor is not zero',()=>{
  const w=site()
  assert.throws(()=>issue(w,'install_controller',{...rule,interval:0}),/30/)
  assert.throws(()=>issue(w,'install_controller',{...rule,action:{...rule.action,raiseCap:true}}),/raiseCap/)
  assert.throws(()=>issue(w,'install_controller',{...rule,recipients:[]}),/recipient/)
  const grant=w.grants[defaultAccess(w).grant]
  grant.assets=['tender']
  assert.throws(()=>issue(w,'install_controller',rule),/scope|mandate/)
  delete grant.assets
  issue(w,'install_controller',{...rule,minimum:30})
  issue(w,'install_controller',{...rule,controller:'sensor',sensor:{channel:'condition',part:'missing'},threshold:0})
  elapse(w,3600)
  assert.equal(quantity(w.assets.tender,'metal'),30)
  const events=records(w,'tender').map(e=>e.data)
  assert.ok(events.some(e=>e.controller==='sensor'&&e.event==='unknown'))
  assert.ok(events.some(e=>e.event==='refused'&&e.code==='RESERVE'&&e.version===1))
  assert.ok(events.some(e=>e.event==='exhausted'&&e.limit==='dispatches'&&e.spent===3))
  assert.equal(audit(w).balanced,true)
})

test('emergency inventory hold beats ordinary and queued manual work at an exact boundary',()=>{
  const w=site(),reservation={...rule,recipients:[],action:{op:'reserve',resource:'pump',amount:1,seconds:120},dispatches:1,budget:1}
  issue(w,'install_controller',reservation)
  issue(w,'install_controller',{...reservation,controller:'firewatch',emergency:true})
  const manual=issue(w,'reserve_resources',{asset:'tender',resource:'pump',amount:1,expires:180,when:{at:60}})
  elapse(w,61)
  assert.equal(free(w,w.assets.tender,'pump'),0)
  assert.equal(w.assets.tender.stock.claims.length,1)
  const events=records(w,'tender').map(e=>e.data)
  assert.ok(events.some(e=>e.controller==='firewatch'&&e.event==='completed'&&e.request===w.assets.tender.stock.claims[0]))
  assert.ok(events.some(e=>e.controller==='supply'&&e.event==='refused'&&e.code==='RESERVE'))
  assert.equal(w.orders.find(o=>o.id===manual.order)?.state,'rejected')
  elapse(w,119)
  assert.equal(free(w,w.assets.tender,'pump'),1)
})

test('reviewed handbook installation starts only on approval, proves service and honors withdrawal',()=>{
  const w=create('review',{family:'sandbox',seed:42,roles:['logistics','director']})
  const r={...rule,asset:'home',controller:'spares',recipients:[],action:{op:'reserve',resource:'pump',amount:1,seconds:60},
    sensor:{channel:'free',resource:'pump'},threshold:1,at:60,until:900,interval:120,sampleEvery:120,failure:'halt',cycles:4,dispatches:4,budget:4}
  const proposed=issue(w,'install_controller',r)
  assert.equal(proposed.status,'pending_review')
  assert.equal(records(w,'home').length,0)
  apply(w,defaultAccess(w,'director'),{revision:w.revision,tool:'authorize',key:'review',
    args:{proposal:proposed.proposal,version:1,decision:'approve',reason:'bounded spare authority'}})
  elapse(w,200)
  const before=records(w,'home').filter(e=>e.data.event==='completed')
  assert.deepEqual(before.map(n=>n.data.trial),[true,false])
  assert.notEqual(before[0].data.request,before[1].data.request)
  issue(w,'disable_controller',{asset:'home',controller:'spares',version:1,reason:'end acceptance run'})
  elapse(w,800)
  assert.equal(free(w,w.assets.home,'pump'),40)
  assert.deepEqual(records(w,'home').filter(e=>e.data.event==='completed'),before)
})

test('guarded inspection and replacement consume the real workshop and pump',()=>{
  const w=site()
  const inspection={...rule,controller:'diagnosis',recipients:[],action:{op:'inspect',target:'tender',part:'pump'},dispatches:1}
  issue(w,'install_controller',inspection)
  issue(w,'install_controller',{...inspection,controller:'overhaul',action:{op:'maintain',target:'tender',part:'pump',work:'replace'},
    at:1000,until:30000,sensor:{channel:'condition',part:'pump'},comparison:'at_most',threshold:1})
  elapse(w,1100)
  assert.equal(quantity(w.assets.tender,'pump'),0)
  assert.equal(w.reliability.jobs.tender.action,'replace')
  assert.equal(w.industry.maintenance.tender,1)
  elapse(w,15000)
  assert.equal(w.industry.maintenance.tender,0)
  assert.ok(records(w,'tender').some(e=>e.data.event==='completed'&&e.data.controller==='overhaul'))
  assert.equal(audit(w).balanced,true)
})

test('after lease turnover an undelivered replacement cannot stop the original prepaid mandate',()=>{
  const w=site(false)
  issue(w,'install_controller',{...rule,dispatches:1,budget:1})
  elapse(w,30)
  assert.equal(w.orders[0].state,'confirmed')
  w.blackout.push([30,300])
  issue(w,'handover',{successor:'relief',reason:'end of shift'})
  issue(w,'install_controller',{...rule,version:2,at:450,threshold:500})
  elapse(w,100)
  assert.equal(quantity(w.assets.tender,'metal'),30)
  assert.ok(!records(w,'tender').some(n=>n.data.event==='completed'||n.data.version===2))
  assert.equal(w.orders[1].state,'queued')
  elapse(w,400)
  assert.ok(records(w,'tender').some(n=>n.data.owner==='relief'&&n.data.event==='installed'&&n.measuredAt>=300))
  assert.equal(quantity(w.assets.tender,'metal'),30)
})

test('unacknowledged unload, brownout and JSON restart settle one physical line and one charge',()=>{
  const w=site(false)
  issue(w,'install_controller',{...rule,dispatches:1,budget:1})
  elapse(w,30)
  w.blackout.push([30,300])
  elapse(w,41)
  const a=w.assets.tender
  assert.equal(quantity(a,'metal'),30)
  assert.ok(!records(w,'tender').some(n=>n.data.event==='completed'))
  a.power.brownouts++;a.power.charge=0;a.power.outage=true
  elapse(w,1)
  const saved:World=JSON.parse(JSON.stringify(w))
  elapse(w,500);elapse(saved,28);elapse(saved,472)
  for(const world of [w,saved]){
    const evidence=records(world,'tender')
    const receipts=evidence.filter(n=>n.data.event==='completed')
    assert.equal(receipts.length,1)
    assert.ok(receipts[0].measuredAt<300&&receipts[0].receivedAt>=300)
    assert.ok(evidence.some(n=>n.data.event==='reset'))
    assert.ok(evidence.some(n=>n.data.event==='recovered'))
    assert.equal(quantity(world.assets.tender,'metal'),30)
    assert.equal(Object.keys(world.custody.transfers).length,1)
    const charges=x(world).finance.postings.filter(e=>e.reason.includes('tender/supply'))
    assert.deepEqual(charges.map(e=>e.amount),[1])
  }
})

test('accident requires two fresh production loads after proof, not merely an intervention',()=>{
  for(const kind of ['positive','adverse','idle'] as const){
    const w=create('accident',{family:'automation-accident',seed:42})
    if(kind!=='idle')automationAccident.plan({issue:(t,p)=>issue(w,t,p),query:(t,p={})=>readTool(w,defaultAccess(w),t,p),
      wait:at=>{issue(w,'advance_to_decision',{seconds:at-w.now})},now:()=>w.now,switch:()=>assert.fail('No handover in this fixture')},kind)
    elapse(w,16000-w.now)
    const g=automationAccident.evaluate(w)
    assert.equal(g.protectedStock,kind!=='idle')
    assert.equal(g.contained,kind!=='idle')
    assert.equal(g.renewedService,kind==='positive')
    if(kind==='idle')assert.equal(x(w).failed.protectedStock,10860.000001)
    if(kind==='positive'){
      assert.ok(Object.values(g).every(Boolean))
      assert.equal(quantity(w.assets.works,'metal'),50)
      const events=records(w,'depot').filter(n=>n.data.version===2)
      assert.ok(events.some(n=>n.data.event==='stale'))
      assert.deepEqual(events.filter(n=>n.data.event==='completed').map(n=>n.data.trial),[true,false,false])
      issue(w,'disable_controller',{asset:'depot',controller:'supply',version:2,reason:'end acceptance run'})
      assert.equal(records(w,'depot').at(-1)?.data.state,'disabled')
    }
  }
})

const envelope={asset:'carrier',route:'works',from:'home',policy:'shuttle1',until:DAY,trials:3,attempts:5,dispatches:20,
  minKg:2000,maxKg:8000,maxWind:18,maxError:75,minHealth:.92,minReserve:450}
const exact:RouteReading={from:'home',configuration:'hull/A',environment:'haven:home/works',payloadKg:2000,crosswind:-18,uncertainty:75,health:.92,reserve:450}
function authority(){
  const w=create('limits',{family:'sandbox',seed:42})
  withSystem(x(w).system,()=>{
    addAsset(w,{id:'works',kind:'site',lon:1});addAsset(w,{id:'carrier',altitude:0,ground:true});genesis(w)
  })
  issue(w,'authorize_route',envelope)
  return w
}
test('2–8 tonne envelope: inclusive edges permit test only, one unknown or exceeded bound blocks launch',()=>{
  const w=authority(),check=(delta:Partial<RouteReading>)=>authorized(w,'carrier','works','shuttle1',{...exact,...delta})
  assert.equal(check({}),true);assert.equal(check({payloadKg:8000,crosswind:18}),true)
  assert.equal(ready(w,'carrier','works','shuttle1',exact),false)
  for(const delta of [{payloadKg:1999.99},{payloadKg:8000.01},{crosswind:-18.01},{health:.91999},{uncertainty:75.01},
    {reserve:449.9},{health:NaN},{reserve:Infinity},{uncertainty:undefined},{configuration:''},{environment:''},{from:'works'}])assert.equal(check(delta),false)
  assert.equal(authorized(w,'carrier','works','shuttle2',exact),false)
  const flight=beginRoute(w,'carrier','works','shuttle1',exact)
  assert.ok(guardRoute(w,flight,exact))
  assert.throws(()=>finishRoute(w,flight,true,flight),/Unrelated/)
  assert.equal(guardRoute(w,flight,{...exact,reserve:449}),false)
  assert.equal(guardRoute(w,flight,exact),false)
  assert.equal(check({}),false)
  assert.match(String(records(w,'carrier').at(-1)?.data.event),/withdrawn/)
})

test('real shuttle trials need three distinct varied flights; a duplicate acceptance or a changed engine cannot grant service',()=>{
  const w=create('trials',{family:'hundredth-flight',seed:42})
  const t={...envelope,asset:'courier',route:'quarry',from:'glacier',until:20*DAY,minKg:10,maxKg:12,maxWind:0,maxError:1,minHealth:.7,minReserve:10}
  issue(w,'authorize_route',t)
  issue(w,'schedule_exchange',{asset:t.asset,from:t.from,to:t.route,until:t.until,period:DAY,legs:4,lotKg:10,fuelKg:300,finalService:true})
  elapse(w,DAY*.85)
  const c=x(w).automation.certificates['courier:quarry']
  assert.equal(c.trials.length,2)
  const accepted=c.trials[1].fact,auth=Number(x(w).facts[accepted-1].data.authorization)
  assert.throws(()=>finishRoute(w,auth,true,accepted),/outstanding/)
  assert.equal(c.approved,undefined)
  elapse(w,2*DAY)
  assert.deepEqual(c.trials.map(t=>t.reading.payloadKg),[10,11,12])
  assert.equal(x(w).cadence.receipts.filter(r=>r.qualified).length,1)
  assert.equal(ready(w,t.asset,t.route,t.policy,c.trials[0].reading),true)
  assert.equal(ready(w,t.asset,t.route,t.policy,{...c.trials[0].reading,environment:'other pads'}),false)
  const changed=structuredClone(w)
  assert.equal(authorized(changed,t.asset,t.route,t.policy,{...c.trials[0].reading,environment:'revised pads'}),false)
  assert.equal(ready(changed,t.asset,t.route,t.policy,c.trials[0].reading),false)
  issue(w,'install_controller',{...rule,asset:'courier',controller:'stock',recipients:[],action:{op:'reserve',resource:'rcs',amount:1,seconds:120},
    sensor:{channel:'free',resource:'rcs'},threshold:1,at:w.now+1800,until:w.now+DAY,dispatches:1})
  elapse(w,3600)
  const inventory=x(w).automation.controllers['courier:stock']
  assert.ok(inventory.qualified!==undefined)
  invalidate(w,t.asset,'revised engine and ignitions')
  assert.equal(inventory.accepted,1)
  assert.ok(inventory.qualified!==undefined)
  assert.equal(ready(w,t.asset,t.route,t.policy,c.trials[0].reading),false)
  assert.ok(c.approved!==undefined&&c.withdrawn?.reason.includes('engine'))
})
