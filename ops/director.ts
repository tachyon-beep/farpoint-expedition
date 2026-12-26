import { resolve } from 'node:path'
import { Ledger } from '../ledger.ts'
import { roster } from './authority.ts'
import { optionsSchema, roles } from './model.ts'
import { ControlStore } from './store.ts'
import { witness } from './reference.ts'

const usage=`Farpoint Mission Operations · operator console (not available to pilots)
node ops/director.ts new FAMILY SEED [OPTIONS_JSON]
node ops/director.ts certify FAMILY SEED [OPTIONS_JSON]
node ops/director.ts config ID [ROLE [ACTOR]]
node ops/director.ts report|replay|seal|trace ID
node ops/study.ts --help      paired trials with frozen budgets and family banks

Options: {"attempts":100,"roles":["director","guidance","systems"],"precision":true}
Roles: ${roles.join(', ')}. Default solo. Set FARPOINT_DB to isolate a study. Only pass the MCP transport and assigned id to the model. Keep this console, source, study roster, private seeds and DB out of its sandbox.`
function main([op,id,arg,actor]:string[]) {
  if(!op || op==='--help') return usage
  const ledger=new Ledger(), store=new ControlStore(ledger)
  try {
    if(op==='new' || op==='certify') {
      const options=optionsSchema.parse({...JSON.parse(actor??'{}'),family:id,seed:Number(arg)})
      if(op==='certify') {
        const {classification,issue,a}=witness(options)
        return {classification,issue,options,time:a.now,interventions:a.revision,metrics:a.metrics,
          proof:a.contingencies,estimates:a.estimates,orders:a.orders,events:a.events}
      }
      const a=store.create(options)
      return {id:a.id,roles:roster(a),assignment:`Begin with mission_status for id ${a.id}. Read the handbook and use only your assigned tools.`}
    }
    if(op==='report') return store.report(id)
    if(op==='replay'){
      const replay=store.replay(id)
      if(!replay.matched)process.exitCode=1
      return replay
    }
    if(op==='seal') {store.seal(id);return store.report(id)}
    if(op==='trace') {
      const a=store.get(id)
      return {orders:a.orders,events:a.events,actions:ledger.db.prepare('SELECT actor,role,revision,payload,result FROM interventions WHERE id=? ORDER BY rowid').all(id)
        .map(x=>({...x,payload:JSON.parse(String(x.payload)),result:JSON.parse(String(x.result))}))}
    }
    if(op==='config') {
      const a=store.get(id),role=roster(a).find(r=>r===(arg??'solo'))
      if(!role || store.report(id).sealed) throw new Error('Use an assigned role on an unsealed operation')
      return {mcpServers:{farpoint:{command:process.execPath,args:[resolve(import.meta.dirname,'../mcp.ts')],env:{
        FARPOINT_DB:ledger.db.location(),FARPOINT_OPERATION:id,FARPOINT_ROLE:role,FARPOINT_ACTOR:actor??`${role}.${id}`}}}}
    }
    throw new Error(usage)
  } finally {ledger.db.close()}
}
if(import.meta.filename===process.argv[1]) {
  try { const output=main(process.argv.slice(2));console.log(typeof output==='string'?output:JSON.stringify(output,null,2)) }
  catch(e) {console.error((e as Error).message);process.exitCode=1}
}
