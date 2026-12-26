import { Ledger } from '../../ledger.ts'
import { Rejection } from '../model.ts'
import { DAY, fail, tick, type Access, type Data, type Role } from '../endurance/core.ts'
import { defaultAccess } from '../endurance/world.ts'
import type { Desk, Options, RunKind } from './core.ts'
import { challenge } from './profile.ts'
import { ExpeditionStore } from './store.ts'
import { GenerationFailure } from './system.ts'

export interface Step {actor:string;role:Role;revision:number;time:number;tool:string;args:Data;key:string;state:unknown;ms:number}
export function allocate(store:ExpeditionStore,options:Options){
  try{return store.create(options)}catch(e){
    if(e instanceof GenerationFailure)store.recordFailure(options,'generation',e.diagnostics)
    throw e
  }
}
/** Public requests only. In particular the callback never receives options,
 * truth, the database, a solver or the identity of a future occupant. */
export function operate(store:ExpeditionStore,id:string,first:Access,policy:(desk:Desk)=>void){
  let identity=first,revision=0,time=0,sequence=0
  const commands:Step[]=[]
  const desk:Desk=Object.freeze({
    query:(name:string,args:Data={})=>store.query(id,identity,name,args),
    issue(tool:string,args:Data){
      const key='desk'+(++sequence),start=performance.now()
      const response=store.submit(id,identity,{tool,args,revision,key})
      time=Number(response.time);revision=Number(response.revision)
      commands.push({actor:identity.actor,role:identity.role,revision,time,tool,args,key,state:response.state,ms:performance.now()-start})
      return response
    },
    wait(until:number){
      if(time>=until)return
      let r=desk.issue('advance_to_decision',{seconds:tick(until-time)})
      while(r.partial)r=desk.issue('advance_to_decision',{continuation:r.continuation})
      if(time!==tick(until)&&r.stop!=='cutoff'&&r.stop!=='shift')fail('STOP',`Unexpected ${r.stop} at ${time}, expected ${until}`)
    },
    now:()=>time,
    switch(role:Role=identity.role){
      if(role!==identity.role)fail('ASSIGNMENT','Replacement cannot adopt a different desk')
      identity=defaultAccess(store.get(id),role)
    },
  })
  const brief=desk.query('agency_briefing'),end=Number((brief.mission as Data).cutoff??brief.horizon)
  let problem:string|undefined
  try{policy(desk)}catch(e){
    if(!(e instanceof Rejection)&&(!(e instanceof Error)||e.constructor!==Error))throw e
    problem=e instanceof Rejection?e.code+': '+e.message:e.message
  }
  // A failed approach is still a scheduled observation. It is never redrawn,
  // and idle is never substituted for an unsuccessful authored intervention.
  while(time<end){
    try{
      desk.wait(end)
      if(time<end)desk.switch()
    }catch(e){
      if(!(e instanceof Rejection))throw e
      problem??=e.code+': '+e.message
      if(e.code!=='FORBIDDEN')break
      const prior=identity;desk.switch()
      if(prior.grant===identity.grant)break
    }
  }
  return {commands,problem}
}
export function certify(options:Options,store?:ExpeditionStore,kind:RunKind|'idle'='positive'){
  const memory=store?undefined:new Ledger(':memory:'),host=store??new ExpeditionStore(memory!)
  try {
    const c=challenge(options.family)
    if(!c)fail('UNSCORED','No certification for a sandbox')
    const start=allocate(host,{...options,roles:['solo']}),id=start.id
    const {commands,problem}=kind==='idle'?{commands:[] as Step[],problem:undefined}:operate(host,id,defaultAccess(start),d=>c.plan(d,kind))
    const before=host.get(id),cutoff=before.autonomous?before.revision:undefined
    if(kind==='idle'||cutoff!==undefined&&before.now<before.horizon)host.idle(id)
    host.seal(id)
    const report=host.report(id),replay=host.replay(id),w=host.get(id)
    const checkpoints:number[]=[]
    if(options.family==='first-thousand-days'){
      const rows=host.db.prepare('SELECT min(revision) AS revision FROM expedition_checkpoints WHERE id=? AND time>=?')
      for(const day of [500,900,950]){
        const rev=Number(rows.get(id,day*DAY)?.revision)
        if(rev>0&&rev<w.revision)checkpoints.push(rev)
      }
    }
    const resumes=[...new Set(checkpoints)].map(revision=>({from:revision,...host.replay(id,revision)}))
    const witnessed=!problem&&w.outcome==='success'&&replay.matched&&resumes.every(r=>r.matched)
    const feasibility=witnessed?'witnessed' as const:'unresolved' as const
    if(!witnessed&&kind==='positive')host.recordFailure(options,'unresolved',{id,problem,unmet:w.unmet,replay})
    return {id,kind,label:kind==='idle'?'untouched control':'authored public-tool '+kind,feasibility,problem,outcome:w.outcome,
      unmet:w.unmet,commands,report,replay,cutoff,resumes}
  } finally {memory?.db.close()}
}
