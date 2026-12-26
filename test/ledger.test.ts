import test from 'node:test'
import assert from 'node:assert/strict'
import { Ledger, Conflict } from '../ledger.ts'
import { flySchema } from '../sim/commands.ts'
import { designs } from '../sim/flight.ts'

const db = new Ledger(':memory:')

test('conflicting pilots, invalid batch rollback and branch isolation', () => {
  const { id } = db.create({ scenario: 'academy' }, 'planner')
  const preview = db.fly({ id, revision: 0, actions: [{ op: 'burn', prograde: 30 }], preview: true }, 'planner')
  assert.ok(preview.telemetry.orbit.apoapsis! > 150000)
  assert.equal(db.get(id).flight.t, 0)
  assert.throws(() => db.fly({ id, revision: 0, actions: [{ op: 'stage' }, { op: 'stage' }] }, 'pilot'), /Action 2/)
  assert.equal(db.get(id).flight.stages.length, 1)
  const live = db.fly({ id, revision: 0, actions: [{ op: 'burn', prograde: 30 }] }, 'pilot')
  assert.deepEqual(live.telemetry, preview.telemetry)
  assert.throws(() => db.fly({ id, revision: 0, actions: [{ op: 'cut' }] }, 'planner'), Conflict)
  const branch = db.fork(id, 0, 'observer')
  assert.equal(branch.flight.t, 0)
  assert.equal(db.report(branch.id).initial!.parent, id)
  db.fly({ id: branch.id, revision: 0, actions: [{ op: 'advance', seconds: 10 }] }, 'observer')
  const [latest] = db.list(1)
  assert.equal(latest.id, branch.id)
  assert.equal(latest.revision, 1)
  assert.equal(latest.parent, id)
  assert.equal(latest.parent_revision, 0)
  assert.equal(db.get(id).revision, 1)
  assert.equal(db.log(id)[1].actor, 'pilot')
})

test('manual trials reject guidance, invalid parts and out-of-range or misspelled inputs', () => {
  const { id } = db.create({ scenario: 'orbit', assists: false }, 'pilot')
  assert.throws(() => db.fly({ id, revision: 0, actions: [{ op: 'ascent', altitude: 120000 }] }, 'pilot'), /disabled/)
  const invalid = structuredClone(designs.skiff)
  invalid.stages[0].engine = 'constructor'
  assert.throws(() => db.create({ scenario: 'orbit', design: invalid }, 'pilot'), /engine/i)
  for (const action of [{ op: 'control', throttle: 3 }, { op: 'advance', seconds: 0 }, { op: 'burn', prograde: 50, noraml: 10 }]) {
    assert.equal(flySchema.safeParse({ id, revision: 0, actions: [action] }).success, false)
  }
})
