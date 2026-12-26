import type { DatabaseSync } from 'node:sqlite'
import { type Data, type Event, type Grant, type World } from '../endurance/core.ts'
import { permitted, registry, visibleEvent } from '../endurance/engine.ts'
import { x } from './core.ts'

interface Source extends Event { revision: number }
interface Link { relation: string; key: string }
export interface Incident {
  key: string; time: number; tag: string; asset?: string; measuredAt?: number
  basis: 'physical' | 'delivered' | 'authored' | 'decision'; data: Data; links: Link[]; dependents?: Link[]; revision?: number
}
export interface Investigation {
  timeline: Incident[]; deadline: number; warning?: string; receivedAt?: number; atDesk?: number
  desks: { grant: Grant; remaining: number; tools: string[] }[]; total: number
}
export interface Scope { asset: string; part?: string; until?: number; offset?: number; key?: string }

// These are reports of a constraint, not predictions from the evaluator's thresholds.
function warning(e: Event, part?: string) {
  const d = e.data
  if (e.tag === 'telemetry') {
    const outputs = d.condition as Record<string, number> | undefined
    const engineering = d.engineering as {parts?: Data[]} | undefined
    return (!part && !!d.outage) || (!!outputs && (part ? outputs[part] < 1 : Object.values(outputs).some(n => n < 1))) ||
      engineering?.parts?.some(p => (!part || part === p.id || part === p.serial || part === p.kind) && p.failed)
  }
  if (part && part !== d.part && part !== d.serial && part !== d.component && part !== d.line) return false
  return e.tag === 'equipment_limit' && Number(d.capacity) < 1 || e.tag === 'inspection' && d.risk !== 'nominal' ||
    e.tag === 'receipt' && d.state === 'rejected' || e.tag === 'watch_alert' || e.tag === 'service_stopped' ||
    /(?:^|_)(?:failure|failed|trip|tripped|outage|shortage|warning|missed|blocked|loss)(?:_|$)/.test(e.tag)
}

const controlTags = ['decision', 'proposal', 'review', 'intent', 'delegate', 'handover', 'uplink', 'expired', 'withdrawn']
const fields = ['asset', 'source', 'to', 'target', 'carrier', 'site', 'beneficiary', 'from', 'vehicle', 'bay']
const identifies = (data: Data, asset: string) => fields.some(k => data[k] === asset)
const packet = (e: Event, measurement: number) => JSON.stringify([e.asset, e.tag, measurement, e.data])

/** Cross-index immutable identifiers. A common time, part name or asset alone is
 * chronology, never a parent. In particular private and received seqs are disjoint. */
function reconstruct(w: World, stream: Iterable<Source>, scope: Scope, boundary: (revision: number) => World): Investigation {
  const { asset, part, until = w.now, offset = 0 } = scope
  const rows = new Map<string, Incident>(), emitted = new Map<string, string[]>()
  const orders = new Map<string, string>(), proposals = new Map<string, string>(), reviews = new Map<string, string>()
  const grants = new Map<string, string>(), jobs = new Map<string, string>()
  const related = new Set<string>(), events: Source[] = [], reports = new Map<string, string>()
  // Watches pin their delivered evidence. Keep those samples available for
  // drill-down without expanding the incident into an entire telemetry trace.
  const pinned = new Set(w.pinned)
  let first: Source | undefined
  for (const f of x(w).facts) {
    const key = `F${f.id}`
    rows.set(key, { key, tag: f.tag, time: f.time, asset: f.asset, basis: 'physical', data: f.data,
      links: f.parents.map(n => ({ relation: 'recorded dependency', key: `F${n}` })) })
    if (f.asset === asset || identifies(f.data, asset)) related.add(key)
  }
  for (const e of stream) {
    const local = e.asset === asset || identifies(e.data, asset)
    if (local && !e.private && !first && warning(e, part)) first = e
    if (e.tag === 'telemetry' && first !== e && (e.private || !pinned.has(e.seq))) continue
    if (!e.private && e.measuredAt !== undefined) reports.set(packet(e, e.measuredAt), `R${e.seq}`)
    const key = `${e.private ? 'P' : 'R'}${e.seq}`, { data, tag } = e
    const basis = e.private ? 'physical' : ['knowledge', 'team_note'].includes(tag) ? 'authored' : controlTags.includes(tag) ? 'decision' : 'delivered'
    const row: Incident = { key, time: e.time, tag, asset: e.asset, measuredAt: e.measuredAt, basis, data, revision: e.revision, links: [] }
    rows.set(key, row); events.push(e)
    if (local) related.add(key)
    if (e.private) {
      const token = packet(e, e.time), list = emitted.get(token) ?? []
      list.push(key); emitted.set(token, list)
    } else if (e.measuredAt !== undefined) {
      const source = emitted.get(packet(e, e.measuredAt))?.shift()
      if (source) row.links.push({ relation: 'delivered measurement', key: source })
    }
    if (tag === 'intent') orders.set(String(data.id), key)
    if (tag === 'proposal') proposals.set(String(data.proposal), key)
    if (tag === 'review') reviews.set(String(data.proposal), key)
    if (tag === 'handover') grants.set(String(data.grant), key)
    if (tag === 'delegate') grants.set(String((data.grant as Grant).grant), key)
    if (typeof data.job === 'string' && !jobs.has(data.job)) jobs.set(data.job, key)
    if (tag === 'watch_alert' && typeof data.evidence === 'number') row.links.push({ relation: 'measured', key: `R${data.evidence}` })
  }
  // The review event follows dispatch at the same timestamp. Resolve through
  // the accepted proposal's exact receipt rather than sorting by event time.
  for (const r of w.agency.reviews) {
    const proposal = proposals.get(r.proposal), review = reviews.get(r.proposal)
    if (!proposal) continue
    const request = rows.get(proposal)!
    request.data = { ...request.data, args: r.args }
    if (identifies(r.args, asset)) related.add(proposal)
    if (review) {
      rows.get(review)!.links.push({ relation: 'reviewed terms', key: proposal })
      const order = orders.get(String(r.receipt?.order))
      if (order && r.status === 'approved') rows.get(order)!.links.push({ relation: 'authorized', key: review })
    }
  }
  for (const e of events) {
    const key = `${e.private ? 'P' : 'R'}${e.seq}`, row = rows.get(key)!, d = row.data
    const job = jobs.get(String(d.job))
    if (job && job !== key) row.links.push({ relation: 'same job', key: job })
    const order = orders.get(String(d.order))
    if (order) row.links.push({ relation: 'responds to', key: order })
    if (e.tag === 'intent') {
      const o = w.orders[Number(String(d.id).slice(1)) - 1]
      if (!o || o.id !== d.id) continue
      row.data = { ...d, args: o.args, authority: o.auth }
      if (identifies(o.args, asset)) related.add(key)
      const grant = grants.get(o.auth.grant)
      if (grant) row.links.push({ relation: 'issued under', key: grant })
    }
  }
  for (const f of x(w).facts) {
    const key = reports.get(JSON.stringify([f.asset, f.tag, f.time, f.data]))
    if (key) rows.get(key)!.links.push({ relation: 'matching report', key: `F${f.id}` })
  }
  for (const row of rows.values()) for (const { key, relation } of row.links) {
    const parent = rows.get(key)
    if (parent) (parent.dependents ??= []).push({ relation, key: row.key })
  }
  for (const key of related) {
    const row = rows.get(key)!
    for (const link of row.links) if (rows.has(link.key)) related.add(link.key)
    // A lease is evidence of authority, not a reason to import every unrelated
    // order a long-serving officer issued on other vehicles.
    if (row.tag !== 'handover' && row.tag !== 'delegate') for (const link of row.dependents ?? []) related.add(link.key)
  }
  const timeline = [...rows.values()].filter(row => related.has(row.key)).reverse().sort((a, b) => b.time - a.time)
  for (const row of timeline) if (row.dependents) row.dependents = row.dependents.filter(link => related.has(link.key))
  const result: Investigation = { deadline: until, total: timeline.length, desks: [], timeline: scope.key ? timeline.filter(r => r.key === scope.key) : timeline.slice(offset, offset + 60) }
  if (!first) return result
  result.warning = `R${first.seq}`; result.receivedAt = first.time
  // A long coast can commit after delivery. Do not retroactively grant an
  // intervention to a lease which ended before the first decision boundary.
  const at = boundary(first.revision)
  result.atDesk = at.now
  const tools = new Set([...w.orders.filter(o => o.asset === asset).map(o => o.tool), 'maintain_equipment', 'transfer_resources', 'suspend', 'authorize'])
  for (const g of Object.values(at.grants)) {
    if (g.from > at.now || at.now >= g.until || !visibleEvent(first, g.role, g.actor)) continue
    const eligible = [...tools].filter(name => {
      const t = registry(at).get(name)
      return t && permitted(g.role, t) && (name === 'authorize' ? g.role === 'director' : !g.assets || g.assets.includes(asset))
    })
    const close = Math.min(until, g.until, w.grants[g.grant].until, at.mission.cutoff ?? at.horizon, at.horizon)
    result.desks.push({ grant: g, remaining: close - at.now, tools: eligible })
  }
  return result
}

/** Operator only. The event archive, unlike a participant page, retains raw
 * samples. Limit telemetry to the investigated asset and never send its trace. */
export function investigate(db: DatabaseSync, w: World, scope: Scope, boundary: (revision: number) => World) {
  function* sources() {
    const rows = db.prepare(`SELECT revision,event FROM expedition_events WHERE id=? AND revision<=?
      AND (tag<>'telemetry' OR asset=?) ORDER BY ordinal`).iterate(w.id, w.revision, scope.asset)
    for (const row of rows) yield { ...JSON.parse(String(row.event)), revision: Number(row.revision) } as Source
  }
  return reconstruct(w, sources(), scope, boundary)
}
