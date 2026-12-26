import assert from 'node:assert/strict'
import test from 'node:test'
import { chute, createFlight, designs, drift, engines, SLEW_RATE, stage, step, telemetry } from '../sim/flight.ts'
import { DEG, dot, G0, norm, sub } from '../sim/math.ts'
import { bodies } from '../sim/orbit.ts'

function near(value: number, expected: number, tolerance: number) {
  assert.ok(Math.abs(value - expected) <= tolerance, `${value} differs from ${expected} by more than ${tolerance}`)
}

test('unknown and inherited part names cannot create invalid craft', () => {
  const design = structuredClone(designs.skiff)
  design.stages[0].tank = 'constructor'
  assert.throws(() => createFlight(design), /Unknown tank/)
  design.stages[0].tank = designs.skiff.stages[0].tank
  design.stages[0].engine = '__proto__'
  assert.throws(() => createFlight(design), /Unknown engine/)
  design.stages[0].engine = 'missing-engine'
  assert.throws(() => createFlight(design), /Unknown engine/)
})

test('ground warp keeps body-fixed longitude, and launch requires upward thrust', () => {
  const f = createFlight(designs.pioneer)
  const b = bodies.haven
  step(f, b.rotation / 4)
  near(f.r[1], b.radius, 1e-7)
  near(telemetry(f).lon, 0, 1e-9)
  near(telemetry(f).pitch, 90, 1e-6)
  assert.equal(telemetry(f).q, 0)
  const fuel = f.stages[0].fuel
  f.controls.throttle = 0.2
  step(f, 0.1)
  assert.equal(f.status, 'pad')
  assert.ok(f.stages[0].fuel < fuel)
  f.controls.throttle = 1
  step(f, 0.1)
  assert.equal(f.status, 'flying')
  assert.ok(telemetry(f).vertical > 0)
})

test('vacuum depletion splits a step, conserves rocket delta-v and waits for staging', () => {
  const f = createFlight(designs.voyager)
  f.status = 'flying'
  f.r = [900000, 0, 0]
  f.v = [0, 2600, 0]
  f.controls.throttle = 1
  const booster = f.stages[0], engine = engines[booster.engine]
  booster.fuel = 0.025 * booster.engines * engine.thrust / (engine.isp * G0)
  const start = telemetry(f)
  step(f, 0.1)
  assert.equal(booster.fuel, 0)
  assert.equal(telemetry(f).thrust, 0)
  near(f.events.at(-1)!.t, 0.025, 1e-10)
  near(f.t, 0.1, 1e-10)
  near(f.expended, engine.isp * G0 * Math.log(start.mass / telemetry(f).mass), 1e-9)
  const velocity = f.v
  stage(f)
  assert.deepEqual(f.v, velocity)
  near(telemetry(f).deltaV + f.expended, start.deltaV, 1e-8)
  assert.equal(f.stages[0].fuel, f.stages[0].capacity)
  step(f, 0.1)
  assert.ok(f.stages[0].fuel < f.stages[0].capacity)
})

test('steering is rate limited even for antipodal targets and hold freezes the inertial axis', () => {
  const f = createFlight(designs.skiff)
  f.status = 'flying'
  f.r = [900000, 0, 0]
  f.v = [0, 2700, 0]
  f.controls.mode = 'hold'
  const initial = f.axis
  step(f, 0.1, [-1, 0, 0])
  near(Math.acos(dot(initial, f.axis)) / DEG, SLEW_RATE * 0.1, 1e-9)
  drift(f, 1, [-1, 0, 0])
  near(Math.acos(dot(initial, f.axis)) / DEG, SLEW_RATE * 1.1, 1e-9)
  drift(f, 30, [-1, 0, 0])
  drift(f, 120)
  near(norm(sub(f.axis, [-1, 0, 0])), 0, 1e-12)
})

test('coasting through apoapsis retains the high-water mark even if the endpoint is lower', () => {
  const f = createFlight(designs.skiff)
  f.status = 'flying'
  f.r = [900000, 0, 0]
  f.v = [0, 2800, 0]
  const o = telemetry(f).orbit
  drift(f, o.period!)
  near(telemetry(f).altitude, 100000, 1e-5)
  near(f.maxAltitude, o.apoapsis!, 1e-5)
  assert.ok(f.maxAltitude > telemetry(f).altitude)
})

test('vacuum landing uses speed at first contact, accounts for rotation, and permits relaunch', () => {
  const b = bodies.lune
  for (const legs of [true, false]) {
    const f = createFlight({ ...designs.skiff, legs })
    f.body = b.id
    f.status = 'flying'
    f.r = [b.radius + 0.05, 0, 0]
    f.v = [-7.98, 2 * Math.PI * b.radius / b.rotation, 0]
    drift(f, 0.1)
    assert.ok(f.t > 0 && f.t < 0.01)
    near(norm(f.r), b.radius, 1e-7)
    if (!legs) {
      assert.equal(f.status, 'destroyed')
      continue
    }
    assert.equal(f.status, 'landed')
    near(telemetry(f).surfaceSpeed, 0, 1e-9)
    f.controls.throttle = 1
    step(f, 0.1)
    assert.equal(f.status, 'flying')
    assert.ok(telemetry(f).altitude > 0)
  }
})

test('entry dissipates orbital energy, consumes ablator, and deploys only in safe air', () => {
  for (const shield of [true, false]) {
    const f = createFlight({ ...designs.pioneer, shield })
    while (f.stages.length) stage(f)
    f.status = 'flying'
    f.r = [bodies.haven.radius + 79995, 0, 0]
    f.v = [-650, 3690, 0]
    chute(f)
    while (f.status === 'flying' && f.chute === 'armed' && f.t < 500) step(f, 0.1)
    if (!shield) {
      assert.equal(f.status, 'destroyed')
      assert.equal(f.heat, 1)
      continue
    }
    assert.ok(f.ablator > 0 && f.ablator < 1)
    assert.ok(f.peakHeat > 0 && f.peakHeat < 1)
    assert.equal(f.chute, 'open')
    assert.ok(telemetry(f).altitude < 4500 && telemetry(f).surfaceSpeed < 230)
    while (f.status === 'flying' && f.t < 1300) step(f, 0.1)
    assert.equal(f.status, 'landed')
    assert.equal(f.chute, 'cut')
    assert.ok(f.heat < f.peakHeat)
  }
})
