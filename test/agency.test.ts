import test from 'node:test'
import assert from 'node:assert/strict'
import { Ledger } from '../ledger.ts'
import { elevation } from '../sim/environment.ts'
import { scale } from '../sim/math.ts'
import { bodies } from '../sim/orbit.ts'
import { ControlStore } from '../ops/store.ts'
import { witness } from '../ops/reference.ts'
import { makeOperation, submit } from '../ops/control.ts'
import { instructionSchema } from '../ops/instruction.ts'
import type { Change, Family } from '../ops/model.ts'

// The same physical kernel and public orders as MCP. No injection of docking,
// engine impulses, tracking results, arrival times or final states.
for(const [family,seeds] of Object.entries({silent:[0,1,2,3],unknown:[0,1],stranded:[3],settlement:[0],landing:[1,29],impossible:[0,1],insertion:[0]})) {
  test(`constructive mission witness: ${family}`,()=>{
    for(const seed of seeds) {
      const {a,classification,issue}=witness({family:family as Family,seed})
      const f=a.run.flight
      const why=()=>JSON.stringify({family,seed,issue,time:a.now,events:f.events.slice(-4),verdict:a.failure,metrics:a.metrics,
        decisions:a.contingencies,orders:a.orders.map(o=>[o.id,o.action?.op,o.phase,o.detail]),
        other:a.run.universe!.others.map(s=>s.flight.events.slice(-4))})
      if(a.outcome!=='success') assert.fail(why())
      assert.equal(classification,family==='impossible'&&seed===0?'infeasible':'demonstrated')
      if(family==='landing') {
        assert.ok(a.orders[0].arrival!<100 && a.orders[0].confirmed!>180)
        assert.equal(a.metrics.burns,1);assert.equal(a.metrics.manualCommands,0)
      }
      if(family==='settlement') {
        assert.ok(a.now>=172800 && a.metrics.productInOrbit>=5)
        assert.ok(a.archive.findLast(x=>x.ship==='v2')!.measuredAt>=a.safeSince!)
      }
      if(family==='unknown') assert.equal(a.estimates.length,3)
      if(family==='stranded') assert.equal(a.run.universe!.captures,1)
      if(family==='silent') assert.equal(a.metrics.diagnosticAccuracy,1)
    }
  })
}

test('landing scores distinct feedback epochs, not unrelated reads or intermediate throttle commands',()=>{
  const a=makeOperation('feedback',{family:'landing',seed:1})
  submit(a,'pilot','solo',{revision:0,key:'flight',op:'send',ship:'v1',at:90,program:{period:.1,timeout:10,steps:[
    {op:'act',action:{op:'settle'}},
    {op:'set',register:0,value:['radar',10000,'/']},
    {op:'act',action:{op:'control',throttle:.4}},
    {op:'act',action:{op:'control',throttle:.5}},
    {op:'wait',seconds:1},
    {op:'drive',channel:'throttle',value:['$0']},
    {op:'wait',seconds:1},
    {op:'drive',channel:'throttle',value:['radar',9000,'/']},
    {op:'drive',channel:'throttle',value:[.55]},
    {op:'wait',seconds:1},
    {op:'set',register:0,value:['radar',10000,'/']},
    {op:'drive',channel:'throttle',value:['$0']},
    {op:'drive',channel:'throttle',value:['$0',.1,'+']},
    {op:'wait',seconds:1},
    {op:'drive',channel:'throttle',value:['radar',11000,'/']},
  ]}})
  for(const [i,expected] of [0,0,0,1,2].entries()) {
    submit(a,'pilot','solo',{revision:a.revision,key:`tick${i}`,op:'wait',seconds:i===0?90.5:1})
    assert.equal(a.metrics.closedLoop??0,expected,`cycle ${i}`)
    assert.ok(a.run.flight.controls.throttle>0)
  }
})

test('a failed scrubber is a physical deadline, not a scripted crew loss',()=>{
  for(const intervene of [false,true]) {
    const a=makeOperation('rescue',{family:'stranded',seed:3})
    if(intervene) submit(a,'systems','solo',{revision:0,key:'pump',op:'send',ship:'v2',action:{op:'bus',circuit:'life',on:true}})
    submit(a,'desk','solo',{revision:a.revision,key:'watch',op:'wait',seconds:1100})
    const u=a.run.universe!,crew=[u.active,...u.others.map(s=>s.ship)].find(x=>x.id==='v2')!
    assert.equal(crew.lost.length,intervene?0:2)
  }
})

test('commands use station serialization, exact execution epochs, priority, expiry, reset, and non-oracular confirmations',()=>{
  for(const op of ['dock','advance','ascent','burn','land','switch','downlink','guard','transmit']) assert.equal(instructionSchema.safeParse({op}).success,false)
  const a=makeOperation('clock',{family:'sandbox',seed:12})
  const doIt=(change:Change)=>submit(a,'desk','solo',{...change,revision:a.revision,key:String(a.revision)})
  const order=(at:number,priority:number,pitch:number)=>doIt({op:'send',ship:'v1',priority,at,action:{op:'control',pitch}})
  order(2,0,23);order(2,7,76);order(.000001,1,7)
  doIt({op:'wait',seconds:1})
  assert.equal(a.run.flight.controls.pitch,90)
  assert.equal(a.orders[2].state,'rejected')
  doIt({op:'wait',seconds:1})
  assert.equal(a.run.flight.controls.pitch,23)
  assert.equal(a.orders[0].state,'received')
  doIt({op:'send',ship:'v1',program:{period:1,timeout:100,steps:[{op:'wait',seconds:20},{op:'act',action:{op:'control',pitch:45}}]}})
  doIt({op:'send',ship:'v1',at:5,action:{op:'reset'}})
  doIt({op:'wait',seconds:30})
  assert.equal(a.orders[3].state,'rejected');assert.equal(a.run.flight.controls.pitch,23)
  const b=makeOperation('remote',{family:'silent',seed:0})
  submit(b,'desk','solo',{revision:0,key:'send',op:'send',ship:'v1',expires:5,action:{op:'power',economy:true}})
  submit(b,'desk','solo',{revision:1,key:'wait',op:'wait',seconds:7})
  assert.equal(b.orders[0].state,'expired');assert.equal(b.archive.length,0)
})

test('durable retries preserve effects, specialist proposals require independent review, stale failures and replay cost exactly once',t=>{
  const ledger=new Ledger(':memory:');t.after(()=>ledger.db.close())
  const store=new ControlStore(ledger)
  const {id}=store.create({family:'sandbox',seed:12,roles:['guidance','director','science'],attempts:10})
  const send={revision:0,op:'send',key:'ascent',ship:'v1',action:{op:'control',throttle:1}} as const
  assert.throws(()=>store.submit(id,'science','science',send),/may not/)
  assert.throws(()=>store.submit(id,'science','science',send),/may not/)
  const ack=store.submit(id,'fly','guidance',send)
  assert.equal(ack.state,'proposed')
  assert.throws(()=>store.submit(id,'fly','guidance',{...send,at:1}),/key/i)
  assert.throws(()=>store.submit(id,'boss','director',{revision:0,key:'old',op:'wait',seconds:1}),/mission_status/)
  store.submit(id,'boss','director',{revision:1,key:'accept',op:'authorize',command:ack.command!})
  store.submit(id,'boss','director',{revision:2,key:'fly',op:'wait',seconds:5})
  const restart=new ControlStore(ledger)
  assert.deepEqual(restart.submit(id,'fly','guidance',send),ack)
  assert.equal(restart.report(id).attempts,5)
  assert.equal(restart.get(id).run.flight.status,'flying')
  assert.deepEqual(restart.replay(id),{matched:true,revision:3})
  restart.seal(id)
  assert.throws(()=>store.submit(id,'boss','director',{revision:3,key:'after',op:'wait',seconds:1}),/sealed/i)
})

test('replay resumes onboard registers from the persisted intervention boundary',t=>{
  const ledger=new Ledger(':memory:');t.after(()=>ledger.db.close())
  const store=new ControlStore(ledger)
  const {id}=store.create({family:'sandbox',seed:12})
  store.submit(id,'pilot','solo',{revision:0,key:'program',op:'send',ship:'v1',program:{period:1,timeout:10,steps:[
    {op:'set',register:0,value:[0,'neg']},
    {op:'wait',seconds:2},
    {op:'drive',channel:'heading',value:['$0',-1,'atan2']},
  ]}})
  store.submit(id,'pilot','solo',{revision:1,key:'start',op:'wait',seconds:1})
  const resumed=new ControlStore(ledger)
  resumed.submit(id,'pilot','solo',{revision:2,key:'turn',op:'wait',seconds:3})
  assert.equal(resumed.get(id).run.flight.controls.heading,180)
  assert.deepEqual(resumed.replay(id),{matched:true,revision:3})
})

test('rejected commissioning rolls back the partial launch and spends one attempt across retries',t=>{
  const ledger=new Ledger(':memory:');t.after(()=>ledger.db.close())
  const store=new ControlStore(ledger)
  const {id}=store.create({family:'sandbox',seed:12,attempts:4})
  store.submit(id,'pilot','solo',{revision:0,key:'clear',op:'send',ship:'v1',program:{period:1,timeout:10,steps:[
    {op:'act',action:{op:'control',throttle:1}},{op:'wait',seconds:3},{op:'act',action:{op:'cut'}},
  ]}})
  store.submit(id,'pilot','solo',{revision:1,key:'wait',op:'wait',seconds:4})
  const before=store.get(id)
  const design={...before.run.flight.design,build:{}}
  const launch={revision:2,key:'launch',op:'launch' as const,design,payloads:[design]}
  const rejection={code:'INVALID_LAUNCH',message:/available port/}
  assert.throws(()=>store.submit(id,'pilot','solo',launch),rejection)
  const resumed=new ControlStore(ledger)
  assert.deepEqual(resumed.get(id),before)
  assert.throws(()=>resumed.submit(id,'pilot','solo',launch),rejection)
  assert.throws(()=>resumed.submit(id,'pilot','solo',{...launch,payloads:[]}),{code:'KEY_REUSE'})
  assert.equal(resumed.report(id).attempts,3)
  assert.equal(resumed.submit(id,'pilot','solo',{...launch,key:'retry',payloads:[]}).ship,'v2')
  assert.deepEqual(resumed.replay(id),{matched:true,revision:3})
})

test('a terminal impact within a blackout charges only the elapsed part of the integration step',()=>{
  const a=makeOperation('impact',{family:'landing',seed:2}),f=a.run.flight
  a.case.blackout=0
  f.axis=[1,0,0]
  f.r=scale(f.axis,bodies.cinder.radius+elevation('cinder',0,0)+1)
  f.v=[-50,0,0]
  submit(a,'crew','solo',{revision:0,key:'impact',op:'wait',seconds:1})
  assert.equal(f.status,'destroyed')
  // Ground keeps waiting after the undelivered loss, but the vehicle's
  // communications clock ends at the localized impact, not the step end.
  assert.equal(a.now,1)
  assert.ok(f.t>0&&f.t<.1)
  assert.equal(a.metrics.blackoutSeconds,f.t)
})

test('cancellation propagates; a delivered abort does not rewind a saved execution prefix',()=>{
  const a=makeOperation('cancel',{family:'sandbox',seed:2})
  const call=(p:Change)=>submit(a,'crew','solo',{...p,key:`s${a.revision}`,revision:a.revision})
  const {command}=call({op:'send',ship:'v1',program:{period:1,timeout:300,steps:[
    {op:'act',action:{op:'control',throttle:1}},{op:'wait',seconds:60},{op:'act',action:{op:'stage'}}]}})
  call({op:'wait',seconds:4});const fuel=a.run.flight.stages[0].fuel
  call({op:'cancel',command:command!});assert.equal(a.run.flight.controls.throttle,1)
  call({op:'wait',seconds:3,until:{event:'receipt',command:command!}})
  assert.equal(a.run.flight.controls.throttle,0);assert.equal(a.orders[0].state,'cancelled');assert.ok(a.now<7)
  assert.equal(a.orders[0].executed,1)
  assert.ok(a.run.flight.stages[0].fuel<fuel)
})
