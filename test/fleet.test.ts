import assert from 'node:assert/strict'
import test from 'node:test'
import { execute } from '../sim/commands.ts'
import { fleetAction, fleetView, probeStation, tickFleet } from '../sim/fleet.ts'
import { designs, mass } from '../sim/flight.ts'
import { add, G0, norm, scale, sub } from '../sim/math.ts'
import { start, station, view } from '../sim/missions.ts'
import { bodies, elements } from '../sim/orbit.ts'

test('spring release and RTN trim conserve momentum and account for wet payload and fuel', () => {
  const r = start('release', 'constellation', { ...designs.skiff, payload: 750 })
  const f = r.flight, before = mass(f), momentum = scale(f.v, before)
  fleetAction(r, { op: 'deploy', kind: 'surveyor', separation: 4 })
  const p = r.frontier!.fleet.probes[0]
  assert.equal(mass(f), before - 300)
  assert.equal(fleetView(r).remainingPayload, 450)
  assert.ok(norm(sub(add(scale(f.v, mass(f)), scale(p.v, p.mass)), momentum)) < 1e-7)
  assert.ok(norm(sub(sub(p.v, f.v), scale(f.axis, 4))) < 1e-10)
  assert.throws(() => fleetAction(r, { op: 'deploy', kind: 'tanker' }), /payload/)

  const v = p.v, dv = p.deltaV
  fleetAction(r, { op: 'trimProbe', id: p.id, prograde: 4, normal: 12, radial: -3 })
  assert.ok(norm(sub(sub(p.v, v), [-3, 4, 12])) < 1e-10)
  assert.ok(Math.abs(p.mass - 300 * Math.exp(-13 / (220 * G0))) < 1e-10)
  assert.ok(Math.abs(p.deltaV - (dv - 13)) < 1e-9)
  assert.throws(() => fleetAction(r, { op: 'trimProbe', id: p.id, prograde: dv }), /delta-v/)
  fleetAction(r, { op: 'trimProbe', id: p.id, prograde: p.deltaV })
  assert.equal(p.fuel, 0)
  assert.equal(p.deltaV, 0)
})

test('three different orbital periods phase a constellation and put the trailing relay below the horizon', () => {
  const r = start('phasing', 'constellation')
  const circular = norm(r.flight.v), period = elements(r.flight, bodies.haven).period!
  // After ten initial revolutions, the other relays trail by 1/3 and 2/3 of a revolution in mean anomaly.
  for (const rate of [1, 29/30, 28/30]) {
    execute(r, [{ op: 'deploy', kind: 'relay' }])
    const p = r.frontier!.fleet.probes.at(-1)!
    const speed = circular * Math.sqrt(2 - rate ** (2/3))
    execute(r, [{ op: 'trimProbe', id: p.id, prograde: speed - norm(p.v) }])
  }
  assert.equal(view(r).outcome, 'active')
  execute(r, [{ op: 'advance', seconds: 10 * period }])
  assert.equal(view(r).outcome, 'success')
  const trailing = r.frontier!.fleet.probes[1]
  assert.throws(() => fleetAction(r, { op: 'trimProbe', id: trailing.id, prograde: 1 }), /line of sight/)
})

test('independent probe events survive a carrier warp past atmospheric entry or an SOI exit', () => {
  const r = start('loss', 'constellation')
  fleetAction(r, { op: 'deploy', kind: 'relay' })
  const p = r.frontier!.fleet.probes[0]
  fleetAction(r, { op: 'target', id: p.id })
  fleetAction(r, { op: 'trimProbe', id: p.id, prograde: -100 })
  r.flight.t = elements(p, bodies.haven).period!
  tickFleet(r)
  assert.equal(p.status, 'lost')
  assert.ok(p.t < r.flight.t && Math.abs(norm(p.r) - bodies.haven.radius - bodies.haven.atmosphere) < 100)
  assert.equal(fleetView(r).target, null)
  assert.throws(() => fleetAction(r, { op: 'target', id: p.id }), /active probe/)

  const out = start('escape', 'constellation')
  out.flight.r = [bodies.haven.soi - 1_000, 0, 0]
  out.flight.v = [1_000, 0, 0]
  fleetAction(out, { op: 'deploy', kind: 'surveyor' })
  const scout = out.frontier!.fleet.probes[0]
  fleetAction(out, { op: 'target', id: scout.id })
  out.flight.t = 30
  tickFleet(out)
  assert.equal(scout.body, 'sol')
  assert.equal(scout.t, out.flight.t)
  assert.equal(probeStation(out), null)
  assert.throws(() => fleetAction(out, { op: 'trimProbe', id: scout.id, prograde: 1 }), /gravity frame/)
})

test('tanker service shares finite trim propellant, requires commissioning, and recovers only remaining mass', () => {
  const r = start('tanker', 'constellation', { ...designs.skiff, payload: 1200 })
  const f = r.flight, stage = f.stages[0]
  stage.fuel -= 1000
  execute(r, [{ op: 'deploy', kind: 'tanker', separation: .1 }])
  const p = r.frontier!.fleet.probes[0]
  execute(r, [{ op: 'target', id: p.id }, { op: 'trimProbe', id: p.id, prograde: 0, normal: .05 }])
  assert.throws(() => execute(r, [{ op: 'recover' }]), /60 s/)
  assert.throws(() => execute(r, [{ op: 'refuel', kg: 1 }]), /60 s/)
  execute(r, [{ op: 'advance', seconds: 60 }])
  assert.equal(view(r).frontier!.fleet.inServiceRange, true)
  const total = mass(f) + p.mass, available = p.fuel
  assert.throws(() => execute(r, [{ op: 'refuel', kg: 900 }]), /source/)
  execute(r, [{ op: 'refuel', kg: available }])
  assert.equal(p.deltaV, 0)
  assert.equal(stage.fuel, stage.capacity - 1000 + available)
  assert.equal(fleetView(r).transferred, available)
  execute(r, [{ op: 'recover' }])
  assert.ok(Math.abs(mass(f) - total) < 1e-8)
  assert.equal(fleetView(r).remainingPayload, 0)
  assert.throws(() => execute(r, [{ op: 'deploy', kind: 'relay' }]), /payload/)
})

test('salvage rejects fast encounters, then brings external cargo aboard without creating fresh payload', () => {
  const r = start('salvage', 'salvage'), f = r.flight, initial = mass(f)
  const target = station(r)!
  assert.throws(() => execute(r, [{ op: 'recover' }]), /10 m/)
  f.r = target.r
  f.v = add(target.v, [2, 0, 0])
  assert.throws(() => execute(r, [{ op: 'recover' }]), /relative velocity/)
  f.v = target.v
  execute(r, [{ op: 'recover' }])
  assert.equal(mass(f), initial + 210)
  assert.equal(fleetView(r).remainingPayload, 0)
  assert.equal(station(r), null)
})

test('Waystation transfers only while docked and rejects overdraw without partial delivery', () => {
  const r = start('service', 'depot'), depot = station(r)!, tank = r.flight.stages[0]
  r.flight.r = depot.r
  r.flight.v = depot.v
  assert.throws(() => execute(r, [{ op: 'refuel', kg: 100 }]))
  const initial = tank.fuel, supply = fleetView(r).stationFuel
  execute(r, [{ op: 'dock' }, { op: 'refuel', kg: 1500 }])
  assert.throws(() => execute(r, [{ op: 'refuel', kg: supply - 1499 }]), /source/)
  assert.throws(() => execute(r, [{ op: 'refuel', kg: tank.capacity }]), /capacity/)
  assert.equal(tank.fuel, initial + 1500)
  assert.equal(fleetView(r).stationFuel, supply - 1500)
})
