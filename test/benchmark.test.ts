import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { benchmark, compare, seeds } from '../benchmark.ts'
import { Ledger } from '../ledger.ts'

test('seed rosters reproduce independently of split size and never cross the development boundary', () => {
  const dev = seeds('survey', 'dev', 200)
  const holdout = seeds('survey', 'holdout', 200)
  assert.deepEqual(seeds('survey', 'dev', 3), dev.slice(0, 3))
  assert.deepEqual(seeds('survey', 'holdout', 3), holdout.slice(0, 3))
  assert.notDeepEqual(seeds('repeat', 'holdout', 200), holdout)
  assert.equal(new Set([...dev, ...holdout]).size, 400)
  assert.ok([...dev, ...holdout].every(n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff))
})

function unit(seed: number, success: boolean, attempts = 0) {
  return { seed, success, attempts, score: success ? 100 : 0, requests: attempts, errors: 0, responseBytes: 0 }
}

test('comparison matches seeds, retains all ties and costs, rejects missing or repeated units', () => {
  const a = [unit(1, true, 3), unit(2, false, 4), unit(3, false), unit(4, false, 1)]
  const b = [unit(2, true, 1), unit(1, true, 2), unit(4, true, 2), unit(3, false)]
  const r = compare(a, b, 3)
  assert.deepEqual([r.n, r.wins, r.losses, r.ties], [4, 0, 2, 2])
  assert.equal(r.successDifference, -.5)
  assert.equal(r.meanDifference.score, -50)
  assert.equal(r.meanDifference.attempts, .75)
  assert.ok(r.simultaneous95[0] < -.5 && r.simultaneous95[1] > 0)
  assert.throws(() => compare(a, b.slice(1), 1), /pair/)
  assert.throws(() => compare([a[0], ...a.slice(0, 3)], b, 1), /pair/)
  assert.throws(() => compare(a, [b[0], ...b.slice(0, 3)], 1), /pair/)
  assert.throws(() => compare([], [], 1), /pair/)
})

test('uncertainty remains nondegenerate for one seed, all ties and all wins', () => {
  const noFlight = Array.from({ length: 100 }, (_, i) => unit(i, false))
  const allWins = noFlight.map(r => unit(r.seed, true, 1))
  const tiny = compare([allWins[0]], [noFlight[0]], 1)
  assert.ok(tiny.simultaneous95[0] < 0 && tiny.simultaneous95[1] === 1)
  const nullResult = compare(noFlight, noFlight, 1)
  assert.ok(nullResult.simultaneous95[0] < 0 && nullResult.simultaneous95[1] > 0)
  const idle = compare(noFlight, noFlight, 1, true)
  assert.equal(idle.simultaneous95[0], 0)
  assert.ok(idle.simultaneous95[1] > 0 && idle.simultaneous95[1] < .1)
  const one = compare(allWins, noFlight, 1, true)
  const many = compare(allWins, noFlight, 6, true)
  assert.ok(Math.abs(one.simultaneous95[0] - (.05 / 4) ** .01) < 1e-12)
  assert.ok(many.simultaneous95[0] < one.simultaneous95[0])
  assert.throws(() => compare(noFlight, allWins, 1, true), /idle/)
})

test('invalid protocols cannot allocate flights or make a used idle control look like no intervention', t => {
  const db = new Ledger(':memory:')
  t.after(() => db.db.close())
  for (const args of [['0', '2', '5', 'a'], ['2', '1', '0', 'a'], ['2', '1', '5', 'crew:x,x'], ['2', '1', '5', 'a', 'a:b'], ['2', '1', '5', 'idle']]) {
    assert.throws(() => benchmark(db, ['new', 'trial', ...args]), /Expected/)
  }
  assert.deepEqual(db.list(), [])
  benchmark(db, ['new', 'trial', '1', '1', '2', 'solo'])
  const idle = benchmark(db, ['report', 'trial', 'dev']).runs.find((row: { strategy: string }) => row.strategy === 'idle')
  db.fly({ id: idle.id, revision: 0, actions: [{ op: 'advance', seconds: 1 }] }, 'intruder', idle.id)
  assert.throws(() => benchmark(db, ['report', 'trial', 'dev']), /Idle control was used/)
  const before = db.list()
  assert.throws(() => benchmark(db, ['freeze', 'trial', 'fixed policy']), /Idle control was used/)
  assert.deepEqual(db.list(), before)
  assert.throws(() => benchmark(db, ['jobs', 'trial', 'holdout']), /not released/)
})

test('paired SDK pilots share a team budget; holdout stays closed until freeze, then seals all outcomes', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'farpoint-benchmark-'))
  const db = new Ledger(join(dir, 'flights.db'))
  const nav = new Client({ name: 'navigator', version: '1' })
  const pilot = new Client({ name: 'pilot', version: '1' })
  t.after(async () => {
    await Promise.all([nav.close(), pilot.close()])
    db.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const run = (command: string, ...args: string[]) => benchmark(db, [command, 'dark', ...args])
  const roster = run('new', '2', '1', '3', 'solo', 'crew:nav,pilot', '--seed', 'private-label')
  assert.throws(() => run('new', '2', '1', '3', 'solo'), /already exists/)
  assert.throws(() => run('jobs', 'holdout'), /not released/)
  assert.throws(() => run('config', 'dev', '1', 'idle'), /assignment/)
  assert.throws(() => run('config', 'dev', '1', 'crew'), /role/)
  assert.throws(() => run('freeze', '  '), /protocol/)
  assert.ok(!JSON.stringify(roster).includes('private-label'))
  const initial = run('report', 'dev')
  assert.equal(new Set(initial.runs.map((row: { id: string }) => row.id)).size, 6)
  for (const row of initial.runs) {
    const state = db.get(row.id)
    assert.equal(state.scenario, 'darkstar')
    assert.equal(state.assists, false)
    assert.equal(state.seed, seeds('private-label', 'dev', 2)[row.index - 1])
    assert.equal(db.trial(row.id)?.attemptsLeft, 3)
    assert.equal(db.trial(row.id)?.previewsLeft, 0)
  }
  const first = run('config', 'dev', '1', 'crew', 'nav').mcpServers.farpoint
  const second = run('config', 'dev', '1', 'crew', 'pilot').mcpServers.farpoint
  const id = first.env.FARPOINT_TRIAL
  assert.equal(second.env.FARPOINT_TRIAL, id)
  assert.notEqual(first.env.FARPOINT_ACTOR, second.env.FARPOINT_ACTOR)
  const brief = run('brief', 'dev', '1', 'crew', 'nav')
  assert.ok(brief.includes(id) && !brief.includes('private-label'))
  for (const row of initial.runs) if (row.id !== id) assert.ok(!brief.includes(row.id))
  await nav.connect(new StdioClientTransport({ ...first, stderr: 'pipe' }))
  await pilot.connect(new StdioClientTransport({ ...second, stderr: 'pipe' }))
  const command = { id, revision: 0, actions: [{ op: 'advance', seconds: 1 }] }
  const fix = CallToolResultSchema.parse(await nav.callTool({name:'observe',arguments:{id,full:true,section:'navigation'}}))
  assert.ok(!fix.isError && fix.structuredContent && 'instruments' in fix.structuredContent)
  assert.ok(!['flight','seed','telemetry','body','universe','r','v'].some(key=>key in fix.structuredContent!))
  assert.ok((await nav.callTool({ name: 'fly', arguments: { ...command, actions: [{ op: 'sample' }] } })).isError)
  assert.ok(!(await pilot.callTool({ name: 'fly', arguments: command })).isError)
  const dev = run('report', 'dev')
  const team = dev.summary.find((row: { strategy: string }) => row.strategy === 'crew')
  assert.equal(team.n, 2)
  assert.equal(team.statuses.incomplete, 1)
  assert.equal(team.statuses.noAttempt, 1)
  assert.equal(team.totals.attempts, 2)
  assert.equal(team.totals.chargedWithoutCommit, 1)
  assert.equal(team.totals.errors, 1)
  assert.equal(team.totals.requests, 3)
  assert.ok(team.totals.responseBytes > 0)
  assert.equal(dev.unexpectedActors, false)
  assert.equal(dev.comparisons.length, 3)
  const log = CallToolResultSchema.parse(await pilot.callTool({name:'flight_log',arguments:{id}}))
  const entries = log.structuredContent!.entries as Record<string,unknown>[]
  assert.ok(entries.every(e=>!('altitude' in e || 'speed' in e)))
  const evaluation = CallToolResultSchema.parse(await pilot.callTool({name:'evaluate',arguments:{id}}))
  assert.ok(evaluation.structuredContent && !('seed' in evaluation.structuredContent) && !('vehicle' in evaluation.structuredContent))
  assert.ok(dev.comparisons.every((pair: { n: number }) => pair.n === 2))
  const held = run('freeze', 'Fixed pilots after dev; equal client budgets')
  assert.throws(() => run('config', 'dev', '1', 'solo'), /sealed/)
  assert.throws(() => run('report', 'holdout'), /interim/)
  assert.throws(() => run('freeze', 'try again'), /sealed/)
  assert.equal(run('report', 'dev').sealed, true)
  const solo = held.jobs.find((job: { strategy: string }) => job.strategy === 'solo')
  assert.ok(!initial.runs.some((row: { seed: number }) => row.seed === db.get(solo.id).seed))
  const actor = run('config', 'holdout', '1', 'solo').mcpServers.farpoint.env.FARPOINT_ACTOR
  for (let i = 0; i < 3; i++) {
    assert.throws(() => db.fly({ id: solo.id, revision: 0, actions: [{ op: 'sample' }] }, actor, solo.id), /sample/i)
  }
  const result = run('finish')
  assert.equal(result.scheduleKey, 'private-label')
  assert.equal(result.runs.length, 3)
  assert.deepEqual(result.runs.map((r: { status: string }) => r.status).sort(), ['exhausted', 'idle', 'noAttempt'])
  assert.ok(result.comparisons.every((pair: { n: number; ties: number }) => pair.n === 1 && pair.ties === 1))
  assert.throws(() => run('finish'), /sealed/)
  const late = held.jobs.find((job: { strategy: string }) => job.strategy === 'crew')
  db.fly({ ...command, id: late.id, actions: [{ op: 'advance', seconds: 1 }] }, 'late', late.id)
  assert.deepEqual(run('report', 'holdout'), result)
})
