import assert from 'node:assert/strict'
import test from 'node:test'
import { execute } from '../sim/commands.ts'
import { designs } from '../sim/flight.ts'
import { intercept } from '../sim/intercept.ts'
import { add, scale } from '../sim/math.ts'
import { start, station } from '../sim/missions.ts'
import { bodies, elements } from '../sim/orbit.ts'
import type { Vec } from '../sim/types.ts'

test('phase above Haven across the planet and from either side of Waystation without dipping into air', () => {
  const b = bodies.haven
  for (const [angle, altitude] of [[Math.PI, 115_000], [-.55, 125_000], [.22, 120_000], [-2.2, 225_000]]) {
    const r = start('chase', 'rendezvous'), f = r.flight
    const up: Vec = [Math.cos(angle), Math.sin(angle), 0], radius = b.radius + altitude
    f.r = scale(up, radius)
    f.v = add(scale([-up[1], up[0], .0001], Math.sqrt(b.mu / radius)), scale(up, 2))
    const before = structuredClone(r), plan = intercept(r)
    assert.deepEqual(r, before)
    assert.ok(plan.deltaV < 200, `${angle}: ${plan.deltaV} m/s`)
    for (const action of plan.actions) {
      execute(r, [action])
      const orbit = elements(f, b)
      assert.ok(orbit.periapsis > b.atmosphere && orbit.apoapsis !== null && orbit.apoapsis + b.radius < b.soi)
    }
    const end = station(r)!
    assert.ok(end.distance <= 10 && end.relativeSpeed <= 1)
    assert.equal(plan.t, f.t)
    assert.equal(plan.deltaV, f.expended)
    execute(r, [{ op: 'dock' }])
    assert.ok(r.docked)
  }
})

test('staggered Haven launches reach a deployed payload after multiple eclipses without losing power', () => {
  const carrier = start('carrier', 'orbit', { ...designs.pioneer, payload: 300 }, true, 0, true)
  execute(carrier, [{ op: 'ascent', altitude: 115_000 }, { op: 'deploy', kind: 'surveyor', separation: .1 }])
  const r = start('second', 'orbit', designs.pioneer, true, 0, true)
  // Import the first flight's actual payload state; the fleet clock catches
  // it up through the delayed launch, insertion and subsequent phasing.
  const probe = carrier.frontier!.fleet.probes[0]
  r.frontier!.fleet.probes.push(probe)
  execute(r, [{ op: 'at', time: carrier.flight.t + 2500 }, { op: 'target', id: probe.id }, { op: 'ascent', altitude: 125_000 }])
  const before = r.frontier!.power.brownouts
  const plan = intercept(r)
  execute(r, [...plan.actions, { op: 'recover' }])
  assert.equal(probe.status, 'recovered')
  assert.equal(r.frontier!.power.brownouts, before)
  assert.equal(r.frontier!.power.economy, false)
})

test('launch from Lune and recover a freely coasting probe in either equatorial direction', () => {
  const b = bodies.lune, radius = b.radius + 55_000
  for (const sense of [-1, 1]) {
    const r = start('return', 'descent', undefined, true, 0, true)
    const fleet = r.frontier!.fleet
    fleet.probes.push({ id: 'orbiter', body: b.id, kind: 'surveyor', status: 'orbiting', mass: 210,
      deployedAt: -3600, t: 0, fuel: 0, deltaV: 0, r: [0, radius, 0], v: [-sense * Math.sqrt(b.mu / radius), 0, 0] })
    execute(r, [{ op: 'land' }, { op: 'target', id: 'orbiter' }])
    assert.equal(r.flight.status, 'landed')
    const plan = intercept(r), spent = r.flight.expended
    execute(r, [...plan.actions, { op: 'recover' }])
    assert.equal(fleet.probes[0].status, 'recovered')
    assert.ok(elements(r.flight, b).periapsis > 5100)
    assert.equal(r.flight.expended - spent, plan.deltaV)
  }
})

test('refuse unsafe and counter-rotating orbits rather than returning a ballistic flyby', () => {
  const r = start('opposition', 'rendezvous')
  r.flight.v = scale(r.flight.v, -1)
  assert.throws(() => intercept(r), /same-direction/)
  r.flight.v = scale(r.flight.v, -.97)
  assert.throws(() => intercept(r), /terrain and atmosphere/)
})
