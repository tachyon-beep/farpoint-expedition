import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { Ledger } from '../ledger.ts'
import { DAY, type Data, type Role } from '../ops/endurance/core.ts'
import { config } from '../ops/endurance/director.ts'
import { registry } from '../ops/endurance/engine.ts'
import { rehearsal, request, session } from '../ops/expedition/rehearsal.ts'
import { ExpeditionStore } from '../ops/expedition/store.ts'

function setup(t:TestContext){
  const dir=mkdtempSync(join(tmpdir(),'expedition-')),file=join(dir,'sdk.db'),db=new Ledger(file),store=new ExpeditionStore(db)
  const sessions:Client[]=[]
  async function open(id:string,role:Role='solo'){
    const c=await session(config(store.get(id),role,file).mcpServers.farpoint);sessions.push(c);return c
  }
  t.after(async()=>{await Promise.all(sessions.map(s=>s.close()));db.db.close();rmSync(dir,{recursive:true,force:true})})
  return {file,store,open}
}
const rule={asset:'home',controller:'spares',version:1,recipients:[],sensor:{channel:'free',resource:'pump'},comparison:'at_least',threshold:1,
  action:{op:'reserve',resource:'pump',amount:1,seconds:60},at:60,until:900,interval:120,sampleEvery:120,maxAge:0,minimum:0,
  reset:'resume',failure:'halt',cycles:4,dispatches:4,budget:4,trials:1}

test('assigned handbook, bounded fleet, isolated bindings and prepaid resumption after disconnect',async t=>{
  const {file,store,open}=setup(t)
  const w=store.create({family:'sandbox',seed:13,roles:['science'],ships:128}),s=config(w,'science',file).mcpServers.farpoint
  const c=await open(w.id,'science'),tools=(await c.listTools()).tools.map(t=>t.name)
  const handbook=await c.readResource({uri:'farpoint://handbook'})
  assert.ok('text' in handbook.contents[0]);assert.match(handbook.contents[0].text,/Farpoint Expedition · science/)
  assert.ok(tools.includes('observe_target')&&!tools.some(k=>/fly_course|fire_impulse|start_|truth|preview|^report$|fork|create_world|^certify$/.test(k)))
  for(const tool of registry(w).values())if(!tool.read)assert.ok(!('key' in tool.schema.shape||'revision' in tool.schema.shape),tool.name)
  const brief=await request(c,'agency_briefing'),ids=new Set<string>()
  assert.ok(Buffer.byteLength(JSON.stringify(brief))<=8192)
  assert.equal(brief.assets,129);assert.ok(Number((brief.omitted as Data).fleet)>0)
  for(let offset=0;;offset+=20){
    const page=await request(c,'query_assets',{offset})
    for(const {id} of page.assets as {id:string}[])ids.add(id)
    if(!page.more)break
  }
  assert.equal(ids.size,129)
  const classic=await session({...s,env:{FARPOINT_DB:file}})
  try{assert.ok(!(await classic.listTools()).tools.some(t=>t.name==='agency_briefing'))}finally{await classic.close()}
  await assert.rejects(session({...s,env:{...s.env,FARPOINT_TRIAL:w.id}}))
  const a=store.create({family:'sandbox',seed:2,attempts:1,horizon:35*DAY}),first=await open(a.id)
  const args={revision:0,key:'coast-A',seconds:32*DAY},result=await request(first,'advance_to_decision',args)
  assert.equal(result.partial,true);assert.equal(result.time,30*DAY);await first.close()
  const second=await open(a.id)
  assert.deepEqual(await request(second,'advance_to_decision',args),result)
  const follow=await request(second,'agency_briefing')
  const r=await request(second,'advance_to_decision',{revision:follow.revision,key:'coast-B',continuation:follow.continuation})
  assert.equal(r.time,32*DAY);assert.equal(store.get(a.id).spent,1);assert.equal((await request(c,'agency_briefing')).time,0)
  assert.ok(store.replay(a.id,1).matched)
})

test('distributed custody race; approval receipt is replayable once; nested recipient cannot escape revised grant',async t=>{
  const {store,open}=setup(t),w=store.create({family:'sandbox',seed:13,sites:2,roles:['director','logistics']})
  const [d,l]=await Promise.all([open(w.id,'director'),open(w.id,'logistics')])
  const args={asset:'home',resource:'pump',amount:30,expires:600,revision:0,key:'pump'}
  const results=await Promise.all([l,d].map(c=>c.callTool({name:'reserve_resources',arguments:args})))
  assert.deepEqual(results.map(r=>(r.structuredContent as Data).code??'ok').sort(),['CONFLICT','ok'])
  assert.equal((await request(l,'reserve_resources',{...args,revision:1,key:'extra'},true)).code,'STOCK')
  const offer=await request(l,'discard_resources',{asset:'home',resource:'pump',amount:1,reason:'Contamination',revision:1,key:'offer'})
  assert.equal(offer.status,'pending_review')
  const terms={proposal:offer.proposal,version:offer.version,decision:'approve',reason:'Quarantine',revision:2,key:'review'}
  const approved=await request(d,'authorize',terms),spent=store.get(w.id).spent
  assert.equal(approved.status,'approved');assert.deepEqual(await request(d,'authorize',terms),approved)
  assert.equal((await request(d,'authorize',{...terms,decision:'reject'},true)).code,'KEY_REUSE')
  assert.equal(store.get(w.id).spent,spent)
  await request(d,'delegate',{role:'logistics',until:300,assets:['home'],reason:'Only the base',revision:3,key:'narrow'})
  const fresh=await open(w.id,'logistics')
  const buried={...rule,action:{op:'transfer',resource:'pump',to:'yard1',amount:1},recipients:['yard1'],revision:4,key:'deflect'}
  assert.equal((await request(fresh,'install_controller',buried,true)).code,'FORBIDDEN')
  assert.ok(store.replay(w.id).matched)
})

test('an uploaded reserve demonstration, qualified delivery, and withdrawal survive reconnect',async t=>{
  const {store,open}=setup(t),w=store.create({family:'sandbox',seed:42}),first=await open(w.id)
  await request(first,'install_controller',{...rule,revision:0,key:'load'})
  await request(first,'advance_to_decision',{seconds:200,revision:1,key:'observe'});await first.close()
  const c=await open(w.id),scope={asset:'home',controller:'spares'}
  const records=async()=>((await request(c,'query_automation',scope)).items as {data:Data}[]).map(r=>r.data)
  const events=await records()
  assert.equal(events.filter(e=>e.event==='completed').length,2);assert.ok(events.some(e=>e.event==='qualified'))
  await request(c,'disable_controller',{...scope,version:1,revision:2,key:'stop',reason:'Acceptance complete'})
  await request(c,'advance_to_decision',{seconds:600,revision:3,key:'clear'})
  assert.equal((await records()).filter(e=>e.event==='completed').length,2);assert.ok(store.replay(w.id).matched)
})

test('Successor receives a late ignition, not private context; expired actor cannot duplicate the command',async t=>{
  const {store,file,open}=setup(t),w=store.create({family:'successor',seed:42}),initial=config(w,'solo',file).mcpServers.farpoint
  const c=await open(w.id)
  await request(c,'advance_to_decision',{revision:0,key:'station',seconds:28*DAY})
  const trim={asset:'watchman',action:{op:'ion',watts:250}}
  const early=await request(c,'flight_command',{...trim,when:{at:29*DAY},revision:1,key:'early'})
  await request(c,'cancel_transmission',{order:early.order,revision:2,key:'withdraw'})
  const issued=await request(c,'flight_command',{...trim,when:{at:30*DAY-30},revision:3,key:'burn'})
  await request(c,'team_note',{revision:4,key:'note',text:'Await receipt; do not repeat ignition.'})
  const step=await request(c,'advance_to_decision',{revision:5,key:'rotate',seconds:32*DAY})
  assert.equal(step.time,30*DAY);assert.equal(step.stop,'shift')
  assert.equal((await request(c,'team_note',{text:'late',key:'late',revision:6},true)).code,'FORBIDDEN')
  await assert.rejects(c.listResources())
  await assert.rejects(session(initial))
  const next=await open(w.id),current=await request(next,'agency_briefing')
  assert.notEqual((current.assignment as Data).actor,'solo')
  const get=async()=>((await request(next,'query_orders',{order:issued.order})).orders as Data[])[0]
  assert.notEqual((await get()).state,'confirmed')
  await request(next,'advance_to_decision',{revision:6,key:'receive',seconds:1800})
  const order=await get();assert.equal(order.state,'confirmed')
  await request(next,'resolve_maneuver',{revision:7,key:'resolve',order:order.id,evidence:[(order.result as Data).seq]})
  await request(next,'advance_to_decision',{revision:8,key:'done',seconds:30*DAY-1800})
  const final=store.get(w.id)
  assert.equal(final.orders[0].state,'cancelled')
  assert.ok(final.checks.trimThrough>30*DAY)
  assert.equal(final.outcome,'success');assert.ok(store.replay(w.id,6).matched)
})

test('assigned sandbox returns the original sample to Haven; both flight checkpoints replay',async t=>{
  const {store}=setup(t),r=await rehearsal(store)
  assert.ok(Number(r.cost)>0&&Number(r.attempts)<=32);assert.equal(r.replays.length,3)
})
