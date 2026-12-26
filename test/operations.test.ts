import assert from 'node:assert/strict'
import test from 'node:test'
import { drift } from '../sim/flight.ts'
import type { Probe } from '../sim/frontier.ts'
import { DEG, scale, unit } from '../sim/math.ts'
import { start } from '../sim/missions.ts'
import { powerAction, powerView, sunlight, tickPower } from '../sim/operations.ts'
import { bodies, ephemeris } from '../sim/orbit.ts'
import type { Vec } from '../sim/types.ts'

const haven = bodies.haven, radius = haven.radius + 120_000

function equator(angle: number, r: number): Vec {
  return [r * Math.cos(angle * DEG), r * Math.sin(angle * DEG), 0]
}

test('a sun-facing lunar orbiter enters the parent planet’s shadow at conjunction', () => {
  const lune = bodies.lune
  const relativeRate = Math.sqrt(haven.mu / lune.distance**3) - Math.sqrt(bodies.sol.mu / haven.distance**3)
  const alignment = (360 - lune.phase) * DEG / relativeRate
  const near = scale(unit(ephemeris('haven', alignment).r), -lune.radius - 90_000)
  assert.equal(sunlight('lune', near, alignment), false)
  assert.equal(sunlight('lune', near, alignment + 0.15 / relativeRate), true)
})

test('warp through thousands of eclipses preserves shadow duration and recharge cycles', () => {
  const run = start('warp', 'rendezvous', undefined, true, 0, true)
  const p = run.frontier!.power, f = run.flight
  p.charge = 5
  const rate = Math.sqrt(haven.mu / radius**3) - Math.sqrt(bodies.sol.mu / haven.distance**3)
  const cycles = 2000, seconds = cycles * 2 * Math.PI / rate
  drift(f, seconds)
  tickPower(run, seconds)
  // Circular, coplanar orbit: in shadow within asin(R/r) of local midnight.
  const fraction = Math.asin(haven.radius / radius) / Math.PI
  assert.ok(Math.abs(p.eclipseSeconds / seconds - fraction) < .001)
  assert.ok(Math.abs(p.brownouts - cycles) <= 2)
  // After a sunrise at empty, 60 W surplus by day cannot power a full 180 W night.
  const expected = ((1-fraction)*60 - fraction*180/2) * (seconds / cycles) / 3600
  assert.ok(Math.abs(p.charge - expected) < .2)
  assert.equal(p.outage, false)
})

test('power loss cuts thrust; manual array deployment can revive the bus without restarting the engine', () => {
  const run = start('night', 'rendezvous', undefined, true, 0, true)
  const f = run.flight, p = run.frontier!.power
  p.charge = .001
  f.controls.throttle = 1
  tickPower(run, .1)
  assert.equal(f.controls.throttle, 0)
  assert.equal(p.outage, true)
  assert.throws(() => powerAction(run, { op: 'scan' }), /power/i)
  powerAction(run, { op: 'power', economy: true, arrays: 'tracking' })
  drift(f, 600)
  tickPower(run, 600)
  assert.equal(p.brownouts, 1)
  assert.ok(!p.outage && p.charge > 90 && p.charge <= p.capacity)
  assert.equal(f.controls.throttle, 0)
})

test('dynamic pressure tears off an extended array but leaves the body cells', () => {
  const run = start('entry', 'rendezvous', undefined, true, 0, true)
  powerAction(run, { op: 'power', arrays: 'tracking' })
  run.flight.r = [-haven.radius - 10_000, 0, 0]
  run.flight.v = [0, -800, 0]
  tickPower(run, .1)
  assert.equal(run.frontier!.power.arrays, 'broken')
  run.flight.r = [-radius, 0, 0]
  assert.throws(() => powerAction(run, { op: 'power', arrays: 'tracking' }), /damaged/)
  assert.ok(Math.abs(powerView(run).generation - 240) < 1)
})

test('a relay over the lunar limb restores the path from the far side to Haven', () => {
  const run = start('lunar', 'descent', undefined, true, 0, true)
  const { phase, radius, mu } = bodies.lune
  run.flight.r = equator(phase, radius + 40_000)
  run.flight.v = equator(phase + 90, Math.sqrt(mu / (radius + 40_000)))
  assert.equal(powerView(run).link, null)
  const relayRadius = radius + 180_000
  run.frontier!.fleet.probes.push({
    id: 'L1', kind: 'relay', body: 'lune', r: equator(phase + 70, relayRadius),
    v: equator(phase + 160, Math.sqrt(mu / relayRadius)), t: 0, deployedAt: 0, mass: 250, fuel: 0,
    status: 'orbiting', deltaV: 0,
  })
  const v = powerView(run)
  assert.equal(v.link, 'L1 → Haven')
  assert.ok(v.latency && v.latency > .04 && v.latency < .05)
})

test('rotating station visibility, two-hop science, and no repeat credit after delivery', () => {
  const run = start('radio', 'rendezvous', undefined, true, 0, true)
  const f = run.flight, { power: p, fleet } = run.frontier!
  f.r = equator(60, radius)
  f.v = equator(150, Math.sqrt(haven.mu / radius))
  f.t = haven.rotation / 6
  assert.equal(powerView(run).link, 'Port')
  f.t = 0
  powerAction(run, { op: 'scan' })
  const stored = p.charge
  assert.throws(() => powerAction(run, { op: 'downlink' }), /radio/)
  assert.equal(p.charge, stored)
  assert.equal(powerView(run).science, 0)
  const relay = (id: string, angle: number): Probe => {
    const r = haven.radius + 85_000
    return { id, kind: 'relay', body: 'haven', r: equator(angle, r), v: equator(angle+90, Math.sqrt(haven.mu/r)),
      t: 0, deployedAt: 0, mass: 250, fuel: 0, status: 'orbiting', deltaV: 0 }
  }
  // A sees the ship but not Port, B sees Port but not the ship.
  const a = relay('A', 45), b = relay('B', 0)
  fleet.probes.push(a, b)
  b.status = 'lost'
  assert.equal(powerView(run).link, null)
  b.status = 'orbiting'
  const v = powerView(run)
  assert.equal(v.link, 'A → B → Port')
  assert.ok(v.latency && v.latency > .003 && v.latency < .004)
  powerAction(run, { op: 'downlink' })
  assert.equal(powerView(run).science, 10)
  assert.throws(() => powerAction(run, { op: 'downlink' }), /no new/i)
  assert.throws(() => powerAction(run, { op: 'scan' }), /already/i)
  assert.equal(p.charge, stored - 4)
  assert.deepEqual(p.downlinked, p.records)
})
