import assert from 'node:assert/strict'
import test from 'node:test'
import { biome, elevation, groundVelocity, trim, weather } from '../sim/environment.ts'
import { chute, designs, drift, mass, stage, step, telemetry } from '../sim/flight.ts'
import { add, dot, norm, sub } from '../sim/math.ts'
import { start } from '../sim/missions.ts'
import { bodies } from '../sim/orbit.ts'

function near(actual: number, expected: number, tolerance = 1e-7) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected} by more than ${tolerance}`)
}

function capsule(seed = 0) {
  const f = start('test', 'entry', designs.skiff, true, seed, true).flight
  stage(f)
  f.r = [bodies.haven.radius + 8000, 0, 0]
  f.v = groundVelocity(bodies.haven, f.r)
  return f
}

test('Haven launch belt stays flat and body-fixed relief joins at the date line and poles', () => {
  for (let lon = -180; lon <= 180; lon += 15) assert.equal(elevation('haven', 0, lon), 0)
  for (const id of Object.keys(bodies)) {
    near(elevation(id, 90, -20), elevation(id, 90, 160))
    near(elevation(id, 25, 180), elevation(id, 25, -180))
  }
  const heights = new Set<number>(), regions = new Set<string>()
  for (let lon = -180; lon < 180; lon += 5) {
    heights.add(elevation('lune', 0, lon))
    regions.add(biome('lune', 0, lon))
  }
  assert.ok(Math.max(...heights) - Math.min(...heights) > 500)
  assert.ok(regions.size > 1)
})

test('vacuum contact is at rotating terrain, respects gear and stays fixed through surface warp', () => {
  const b = bodies.lune
  const f = start('test', 'descent', undefined, true, 0, true).flight
  f.t = b.rotation / 4
  const height = elevation(b.id, 0, -90)
  f.r = [b.radius + height + .025, 0, 0]
  near(weather(f).radar, .025)
  const limit = weather(f).safeSpeed
  trim(f, { op: 'trim', gear: false })
  assert.ok(limit > weather(f).safeSpeed)
  f.v = groundVelocity(b, f.r)
  f.v[0] = -(limit + weather(f).safeSpeed) / 2
  const stowed = structuredClone(f)
  trim(f, { op: 'trim', gear: true })
  drift(stowed, .25)
  drift(f, .25)
  assert.equal(stowed.status, 'destroyed')
  assert.equal(f.status, 'landed')
  assert.ok(f.t > b.rotation / 4 && f.t < b.rotation / 4 + .02)
  near(norm(f.r) - b.radius, height, .001)
  step(f, b.rotation / 3)
  near(telemetry(f).lon, -90)
  near(telemetry(f).surfaceSpeed, 0)
  near(weather(f).radar, 0)
  f.controls.throttle = 1
  step(f, .1)
  assert.equal(f.status, 'flying')
  assert.ok(weather(f).radar > 0)
})

test('seeded winds drive drag, pressure and heat without changing the surface reference frame', () => {
  const f = capsule(13), w = weather(f), t = telemetry(f)
  assert.deepEqual(weather(capsule(13)), w)
  assert.notDeepEqual(weather(capsule(14)).wind, w.wind)
  near(t.surfaceSpeed, 0)
  near(w.airspeed, norm(w.wind))
  near(dot(f.r, w.wind), 0)
  near(t.q, .5 * t.density * w.airspeed ** 2)
  near(w.heatFlux, 1.83e-4 * Math.sqrt(t.density) * w.airspeed ** 3)
  step(f, .1)
  assert.ok(dot(sub(f.v, groundVelocity(bodies.haven, f.r)), w.wind) > 0)
  f.r = [bodies.haven.radius + 100_000, 0, 0]
  assert.equal(weather(f).mach, 0)
  assert.equal(telemetry(f).q, 0)
})

test('bank redirects lift across the air track; brakes remove more energy', () => {
  const f = capsule()
  f.v = add(f.v, weather(f).wind)
  f.v[1] += 250
  function run(lift: number, bank: number, brake = false) {
    const flight = structuredClone(f)
    trim(flight, { op: 'trim', lift, bank, brake })
    step(flight, .05)
    return flight.v
  }
  const ballistic = run(0, 0), right = run(1, 90), left = run(1, -90)
  assert.ok(right[2] < ballistic[2] && left[2] > ballistic[2])
  assert.ok(run(1, 0)[0] > ballistic[0] && run(1, 180)[0] < ballistic[0])
  assert.ok(run(0, 0, true)[1] < ballistic[1])
  assert.ok(right[1] < ballistic[1])
})

test('exposed surfaces fail at lower dynamic pressure and cannot be redeployed; breakup is terminal', () => {
  function expose(kPa: number, gear: boolean, brake: boolean) {
    const f = capsule()
    trim(f, { op: 'trim', gear, brake, lift: .5 })
    f.v = add(f.v, weather(f).wind)
    f.v[1] += Math.sqrt(2000 * kPa / telemetry(f).density)
    step(f, .01)
    return f
  }
  const broken = expose(46, false, true)
  assert.ok(broken.env!.damaged)
  assert.equal(broken.env!.brake, false)
  assert.equal(broken.env!.lift, 0)
  assert.throws(() => trim(broken, { op: 'trim', brake: true }), /pressure/)
  assert.ok(!expose(46, true, false).env!.damaged)
  assert.ok(expose(66, true, false).env!.damaged)
  assert.ok(!expose(66, false, false).env!.damaged)
  assert.ok(expose(91, false, false).env!.damaged)
  assert.equal(expose(171, false, false).status, 'destroyed')
})

test('descending over high terrain opens armed chutes by radar height, not sea-level altitude', () => {
  const f = capsule(), b = bodies.vesper
  f.body = b.id
  f.r = [b.radius + elevation(b.id, 0, 0) + 4490, 0, 0]
  f.v = groundVelocity(b, f.r)
  f.v[0] = -20
  assert.ok(telemetry(f).altitude > 4500)
  chute(f)
  step(f, .1)
  assert.equal(f.chute, 'open')
})

test('a shielded Frontier capsule survives hypersonic entry and settles under canopy in wind', () => {
  const f = start('test', 'entry', designs.pioneer, true, 0, true).flight
  while (f.stages.length) stage(f)
  assert.throws(() => trim(f, { op: 'trim', gear: true }), /gear/)
  f.r = [bodies.haven.radius + 79995, 0, 0]
  f.v = [-650, 3690, 0]
  chute(f)
  while (f.status === 'flying' && f.t < 1500) step(f, .1)
  assert.equal(f.status, 'landed')
  assert.equal(f.chute, 'cut')
  assert.ok(f.ablator < 1 && f.peakHeat > 0 && f.peakHeat < 1)
  assert.ok(f.env!.maxMach > 8 && f.env!.maxLoad > 1)
  near(weather(f).radar, 0)
})

test('releasing payload and taking on foreign mass change stage performance without rewriting the design', () => {
  const f = start('test', 'entry', { ...designs.skiff, payload: 500 }, true, 0, true).flight
  const initial = telemetry(f)
  f.env!.released = 500
  near(mass(f), initial.mass - 500)
  assert.ok(telemetry(f).deltaV > initial.deltaV)
  f.env!.released = -200
  near(mass(f), initial.mass + 200)
  assert.ok(telemetry(f).twr < initial.twr)
  assert.equal(f.design.payload, 500)
})
