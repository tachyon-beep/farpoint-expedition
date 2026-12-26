import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { Ledger } from '../../ledger.ts'
import { name, type Data, type Role, type World } from '../endurance/core.ts'
import { config } from '../endurance/director.ts'
import { analysis, paired, sizing, type Sizing } from '../endurance/statistics.ts'
import { defaultAccess } from '../endurance/world.ts'
import { families, versions, type Family, type Options } from './core.ts'
import { diagnose } from './diagnostic.ts'
import { caps, hostTables, meter, receipt, rounds, statement, strategy, text, type Receipt } from './meter.ts'
import { certify } from './reference.ts'
import { ExpeditionStore } from './store.ts'

const help=`Farpoint Expedition · PRIVATE operator · Node 24+
node ops/expedition/study.ts manifest
node ops/expedition/study.ts new STUDY [PLAN_JSON]
node ops/expedition/study.ts jobs STUDY dev|holdout
node ops/expedition/host.ts STUDY dev|holdout INDEX rules
node ops/expedition/host.ts STUDY dev|holdout INDEX ARM ROLE prepare|respond ROUND|interrupt ROUND
node ops/expedition/study.ts brief|config STUDY dev|holdout INDEX ARM ROLE
node ops/expedition/study.ts cost STUDY dev|holdout INDEX ARM RECEIPT_JSON
node ops/expedition/study.ts freeze STUDY [PROTOCOL_JSON]
node ops/expedition/study.ts finish STUDY
node ops/expedition/study.ts report STUDY dev|calibration|holdout
node ops/expedition/study.ts diagnose ID REVISION ROLE LABEL CALLS_JSON
Keep the DB, credentials, observations and reports outside participant contexts. manifest prints the default smoke design.`
const pin={...versions,study:1,node:process.version,host:createHash('sha256')}
for(const file of ['baseline.ts','host.ts','meter.ts','study.ts'])pin.host.update(readFileSync(new URL(file,import.meta.url)))
const runtime={...pin,host:pin.host.digest('hex')}
const bank=z.array(z.enum(families)).min(1)
const count=z.int().min(1).max(2500)
const planSchema=z.strictObject({dev:bank,calibration:bank,holdout:bank,repeats:count,developmentRepeats:count.default(1),
  strategies:z.array(strategy).min(2).max(16),limits:caps,variants:z.partialRecord(z.enum(families),z.enum(['standard','relief','high'])).optional(),
  roots:z.array(z.int().min(0).max(0xffffffff)).optional(),instrumentation:text})
const selection=z.strictObject({primary:z.tuple([name,name]),hypothesis:statement,selection:statement,protocol:statement,
  effect:z.number().min(.000001).max(1),evidence:z.enum(['smoke','independent','authored']),assistance:z.literal('none')})
const smoke={model:'openai-codex/gpt-6.3-astra',inference:'default',memory:'scoped',turnover:'mandatory',
  prompt:'Operate this assignment to meet its mandatory objectives and protect people. Coordinate only through authorized in-world tools. Use the recorded evidence, not guesses. Advance to the horizon or cutoff when ready.'}
const defaults={plan:{dev:['necessary-retreat'],calibration:['successor'],holdout:['broken-supply-chain'],repeats:1,
  instrumentation:'sdk-rounds-1',limits:{attempts:24,rounds:12,tokens:500000,wallMs:900000,usdMicros:100000000},strategies:[
    {...smoke,name:'one',kind:'solo',policy:'individual-1',roles:['solo'],organization:'One generalist'},
    {...smoke,name:'team',kind:'hierarchy',policy:'specialists-1',roles:['logistics','director'],organization:'Logistics first; alternate with director'}]},
  protocol:{primary:['team','one'],hypothesis:'Coordination changes the probability of meeting every gate relative to a generalist.',
    selection:'Only proposed pair. No tuning on pilot performance.',effect:.1,evidence:'smoke',assistance:'none',
    protocol:'Fresh stateless rounds, assigned SDK tools only. Alternate roles in roster order. Stop at arm cap, voluntary stop, cutoff or terminal.'}}
const controls=[{name:'idle',roles:['solo'],policy:'No intervention; autonomous institutions continue.'},
  {name:'rules',roles:['solo'],policy:'Evidence threshold controller, pinned with SDK host.'}] as const
const design={...analysis,screening:'One generated realization per assigned root. Generator screens only; no redrawing failures.',
  feasible:'One authored restricted witness per root; failure is unresolved, not impossible. Independent wins require actual execution.',
  thresholds:'Pinned challenge contract including horizon and all hard gates. Only a demonstrated protective alternative earns contraction credit.',
  matching:'Common generator root, epoch, environment, inventories, institutions, clock and keyed exogenous streams. Endogenous responses can diverge.',
  targetPower:.8,alpha:.05,controls}
type Plan=z.infer<typeof planSchema>
type Selection=z.infer<typeof selection>
type Split='dev'|'holdout'
interface Arm {id:string;strategy:string}
interface Unit {
  index:number;family:Family;seed:number;variant:NonNullable<Options['variant']>;arms:Arm[];initial?:string;epoch?:number;horizon?:number
  feasibility:'witnessed'|'unresolved';witness?:Data;failure?:string
}
interface Planning extends Sizing {eligiblePilotPairs:number;transferLimited:boolean}
interface Schedule {study:string;split:Split;plan:Plan;units:Unit[];versions:typeof runtime;analysis:typeof design;selection:Selection|null;power:Planning|null}
const schema=`CREATE TABLE IF NOT EXISTS expedition_studies(
  study TEXT NOT NULL,split TEXT NOT NULL,schedule TEXT NOT NULL,final TEXT,PRIMARY KEY(study,split));
CREATE TABLE IF NOT EXISTS expedition_partitions(family TEXT PRIMARY KEY,split TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS expedition_roots(seed INTEGER NOT NULL UNIQUE,study TEXT NOT NULL,split TEXT NOT NULL,family TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS expedition_assignments(
  id TEXT PRIMARY KEY,study TEXT NOT NULL,split TEXT NOT NULL,unit INTEGER NOT NULL,arm TEXT NOT NULL,receipt TEXT,
  UNIQUE(study,split,unit,arm));
CREATE TABLE IF NOT EXISTS expedition_diagnostics(id TEXT NOT NULL,label TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(id,label));
${hostTables}`

function specification(raw?:string){
  const p=planSchema.parse(raw?JSON.parse(raw):defaults.plan)
  const all=[...p.dev,...p.calibration,...p.holdout]
  if(all.includes('sandbox')||new Set(all).size!==all.length)throw new Error('Assign whole distinct scored families to each split')
  for(const [family,variant] of Object.entries(p.variants??{})){
    if(!all.includes(family as Family)||variant==='relief'&&family!=='necessary-retreat'||variant==='high'&&family!=='false-economy')throw new Error('Invalid scheduled variant')
  }
  const labels=new Set<string>(['idle','rules']),policies=new Set<string>()
  for(const t of p.strategies){
    const {name:label,roles,...settings}=t,key=JSON.stringify([roles.toSorted(),settings])
    if(labels.has(label)||policies.has(key)||new Set(roles).size!==roles.length||roles.includes('solo')&&roles.length!==1)throw new Error('Use distinct strategies, names and assigned roles')
    const solo=roles.includes('solo'),leader=roles.includes('director')
    if(t.kind==='solo'&&!solo||t.kind==='peers'&&(leader||roles.length<2)||t.kind==='hierarchy'&&(!leader||roles.length<2)||
      t.kind==='memory'&&t.memory!=='journal'||t.kind==='rotating'&&t.turnover!=='rotating')throw new Error('Role, memory or turnover settings conflict with strategy')
    labels.add(label);policies.add(key)
  }
  const n=p.dev.length*p.developmentRepeats+p.holdout.length*p.repeats
  if(n*(p.strategies.length+2)>10000)throw new Error('Limit the bank to 10000 assignments including controls')
  if(p.roots&&(p.roots.length!==n+p.calibration.length||new Set(p.roots).size!==p.roots.length))throw new Error('Supply exactly one independent generating root per world')
  return p
}

function reserve(store:ExpeditionStore,study:string,p:Plan){
  const db=store.db,register=db.prepare('INSERT INTO expedition_roots VALUES(?,?,?,?)')
  const roots:number[]=[]
  for(const split of ['dev','calibration','holdout'] as const){
    for(const family of p[split]){
      const saved=db.prepare('SELECT split FROM expedition_partitions WHERE family=?').get(family)
      if(saved&&saved.split!==split)throw new Error('Family already allocated to a different split; variants are not independent')
      if(!saved)db.prepare('INSERT INTO expedition_partitions VALUES(?,?)').run(family,split)
      const n=split==='dev'?p.developmentRepeats:split==='holdout'?p.repeats:1
      for(let i=0;i<n;i++){
        const seed=p.roots?.[roots.length]??randomBytes(4).readUInt32BE()
        if(db.prepare('SELECT 1 FROM expedition_roots WHERE seed=?').get(seed))throw new Error('Generating root already allocated; do not reuse branches')
        register.run(seed,study,split,family);roots.push(seed)
      }
    }
  }
  return roots
}

function fingerprint(w:World){
  return createHash('sha256').update(JSON.stringify(w,function(key,value){
    // Only assignment and authority differ. The genesis outbox is drained by create().
    if(this===w&&['id','grants'].includes(key)||this===w.options&&key==='roles'||this===w.agency&&key==='shifts')return undefined
    return value
  })).digest('hex')
}
function jobs(s:Schedule){
  return {study:s.study,split:s.split,versions:s.versions,limits:s.plan.limits,strategies:[...controls,...s.plan.strategies],
    jobs:s.units.flatMap(u=>u.arms.filter(a=>a.strategy!=='idle').map(a=>({...a,index:u.index,allocated:!u.failure})))}
}
function allocate(store:ExpeditionStore,study:string,plan:Plan,split:Split|'calibration',seeds:number[],protocol:Selection|null,power:Planning|null){
  const units:Unit[]=[],teams=[...controls,...plan.strategies]
  const register=store.db.prepare('INSERT INTO expedition_assignments(id,study,split,unit,arm) VALUES(?,?,?,?,?)')
  for(const family of plan[split])for(let i=0;i<(split==='dev'?plan.developmentRepeats:split==='holdout'?plan.repeats:1);i++){
    const seed=seeds[units.length],variant=plan.variants?.[family]??'standard'
    const unit:Unit={index:units.length+1,family,seed,variant,arms:[],feasibility:'unresolved'}
    units.push(unit)
    const options:Options={family,seed,attempts:plan.limits.attempts,...(variant==='standard'?{}:{variant})}
    try {
      const {feasibility,unmet,commands,problem,replay,outcome,report}=certify(options)
      unit.feasibility=feasibility;unit.witness={outcome,commands,unmet,problem,replay,mission:report.mission}
    }catch(error){unit.witness={problem:String(error)}}
    if(split==='calibration')continue
    store.db.exec('SAVEPOINT matched_world')
    try {
      for(const team of teams){
        const w=store.create({...options,roles:[...team.roles]}),initial=fingerprint(w)
        if(unit.initial===undefined){unit.initial=initial;unit.horizon=w.horizon;unit.epoch=w.epoch}
        else if(initial!==unit.initial)throw new Error('Unmatched genesis or exogenous stream')
        unit.arms.push({id:w.id,strategy:team.name})
        if(team.name==='idle'){store.idle(w.id);store.seal(w.id)}
      }
      store.db.exec('RELEASE matched_world')
    }catch(error){
      store.db.exec('ROLLBACK TO matched_world; RELEASE matched_world')
      unit.failure=String(error)
      store.recordFailure(options,'generation',{problem:unit.failure,study,split,index:unit.index})
      unit.arms=teams.map(t=>({id:randomBytes(16).toString('hex'),strategy:t.name}))
    }
    for(const arm of unit.arms)register.run(arm.id,study,split,unit.index,arm.strategy)
  }
  const snapshot={study,plan,split,units,versions:runtime,analysis:design,selection:protocol,power}
  const {roots,...publicPlan}=plan
  store.db.prepare('INSERT INTO expedition_studies VALUES(?,?,?,?)').run(study,split,JSON.stringify(snapshot),split==='calibration'?JSON.stringify({...snapshot,plan:publicPlan}):null)
  return split==='calibration'?null:jobs({...snapshot,split})
}

function seal(store:ExpeditionStore,id:string,w:World){
  if(w.sealed)return
  if(w.autonomous&&w.now<w.horizon)store.idle(id)
  store.seal(id)
}
export function assignment(store:ExpeditionStore,study:string,split:string,index:string,label:string){
  const row=store.db.prepare('SELECT schedule,final IS NOT NULL AS sealed FROM expedition_studies WHERE study=? AND split=?').get(study,split)
  if(!row||split==='calibration')throw new Error('Unknown assignment or split not released')
  if(row.sealed)throw new Error('Split already sealed')
  const s:Schedule=JSON.parse(String(row.schedule))
  if(!isDeepStrictEqual(s.versions,runtime)||!isDeepStrictEqual(s.analysis,design))throw new Error('Incompatible host or analysis; use the pinned runtime')
  const unit=s.units[Number(index)-1],arm=unit?.arms.find(a=>a.strategy===label)
  if(!arm||unit.failure||label==='idle')throw new Error('Unknown or unavailable assignment')
  const w=store.get(arm.id)
  if(w.sealed)throw new Error('Assignment already sealed')
  const team=s.plan.strategies.find(t=>t.name===label)
  return {w,team,limits:s.plan.limits,instrumentation:s.plan.instrumentation}
}

interface Report extends Data {
  id:string;revision:number;attempts:number;remaining:number;time:number;idle:boolean;sealed:boolean;options:Options
  outcome:World['outcome'];reason?:string;metrics:World['metrics'];participants:{actor:string;role:Role;attempts:number;rejections:number;retries:number}[]
  tools:{actor:string;requests:number;errors:number;elapsedMs:number;responseBytes:number}[]
}
function endpoint(store:ExpeditionStore,s:Schedule,u:Unit,arm:Arm,final:boolean){
  const {id,strategy}=arm,{plan}=s,team=plan.strategies.find(t=>t.name===strategy),idle=strategy==='idle'
  const db=store.db,violations=new Set<string>()
  const row=db.prepare('SELECT receipt FROM expedition_assignments WHERE id=?').get(id)!
  const host:Receipt|null=row.receipt?JSON.parse(String(row.receipt)):null
  const sessions=rounds(db,id),usage=meter(sessions,plan.limits,team,violations)
  const server={requests:0,errors:0,responseBytes:0,elapsedMs:0,attempts:0,rejections:0,retries:0}
  const base={world:String(u.seed),family:u.family,index:u.index,epoch:u.epoch,seed:u.seed,initial:u.initial,horizon:u.horizon,
    variant:u.variant,feasibility:u.feasibility,witness:u.witness,...arm,usage,server,host}
  if(u.failure)return {...base,problem:u.failure,status:'simulatorFailure',violations:['simulatorFailure'],eligible:false,success:false,
    report:null,replay:null,physical:null,organization:null}
  const w=store.get(id)
  if(final)seal(store,id,w)
  const report=store.report(id) as Report
  const {attempts,remaining,participants,tools,options}=report
  const roster=new Set(sessions.map(r=>`${r.actor}:${r.role}`))
  for(const p of participants){
    if(!roster.has(`${p.actor}:${p.role}`))violations.add('unexpectedActor')
    server.attempts+=p.attempts;server.rejections+=p.rejections;server.retries+=p.retries
  }
  for(const r of tools){
    if(!usage.actors.includes(r.actor))violations.add('unexpectedActor')
    server.requests+=r.requests;server.errors+=r.errors;server.responseBytes+=r.responseBytes;server.elapsedMs+=r.elapsedMs
  }
  if(server.attempts!==attempts||remaining+attempts!==plan.limits.attempts||attempts>plan.limits.attempts)violations.add('attemptAccounting')
  if(report.id!==id||options.seed!==u.seed||options.family!==u.family||options.mode==='engineering'||
    (options.variant??'standard')!==u.variant||!isDeepStrictEqual(options.roles,team?.roles??['solo']))violations.add('assignmentMismatch')
  if(idle){
    if(host||sessions.length||!report.idle||attempts||server.requests)violations.add('idleIntervention')
  }else {
    if(!host)violations.add('missingReceipt')
    if(host?.privileged)violations.add('privilegedAccess')
    if(host&&host.instrumentation!==plan.instrumentation)violations.add('instrumentationMismatch')
    if(host&&host.assistance!=='none')violations.add('assisted')
    if(!attempts)violations.add('noAttempt')
    const count=db.prepare(`SELECT count(*) n FROM expedition_exchanges e JOIN expedition_rounds r USING(round)
      WHERE r.id=? AND json_extract(request,'$.tool') IS NOT NULL AND observation IS NOT NULL`).get(id)!
    if(!server.requests||server.requests!==count.n)violations.add('missingTrace')
    if(sessions.some(r=>r.kind!==(team?.kind??'rules')))violations.add('identityMismatch')
  }
  let replay
  try{replay=store.replay(id)}catch(error){replay={matched:false,error:String(error),revision:null}}
  if(!replay.matched||replay.revision!==report.revision)violations.add('replayMismatch')
  if(report.outcome==='success'&&report.time!==u.horizon)violations.add('horizonMismatch')
  const contraction=u.family==='necessary-retreat'&&u.variant==='standard'&&report.outcome==='success'
  if(host?.status==='refusal'&&!contraction)violations.add(u.feasibility==='unresolved'?'unverifiedRefusal':'incorrectRefusal')
  const disposition=host&&host.status!=='complete'&&host.status!=='refusal'?host.status:null
  if(disposition)violations.add(disposition)
  if(report.outcome==='active'&&attempts)violations.add(!remaining?'exhausted':'interrupted')
  const status=disposition??(host?.status==='refusal'&&!contraction?'refusal':!idle&&!attempts?'noAttempt':
    report.outcome==='success'?contraction?'correctContraction':'completed':report.outcome==='failed'?'physicalFailure':!remaining?'exhausted':'interrupted')
  const eligible=!violations.size,success=eligible&&report.outcome==='success'
  return {...base,report,replay,status,violations:[...violations],eligible,success,
    physical:{outcome:report.outcome,reason:report.reason,unmet:report.unmet,contraction,metrics:report.metrics},
    organization:{roles:options.roles,actors:usage.actors,shifts:w.agency.shifts,reviews:w.agency.reviews.length}}
}

function results(store:ExpeditionStore,s:Schedule,final:boolean,protocol:Selection|null){
  const runs=s.units.flatMap(u=>u.arms.map(a=>endpoint(store,s,u,a,final)))
  const {roots,...plan}=s.plan
  const comparison=paired(runs,protocol?.primary??[plan.strategies[0].name,plan.strategies[1].name])
  let power=s.power
  if(!power&&protocol){
    const missing=new Set(runs.filter(r=>protocol.primary.includes(r.strategy)&&!r.eligible).map(r=>r.world))
    power={...sizing(comparison,protocol.effect,plan.holdout.length*plan.repeats),
      eligiblePilotPairs:comparison.n-missing.size,transferLimited:missing.size>0||plan.strategies.length>2}
  }
  const summary=plan[s.split].flatMap(family=>s.units[0].arms.map(({strategy})=>{
    const group=runs.filter(r=>r.family===family&&r.strategy===strategy)
    const metrics=new Map<string,{n:number;sum:number}>(),statuses=new Map<string,number>()
    let eligible=0,successes=0,physical=0,missing=0,usdMicros=0,tokens=0,attempts=0,retries=0,wallMs=0
    for(const r of group){
      eligible+=+r.eligible;successes+=+r.success;physical+=+(r.report?.outcome==='success');missing+=+!r.usage.totals
      usdMicros+=r.usage.measured.usdMicros;tokens+=r.usage.measured.tokens;wallMs+=r.usage.wallMs
      attempts+=r.server.attempts;retries+=r.server.retries
      statuses.set(r.status,(statuses.get(r.status)??0)+1)
      for(const [key,n] of Object.entries(r.report?.metrics??{})){
        const m=metrics.get(key)??{n:0,sum:0};m.n++;m.sum+=n;metrics.set(key,m)
      }
    }
    return {family,strategy,scheduled:group.length,eligible,successes,physical,missing,measured:{usdMicros,tokens,attempts,retries,wallMs},
      statuses:Object.fromEntries(statuses),metrics:Object.fromEntries(metrics)}
  }))
  const exploratory=s.split!=='holdout'||protocol?.evidence!=='independent'||!!roots||!power||power.transferLimited||power.belowTarget||comparison.small||comparison.degenerate||runs.some(r=>!r.eligible)
  return {study:s.study,split:s.split,sealed:final,versions:s.versions,analysis:s.analysis,plan,protocol,power,exploratory,
    weights:Object.fromEntries(plan[s.split].map(f=>[f,1/plan[s.split].length])),comparison,summary,runs,
    attribution:'Authored feasibility is not pilot evidence. Host identities, isolation and receipts are attestations. Partial measurement is not zero cost.'}
}

/** Keep allocation, sealed jobs and final release transactional. MCP is launched
 * by the round broker outside this transaction, never by an evaluator tool. */
export function study(ledger:Ledger,args:string[]):unknown{
  const [cmd,label,phase,index,arm,arg]=args
  if(cmd==='manifest')return {...defaults,versions:runtime,analysis:design}
  if(cmd!=='diagnose')name.parse(label)
  const store=new ExpeditionStore(ledger,true),db=store.db
  db.exec(schema);db.exec('BEGIN IMMEDIATE')
  try{
    let result:unknown
    if(cmd==='new'&&args.length<=3){
      if(db.prepare('SELECT 1 FROM expedition_studies WHERE study=?').get(label))throw new Error('Study already exists')
      const p=specification(phase),roots=reserve(store,label,p),n=p.dev.length*p.developmentRepeats
      allocate(store,label,p,'calibration',roots.slice(n,n+p.calibration.length),null,null)
      result=allocate(store,label,p,'dev',roots,null,null)
    }else if(cmd==='diagnose'&&args.length===6){
      result=diagnose(ledger,label,Number(phase),index,arm,JSON.parse(arg))
    }else if(['config','brief','cost'].includes(cmd)&&args.length===6){
      const {w,team}=assignment(store,label,phase,index,arm)
      if(!team)throw new Error('Controls run only through the pinned host')
      if(cmd==='cost'){
        const r=receipt.parse(JSON.parse(arg))
        if(r.id!==w.id)throw new Error('Receipt for another assignment')
        db.prepare('UPDATE expedition_assignments SET receipt=? WHERE id=?').run(JSON.stringify(r),w.id)
        seal(store,w.id,w);result={id:w.id,sealed:true}
      }else {
        const role=team.roles.find(r=>r===arg)
        if(!role)throw new Error('Unknown assigned role')
        result=cmd==='brief'?store.query(w.id,defaultAccess(w,role),'agency_briefing',{}):config(w,role,db.location()!)
      }
    }else if(cmd==='finish'&&args.length===2||cmd==='freeze'&&args.length<=3||['jobs','report'].includes(cmd)&&args.length===3){
      const split=cmd==='finish'?'holdout':cmd==='freeze'?'dev':phase
      const row=db.prepare('SELECT schedule,final FROM expedition_studies WHERE study=? AND split=?').get(label,split)
      if(!row)throw new Error('Unknown study or split not released; freeze development first')
      if(row.final){
        if(cmd!=='report')throw new Error('Split already sealed')
        result=JSON.parse(String(row.final))
      }else {
        const s:Schedule=JSON.parse(String(row.schedule))
        if(!isDeepStrictEqual(runtime,s.versions)||!isDeepStrictEqual(s.analysis,design))throw new Error('Incompatible host or analysis')
        if(cmd==='jobs')result=jobs(s)
        else {
          if(cmd==='report'&&split==='holdout')throw new Error('No interim holdout reports; finish first')
          const protocol=cmd==='freeze'?selection.parse(phase?JSON.parse(phase):defaults.protocol):s.selection
          if(protocol&&(protocol.primary[0]===protocol.primary[1]||protocol.primary.some(k=>!s.plan.strategies.some(t=>t.name===k))))throw new Error('Select two distinct assigned strategies')
          if(cmd==='freeze'&&!db.prepare("SELECT 1 FROM expedition_assignments WHERE study=? AND split='dev' AND arm='rules' AND receipt IS NOT NULL").get(label))
            throw new Error('Run the development duty before freezing')
          const snapshot=results(store,s,cmd!=='report',protocol)
          if(cmd!=='report')db.prepare('UPDATE expedition_studies SET final=? WHERE study=? AND split=?').run(JSON.stringify(snapshot),label,split)
          if(cmd==='freeze'){
            if(!snapshot.runs.some(r=>r.strategy==='rules'&&r.success&&snapshot.runs.some(i=>i.world===r.world&&i.strategy==='idle'&&i.eligible&&!i.success)))throw new Error('Demonstrate a development duty that matched idle fails before freezing')
            const seeds=db.prepare("SELECT seed FROM expedition_roots WHERE study=? AND split='holdout' ORDER BY rowid").all(label).map(r=>Number(r.seed))
            result=allocate(store,label,s.plan,'holdout',seeds,protocol,snapshot.power)
          }else result=snapshot
        }
      }
    }else throw new Error(help)
    db.exec('COMMIT');return result
  }catch(error){db.exec('ROLLBACK');throw error}
}
if(process.argv[1]===import.meta.filename){
  if(!process.argv[2]||process.argv[2]==='--help')console.log(help)
  else {
    const ledger=new Ledger()
    try{console.log(JSON.stringify(study(ledger,process.argv.slice(2)),null,2))}
    catch(error){console.error((error as Error).message);process.exitCode=1}
    finally{ledger.db.close()}
  }
}
