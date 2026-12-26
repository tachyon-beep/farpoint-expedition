import { z } from 'zod'
import type { Ledger } from '../../ledger.ts'
import { Rejection } from '../model.ts'
import { name, roles, type Data, type Role } from '../endurance/core.ts'
import { defaultAccess } from '../endurance/world.ts'
import { ExpeditionStore } from './store.ts'
import { truthReleased, type Diagnostic } from './release.ts'

const steps=z.array(z.strictObject({tool:name,args:z.record(z.string(),z.unknown()),read:z.boolean().optional()})).max(10000)

/** Replay the prefix into a scratch assignment. This preserves the original
 * evidence expiry, lease changes, intervention charges and pending intents.
 * Never expose a playable clone, even after a rejected diagnostic action. */
export function diagnose(ledger:Ledger,id:string,revision:number,rawRole:string,label:string,raw:unknown):Diagnostic{
  const role=z.enum(roles).parse(rawRole),calls=steps.parse(raw),db=ledger.db
  name.parse(label)
  if(!truthReleased(db,id))throw new Error('Unreleased holdout')
  const store=new ExpeditionStore(ledger)
  if(!store.get(id).sealed||!store.replay(id).matched)throw new Error('Require a sealed and verified original history')
  const boundary=store.get(id,revision),holder=defaultAccess(boundary,role)
  if(boundary.autonomous||boundary.now>=boundary.horizon||boundary.idle)throw new Error('Require a prior decision boundary')
  const row=db.prepare('SELECT options FROM expedition_worlds WHERE id=?').get(id)!
  const diagnostic:Diagnostic={label,revision,role,actor:holder.actor,time:boundary.now,verdict:'inconclusive',decisions:[],effects:{},charges:0}
  db.exec('SAVEPOINT diagnostic')
  try{
    const scratch=store.create(JSON.parse(String(row.options))).id
    for(const entry of db.prepare('SELECT actor,role,lease,payload,accepted FROM expedition_requests WHERE id=? AND revision<? ORDER BY entry').iterate(id,revision)){
      const who={actor:String(entry.actor),role:entry.role as Role,grant:String(entry.lease)}
      try{store.submit(scratch,who,JSON.parse(String(entry.payload)))}
      catch(error){if(!(error instanceof Rejection)||entry.accepted)throw error}
    }
    const start=store.get(scratch)
    if(start.revision!==revision||start.now!==boundary.now||defaultAccess(start,role).grant!==holder.grant)throw new Error('Diagnostic prefix mismatch')
    const before=store.report(scratch),evidence=store.query(scratch,holder,'agency_briefing',{})
    let cursor=revision
    for(const [i,c] of calls.entries()){
      const request:Data={...c,revision:cursor}
      try{
        const observation=c.read?store.query(scratch,holder,c.tool,c.args):store.submit(scratch,holder,{
          revision:cursor,key:`diagnostic-${scratch}-${i}`,tool:c.tool,args:c.args})
        diagnostic.decisions.push({request,observation})
        if(!c.read){cursor=Number(observation.revision);diagnostic.verdict='admissible'}
      }catch(error){
        if(!(error instanceof Rejection))throw error
        diagnostic.decisions.push({request,error:error.message,code:error.code});diagnostic.verdict='rejected';break
      }
    }
    const result=store.get(scratch)
    if(result.autonomous&&result.now<boundary.horizon)store.idle(scratch)
    const after=store.report(scratch),replay=store.replay(scratch)
    if(!replay.matched)throw new Error('Diagnostic replay mismatch')
    diagnostic.charges=Number(after.attempts)-start.spent
    diagnostic.effects={evidence,priorAttempts:start.spent,time:after.time,revision:after.revision,priorCost:before.cost,cost:after.cost,
      outcome:after.outcome,unmet:after.unmet,metrics:after.metrics,replay,viability:after.outcome==='success'?'demonstrated':'unresolved'}
  }finally{db.exec('ROLLBACK TO diagnostic; RELEASE diagnostic')}
  db.prepare('INSERT INTO expedition_diagnostics VALUES(?,?,?)').run(id,label,JSON.stringify(diagnostic))
  return diagnostic
}
