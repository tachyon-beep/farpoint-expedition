import { randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { DatabaseSync } from 'node:sqlite'
import type { Ledger } from '../ledger.ts'
import { bodies } from '../sim/orbit.ts'
import { vessels } from '../sim/universe.ts'
import { elapse, makeOperation, submit } from './control.ts'
import { member } from './authority.ts'
import { Rejection, version, type Agency, type Options, type Report, type Result, type Role, type Submission } from './model.ts'

interface Row { state:string; initial:string; budget:number; spent:number; sealed:number; public:number; idle:number }
const decode=(text:string):Agency=>JSON.parse(text)
function runIdle(a:Agency) {
  while(a.outcome==='active') elapse(a,a.case.horizon-a.now,'solo')
}
function score(a:Agency) {
  const all=vessels(a.run),m={...a.metrics},b=bodies[a.case.world]
  const truth={mu:b.mu,surfaceDensity:b.rho,scaleHeight:b.scaleHeight,radius:b.radius}
  let covered=0
  for(const {value,uncertainty,parameter} of a.estimates) {
    const error=Math.abs(value-truth[parameter])
    m[`${parameter}AbsoluteError`]=error
    m[`${parameter}StandardizedError`]=error/uncertainty
    if(error<=uncertainty) covered++
  }
  if(a.estimates.length) m.estimateCoverage=covered/a.estimates.length
  if(a.cleared!==undefined) m.recoverySeconds=a.cleared-(a.injected??0)
  const sum=(fn:(s:typeof all[number])=>number)=>all.reduce((v,s)=>v+fn(s),0)
  m.vehiclesLost=a.run.universe!.losses.length
  m.crewAlive=sum(s=>s.ship.crew.length);m.crewLost=sum(s=>s.ship.lost.length)
  m.science=a.surveys.length*10;m.brownouts=sum(s=>s.power.brownouts);m.resets=sum(s=>s.flight.plant!.boots)
  m.chargeWh=sum(s=>s.power.charge);m.oxygenKg=sum(s=>s.flight.plant!.oxygen);m.waterKg=sum(s=>s.flight.plant!.water);m.foodKg=sum(s=>s.ship.supplies)
  m.safetyViolations+=sum(s=>Number(s.flight.env!.damaged)+Number(s.flight.plant!.incapacitated)+Number(s.power.arrays==='broken'))+m.vehiclesLost
  m.propellantKg=sum(s=>s.flight.stages.reduce((n,t)=>n+t.fuel,0));m.deltaVSpent=sum(s=>s.flight.expended)
  m.peakQ=Math.max(...all.map(s=>s.flight.peakQ));m.peakG=Math.max(...all.map(s=>s.flight.peakG));m.peakHeat=Math.max(...all.map(s=>s.flight.peakHeat))
  m.fuelMade=sum(s=>s.ship.made);m.oreMined=sum(s=>s.ship.mined);m.procurement=a.run.frontier!.cost
  m.captures=a.run.universe!.captures;m.returnedFrames=a.sampleSeq
  return m
}

// Latest JSON snapshot for fast resume, deterministic genesis and accepted
// actions for replay. Idempotency receipts (including charged rejections) are
// committed in the same write transaction. Pilots cannot access this API.
export class ControlStore {
  db:DatabaseSync
  constructor(ledger:Ledger) {
    this.db=ledger.db
    this.db.exec(`CREATE TABLE IF NOT EXISTS operations(
      id TEXT PRIMARY KEY, initial TEXT NOT NULL, state TEXT NOT NULL, budget INTEGER NOT NULL,
      spent INTEGER NOT NULL DEFAULT 0, sealed INTEGER NOT NULL DEFAULT 0, public INTEGER NOT NULL, idle INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS interventions(
        id TEXT NOT NULL, actor TEXT NOT NULL, role TEXT NOT NULL, token TEXT NOT NULL, revision INTEGER,
        payload TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(id, actor, role, token), UNIQUE(id,revision));`)
  }
  private transact<T>(fn:()=>T):T {
    if(this.db.isTransaction) return fn()
    this.db.exec('BEGIN IMMEDIATE')
    try {const result=fn();this.db.exec('COMMIT');return result}
    catch(e) {this.db.exec('ROLLBACK');throw e}
  }
  private row(id:string):Row {
    const row=this.db.prepare('SELECT * FROM operations WHERE id=?').get(id)
    if(!row) throw new Rejection('UNKNOWN_OPERATION','Unknown operation')
    return row as unknown as Row
  }
  create(options:Options,open=false) {
    const id=randomBytes(8).toString('hex'), a=makeOperation(id,options)
    this.db.prepare('INSERT INTO operations(id,initial,state,budget,public) VALUES(?,?,?,?,?)')
      .run(id,JSON.stringify(a.options),JSON.stringify(a),a.options.attempts??200,+open)
    return a
  }
  get(id:string) {return decode(this.row(id).state)}
  session(id:string,role:Role,bound:boolean) {
    const row=this.row(id)
    if(!bound && !row.public) throw new Rejection('FORBIDDEN','Operator assignment required')
    const a=decode(row.state);member(a,role)
    return {a,remaining:row.budget-row.spent,sealed:!!row.sealed}
  }
  seal(id:string) {
    if(!this.db.prepare('UPDATE operations SET sealed=1 WHERE id=?').run(id).changes) throw new Rejection('UNKNOWN_OPERATION','Unknown operation')
  }
  idle(id:string) {
    return this.transact(()=>{
      const row=this.row(id),a=decode(row.state)
      if(row.sealed || row.spent || row.idle || a.revision) throw new Error('Idle control requires an untouched assignment')
      runIdle(a)
      this.db.prepare('UPDATE operations SET idle=1, state=? WHERE id=?').run(JSON.stringify(a),id)
      return this.report(id)
    })
  }
  submit(id:string,actor:string,role:Role,request:Submission,open=false):Result {
    const disposition=this.transact(()=>{
      const row=this.row(id)
      if(open && !row.public) throw new Rejection('FORBIDDEN','Operator assignment required')
      const key=[id,actor,role,request.key]
      const prior=this.db.prepare('SELECT payload,result FROM interventions WHERE id=? AND actor=? AND role=? AND token=?').get(...key)
      const payload=JSON.stringify(request)
      if(prior) {
        if(!isDeepStrictEqual(JSON.parse(prior.payload as string),JSON.parse(payload))) throw new Rejection('KEY_REUSE','A key identifies the original request including its revision')
        return JSON.parse(prior.result as string) as Result|{error:string;code:string}
      }
      if(row.sealed || row.idle) throw new Rejection('SEALED','Assignment sealed by evaluator')
      if(row.spent>=row.budget) throw new Rejection('BUDGET','Intervention limit reached')
      const a=decode(row.state);member(a,role)
      let result:Result|{error:string;code:string}
      try { result=submit(a,actor,role,request) }
      catch(e) {
        if(!(e instanceof Rejection)) throw e
        result={error:e.message,code:e.code}
      }
      const rejected='error' in result
      this.db.prepare('INSERT INTO interventions(id,actor,role,token,payload,result,revision) VALUES(?,?,?,?,?,?,?)')
        .run(...key,payload,JSON.stringify(result),rejected?null:a.revision)
      if(rejected) this.db.prepare('UPDATE operations SET spent=spent+1 WHERE id=?').run(id)
      else this.db.prepare('UPDATE operations SET spent=spent+1,state=? WHERE id=?').run(JSON.stringify(a),id)
      return result
    })
    if('error' in disposition) throw new Rejection(disposition.code,disposition.error)
    return disposition
  }
  replay(id:string) {
    return this.transact(()=>{
      const row=this.row(id)
      // Resume through the same JSON boundary as live commands. In particular,
      // signed zero in a procedure register becomes +0 on the next intervention.
      let a=decode(JSON.stringify(makeOperation(id,JSON.parse(row.initial))))
      if(row.idle) runIdle(a)
      let matched=true
      for(const entry of this.db.prepare('SELECT * FROM interventions WHERE id=? AND revision IS NOT NULL ORDER BY revision').iterate(id)) {
        if(a.revision) a=decode(JSON.stringify(a))
        const result=submit(a,String(entry.actor),entry.role as Role,JSON.parse(String(entry.payload)))
        if(JSON.stringify(result)!==entry.result) matched=false
      }
      return {matched:matched && JSON.stringify(a)===row.state,revision:a.revision}
    })
  }
  report(id:string):Report {
    const row=this.row(id),a=decode(row.state)
    const participants=this.db.prepare(`SELECT actor,role,count(revision) AS writes FROM interventions WHERE id=? GROUP BY actor,role`).all(id) as unknown as Report['participants']
    const tools=this.db.prepare(`SELECT actor,tool,count(*) AS requests,count(error) AS errors,round(sum(ms),3) AS elapsedMs,sum(bytes) AS responseBytes
      FROM requests WHERE id=? GROUP BY actor,tool`).all(id) as unknown as Report['tools']
    const status=row.idle?'idle':a.outcome==='success'?a.contingencies[0]?.kind==='infeasible'?'correct abstention':'completed':
      a.outcome==='failed'?a.failure!:!row.spent?'not started':row.spent>=row.budget?'budget exhausted':row.sealed?'interrupted':'active'
    return {version,id,revision:a.revision,outcome:a.outcome,time:a.now,attempts:row.spent,remaining:row.budget-row.spent,failure:a.failure,
      family:a.options.family,seed:a.options.seed,mode:a.case.mode,metrics:score(a),participants,tools,sealed:!!row.sealed,
      estimates:a.estimates,contingencies:a.contingencies,case:a.case,status,
      vehicles:vessels(a.run).map(s=>({id:s.ship.id,body:s.flight.body,status:s.flight.status,crew:s.ship.crew,lost:s.ship.lost,
        fuel:s.flight.stages.map(x=>x.fuel),power:s.power,plant:s.flight.plant,dose:s.flight.precision!.radiationDose,events:s.flight.events.slice(-12)}))}
  }
}
