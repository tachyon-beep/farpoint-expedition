import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { Ledger } from '../ledger.ts'
import { config } from '../ops/endurance/director.ts'
import { CampaignStore } from '../ops/endurance/store.ts'
import type { Data } from '../ops/endurance/core.ts'

async function open(s:{command:string;args:string[];env:Record<string,string>}){
  const c=new Client({name:'fresh',version:'1'})
  const transport=new StdioClientTransport({...s,stderr:'pipe'})
  try {await c.connect(transport);return c} catch(e){await transport.close();throw e}
}
async function call(c:Client,name:string,args:Data={},error=false) {
  const r=CallToolResultSchema.parse(await c.callTool({name,arguments:args}))
  assert.equal(!!r.isError,error,JSON.stringify(r.structuredContent).slice(0,300))
  return r.structuredContent!
}
test('128 craft, independent binding checks, restricted discovery and continuation survive real stdio reconnect',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'flight-')),file=join(dir,'private.db'),ledger=new Ledger(file),store=new CampaignStore(ledger)
  const w=store.create({family:'sandbox',seed:103,ships:128,sites:1,mode:'engineering'}),s=config(w,'solo',file).mcpServers.farpoint
  const list:Client[]=[]
  t.after(async()=>{for(const c of list)await c.close();ledger.db.close();rmSync(dir,{recursive:true,force:true})})
  const c=await open(s);list.push(c)
  const discovery=(await c.listTools()).tools.map(t=>t.name)
  for(const key of ['agency_briefing','query_assets','query_history','place_order','set_watch','load_guidance','query_transport'])assert.ok(discovery.includes(key),key)
  assert.ok(!discovery.some(k=>/forecast|plan_transfer|start_operation|truth|report|preview|fork|mission_catalog|list_flights/.test(k)))
  assert.ok((await c.readResource({uri:'farpoint://handbook'})).contents.some(x=>'text' in x&&x.text.includes('advance_to_decision')))
  const initial=await call(c,'agency_briefing');assert.ok(Buffer.byteLength(JSON.stringify(initial))<=8192)
  assert.equal((await call(c,'query_assets',{asset:'v128'})).assets instanceof Array,true)
  assert.equal(((await call(c,'query_assets',{offset:127,limit:1})).assets as Data[])[0].id,'v128')
  await call(c,'query_assets',{id:'other'},true)
  const q={key:'reset',revision:0,asset:'v128',action:{op:'cut'}}
  const ack=await call(c,'flight_command',q);await c.close()
  const d=await open(s);list.push(d)
  assert.deepEqual(await call(d,'flight_command',q),ack)
  assert.equal((await call(d,'advance_to_decision',{seconds:10,key:'step',revision:1})).time,10)
  assert.ok(store.replay(w.id).matched)
  const classic=await open({...s,env:{FARPOINT_DB:file}});list.push(classic)
  assert.ok(!(await classic.listTools()).tools.some(r=>r.name==='agency_briefing'))
  assert.deepEqual((await call(classic,'list_flights')).runs,[])
  const conflicts:Record<string,string>[]=[{FARPOINT_OPERATION:w.id},{FARPOINT_TRIAL:w.id},{FARPOINT_CAMPAIGN:'0'.repeat(32)},{FARPOINT_GRANT:'a'},{FARPOINT_ACTOR:'else'}]
  for(const change of conflicts){
    await assert.rejects(open({...s,env:{...s.env,...change}}))
  }
})

test('independent director and logistics transports race, review and hand off a disputed commitment',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'team-')),file=join(dir,'team.db'),ledger=new Ledger(file),store=new CampaignStore(ledger)
  const w=store.create({family:'sandbox',seed:7,ships:1,sites:1,roles:['director','logistics']})
  const [d,l]=await Promise.all((['director','logistics'] as const).map(role=>open(config(w,role,file).mcpServers.farpoint)))
  const list=[d,l];t.after(async()=>{await Promise.all(list.map(c=>c.close()));ledger.db.close();rmSync(dir,{recursive:true,force:true})})
  assert.ok(!(await l.listTools()).tools.some(t=>t.name==='fire_impulse'))
  const claim={asset:'s1',amount:50,resource:'food',expires:300,key:'hold',revision:0}
  const results=await Promise.all(list.map(async c=>CallToolResultSchema.parse(await c.callTool({name:'reserve_resources',arguments:claim}))))
  assert.deepEqual(results.map(x=>x.structuredContent?.code??'success').sort(),['CONFLICT','success'])
  assert.equal((await call(l,'reserve_resources',{...claim,key:'race',revision:1},true)).code,'STOCK')
  const proposed=await call(l,'place_order',{key:'replacement',revision:1,item:'food',quantity:50})
  assert.equal(proposed.status,'pending_review')
  await call(d,'team_note',{revision:2,key:'note',text:'Review pending food replacement; previous hold consumed all available capacity.'})
  await call(d,'handover',{revision:3,key:'shift',successor:'Dawn',reason:'Duty rotation',risks:['Food shortage']})
  assert.equal((await call(d,'team_note',{key:'denied',revision:4,text:'old'},true)).code,'FORBIDDEN')
  const fresh=await open(config(store.get(w.id),'director',file).mcpServers.farpoint);list.push(fresh)
  const brief=await call(fresh,'agency_briefing'),review=((await call(fresh,'query_team',{section:'reviews'})).items as Data[])[0]
  assert.deepEqual(review.args,{item:'food',quantity:50})
  assert.match(JSON.stringify(await call(fresh,'query_team',{section:'messages'})),/pending food replacement/)
  await call(fresh,'authorize',{revision:brief.revision,key:'approve',proposal:review.proposal,version:review.version,decision:'approve',reason:'Replenish'})
  assert.equal(store.get(w.id).strategy.orders[0].owner,'logistics')
  assert.equal(store.replay(w.id).matched,true)
})
