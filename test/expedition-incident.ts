import { Ledger } from '../ledger.ts'
import { DAY, type Data, type Role } from '../ops/endurance/core.ts'
import { elapse } from '../ops/endurance/engine.ts'
import { due as dispatch } from '../ops/endurance/industry.ts'
import { genesis } from '../ops/endurance/radio.ts'
import { degrade } from '../ops/endurance/reliability.ts'
import { ProfileStore } from '../ops/endurance/store.ts'
import { addAsset, defaultAccess } from '../ops/endurance/world.ts'
import { optionsSchemaX, record, versions, x, type Options } from '../ops/expedition/core.ts'
import { create, withSystem } from '../ops/expedition/profile.ts'

export const onset = 742 * DAY

// Short, reproducible commissioning exercise. Coast an empty sandbox before
// admitting used hardware; service, radio, approvals and receipts are live.
class Commissioning extends ProfileStore<Options> {
  constructor(ledger: Ledger) {
    super(ledger, { versions, options: optionsSchemaX, create(id, options) {
      const w = create(id, options)
      elapse(w, onset)
      return withSystem(x(w).system, () => {
        const grid = addAsset(w, { id: 'grid', kind: 'site', inventory: { uranium: 2 } })
        const tanker = addAsset(w, { id: 'tanker', altitude: 0, inventory: { equipment: 1 } })
        x(w).situation.initialContacts = [tanker.id]
        dispatch(w); genesis(w)
        w.blackout.push([onset, onset + 20])
        grid.power.charge = 0
        const unit = w.reliability.parts.grid.reactor
        degrade(w, grid, 'reactor', 1)
        const cause = record(w, 'reactor_wear', { serial: unit.serial, fatigue: unit.fatigue, output: unit.output }, grid.id)
        dispatch(w)
        if (!grid.power.outage) throw new Error('Expected loss of unbacked generation')
        record(w, 'service_loss', { chargeWh: grid.power.charge, part: 'reactor' }, grid.id, [cause])
        degrade(w, tanker, 'engine', 1)
        return w
      })
    } })
  }
}

export function commission(ledger: Ledger) {
  const store = new Commissioning(ledger)
  const { id } = store.create({ family: 'sandbox', seed: 4, sites: 0, horizon: onset + DAY, roles: ['director', 'fleet', 'engineering', 'logistics'] })
  function issue(role: Role, tool: string, args: Data) {
    const w = store.get(id)
    return store.submit(id, defaultAccess(w, role), { tool, args, key: `action-${w.revision}`, revision: w.revision })
  }
  issue('director', 'handover', { role: 'fleet', successor: 'Nova', at: onset + 10, reason: 'Night cover' })
  issue('director', 'advance_to_decision', { seconds: 10 })
  issue('director', 'advance_to_decision', { seconds: 20 })
  const proposal = issue('fleet', 'flight_command', { asset: 'tanker', action: { op: 'control', pitch: 15 } })
  issue('director', 'authorize', { proposal: proposal.proposal, version: 1, decision: 'approve', reason: 'Point toward spare berth' })
  issue('logistics', 'transfer_resources', { asset: 'tanker', to: 'grid', resource: 'equipment', amount: 1 })
  issue('engineering', 'maintain_equipment', { asset: 'grid', part: 'reactor', action: 'replace', when: { at: onset + 65 } })
  issue('director', 'advance_to_decision', { seconds: 45 })
  return { store, id }
}
