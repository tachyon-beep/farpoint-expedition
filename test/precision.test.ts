import assert from 'node:assert/strict'
import test from 'node:test'
import { weather } from '../sim/environment.ts'
import { createFlight, designs, drift, engines, mass, step, telemetry } from '../sim/flight.ts'
import { add, cross, dot, G0, norm, scale, sub, unit } from '../sim/math.ts'
import { bodies, coastLimit, ephemeris, patch } from '../sim/orbit.ts'
import { dustDepth, environmentReadings, ion, lagrange, makePrecision, perturbations, radiationRate, surfaceFactor } from '../sim/precision.ts'
import type { Flight, Vec } from '../sim/types.ts'

function orbital() {
  const f = createFlight(designs.skiff)
  f.status = 'flying'
  f.r = [-1e6,0,0]
  f.v = [0,-2100,1400]
  f.axis = [0,-1,0]
  f.controls.mode = 'hold'
  return f
}

function near(x: number, y: number, tolerance: number) {
  assert.ok(Math.abs(x-y) <= tolerance, `${x} vs ${y} ± ${tolerance}`)
}

function gravity(f: Flight) {
  const { tide, j2 } = perturbations(f.body,f.r,f.t,mass(f))
  return add(scale(f.r,-bodies[f.body].mu/norm(f.r)**3),add(tide,j2))
}

test('zero-watt patched flight preserves the analytic path and circular rails', () => {
  const stock = orbital(), patched = orbital(), p = makePrecision(patched,8)
  p.mode = 'patched'
  drift(stock,600)
  drift(patched,600)
  assert.deepEqual(patched.r,stock.r)
  assert.deepEqual(patched.v,stock.v)
  assert.deepEqual(ephemeris('lune',600,p),ephemeris('lune',600))
})

test('eccentric inclined rails and instantaneous Lagrange regions balance the moving primaries', () => {
  const f = orbital(), p = makePrecision(f,3)
  const moon = bodies.lune, primary = bodies.haven
  const rail = ephemeris(moon.id,f.t,p)
  const d = norm(rail.r)
  assert.ok(Math.abs(d-moon.distance) > 100_000)
  assert.ok(Math.abs(rail.r[2]) > 1e6)
  const derivative = sub(ephemeris(moon.id,.5,p).r,ephemeris(moon.id,-.5,p).r)
  assert.ok(norm(sub(derivative,rail.v)) < 1e-5)
  for (const point of [1,2,3,4,5] as const) {
    Object.assign(f,lagrange(moon.id,f.t,point))
    if (point >= 4) {
      near(norm(f.r),d,1e-7)
      near(norm(sub(f.r,rail.r)),d,1e-7)
    }
    // Full dynamics include other bodies and J2, so this is an approximate
    // equilibrium. Omitting either the moon or the indirect term fails here.
    const expected = scale(f.r,-(primary.mu+moon.mu)/d**3)
    assert.ok(norm(sub(gravity(f),expected)) < 5e-5)
  }
})

test('a lunar flyby bends the trajectory and exchanges planet-frame energy without an SOI impulse', () => {
  const f = orbital(), p = makePrecision(f,5), moon = ephemeris('lune',0,p)
  const outward = unit(moon.r), tangent = unit(cross(cross(moon.r,moon.v),moon.r))
  f.r = add(moon.r,add(scale(outward,-2.9e6),scale(tangent,500_000)))
  f.v = add(moon.v,scale(outward,1400))
  const initial = telemetry(f).orbit.energy
  let entered = false
  while (f.t < 5000 && f.status === 'flying') {
    drift(f,coastLimit(f,5100))
    const before = gravity(f), velocity = f.v
    if (!patch(f)) continue
    const rel = ephemeris('lune',f.t,p)
    const dv = sub(ephemeris('lune',f.t+.5,p).v,ephemeris('lune',f.t-.5,p).v)
    const sign = f.body === 'lune' ? -1 : 1
    assert.ok(norm(sub(f.v,add(velocity,scale(rel.v,sign)))) < 1e-9)
    assert.ok(norm(sub(gravity(f),add(before,scale(dv,sign)))) < 1e-8)
    if (entered) break
    entered = true
  }
  assert.ok(entered)
  assert.equal(f.body,'haven')
  assert.equal(f.status,'flying')
  assert.ok(telemetry(f).orbit.energy < initial-20_000)
  assert.equal(f.expended,0)
})

test('coast deviations converge with step refinement and agree with short powered-integrator steps', () => {
  function arc(h: number) {
    const f = orbital()
    makePrecision(f,1)
    for (let i = 0; i < 120/h; i++) drift(f,h)
    return f.r
  }
  const coarse = arc(15), fine = arc(7.5), reference = arc(1.875)
  const error = norm(sub(coarse,reference))
  assert.ok(error < .001)
  assert.ok(norm(sub(fine,reference)) < error/4)
  const f = orbital()
  makePrecision(f,1)
  const g = structuredClone(f)
  drift(f,.05)
  step(g,.05)
  assert.ok(norm(sub(g.v,f.v)) < 1e-7)
  assert.ok(norm(sub(g.r,f.r)) < 1e-6)
})

test('accelerometer excludes J2 and tidal gravity; eclipse suppresses photons but not thin-air drag', () => {
  const f = orbital(), b = bodies.haven
  makePrecision(f,14)
  f.r = [-1.2e6,0,0]
  const day = perturbations(f.body,f.r,f.t,mass(f)), r = norm(f.r)
  near(day.j2[0],1.5*.00108*b.mu*b.radius**2/r**4,1e-10)
  assert.ok(day.photon[0] > 0)
  near(telemetry(f).g*G0,norm(day.photon),1e-16)
  f.r = [b.radius+85_000,0,0]
  f.v = [0,Math.sqrt(b.mu/norm(f.r)),0]
  assert.equal(environmentReadings(f).photonAccel,0)
  assert.ok(telemetry(f).density > 0 && telemetry(f).density < 1e-8)
  const heavy = structuredClone(f)
  heavy.design.payload += 30000
  drift(f,10)
  drift(heavy,10)
  assert.ok(f.v[1] < heavy.v[1])
})

test('electric thrust spends mass and energy only until fuel exhaustion, including a split tick', () => {
  const f = orbital(), p = makePrecision(f,3)
  p.mode = 'patched'
  assert.throws(() => ion(f,1001))
  const flow = 2*.64*1000/30000**2
  f.stages[0].fuel = 4*flow
  const initial = mass(f), off = structuredClone(f)
  ion(f,1000)
  drift(f,10)
  drift(off,10)
  near(p.ionEnergy,4000/3600,1e-12)
  assert.equal(f.stages[0].fuel,0)
  assert.equal(p.ionWatts,0)
  near(f.expended,-30000*Math.log1p(-4*flow/initial),1e-14)
  near(dot(sub(f.v,off.v),f.axis),f.expended,1e-7)
  assert.throws(() => ion(f,1),/propellant/)
})

test('chemical and electric flight share a tank but only electric thrust spends watt-hours', () => {
  const f = orbital(), p = makePrecision(f,10)
  const watts = 750, dt = .05, before = f.stages[0].fuel
  const engine = engines[f.stages[0].engine], velocity = f.v
  f.controls.throttle = .5
  ion(f,watts)
  step(f,dt)
  const flow = .5*engine.thrust/(engine.isp*G0) + 2*.64*watts/30000**2
  near(before-f.stages[0].fuel,flow*dt,1e-10)
  near(p.ionEnergy,watts*dt/3600,1e-13)
  assert.ok(dot(sub(f.v,velocity),f.axis) > .2)
})

test('weather, retained dust and storm exposure survive a serialized continuation', () => {
  const f = createFlight(designs.skiff), p = makePrecision(f,0)
  const original = weather(f), dust = dustDepth(f)
  assert.ok(dust > 0)
  const atPad = telemetry(f)
  near(atPad.q,.5*atPad.density*dot(original.wind,original.wind),1e-12)
  const traction = surfaceFactor(f)
  assert.ok(traction > 0 && traction <= 1)
  f.design.payload += 1e6
  assert.ok(surfaceFactor(f) < traction)
  step(f,60)
  assert.ok(p.dustFilm > 0 && p.radiationDose > 0)
  assert.notDeepEqual(weather(f).wind,original.wind)
  const copy: Flight = JSON.parse(JSON.stringify(f))
  step(f,60)
  step(copy,60)
  assert.deepEqual(environmentReadings(copy),environmentReadings(f))
  f.t = 29_000
  const storm = radiationRate(f)
  f.t = 80_000
  assert.ok(storm > radiationRate(f)*20)
})
