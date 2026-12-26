import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Ledger } from '../ledger.ts'
import { DAY, type Event } from '../ops/endurance/core.ts'
import { defaultAccess } from '../ops/endurance/world.ts'
import type { Investigation } from '../ops/expedition/investigation.ts'
import { ExpeditionStore } from '../ops/expedition/store.ts'
import type { Diagnostic } from '../ops/expedition/release.ts'
import { study } from '../ops/expedition/study.ts'
import type { View } from '../web/expedition-panels.ts'
import { marks } from '../web/expedition-map.ts'
import { commission, onset } from './expedition-incident.ts'
import { open, read, denied } from './expedition-holdout-review.ts'

test('day 742: delayed wear report, turnover, independent review, missed delivery and unpowered replacement', async t => {
  const ledger = new Ledger(':memory:'); t.after(() => ledger.db.close())
  const { id, store } = commission(ledger), source = new ExpeditionStore(ledger)
  const before = store.get(id), replay = store.replay(id)
  assert(replay.matched)
  const [desk, truth] = await Promise.all([open(t, source, id, 'fleet'), open(t, source, id, 'operator')])
  const first = await read<View>(`${desk}view?revision=1`), successor = await read<View>(`${desk}view?revision=2`)
  assert.equal(first.actor, 'fleet'); assert.equal(successor.actor, 'Nova')
  assert.equal(successor.time, onset + 10)
  for (const v of [first, successor]) {
    const ship = v.assets.find(a => a.id === 'tanker')!
    assert.equal(ship.measuredAt, onset); assert.equal(ship.condition.engine, 1)
    const journal = await read<{ events: Event[] }>(`${desk}journal?revision=${v.revision}&asset=tanker&tag=equipment_limit`)
    assert.deepEqual(journal.events, [])
    assert.doesNotMatch(JSON.stringify(v), /reactor_wear|physicalParts|"failure"|"seed"/)
  }
  const late = await read<{ events: Event[] }>(`${desk}journal?revision=3&asset=tanker&tag=equipment_limit`)
  assert.equal(late.events[0].data.part, 'engine'); assert.equal(late.events[0].measuredAt, onset)
  assert(late.events[0].time > successor.time)
  const earlyTruth = await read<View>(`${truth}view?revision=1`)
  assert.equal(earlyTruth.assets.find(a => a.id === 'tanker')!.condition.engine, 0)
  const absent = await read<Investigation>(`${truth}incident?revision=2&asset=tanker&part=engine`)
  assert.equal(absent.warning, undefined); assert.deepEqual(absent.desks, [])
  const query = `${truth}incident?revision=${before.revision}`
  const chain = await read<Investigation>(`${query}&asset=tanker&part=engine&until=${onset + 60}`)
  assert.equal(chain.receivedAt, late.events[0].time); assert.equal(chain.atDesk, onset + 30)
  const fleet = chain.desks.find(d => d.grant.role === 'fleet')!
  assert.equal(fleet.grant.actor, 'Nova'); assert.equal(fleet.remaining, 30)
  assert(fleet.tools.includes('flight_command')); assert(!fleet.tools.includes('authorize'))
  assert(chain.desks.some(d => d.grant.role === 'director' && d.tools.includes('authorize')))
  const events = chain.timeline, resolve = (tag: string, state: string) => events.find(e => e.tag === tag && e.data.state === state && e.basis === 'delivered')!
  const receipt = resolve('receipt', 'confirmed'), blocked = resolve('receipt', 'rejected')
  assert(receipt.measuredAt! < receipt.time); assert.equal(blocked.data.tool, 'transfer_resources')
  const result = blocked.data.result
  assert(result && typeof result === 'object' && 'code' in result && result.code === 'LINK')
  const lateWarning = await read<Investigation>(`${query}&asset=tanker&part=engine&until=${onset + 19}`)
  assert(lateWarning.receivedAt! > lateWarning.deadline && lateWarning.desks.every(d => d.remaining === -11))
  const intent = events.find(e => e.key === receipt.links.find(l => l.relation === 'responds to')!.key)!
  const approval = events.find(e => e.key === intent.links.find(l => l.relation === 'authorized')!.key)!
  assert.equal(approval.data.reviewer, 'director'); assert.equal(approval.links[0].relation, 'reviewed terms')
  const grid = await read<Investigation>(`${query}&asset=grid`)
  const loss = grid.timeline.find(e => e.tag === 'service_loss')!
  assert.equal(loss.time, onset)
  const cause = await read<Investigation>(`${query}&asset=grid&key=${loss.links[0].key}`)
  assert.equal(cause.timeline[0].tag, 'reactor_wear'); assert.equal(cause.timeline[0].data.output, 0)
  assert(grid.timeline.some(e => e.tag === 'grid_outage' && !e.links.some(l => l.relation === 'recorded dependency')))
  assert(grid.timeline.some(e => e.tag === 'intent' && e.data.tool === 'maintain_equipment'))
  assert(grid.timeline.some(e => e.data.tool === 'transfer_resources'))
  const replacement = grid.timeline.find(e => e.tag === 'receipt' && e.data.tool === 'maintain_equipment' && e.data.state === 'rejected')!
  const reason = replacement.data.result
  assert(reason && typeof reason === 'object' && 'code' in reason && reason.code === 'SERVICE')
  assert.equal(replacement.time, onset + 65)
  assert.deepEqual(store.get(id), before); assert.deepEqual(store.replay(id), replay)
})

test('pin every read to its original desk and commit; reject stale capabilities, extra parameters and private assets', async t => {
  const ledger = new Ledger(':memory:'); t.after(() => ledger.db.close())
  const store = new ExpeditionStore(ledger)
  const w = store.create({ family: 'sandbox', seed: 17, roles: ['director', 'fleet', 'logistics'], ships: 2 })
  const [fleet, logistics, truth] = await Promise.all([open(t, store, w.id, 'fleet'), open(t, store, w.id, 'logistics'), open(t, store, w.id, 'operator')])
  const pinned = await read<View>(`${fleet}view`)
  const who = defaultAccess(w, 'director')
  store.submit(w.id, who, { revision: 0, key: 'one', tool: 'team_note', args: { to: 'fleet', text: 'confidential fleet message' } })
  store.submit(w.id, who, { revision: 1, key: 'two', tool: 'set_watch', args: { condition: { kind: 'reading', asset: 'home', resource: 'water', below: 1e6 } } })
  const before = store.get(w.id), replay = store.replay(w.id)
  assert(before.agency.watches.length && !before.agency.watches[0].acknowledged)
  const again = await open(t, store, w.id, 'fleet')
  store.db.exec('PRAGMA query_only=ON')
  assert.deepEqual(await read(`${again}view?revision=0`), pinned)
  const current = await read<View>(`${fleet}view?at=0`)
  assert.equal(current.revision, 2); assert.equal(current.alerts![0].acknowledged, false)
  assert.match(JSON.stringify(await read(`${fleet}journal?revision=2`)), /confidential fleet message/)
  assert.doesNotMatch(JSON.stringify(await read(`${logistics}journal?revision=2`)), /confidential fleet message/)
  assert.doesNotMatch(JSON.stringify(await read(`${fleet}journal?revision=0`)), /confidential fleet message/)
  const bundle = await (await fetch(`${fleet}expedition.js`)).text()
  assert.doesNotMatch(bundle, /confidential fleet message|agency_departure|Private diagnostics|depositAt|fingerprint|fatigue threshold|reactor_wear|6\.28e12/)
  assert.match(bundle, /Navigator/)
  for (const suffix of ['view?id=other', 'view?role=operator', 'view?revision=1&revision=0', 'view?at=0&revision=0', 'view?revision=3', 'compare?revision=0',
    'incident?revision=2&asset=home', 'journal', 'track?asset=home', 'expedition.js.map', 'endurance.js', 'profile.ts']) await denied(fleet + suffix)
  await denied(new URL('/view', truth).href)
  await denied(new URL(new URL(fleet).pathname + 'view', again).href)
  assert.equal((await fetch(`${truth}view`, { method: 'POST' })).status, 405)
  assert.equal((await fetch(`${fleet}view`, { headers: { origin: 'http://localhost:9988' } })).status, 403)
  const ship = pinned.assets.find(a => a.kind === 'ship')!
  const track = await read<{ points: { r: number[]; seq: number }[] }>(`${fleet}track?revision=0&asset=${ship.id}`)
  const point = marks(pinned.bodies, pinned.assets, ship.body).find(m => m.key === `asset:${ship.id}`)!
  assert.deepEqual(point.r, track.points[0].r); assert.equal(point.basis, `R${track.points[0].seq}`)
  assert.equal(point.error, 501)
  assert.deepEqual(store.get(w.id), before); assert.deepEqual(store.replay(w.id), replay)
})

test('desk decisions cross a page boundary without exposing restricted entries or future revisions', async t => {
  const ledger = new Ledger(':memory:'); t.after(() => ledger.db.close())
  const store = new ExpeditionStore(ledger)
  const w = store.create({ family: 'sandbox', seed: 7, roles: ['director', 'fleet'] })
  const who = defaultAccess(w, 'director')
  for (let i = 0; i < 102; i++) {
    store.submit(w.id, who, { revision: i, key: `decision${i}`, tool: 'record_knowledge',
      args: { kind: 'decision', subject: 'Shift', text: `Dispatch ${i}`, confidence: 1, visibility: i === 100 ? 'role' : 'team' } })
  }
  const desk = await open(t, store, w.id, 'fleet')
  const previous = await read<View>(`${desk}view?revision=101`)
  const current = await read<View>(`${desk}view?revision=102`)
  assert.equal(previous.decisions.at(-1)!.text, 'Dispatch 99')
  assert.deepEqual(current.decisions.slice(99).map(d => d.text), ['Dispatch 99', 'Dispatch 101'])
})

test('a low-reserve watch links both the incoming load and reported source condition, never inventory in transit', async t => {
  const ledger = new Ledger(':memory:'); t.after(() => ledger.db.close())
  const store = new ExpeditionStore(ledger), w = store.create({ family: 'broken-supply-chain', seed: 42 })
  const who = defaultAccess(w)
  store.submit(w.id, who, { revision: 0, key: 'watch', tool: 'set_watch', args: { condition: { kind: 'reading', asset: 'camp', resource: 'fuel', below: 10 } } })
  store.submit(w.id, who, { revision: 1, key: 'tanker', tool: 'dispatch_relief', args: { duty: 'first', corridor: 'spur' } })
  const desk = await open(t, store, w.id, 'solo'), view = await read<View>(`${desk}view?revision=2`)
  const alert = view.alerts![0], car = view.supply!.journeys.find(j => j.to === alert.asset)!
  assert.equal(alert.asset, 'camp'); assert.equal(car.state, 'loading'); assert.equal(car.accepted, 0)
  const camp = view.assets.find(a => a.id === alert.asset)!
  assert.equal(camp.free.fuel, 0); assert.equal(camp.inventory.fuel, 0)
  assert(view.assets.find(a => a.id === car.source)?.condition.port !== undefined)
  const truth = await open(t, store, w.id, 'operator')
  const url = `${truth}incident?revision=2&asset=camp`
  const incident = await read<Investigation>(url)
  const watch = incident.timeline.find(e => e.tag === 'watch_alert')!
  const link = watch.links.find(l => l.relation === 'measured')!
  assert.equal(link.key, `R${alert.evidence}`)
  const [sample] = (await read<Investigation>(`${url}&key=${link.key}`)).timeline
  assert.equal(sample.tag, 'telemetry')
  assert.equal(sample.asset, 'camp')
  assert.equal(sample.measuredAt, watch.data.measuredAt)
  assert(sample.dependents!.some(l => l.key === watch.key))
  const older = await read<View>(`${desk}view?revision=1`)
  assert.deepEqual(older.supply!.journeys, [])
})

test('private alternative uses paid reserve cars to finish the duty; merely inspecting the network leaves feasibility open', async t => {
  const ledger = new Ledger(':memory:'); t.after(() => ledger.db.close())
  const store = new ExpeditionStore(ledger), w = store.create({ family: 'broken-supply-chain', seed: 42 })
  const who = defaultAccess(w)
  store.submit(w.id, who, { revision: 0, key: 'miss', tool: 'advance_to_decision', args: { seconds: 2 * DAY + 1 } })
  store.seal(w.id)
  const before = store.trace(w.id), truth = await open(t, store, w.id, 'operator')
  const wait = (seconds: number) => ({ tool: 'advance_to_decision', args: { seconds } })
  const dispatch = (duty: string) => ({ tool: 'dispatch_relief', args: { corridor: 'spur', duty } })
  const query = { tool: 'query_supply', args: {}, read: true }
  for (const [label, steps] of [['reserve', [query, dispatch('first'), wait(21600), dispatch('second'), wait(30 * DAY), wait(30 * DAY), wait(30 * DAY)]],
    ['inspect', [query]]] as const) study(ledger, ['diagnose', w.id, '0', 'solo', label, JSON.stringify(steps)])
  const page = await read<{ branches: Diagnostic[] }>(`${truth}compare?revision=1`)
  const [reserve, inspect] = page.branches
  assert.equal(reserve.verdict, 'admissible'); assert.equal(reserve.effects.viability, 'demonstrated')
  assert.equal(reserve.effects.outcome, 'success'); assert.equal(reserve.charges, 6)
  assert.equal(inspect.verdict, 'inconclusive'); assert.equal(inspect.effects.viability, 'unresolved')
  assert.deepEqual(store.trace(w.id), before); assert(store.replay(w.id).matched)
  const chain = await read<Investigation>(`${truth}incident?revision=1&asset=camp`)
  const visit = async (key: string) => (await read<Investigation>(`${truth}incident?revision=1&asset=camp&key=${key}`)).timeline[0]
  let step = chain.timeline.find(e => e.tag === 'maintenance_missed' && e.basis === 'physical')!
  for (const tag of ['service_penalty', 'contract_shortfall', 'missed_departure', 'production_dispatch']) {
    step = await visit(step.links[0].key)
    assert.equal(step.tag, tag)
  }
  while (step.tag === 'production_dispatch' && step.data.reason !== 'power' && step.links.length) step = await visit(step.links[0].key)
  assert.equal(step.data.reason, 'power')
})
