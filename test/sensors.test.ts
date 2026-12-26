import assert from 'node:assert/strict'
import test from 'node:test'
import { addFault, calibrate, makeSensors, requestTracking, sense } from '../ops/sensors.ts'
import { programDesigns } from '../sim/campaigns.ts'
import { elevation } from '../sim/environment.ts'
import { createFlight } from '../sim/flight.ts'
import { norm, sub } from '../sim/math.ts'
import { initialPower } from '../sim/operations.ts'
import { bodies, propagate } from '../sim/orbit.ts'
import { makePrecision } from '../sim/precision.ts'
import { manifest, type Stored } from '../sim/program.ts'
import { alignRig } from '../sim/rig.ts'

function craft(): Stored {
  const flight = createFlight(programDesigns.instrument)
  flight.status = 'flying'
  flight.r = [-950000,0,0]
  flight.v = [-3,-2350,0]
  return { flight, power:initialPower(), ship:manifest('v1',flight), samples:[], sent:[] }
}

test('a scientific pilot can infer gravity from two scheduled fixes, not from the untracked frame', () => {
  const s = craft(), f = s.flight, state = makeSensors(17,s.ship.id,'scientific')
  const blind = sense(s,state)
  for (const key of ['x','y','z','vx','vy','vz','speed','periapsis','apoapsis']) assert.equal(blind[key].value,null)
  assert.equal(blind.radar.value,null)
  assert.ok(!JSON.stringify(blind).includes(f.body))
  const b = bodies[f.body]
  assert.ok(Math.abs(blind.scaleHeight.value!/b.scaleHeight - 1) < .03)
  assert.ok(Math.abs(blind.surfaceDensity.value!/b.rho - 1) < .03)
  assert.ok(blind.slope.value !== null)
  requestTracking(s,state,25)
  const first = sense(s,state,undefined,true)
  assert.equal(first.apoapsis.value,null)
  assert.equal(first.vx.instrument,'tracking')
  const radius = Math.hypot(first.x.value!,first.y.value!,first.z.value!)
  Object.assign(f,propagate(f,b.mu,20),{t:20})
  assert.equal(sense(s,state,undefined,false).vx.value,null)
  const last = sense(s,state,undefined,true)
  const delta = sub([last.vx.value!,last.vy.value!,last.vz.value!],[first.vx.value!,first.vy.value!,first.vz.value!])
  const mu = norm(delta)*radius**2/(last.vx.measuredAt-first.vx.measuredAt)
  assert.ok(Math.abs(mu/b.mu - 1) < .003)
  f.t = 25
  assert.equal(sense(s,state,undefined,true).x.value,null)
})

test('terrain return, electronics and calibration are separate; repeat queries cannot average out bias', () => {
  const s = craft(), f = s.flight, state = makeSensors(2,s.ship.id,'operational')
  f.body = 'lune'
  f.t = .17
  const floor = bodies.lune.radius + elevation('lune',0,-360*f.t/bodies.lune.rotation)
  f.r = [floor+40,0,0]
  f.v = [-6,0,0]
  const initial = sense(s,state)
  assert.equal(initial.radar.measuredAt,.1)
  assert.ok(Math.abs(initial.radar.value!-40) < .05)
  assert.ok(Math.abs(initial.vertical.value!+6) < .04)
  addFault(state,'radar','bias')
  const biased = sense(s,state)
  assert.ok(Math.abs(biased.radar.value!-40) > .08)
  assert.deepEqual(sense(s,JSON.parse(JSON.stringify(state))),biased)
  assert.deepEqual(biased.vertical,initial.vertical)
  addFault(state,'radar')
  assert.equal(sense(s,state).radar.value,null)
  calibrate(s,state,'radar')
  const restored = sense(s,state).radar
  assert.ok(restored.uncertainty < initial.radar.uncertainty)
  assert.ok(Math.abs(restored.value!-40) < .05)
  f.axis = [0,1,0]
  alignRig(f)
  assert.equal(sense(s,state).radar.value,null)
  f.axis = [1,0,0]
  alignRig(f)
  f.r[0] += 21000
  assert.equal(sense(s,state).radar.value,null)
})

test('camera loses a dark or off-axis target; glare and tumble blind the tracker, not the rate gyro', () => {
  const s = craft(), target = craft(), f = s.flight, state = makeSensors(10,s.ship.id,'operational')
  f.axis = [0,1,0]
  alignRig(f)
  target.flight.r = [-950000,500,0]
  const sight = sense(s,state,target)
  assert.ok(sight.targetEl.value !== null && Math.abs(sight.targetEl.value) < .02)
  assert.ok(sight.axisY.value! > .99)
  target.flight.r = [-949500,0,0]
  assert.equal(sense(s,state,target).targetAz.value,null)
  f.r = [950000,0,0]
  target.flight.r = [950000,500,0]
  assert.equal(sense(s,state,target).targetAz.value,null)
  assert.equal(sense(s,state).surfaceDensity.value,null)
  f.r = [-950000,0,0]
  f.axis = [-1,0,0]
  alignRig(f)
  assert.equal(sense(s,state).axisX.value,null)
  f.axis = [0,1,0]
  alignRig(f)
  f.rig!.omega = [.5,0,0]
  const spinning = sense(s,state)
  assert.equal(spinning.axisX.value,null)
  assert.ok(Math.abs(spinning.omegaX.value!-.5) < .001)
  assert.throws(()=>calibrate(s,state,'imu'),/Stabilize/)
  f.rig!.omega[0] = 9
  assert.equal(sense(s,state).omegaX.value,null)
})

test('local air gauges work without a lab; lost power blocks the gauges but not the contact switch', () => {
  const s = craft(), f = s.flight, state = makeSensors(99,s.ship.id,'scientific')
  f.r = [bodies.haven.radius,0,0]
  f.status = 'landed'
  f.v = [0,0,0]
  f.rig!.parts.find(p=>p.kind === 'lab')!.failed = true
  const local = sense(s,state)
  assert.ok(Math.abs(local.pressure.value!-101150) < 1200)
  assert.ok(Math.abs(local.density.value!-1.225) < .02)
  assert.equal(local.elevation.value,null)
  s.power.outage = true
  const lost = sense(s,state)
  assert.equal(lost.pressure.value,null)
  assert.equal(lost.radar.value,null)
  assert.equal(lost.contact.value,1)
  assert.throws(()=>calibrate(s,state,'air'),/powered/)
})

test('assay measurements follow the locally prospected cell, not every deposit or other ship', () => {
  const s = craft(), f = s.flight, state = makeSensors(8,'v1','operational')
  f.r = [bodies.haven.radius,0,0]
  f.status = 'landed'
  s.ship.surveyed.push({ body:'haven', lat:0, lon:0, grade:.48, remaining:380 })
  const known = sense(s,state)
  assert.ok(Math.abs(known.grade.value!-.48) < .01)
  assert.ok(Math.abs(known.remaining.value!-380) < 3)
  f.r = [0,bodies.haven.radius,0]
  const unknown = sense(s,state)
  assert.equal(unknown.grade.value,null)
  assert.equal(unknown.remaining.value,null)
})

test('perturbation force diagnostics and unvisited ground strength are not scientific observations', () => {
  const s = craft()
  makePrecision(s.flight,42)
  const science = sense(s,makeSensors(42,'v1','scientific'))
  const bench = sense(s,makeSensors(42,'v1','engineering'))
  assert.ok(bench.j2Accel.value! > 0)
  assert.ok(bench.bearing.value! > 0)
  for (const name of ['j2Accel','tideAccel','photonAccel','bearing','traction']) assert.equal(science[name],undefined)
  assert.ok(science.solarFlux.value! > 0)
})
