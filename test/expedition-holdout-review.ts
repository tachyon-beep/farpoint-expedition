import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { TestContext } from 'node:test'
import type { Ledger } from '../ledger.ts'
import type { Role } from '../ops/endurance/core.ts'
import { observer } from '../ops/expedition/observer.ts'
import { matched, type Diagnostic } from '../ops/expedition/release.ts'
import { ExpeditionStore } from '../ops/expedition/store.ts'

export async function open(t: TestContext, store: ExpeditionStore, id: string, role: Role | 'operator') {
  const { server, base } = await observer(store, id, role)
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  t.after(() => server[Symbol.asyncDispose]())
  const address = server.address()
  assert(address && typeof address !== 'string')
  return `http://127.0.0.1:${address.port}${base}`
}
export async function read<T>(url: string): Promise<T> {
  const r = await fetch(url)
  assert.equal(r.status, 200); assert.equal(r.headers.get('cache-control'), 'no-store')
  return await r.json() as T
}
export async function denied(url: string) {
  const r = await fetch(url)
  assert.equal(r.status, 403); assert.equal(r.headers.get('cache-control'), 'no-store')
  assert.equal(await r.text(), 'Review unavailable')
}

/** Use the study's actual holdout rather than installing imitation seal records. */
export async function verifyReview(t: TestContext, ledger: Ledger, id: string) {
  const store = new ExpeditionStore(ledger)
  const [desk, truth] = await Promise.all([open(t, store, id, 'solo'), open(t, store, id, 'operator')])
  const routes = ['', 'expedition.css', 'expedition.js', 'view', 'view?revision=0', 'journal?revision=0', 'compare?revision=0', 'incident?revision=0&asset=home']
  for (const route of routes) await denied(truth + route)
  await denied(`${desk}compare?revision=0`)
  await denied(`${desk}incident?revision=0&asset=home`)
  assert.equal((await read<{ perspective: string }>(`${desk}view?revision=0`)).perspective, 'solo')
  return async () => {
    const before = store.get(id), replay = store.replay(id)
    const view = await read<{ perspective: string; revision: number }>(`${truth}view`)
    assert.equal(view.perspective, 'operator')
    const base = `compare?revision=${view.revision}`
    await denied(desk + base)
    const group = matched(store.db, id)
    assert(group.length > 1)
    const elapsed = await read<{ arms: { arm: string; status: string; violations: string[] }[]; branches: Diagnostic[] }>(truth + base)
    assert.deepEqual(elapsed.arms.map(r => r.arm), group.map(r => r.arm))
    assert(elapsed.arms.some(r => r.violations.includes('replayMismatch')))
    assert(elapsed.arms.some(r => r.status === 'noAttempt'))
    assert(elapsed.branches.some(d => d.verdict === 'admissible' && d.decisions.length && d.effects.replay))
    assert(elapsed.branches.some(d => d.verdict === 'inconclusive' && d.effects.viability === 'unresolved'))
    const launch = await read<{ arms: { missing: string }[] }>(`${truth}${base}&source=fact&tag=agency_departure&occurrence=2`)
    assert.equal(launch.arms.length, group.length)
    assert(launch.arms.some(a => a.missing === 'agency_departure #2'))
    const change = await read<{ arms: { revision?: number; missing?: string }[] }>(`${truth}${base}&source=delivery&tag=handover&occurrence=1`)
    assert(change.arms.some(a => a.revision === 2)); assert(change.arms.some(a => a.missing))
    assert.deepEqual(store.get(id), before); assert.deepEqual(store.replay(id), replay)
  }
}
