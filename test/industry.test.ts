import assert from 'node:assert/strict'
import test from 'node:test'
import { Clock, FlightStop } from '../sim/clock.ts'
import { execute } from '../sim/commands.ts'
import { elevation, groundVelocity, slopeAt, spin, weather } from '../sim/environment.ts'
import { mass, telemetry } from '../sim/flight.ts'
import { surfaceAction, surveyedSite } from '../sim/industry.ts'
import { DEG, norm } from '../sim/math.ts'
import { start, type Run } from '../sim/missions.ts'
import { bodies } from '../sim/orbit.ts'
import { storesMass } from '../sim/program.ts'

function near(actual: number, expected: number, tolerance = 1e-7) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected} by more than ${tolerance}`)
}

test('field production spends time and energy, leaving only fuel and unprocessed ore aboard', () => {
  const run = start('test', 'field'), f = run.flight, s = run.universe!.active, p = run.frontier!.power
  const initial = mass(f), fuel = f.stages[0].fuel, supplies = s.supplies, charge = p.charge
  assert.throws(() => execute(run, [{ op: 'mine', kg: 1 }]), /prospect/i)
  execute(run, [{ op: 'prospect' }])
  const site = surveyedSite(f, s)!, before = f.t, reserve = site.remaining
  assert.throws(() => execute(run, [{ op: 'mine', kg: 501 }]), /hopper/i)
  execute(run, [{ op: 'mine', kg: 100 }])
  near(f.t - before, 100 / site.grade)
  near(mass(f), initial + 100 + s.supplies - supplies)
  assert.equal(site.remaining, reserve - 100)
  assert.equal(s.mined, 100)
  assert.throws(() => execute(run, [{ op: 'refine', kg: 50.1 }]), /ore/i)
  const afterMining = p.charge
  execute(run, [{ op: 'refine', kg: 50 }])
  near(f.t - before, 100 / site.grade + 250)
  assert.ok(charge > afterMining && afterMining > p.charge && p.charge > 0)
  assert.equal(s.ore, 0)
  assert.equal(s.made, 50)
  near(f.stages[0].fuel, fuel + 50)
  near(mass(f), initial + 50 + s.supplies - supplies)
})

test('orbital spectrometer captures the same finite seam-crossing claim as a surface survey without a lab', () => {
  const run = start('test', 'field'), f = run.flight, b = bodies[f.body]
  const angle = -179.99 * DEG + spin(b) * f.t, r = b.radius + elevation(b.id, 0, -179.99)
  f.r = [r * Math.cos(angle), r * Math.sin(angle), 0]
  f.v = groundVelocity(b, f.r)
  const orbit = structuredClone(run), probe = orbit.flight
  const longitude = 179.99 * DEG + spin(b) * probe.t, radius = b.radius + 50_000, speed = Math.sqrt(b.mu / radius)
  probe.status = 'flying'
  probe.r = [radius * Math.cos(longitude), radius * Math.sin(longitude), 0]
  probe.v = [-speed * Math.sin(longitude), speed * Math.cos(longitude), 0]
  const lab = probe.rig!.parts.find(p => p.kind === 'lab')!
  lab.failed = true
  assert.throws(() => execute(orbit, [{ op: 'prospect' }]), /lab/i)
  lab.failed = false
  execute(orbit, [{ op: 'prospect' }])
  f.rig!.parts.find(p => p.kind === 'lab')!.failed = true
  execute(run, [{ op: 'prospect' }])
  const claim = surveyedSite(f, run.universe!.active)!
  assert.deepEqual(claim, orbit.universe!.active.surveyed[0])
  assert.equal(claim.lon, -180)

  const restored: Run = JSON.parse(JSON.stringify(run))
  execute(restored, [{ op: 'mine', kg: claim.remaining }, { op: 'prospect' }])
  const s = restored.universe!.active
  assert.equal(s.ore, claim.remaining)
  assert.equal(s.surveyed.length, 1)
  assert.equal(s.surveyed[0].remaining, 0)
  assert.throws(() => execute(restored, [{ op: 'mine', kg: 1 }]), /deposit/i)
})

test('wheel travel follows rotating relief and requires a fresh survey outside the original claim', () => {
  const run = start('test', 'field'), f = run.flight, s = run.universe!.active, b = bodies[f.body]
  const origin = telemetry(f), charge = run.frontier!.power.charge
  execute(run, [{ op: 'prospect' }, { op: 'drive', heading: 90, meters: 800 }])
  const t = telemetry(f)
  near(t.lat, 0)
  near((t.lon - origin.lon) * DEG * b.radius, 800)
  near(norm(f.r) - b.radius, weather(f).elevation)
  near(t.surfaceSpeed, 0)
  assert.equal(s.driven, 800)
  assert.ok(run.frontier!.power.charge < charge)
  assert.throws(() => execute(run, [{ op: 'mine', kg: 1 }]), /prospect/i)
  execute(run, [{ op: 'prospect' }])
  assert.notEqual(s.surveyed[0].grade, surveyedSite(f, s)!.grade)
})

test('steep terrain and insufficient charge block the first wheel interval without moving', () => {
  const run = start('test', 'field'), f = run.flight
  const drive = { op: 'drive', heading: 90, meters: 200 } as const
  const charge = run.frontier!.power.charge
  run.frontier!.power.charge = .01
  assert.throws(() => execute(run, [drive]), /charge/i)
  run.frontier!.power.charge = charge
  const b = bodies.iris
  let lon = 0
  while (lon < 360 && slopeAt(b, 0, lon) < 31) lon++
  assert.ok(lon < 360)
  const r = b.radius + elevation(b.id, 0, lon), angle = lon * DEG + spin(b) * f.t
  f.body = b.id
  f.r = [r * Math.cos(angle), r * Math.sin(angle), 0]
  f.v = groundVelocity(b, f.r)
  assert.throws(() => execute(run, [drive]), /slope/i)
  assert.equal(run.universe!.active.driven, 0)
  assert.equal(run.frontier!.power.charge, charge)
})

test('interrupted production commits only completed work and cannot overfill the active tank', () => {
  const run = start('test', 'field'), f = run.flight, s = run.universe!.active, p = run.frontier!.power
  execute(run, [{ op: 'prospect' }, { op: 'mine', kg: 100 }])
  const tank = f.stages[0], clock = new Clock(run)
  tank.fuel = tank.capacity - 20
  assert.throws(() => execute(run, [{ op: 'refine', kg: 21 }]), /tank/i)
  p.charge = 34
  assert.throws(() => surfaceAction(run, { op: 'refine', kg: 20 }, seconds => clock.advance({ op: 'advance', seconds })), FlightStop)
  assert.ok(s.made > 0 && s.made < 20)
  near(s.ore + 2*s.made, 100)
  near(tank.fuel, tank.capacity - 20 + s.made)
  near(f.rig!.cargo, storesMass(s, run.samples))
  p.charge = p.capacity
  execute(run, [{ op: 'refine', kg: 20 - s.made }])
  assert.equal(tank.fuel, tank.capacity)
  assert.equal(s.ore, 60)
})

test('a named crew member walks out and back while the rover stays parked, carrying one sample per body', () => {
  const run = start('test', 'field'), f = run.flight, s = run.universe!.active
  const pos = telemetry(f), supplies = s.supplies, initial = mass(f), before = f.t
  const eva = { op: 'eva', crew: s.crew[0], heading: 90, meters: 100 } as const
  assert.throws(() => execute(run, [{ ...eva, crew: 'Absent' }]), /aboard/i)
  execute(run, [eva, eva])
  assert.equal(s.walked, 400)
  assert.ok(f.t - before >= 400 / 1.2)
  assert.deepEqual(run.samples, [f.body])
  near(telemetry(f).lon, pos.lon)
  near(telemetry(f).lat, pos.lat)
  near(mass(f), initial + 2 + s.supplies - supplies)
})
