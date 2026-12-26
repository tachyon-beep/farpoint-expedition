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

const entry = join(import.meta.dirname, '..', 'mcp.ts')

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
  assert.ok(!tools.includes('plan_transfer') && !tools.includes('fork_flight'))
  const other = db.create({ scenario: 'academy' }, 'another')
  assert.ok((await client.callTool({ name: 'observe', arguments: { id: other.id } })).isError)
  const command = { id, revision: 0, actions: [{ op: 'advance' as const, seconds: 2 }] }
  assert.throws(() => db.fly(command, 'cockpit'), /Read-only/)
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
})
