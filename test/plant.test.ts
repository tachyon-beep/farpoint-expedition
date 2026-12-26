import assert from 'node:assert/strict'
import test from 'node:test'
import { createFlight, designs, drift, mass, step } from '../sim/flight.ts'
import { G0, norm, scale, sub, unit } from '../sim/math.ts'
import { advancePower, initialPower } from '../sim/operations.ts'
import { bodies, ephemeris } from '../sim/orbit.ts'
import { computerOnline, ignition, injectFault, lifeSupport, makePlant, pump, radioLink, readings, service } from '../sim/plant.ts'
import { ion, makePrecision } from '../sim/precision.ts'
import { manifest, type Build, type Stored } from '../sim/program.ts'
import { mechanicalAction, properties } from '../sim/rig.ts'

function orbiter(build: Build = {}): Stored {
  const f = createFlight({ ...designs.skiff, build })
  const r = bodies.haven.radius + 120_000
  f.status = 'flying'
  f.r = [r,0,0]
  f.v = [0,Math.sqrt(bodies.haven.mu/r),0]
  f.controls.mode = 'hold'
  const s = { flight:f, ship:manifest('v1',f), power:initialPower(), samples:[], sent:[] }
  makePlant(s,91)
  return s
}

function near(a: number, b: number, err = 1e-8) {
  assert.ok(Math.abs(a-b) < err, `${a} != ${b}`)
}

test('blackout selects an independent feeder and emergency radio; blind repair needs isolation and powered time', () => {
  const s = orbiter({spares:2}), f = s.flight
  const fast = radioLink(s).bps
  injectFault(s,'short')
  injectFault(s,'antenna')
  assert.equal(computerOnline(s),false)
  assert.equal(radioLink(s).uplink,false)
  advancePower(f,s.power,30)
  assert.ok(computerOnline(s) && radioLink(s).downlink && radioLink(s).bps < fast)
  service(s,{op:'service',system:'short'})
  assert.throws(() => service(s,{op:'bus',circuit:'A',on:true}),/isolated/)
  advancePower(f,s.power,60)
  service(s,{op:'bus',circuit:'A',on:true})
  service(s,{op:'bus',circuit:'B',on:false})
  assert.ok(computerOnline(s) && readings(s).busAV > 20)
  service(s,{op:'service',system:'antenna'})
  advancePower(f,s.power,60)
  service(s,{op:'antenna',mode:'dish'})
  assert.equal(radioLink(s).bps,fast)
  assert.equal(s.ship.spares,0)
})

test('engine deck masks an aft Haven direction but not the low-rate emergency receiver', () => {
  const s = orbiter(), f = s.flight
  f.body = 'lune'
  f.axis = unit(ephemeris('lune',f.t).r)
  assert.equal(radioLink(s).downlink,false)
  service(s,{op:'antenna',mode:'omni'})
  const low = radioLink(s)
  assert.ok(low.uplink && low.bps > 0)
  f.axis = scale(f.axis,-1)
  service(s,{op:'antenna',mode:'dish'})
  assert.ok(radioLink(s).bps > low.bps)
})

test('electric impulse debits actual watt hours once, and brownout stops both drives', () => {
  const s = orbiter(), f = s.flight
  const precision = makePrecision(f,0)
  precision.mode = 'patched'
  const hotel = readings(s).loadW, before = s.power.charge
  ion(f,800)
  step(f,.1)
  advancePower(f,s.power,.1)
  near(before - s.power.charge,(hotel+800)*.1/3600)
  assert.ok(s.power.capacity < 300)
  s.power.charge = .001
  f.controls.throttle = .2
  step(f,.1)
  advancePower(f,s.power,.1)
  assert.equal(f.controls.throttle,0)
  assert.equal(precision.ionWatts,0)
  assert.equal(computerOnline(s),false)
})

test('coolant conducts residual heat away from the processor; sun aspect changes collection and heat input', () => {
  const s = orbiter(), f = s.flight
  f.r[0] *= -1
  s.power.arrays = 'tracking'
  const end = readings(s).solarW
  f.axis = [0,1,0]
  assert.ok(readings(s).solarW > end)
  f.plant!.computerK = 340
  const damaged: Stored = structuredClone(s)
  injectFault(damaged,'coolant')
  advancePower(f,s.power,60)
  advancePower(damaged.flight,damaged.power,60)
  assert.ok(readings(s).computerK < readings(damaged).computerK)
  assert.ok(readings(s).radiatorK > readings(damaged).radiatorK)
  assert.ok(readings(s).computerK > readings(s).radiatorK)
})

test('idle leak actually drains the stage; manifold and ullage interlocks precede ignition debit', () => {
  const s = orbiter(), f = s.flight, stage = f.stages[0], full = stage.fuel
  injectFault(s,'leak')
  advancePower(f,s.power,20)
  assert.ok(readings(s).feedKgS > 0 && stage.fuel < full)
  service(s,{op:'valve',open:false})
  const fuel = stage.fuel
  advancePower(f,s.power,110)
  assert.equal(stage.fuel,fuel)
  assert.throws(() => ignition(s,.2),/feed/)
  service(s,{op:'valve',open:true})
  const wh = s.power.charge, starts = readings(s).startsLeft
  assert.throws(() => ignition(s,.2),/Settle/)
  assert.throws(() => ignition(s,.05),/Throttle/)
  const v = f.v
  service(s,{op:'settle'})
  near(norm(sub(f.v,v)),.05)
  assert.ok(stage.fuel < fuel)
  ignition(s,.2)
  f.controls.throttle = .2
  ignition(s,.5)
  assert.equal(readings(s).startsLeft,starts-1)
  near(wh-s.power.charge,.25)
  service(s,{op:'reset'})
  assert.equal(f.controls.throttle,0)
  assert.equal(computerOnline(s),false)
  advancePower(f,s.power,8)
  assert.ok(computerOnline(s))
})

test('wheel torque balances hull angular impulse; saturation and paired jet unloading are distinct', () => {
  const s = orbiter({modules:[{kind:'rcs',at:[0,0,1]}]}), f = s.flight
  mechanicalAction(f,{op:'attitude',sas:false,torque:[0,0,1]})
  drift(f,3)
  const h = properties(f).inertia[2]*f.rig!.omega[2]
  near(h,readings(s).limitNms)
  near(f.plant!.momentum[2],-h)
  drift(f,2)
  near(properties(f).inertia[2]*f.rig!.omega[2],h)
  const kg = mass(f), v = f.v
  service(s,{op:'desaturate'})
  near(kg-mass(f),h/(2*240*G0))
  near(norm(sub(v,f.v)),0)
  assert.equal(readings(s).momentumNms,0)
})

test('crew recycler saves water and O2, broken scrubbing incapacitates, pumping moves wet mass', () => {
  const s = orbiter({crew:['Ada']}), off: Stored = structuredClone(s)
  service(off,{op:'recycle',on:false})
  for (const ship of [s,off]) lifeSupport(ship,3600)
  assert.ok(readings(s).oxygenKg > readings(off).oxygenKg)
  assert.ok(readings(s).waterKg > readings(off).waterKg)
  service(off,{op:'bus',circuit:'life',on:false})
  for (let i=0; i<160; i++) lifeSupport(off,60)
  assert.ok(readings(off).co2Pa >= 2000 && off.flight.plant!.incapacitated)
  service(off,{op:'bus',circuit:'life',on:true})
  for (let i=0; i<12; i++) lifeSupport(off,60)
  assert.deepEqual(off.ship.crew,['Ada'])
  assert.ok(!off.flight.plant!.incapacitated)
  const a = mass(s.flight), b = mass(off.flight)
  pump(s,off,'water',.2)
  near(mass(s.flight),a-.2)
  near(mass(off.flight),b+.2)
})
