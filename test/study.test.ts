import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compare, seeds } from '../benchmark.ts'
import { Ledger } from '../ledger.ts'
import { makeOperation } from '../ops/control.ts'
import { ControlStore } from '../ops/store.ts'
import { study } from '../ops/study.ts'

const limits = ['--tokens', '1000', '--ms', '30000', '--usd', '0.30', '--horizon', '60']

test('study rejects leaking banks, privileged instruments and ambiguous teams before releasing any cell', t => {
  const db = new Ledger(':memory:')
  t.after(() => db.db.close())
  for (const args of [
    ['landing,silent', 'silent', '1', '5', 'crew'], ['landing', 'sandbox', '1', '5', 'crew'],
    ['landing', 'silent', '1', '5', 'crew', '--mode', 'engineering'], ['landing', 'silent', '1', '5', 'idle'],
    ['landing', 'silent', '1', '5', 'crew:solo,director'], ['landing', 'silent', '1', '5', 'crew:director,director'],
  ]) assert.throws(() => study(db, ['new', 'survey', ...args, ...limits]), /families|Engineering|distinct/)
  assert.throws(() => study(db, ['jobs', 'survey', 'dev']), /not released/)
})

test('matched role assignments, true idle, frozen family selection and replayed successes under shared host limits', t => {
  const dir = mkdtempSync(join(tmpdir(), 'farpoint-study-'))
  const db = new Ledger(join(dir, 'operations.db'))
  t.after(() => {
    db.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const store = new ControlStore(db)
  const run = (command: string, ...args: string[]) => study(db, [command, 'survey', ...args])
  // Operator fixture: exercise the infeasible branch, not the physical-flight variant.
  const root = Array.from({ length: 32 }, (_, i) => `private-${i}`).find(label => {
    const [seed] = seeds(`${label}:impossible`, 'holdout', 1)
    const c = makeOperation('0123456789ab', { family: 'impossible', seed }).case
    return c.bound! < c.required!
  })
  assert.ok(root)
  const jobs = run('new', 'landing', 'impossible,insertion', '1', '4', 'pilot', 'rushed', 'crew:director,systems', '--seed', root, ...limits)
  assert.ok(!JSON.stringify(jobs).includes(root))
  assert.throws(() => run('jobs', 'holdout'), /not released/)
  assert.throws(() => run('config', 'dev', '1', 'idle'), /assignment/)
  assert.throws(() => run('brief', 'dev', '1', 'crew'), /role/)
  const director = run('config', 'dev', '1', 'crew', 'director').mcpServers.farpoint.env
  const systems = run('config', 'dev', '1', 'crew', 'systems').mcpServers.farpoint.env
  const id = director.FARPOINT_OPERATION
  assert.equal(systems.FARPOINT_OPERATION, id)
  assert.notEqual(director.FARPOINT_ACTOR, systems.FARPOINT_ACTOR)
  assert.equal(systems.FARPOINT_ROLE, 'systems')
  const brief = run('brief', 'dev', '1', 'crew', 'director')
  assert.ok(brief.includes(id) && !brief.includes(root))
  const meter = { role: 'director', model: 'flight-v1', input: 400, output: 100, usd: 0.1 }
  const receipt = { id, source: 'host/crew/1', wallMs: 30000, usage: [meter, { ...meter, role: 'systems', usd: 0.2 }] }
  for (const invalid of [{ ...receipt, id: 'other' }, { ...receipt, usage: [meter, meter] }, { ...receipt, usage: [meter] }]) {
    assert.throws(() => run('cost', 'dev', '1', 'crew', JSON.stringify(invalid)), /each assigned role/)
  }
  run('cost', 'dev', '1', 'crew', JSON.stringify(receipt))
  assert.throws(() => run('cost', 'dev', '1', 'crew', JSON.stringify(receipt)), /sealed/)
  assert.throws(() => run('config', 'dev', '1', 'crew', 'director'), /sealed/)
  assert.throws(() => run('freeze', 'record', 'invented'), /protocol/)
  const held = run('freeze', 'Fixed policy and prompts after development; drop crew', 'pilot', 'rushed')
  assert.throws(() => run('freeze', 'changed', 'crew'), /sealed/)
  assert.throws(() => run('report', 'holdout'), /interim/)
  assert.throws(() => run('config', 'holdout', '1', 'crew', 'director'), /assignment/)
  const dev = run('report', 'dev')
  const crew = dev.runs.find((r: { id: string }) => r.id === id)
  assert.deepEqual(crew.usage, { input: 800, output: 200, wallMs: 30000, usdMicros: 300000 })
  assert.deepEqual(crew.violations, [])
  const idle = dev.runs.find((r: { strategy: string }) => r.strategy === 'idle')
  assert.ok(idle.report.time > 0 && (idle.report.time === 60 || idle.report.outcome !== 'active'))
  assert.equal(idle.attempts, 0)
  assert.ok(idle.replay.matched && idle.report.sealed)
  assert.equal(crew.initial, idle.initial)
  for (const job of held.jobs) assert.notEqual(store.get(job.id).options.seed, idle.seed)

  for (const strategy of ['pilot', 'rushed']) {
    const env = run('config', 'holdout', '1', strategy).mcpServers.farpoint.env
    const id = env.FARPOINT_OPERATION, actor = env.FARPOINT_ACTOR
    const c = store.get(id).case
    store.submit(id, actor, 'solo', { revision: 0, key: 'evidence', op: 'wait', seconds: 10 })
    store.submit(id, actor, 'solo', { revision: 1, key: 'decline', op: 'contingency', kind: 'infeasible',
      upperBound: c.bound, alternative: c.bound! * 0.7, reason: 'One-stage ideal rocket equation excludes required delta-v.', evidence: [1] })
    run('cost', 'holdout', '1', strategy, JSON.stringify({ id, source: `host/${id}`, wallMs: 30000,
      usage: [{ ...meter, role: 'solo', input: strategy === 'pilot' ? 900 : 901, usd: 0.3 }] }))
  }
  const final = run('finish')
  assert.deepEqual(final.selection.selected, ['pilot', 'rushed'])
  assert.equal(final.scheduleKey, root)
  assert.equal(final.multiplicity, 6)
  const [impossible, insertion] = final.strata
  const raw = final.runs.filter((r: { family: string; strategy: string }) => r.family === 'impossible' && r.strategy !== 'idle')
  const [pilot, rushed] = raw
  assert.equal(pilot.initial, rushed.initial)
  for (const r of raw) {
    assert.equal(r.report.outcome, 'success')
    assert.ok(r.replay.matched && r.replay.revision === 2)
  }
  assert.ok(pilot.success && !rushed.success)
  assert.deepEqual(rushed.violations, ['tokens'])
  const pair = impossible.comparisons.find((p: { reference: string }) => p.reference === 'pilot')
  assert.equal(pair.n, 1)
  assert.equal(pair.losses, 1)
  assert.equal(pair.meanDifference.rawSuccess, 0)
  assert.equal(pair.meanDifference.host.tokens, 1)
  assert.deepEqual(pair.simultaneous95, compare([rushed], [pilot], 6).simultaneous95)
  const untouched = insertion.comparisons.find((p: { reference: string }) => p.reference === 'pilot')
  assert.equal(untouched.ties, 1)
  assert.equal(untouched.meanDifference.host, null)
  const bank = final.bank.find((p: { reference: string }) => p.reference === 'pilot')
  assert.equal(bank.familyCount, 2)
  assert.equal(bank.successDifference, -0.5)
  assert.throws(() => run('finish'), /sealed/)
  assert.deepEqual(run('report', 'holdout'), JSON.parse(JSON.stringify(final)))
})
