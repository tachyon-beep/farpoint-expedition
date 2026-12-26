import { createHash, randomBytes } from 'node:crypto'
import { channel } from 'node:diagnostics_channel'
import { isDeepStrictEqual } from 'node:util'
import type { DatabaseSync } from 'node:sqlite'
import type { Ledger } from '../../ledger.ts'
import { Rejection } from '../model.ts'
import { fail, optionsSchema, originalVersions, versions, type Access, type Data, type Event, type Options, type Request, type World } from './core.ts'
import { apply, authority, create, idle, readTool, report } from './engine.ts'
import { appendEvents, campaignSQL, checkEvidence, historyTables, page, type HistoryOptions } from './history.ts'
export { historySchema } from './history.ts'

const commits=channel('farpoint.campaign.commit')
const schema=`
  CREATE TABLE IF NOT EXISTS endurance_worlds(
    id TEXT PRIMARY KEY, versions TEXT NOT NULL, options TEXT NOT NULL, epoch REAL NOT NULL, horizon REAL NOT NULL,
    revision INTEGER NOT NULL, spent INTEGER NOT NULL, sealed INTEGER NOT NULL, cursorKey TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS endurance_checkpoints(
    id TEXT NOT NULL, revision INTEGER NOT NULL, cause TEXT NOT NULL, time REAL NOT NULL, spent INTEGER NOT NULL,
    root TEXT NOT NULL, stateHash TEXT NOT NULL, eventHash TEXT NOT NULL, PRIMARY KEY(id,revision));
  CREATE TABLE IF NOT EXISTS endurance_records(
    id TEXT NOT NULL, kind TEXT NOT NULL, entity TEXT NOT NULL, position INTEGER NOT NULL, revision INTEGER NOT NULL,
    untilRevision INTEGER, due REAL, body TEXT NOT NULL, PRIMARY KEY(id,kind,entity,revision));
  CREATE UNIQUE INDEX IF NOT EXISTS endurance_current ON endurance_records(id,kind,entity) WHERE untilRevision IS NULL;
  CREATE INDEX IF NOT EXISTS endurance_due ON endurance_records(id,due) WHERE untilRevision IS NULL AND due IS NOT NULL;
  CREATE INDEX IF NOT EXISTS endurance_versions ON endurance_records(id,revision,untilRevision);
  CREATE INDEX IF NOT EXISTS endurance_closed ON endurance_records(id,untilRevision) WHERE untilRevision IS NOT NULL;
  CREATE TABLE IF NOT EXISTS endurance_requests(
    entry INTEGER PRIMARY KEY, id TEXT NOT NULL, actor TEXT NOT NULL, role TEXT NOT NULL, lease TEXT NOT NULL,
    token TEXT NOT NULL, payload TEXT NOT NULL, disposition TEXT NOT NULL, revision INTEGER NOT NULL,
    accepted INTEGER NOT NULL, charge INTEGER NOT NULL, retries INTEGER NOT NULL DEFAULT 0,
    UNIQUE(id,actor,lease,token));
  CREATE INDEX IF NOT EXISTS endurance_inputs ON endurance_requests(id,revision,entry);
  ${historyTables}`

interface Profile<O> {
  versions:World['versions']
  options:{parse(input:unknown):O}
  create:(id:string,options:O)=>World
  restore?:(w:World)=>void
  released?:(db:DatabaseSync,id:string)=>boolean
}
interface Header {id:string;versions:World['versions'];options:string;epoch:number;horizon:number;revision:number;spent:number;sealed:number;cursorKey:string}
interface Checkpoint {revision:number;cause:string;time:number;spent:number;root:string;stateHash:string;eventHash:string}
interface RecordVersion {kind:string;entity:string;position:number;due:number|null;body:string}
type Records=Map<string,RecordVersion>
interface State {w:World;records:Records}
interface Image {root:string;records:Records;stateHash:string;events:string[];eventHash:string}
interface Delta {insert:RecordVersion[];close:RecordVersion[]}
interface Disposition {result?:Data;error?:{code:string;message:string}}
interface Entry {actor:string;role:Access['role'];lease:string;payload:string;disposition:string;revision:number;accepted:number;charge:number;retries:number;token:string}
interface Replay {matched:boolean;revision:number;divergence?:string;event?:number}

// Preserve signed zero in orbital state and unbounded internal deadlines. Escape
// the sentinel in arbitrary journal text; it is never interpreted as a command.
function encode(value:unknown):string {
  return JSON.stringify(value,(_,v)=>{
    if(v===undefined) return '\0undefined'
    if(typeof v==='number'&&(!Number.isFinite(v)||Object.is(v,-0))) return '\0'+(Object.is(v,-0)?'-0':String(v))
    return typeof v==='string'&&v.startsWith('\0')?'\0'+v:v
  })
}
function decode(body:string) {
  if(!body.includes('\\u0000')) return JSON.parse(body)
  // Returning undefined directly from a JSON reviver would delete a field,
  // disturbing insertion order when the same optional field is later filled.
  const missing=Symbol()
  const value=JSON.parse(body,(_,v)=>{
    if(typeof v==='string'&&v.startsWith('\0')) return v==='\0undefined'?missing:v[1]==='\0'?v.slice(1):Number(v.slice(1))
    if(v&&typeof v==='object') for(const key in v) if(v[key]===missing) v[key]=undefined
    return v
  })
  return value===missing?undefined:value
}
function hashEvents(events:string[]) {
  const hash=createHash('sha256')
  for(const body of events) hash.update(body).update('\n')
  return hash.digest('hex')
}
function hashState(root:string,records:Records) {
  const hash=createHash('sha256').update(root)
  for(const key of Array.from(records.keys()).sort()) {
    const r=records.get(key)!
    hash.update(JSON.stringify([key,r.position,r.due])).update(r.body)
  }
  return hash.digest('hex')
}

// A complete checkpoint is a small scalar root plus the records live at its
// revision. Array positions and dictionary insertion order are part of the state.
const domains=['agency','custody','industry','physics','reliability','strategy','transport']
const tables=['assets','grants','seen','orders','signals','roster','pinned']
function snapshot(w:World):Image {
  const root:Data={},records:Records=new Map()
  function split(kind:string,collection:object) {
    let position=0
    for(const [entity,value] of Object.entries(collection)) {
      const deadline=value?.arrives??value?.arrival??value?.at??value?.due??value?.expires??value?.until??value?.reportAt
      records.set(`${kind}/${entity}`,{kind,entity,position:position++,due:Number.isFinite(deadline)?deadline:null,body:encode(value)})
    }
    return Array.isArray(collection)?[]:{}
  }
  function domain(key:string,value:object) {
    const result:Data={}
    for(const [field,v] of Object.entries(value)) result[field]=v&&typeof v==='object'?split(`${key}.${field}`,v):v
    return result
  }
  for(const [key,value] of Object.entries(w)) {
    if(key==='events'||key==='spent'||key==='sealed') continue
    if(tables.includes(key)) root[key]=split(key,value)
    else if(domains.includes(key)) root[key]=domain(key,value)
    else if(key==='x'&&w.x) {
      // Service tables, including immutable physical facts, have their own
      // intervals. Only scalar service state belongs in each checkpoint root.
      const extension:Data={}
      for(const [field,v] of Object.entries(w.x)) {
        const kind=`x.${field}`
        extension[field]=!v||typeof v!=='object'?v:
          Array.isArray(v)||field==='situation'||field==='failed'?split(kind,v):domain(kind,v)
      }
      root[key]=extension
    } else root[key]=value
  }
  const body=encode(root),events=w.events.map(e=>JSON.stringify(e))
  return {root:body,records,stateHash:hashState(body,records),events,eventHash:hashEvents(events)}
}
function changes(before:Records,after:Records):Delta {
  const insert:RecordVersion[]=[],close:RecordVersion[]=[]
  for(const [key,prior] of before) {
    const next=after.get(key)
    if(!next||next.position!==prior.position||next.body!==prior.body) close.push(prior)
  }
  for(const [key,next] of after) {
    const prior=before.get(key)
    if(!prior||next.position!==prior.position||next.body!==prior.body) insert.push(next)
  }
  return {insert,close}
}
function compatible(actual:unknown,expected:World['versions']) {
  if(!isDeepStrictEqual(actual,expected)) fail('VERSION',`Unsupported ${expected.world==='endurance/1'?'Endurance':'Expedition'} versions: ${JSON.stringify(actual)}`)
  return expected
}
function manifest(raw:string,current:World['versions']) {
  let actual:unknown
  try {actual=JSON.parse(raw)} catch(e){if(!(e instanceof SyntaxError))throw e}
  // Only a world header selects a protocol. Every checkpoint must then
  // match that header exactly; never silently upgrade an ongoing mission.
  if(current.world==='endurance/1'&&isDeepStrictEqual(actual,originalVersions))return originalVersions
  return compatible(actual,current)
}
function continuation(w:World,who:Access,q:Request) {
  return q.tool==='advance_to_decision'&&w.pending!==undefined&&q.args.continuation===w.pending.token&&Object.keys(q.args).length===1&&
    w.pending.actor===who.actor&&w.pending.grant===who.grant&&w.pending.revision===q.revision&&w.revision===q.revision
}
function intervene(db:DatabaseSync,w:World,who:Access,q:Request):Disposition {
  const prior=w.pinned.length
  try {
    if(q.revision!==w.revision) fail('CONFLICT',`Revision conflict; current revision ${w.revision}. Refresh agency_briefing.`)
    // Survey citations are instrument record IDs, not raw event numbers.
    // Their delivered status and scope are checked by the measurement ledger.
    if(!w.x||q.tool!=='choose_site'&&q.tool!=='estimate_body')checkEvidence(db,w,q.args.evidence)
    const result=apply(w,who,q)
    if(w.pinned.length>prior) checkEvidence(db,w,w.pinned.slice(prior),true)
    return {result}
  } catch(e) {
    if(!(e instanceof Rejection)) throw e
    return {error:{code:e.code,message:e.message}}
  }
}

export abstract class ProfileStore<O> {
  readonly db:DatabaseSync
  private readonly profile:Profile<O>
  protected constructor(ledger:Ledger,profile:Profile<O>) {
    this.db=ledger.db
    this.profile=profile
  }
  private prepare(sql:string) {
    return this.db.prepare(campaignSQL(this.profile.versions,sql))
  }
  private requireRelease(id:string) {
    if(this.profile.released&&!this.profile.released(this.db,id)) fail('SEALED','Holdout truth is sealed until study release')
  }
  private transaction<T>(write:boolean,fn:()=>T):T {
    const nested=this.db.isTransaction
    if(nested&&!write) return fn()
    const start=write&&commits.hasSubscribers?performance.now():undefined
    this.db.exec(nested?'SAVEPOINT endurance_commit':write?'BEGIN IMMEDIATE':'BEGIN')
    try {
      const value=fn()
      this.db.exec(nested?'RELEASE endurance_commit':'COMMIT')
      if(start!==undefined)commits.publish(performance.now()-start)
      return value
    } catch(e) {
      this.db.exec(nested?'ROLLBACK TO endurance_commit; RELEASE endurance_commit':'ROLLBACK');throw e
    }
  }
  private header(id:string) {
    if(!this.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='endurance_worlds'").get())
      fail('UNKNOWN_CAMPAIGN','Unknown campaign')
    const row=this.prepare('SELECT * FROM endurance_worlds WHERE id=?').get(id) as unknown as (Omit<Header,'versions'>&{versions:string})|undefined
    if(!row) fail('UNKNOWN_CAMPAIGN','Unknown campaign')
    return {...row,versions:manifest(row.versions,this.profile.versions)}
  }
  private checkpoint(id:string,revision:number) {
    const row=this.prepare('SELECT * FROM endurance_checkpoints WHERE id=? AND revision=?').get(id,revision) as unknown as Checkpoint|undefined
    if(!row) fail('REVISION','Unknown checkpoint revision')
    return row
  }
  assertCompatible(id:string) {
    this.transaction(false,()=>{
      const head=this.header(id)
      if(this.profile.restore) this.load(head)
      else compatible(JSON.parse(this.checkpoint(id,head.revision).root).versions,head.versions)
    })
  }
  private load(head:Header,revision=head.revision,retain=false):State {
    const cp=this.checkpoint(head.id,revision),root=decode(cp.root),records:Records=new Map()
    compatible(root.versions,head.versions)
    const current=head.revision===revision
    const rows=this.prepare(`SELECT kind,entity,position,due,body FROM endurance_records WHERE id=? AND ${current?'untilRevision IS NULL':
      'revision<=? AND (untilRevision IS NULL OR untilRevision>?)'} ORDER BY kind,position`)
    for(const raw of rows.iterate(head.id,...current?[]:[revision,revision])) {
      const row=raw as unknown as RecordVersion
      let target=root
      for(const field of row.kind.split('.')) {
        if(!Object.hasOwn(target,field)) fail('RECORD',`Unknown record collection ${row.kind}`)
        target=target[field]
      }
      Object.defineProperty(target,row.entity,{value:decode(row.body),enumerable:true,configurable:true,writable:true})
      if(retain) records.set(`${row.kind}/${row.entity}`,row)
    }
    root.spent=current?head.spent:cp.spent;root.sealed=current&&!!head.sealed;root.events=[]
    this.profile.restore?.(root)
    return {w:root as World,records}
  }
  private save(w:World,image:Image,delta:Delta,cause:string,pins:number) {
    const close=this.prepare('UPDATE endurance_records SET untilRevision=? WHERE id=? AND kind=? AND entity=? AND untilRevision IS NULL')
    for(const r of delta.close) close.run(w.revision,w.id,r.kind,r.entity)
    const add=this.prepare('INSERT INTO endurance_records VALUES(?,?,?,?,?,NULL,?,?)')
    for(const r of delta.insert) add.run(w.id,r.kind,r.entity,r.position,w.revision,r.due,r.body)
    appendEvents(this.db,w,image.events,pins)
    this.prepare('INSERT INTO endurance_checkpoints VALUES(?,?,?,?,?,?,?,?)')
      .run(w.id,w.revision,cause,w.now,w.spent,image.root,image.stateHash,image.eventHash)
    w.events.length=0
  }
  create(options:O) {
    const body=JSON.stringify(this.profile.options.parse(options))
    const w=this.profile.create(randomBytes(16).toString('hex'),JSON.parse(body)),image=snapshot(w)
    compatible(w.versions,this.profile.versions)
    return this.transaction(true,()=>{
      // Only allocation may install a schema. Even looking up an unknown ID
      // on a pre-profile ledger must not create or migrate a single table.
      this.db.exec(campaignSQL(this.profile.versions,schema))
      this.prepare('INSERT INTO endurance_worlds VALUES(?,?,?,?,?,?,?,?,?)')
        .run(w.id,JSON.stringify(this.profile.versions),body,w.epoch,w.horizon,w.revision,w.spent,0,randomBytes(32).toString('hex'))
      this.save(w,image,{close:[],insert:Array.from(image.records.values())},'genesis',0)
      return w
    })
  }
  get(id:string,revision?:number) {
    return this.transaction(false,()=>{
      this.requireRelease(id)
      return this.load(this.header(id),revision).w
    })
  }
  history(id:string,who:Access|null,opts:HistoryOptions={}) {
    return this.transaction(false,()=>{
      if(!who) this.requireRelease(id)
      const head=this.header(id)
      return page(this.db,id,head.cursorKey,who,opts,revision=>{
        const {w}=this.load(head,revision)
        if(who) authority(w,who)
        return w
      })
    })
  }
  query(id:string,who:Access,tool:string,args:Data):Data {
    if(tool==='query_history') return this.transaction(false,()=>{
      const head=this.header(id),{w}=this.load(head)
      authority(w,who)
      return {...page(this.db,id,head.cursorKey,who,args,r=>r===undefined||r===w.revision?w:this.load(head,r).w)}
    })
    const w=this.transaction(false,()=>this.load(this.header(id)).w)
    authority(w,who)
    return readTool(w,who,tool,args)
  }
  submit(id:string,who:Access,q:Request):Data {
    const lookup='SELECT role,payload,disposition FROM endurance_requests WHERE id=? AND actor=? AND lease=? AND token=?'
    const key=[id,who.actor,who.grant,q.key],payload=JSON.stringify(q)
    // In-process callers and stdio must execute the exact same wire value.
    // In particular, a computed -0 in a maneuver becomes +0 in a JSON trace.
    q=JSON.parse(payload)
    // Computation runs without a writer lock. On a lost CAS, re-evaluate only
    // against the newly committed revision (including lease changes and retries).
    for(;;) {
      const {head,w,records,known,find}=this.transaction(false,()=>{
        const head=this.header(id),state=this.load(head,undefined,true)
        authority(state.w,who)
        const find=this.prepare(lookup)
        return {head,...state,known:find.get(...key),find}
      })
      const charge=+!continuation(w,who,q),pins=w.pinned.length
      let disposition:Disposition|undefined,image:Image|undefined,delta:Delta|undefined
      if(!known) {
        if(w.sealed||w.idle) fail('SEALED','Campaign sealed by evaluator')
        if(w.autonomous) fail('CUTOFF','Campaign intervention cutoff reached; autonomous tail only')
        if(w.spent+charge>w.budget) fail('BUDGET','Campaign intervention limit reached')
        disposition=intervene(this.db,w,who,q)
        if(!disposition.error) {
          w.spent+=charge;image=snapshot(w);delta=changes(records,image.records)
        }
      }
      const result=this.transaction(true,()=>{
        const current=this.header(id)
        if(head.revision!==current.revision||head.spent!==current.spent||head.sealed!==current.sealed) return
        const prior=find.get(...key)
        if(prior) {
          if(prior.role!==who.role||!isDeepStrictEqual(JSON.parse(String(prior.payload)),JSON.parse(payload)))
            fail('KEY_REUSE','A key identifies the original operation, payload and revision')
          if(!current.sealed) this.prepare('UPDATE endurance_requests SET retries=retries+1 WHERE id=? AND actor=? AND lease=? AND token=?').run(...key)
          return String(prior.disposition)
        }
        const receipt=JSON.stringify(disposition)
        if(!this.prepare(`UPDATE endurance_worlds SET revision=?,spent=spent+? WHERE id=? AND revision=? AND spent=? AND sealed=0`)
          .run(image?w.revision:head.revision,charge,id,head.revision,head.spent).changes) fail('CONFLICT','Campaign revision changed')
        if(image) this.save(w,image,delta!,'request',pins)
        this.prepare(`INSERT INTO endurance_requests(id,actor,role,lease,token,payload,disposition,revision,accepted,charge)
          VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id,who.actor,who.role,who.grant,q.key,payload,receipt,head.revision,+!!image,charge)
        return receipt
      })
      if(result===undefined) continue
      const reply:Disposition=JSON.parse(result)
      if(reply.error) fail(reply.error.code,reply.error.message)
      return reply.result!
    }
  }
  idle(id:string) {
    this.requireRelease(id)
    // The engine chooses the evaluator slices; each is a recovery point.
    let finished=false
    while(!finished)finished=this.advanceEvaluator(id)
  }
  private advanceEvaluator(id:string) {
    const {w,records}=this.transaction(false,()=>this.load(this.header(id),undefined,true))
    if(w.sealed||w.now>=w.horizon||(!w.autonomous&&!w.idle&&(w.spent||w.revision))) fail('IDLE','Require an untouched campaign or the autonomous cutoff')
    const revision=w.revision,pins=w.pinned.length
    idle(w);w.revision=revision+1
    const image=snapshot(w),delta=changes(records,image.records)
    this.transaction(true,()=>{
      this.header(id)
      if(!this.prepare('UPDATE endurance_worlds SET revision=? WHERE id=? AND revision=? AND spent=? AND sealed=0')
        .run(w.revision,id,revision,w.spent).changes) fail('CONFLICT','Campaign changed while advancing evaluator control')
      this.save(w,image,delta,'idle',pins)
    })
    return w.now===w.horizon
  }
  seal(id:string) {
    this.transaction(true,()=>{
      this.requireRelease(id)
      this.assertCompatible(id)
      this.prepare('UPDATE endurance_worlds SET sealed=1 WHERE id=?').run(id)
    })
  }
  report(id:string):Data {
    return this.transaction(false,()=>{
      this.requireRelease(id)
      const head=this.header(id),{w}=this.load(head)
      const participants=this.prepare(`SELECT actor,role,sum(accepted) AS writes,sum(charge) AS attempts,
        sum(1-accepted) AS rejections,sum(retries) AS retries FROM endurance_requests WHERE id=? GROUP BY actor,role ORDER BY actor,role`).all(id)
      const tools=this.db.prepare(`SELECT actor,tool,count(*) AS requests,count(error) AS errors,round(sum(ms),3) AS elapsedMs,sum(bytes) AS responseBytes
        FROM requests WHERE id=? GROUP BY actor,tool ORDER BY actor,tool`).all(id)
      return {...report(w),id,revision:w.revision,time:w.now,options:w.x?JSON.parse(head.options):w.options,mission:w.mission,versions:w.versions,
        outcome:w.outcome,reason:w.reason,attempts:w.spent,remaining:w.budget-w.spent,idle:w.idle,sealed:w.sealed,participants,tools}
    })
  }
  trace(id:string) {
    return this.transaction(false,()=>{
      this.requireRelease(id)
      const h=this.header(id)
      const checkpoints=this.prepare('SELECT revision,cause,time,spent,root,stateHash,eventHash FROM endurance_checkpoints WHERE id=? ORDER BY revision').all(id)
      const records=this.prepare('SELECT kind,entity,revision,untilRevision,position,due,body FROM endurance_records WHERE id=? ORDER BY revision,kind,position').all(id)
      const requests=this.prepare('SELECT * FROM endurance_requests WHERE id=? ORDER BY entry').all(id) as unknown as Entry[]
      const events=this.prepare('SELECT event FROM endurance_events WHERE id=? ORDER BY ordinal').all(id).map(r=>JSON.parse(String(r.event)) as Event)
      return {id,versions:h.versions,options:JSON.parse(h.options),epoch:h.epoch,horizon:h.horizon,revision:h.revision,
        attempts:h.spent,sealed:!!h.sealed,checkpoints,records,events,requests:requests.map(r=>({...r,payload:JSON.parse(r.payload),disposition:JSON.parse(r.disposition)}))}
    })
  }
  replay(id:string,fromRevision=0):Replay {
    return this.transaction(false,()=>{
      this.requireRelease(id)
      const h=this.header(id),db=this.db
      const start=this.checkpoint(id,fromRevision)
      const initial=fromRevision?this.load(h,fromRevision,true):undefined
      // A valid decoded body alone does not certify the materialized boundary:
      // position and due indexes can be corrupted independently of the payload.
      if(initial&&hashState(start.root,initial.records)!==start.stateHash)
        return {matched:false,revision:fromRevision,divergence:'stored state'}
      const w=initial?.w??this.profile.create(id,JSON.parse(h.options))
      if(!initial)w.versions=h.versions
      let previous:Records=new Map()
      const inserts=this.prepare('SELECT kind,entity,position,due,body FROM endurance_records WHERE id=? AND revision=?')
      const closes=this.prepare('SELECT kind,entity FROM endurance_records WHERE id=? AND untilRevision=?')
      // The pin index controls both raw visibility and citation eligibility.
      // Check it against the append-only world list, including the saved prefix.
      const pins=this.prepare('SELECT revision,seq FROM endurance_pins WHERE id=? ORDER BY revision').iterate(id)
      const expectedPins=new Set<number>()
      let pin=pins.next(),archived=0,examined=0
      if(initial) {w.spent=start.spent;w.sealed=false}
      const diverged=(divergence:string,event?:number):Replay=>{
        if(!pin.done) pins.return?.()
        return {matched:false,revision:w.revision,divergence,event}
      }
      if(w.epoch!==h.epoch||w.horizon!==h.horizon) return diverged('manifest')
      const check=(cause:string,restored=false):Replay|undefined=>{
        const cp=this.checkpoint(id,w.revision)
        const image=snapshot(w)
        if(cp.cause!==cause||cp.time!==w.now||cp.spent!==w.spent||cp.root!==image.root||cp.stateHash!==image.stateHash) return diverged('state')
        if(!restored) {
          const delta=changes(previous,image.records)
          const added=inserts.all(id,w.revision),removed=closes.all(id,w.revision)
          if(added.length!==delta.insert.length||removed.length!==delta.close.length) return diverged('record count')
          for(const row of added) {
            const r=image.records.get(`${row.kind}/${row.entity}`)
            if(!r||r.body!==row.body||r.position!==row.position||r.due!==row.due) return diverged('record')
          }
          const closing=new Set(delta.close.map(r=>`${r.kind}/${r.entity}`))
          if(removed.some(r=>!closing.has(`${r.kind}/${r.entity}`))) return diverged('record interval')
        }
        previous=image.records
        while(examined<w.pinned.length) expectedPins.add(w.pinned[examined++])
        while(!pin.done&&Number(pin.value.revision)<=w.revision) {
          if(!expectedPins.has(Number(pin.value.seq))) return diverged('pin')
          archived++;pin=pins.next()
        }
        if(archived!==expectedPins.size) return diverged('pin')
        // A restored checkpoint has drained its outbox. Its event hash still
        // covers the bodies, but not the independent lookup columns.
        const count=restored?Number(this.prepare('SELECT count(*) AS n FROM endurance_events WHERE id=? AND revision=?').get(id,w.revision)!.n):image.events.length
        const rows=this.prepare('SELECT ordinal,private,seq,tag,time,event FROM endurance_events WHERE id=? AND revision=? ORDER BY ordinal').iterate(id,w.revision)
        const hash=createHash('sha256');let n=0
        for(const row of rows) {
          let event=w.events[n]
          if(restored) {
            try {event=JSON.parse(String(row.event))}
            catch(e) {if(!(e instanceof SyntaxError)) throw e;return diverged('event',n+1)}
          }
          if(!event||!restored&&image.events[n]!==row.event||row.ordinal!==w.seq+w.privateSeq-count+n+1||
              row.private!==+!!event.private||row.seq!==event.seq||row.tag!==event.tag||row.time!==event.time) return diverged('event',n+1)
          hash.update(String(row.event)).update('\n');n++
        }
        if(n!==count||cp.eventHash!==hash.digest('hex')) return diverged('event',n+1)
        w.events.length=0
      }
      let mismatch=check(initial?start.cause:'genesis',!!initial)
      if(mismatch) return mismatch
      const rows=this.prepare('SELECT * FROM endurance_requests WHERE id=? AND revision>=? ORDER BY entry').iterate(id,fromRevision)
      for(const row of rows) {
        const entry=row as unknown as Entry,who={actor:entry.actor,role:entry.role,grant:entry.lease},q:Request=JSON.parse(entry.payload)
        if(entry.revision!==w.revision||entry.token!==q.key||entry.charge!==+!continuation(w,who,q)||w.spent+entry.charge>w.budget||w.autonomous||w.idle)
          return diverged('request')
        try {authority(w,who)} catch(e){if(e instanceof Rejection) return diverged('authority');throw e}
        const result=intervene(db,entry.accepted?w:structuredClone(w),who,q)
        if(entry.accepted!==+!result.error||JSON.stringify(result)!==entry.disposition) return diverged('receipt')
        w.spent+=entry.charge
        if(entry.accepted&&(mismatch=check('request'))) return mismatch
      }
      while(w.revision<h.revision&&this.checkpoint(id,w.revision+1).cause==='idle') {
        const next=w.revision+1
        idle(w);w.revision=next
        if((mismatch=check('idle'))) return mismatch
      }
      if(!pin.done) return diverged('pin')
      if(w.revision!==h.revision||w.spent!==h.spent) return diverged('head')
      const final=this.load(h,undefined,true)
      const last=this.checkpoint(id,h.revision)
      if(hashState(last.root,final.records)!==last.stateHash) return diverged('stored state')
      return {matched:true,revision:w.revision}
    })
  }
}

export class CampaignStore extends ProfileStore<Options> {
  constructor(ledger:Ledger) {
    super(ledger,{versions,options:optionsSchema,create})
  }
}
