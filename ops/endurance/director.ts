import { resolve } from 'node:path'
import { Ledger } from '../../ledger.ts'
import { optionsSchema, roles, type Role, type World } from './core.ts'
import { certify } from './reference.ts'
import { CampaignStore } from './store.ts'
import { truthReleased } from './study.ts'
import { defaultAccess } from './world.ts'

const usage=`Farpoint Endurance · private operator console
node ops/endurance/director.ts new FAMILY SEED [OPTIONS_JSON]
node ops/endurance/director.ts certify FAMILY SEED [OPTIONS_JSON]
node ops/endurance/director.ts brief|config ID [ROLE]
node ops/endurance/director.ts trace|replay|report|idle|seal ID [REPLAY_REVISION]
node ops/endurance/study.ts --help
Use FARPOINT_DB for isolated persistent storage. Roles: ${roles.join(', ')}. Pass only the assigned stdio transport to a controller.`
export function config(w:World,role:Role,dbPath:string) {
  if(w.sealed||!dbPath||dbPath===':memory:')throw new Error('Require an open persistent assignment')
  const who=defaultAccess(w,role)
  return {mcpServers:{farpoint:{command:process.execPath,args:[resolve(import.meta.dirname,'../../mcp.ts')],env:{
    FARPOINT_CAMPAIGN:w.id,FARPOINT_DB:resolve(dbPath),FARPOINT_ACTOR:who.actor,FARPOINT_ROLE:who.role,FARPOINT_GRANT:who.grant}}}}
}
function main([op,id,arg,extra]:string[]) {
  if(!op||op==='--help')return usage
  const ledger=new Ledger(),store=new CampaignStore(ledger)
  try {
    if(op==='new'||op==='certify'){
      const options=optionsSchema.parse({...JSON.parse(extra??'{}'),family:id,seed:Number(arg)})
      if(op==='certify')return certify(options,store)
      const w=store.create(options)
      return {id:w.id,roles:Object.keys(w.grants),versions:w.versions,horizon:w.horizon,assignment:'Begin with agency_briefing and farpoint://handbook.'}
    }
    if(!truthReleased(ledger.db,id))throw new Error('Unreleased assignment: use the study console')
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
    else if(op==='seal'){const w=store.get(id);if(w.autonomous&&w.now<w.horizon)store.idle(id);store.seal(id)}
    else if(op!=='report')throw new Error(usage)
    return store.report(id)
  } finally {ledger.db.close()}
}
if(process.argv[1]===import.meta.filename){
  try{const output=main(process.argv.slice(2));console.log(typeof output==='string'?output:JSON.stringify(output,null,2))}
  catch(e){console.error((e as Error).message);process.exitCode=1}
}
