import assert from 'node:assert/strict'
import test from 'node:test'
import { Ledger } from '../ledger.ts'
import { execute } from '../sim/commands.ts'
import { designs, mass } from '../sim/flight.ts'
import { start, view, type Run } from '../sim/missions.ts'
import { altitudePlan } from '../sim/planning.ts'
import { forecast, rendezvousPlan } from '../sim/prediction.ts'
import { groundPass } from '../sim/track.ts'

function complete(run: Run) {
  const v = view(run)
  assert.equal(v.outcome, 'success', JSON.stringify({ goals: v.mission.goals, last: run.flight.events.slice(-5), status: v.flight.status }))
  assert.equal(v.score, 100)
  assert.ok(v.flight.t <= v.frontier!.deadline!)
}

test('a guard, event timeout or missed epoch commits only the flown prefix and cuts thrust', t => {
  const db = new Ledger(':memory:')
  t.after(() => db.db.close())
  const { id } = db.create({ scenario: 'academy', frontier: true }, 'ops')
  const stop = db.fly({ id, revision: 0, actions: [{ op: 'control', throttle: .4 }, { op: 'at', time: 4 },
    { op: 'guard', metric: 'altitude', min: 200_000 }, { op: 'stage' }] }, 'pilot')
  assert.equal(stop.flight.t, 4)
  assert.equal(stop.flight.controls.throttle, 0)
  assert.ok(stop.telemetry.fuel < 6000 && stop.flight.stages.length === 1)
  assert.equal(db.log(id).at(-1)!.actions.length, 3)
  const timeout = db.fly({ id, revision: 1, actions: [{ op: 'guard', metric: 'charge', min: 1 },
    { op: 'advance', until: 'altitudeAbove', value: 1e6, seconds: 2, stopOnTimeout: true }, { op: 'stage' }] }, 'ops')
  assert.equal(timeout.flight.t, 6)
  assert.match(timeout.flight.events.at(-1)!.text, /Time limit/)
  const late = db.fly({ id, revision: 2, actions: [{ op: 'at', time: 2 }, { op: 'stage' }] }, 'pilot')
  assert.equal(late.flight.stages.length, 1)
  assert.equal(late.flight.t, 6)
  assert.throws(() => db.fly({ id, revision: 3, actions: [{ op: 'at', time: 50 }, { op: 'guard', metric: 'time' }] }, 'pilot'), /minimum/)
  assert.equal(db.get(id).flight.t, 6)
})

test('sunrise: economy, array tracking and timed passes avoid a fatal brownout', () => {
  const r = start('light', 'sunrise', undefined, false)
  const snapshot = structuredClone(r)
  const bad = forecast(r, 600, 20)
  assert.match(bad.reason!, /Power lost/)
  assert.deepEqual(r, snapshot)
  execute(r, [{ op: 'power', arrays: 'tracking', economy: true }, { op: 'advance', seconds: 600, until: 'sunlight' },
    { op: 'advance', seconds: 800, until: 'charged' }, { op: 'scan' }, { op: 'advance', seconds: 600, until: 'link' }, { op: 'downlink' }])
  assert.equal(r.frontier!.power.brownouts, 0)
  complete(r)
})

test('inclined survey: a site fix remains reachable across seeds and records cannot be duplicated', () => {
  for (const seed of [0, 2, 43]) {
    const r = start('survey', 'mapper', undefined, false, seed)
    const prediction = groundPass(view(r)).passes[0]
    assert.ok(prediction.miss < r.frontier!.site!.radius && prediction.slope >= 0)
    execute(r, [{ op: 'advance', until: 'overSite', seconds: 2300, stopOnTimeout: true }])
    const site = view(r).frontier!.site!
    assert.ok(site.distance <= site.radius)
    assert.ok(prediction.closest.dt >= r.flight.t - 2 && prediction.closest.dt < r.flight.t + 60)
    execute(r, [{ op: 'scan' }])
    assert.throws(() => execute(r, [{ op: 'scan' }]), /Already surveyed/)
    execute(r, [{ op: 'advance', seconds: 450 }, { op: 'scan' }, { op: 'advance', until: 'link', seconds: 5000 }, { op: 'downlink' }])
    complete(r)
  }
})

test('depot: match velocity on a nearly empty tank and raise orbit on transferred fuel', () => {
  const r = start('refuel', 'depot', undefined, false, 7)
  const plan = rendezvousPlan(r)
  assert.equal(r.flight.t, 0)
  execute(r, [...plan.actions, { op: 'dock' }, { op: 'refuel', kg: 1500 }, { op: 'undock' }])
  assert.equal(r.frontier!.fleet.stationFuel, 2500)
  const raise = altitudePlan(r.flight, 210_000)
  execute(r, [{ op: 'burn', prograde: raise.departure }, { op: 'burn', prograde: raise.arrival, delay: raise.secondsBetweenBurnCenters - 3 }])
  complete(r)
})

test('salvage: capture another vehicle, keep its mass through staging and recover under canopy', () => {
  const r = start('capture', 'salvage')
  assert.throws(() => execute(r, [{ op: 'scan', probe: 'relic' }]), /surveyor/)
  execute(r, rendezvousPlan(r, 80).actions)
  const before = mass(r.flight)
  execute(r, [{ op: 'recover' }])
  assert.ok(Math.abs(mass(r.flight) - before - 210) < 1e-6)
  execute(r, [{ op: 'burn', prograde: -65 }, { op: 'stage' }, { op: 'chute' }, { op: 'advance', seconds: 4500, until: 'touchdown' }])
  complete(r)
})

test('farside: orbital phasing opens an indirect radio window over the lunar limb', () => {
  const r = start('relay', 'farside')
  assert.equal(view(r).frontier!.power.link, null)
  execute(r, [{ op: 'power', arrays: 'tracking' }, { op: 'deploy', kind: 'relay' },
    { op: 'trimProbe', id: 'relay-1', prograde: 75 }, { op: 'advance', until: 'relay', seconds: 15_000 }])
  assert.match(view(r).frontier!.power.link ?? '', /relay-1/)
  execute(r, [{ op: 'scan' }, { op: 'downlink' }])
  complete(r)
})

test('ridge camp: terminal guidance follows rising terrain, then returns surface data', () => {
  for (const seed of [0, 1, 17]) {
    const r = start('ridge', 'highlands', undefined, true, seed)
    execute(r, [{ op: 'land' }])
    const x = view(r).frontier!
    assert.ok(x.weather.radar < 1e-4 && x.weather.elevation > 0)
    assert.ok(x.site!.distance <= x.site!.radius, `seed ${seed}, miss ${x.site!.distance}`)
    execute(r, [{ op: 'scan' }, { op: 'downlink' }])
    complete(r)
  }
})

test('entry corridor: a banked capsule crosses pressure and radar gates before touchdown', () => {
  const r = start('bank', 'aeronaut')
  execute(r, [{ op: 'burn', prograde: -65 }, { op: 'stage' }, { op: 'trim', bank: 70, lift: .25 }, { op: 'chute' },
    { op: 'advance', seconds: 2400, until: 'qAbove', value: 1500 }])
  assert.ok(view(r).telemetry.q >= 1500)
  execute(r, [{ op: 'advance', seconds: 1200, until: 'radarBelow', value: 2000 }])
  assert.equal(r.flight.chute, 'open')
  assert.ok(view(r).frontier!.weather.radar <= 2000)
  execute(r, [{ op: 'advance', seconds: 1500, until: 'touchdown' }])
  complete(r)
})

test('procurement: budget and bay limit bind; polar surveyor can image after separation', () => {
  assert.throws(() => start('cost', 'procurement', { ...designs.voyager, payload: 300 }), /credits/)
  assert.throws(() => start('bay', 'procurement', designs.pioneer), /payload/)
  const r = start('launch', 'procurement')
  execute(r, [{ op: 'ascent', altitude: 150_000, heading: 357 }, { op: 'deploy', kind: 'surveyor' }])
  complete(r)
  execute(r, [{ op: 'scan', probe: 'surveyor-1' }])
  assert.match(r.frontier!.power.records[0], /^haven:low:/)
})

test('a missed deadline stops propagation and cannot be rescued by a later action', () => {
  const r = start('late', 'depot')
  execute(r, [{ op: 'advance', seconds: 500_000 }, { op: 'stage' }])
  assert.equal(r.flight.t, r.frontier!.deadline)
  assert.equal(view(r).outcome, 'failed')
  assert.throws(() => execute(r, [{ op: 'advance', seconds: 1 }]), /failed/)
})
