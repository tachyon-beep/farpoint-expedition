import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Ledger } from '../ledger.ts'
import { ControlStore } from '../ops/store.ts'
import { execute } from '../sim/commands.ts'
import { DAY, log, type Event, type Request } from '../ops/endurance/core.ts'
import { apply, create, elapse, projection } from '../ops/endurance/engine.ts'
import { appendEvents, historyTables, page } from '../ops/endurance/history.ts'
import { CampaignStore } from '../ops/endurance/store.ts'
import { defaultAccess } from '../ops/endurance/world.ts'

function database(t:TestContext) {
  const dir=mkdtempSync(join(tmpdir(),'farpoint-history-')),file=join(dir,'campaign.db')
  const connections:Ledger[]=[]
  t.after(()=>{
    for(const {db} of connections) if(db.isOpen) db.close()
    rmSync(dir,{recursive:true,force:true})
  })
  return ()=>{const ledger=new Ledger(file);connections.push(ledger);return ledger}
}
const options={family:'sandbox',seed:12,ships:2,sites:1,horizon:3600,mode:'engineering'} as const
const cut={tool:'flight_command',args:{asset:'v1',action:{op:'cut'}}}

test('pre-Endurance classic, delayed Darkstar and operations saves coexist without rewriting or converting them',t=>{
  const open=database(t),legacy=open()
  const classic=legacy.create({scenario:'academy',seed:2},'nav').id
  legacy.fly({id:classic,revision:0,actions:[{op:'burn',prograde:30}]},'nav')
  const dark=legacy.reserve('darkstar',2,5,0)
  legacy.fly({id:dark,revision:0,actions:[{op:'advance',seconds:15}]},'nav',dark)
  const controls=new ControlStore(legacy),operation=controls.create({family:'sandbox',seed:12}).id
  controls.submit(operation,'nav','solo',{op:'send',key:'a',revision:0,ship:'v1',at:2,action:{op:'control',pitch:23}})
  controls.submit(operation,'nav','solo',{op:'wait',key:'b',revision:1,seconds:1})
  const prior=(l:Ledger)=>['flights','trials','operations','interventions'].map(table=>l.db.prepare(`SELECT rowid,* FROM ${table} ORDER BY rowid`).all())
  const baseline=prior(legacy)
  legacy.db.close()
  const l=open(),store=new CampaignStore(l),w=store.create(options)
  const reopened=open(),restored=new CampaignStore(reopened),ops=new ControlStore(reopened)
  assert.deepEqual(restored.get(w.id),w)
  assert.throws(()=>restored.get(operation),/unknown campaign/i)
  assert.throws(()=>restored.submit(w.id,defaultAccess(w),{revision:0,key:'other-flight',...cut,args:{...cut.args,asset:classic}}),/address|asset|invalid/i)
  // Captured on the historical kernels before constructing any campaign tables.
  const f=reopened.get(classic).flight,d=reopened.get(dark)
  assert.equal(f.t,8.301813306965299);assert.equal(f.stages[0].fuel,5926.976113606556)
  assert.deepEqual(f.v,[-2637.2676352228427,169.01213535732498,0])
  assert.equal(d.flight.t,352.21471858230063);assert.equal(d.radio!.last!.measuredAt,183.6)
  assert.equal(d.radio!.last!.lightTime,168.61);assert.deepEqual(d.radio!.last!.position,[95474,299358,-8])
  assert.equal(reopened.trial(dark)!.attemptsLeft,4)
  for(const id of [classic,dark]) {
    const r=reopened.get(id,0)
    execute(r,reopened.log(id)[1].actions)
    assert.deepEqual(JSON.parse(JSON.stringify(r.flight)),reopened.get(id).flight)
  }
  const receipt=ops.get(operation).orders[0]
  assert.equal(receipt.state,'received');assert.equal(receipt.confirmed,0.0015551764469022397)
  assert.deepEqual(ops.replay(operation),{matched:true,revision:2})
  assert.deepEqual(prior(reopened),baseline)
  ops.submit(operation,'nav','solo',{op:'wait',key:'c',revision:2,seconds:5})
  const final=ops.get(operation).orders[0]
  assert.equal(final.state,'succeeded');assert.equal(final.confirmed,2.000275375192509)
  assert.deepEqual(ops.replay(operation),{matched:true,revision:3})
})

test('two connections: rollback hides staged work, lost acknowledgement and stale rejection retry exactly once',t=>{
  const open=database(t),a=new CampaignStore(open()),b=new CampaignStore(open())
  const w=a.create({...options,attempts:2}),{id}=w,who=defaultAccess(w)
  const request={...cut,key:'ground-cut',revision:0}
  const other={key:'second-writer',revision:0,tool:'team_note',args:{text:'stale'}}
  const untouched=a.db.prepare("SELECT rowid,* FROM endurance_records WHERE id=? AND kind='assets' AND entity='v2'")
  const old=untouched.all(id)
  assert.equal(old.length,1)
  a.db.exec('BEGIN IMMEDIATE')
  a.submit(id,who,request)
  assert.equal(b.get(id).orders.length,0)
  assert.equal(b.report(id).attempts,0)
  a.db.exec('ROLLBACK')
  assert.deepEqual(a.get(id),w)
  const accepted=b.submit(id,who,request)
  assert.throws(()=>a.submit(id,who,other),/revision/i)
  const restart=new CampaignStore(open())
  assert.deepEqual(restart.submit(id,who,request),accepted)
  assert.throws(()=>restart.submit(id,who,other),/revision/i)
  assert.throws(()=>restart.submit(id,who,{...request,args:{asset:'v2',action:{op:'cut'}}}),/key/i)
  assert.throws(()=>restart.submit(id,{...who,actor:'outsider'},request),/assignment/i)
  const saved=restart.get(id)
  assert.equal(saved.orders.length,1);assert.equal(saved.orders[0].asset,'v1');assert.equal(saved.agency.notes.length,0)
  assert.equal(saved.revision,1);assert.equal(saved.spent,2);assert.equal(saved.events.length,0)
  assert.equal(restart.get(id,0).orders.length,0)
  assert.deepEqual(untouched.all(id),old)
  const report=restart.report(id)
  assert.deepEqual(JSON.parse(JSON.stringify(report.participants)),[{actor:who.actor,role:who.role,writes:1,attempts:2,rejections:1,retries:2}])
  assert.throws(()=>restart.submit(id,who,{...other,key:'over-budget',revision:1}),/limit/i)
  assert.deepEqual(restart.replay(id),{matched:true,revision:1})
  assert.deepEqual(restart.replay(id,1),{matched:true,revision:1})
})

test('radio checkpoint, exact replay from either boundary, read-only first divergence and unsupported manifest',t=>{
  const open=database(t),s=new CampaignStore(open()),w=s.create({...options,cadence:2}),{id}=w,who=defaultAccess(w)
  s.submit(id,who,{...cut,key:'schedule-cut',revision:0})
  const afterOrder=s.get(id)
  assert.equal(afterOrder.orders.length,1)
  s.db.close()
  const resumed=new CampaignStore(open())
  assert.deepEqual(resumed.get(id),afterOrder)
  resumed.submit(id,who,{tool:'advance_to_decision',args:{seconds:15},key:'next-tick',revision:1})
  assert.deepEqual(resumed.get(id,1),afterOrder)
  assert.deepEqual(resumed.replay(id),{matched:true,revision:2})
  assert.deepEqual(resumed.replay(id,1),{matched:true,revision:2})
  const trace=resumed.trace(id)
  assert.equal(trace.checkpoints[1].cause,'request')
  assert.equal(trace.requests[0].payload.key,'schedule-cut')
  assert.deepEqual(trace.events,resumed.history(id,null,{limit:100}).events)
  resumed.seal(id)
  assert.throws(()=>resumed.submit(id,who,{...cut,key:'after-seal',revision:2}),/sealed/i)
  assert.ok(resumed.get(id).sealed)
  assert.ok(resumed.replay(id).matched)
  resumed.db.prepare(`UPDATE endurance_events SET event=json_set(event,'$.data.id','changed') WHERE id=? AND tag='intent'`).run(id)
  const altered=resumed.trace(id)
  const diff=resumed.replay(id)
  assert.equal(diff.matched,false);assert.equal(diff.revision,1);assert.equal(diff.divergence,'event')
  assert.deepEqual(resumed.trace(id),altered)
  resumed.db.prepare(`UPDATE endurance_worlds SET versions=json_set(versions,'$.rules',2) WHERE id=?`).run(id)
  const old=resumed.db.prepare('SELECT * FROM endurance_worlds WHERE id=?').get(id)
  assert.throws(()=>resumed.get(id),/unsupported.*rules.*2/i)
  assert.throws(()=>resumed.replay(id),/unsupported.*rules.*2/i)
  assert.throws(()=>resumed.submit(id,who,{...cut,key:'retry-next',revision:2}),/unsupported.*rules.*2/i)
  assert.deepEqual(resumed.db.prepare('SELECT * FROM endurance_worlds WHERE id=?').get(id),old)
})

test('a timed ground command moves from pending to confirmed and fires a receipt watch at execution',t=>{
  const open=database(t),store=new CampaignStore(open()),w=store.create({...options,ships:0})
  const {id}=w,who=defaultAccess(w)
  const {order}=store.submit(id,who,{tool:'reserve_resources',args:{asset:'s1',resource:'water',amount:10,expires:300,when:{at:60}},key:'hold',revision:0})
  store.submit(id,who,{tool:'set_watch',args:{condition:{kind:'commitment',source:'order',id:order,state:'confirmed'}},key:'confirm',revision:1})
  store.submit(id,who,{tool:'advance_to_decision',args:{seconds:30},key:'receive',revision:2})
  assert.equal(store.get(id).orders[0].state,'received')
  const resumed=new CampaignStore(open())
  const result=resumed.submit(id,who,{tool:'advance_to_decision',args:{seconds:90},key:'wait',revision:3})
  assert.equal(result.stop,'watch');assert.equal(result.time,60)
  const head=resumed.get(id),o=head.orders[0]
  assert.equal(o.state,'confirmed');assert.equal(o.result!.receivedAt,60)
  assert.equal(head.agency.watches[0].last!.evidence,o.result!.seq)
  assert.deepEqual(resumed.query(id,who,'agency_briefing',{}).awaiting,[])
  assert.ok(resumed.replay(id).matched&&resumed.replay(id,3).matched)
})

test('a successor sees a received order awaiting execution, not a withdrawn transmission',t=>{
  const open=database(t),a=new CampaignStore(open()),w=a.create({family:'sandbox',seed:1,workload:'telemetry',horizon:300})
  const {id}=w,first=defaultAccess(w)
  const intent={tool:'reserve_resources',args:{asset:'far',resource:'water',amount:10,expires:299,when:{at:105}}}
  const issued=a.submit(id,first,{...intent,key:'send',revision:0})
  const queued=a.submit(id,first,{...intent,key:'second',revision:1})
  a.submit(id,first,{tool:'cancel_transmission',args:{order:queued.order},key:'withdraw',revision:2})
  a.submit(id,first,{tool:'advance_to_decision',args:{seconds:100,until:'receipt'},key:'ack',revision:3})
  a.submit(id,first,{tool:'handover',args:{successor:'Dawn',reason:'rotation'},key:'shift',revision:4})
  a.db.close()
  const b=new CampaignStore(open()),boundary=b.get(id),next=defaultAccess(boundary)
  const pending=b.query(id,next,'agency_briefing',{}).awaiting as {id:string;state:string;at:number}[]
  assert.deepEqual(pending.map(o=>[o.id,o.state,o.at]),[[issued.order,'received',105]])
  assert.deepEqual(projection(boundary,next).schedule,pending)
  b.submit(id,next,{tool:'advance_to_decision',args:{seconds:180},key:'finish',revision:5})
  assert.equal(b.get(id).orders[0].state,'confirmed')
  assert.deepEqual(b.query(id,next,'agency_briefing',{}).awaiting,[])
  assert.deepEqual(b.replay(id,5),{matched:true,revision:6})
})

test('history attributes proposals to the proposer and decisions to the reviewer across a restart',t=>{
  const open=database(t),a=new CampaignStore(open()),w=a.create({...options,roles:['director','fleet']})
  const {id}=w,director=defaultAccess(w,'director'),fleet=defaultAccess(w,'fleet')
  const proposed=a.submit(id,fleet,{tool:'fire_impulse',args:{asset:'v1',dv:[1,0,0]},key:'ask',revision:0})
  a.submit(id,director,{tool:'authorize',args:{proposal:proposed.proposal,version:1,decision:'reject',reason:'hold'},key:'review',revision:1})
  a.db.close()
  const b=new CampaignStore(open())
  const proposals=b.history(id,director,{actor:fleet.actor,tag:'proposal'}).events
  const reviews=b.history(id,director,{actor:director.actor,tag:'review'}).events
  assert.deepEqual(proposals.map(e=>e.data.proposal),[proposed.proposal])
  assert.deepEqual(reviews.map(e=>[e.data.proposal,e.data.decision]),[[proposed.proposal,'reject']])
  assert.deepEqual(b.history(id,director,{actor:fleet.actor,tag:'review'}).events,[])
})

test('idle evaluation records an independent terminal checkpoint and never bills a controller',t=>{
  const s=new CampaignStore(database(t)()),{id}=s.create({...options,horizon:30})
  s.idle(id);s.seal(id)
  const final=s.get(id)
  assert.equal(final.now,30);assert.ok(final.idle&&final.sealed);assert.equal(final.spent,0)
  assert.equal(s.get(id,0).now,0)
  assert.equal(s.history(id,null,{tag:'terminal'}).events[0].private,true)
  assert.deepEqual(s.history(id,defaultAccess(final),{tag:'terminal'}).events,[])
  assert.deepEqual(s.replay(id),{matched:true,revision:1});assert.deepEqual(s.replay(id,1),{matched:true,revision:1})
})

test('a committed prefix consumes one attempt; its authorized continuation resumes after restart at zero remaining',t=>{
  const open=database(t),s=new CampaignStore(open())
  const w=s.create({...options,ships:0,sites:1,attempts:1,horizon:31*DAY}),who=defaultAccess(w)
  const request={tool:'advance_to_decision',args:{seconds:31*DAY},key:'long-watch',revision:0}
  const partial=s.submit(w.id,who,request)
  assert.equal(partial.partial,true);assert.equal(partial.time,30*DAY)
  s.db.close()
  const next=new CampaignStore(open())
  assert.deepEqual(next.submit(w.id,who,request),partial)
  const resume={tool:'advance_to_decision',args:{continuation:partial.continuation},key:'finish-watch',revision:1}
  assert.throws(()=>next.submit(w.id,who,{...resume,args:{...resume.args,seconds:20}}),/limit/i)
  const done=next.submit(w.id,who,resume)
  assert.equal(done.partial,false);assert.equal(done.time,31*DAY)
  assert.deepEqual(next.submit(w.id,who,resume),done)
  assert.equal(next.get(w.id).spent,1)
  assert.deepEqual(next.replay(w.id),{matched:true,revision:2})
  assert.deepEqual(next.replay(w.id,1),{matched:true,revision:2})
})

test('cursor freezes authorized appends and refuses another role, filter, revision, campaign or expired holder',t=>{
  const open=database(t),a=new CampaignStore(open()),b=new CampaignStore(open())
  const w=a.create({...options,roles:['director','science']}),{id}=w,dir=defaultAccess(w,'director'),sci=defaultAccess(w,'science')
  for(const [revision,args] of [{text:'first'},{text:'directed',to:'science'},{text:'second'}].entries())
    a.submit(id,dir,{tool:'team_note',args,key:`note-${revision}`,revision})
  const first=a.history(id,dir,{tag:'team_note',limit:1})
  assert.equal(first.events[0].data.text,'first');assert.ok(first.more&&first.next)
  b.submit(id,dir,{tool:'team_note',args:{text:'late'},key:'later-note',revision:3})
  const cursor=first.next
  assert.throws(()=>a.history(id,sci,{cursor}),/cursor/i)
  assert.throws(()=>a.history(id,dir,{cursor,tag:'telemetry'}),/cursor/i)
  assert.throws(()=>a.history(id,dir,{cursor,revision:4}),/cursor/i)
  const second=a.create(options)
  assert.throws(()=>a.history(second.id,defaultAccess(second),{cursor}),/cursor/i)
  const last=b.history(id,dir,{cursor})
  assert.deepEqual(last.events.map(e=>e.data.text),['second']);assert.equal(last.revision,3);assert.equal(last.more,false)
  assert.deepEqual(a.history(id,sci,{tag:'team_note',actor:dir.actor,reverse:true}).events.map(e=>e.data.text),['late','second','directed','first'])
  assert.throws(()=>a.submit(id,dir,{tool:'team_note',args:{text:'guess',evidence:[b.history(id,sci,{tag:'team_note'}).events[1].seq]},key:'wrong-scope',revision:4}),/evidence/i)
  a.submit(id,dir,{tool:'handover',args:{successor:'director2',reason:'next shift'},key:'replace',revision:4})
  assert.throws(()=>a.query(id,dir,'query_history',{cursor}),/assignment/i)
})

test('live history exceeds both historical caps, pages every intent and note once, and excludes concurrent appends',t=>{
  // Exercise the event sink independently of checkpoint cadence. Each event is
  // produced by a real engine command; the next page races another command.
  const ledger=database(t)(),db=ledger.db
  db.exec(historyTables)
  const w=create('history-stream',{...options,attempts:2000}),who=defaultAccess(w)
  function drain() {
    appendEvents(db,w,w.events.map(e=>JSON.stringify(e)),0)
    w.events.length=0
  }
  function issue(q:Pick<Request,'tool'|'args'>) {
    apply(w,who,{...q,revision:w.revision,key:`record-${w.revision}`});w.spent++;drain()
  }
  db.exec('BEGIN');drain()
  for(let i=0;i<1025;i++) issue(cut)
  for(let i=0;i<513;i++) issue({tool:'team_note',args:{text:`log-${i}`}})
  db.exec('COMMIT')
  const boundary=structuredClone(w)
  const load=(rev?:number)=>rev===boundary.revision?boundary:w
  const orders=page(db,w.id,'journal',who,{tag:'intent',asset:'v1',actor:who.actor,limit:100},load)
  const notes=page(db,w.id,'journal',who,{tag:'team_note',limit:100},load)
  issue(cut);issue({tool:'team_note',args:{text:'late'}})
  function collect(first:typeof orders) {
    const result=first.events
    let next=first.next
    while(next) {
      const p=page(db,w.id,'journal',who,{cursor:next,limit:100},load)
      assert.equal(p.revision,boundary.revision);result.push(...p.events);next=p.next
    }
    return result
  }
  assert.deepEqual(collect(orders).map(e=>e.data.id),Array.from({length:1025},(_,i)=>`o${i+1}`))
  assert.deepEqual(collect(notes).map(e=>e.data.text),Array.from({length:513},(_,i)=>`log-${i}`))
})

test('ground archive keeps cited raw telemetry, rejects expired citations and preserves units, a narrow minimum and a missing report',t=>{
  const ledger=database(t)(),s=new CampaignStore(ledger),w=s.create({...options,cadence:1,retention:60}),who=defaultAccess(w)
  const samples=Object.values(w.seen),first=samples[0],other=samples[1]
  s.submit(w.id,who,{tool:'record_knowledge',key:'cite',revision:0,args:{kind:'observation',subject:'initial charge',text:'check after pass',confidence:1,evidence:[first.seq]}})
  s.submit(w.id,who,{tool:'advance_to_decision',key:'forward',revision:1,args:{seconds:130}})
  const recent=s.history(w.id,who,{asset:first.id,tag:'telemetry',limit:100})
  assert.ok(recent.events.some(e=>e.seq===first.seq&&e.tag==='telemetry'))
  const cite={tool:'team_note',key:'expired-citation',revision:2,args:{text:'past',evidence:[other.seq]}}
  assert.throws(()=>s.submit(w.id,who,cite),/expired/i)
  assert.throws(()=>s.submit(w.id,who,cite),/expired/i)
  assert.equal(s.get(w.id).spent,3)
  assert.deepEqual(s.replay(w.id),{matched:true,revision:2})
  // A measured telemetry series is an input to the history codec, not a change
  // to a simulated vehicle. Include a short transient and a missing epoch.
  const series=create('instrument-series',{...options,cadence:1,retention:60}),asset='v1'
  for(let second=1;second<=120;second++) {
    if(second===77) continue
    series.now=second
    log(series,'telemetry',{charge:second===52?0.01:100,inventory:{pump:2},rates:{water:4},dropped:+(second>=78)},{asset,measuredAt:second})
  }
  appendEvents(ledger.db,series,series.events.map(e=>JSON.stringify(e)),0);series.events.length=0
  series.now=200
  const view=page(ledger.db,series.id,'series',defaultAccess(series),{tag:'telemetry',asset},()=>series)
  assert.equal(view.events.length,1)
  const aggregate=view.events[0]
  assert.equal(aggregate.tag,'telemetry_summary');assert.equal(aggregate.data.count,120);assert.equal(aggregate.data.gaps,1)
  const channels=aggregate.data.channels as Record<string,{min:number;minAt:number;unit:string}>
  assert.equal(channels.charge.min,.01);assert.equal(channels.charge.minAt,52);assert.equal(channels.charge.unit,'Wh')
  assert.equal(channels['inventory.pump'].unit,'each');assert.equal(channels['rates.water'].unit,'kg/day')
  const raw:Event[]=[]
  let cursor:string|undefined
  do {
    const p=page(ledger.db,series.id,'series',null,{tag:'telemetry',asset,limit:100,cursor},()=>series)
    raw.push(...p.events);cursor=p.next
  } while(cursor)
  assert.equal(raw.length,120);assert.equal(raw[52].data.charge,.01)
})

test('long ground retention cannot expand the onboard queue during contact loss',()=>{
  const w=create('out-of-contact',{...options,ships:1,sites:0,cadence:1})
  w.blackout=[[0,180]]
  elapse(w,130)
  const v=w.assets.v1
  assert.ok(v.computer.dropped>=66)
  assert.ok(w.signals.filter(s=>s.asset===v.id&&s.arrives===undefined).length<=64)
  assert.equal(w.seen.v1.measuredAt,0)
})
