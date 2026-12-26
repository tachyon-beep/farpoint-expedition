import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { Ledger } from '../ledger.ts'
import { ControlStore } from '../ops/store.ts'

const entry = join(import.meta.dirname, '..', 'mcp.ts')

test('assignment-scoped operations use real delayed telemetry and durable writes across MCP restarts',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'farpoint-operations-')),file=join(dir,'ops.db')
  const ledger=new Ledger(file),store=new ControlStore(ledger)
  const {id}=store.create({family:'unknown',seed:1})
  const other=store.create({family:'silent',seed:1})
  const open=async()=>{
    const client=new Client({name:'private-scientist',version:'1'})
    await client.connect(new StdioClientTransport({command:process.execPath,args:[entry],env:{
      FARPOINT_DB:file,FARPOINT_OPERATION:id,FARPOINT_ROLE:'solo',FARPOINT_ACTOR:'private-scientist'},stderr:'pipe'}))
    return client
  }
  let client=await open()
  t.after(async()=>{await client.close();ledger.db.close();rmSync(dir,{recursive:true,force:true})})
  const names=(await client.listTools()).tools.map(x=>x.name)
  assert.ok(names.includes('upload_program') && !names.includes('fly') && !names.includes('start_operation'))
  const call=async(name:string,p:object={},denied=false)=>{
    const result=CallToolResultSchema.parse(await client.callTool({name,arguments:{id,...p}}))
    assert.equal(!!result.isError,denied,JSON.stringify(result.content))
    return result.structuredContent!
  }
  assert.equal((await call('mission_status',{id:other.id},true)).code,'FORBIDDEN')
  await call('operation_catalog',{section:'system'},true)
  assert.ok(!/vesper|seed|4.6e12/i.test(JSON.stringify(await call('mission_status'))))
  assert.deepEqual((await call('query_telemetry')).packets,[])
  const ask={revision:0,key:'pass',ship:'v1',seconds:500}
  const receipt=await call('request_tracking',ask)
  await client.close()
  client=await open()
  assert.deepEqual(await call('request_tracking',ask),receipt)
  await call('wait_for_event',{revision:1,key:'wait',seconds:240,until:{event:'reading',channel:'speed',min:1000}})
  const downlink=await call('query_telemetry',{channels:['speed','periapsis','scaleHeight']})
  const packet=(downlink.packets as {measuredAt:number;receivedAt:number;readings:Record<string,{value:number|null}>}[])[0]
  assert.ok(packet.receivedAt>packet.measuredAt+40 && packet.readings.speed.value!>1000)
  assert.equal(packet.readings.periapsis.value,null)
  assert.ok(!JSON.stringify(downlink).includes('vesper'))
  const delta=await call('query_telemetry',{channels:['contact','speed'],deltaFrom:1})
  const change=(delta.packets as {readings:Record<string,{value:number}>}[])[0]
  assert.ok(!('contact' in change.readings) && change.readings.speed.value>1000)
  assert.equal((await call('query_telemetry',{deltaFrom:5000},true)).code,'STALE_BASELINE')
  assert.equal(store.report(id).attempts,2)
  assert.ok(store.replay(id).matched)
})

test('restricted trials isolate flights and charge failed attempts and previews across pilots', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'farpoint-trial-'))
  const file = join(dir, 'shared.db')
  const db = new Ledger(file)
  const { id } = JSON.parse(execFileSync(process.execPath, [join(import.meta.dirname, '..', 'evaluate.ts'), 'new', 'orbit', '12', '3', '1'], {
    encoding: 'utf8', env: { FARPOINT_DB: file }, stdio: ['ignore', 'pipe', 'pipe'],
  }))
  const client = new Client({ name: 'agent', version: '1' })
  t.after(async () => {
    await client.close()
    db.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry],
    env: { FARPOINT_DB: file, FARPOINT_TRIAL: id }, stderr: 'pipe' }))
  const tools = (await client.listTools()).tools.map(t => t.name)
  assert.ok(!['plan_transfer', 'plan_rendezvous', 'forecast', 'ground_pass', 'fork_flight'].some(name => tools.includes(name)))
  const other = db.create({ scenario: 'academy' }, 'another')
  assert.ok((await client.callTool({ name: 'observe', arguments: { id: other.id } })).isError)
  const command = { id, revision: 0, actions: [{ op: 'advance' as const, seconds: 2 }] }
  assert.throws(() => db.fly(command, 'cockpit'), /Read-only/)
  assert.throws(() => db.handoff(id, 0, 'other', 'outside'), /Read-only/)
  assert.ok(!(await client.callTool({ name: 'handoff', arguments: { id, revision: 0, message: 'Check the next burn' } })).isError)
  assert.throws(() => db.fork(id, 0, 'cockpit'), /cannot be forked/)
  const fly = (args: object) => client.callTool({ name: 'fly', arguments: { ...command, ...args } })
  assert.ok(!(await fly({ preview: true })).isError)
  assert.ok((await fly({ preview: true })).isError)
  assert.ok((await fly({ actions: [{ op: 'ascent', altitude: 100000 }] })).isError)
  assert.equal(db.report(id).trial?.attemptsLeft, 1)
  db.fly(command, 'copilot', id)
  assert.ok((await fly({ revision: 1 })).isError)
  assert.equal(db.get(id).flight.t, 2)
})
test('two MCP processes share a mission; preview, fly, recover from conflict and replay', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'farpoint-'))
  const file = join(dir, 'test.db')
  const team = [new Client({ name: 'planner', version: '1' }), new Client({ name: 'pilot', version: '1' })]
  t.after(async () => {
    await Promise.all(team.map(c => c.close()))
    rmSync(dir, { recursive: true, force: true })
  })
  for (const [i, client] of team.entries()) {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry],
      env: { FARPOINT_DB: file, FARPOINT_ACTOR: i ? 'pilot' : 'planner' }, stderr: 'pipe' }))
  }
  const [planner, pilot] = team
  const tools = await planner.listTools()
  assert.ok(tools.tools.find(t => t.name === 'fly')?.inputSchema.properties?.actions)
  const manual = (await planner.readResource({ uri: 'farpoint://handbook' })).contents[0]
  assert.ok('text' in manual && manual.text.includes('prograde'))
  async function call(client: Client, name: string, args: Record<string, unknown>) {
    const result = CallToolResultSchema.parse(await client.callTool({ name, arguments: args }))
    assert.ok(!result.isError && result.structuredContent, JSON.stringify(result.content))
    return result.structuredContent
  }
  const { id } = await call(planner, 'start_mission', { scenario: 'academy', assists: false })
  assert.ok(typeof id === 'string')
  assert.ok((await planner.callTool({ name: 'plan_transfer', arguments: { id, target: '' } })).isError)
  const { plan } = await call(planner, 'plan_transfer', { id, altitude: 200000 })
  const { departure, arrival, secondsBetweenBurnCenters } = plan as Record<string, number>
  const command = { id, revision: 0, actions: [{ op: 'burn', prograde: departure }, { op: 'burn', prograde: arrival, delay: secondsBetweenBurnCenters - 4 }] }
  const prediction = await call(planner, 'fly', { ...command, preview: true })
  assert.equal(prediction.score, 100)
  const commit = await call(pilot, 'fly', command)
  assert.equal(commit.revision, 1)
  const stale = await planner.callTool({ name: 'fly', arguments: command })
  assert.equal(stale.isError, true)
  const outcome = await call(planner, 'evaluate', { id })
  assert.equal(outcome.outcome, 'success')
  const report = JSON.parse(execFileSync(process.execPath, [join(import.meta.dirname, '..', 'evaluate.ts'), id], {
    encoding: 'utf8', env: { FARPOINT_DB: file }, stdio: ['ignore', 'pipe', 'pipe'],
  }))
  assert.equal(report.replay, 'matched')
  assert.equal(report.participants[0].actor, 'pilot')
  assert.equal(report.participants[0].actions, 2)
  assert.equal(report.tools.find((row: {tool:string}) => row.tool === 'preview').requests, 1)

  // An opt-in run, not a forced Frontier scenario: the clock, systems and
  // precondition stop must also survive reconstruction from revision zero.
  const frontier = await call(planner, 'start_mission', { scenario: 'rendezvous', frontier: true })
  const key = frontier.id
  const snapshot = await call(planner, 'forecast', { id: key, seconds: 800, intervals: 10 })
  const track = snapshot.points as {sunlight:boolean; charge:number}[]
  assert.equal(track[0].sunlight, false)
  assert.ok(track.at(-1)!.sunlight && track[5].charge < track[0].charge)
  const atlas = await call(planner, 'ground_pass', { id: key, target: { lat: 0, lon: 90 } })
  const [pass] = atlas.passes as { rise: {dt:number}; set: {dt:number}; closest: {dt:number}; miss: number }[]
  assert.ok(pass.rise.dt < pass.closest.dt && pass.closest.dt < pass.set.dt && pass.miss < 200)
  const navigation = await call(pilot, 'observe', { id: key, section: 'navigation' })
  assert.equal(navigation.t, 0)
  const plan2 = await call(planner, 'plan_rendezvous', { id: key })
  const message = 'Use 60 s intercept; dock at 1 m/s or less.'
  await call(planner, 'handoff', { id: key, revision: 0, message })
  const log = await call(pilot, 'flight_log', { id: key })
  assert.deepEqual((log.recentHandoffs as {message:string}[]).map(x => x.message), [message])
  const capture = await call(pilot, 'fly', { id: key, revision: 0, actions: [...plan2.actions as object[], { op: 'dock' },
    { op: 'guard', metric: 'charge', min: 300 }, { op: 'undock' }] })
  assert.equal(capture.docked, true)
  assert.ok((await planner.callTool({ name: 'handoff', arguments: { id: key, revision: 0, message } })).isError)
  function cli(...args: string[]) {
    return JSON.parse(execFileSync(process.execPath, [join(import.meta.dirname, '..', 'evaluate.ts'), ...args], {
      encoding: 'utf8', env: { FARPOINT_DB: file }, stdio: ['ignore', 'pipe', 'pipe'],
    }))
  }
  const verified = cli(String(key))
  assert.equal(verified.replay, 'matched')
  assert.equal(verified.handoffs[0].actor, 'planner')
  assert.equal(verified.milestones.at(-1).actor, 'pilot')
  assert.equal(verified.participants[0].actions, (plan2.actions as object[]).length + 2)
  const comparison = cli('compare', id, String(key))
  assert.deepEqual(comparison.runs.map((r: {outcome:string}) => r.outcome), ['success','success'])
  assert.ok(comparison.runs[1].errors > 0 && comparison.runs[1].frontier.charge < 300)
})
