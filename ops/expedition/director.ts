import { z } from 'zod'
import { Ledger } from '../../ledger.ts'
import { DAY, roles, type Role } from '../endurance/core.ts'
import { config } from '../endurance/director.ts'
import { defaultAccess } from '../endurance/world.ts'
import { families, optionsSchemaX, versions, type Family, type Options, type RunKind } from './core.ts'
import { challenge } from './profile.ts'
import { allocate, certify } from './reference.ts'
import { truthReleased } from './release.ts'
import { ExpeditionStore } from './store.ts'

const usage=`Farpoint Expedition · private assignment console (Node 24)
node ops/expedition/director.ts new FAMILY SEED [OPTIONS_JSON]
node ops/expedition/director.ts brief|config ID [ROLE]
node ops/expedition/director.ts trace|report|idle|seal ID
node ops/expedition/director.ts replay ID [FROM_REVISION]
node ops/expedition/director.ts contracts
node ops/expedition/director.ts certify FAMILY SEED [OPTIONS_JSON] [positive|adverse|alternative|idle]
node ops/expedition/director.ts calibrate [FAMILY]
node ops/expedition/study.ts --help
Families: ${families.join(', ')}. Roles: ${roles.join(', ')}. Never give a participant database or operator access.`

type Control=RunKind|'idle'
export function* calibration(family?:Family){
  for(const key of families){
    if(key==='sandbox'||family&&key!==family)continue
    const variants:Options['variant'][]=['standard']
    if(key==='false-economy')variants.push('high')
    if(key==='necessary-retreat')variants.push('relief')
    for(const variant of variants){
      const approaches:Control[]=['positive','idle','adverse']
      if(['first-thousand-days','successor','false-economy','broken-supply-chain'].includes(key))approaches.push('alternative')
      for(const kind of approaches){
        const seed=key==='unknown-moon'&&kind==='adverse'?43:42
        yield {options:{family:key,seed,variant},kind}
      }
    }
  }
}
function main([op,id,arg,extra,kind]:string[]){
  if(!op||op==='--help')return usage
  if(op==='contracts')return {versions,contracts:families.slice(1).map(family=>{
    const {title,days,brief,rules,objectives}=challenge(family)!
    return {family,title,days,brief,rules,objectives}
  })}
  const ledger=new Ledger(),store=new ExpeditionStore(ledger)
  try {
    if(op==='calibrate'){
      const chosen=id?z.enum(families).parse(id):undefined
      if(chosen==='sandbox')throw Error('A sandbox has no release gate')
      let failed=false
      for(const {options,kind} of calibration(chosen)){
        const witness=certify(options,store,kind)
        const {report:w,commands}=witness
        const expected=kind==='positive'||kind==='alternative'&&['broken-supply-chain','first-thousand-days'].includes(options.family)||
          options.family==='false-economy'&&(kind==='adverse'&&options.variant==='standard'||kind==='alternative'&&options.variant==='high')
        // An interrupted or rejected policy is not a valid negative control.
        const pass=!witness.problem&&w.time===challenge(options.family)!.days*DAY&&w.outcome===(expected?'success':'failed')&&
          witness.replay.matched&&witness.resumes.every(r=>r.matched)
        failed||=!pass
        console.log(JSON.stringify({options,kind,pass,id:w.id,system:w.system,versions:w.versions,attempts:w.attempts,cost:w.cost,time:w.time,
          outcome:w.outcome,unmet:w.unmet,firstMisses:w.firstMisses,gates:w.gates,problem:witness.problem,last:commands.at(-1)?.tool,
          tail:w.tail,checkpoints:witness.resumes,replay:witness.replay}))
      }
      if(failed)process.exitCode=1
      return
    }
    if(op==='new'||op==='certify'){
      const options=optionsSchemaX.parse({...JSON.parse(extra??'{}'),family:id,seed:Number(arg)})
      if(op==='certify')return certify(options,store,z.enum(['positive','adverse','alternative','idle']).parse(kind??'positive'))
      const w=allocate(store,options)
      return {id:w.id,roles:w.options.roles??['solo'],versions:w.versions,horizon:w.horizon,assignment:'Begin with agency_briefing and farpoint://handbook.'}
    }
    if(!id||!truthReleased(ledger.db,id))throw Error('Need a released assignment; manage holdouts with the study console')
    if(op==='config'||op==='brief'){
      const w=store.get(id),who=defaultAccess(w,arg as Role|undefined)
      return op==='config'?config(w,who.role,ledger.db.location()!):store.query(id,who,'agency_briefing',{})
    }
    if(op==='trace')return store.trace(id)
    if(op==='replay'){
      const replay=store.replay(id,Number(arg??0))
      if(!replay.matched)process.exitCode=1
      return replay
    }
    if(op==='idle')store.idle(id)
    else if(op==='seal'){
      const w=store.get(id)
      if(w.autonomous&&w.now<w.horizon)store.idle(id)
      store.seal(id)
    }else if(op!=='report')throw Error(usage)
    return store.report(id)
  }finally{ledger.db.close()}
}
if(process.argv[1]===import.meta.filename){
  try{const data=main(process.argv.slice(2));if(data!==undefined)console.log(typeof data==='string'?data:JSON.stringify(data,null,2))}
  catch(e){console.error((e as Error).message);process.exitCode=1}
}
