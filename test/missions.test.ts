import assert from 'node:assert/strict'
import test from 'node:test'
import { execute } from '../sim/commands.ts'
import { start, view, type Run } from '../sim/missions.ts'
import { bodies } from '../sim/orbit.ts'
import { altitudePlan, bodyPlan } from '../sim/planning.ts'

function completed(run: Run) {
  const final = view(run)
  assert.equal(final.outcome, 'success', JSON.stringify({ events: run.flight.events, telemetry: final.telemetry }))
  assert.equal(final.score, 100)
  return final
}

for (const [scenario, altitude, heading] of [['orbit', 120_000, 90], ['polar', 180_000, 357]] as const) {
  test(`${scenario}: pad to stable orbit, conserving osculating energy over 10,000 orbits`, () => {
    const run = start('launch', scenario)
    execute(run, [{ op: 'ascent', altitude, heading }])
    const { telemetry: t } = completed(run)
    assert.ok(Math.abs(t.altitude - altitude) < 5000, `insertion altitude ${t.altitude}`)
    assert.ok(t.orbit.eccentricity < .001)
    assert.ok(t.deltaV > 1000)
    execute(run, [{ op: 'advance', seconds: t.orbit.period! * 10_000 }])
    assert.ok(Math.abs(view(run).telemetry.orbit.energy / t.orbit.energy - 1) < 1e-10)
  })
}

test('manual sounding flight, atmospheric drag, separation, parachute recovery', () => {
  const r = start('manual', 'recovery', undefined, false)
  execute(r, [{ op: 'control', throttle: 1 }, { op: 'advance', seconds: 150, until: 'apoapsisAbove', value: 105_000 },
    { op: 'cut' }, { op: 'advance', seconds: 300, until: 'apoapsis' },
    { op: 'stage' }, { op: 'stage' }, { op: 'chute' }, { op: 'advance', seconds: 3000, until: 'touchdown' }])
  assert.equal(completed(r).flight.chute, 'cut')
  assert.ok(r.flight.peakQ > 1000)
})

test('orbit to entry: thermal load and intact touchdown, or loss without chute', () => {
  for (const arm of [false, true]) {
    const run = start('entry', 'entry')
    execute(run, [{ op: 'burn', prograde: -65 }, { op: 'stage' }])
    if (arm) execute(run, [{ op: 'chute' }])
    execute(run, [{ op: 'advance', seconds: 8000, until: 'touchdown' }])
    assert.ok(run.flight.ablator < 1)
    if (arm) assert.equal(completed(run).flight.status, 'landed')
    else {
      assert.equal(view(run).outcome, 'failed')
      assert.throws(() => execute(run, [{ op: 'stage' }]), /destroyed/)
    }
  }
})

test('unassisted two-burn orbit raise with localized altitude and apsis events', () => {
  const run = start('manual', 'academy', undefined, false, 23)
  const plan = altitudePlan(run.flight, 200_000)
  execute(run, [{ op: 'burn', prograde: plan.departure }, { op: 'advance', seconds: 3000, until: 'altitudeAbove', value: 155_000 }])
  assert.ok(Math.abs(view(run).telemetry.altitude - 155_000) < .01)
  execute(run, [{ op: 'advance', seconds: 3000, until: 'apoapsis' }])
  assert.ok(Math.abs(view(run).telemetry.vertical) < 1e-5)
  execute(run, [{ op: 'burn', prograde: plan.arrival }])
  completed(run)
})

test('synchronous transfer and trim', () => {
  const run = start('relay', 'relay')
  const b = bodies.haven
  const goal = Math.cbrt(b.mu * (b.rotation / (2*Math.PI))**2) - b.radius
  const plan = altitudePlan(run.flight, goal)
  execute(run, [{ op: 'burn', prograde: plan.departure }, { op: 'circularize', at: 'apoapsis' }])
  completed(run)
})

test('finite departure, patched Lune encounter and orbital capture', () => {
  const run = start('lunar', 'moonshot')
  const { suggestion } = bodyPlan(run, 'lune', 50_000)
  assert.ok(suggestion, 'no Lune intercept')
  assert.ok(Math.abs(suggestion.periapsis - 50_000) < 200, `predicted Pe ${suggestion.periapsis}`)
  execute(run, suggestion.actions)
  assert.equal(run.flight.body, 'lune')
  assert.ok(Math.abs(view(run).telemetry.orbit.periapsis - suggestion.periapsis) < 1)
  execute(run, [{ op: 'circularize', at: 'periapsis' }])
  completed(run)
})

test('sample return: launch, Lune orbit, landing, ascent, ejection and atmospheric recovery', () => {
  const r = start('expedition', 'odyssey')
  execute(r, [{ op: 'ascent', altitude: 120_000 }])
  const outbound = bodyPlan(r, 'lune', 35_000).suggestion!
  execute(r, [...outbound.actions, { op: 'circularize', at: 'periapsis' }, { op: 'land' }])
  assert.equal(r.flight.status, 'landed', JSON.stringify(r.flight.events))
  execute(r, [{ op: 'sample' }, { op: 'ascent', altitude: 35_000 }])
  const inbound = bodyPlan(r, 'haven', 30_000).suggestion!
  execute(r, inbound.actions)
  assert.equal(r.flight.body, 'haven')
  assert.ok(Math.abs(view(r).telemetry.orbit.periapsis - 30_000) < 100)
  while (r.flight.stages.length) execute(r, [{ op: 'stage' }])
  execute(r, [{ op: 'chute' }, { op: 'advance', seconds: 80_000 }])
  assert.deepEqual(completed(r).samples, ['lune'])
})

for (const [altitude, seed] of [[170_000, 0], [250_000, 23]]) {
  test(`interplanetary departure and Vesper capture at ${altitude / 1000} km`, () => {
    const r = start('planet', 'vesper', undefined, true, seed)
    const path = bodyPlan(r, 'vesper', altitude).suggestion!
    execute(r, path.actions)
    assert.equal(r.flight.body, 'vesper')
    assert.ok(Math.abs(view(r).telemetry.orbit.periapsis - altitude) < 500)
    execute(r, [{ op: 'circularize', at: 'periapsis' }])
    completed(r)
  })
}

test('brake to a rotating lunar surface, return science, relaunch', () => {
  for (const seed of [0, 1, 17]) {
    const r = start('surface', 'descent', undefined, true, seed)
    execute(r, [{ op: 'land' }])
    assert.equal(r.flight.status, 'landed', JSON.stringify(r.flight.events))
    execute(r, [{ op: 'sample' }, { op: 'transmit' }])
    completed(r)
    execute(r, [{ op: 'control', throttle: 1, mode: 'radial' }, { op: 'advance', seconds: 10 }])
    assert.ok(view(r).telemetry.altitude > 100)
  }
})

test('relative navigation, docking speed gate, capture and release', () => {
  const r = start('depot', 'rendezvous')
  assert.throws(() => execute(r, [{ op: 'dock' }]), /within/)
  execute(r, [{ op: 'burn', prograde: 4.96, radial: -.71 }, { op: 'advance', seconds: 49.6 }])
  assert.ok(view(r).station!.distance < 10, JSON.stringify(view(r).station))
  assert.throws(() => execute(r, [{ op: 'dock' }]), /within/)
  const path = start('depot', 'rendezvous')
  execute(path, [{ op: 'burn', prograde: 4.96, radial: -.71 }, { op: 'burn', prograde: -4.96, radial: -.71, delay: 49.6 }])
  assert.ok(view(path).station!.relativeSpeed < 1, JSON.stringify(view(path).station))
  execute(path, [{ op: 'dock' }, { op: 'advance', seconds: 20_000 }])
  assert.equal(completed(path).station!.distance, 0)
  assert.throws(() => execute(path, [{ op: 'stage' }]), /Undock/)
  execute(path, [{ op: 'undock' }])
  assert.equal(path.docked, false)
})
