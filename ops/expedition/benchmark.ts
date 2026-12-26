import assert from 'node:assert/strict'
import { channel } from 'node:diagnostics_channel'
import { mkdtempSync, rmSync, statfsSync } from 'node:fs'
import { cpus, release, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'
import { Ledger } from '../../ledger.ts'
import { DAY, type Data } from '../endurance/core.ts'
import { defaultAccess } from '../endurance/world.ts'
import { versions, x, type RunKind } from './core.ts'
import { allocate, operate } from './reference.ts'
import { charter } from './charter.ts'
import { ExpeditionStore } from './store.ts'

const p95=(values:number[])=>values.sort((a,b)=>a-b)[Math.ceil(.95*values.length)-1]
const sum=(values:number[])=>values.reduce((a,b)=>a+b,0)
const commits=channel('farpoint.campaign.commit')
/** A full single-process run, not a synthetic coast. The observer measures
 * SQLite write transactions separately from integrated step + durable reply. */
function run(store:ExpeditionStore,kind:RunKind){
  const {db}=store,options={family:'first-thousand-days',seed:42} as const
  const start=allocate(store,options),who=defaultAccess(start),id=start.id
  const timings:number[]=[],sample=(ms:unknown)=>timings.push(Number(ms))
  commits.subscribe(sample)
  const before=performance.now()
  const {commands,problem}=operate(store,id,who,d=>charter.plan(d,kind))
  const interactiveMs=performance.now()-before
  const boundary=store.get(id)
  if(boundary.autonomous)store.idle(id)
  const elapsedMs=performance.now()-before
  commits.unsubscribe(sample)
  const w=store.get(id),state=x(w),role=defaultAccess(w),reads:number[]=[]
  const report=store.report(id),domains=report.domains as Data
  let bytes=0
  for(let i=0;i<100;i++){
    const then=performance.now(),raw=JSON.stringify(store.query(id,role,'agency_briefing',{}))
    reads.push(performance.now()-then);bytes=Math.max(bytes,Buffer.byteLength(raw))
  }
  const history=state.flight.history,advance=commands.filter(c=>c.tool==='advance_to_decision').map(c=>c.ms)
  const size=(table:string,column:string)=>db.prepare(`SELECT count(*) AS n,sum(length(CAST(${column} AS BLOB))) AS bytes FROM expedition_${table} WHERE id=?`).get(id)
  const growth=db.prepare(`SELECT revision,time,length(CAST(root AS BLOB)) AS rootBytes,eventHash FROM expedition_checkpoints WHERE id=? AND (revision=0 OR time IN (?,?,?,?)) ORDER BY revision`)
    .all(id,500*DAY,900*DAY,960*DAY,1000*DAY)
  const manifest={id,versions,options,kind,node:process.version,os:release(),cpu:cpus()[0].model,cores:cpus().length,ram:totalmem(),
    fileSystem:statfsSync(db.location()!).type,storage:'local SQLite WAL; one process; one system per run',fingerprint:state.system.fingerprint,
    elapsedMs,interactiveMs,advanceMs:sum(advance),slices:advance.length,slowestSliceMs:Math.max(...advance),commitMs:sum(timings),
    commits:timings.length,commitP95ms:p95(timings),statusP95ms:p95(reads),briefingBytes:bytes,peakRssKiB:process.resourceUsage().maxRSS,
    time:w.now,assets:Object.keys(w.assets).length,personnel:Object.keys(w.roster).length,sampleEvery:w.options.cadence,
    routes:Object.values(state.cadence.programs).map(p=>({period:p.period,completed:p.completed})),
    activeSeconds:w.metrics.activeSeconds,feedbackSeconds:sum(history.map(f=>f.end-f.start)),controllerCycles:sum(history.map(f=>f.cycles)),
    flights:history.length,receipts:state.cadence.receipts.length,events:size('events','event'),records:size('records','body'),
    checkpoints:size('checkpoints','root'),growth,attempts:w.spent,cost:report.cost,account:domains.charter,
    outcome:w.outcome,unmet:w.unmet,firstMisses:state.failed,problem,tail:w.tail}
  console.log(JSON.stringify(manifest))
  if(problem||w.outcome!==(kind==='adverse'?'failed':'success')){
    console.error(JSON.stringify({problem,services:domains.cadence,flights:domains.flight,last:commands.slice(-6),
      failures:w.orders.filter(o=>o.state!=='confirmed').map(o=>({tool:o.tool,asset:o.asset,state:o.state,result:o.result}))}))
    throw Error(`Gate failure in ${id}: ${problem??w.reason}`)
  }
  assert.equal(w.now,1000*DAY);assert.ok(bytes<=8192);assert.ok(manifest.statusP95ms<100)
  store.seal(id)
  const from=[0,...[500,900,960].map(day=>Number(growth.find(s=>s.time===day*DAY)!.revision))]
  const replays=from.map(revision=>({from:revision,...store.replay(id,revision)}))
  console.log(JSON.stringify({id,replays}));assert.ok(replays.every(r=>r.matched))
}
if(import.meta.main){
  const kind=process.argv[2]??'positive'
  if(kind!=='positive'&&kind!=='alternative'&&kind!=='adverse')throw Error('Use positive, alternative or adverse')
  const dir=process.env.FARPOINT_DB?undefined:mkdtempSync(join(tmpdir(),'expedition-benchmark-'))
  const ledger=new Ledger(dir?join(dir,'bench.db'):process.env.FARPOINT_DB)
  try{run(new ExpeditionStore(ledger),kind)}finally{ledger.db.close();if(dir)rmSync(dir,{recursive:true,force:true})}
}
