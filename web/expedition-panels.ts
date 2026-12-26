import type { Data, Event, Mission, Snapshot } from '../ops/endurance/core.ts'
import type { BodyMark } from '../ops/expedition/observer.ts'

declare const OPERATOR_UI: boolean
export interface View {
  id: string; revision: number; time: number; horizon: number; mission: Mission; perspective: string; actor?: string; grant?: string
  assets: Snapshot[]; bodies: BodyMark[]; materialUnits: Record<string, string>; alerts?: Data[]; grants: Data[]; shifts: Data[]
  reviews: Data[]; decisions: Data[]; receipts: Data[]; plans?: Data[]; expedition?: Data; sealed: boolean
  supply?: { duties: Data[]; corridors: Data[]; journeys: Data[]; coverage: Data[]; crisis?: Data; service: Data[]; inspection?: Data; basis: string; availableCredits: number }
  physicalParts?: Record<string, Record<string, Data>>
}
export interface Row { key: string; label: string; kind: string; state: string; note: string; data: Data; event?: Event }
export type Pick = (key: string) => void
export type Params = Record<string, string | number>
export const day = 86400
export function clock(seconds: number) {
  const t = Math.floor(seconds)
  const time = [Math.floor(t / 3600) % 24, Math.floor(t / 60) % 60, t % 60]
  return `D+${Math.floor(t / day)} ${time.map(n => String(n).padStart(2, '0')).join(':')}`
}
export function fmt(n?: number) {
  return n === undefined || n === null ? '—' : String(+n.toPrecision(5))
}
export function node<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, css?: string) {
  const item = document.createElement(tag)
  if (text !== undefined) item.textContent = text
  if (css) item.className = css
  return item
}
export function button(text: string, action: () => void) {
  const b = node('button', text)
  b.type = 'button'; b.onclick = action
  return b
}
export function packet(title: string, data: unknown, open = false) {
  const item = node('details')
  item.append(node('summary', title))
  function body() {
    if (item.open && item.childElementCount === 1) item.append(node('pre', JSON.stringify(data, null, 2)))
  }
  item.ontoggle = body; item.open = open
  return item
}
export function table(headers: string[], caption?: string) {
  const t = node('table')
  if (caption) t.createCaption().textContent = caption
  const r = t.createTHead().insertRow()
  for (const h of headers) { const th = node('th', h); th.scope = 'col'; r.append(th) }
  return t.createTBody()
}
export function appendRow(body: HTMLTableSectionElement, ...values: (string | HTMLElement)[]) {
  const row = body.insertRow()
  for (const value of values) row.insertCell().append(value)
  return row
}
export function catalog(v: View): Row[] {
  const rows: Row[] = []
  function add(kind: string, id: unknown, state: unknown, note: string, data: Data, label?: string) {
    rows.push({ key: `${kind}:${id}`, kind, label: label ?? String(id), state: String(state), note, data })
  }
  for (const b of v.bodies) add('body', b.id, b.basis, b.parent ?? 'system centre', { ...b }, b.name)
  for (const a of v.assets) add('asset', a.id, a.status, `${a.body} · ${a.kind}`, a)
  for (const a of v.alerts ?? []) add('alert', a.watch, a.reason, `${a.owner} · ${a.acknowledged ? 'acknowledged' : 'open'}`, a, `${a.asset ?? 'team'} / ${a.watch}`)
  const supply = v.supply
  if (supply) {
    for (const d of supply.duties) add('duty', d.id, `${d.accepted} / ${d.amount} kg ${d.resource}`, `${d.state} · ${clock(Number(d.deadline))}`, d, `${d.id} → ${d.asset}`)
    for (const j of supply.journeys) add('carrier', j.id, `${j.state} · ${j.amount} kg ${j.resource}`, `${j.source} → ${j.to}`, j, `${j.carrier} / ${j.id}`)
    for (const c of supply.corridors) add('corridor', c.id, `${c.stock} kg ${c.resource}`, `${c.source} → ${c.to}`, c)
    for (const c of supply.coverage) add('coverage', `${c.asset}:${c.resource}`, `${c.days == null ? 'unknown' : fmt(Number(c.days)) + ' d'}`, `${c.free} kg free`, c, `${c.asset} / ${c.resource}`)
    if (supply.crisis) add('crisis', supply.crisis.duty, 'emergency', `${supply.crisis.asset}`, supply.crisis)
    for (const s of supply.service) add('service', s.asset, (s.service as Data).service ? 'operating' : 'unavailable', `Measured T+${s.measuredAt} s`, s)
    if (supply.inspection) add('inspection', supply.inspection.site, supply.inspection.state, `Due T+${supply.inspection.due} s`, supply.inspection)
  }
  for (const g of v.grants) add('grant', g.grant, `${g.actor} / ${g.role}`, `${g.from} ≤ T < ${g.until} s`, g)
  for (const s of v.shifts) add('shift', s.grant, `${s.previous} → ${s.successor}`, clock(Number(s.at)), s)
  for (const r of v.reviews) add('review', r.proposal, r.status, `${r.tool} · ${(r.proposer as Data).actor}`, r)
  for (const r of v.receipts) add('order', r.id, r.state, `${r.tool} · ${r.asset}`, r)
  for (const p of v.plans ?? []) add('plan', `${p.plan}/${p.id}`, p.owner, `v${p.version} · due ${p.due} s`, p, String(p.title))
  for (const d of v.decisions) add('authored', d.id, d.kind, `${d.author} · ${d.subject}`, d)
  return rows
}

export function inventory(a: Snapshot, view: View) {
  const body = table(['Stock', 'Total', 'Held', 'Floor', 'Usable', 'Runway'], 'Measured quantities · held = reserved · runway from sample')
  for (const [id, total] of Object.entries(a.inventory)) {
    const rate = a.rates[id], available = a.free[id]
    const amount = node('strong', fmt(available))
    const runway = rate > 0 && available !== undefined ? `${fmt(available / rate)} d` : '—'
    appendRow(body, `${id} (${view.materialUnits[id]})`, fmt(total), fmt(a.reserved[id]), fmt(a.floors[id] ?? 0), amount, runway)
  }
  const group = node('div')
  group.append(body.parentElement!, node('p', 'Estimate: constant net draw between the last two measurements, no new deliveries. Dashes mean no measured positive draw or availability. Uncertainty unknown.'))
  return group
}

export function schematic(a: Snapshot, view: View, inspect: (id: string, data: Data) => void) {
  const group = node('div'), wiring = node('div'); wiring.id = 'wiring'
  group.append(node('h4', 'Service schematic · available output'), wiring)
  for (const [kind, output] of Object.entries(a.condition)) {
    const item = button(kind, () => inspect(kind, { kind, output, physical: OPERATOR_UI ? view.physicalParts?.[a.id]?.[kind] : undefined }))
    const s = node('strong', `${fmt(100 * output)}% · ${output < 1 ? output ? 'derated' : 'offline' : 'rated'}`)
    if (output < 1) s.className = 'warn'
    item.append(s); wiring.append(item)
  }
  const hardware = a.engineering as { parts?: Data[]; lines?: Data[]; drawing?: string; revision?: number } | undefined
  if (hardware?.parts?.length) {
    group.append(node('h4', `${hardware.drawing} · v${hardware.revision} / structure`))
    const parts = table(['Part', 'Attached to', 'Condition', 'Wear'])
    for (const p of hardware.parts) appendRow(parts, button(String(p.id), () => inspect(String(p.id), p)), String(p.parent ?? 'root'), p.failed ? 'failed' : 'online', fmt(Number(p.fatigue)))
    group.append(parts.parentElement!)
    if (hardware.lines?.length) {
      const lines = table(['Circuit', 'From', 'To', 'Flow'])
      for (const line of hardware.lines) appendRow(lines, button(String(line.id), () => inspect(String(line.id), line)), String(line.from), String(line.to), line.tripped ? 'tripped' : line.open ? String(line.flow) : 'closed')
      group.append(lines.parentElement!)
    }
  }
  return group
}

export function links(row: Row, rows: Row[], pick: Pick, history: (p: Params) => void) {
  const actions = node('div', undefined, 'actions'), d = row.data
  const refs = (d: Data) => [d.asset, d.target, d.source, d.to, d.carrier, d.vehicle, d.bay, d.from, d.site, ...(Array.isArray(d.links) ? d.links : [])]
  const targets = new Set([...refs(d), ...refs((d.args ?? {}) as Data)])
  const ids = new Set([d.duty, d.corridor, d.proposal, d.order, d.journey, d.grant, d.job, (d.proposer as Data)?.grant,
    (d.receipt as Data)?.order, ...(Array.isArray(d.commitments) ? d.commitments : [])])
  for (const other of rows) {
    if (row.key === other.key) continue
    if (other.kind === 'asset' && targets.has(other.data.id) || row.kind === 'asset' && (refs(other.data).includes(d.id) || refs((other.data.args ?? {}) as Data).includes(d.id)) ||
        row.kind === 'duty' && other.data.duty === d.id || row.kind === 'corridor' && other.data.corridor === d.id ||
        [other.data.id, other.data.grant, other.data.proposal].some(id => !!id && ids.has(id))) {
      actions.append(button(`${other.kind} · ${other.label}`, () => pick(other.key)))
    }
  }
  const citations = Array.isArray(d.evidence) ? d.evidence : [d.evidence]
  for (const receipt of citations) if (typeof receipt === 'number') actions.append(button(`Receipt R${receipt}`, () => history({ receipt })))
  if (typeof d.asset === 'string') actions.append(button(`${d.asset} journal`, () => history({ asset: d.asset as string })))
  return actions
}
