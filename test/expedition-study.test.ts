import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Ledger } from '../ledger.ts'
import type { Data, World } from '../ops/endurance/core.ts'
import { apply, elapse, readTool } from '../ops/endurance/engine.ts'
import { degrade } from '../ops/endurance/reliability.ts'
import { defaultAccess } from '../ops/endurance/world.ts'
import { choose } from '../ops/expedition/baseline.ts'
import { host } from '../ops/expedition/host.ts'
import { create } from '../ops/expedition/profile.ts'
import { diagnostics, matched, truthReleased, type Diagnostic } from '../ops/expedition/release.ts'
import { ExpeditionStore } from '../ops/expedition/store.ts'
import { study } from '../ops/expedition/study.ts'
import { verifyReview } from './expedition-holdout-review.ts'

interface Jobs {jobs:{id:string;strategy:string;allocated:boolean}[]}
interface Result {
  exploratory:boolean;comparison:{n:number;ties:number};summary:{scheduled:number;eligible:number}[]
  runs:{id:string;initial:string;seed:number;strategy:string;status:string;success:boolean;violations:string[];
    replay:{matched:boolean};server:{attempts:number;retries:number};usage:{interruptions:number;substitutions:number;measured:{usdMicros:number};totals:unknown};
    report:{time:number;revision:number;idle:boolean;sealed:boolean;outcome:string}}[]
}

function observe(w:World){
  const who=defaultAccess(w)
  const frame={time:w.now,supply:readTool(w,who,'query_supply',{}),assets:readTool(w,who,'query_assets',{}).assets,
    inspections:w.events.filter(e=>e.tag==='inspection'&&!e.private).map(e=>e.data)}
  return choose(frame as unknown as Parameters<typeof choose>[0])
}

test('unreported fatigue cannot change policy before powered inspection delivers the reading',()=>{
  const normal=create('range',{family:'sandbox',seed:42}),worn=create('range',{family:'sandbox',seed:42})
  degrade(worn,worn.assets.home,'pump',.58)
  for(const w of [normal,worn]){
    apply(w,defaultAccess(w),{revision:0,key:'inspect',tool:'inspect_equipment',args:{asset:'home',part:'pump'}})
    elapse(w,899)
  }
  assert.deepEqual(observe(normal),observe(worn))
  elapse(normal,1);elapse(worn,1)
  assert.equal(observe(normal),null)
  assert.deepEqual(observe(worn)?.args,{asset:'home',part:'pump',action:'service'})
})

test('partitions exclude aliases, branch root reuse, unfunded duplicates and reselection',t=>{
  const ledger=new Ledger(':memory:');t.after(()=>ledger.db.close())
  const {plan}=study(ledger,['manifest']) as {plan:{strategies:Data[]}}
  for(const bad of [{dev:['broken-supply-chain']},{calibration:['necessary-retreat']},{roots:[13,13,14]},
    {variants:{'successor':'relief'}},{strategies:[plan.strategies[0],{...plan.strategies[0],name:'alias'}]},
    {strategies:[...plan.strategies,{...plan.strategies[1],name:'peers',kind:'peers'}]}]){
    assert.throws(()=>study(ledger,['new','test',JSON.stringify({...plan,...bad})]))
  }
  assert.throws(()=>study(ledger,['jobs','test','dev']),/not released/)
})

test('disposable matched bank: sealed truth, SDK interruption, retry, cold relief, negative cases and private diagnostic',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'expedition-comparison-')),ledger=new Ledger(join(dir,'study.db'))
  t.after(()=>{ledger.db.close();rmSync(dir,{recursive:true,force:true})})
  const store=new ExpeditionStore(ledger),run=(op:string,...args:string[])=>study(ledger,[op,'bank',...args])
  const {plan,protocol}=study(ledger,['manifest']) as {plan:{limits:Data;strategies:Data[]};protocol:Data}
  const negative=['refusal','exhausted','interfaceFailure','simulatorFailure']
  const extra=negative.map(status=>({...plan.strategies[0],name:status,policy:'test-'+status}))
  const p={...plan,calibration:['automation-accident'],strategies:[...plan.strategies,...extra],roots:[75,76,77],limits:{...plan.limits,substitutions:1}}
  const dev=run('new',JSON.stringify(p)) as Jobs
  assert.ok(dev.jobs.every(j=>j.allocated))
  assert.throws(()=>study(ledger,['new','renamed',JSON.stringify({...p,variants:{'necessary-retreat':'relief'}})]),/already allocated/)
  assert.throws(()=>run('freeze'),/development duty/)
  assert.throws(()=>run('freeze',JSON.stringify({...protocol,primary:['one','one']})),/distinct/)
  const desk=['bank','dev','1','one','solo'],firstTurn=await host(ledger,[...desk,'prepare'])
  const handover={tool:'handover',args:{successor:'dawn',reason:'relief',revision:0,key:'final'}}
  const stopped=await host(ledger,[...desk,'respond',String(firstTurn.round)],{
    model:'openai-codex/gpt-6.3-astra',inference:'default',output:JSON.stringify({calls:[handover],stop:true})})
  assert.equal(defaultAccess(store.get(dev.jobs.find(j=>j.strategy==='one')!.id)).actor,'dawn')
  assert.equal(stopped.state,'stop')
  assert.equal((await host(ledger,[...desk,'prepare'])).state,'stop')
  const capped=['bank','dev','1','exhausted','solo'],lastTurn=await host(ledger,[...capped,'prepare'])
  const lastReply=await host(ledger,[...capped,'respond',String(lastTurn.round)],{
    model:'openai-codex/gpt-6.3-astra',inference:'default',output:'{}',
    usage:{provider:'test',receipt:'partial',input:Number(plan.limits.tokens)-1,output:1}})
  assert.equal(lastReply.state,'continue')
  assert.equal((await host(ledger,[...capped,'prepare'])).state,'exhausted')
  await host(ledger,['bank','dev','1','rules'])
  const development=run('report','dev') as Result
  assert.equal(development.runs.find(r=>r.strategy==='idle')?.report.outcome,'failed')
  assert.equal(development.runs.find(r=>r.strategy==='rules')?.success,true)
  const jobs=run('freeze') as Jobs
  const id=(s:string)=>jobs.jobs.find(j=>j.strategy===s)!.id
  const solo=id('one')
  assert.throws(()=>run('freeze'),/sealed/)
  assert.throws(()=>run('report','holdout'),/interim/)
  for(const read of [()=>store.get(solo),()=>store.trace(solo),()=>store.report(solo),()=>store.replay(solo),()=>store.history(solo,null),
    ()=>study(ledger,['diagnose',solo,'0','solo','early','[]'])])assert.throws(read,/sealed|holdout/i)
  assert.deepEqual(matched(ledger.db,solo),[])
  const checkAfterRelease=await verifyReview(t,ledger,solo)
  assert.throws(()=>run('config','holdout','1','team','science'),/role/)
  const broker=(...args:string[])=>host(ledger,['bank','holdout','1','one','solo',...args])
  const respond=(round:unknown,calls:Data[],other:Data={})=>host(ledger,['bank','holdout','1','one','solo','respond',String(round)],{
    model:'openai-codex/gpt-6.3-astra',inference:'default',output:JSON.stringify({calls,note:'old-private-message'}),
    usage:{provider:'test',receipt:`test-${round}`,input:30,output:10,total:40,usdMicros:13},...other})
  // A controller key may coincide with the later operator diagnostic label.
  const note={tool:'team_note',args:{text:'public shift record',revision:0,key:'diagnostic-earlier-0'}}
  const first=await broker('prepare')
  await respond(first.round,[note]) // discard the answer to a committed change
  const retry=await broker('prepare')
  await respond(retry.round,[note],{retry:true})
  const interrupted=await broker('prepare')
  await respond(interrupted.round,[],{interrupted:true})
  const shift=await broker('prepare')
  await respond(shift.round,[{tool:'handover',args:{successor:'dawn',reason:'relief',revision:1,key:'takeover'}}])
  const relief=await broker('prepare')
  assert.equal(JSON.parse(String(relief.user)).actor,'dawn')
  assert.ok(!String(relief.user).includes('old-private-message'))
  await respond(relief.round,[{tool:'query_team',args:{section:'messages'}}])
  const latest=await broker('prepare')
  assert.match(String(latest.user),/public shift record/)
  await broker('interrupt',String(latest.round))
  const cost=(arm:string,status:string,extra:Data={})=>run('cost','holdout','1',arm,JSON.stringify({id:id(arm),source:'test only',
    instrumentation:'sdk-rounds-1',assistance:'none',privileged:false,status,...extra}))
  cost('one','interrupted')
  assert.throws(()=>cost('one','complete'),/sealed/)
  for(const status of negative)cost(status,status,status==='simulatorFailure'?{assistance:'human'}:{})
  ledger.db.prepare("UPDATE expedition_checkpoints SET eventHash='corrupt' WHERE id=? AND revision=0").run(id('interfaceFailure'))
  assert.equal(truthReleased(ledger.db,solo),false)
  await host(ledger,['bank','holdout','1','rules'])
  const result=run('finish') as Result
  assert.ok(result.exploratory);assert.equal(result.comparison.n,1);assert.equal(result.comparison.ties,1)
  assert.equal(result.runs.length,8);assert.ok(result.runs.every(r=>r.seed===77&&r.initial===result.runs[0].initial&&r.report.sealed))
  const by=(s:string)=>result.runs.find(r=>r.strategy===s)!
  assert.equal(by('one').server.attempts,2);assert.equal(by('one').server.retries,1)
  assert.equal(by('one').usage.measured.usdMicros,65);assert.equal(by('one').usage.totals,null)
  assert.equal(by('one').usage.substitutions,1);assert.equal(by('one').usage.interruptions,2)
  assert.ok(by('one').replay.matched&&by('one').violations.includes('missingMeter'))
  assert.equal(by('team').status,'noAttempt');assert.ok(by('team').violations.includes('missingReceipt'))
  assert.ok(by('interfaceFailure').violations.includes('replayMismatch'))
  assert.ok(by('simulatorFailure').violations.includes('assisted'))
  for(const status of negative)assert.equal(by(status).status,status)
  assert.equal(by('rules').success,true);assert.equal(by('idle').server.attempts,0)
  const released=matched(ledger.db,solo)
  assert.equal(released.length,8)
  assert.equal(released.find(r=>r.arm==='team')?.status,'noAttempt')
  assert.ok(released.find(r=>r.arm==='interfaceFailure')?.violations.includes('replayMismatch'))
  const diag=(label:string,calls:Data[])=>study(ledger,['diagnose',solo,'1','solo',label,JSON.stringify(calls)]) as Diagnostic
  const valid=diag('earlier',[{tool:'advance_to_decision',args:{seconds:1}}])
  assert.equal(valid.verdict,'admissible');assert.equal(valid.charges,1);assert.equal(valid.effects.priorAttempts,1)
  const invalid=diag('unknown',[{tool:'dispatch_relief',args:{corridor:'notAssigned'}}])
  assert.equal(invalid.verdict,'rejected');assert.equal(invalid.charges,1)
  assert.equal(diag('search',[{tool:'query_supply',args:{},read:true}]).verdict,'inconclusive')
  assert.equal(diagnostics(ledger.db,solo).length,3)
  await checkAfterRelease()
  assert.deepEqual(run('report','holdout'),JSON.parse(JSON.stringify(result)))
  assert.equal(store.get(solo).spent,2);assert.ok(store.replay(solo).matched)
  assert.throws(()=>run('finish'),/sealed/)
})
