import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test, type TestContext } from 'node:test'
import { Ledger } from '../ledger.ts'
import type { Data, Event, Role, Snapshot } from '../ops/endurance/core.ts'
import { observer } from '../ops/endurance/observer.ts'
import { CampaignStore } from '../ops/endurance/store.ts'
import { study } from '../ops/endurance/study.ts'
import { defaultAccess } from '../ops/endurance/world.ts'

async function open(t: TestContext, store: CampaignStore, id: string, role: Role | 'operator') {
  const { server, base } = await observer(store, id, role)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server[Symbol.asyncDispose]())
  const addr = server.address()
  assert(addr && typeof addr !== 'string')
  return `http://127.0.0.1:${addr.port}${base}`
}
async function get<T>(url: string): Promise<T> {
  const response = await fetch(url)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  return await response.json() as T
}
interface Review {
  revision: number; time: number; perspective: string; assets: Snapshot[]; shipments: Data[]; plans: Data[]; alerts: Data[]
}

test('same-clock revisions keep earlier forecast, role-private notes and exact evidence separate over HTTP', async t => {
  const ledger = new Ledger(':memory:'), store = new CampaignStore(ledger)
  t.after(() => ledger.db.close())
  const w = store.create({ family: 'sandbox', seed: 8, roles: ['director', 'planner', 'logistics'], ships: 0, sites: 1 })
  const { id } = w, planner = defaultAccess(w, 'planner'), director = defaultAccess(w, 'director')
  const milestone = { id: 'dock', owner: 'fleet', title: 'Approach', due: 3600, forecast: 'arrive early' }
  store.submit(id, planner, { key: 'forecast', revision: w.revision, tool: 'create_plan', args: { objective: 'Resupply', milestones: [milestone] } })
  const before = store.get(id), [plan] = Object.keys(before.agency.plans)
  store.submit(id, director, { key: 'private', revision: before.revision, tool: 'team_note', args: { to: 'planner', text: 'Reserved for planning' } })
  store.submit(id, planner, { key: 'slip', revision: store.get(id).revision, tool: 'revise_plan', args: {
    plan, version: 1, objective: 'Revised arrival', milestones: [{ ...milestone, due: 7200, forecast: 'rebooked' }],
  } })
  const head = store.get(id), revision = head.revision
  const [desk, logistics, invalid] = await Promise.all([open(t, store, id, 'planner'), open(t, store, id, 'logistics'), open(t, store, id, 'safety')])
  const old = await get<Review>(`${desk}view?revision=${before.revision}`)
  assert.equal(old.plans[0].due, 3600)
  assert.doesNotMatch(JSON.stringify(old), /Reserved for planning|Revised arrival|rebooked/)
  const latest = await get<Review>(`${desk}view?at=0`)
  assert.equal(latest.revision, revision); assert.equal(latest.plans[0].due, 7200)
  const rewind = await get<Review>(`${desk}view?revision=${revision}&plan=${plan}&version=1`)
  assert.deepEqual(rewind, old)
  const first = await get<{ record: { milestones: Data[] } }>(`${desk}plan?revision=${before.revision}&plan=${plan}&version=1`)
  assert.equal(first.record.milestones[0].forecast, 'arrive early')
  const journal = `${desk}journal?revision=${revision}`
  const { events } = await get<{ events: Event[] }>(`${journal}&tag=team_note`)
  assert.equal(events[0].data.text, 'Reserved for planning')
  const receipt = `&receipt=${events[0].seq}`
  assert.deepEqual((await get<{ events: Event[] }>(journal + receipt)).events, events)
  for (const url of [`${logistics}journal?revision=${revision}`, `${logistics}journal?revision=${revision}${receipt}`, `${desk}journal?revision=${before.revision}`]) {
    const page = await get<{ events: Event[] }>(url)
    assert.doesNotMatch(JSON.stringify(page), /Reserved for planning/)
    if (url.includes('receipt=')) assert.deepEqual(page.events, [])
  }
  for (const url of [`${desk}plan?revision=${before.revision}&plan=${plan}&version=2`, `${invalid}view`, `${desk}view?role=operator`,
    `${desk}operator`, `${desk}journal?revision=${revision}&perspective=operator`, `${desk}view?id=other`,
    `${desk}view?revision=${revision}&revision=0`, `${desk}view?at=0&revision=0`, `${desk}journal`]) {
    const response = await fetch(url)
    assert.equal(response.status, 403); assert.equal(await response.text(), 'Review unavailable')
  }
  assert.equal((await fetch(`${desk}view`, { method: 'POST' })).status, 405)
  assert.equal((await fetch(`${desk}view`, { headers: { origin: 'http://localhost:9999' } })).status, 403)
})

test('two readers follow a missed shipment and stale position without consuming or acknowledging anything', async t => {
  const ledger = new Ledger(':memory:'), store = new CampaignStore(ledger)
  t.after(() => ledger.db.close())
  const w = store.create({ family: 'sandbox', seed: 9, ships: 1, sites: 2, cadence: 600, mode: 'engineering' })
  const { id } = w, who = defaultAccess(w)
  const [from, to] = Object.values(w.seen).filter(a => a.kind === 'site').map(a => a.id)
  const ship = Object.values(w.seen).find(a => a.kind === 'ship')!
  const send = (key: string, tool: string, args: Data) => store.submit(id, who, { key, tool, args, revision: store.get(id).revision })
  send('book', 'create_shipment', { shipment: 'ice1', from, to, resource: 'ice', amount: 5, due: [0, 5] })
  send('alarm', 'set_watch', { condition: { kind: 'deadline', at: 10 } })
  send('move', 'advance_to_decision', { seconds: 10 })
  const state = store.get(id), report = store.report(id), replay = store.replay(id)
  assert.equal(replay.matched, true)
  const [ground, truth] = await Promise.all([open(t, store, id, 'solo'), open(t, store, id, 'operator')])
  store.db.exec('PRAGMA query_only=ON')
  assert.equal((await fetch(new URL('/view', truth))).status, 403)
  const [a, b] = await Promise.all([get<Review>(`${ground}view`), get<Review>(`${truth}view`)])
  assert.equal(a.perspective, 'solo'); assert.equal(b.perspective, 'operator')
  assert.equal(a.revision, state.revision); assert.equal(a.time, 10)
  assert.equal(a.alerts[0].acknowledged, false)
  assert.equal(a.shipments[0].status, 'overdue'); assert.equal(a.shipments[0].accepted, 0)
  assert.deepEqual([a.shipments[0].from, a.shipments[0].to], [from, to])
  const booking = await get<{ record: { shipment: Data } }>(`${ground}shipment?revision=${state.revision}&shipment=ice1`)
  assert.equal(booking.record.shipment.status, 'overdue')
  assert.equal(a.assets.find(v => v.id === ship.id)!.measuredAt, 0)
  assert.equal(b.assets.find(v => v.id === ship.id)!.measuredAt, 10)
  const past = await get<Review>(`${ground}view?at=9`)
  assert.equal(past.time, 0); assert.deepEqual(past.alerts, [])
  assert.equal(past.shipments[0].status, 'pending')
  const initial = await get<Review>(`${ground}view?revision=${w.revision}`)
  assert.deepEqual(initial.shipments, [])
  assert.equal((await fetch(`${ground}shipment?revision=${w.revision}&shipment=ice1`)).status, 403)
  await get(`${ground}journal?revision=${a.revision}&asset=${ship.id}`)
  const reconnected = await open(t, store, id, 'solo')
  assert.deepEqual(await get(`${reconnected}view`), a)
  assert.deepEqual(store.get(id), state); assert.deepEqual(store.report(id), report)
  assert.deepEqual(store.replay(id), replay)
})

test('a day-10 rejected transfer is private at day 11 and arrives on day 13 with its original measurement', async t => {
  const ledger = new Ledger(':memory:'), store = new CampaignStore(ledger)
  t.after(() => ledger.db.close())
  const w = store.create({ family: 'sandbox', seed: 3, workload: 'telemetry' }), who = defaultAccess(w)
  const day = 86400
  store.submit(w.id, who, { revision: 0, tool: 'transfer_resources', key: 'send',
    args: { asset: 'far', to: 'port', resource: 'water', amount: 15, when: { at: 10 * day } } })
  store.submit(w.id, who, { revision: 1, tool: 'advance_to_decision', key: 'early', args: { seconds: 11 * day } })
  store.submit(w.id, who, { revision: 2, tool: 'advance_to_decision', key: 'late', args: { seconds: 2 * day + 600 } })
  const [ground, truth] = await Promise.all([open(t, store, w.id, 'solo'), open(t, store, w.id, 'operator')])
  const receipts = async (url: string, revision: number) => (await get<{ events: Event[] }>(`${url}journal?tag=receipt&revision=${revision}`)).events
  const before = await receipts(ground, 2), physical = await receipts(truth, 2), after = await receipts(ground, 3)
  assert.deepEqual(before.map(e => e.data.state), ['received'])
  assert.ok(physical.some(e => e.time === 10 * day && e.data.state === 'rejected'))
  const fault = after.find(e => e.data.state === 'rejected')!
  assert.equal(fault.measuredAt, 10 * day)
  assert.ok(fault.time >= 13 * day && fault.time < 13 * day + 600)
  assert.equal(store.replay(w.id).matched, true)
})

test('even a separately launched truth listener denies an unreleased holdout until the study finishes', async t => {
  const ledger = new Ledger(':memory:'), store = new CampaignStore(ledger)
  t.after(() => ledger.db.close())
  study(ledger, ['new', 'blind', JSON.stringify({ dev: ['night-shift'], holdout: ['last-tanker'], seed: 'review',
    repeats: 1, attempts: 1, tokens: 100, wallMs: 3000, usd: 1, strategies: [
      { name: 'A', roles: ['solo'], model: 'M', policy: 'A1', prompt: 'P' },
      { name: 'B', roles: ['director', 'fleet'], model: 'M', policy: 'B1', prompt: 'Q' },
    ] })])
  const { jobs } = study(ledger, ['freeze', 'blind', JSON.stringify({ primary: ['B', 'A'], selection: 'both',
    effect: 0.1, assistance: 'none', protocol: 'isolation v1', instrumentation: 'host v1' })]) as { jobs: { id: string }[] }
  const truth = await open(t, store, jobs[0].id, 'operator')
  for (const route of ['', 'view', 'view?revision=0', 'journal?revision=0']) {
    const denied = await fetch(truth + route)
    assert.equal(denied.status, 403); assert.equal(await denied.text(), 'Review unavailable')
  }
  study(ledger, ['finish', 'blind'])
  const released = await get<Review>(`${truth}view`)
  assert.equal(released.perspective, 'operator')
  assert.equal(released.time, store.get(jobs[0].id).now)
})
