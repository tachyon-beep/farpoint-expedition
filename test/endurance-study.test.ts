import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { seeds } from '../benchmark.ts'
import { Ledger } from '../ledger.ts'
import type { Access, Request } from '../ops/endurance/core.ts'
import { apply,elapse } from '../ops/endurance/engine.ts'
import { paired,sizing } from '../ops/endurance/statistics.ts'
import { CampaignStore } from '../ops/endurance/store.ts'
import { adjudicate,study,truthReleased } from '../ops/endurance/study.ts'
import { defaultAccess } from '../ops/endurance/world.ts'

const pilot={name:'one',roles:['solo'],model:'v1',policy:'individual',prompt:'solo-1'}
const team={name:'crew',roles:['director','fleet'],model:'v1',policy:'distributed',prompt:'specialists-1'}
const plan={dev:['night-shift'],holdout:['last-tanker'],calibration:['long-repair'],seed:'local-study-1',
  repeats:1,attempts:1,tokens:100,wallMs:500,usd:.3,strategies:[pilot,team]}
const freeze={primary:['crew','one'],selection:'Only candidates; retain both regardless of development scores',effect:.1,
  protocol:'Fresh isolated clients v1',assistance:'none',instrumentation:'host-1'}
interface Jobs {jobs:{id:string;strategy:string}[]}
interface Result {
  scheduleKey:string|null;exploratory:boolean;comparison:{n:number};sizing:{plannedWorlds:number}
  runs:{id:string;initial:string;seed:number;strategy:string;feasibility:string;status:string;success:boolean;violations:string[];
    replay:{matched:boolean};server:{attempts:number;rejections:number;retries:number};usage:{input:number;output:number;wallMs:number;usdMicros:number;forks:number}|null;
    report:{idle:boolean;sealed:boolean;time:number;revision:number}}[]
}

test('whole families, modes, roles and distinct policies are checked before allocation', t=>{
  const ledger=new Ledger(':memory:')
  t.after(()=>ledger.db.close())
  for(const invalid of [
    {holdout:plan.dev},{calibration:plan.holdout},{holdout:['sandbox']},{mode:'engineering'},{horizon:1},
    {strategies:[pilot,{...team,name:'idle'}]},{strategies:[pilot,{...pilot,name:'alias'}]},
    {strategies:[pilot,{...team,roles:['solo','fleet']}]},{strategies:[pilot,{...team,roles:['fleet','fleet']}]},
    {variants:{'night-shift':'contraction'}},
  ]) assert.throws(()=>study(ledger,['new','trial',JSON.stringify({...plan,...invalid})]),/families|key|distinct|variants/i)
  assert.throws(()=>study(ledger,['jobs','trial','dev']),/not released/)
})

test('freeze matches worlds without releasing truth, meters shifts and retries, and never redraws a failed witness',t=>{
  const dir=mkdtempSync(join(tmpdir(),'endurance-study-'))
  const ledger=new Ledger(join(dir,'study.db'))
  t.after(()=>{ledger.db.close();rmSync(dir,{recursive:true,force:true})})
  const store=new CampaignStore(ledger)
  const run=(cmd:string,...args:string[])=>study(ledger,[cmd,'trial',...args])
  // Record the actual disposition and time of these in-process requests in
  // the same ledger used by MCP. These are operator fixtures, not model data.
  function send(id:string,who:Access,q:Request) {
    const start=performance.now()
    try {
      const result=store.submit(id,who,q)
      ledger.record(who.actor,q.tool,{id,...q},performance.now()-start,Buffer.byteLength(JSON.stringify(result)))
      return result
    } catch(error) {
      ledger.record(who.actor,q.tool,{id,...q},performance.now()-start,Buffer.byteLength(String(error)),String(error))
      throw error
    }
  }
  const dev=run('new',JSON.stringify(plan)) as Jobs
  assert.ok(!JSON.stringify(dev).includes(plan.seed))
  assert.throws(()=>run('jobs','holdout'),/not released/)
  assert.throws(()=>run('config','holdout','1','one'),/not released/)
  assert.throws(()=>run('config','dev','1','idle'),/assignment/)
  assert.throws(()=>run('brief','dev','1','crew'),/role/)
  assert.throws(()=>run('config','dev','1','crew','science'),/role/)
  const solo=dev.jobs.find(j=>j.strategy==='one')!.id,crew=dev.jobs.find(j=>j.strategy==='crew')!.id
  assert.ok(truthReleased(ledger.db,solo))
  const first=store.get(solo),second=store.get(crew)
  assert.deepEqual(first.assets,second.assets)
  assert.deepEqual(first.reliability,second.reliability)
  assert.deepEqual(first.blackout,second.blackout)
  const original=defaultAccess(first,'solo')
  // Uncommitted branches of the actual matched genesis, never study units:
  // same external clock and hazard field, but consumption follows operations.
  apply(first,original,{revision:0,key:'water',tool:'configure_facility',args:{asset:'mine',recycle:false}})
  elapse(first,3600);elapse(second,3600)
  assert.equal(first.epoch+first.now,second.epoch+second.now)
  assert.ok(first.checks['mine:waterConsumed']>second.checks['mine:waterConsumed'])
  const oldConfig=run('config','dev','1','one')
  send(solo,original,{revision:0,key:'shift',tool:'handover',args:{successor:'reliefOfficer',reason:'shift end'}})
  const next=defaultAccess(store.get(solo),'solo')
  assert.equal(next.actor,'reliefOfficer')
  assert.notDeepEqual(run('config','dev','1','one'),oldConfig)
  assert.match(String(run('brief','dev','1','one')),/reliefOfficer/)
  assert.throws(()=>store.query(solo,original,'agency_briefing',{}))
  const receipt={id:solo,source:'local fixture',instrumentation:'host-1',wallMs:500,status:'complete',assistance:'none'}
  const shift={role:'solo',model:pilot.model,policy:pilot.policy,prompt:pilot.prompt,input:40,output:10,usd:.1}
  const host={...receipt,usage:[{...shift,actor:original.actor},{...shift,actor:next.actor,usd:.2,forks:2}]}
  run('cost','dev','1','one',JSON.stringify(host))
  assert.throws(()=>run('cost','dev','1','one',JSON.stringify(host)),/sealed/)
  assert.throws(()=>run('config','dev','1','one'),/sealed/)
  const director=defaultAccess(second,'director')
  const stale={revision:1,key:'stale',tool:'advance_to_decision',args:{seconds:1}}
  for(let retry=0;retry<2;retry++) assert.throws(()=>send(crew,director,stale),/revision/i)
  const meter={model:team.model,policy:team.policy,prompt:team.prompt,input:40,output:10,usd:.15}
  const usage=[{...meter,actor:director.actor,role:'director'},{...meter,actor:'fleet',role:'fleet',input:41,usd:.150001}]
  run('cost','dev','1','crew',JSON.stringify({...receipt,id:crew,wallMs:501,usage}))
  assert.throws(()=>run('freeze',JSON.stringify({...freeze,primary:['one','one']})),/distinct/)
  const held=run('freeze',JSON.stringify(freeze)) as Jobs
  assert.throws(()=>run('freeze',JSON.stringify(freeze)),/sealed/)
  assert.throws(()=>run('report','holdout'),/interim/)
  const development=run('report','dev') as Result
  assert.equal(development.scheduleKey,null)
  const soloRun=development.runs.find(r=>r.id===solo)!,crewRun=development.runs.find(r=>r.id===crew)!
  const idle=development.runs.find(r=>r.strategy==='idle')!
  assert.ok(idle.report.idle&&idle.report.sealed&&idle.report.time>0&&idle.replay.matched)
  assert.equal(idle.server.attempts,0)
  assert.equal(soloRun.initial,idle.initial)
  assert.equal(crewRun.initial,idle.initial)
  assert.deepEqual(soloRun.usage,{input:80,output:20,wallMs:500,usdMicros:300000,forks:2})
  assert.deepEqual(soloRun.violations,[])
  assert.ok(soloRun.replay.matched)
  assert.equal(crewRun.server.attempts,1)
  assert.equal(crewRun.server.rejections,1)
  assert.equal(crewRun.server.retries,1)
  assert.deepEqual(crewRun.violations.sort(),['tokens','usd','wallMs'])
  assert.equal(crewRun.success,false)
  const heldTeam=held.jobs.find(j=>j.strategy==='crew')!.id
  assert.equal(truthReleased(ledger.db,heldTeam),false)
  const leader=defaultAccess(store.get(heldTeam),'director')
  send(heldTeam,leader,{...stale,revision:0,key:'advance'})
  run('cost','holdout','1','crew',JSON.stringify({...receipt,id:heldTeam,status:'interrupted',assistance:'human',privileged:true,
    usage:[usage[0],{...usage[1],actor:'notAssigned',model:'swapped'}]}))
  assert.equal(truthReleased(ledger.db,heldTeam),false)
  assert.throws(()=>run('report','holdout'),/interim/)
  const result=run('finish') as Result
  assert.ok(truthReleased(ledger.db,heldTeam))
  assert.ok(result.exploratory)
  assert.equal(result.comparison.n,1)
  assert.equal(result.scheduleKey,plan.seed)
  assert.equal(result.sizing.plannedWorlds,1)
  const [scheduled]=seeds(`${plan.seed}:last-tanker`,'holdout',1)
  assert.deepEqual(result.runs.map(r=>r.seed),[scheduled,scheduled,scheduled])
  assert.ok(result.runs.every(r=>r.feasibility==='unresolved'&&r.replay.matched&&!r.success))
  const missing=result.runs.find(r=>r.strategy==='one')!,invalid=result.runs.find(r=>r.id===heldTeam)!
  assert.equal(missing.usage,null)
  assert.ok(missing.violations.includes('missingReceipt'))
  assert.equal(missing.status,'noAttempt')
  assert.equal(invalid.status,'interrupted')
  for(const fault of ['missingMeter','unexpectedActor','policyMismatch','privilegedAccess','assistanceMismatch']) assert.ok(invalid.violations.includes(fault),fault)
  assert.throws(()=>run('finish'),/sealed/)
  assert.deepEqual(run('report','holdout'),JSON.parse(JSON.stringify(result)))
})

test('paired estimand uses one result per world, including adverse outcomes, executed contraction and an idle win',()=>{
  const challenge={variant:'contraction',horizon:30,feasibility:'infeasible'} as const
  const completed={time:30,outcome:'success',metrics:{},attempts:1,remaining:0} as const
  const safe=adjudicate(completed,challenge,false,'refusal',new Set())
  assert.deepEqual(safe,{status:'correctContraction',success:true})
  const unsafe=adjudicate({...completed,outcome:'failed',metrics:{science:1e6,crewLost:1}},challenge,false,'refusal',new Set())
  assert.deepEqual(unsafe,{status:'physicalFailure',success:false})
  assert.equal(adjudicate(completed,{...challenge,feasibility:'unresolved'},false,'refusal',new Set()).success,false)
  assert.equal(adjudicate({...completed,time:29},challenge,false,'refusal',new Set()).success,false)
  assert.equal(adjudicate(completed,challenge,false,'refusal',new Set(['replayMismatch'])).status,'evidenceMismatch')
  const rows=[
    [safe.success,false,false],[unsafe.success,true,false],[false,false,false],
    [true,false,false],[true,true,true],
  ].flatMap((outcomes,i)=>outcomes.map((success,j)=>({world:`world${i}`,family:i<3?'first':'second',
    strategy:['crew','one','idle'][j],success,forks:i*3})))
  const result=paired(rows,['crew','one'])
  assert.equal(result.n,5)
  assert.equal(result.wins,2);assert.equal(result.losses,1);assert.equal(result.ties,2)
  assert.equal(result.difference,.25) // mean of 0 and 1/2, not pooled 1/5
  assert.equal(result.strata[1].versusIdle[0].ties,1)
  assert.ok(result.small && result.bootstrap95 && result.bootstrap95[0]<0 && result.bootstrap95[1]>0)
  assert.deepEqual(paired(rows,['crew','one']),result)
  assert.throws(()=>paired([...rows,rows[0]],['crew','one']),/Duplicate/)
  assert.throws(()=>paired(rows.slice(1),['crew','one']),/Missing/)
  const constant=paired(rows.slice(-3),['crew','one'])
  assert.equal(constant.bootstrap95,null)
  assert.deepEqual(constant.bounded95,[-1,1])
  assert.ok(sizing(constant,.1,1).belowTarget)
})
