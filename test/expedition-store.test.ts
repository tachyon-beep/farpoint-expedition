import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Ledger } from '../ledger.ts'
import { DAY, type Access, type Data } from '../ops/endurance/core.ts'
import { CampaignStore } from '../ops/endurance/store.ts'
import { defaultAccess } from '../ops/endurance/world.ts'
import { versions } from '../ops/expedition/core.ts'
import { ExpeditionStore, resolveStore } from '../ops/expedition/store.ts'
import { generate, GenerationFailure } from '../ops/expedition/system.ts'

function database(t:TestContext) {
  const dir=mkdtempSync(join(tmpdir(),'farpoint-expedition-store-')),file=join(dir,'campaign.db')
  const opened:Ledger[]=[]
  t.after(()=>{
    for(const {db} of opened) if(db.isOpen) db.close()
    rmSync(dir,{recursive:true,force:true})
  })
  return ()=>{const l=new Ledger(file);opened.push(l);return new ExpeditionStore(l)}
}
const sandbox={family:'sandbox',seed:42,horizon:60,epoch:0} as const
const isolated={...sandbox,sites:0,ships:0,horizon:31*DAY}
const paid={revision:0,key:'start',tool:'advance_to_decision',args:{seconds:31*DAY}}
const resume=(r:Data,revision=1)=>({revision,key:'finish',tool:'advance_to_decision',args:{continuation:r.continuation}})

test('unsupported manifests and conflicting namespaces cannot bind, seal or mutate an assignment',t=>{
  const store=database(t)(),{db,ledger}=store,w=store.create(sandbox),who=defaultAccess(w)
  const changes=db.prepare('SELECT total_changes() AS n'),update=db.prepare('UPDATE expedition_worlds SET versions=? WHERE id=?')
  for(const field of Object.keys(versions)) {
    update.run(JSON.stringify({...versions,[field]:99}),w.id)
    const before=changes.get()
    assert.throws(()=>resolveStore(ledger,w.id),/unsupported.*versions/i)
    assert.throws(()=>store.get(w.id),/unsupported.*versions/i)
    assert.throws(()=>store.submit(w.id,who,paid),/unsupported.*versions/i)
    assert.throws(()=>store.seal(w.id),/unsupported.*versions/i)
    assert.throws(()=>store.replay(w.id),/unsupported.*versions/i)
    assert.deepEqual(changes.get(),before)
  }
  update.run(JSON.stringify(versions),w.id)
  db.exec('BEGIN')
  db.prepare(`UPDATE expedition_checkpoints SET root=json_set(root,'$.versions.generator',99) WHERE id=?`).run(w.id)
  assert.throws(()=>resolveStore(ledger,w.id),/unsupported.*versions/i)
  db.exec('ROLLBACK')
  db.exec('BEGIN')
  db.prepare(`UPDATE expedition_records SET body=json_set(body,'$.mu',1) WHERE id=? AND kind='x.system.bodies' AND entity='haven'`).run(w.id)
  assert.throws(()=>resolveStore(ledger,w.id),/fingerprint/i)
  assert.throws(()=>store.submit(w.id,who,paid),/fingerprint/i)
  db.exec('ROLLBACK')
  assert.deepEqual(store.get(w.id),w)
  const legacy=new CampaignStore(ledger).create(sandbox)
  db.prepare('UPDATE endurance_worlds SET id=? WHERE id=?').run(w.id,legacy.id)
  const before=changes.get()
  assert.throws(()=>resolveStore(ledger,w.id),/ambiguous/i)
  assert.deepEqual(changes.get(),before)
})

test('suspending new allocations leaves both profiles readable and replayable',t=>{
  const x=database(t)(),legacy=new CampaignStore(x.ledger),w=x.create(sandbox),old=process.env.FARPOINT_DISABLE_EXPEDITION
  try {
    process.env.FARPOINT_DISABLE_EXPEDITION='1'
    assert.throws(()=>x.create(sandbox),/disabled/i)
    assert.deepEqual(resolveStore(x.ledger,w.id).get(w.id),w)
    assert.deepEqual(x.replay(w.id),{matched:true,revision:0})
    const e=legacy.create(sandbox)
    assert.deepEqual(resolveStore(x.ledger,e.id).replay(e.id),{matched:true,revision:0})
  } finally {
    if(old===undefined) delete process.env.FARPOINT_DISABLE_EXPEDITION
    else process.env.FARPOINT_DISABLE_EXPEDITION=old
  }
})

test('exhausted generation preserves the exact draw and rejection list, not a replacement world',t=>{
  const open=database(t),store=open(),generator={binarySeparation:1,maxAttempts:2}
  let detail:GenerationFailure['diagnostics']
  try {
    generate(sandbox.seed,generator)
    assert.fail('Overlapping binary accepted')
  } catch(error) {
    assert.ok(error instanceof GenerationFailure)
    detail=error.diagnostics
  }
  const options={...sandbox,generator}
  const entry=store.recordFailure(options,'generation',detail)
  store.db.close()
  const {db}=open()
  const row=db.prepare('SELECT * FROM expedition_failures WHERE entry=?').get(entry)!
  assert.equal(row.kind,'generation')
  assert.deepEqual(JSON.parse(String(row.options)),options)
  assert.deepEqual(JSON.parse(String(row.versions)),versions)
  assert.deepEqual(JSON.parse(String(row.detail)),detail)
  assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='expedition_worlds'").get(),undefined)
})

test('rollback and lost replies retain a single order, receipt epoch, citation, refusal and charge per key',t=>{
  const open=database(t),a=open(),w=a.create(sandbox),{id}=w,b=open(),who=defaultAccess(w)
  assert.deepEqual(b.get(id),w)
  assert.ok(Object.is(b.get(id).assets.home.flight.v[0],-0))
  const intent={key:'delayed',revision:0,tool:'flight_command',args:{asset:'home',action:{op:'cut'},when:{at:5,expires:20}}}
  const cite={key:'note',revision:1,tool:'team_note',args:{text:'\0undefined',evidence:[w.seen.home.seq]}}
  a.db.exec('BEGIN IMMEDIATE')
  const accepted=a.submit(id,who,intent)
  const pending=a.get(id)
  assert.equal(pending.orders[0].at,5)
  assert.notEqual(pending.orders[0].phase,'done')
  assert.equal(Object.hasOwn(pending.orders[0],'result'),false)
  a.submit(id,who,cite)
  assert.deepEqual(b.get(id),w)
  a.db.exec('ROLLBACK')
  assert.deepEqual(a.get(id),w)
  assert.deepEqual(b.submit(id,who,intent),accepted)
  b.db.close()
  const after=open()
  assert.deepEqual(after.get(id),pending)
  assert.deepEqual(after.submit(id,who,intent),accepted)
  assert.throws(()=>after.submit(id,who,{...intent,args:{...intent.args,when:{at:7}}}),/key/i)
  a.submit(id,who,cite)
  const stale={key:'late-note',revision:1,tool:'team_note',args:{text:'lost race'}}
  assert.throws(()=>after.submit(id,who,stale),/conflict/i)
  assert.throws(()=>a.submit(id,who,stale),/conflict/i)
  const clock={revision:2,key:'drain',tool:'advance_to_decision',args:{seconds:10}}
  after.submit(id,who,clock)
  const saved=a.get(id)
  assert.equal(saved.spent,4)
  assert.equal(saved.orders.length,1)
  assert.equal(saved.orders[0].phase,'done')
  assert.deepEqual(saved.agency.notes.map(n=>n.text),['\0undefined'])
  assert.ok(saved.pinned.includes(w.seen.home.seq))
  const receipts=a.history(id,who,{tag:'receipt'}).events.filter(e=>e.data.order===accepted.order&&e.data.executed===5)
  assert.equal(receipts.length,1)
  assert.equal(receipts[0].measuredAt,5)
  assert.equal(receipts[0].time,5)
  assert.deepEqual(a.get(id,1),pending)
  for(const r of [0,1,2,3]) assert.deepEqual(a.replay(id,r),{matched:true,revision:3})
  a.db.exec('BEGIN')
  a.db.prepare(`UPDATE expedition_records SET due=99 WHERE id=? AND kind='orders' AND revision=1`).run(id)
  assert.deepEqual(a.replay(id,1),{matched:false,revision:1,divergence:'stored state'})
  a.db.exec('ROLLBACK')
  a.db.prepare(`UPDATE expedition_records SET body=json_set(body,'$.at',7) WHERE id=? AND kind='orders' AND revision=1`).run(id)
  const damaged=a.trace(id),mismatch=a.replay(id)
  assert.equal(mismatch.matched,false);assert.equal(mismatch.revision,1);assert.equal(mismatch.divergence,'record')
  assert.deepEqual(a.trace(id),damaged)
})

test('replay audits restored event times and the revision that made a citation permanent',t=>{
  const open=database(t),a=open(),w=a.create(sandbox),{id}=w,who=defaultAccess(w)
  a.submit(id,who,{key:'cite',revision:0,tool:'team_note',args:{text:'opening stock',evidence:[w.seen.home.seq]}})
  a.submit(id,who,{key:'advance',revision:1,tool:'advance_to_decision',args:{seconds:5}})
  a.db.close()
  const b=open()
  b.db.exec('BEGIN')
  b.db.prepare("UPDATE expedition_events SET time=5 WHERE id=? AND tag='team_note'").run(id)
  assert.deepEqual(b.history(id,who,{revision:1,tag:'team_note',to:0}).events,[])
  assert.deepEqual(b.replay(id,1),{matched:false,revision:1,divergence:'event',event:1})
  b.db.exec('ROLLBACK')
  b.db.prepare('UPDATE expedition_pins SET revision=2 WHERE id=?').run(id)
  for(const from of [0,1]) {
    const mismatch=b.replay(id,from)
    assert.equal(mismatch.matched,false)
    assert.equal(mismatch.revision,1)
    assert.equal(mismatch.divergence,'pin')
  }
})

test('zero-budget paid continuation after restart matches uninterrupted state, hidden events and charges exactly',t=>{
  const open=database(t),a=open(),w=a.create({...isolated,attempts:1}),{id}=w,who=defaultAccess(w)
  a.db.exec('BEGIN IMMEDIATE')
  const first=a.submit(id,who,paid)
  assert.equal(first.partial,true);assert.equal(first.time,30*DAY)
  const next=resume(first)
  a.submit(id,who,next)
  const expected=a.trace(id)
  a.db.exec('ROLLBACK')
  assert.deepEqual(a.submit(id,who,paid),first)
  a.db.close()
  const b=open()
  assert.deepEqual(b.submit(id,who,paid),first)
  const waiting=b.get(id).pending!
  assert.equal(waiting.end,31*DAY)
  assert.equal(Object.hasOwn(waiting,'until'),true);assert.equal(waiting.until,undefined)
  const done=b.submit(id,who,next)
  assert.equal(done.time,31*DAY);assert.equal(done.partial,false)
  assert.equal(b.get(id).spent,1)
  const actual=b.trace(id)
  assert.deepEqual(actual.checkpoints,expected.checkpoints)
  assert.deepEqual(actual.events,expected.events)
  assert.deepEqual(actual.requests.map(r=>r.charge),[1,0])
  assert.deepEqual(b.replay(id),{matched:true,revision:2})
  assert.deepEqual(b.replay(id,1),{matched:true,revision:2})
  assert.equal(b.history(id,who,{tag:'terminal'}).events.length,0)
  b.db.prepare(`UPDATE expedition_events SET event=json_set(event,'$.data.outcome','changed') WHERE id=? AND private=1 AND tag='terminal'`).run(id)
  const mismatch=b.replay(id,1)
  assert.equal(mismatch.matched,false);assert.equal(mismatch.revision,2);assert.equal(mismatch.divergence,'event')
})

test('a failed evaluator commit leaves the preceding autonomous slice resumable without replaying its effects',t=>{
  const open=database(t),a=open(),{id}=a.create(isolated)
  a.db.exec(`CREATE TEMP TRIGGER interrupted BEFORE INSERT ON expedition_checkpoints WHEN NEW.revision=2
    BEGIN SELECT RAISE(ABORT,'interrupted after slice'); END`)
  assert.throws(()=>a.idle(id),/interrupted after slice/)
  a.db.close()
  const b=open(),checkpoint=b.get(id)
  assert.equal(checkpoint.now,30*DAY);assert.equal(checkpoint.idle,true)
  assert.deepEqual(b.replay(id),{matched:true,revision:1})
  b.idle(id)
  const done=b.get(id)
  assert.equal(done.now,isolated.horizon);assert.equal(done.spent,0)
  assert.equal(b.history(id,null,{tag:'terminal'}).events.length,1)
  assert.deepEqual(b.replay(id),{matched:true,revision:2})
  assert.deepEqual(b.replay(id,1),{matched:true,revision:2})
})

test('a continuation cannot move a foreign lease or overwrite a later decision',t=>{
  const a=database(t)(),w=a.create({...isolated,roles:['director','science']}),{id}=w
  const director=defaultAccess(w,'director'),science=defaultAccess(w,'science'),first=a.submit(id,director,paid)
  assert.equal(first.partial,true)
  assert.throws(()=>a.submit(id,science,resume(first)),/continuation/i)
  a.submit(id,science,{key:'interrupt',revision:1,tool:'team_note',args:{text:'stand down'}})
  assert.throws(()=>a.submit(id,director,resume(first,2)),/continuation/i)
  const now=a.get(id)
  assert.equal(now.now,first.time);assert.equal(now.revision,2);assert.equal(now.spent,4)
  assert.equal(now.agency.notes[0].text,'stand down')
  assert.deepEqual(a.replay(id,1),{matched:true,revision:2})
})

test('turnover commits an exclusive lease boundary and observer history resolves the occupant then in effect',t=>{
  const open=database(t),a=open(),w=a.create(sandbox),{id}=w,founder=defaultAccess(w)
  const result=a.submit(id,founder,{key:'replace',revision:0,tool:'handover',args:{successor:'Next',at:5,reason:'scheduled'}})
  const successor=result.grant as Access
  assert.throws(()=>a.history(id,successor,{revision:1}),/assignment/i)
  const change=a.submit(id,founder,{key:'turn',revision:1,tool:'advance_to_decision',args:{seconds:20}})
  assert.equal(change.time,5)
  a.db.close()
  const b=open()
  assert.equal(b.history(id,founder,{revision:1,tag:'handover'}).events[0].data.successor,successor.actor)
  assert.throws(()=>b.history(id,founder,{revision:2}),/assignment/i)
  assert.throws(()=>b.submit(id,founder,{key:'old',revision:2,tool:'team_note',args:{text:'late'}}),/assignment/i)
  b.submit(id,successor,{key:'next',revision:2,tool:'team_note',args:{text:'handover complete'}})
  assert.equal(b.get(id).spent,3)
  assert.deepEqual(b.replay(id,2),{matched:true,revision:3})
})
