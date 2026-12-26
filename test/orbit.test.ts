import test from 'node:test'
import assert from 'node:assert/strict'
import { add, cross, norm, scale, sub, unit } from '../sim/math.ts'
import { bodies, coastLimit, elements, ephemeris, patch, propagate, transfer } from '../sim/orbit.ts'
import type { State, Vec } from '../sim/types.ts'

const { haven, sol, lune, iris } = bodies
const r = 950000, v = Math.sqrt(haven.mu / r)
const parking: State = { r: [r, 0, 0], v: [0, v, 0] }

function near(actual: number, expected: number, tolerance: number) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected} by more than ${tolerance}`)
}

function vector(actual: Vec, expected: Vec, tolerance: number) {
  near(norm(sub(actual, expected)), 0, tolerance)
}

test('inclined circular rails preserve altitude and inertial velocity over many revolutions', () => {
  const initial = ephemeris('iris', 0)
  const orbit = elements(initial, haven)
  near(orbit.inclination, iris.inclination, 1e-12)
  near(orbit.eccentricity, 0, 1e-14)
  near(orbit.periapsis, iris.distance - haven.radius, 1e-7)
  near(orbit.period!, iris.rotation, 1e-8)
  const t = iris.rotation * 12345.271
  const predicted = propagate(initial, haven.mu, t), actual = ephemeris('iris', t)
  vector(predicted.r, actual.r, 0.005)
  vector(predicted.v, actual.v, 1e-7)
  assert.equal(coastLimit({ ...parking, t: 0, body: 'haven' }), Infinity)
})

test('long warp retains eccentric orbit shape, phase and angular momentum', () => {
  const a = 8e6, p = 2*Math.PI*a*Math.sqrt(a/haven.mu)
  const peri: State = { r: parking.r, v: [0, 0, Math.sqrt(haven.mu*(2/r-1/a))] }
  const apo = propagate(peri, haven.mu, 10000.5*p)
  vector(apo.r, [r-2*a, 0, 0], 0.02)
  vector(cross(apo.r, apo.v), cross(peri.r, peri.v), 1e-4)
  const outbound = propagate(peri, haven.mu, 0.2*p), orbit = elements(outbound, haven)
  near(orbit.energy, -haven.mu/(2*a), 1e-8)
  near(orbit.inclination, 90, 1e-10)
  near(orbit.toApoapsis!, 0.3*p, 1e-8)
  near(orbit.toPeriapsis!, 0.8*p, 1e-8)
  vector(propagate(outbound, haven.mu, orbit.toPeriapsis!).r, peri.r, 1e-6)
})

test('open flybys including exact escape have one future periapsis and no invented apoapsis', () => {
  for (const factor of [Math.SQRT2, Math.SQRT2 + 1e-9, 2.4]) {
    const peri: State = { r: parking.r, v: [0, v*factor, 0] }
    const inbound = propagate(peri, haven.mu, -12500)
    const orbit = elements(inbound, haven)
    assert.equal(orbit.period, null)
    assert.equal(orbit.apoapsis, null)
    assert.equal(orbit.toApoapsis, null)
    near(orbit.periapsis, r - haven.radius, 1e-5)
    near(orbit.toPeriapsis!, 12500, 1e-7)
    const again = propagate(inbound, haven.mu, 12500)
    vector(again.r, peri.r, 1e-5)
    vector(again.v, peri.v, 1e-7)
    const outbound = propagate(peri, haven.mu, 12500)
    assert.equal(elements(outbound, haven).toPeriapsis, null)
    near(elements(outbound, haven).energy, elements(peri, haven).energy, 1e-7)
  }
})

test('a distant hyperbolic approach retains its periapsis during a single warp', () => {
  const peri: State = { r: parking.r, v: [0, 8*v, 0] }
  const inbound = propagate(peri, haven.mu, -2e6)
  const recovered = propagate(inbound, haven.mu, 2e6)
  vector(recovered.r, peri.r, 0.005)
  vector(recovered.v, peri.v, 1e-5)
})

test('coast stops at the first atmosphere or surface crossing even on radial infall', () => {
  for (const b of [haven, lune]) {
    for (const speed of [0, -14000, -Math.sqrt(2*b.mu/2e6)]) {
      const f = { body: b.id, t: 0, r: [2e6, 0, 0] as Vec, v: [speed, 0, 0] as Vec }
      const dt = coastLimit(f)
      assert.ok(dt > 0 && Number.isFinite(dt))
      near(norm(propagate(f, b.mu, dt).r), b.radius + b.atmosphere, 1e-5)
    }
  }
  const outgoing = { body: 'haven', t: 0, r: parking.r, v: [100, 1900, 0] as Vec }
  const reentry = propagate(outgoing, haven.mu, coastLimit(outgoing))
  near(norm(reentry.r), haven.radius + haven.atmosphere, 1e-6)
})

test('high-speed encounters cannot skip a moving SOI and both frame changes preserve inertial state', () => {
  const moon = ephemeris('lune', 0)
  const f = { body: 'haven', t: 0, r: scale(unit(moon.r), 4e6), v: add(scale(unit(moon.r), 90000), moon.v) }
  let inertial: State = f
  for (let i = 0; i < 20 && f.body === 'haven'; i++) {
    const dt = coastLimit(f)
    inertial = propagate(f, haven.mu, dt)
    Object.assign(f, inertial)
    f.t += dt
    patch(f)
  }
  assert.equal(f.body, 'lune')
  near(norm(f.r), lune.soi, 9010)
  const origin = ephemeris('lune', f.t)
  vector(add(f.r, origin.r), inertial.r, 1e-8)
  vector(add(f.v, origin.v), inertial.v, 1e-9)
  f.v = scale(unit(f.r), 6000)
  const dt = coastLimit(f)
  const leaving = propagate(f, lune.mu, dt + 0.01)
  f.t += dt + 0.01
  Object.assign(f, leaving)
  assert.ok(patch(f))
  assert.equal(f.body, 'haven')
  const after = ephemeris('lune', f.t)
  vector(f.r, add(leaving.r, after.r), 1e-8)
  vector(f.v, add(leaving.v, after.v), 1e-9)
  assert.equal(patch(f), false)
})

test('outward and inward Hohmann phase windows meet the moving target on unpatched rails', () => {
  for (const radius of [r, 22e6]) {
    const f = { body: 'haven', t: 12400, r: [radius, 0, 0] as Vec, v: [0, Math.sqrt(haven.mu/radius), 0] as Vec }
    const plan = transfer(f, 'lune')
    assert.ok(plan.wait >= 0)
    assert.equal(Math.sign(plan.deltaV), Math.sign(lune.distance - radius))
    const departure = propagate(f, haven.mu, plan.wait)
    departure.v = add(departure.v, scale(unit(departure.v), plan.deltaV))
    const arrival = propagate(departure, haven.mu, plan.flightTime)
    vector(arrival.r, ephemeris('lune', f.t + plan.wait + plan.flightTime).r, 1e-5)
  }
  assert.throws(() => transfer({ ...parking, t: 0, body: 'haven' }, 'vesper'), /orbiting/)
  assert.throws(() => transfer({ ...parking, t: 0, body: 'haven', v: [0, -v, 0] }, 'lune'), /prograde/)
  const start = { ...ephemeris('haven', 0), t: 0, body: sol.id }
  assert.ok(transfer(start, 'vesper').deltaV > 0)
})
