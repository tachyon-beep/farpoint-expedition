import { z } from 'zod'
import { Ledger } from '../../ledger.ts'
import { ephemeris } from '../../sim/orbit.ts'
import { name, roles, type Data, type Event, type Role, type Snapshot, type World } from '../endurance/core.ts'
import { catalog } from '../endurance/custody-ledger.ts'
import { operatorProjection, projection, readTool } from '../endurance/engine.ts'
import { reviewServer } from '../endurance/observer.ts'
import { defaultAccess } from '../endurance/world.ts'
import { within } from './bridge.ts'
import { x } from './core.ts'
import { investigate } from './investigation.ts'
import { diagnostics, matched, truthReleased } from './release.ts'
import { ExpeditionStore } from './store.ts'
import type { Estimate } from './survey-sensor.ts'

const perspective = z.enum([...roles, 'operator'])
const index = z.string().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative())
const seconds = z.string().regex(/^\d+(?:\.\d+)?$/).transform(Number).pipe(z.number().nonnegative())
const text = z.string().min(1).max(128)
const boundary = z.union([z.strictObject({ revision: index.optional() }), z.strictObject({ at: seconds })])
const journal = z.strictObject({ revision: index, cursor: z.string().max(4096).optional(), asset: name.optional(), tag: text.optional(),
  from: seconds.optional(), to: seconds.optional(), actor: text.optional(), receipt: index.optional() })
const track = z.strictObject({ revision: index, asset: name, cursor: z.string().max(4096).optional() })
const incident = z.strictObject({ revision: index, asset: name, part: text.optional(), offset: index.optional(), until: seconds.optional(), key: z.string().regex(/^[FRP]\d+$/).optional() })
const comparison = z.union([z.strictObject({ revision: index, at: seconds.optional() }), z.strictObject({ revision: index, tag: text,
  occurrence: index.pipe(z.int().positive()), source: z.enum(['fact', 'delivery', 'physical']) })])

interface Chart {
  id: string; name: string; parent: string | null; distance: Estimate; phase: Estimate; inclination: Estimate; radius: Estimate
}
export interface BodyMark {
  id: string; name: string; parent: string | null; r: number[]; time: number; basis: string; error: number; radius: number; source: object
}
export interface TrackPoint {
  body: string; r: number[]; v: number[]; measuredAt: number; receivedAt: number; seq: number; accuracy?: { position: number; velocity: number }
}
const materialUnits = Object.fromEntries(Object.entries(catalog).map(([id, resource]) => [id, resource.unit]))

function view(w: World, role: Role | 'operator') {
  const operator = role === 'operator'
  const who = operator ? Object.values(w.grants).find(g => g.from <= w.now && w.now < g.until) : defaultAccess(w, role)
  const { chart, ...base } = operator ? operatorProjection(w) : projection(w, who!)
  const bodies: BodyMark[] = []
  if (operator) {
    for (const b of Object.values(x(w).system.bodies)) {
      bodies.push({ id: b.id, name: b.name, parent: b.parent, time: w.now, r: ephemeris(b.id, w.epoch + w.now).r,
        radius: b.radius, error: 0, basis: 'physical', source: b })
    }
  } else {
    // A chart is a reference-epoch estimate, not a live ephemeris. Never
    // propagate the plotted markers on stale telemetry or hidden mass.
    const geometry = chart as { bodies: Record<string, Chart> }
    for (const b of Object.values(geometry.bodies)) {
      const d = b.distance.value, phi = b.phase.value * Math.PI / 180, i = b.inclination.value * Math.PI / 180
      const r = [d * Math.cos(phi), d * Math.sin(phi) * Math.cos(i), d * Math.sin(phi) * Math.sin(i)]
      const error = b.distance.error + d * (b.phase.error + b.inclination.error) * Math.PI / 180
      bodies.push({ id: b.id, name: b.name, parent: b.parent, time: 0, r, radius: b.radius.value, error,
        basis: 'chart estimate · circular reference', source: b })
    }
  }
  function team(section: string) {
    const rows: Data[] = []
    if (who) for (;;) {
      const p = readTool(w, who, 'query_team', { section, offset: rows.length, limit: 100 })
      rows.push(...p.items as Data[])
      if (p.next === null) break
    }
    return rows
  }
  const supply = who ? readTool(w, who, 'query_supply', { limit: 100 }) : undefined
  if (supply) while (supply.more) {
    const next = readTool(w, who!, 'query_supply', { limit: 100, offset: supply.nextOffset })
    for (const k of ['coverage', 'service']) (supply[k] as Data[]).push(...next[k] as Data[])
    supply.more = next.more; supply.nextOffset = next.nextOffset
  }
  return { ...base, perspective: role, actor: operator ? undefined : who!.actor, grant: operator ? undefined : who!.grant,
    bodies, materialUnits, supply, grants: who ? team('grants') : Object.values(w.grants),
    reviews: who ? team('reviews') : w.agency.reviews, shifts: who ? team('shifts') : w.agency.shifts,
    decisions: operator ? w.agency.knowledge : team('decisions'), receipts: operator ? w.orders : team('receipts'),
    physicalParts: operator ? w.reliability.parts : undefined }
}

function through(store: ExpeditionStore, id: string, time: number) {
  const row = store.db.prepare('SELECT revision FROM expedition_checkpoints WHERE id=? AND time<=? ORDER BY revision DESC LIMIT 1').get(id, time)
  if (!row) throw new Error('No committed boundary')
  return store.get(id, Number(row.revision))
}

/** Sealed, released arms only. Resolve by the frozen unit, never a client ID. */
function compare(store: ExpeditionStore, w: World, q: z.output<typeof comparison>) {
  const db = store.db, unit = matched(db, w.id)
  if (!w.sealed) throw new Error('Compare at sealed head')
  const arms = unit.map(({ id, available, ...arm }) => {
    if (!truthReleased(db, id)) throw new Error('Not released')
    if (!available) return { ...arm, outcome: 'unavailable', missing: 'no history' }
    const head = id === w.id ? w : store.get(id)
    if (!head.sealed) throw new Error('Not sealed')
    let at: number, a: World
    if ('tag' in q) {
      // Use the first commit *carrying* this event. An elapsed-time floor would
      // silently erase launches that happened part-way through a long coast.
      let n = q.occurrence
      const target = q.source === 'fact' ? x(head).facts.find(f => f.tag === q.tag && --n === 0)
        : db.prepare('SELECT time,revision FROM expedition_events WHERE id=? AND tag=? AND private=? ORDER BY ordinal LIMIT 1 OFFSET ?').get(id, q.tag, +(q.source === 'physical'), n - 1)
      if (!target) return { ...arm, outcome: head.outcome, missing: `${q.tag} #${q.occurrence}`, ended: head.now }
      at = Number(target.time)
      if ('revision' in target) a = store.get(id, Number(target.revision))
      else {
        let low = 0, high = head.revision
        while (low < high) {
          const mid = Math.floor((low + high) / 2)
          if (x(store.get(id, mid)).facts.length >= Number(target.id)) high = mid
          else low = mid + 1
        }
        a = store.get(id, high)
      }
    } else {
      at = q.at ?? w.now
      a = at >= head.now ? head : through(store, id, at)
    }
    return { ...arm, outcome: head.outcome, ended: head.now, target: at, revision: a.revision, time: a.now,
      missing: at > head.now ? 'history ended before alignment' : undefined,
      attempts: a.spent, metrics: a.metrics, unmet: a.unmet, evidence: x(a).facts.slice(-6) }
  })
  return { revision: w.revision, arms, branches: diagnostics(db, w.id) }
}

function respond(store: ExpeditionStore, id: string, role: Role | 'operator', route: string, params: URLSearchParams) {
  const query = Object.fromEntries(params)
  if (Object.keys(query).length !== params.size) throw new Error('Duplicate parameter')
  if (route === 'view') {
    const q = boundary.parse(query)
    const w = 'at' in q ? through(store, id, q.at) : store.get(id, q.revision)
    return within(w, () => view(w, role))
  }
  if (route === 'surveys') {
    const { revision, body, offset } = z.strictObject({ revision: index, body: name, offset: index.optional() }).parse(query)
    const w = store.get(id, revision)
    const who = role === 'operator' ? Object.values(w.grants).find(g => g.from <= w.now && w.now < g.until) : defaultAccess(w, role)
    if (!who) return { revision, items: [] }
    return readTool(w, who, 'survey_records', { body, offset, limit: 20 })
  }
  if (route === 'incident' && role === 'operator') {
    const { revision, ...q } = incident.parse(query), w = store.get(id, revision)
    return { revision, ...investigate(store.db, w, q, r => store.get(id, r)) }
  }
  if (route === 'compare' && role === 'operator') {
    const q = comparison.parse(query)
    return compare(store, store.get(id, q.revision), q)
  }
  if (route !== 'journal' && route !== 'track') throw new Error('Unknown route')
  const { receipt, ...q } = route === 'journal' ? journal.parse(query) : { ...track.parse(query), tag: 'telemetry', receipt: undefined }
  const w = store.get(id, q.revision), who = role === 'operator' ? null : defaultAccess(w, role)
  if (receipt !== undefined) {
    if (!receipt || q.cursor) throw new Error('Invalid citation')
    let cursor: string | undefined
    do {
      const p = store.history(id, who, { ...q, after: receipt - 1, cursor, limit: who ? 1 : 60 })
      const e = p.events.find((e: Event) => !e.private)
      cursor = p.next
      if (e || !cursor) return { revision: w.revision, events: e?.seq === receipt ? [e] : [] }
    } while (cursor)
  }
  const page = store.history(id, who, { ...q, reverse: true, limit: 60 })
  if (route === 'journal') return page
  const points: TrackPoint[] = []
  for (const e of page.events) if (e.tag === 'telemetry') {
    const { body, r, v, measuredAt, receivedAt, seq, accuracy } = e.data as Snapshot
    points.push({ body, r, v, measuredAt, receivedAt, seq, accuracy: accuracy as TrackPoint['accuracy'] })
  }
  return { revision: w.revision, points, summaries: page.events.length - points.length, next: page.next }
}

/** Each capability is unique to this server process, assignment and perspective.
 * Internal checkpoint access is used only for the scoped historical projection. */
export function observer(store: ExpeditionStore, id: string, role: Role | 'operator') {
  perspective.parse(role)
  const source = role === 'operator' ? store : new ExpeditionStore(store.ledger, true)
  return reviewServer('expedition', true, () => role !== 'operator' || truthReleased(source.db, id),
    (route, params) => respond(source, id, role, route, params), role === 'operator')
}

if (import.meta.main) {
  const [id, value, port = '4191', ...rest] = process.argv.slice(2)
  const role = perspective.safeParse(value), listen = index.safeParse(port)
  if (!id || !role.success || !listen.success || !listen.data || listen.data > 65535 || rest.length) {
    console.error('Usage: node ops/expedition/observer.ts ID ROLE [port]'); process.exit(1)
  }
  const store = new ExpeditionStore(new Ledger())
  const { server, base } = await observer(store, id, role.data)
  store.db.exec('PRAGMA query_only=ON')
  server.listen(listen.data, '127.0.0.1', () => {
    console.log(`Farpoint · ${role.data} · read only: http://127.0.0.1:${listen.data}${base}`)
  })
}
