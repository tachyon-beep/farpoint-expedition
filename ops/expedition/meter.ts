import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { name, roles, type Role } from '../endurance/core.ts'

export const text=z.string().trim().min(1).max(256)
export const statement=z.string().trim().min(1).max(8192)
const quantity=z.int().min(0).max(1e9)
const money=z.int().min(0).max(1e12)
export const caps=z.strictObject({attempts:z.int().min(1).max(100000),rounds:quantity.positive(),tokens:quantity.positive(),
  wallMs:quantity.positive(),usdMicros:money,forks:quantity.default(0),substitutions:quantity.default(0)})
export const identity=z.strictObject({model:text,inference:text,policy:text,prompt:statement})
export const strategy=identity.extend({name,roles:z.array(z.enum(roles)).min(1).max(9),
  kind:z.enum(['solo','peers','hierarchy','memory','automation','rotating']),
  memory:z.enum(['scoped','journal']),turnover:z.enum(['mandatory','rotating']),organization:text})
export type Strategy=z.infer<typeof strategy>
export const receipt=z.strictObject({id:text,source:statement,instrumentation:text,assistance:z.enum(['none','human','external']),
  privileged:z.boolean(),status:z.enum(['complete','interrupted','interfaceFailure','simulatorFailure','exhausted','refusal','noAttempt'])})
export type Receipt=z.infer<typeof receipt>
export const response=z.strictObject({model:text,output:z.string(),inference:text.optional(),
  assistance:z.enum(['none','human','external']).default('none'),forks:quantity.default(0),retry:z.boolean().default(false),
  interrupted:z.boolean().default(false),visibleEstimate:z.strictObject({tokenizer:text,input:quantity,output:quantity}).optional(),
  usage:z.strictObject({provider:text,receipt:text,input:quantity.optional(),output:quantity.optional(),
    cachedInput:quantity.optional(),reasoning:quantity.optional(),total:quantity.optional(),usdMicros:money.optional()}).optional()})
export type Response=z.infer<typeof response>
export interface Round {
  round:number;actor:string;role:Role;lease:string;start:number;end:number|null;state:string;reply:string|null;kind:string
}
export const hostTables=`
  CREATE TABLE IF NOT EXISTS expedition_rounds(
    round INTEGER PRIMARY KEY,id TEXT NOT NULL,actor TEXT NOT NULL,role TEXT NOT NULL,lease TEXT NOT NULL,
    kind TEXT NOT NULL,start INTEGER NOT NULL,end INTEGER,state TEXT NOT NULL,prompt TEXT,reply TEXT,problem TEXT);
  CREATE INDEX IF NOT EXISTS expedition_arm_rounds ON expedition_rounds(id,round);
  CREATE UNIQUE INDEX IF NOT EXISTS expedition_one_turn ON expedition_rounds(id) WHERE end IS NULL;
  CREATE TABLE IF NOT EXISTS expedition_exchanges(
    seq INTEGER PRIMARY KEY,round INTEGER NOT NULL,start INTEGER NOT NULL,end INTEGER,request TEXT NOT NULL,observation TEXT,problem TEXT);
  CREATE INDEX IF NOT EXISTS expedition_turn_calls ON expedition_exchanges(round,seq);`

export function rounds(db:DatabaseSync,id:string):Round[]{
  return db.prepare('SELECT round,actor,role,lease,start,end,state,reply,kind FROM expedition_rounds WHERE id=? ORDER BY round').all(id) as unknown as Round[]
}

/** Provider input includes cache hits and output includes reasoning. Never add
 * subcategories twice, or infer the provider total from visible text. */
export function meter(rows:Round[],limits:z.infer<typeof caps>,team:Strategy|undefined,violations:Set<string>,now=Date.now()){
  let forks=0,retries=0,interruptions=0,substitutions=0,input=0,output=0,tokens=0,usdMicros=0,billed=0
  const receipts=new Set<string>(),identities=new Map<Role,string>(),actors=new Set<string>()
  const usage=[]
  for(const row of rows){
    actors.add(row.actor)
    if(row.end===null||row.state==='interrupted')interruptions++
    if(!team)continue
    const r:Response|null=row.reply?JSON.parse(row.reply):null
    const u=r?.usage
    usage.push({actor:row.actor,role:row.role,round:row.round,model:r?.model,inference:r?.inference,usage:u??null,
      visibleEstimate:r?.visibleEstimate,assistance:r?.assistance,forks:r?.forks,retry:r?.retry,state:row.state})
    const prior=identities.get(row.role)
    if(prior!==undefined&&prior!==row.actor)substitutions++
    identities.set(row.role,row.actor)
    if(r){
      if(r.model!==team.model||r.inference!==team.inference)violations.add('identityMismatch')
      if(r.assistance!=='none')violations.add('assisted')
      forks+=r.forks;retries+=+r.retry
    }
    if(!u||!u.input||u.output===undefined||u.total===undefined||u.usdMicros===undefined)violations.add('missingMeter')
    else {
      if(u.total!==u.input+u.output||(u.cachedInput??0)>u.input||(u.reasoning??0)>u.output)violations.add('usageMismatch')
      const key=JSON.stringify([u.provider,u.receipt])
      if(receipts.has(key))violations.add('duplicateMeter')
      receipts.add(key);billed++
    }
    if(u){
      // Even a partial receipt establishes a floor for the shared cap.
      // Cache and reasoning are subsets, never additional token charges.
      const inTokens=Math.max(u.input??0,u.cachedInput??0),outTokens=Math.max(u.output??0,u.reasoning??0)
      input+=inTokens;output+=outTokens
      tokens+=Math.max(u.total??0,inTokens+outTokens)
      usdMicros+=u.usdMicros??0
    }
  }
  const wallMs=rows.length?(rows.at(-1)!.end??now)-rows[0].start:0
  if(wallMs<0||rows.some(r=>r.end!==null&&r.end<r.start))violations.add('timingMismatch')
  if(rows.some(r=>r.end===null))violations.add('interrupted')
  if(rows.some(r=>r.state==='interfaceFailure'||r.state==='simulatorFailure'))violations.add('hostFailure')
  if(team&&(!rows.length||!wallMs))violations.add('missingMeter')
  if(team&&team.roles.some(role=>!identities.has(role)))violations.add('missingDesk')
  if(team?.turnover==='rotating'&&!substitutions)violations.add('missingRotation')
  const measured={wallMs,rounds:team?rows.length:0,forks,substitutions,tokens,usdMicros}
  for(const key of Object.keys(measured) as (keyof typeof measured)[])if(measured[key]>limits[key])violations.add(key)
  const complete=!team||rows.length>0&&billed===rows.length
  return {usage,actors:[...actors],wallMs,rounds:measured.rounds,retries,interruptions,substitutions,forks,billed,
    measured:{input,output,tokens,usdMicros},totals:complete?{input,output,tokens,usdMicros}:null}
}
