import assert from 'node:assert/strict'
import test from 'node:test'
import { groundVelocity } from '../sim/environment.ts'
import { createFlight, designs, drift, mass, SLEW_RATE, stage, step, tanks, telemetry } from '../sim/flight.ts'
import { add, DEG, dot, G0, norm, sub } from '../sim/math.ts'
import { bodies } from '../sim/orbit.ts'
import { equipment } from '../sim/program.ts'
import type { Build } from '../sim/program.ts'
import { alignRig, mechanicalAction, properties, toBody } from '../sim/rig.ts'
import { fromBody } from '../sim/rotation.ts'
import type { Flight, Vec } from '../sim/types.ts'

function near(a: number, b: number, tolerance = 1e-9) {
  assert.ok(Math.abs(a-b) <= tolerance, `${a} differs from ${b} by more than ${tolerance}`)
}

function orbiter(build: Build = {}, design = designs.skiff) {
  const f = createFlight({ ...design, build })
  f.status = 'flying'
  f.controls.mode = 'hold'
  const r = bodies.haven.radius + 120_000
  f.r = [r, 0, 0]
  f.v = [0, Math.sqrt(bodies.haven.mu/r), 0]
  return f
}

test('crossfeed moves the wet centre without creating mass; staging keeps original mount identities across saves', () => {
  const f = orbiter({ crew: ['Pilot'], supplies: 20, spares: 2,
    modules: [{ kind: 'port', at: [0, 0, 2] }],
    mounts: [{ stage: 1, kind: 'tank', index: 0, at: [2, 0, -3] }] }, designs.pioneer)
  f.rig!.attached = 1260
  near(mass(f) - mass(createFlight(designs.pioneer)), 85 + 20 + 10 + equipment.port.mass + 1260)
  f.stages[0].fuel -= 500
  const before = properties(f)
  mechanicalAction(f, { op: 'feed', from: 1, to: 0, kg: 400 })
  near(mass(f), before.kg)
  near((before.center[0] - properties(f).center[0]) * before.kg, 2*400)
  assert.throws(() => mechanicalAction(f, { op: 'feed', from: 1, to: 0, kg: 101 }), /capacity/)
  assert.equal(f.stages[1].fuel, f.stages[1].capacity - 400)
  const saved: Flight = JSON.parse(JSON.stringify(f)), dropped = saved.stages[0]
  stage(saved)
  const remaining = properties(saved)
  near(remaining.kg, before.kg - dropped.fuel - dropped.dry)
  near(remaining.center[0] * remaining.kg, 2*(saved.stages[0].fuel + tanks[saved.stages[0].tank].dry))
  assert.ok(remaining.inertia[0] < before.inertia[0])
  assert.deepEqual(saved.rig!.parts.map(p => p.id), ['engine:1:0', 'tank:1:0', 'module:0'])
})

test('failed main drive cannot consume fuel; body-frame jets spend only active fuel according to rocket equation', () => {
  const f = orbiter({ modules: [{ kind: 'rcs', at: [0,0,1] }] }, designs.pioneer)
  f.axis = [0, 1, 0]
  alignRig(f)
  f.rig!.efficiency = 0
  f.controls.throttle = 1
  const kg = mass(f), reserve = f.stages[1].fuel
  step(f, .1)
  assert.equal(mass(f), kg)
  assert.equal(telemetry(f).thrust, 0)
  assert.equal(telemetry(f).stageDeltaV, 0)
  const v = f.v
  mechanicalAction(f, { op: 'rcs', x: 0, y: 0, z: 3 })
  near(norm(sub(f.v, add(v, [0,3,0]))), 0)
  near(240 * G0 * Math.log(kg / mass(f)), 3)
  assert.equal(f.stages[1].fuel, reserve)
  f.stages[0].fuel = .01
  const coast = f.v
  assert.throws(() => mechanicalAction(f, { op: 'rcs', x: 1, y: 0, z: 0 }), /propellant/)
  assert.deepEqual(f.v, coast)
  assert.equal(f.stages[0].fuel, .01)
  stage(f)
  assert.ok(telemetry(f).thrust > 0)
})

test('symmetric SAS slews through a half turn at guidance rate; a manual gimbal still deflects thrust', () => {
  const f = orbiter(), target: Vec = [-1, 0, 0]
  drift(f, 1, target)
  near(Math.acos(f.axis[0])/DEG, SLEW_RATE)
  step(f, .1, target)
  near(Math.acos(f.axis[0])/DEG, SLEW_RATE * 1.1)
  drift(f, 6, target)
  near(norm(sub(f.axis, target)), 0)
  near(norm(sub(toBody(f.rig!.q, f.axis), [0,0,1])), 0)
  const straight = orbiter(), bent = orbiter()
  mechanicalAction(bent, { op: 'attitude', gimbal: [3,0] })
  straight.controls.throttle = bent.controls.throttle = 1
  step(straight, .1)
  step(bent, .1)
  assert.ok(bent.v[2] < straight.v[2] - .03)
  near(mass(bent), mass(straight))
  near(norm(sub(bent.axis, straight.axis)), 0)
})

test('wheel authority, saturation, release into residual spin and long vacuum warp', () => {
  const basic = orbiter(), boosted = orbiter({ modules: [{ kind: 'wheel', at: [0,0,0] }] })
  for (const f of [basic, boosted]) {
    mechanicalAction(f, { op: 'attitude', sas: false, torque: [1,0,0] })
    drift(f, .5)
  }
  assert.ok(boosted.rig!.omega[0] > basic.rig!.omega[0])
  const w = basic.rig!.omega[0], axis = basic.axis
  mechanicalAction(basic, { op: 'attitude', torque: [0,0,0] })
  drift(basic, 1)
  near(dot(axis, basic.axis), Math.cos(w))
  drift(basic, 1e6)
  near(basic.rig!.omega[0], w)
  near(Math.hypot(...basic.rig!.q), 1)
  near(norm(sub(toBody(basic.rig!.q, basic.axis), [0,0,1])), 0)
  drift(boosted, 10)
  assert.ok(boosted.rig!.saturated)
  const limited = boosted.rig!.omega[0]
  drift(boosted, 1000)
  near(boosted.rig!.omega[0], limited)
})

test('asymmetric torque-free coasting preserves inertial angular momentum and kinetic energy on three axes', () => {
  const f = orbiter({ modules: [{ kind: 'cabin', at: [2,1,1] }] })
  mechanicalAction(f, { op: 'attitude', sas: false })
  const rig = f.rig!
  rig.omega = [.15,-.23,.31]
  const { inertia: [xx,yy,zz], products: [yz,zx,xy] } = properties(f)
  function motion() {
    const [x,y,z] = rig.omega
    const l: Vec = [xx*x + xy*y + zx*z, xy*x + yy*y + yz*z, zx*x + yz*y + zz*z]
    return { momentum: fromBody(rig.q, l), energy: .5 * dot(l, rig.omega) }
  }
  const before = motion()
  for (const seconds of [.1, 1, 100_000]) {
    drift(f, seconds)
    const after = motion()
    near(norm(sub(after.momentum, before.momentum)), 0, 1e-7)
    near(after.energy, before.energy, 1e-7)
  }
})

test('off-axis thrust overpowers SAS; trusses prevent a joint failure without removing torque', () => {
  const mounts: Build['mounts'] = [{ stage: 0, kind: 'engine', index: 0, at: [5,0,-5.5] }]
  const bare = orbiter({ mounts }), braced = orbiter({ mounts, modules: [
    { kind: 'brace', at: [0,0,-2] }, { kind: 'brace', at: [0,0,-4] },
  ] })
  for (const f of [bare, braced]) {
    f.controls.throttle = 1
    step(f, .1)
    assert.ok(f.rig!.saturated)
    assert.ok(f.rig!.omega[1] < 0)
  }
  assert.ok(bare.rig!.parts[0].failed)
  assert.equal(telemetry(bare).thrust, 0)
  assert.ok(telemetry(braced).thrust > 0)
  const before = mass(bare)
  bare.controls.throttle = 1
  step(bare, .1)
  near(mass(bare), before)
})

test('an aft fin restores alignment, a forward fin destabilizes, and both produce lift', () => {
  const aft = orbiter({ modules: [{ kind: 'wing', at: [0,0,-6] }] })
  const fore = orbiter({ modules: [{ kind: 'wing', at: [0,0,5] }] })
  const bare = orbiter()
  for (const f of [aft, fore, bare]) {
    f.r = [bodies.haven.radius + 2000, 0, 0]
    f.v = add(groundVelocity(bodies.haven, f.r), [110,30,0])
    mechanicalAction(f, { op: 'attitude', sas: false })
    step(f, .05)
  }
  assert.ok(aft.axis[1] > 0 && fore.axis[1] < 0)
  assert.ok(aft.v[1] < bare.v[1] && fore.v[1] < bare.v[1])
})

test('unshielded hypersonic heating disables exposed fins before hull failure; radiators accelerate coast cooling', () => {
  const f = orbiter({ modules: [{ kind: 'wing', at: [0,0,-5] }] }, { ...designs.skiff, shield: false })
  f.r = [bodies.haven.radius + 68_000, 0, 0]
  f.v = [0,9000,0]
  f.axis = [0,1,0]
  alignRig(f)
  for (let i = 0; i < 16; i++) step(f, .1)
  assert.equal(f.status, 'flying')
  assert.equal(properties(f).wings, 0)
  assert.match(f.events.at(-1)!.text, /overheated/)
  const bare = orbiter(), cooled = orbiter({ modules: [{ kind: 'radiator', at: [0,0,0] }] })
  for (const craft of [bare, cooled]) {
    craft.heat = .5
    craft.rig!.parts[0].temperature = 900
    drift(craft, 90)
  }
  assert.ok(cooled.heat < bare.heat)
  assert.ok(cooled.rig!.parts[0].temperature < bare.rig!.parts[0].temperature)
})
