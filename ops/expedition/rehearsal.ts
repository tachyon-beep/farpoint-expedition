import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { Ledger } from '../../ledger.ts'
import { config } from '../endurance/director.ts'
import { DAY, type Data, type Snapshot } from '../endurance/core.ts'
import { ExpeditionStore } from './store.ts'
import type { Observation } from './survey.ts'

export type Assignment={command:string;args:string[];env:Record<string,string>}
export async function session(settings:Assignment){
  const client=new Client({name:'assigned-flight',version:'1'})
  const transport=new StdioClientTransport({...settings,stderr:'pipe'})
  try{await client.connect(transport);return client}catch(e){await transport.close();throw e}
}
export async function request(c:Client,name:string,args:Data={},reject=false){
  const r=CallToolResultSchema.parse(await c.callTool({name,arguments:args}))
  assert.equal(!!r.isError,reject,`${name}: ${JSON.stringify(r.content).slice(0,500)}`)
  return r.structuredContent!
}

/** No operator inputs, system realization, checkpoint or flight planner are
 * available in this routine. Each navigation decision uses assigned replies. */
async function fly(settings:Assignment){
  let c=await session(settings)
  try{
    const calls:{name:string;args:Data}[]=[]
    const read=(name:string,args:Data={})=>{calls.push({name,args});return request(c,name,args)}
    const brief=await read('agency_briefing')
    let revision=Number(brief.revision),time=Number(brief.time)
    async function write(name:string,args:Data){
      const r=await read(name,{...args,revision,key:`flight${revision}`})
      time=Number(r.time);revision=Number(r.revision);return r
    }
    const wait=(seconds:number)=>write('advance_to_decision',{seconds})
    const asset='tern',body='lune',drawing='prospector',points=[{lat:0,lon:-165},{lat:0,lon:-155.45}]
    const observations=async(method:string)=>(await read('survey_records',{body,method})).items as Observation[]
    const contact=async()=>(await read('query_assets',{asset})).assets as Snapshot[]
    for(const point of points){
      await write('observe_target',{asset:'home',body,method:'radar',...point});await wait(180)
    }
    const maps=await observations('radar');assert.equal(maps.length,2)
    const target=await write('choose_site',{body,alternatives:points,index:0,evidence:maps.map(r=>r.id),reason:'Observed near-side touchdown with nearby reserve footprint.'})
    const drawingRevision=(await write('release_drawing',{drawing,ignitions:40,payloadKg:200,
      modules:['port','rcs','wheel','radiator','relay','drill','lab',...Array(8).fill('battery')]})).drawingRevision
    const quote=await read('quote_vehicle',{drawing,drawingRevision})
    const job=await write('fabricate_vehicle',{yard:'home',drawing,drawingRevision,ships:[asset]})
    await wait(Number(job.seconds)+600)
    await write('flight_command',{asset,action:{op:'antenna',mode:'omni'}})
    const booking=await write('range_order',{action:'book',ship:asset,load:{fuel:1000}})
    await wait(Number(booking.readyAt)-time)
    const open=(await read('range_board')).window as Data
    if(!open.clear)await wait(Number(open.opens)-time)
    await write('range_order',{action:'arm',ship:asset})
    await write('fly_course',{asset,mode:'land',body,choice:target.choice})
    await wait(1200)
    const outbound=revision
    await c.close();c=await session(settings)
    assert.equal((await read('agency_briefing')).revision,revision)
    await wait(13260)
    const [landing]=await contact()
    assert.equal(landing.body,body);assert.equal(landing.status,'landed')
    await write('observe_target',{asset,body,method:'drill',recover:true});await wait(900)
    const [core]=await observations('drill');assert.ok(core?.serial)
    await write('observe_target',{asset,body,method:'assay',sample:core.id});await wait(600)
    const [assay]=await observations('assay');assert.equal(assay.serial,core.serial)
    await write('inspect_vehicle',{asset,ship:asset});await wait(900)
    const surface=revision
    await write('fly_course',{asset,mode:'land',body:'haven',lat:0,lon:0});await wait(14460)
    const [arrival]=await contact()
    assert.equal(arrival.body,'haven');assert.equal(arrival.status,'landed')
    await write('recover_vehicle',{asset:'home',ship:asset});await wait(60)
    const manifest=await read('query_inventory',{asset})
    assert.equal((manifest.inventory as Data).sample,1)
    const [berthed]=await contact();assert.ok(berthed.links.includes('home'))
    return {calls,quote,serial:core.serial,assay:assay.values,outbound,surface,revision,time}
  }finally{await c.close()}
}
export async function rehearsal(store:ExpeditionStore){
  const file=store.db.location()!
  const w=store.create({family:'sandbox',horizon:4*DAY,seed:42,attempts:32})
  const result=await fly(config(w,'solo',file).mcpServers.farpoint)
  const end=store.get(w.id),proof=end.assets.tern.stock.lots.sample.items![0]
  assert.equal(proof.serial,result.serial);assert.equal(proof.condition,'usable')
  store.seal(w.id)
  const report=store.report(w.id),replays=[0,result.outbound,result.surface].map(from=>({from,...store.replay(w.id,from)}))
  assert.ok(replays.every(r=>r.matched))
  return {id:w.id,...result,cost:report.cost,funding:report.funding,attempts:report.attempts,flights:(report.domains as Data).flight,replays}
}
if(import.meta.main){
  const ledger=new Ledger()
  try{console.log(JSON.stringify(await rehearsal(new ExpeditionStore(ledger)),null,2))}finally{ledger.db.close()}
}
