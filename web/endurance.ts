import type { Data, Event, Mission, Snapshot } from '../ops/endurance/core.ts'
import { chart, type Shipment } from './endurance-map.ts'

interface Plan { plan: string; id: string; version: number; title: string; owner: string; due: number; asset?: string; commitments: string[]; after: string[] }
interface Alert { watch: string; reason: string; owner: string; time: number; asset?: string; acknowledged: boolean; evidence?: number }
interface Facility {
  made: number; staff: number; meter: { deficit: number; generatedWh: number; loadWh: number }
  dispatch: { generated: number; load: number; services: string[] }
  jobs: { id: string; recipe: string; state: string; done: number; count: number }[]
}
interface Service { needs: { id: string; kind: string; status: string; due: number; owner: string }[] }
interface FlightRecord {
  flight: string; asset: string; leg: number; departure: number; arrival: number; amount: number; delivered: number
  phase: string; time: number; receivedAt?: number; reason?: string
}
interface Obligation { id: string; owner?: string; asset: string; tool?: string; created?: number; expires?: number; due?: number; state?: string; status?: string }
interface View {
  id: string; time: number; revision: number; horizon: number; mission: Mission; strategy: Data; perspective: string; actor?: string
  assets: Snapshot[]; shipments: Shipment[]; plans: Plan[]; alerts: Alert[]; commitments: Obligation[]; schedule: Obligation[]
}
interface Page { revision: number; events: Event[]; next?: string }
type Tab = 'fleet' | 'cargo' | 'schedule' | 'journal'
interface Row {
  tab: Tab; key: string; title: string; state: string; caption: string; tone?: string; data: object; show: () => void
}
const day = 86400
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const main = document.querySelector('main')!, details = $('details'), results = $('results'), more = $('more')
const slider = $<HTMLInputElement>('slider'), filter = $<HTMLInputElement>('filter'), frame = $<HTMLSelectElement>('frame')
const query = $<HTMLFormElement>('query'), tabs = document.querySelectorAll<HTMLButtonElement>('#tabs button')
const headings = { fleet: 'Fleet & sites', cargo: 'Shipments', schedule: 'Schedule & plans', journal: 'Decision journal' }
let view: View, rows: Row[] = [], selected: Row | undefined, tab: Tab = 'fleet', maximum = 0
let requests = new AbortController(), pageRequest: AbortController | undefined, cursor: string | undefined
let journal: Row[] = [], criteria: Record<string, string> = {}, returnTo: HTMLElement | undefined

// All authored content, including nested journal records, is inert text.
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, style?: string) {
  const element = document.createElement(tag)
  if (text !== undefined) element.textContent = text
  if (style) element.className = style
  return element
}
function button(text: string, action: () => void) {
  const b = node('button', text)
  b.onclick = action
  return b
}
function clock(t: number) {
  const whole = Math.floor(t), h = Math.floor(whole / 3600) % 24, m = Math.floor(whole / 60) % 60
  return `D+${Math.floor(t / day)} ${[h, m, whole % 60].map(v => String(v).padStart(2, '0')).join(':')}`
}
function duration(s: number) {
  if (s < 120) return `${+s.toFixed(2)} s`
  if (s < 7200) return `${+(s / 60).toFixed(1)} min`
  return s < day ? `${+(s / 3600).toFixed(1)} h` : `${+(s / day).toFixed(2)} d`
}
function number(n?: number) {
  return n === undefined ? '—' : String(+n.toPrecision(6))
}
function facts(data: object) {
  const dl = node('dl')
  for (const [label, value] of Object.entries(data)) {
    if (value === undefined) continue
    const dd = node('dd')
    if (value && typeof value === 'object') {
      if (!Object.keys(value).length) dd.textContent = 'None'
      else if (Array.isArray(value) && value.every(v => typeof v !== 'object')) dd.textContent = value.join(', ')
      else dd.append(facts(value))
    } else dd.textContent = value === null ? 'Unknown' : String(value)
    dl.append(node('dt', label), dd)
  }
  return dl
}
function expand(label: string, data: object) {
  const block = node('details')
  block.append(node('summary', label))
  block.ontoggle = () => {
    if (!block.open) return
    block.ontoggle = null
    block.append(facts(data))
  }
  return block
}
async function request<T>(route: string, values: Record<string, string | number>, signal = requests.signal): Promise<T> {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(values)) params.set(name, String(value))
  const response = await fetch(`./${route}?${params}`, { signal })
  if (!response.ok) throw new Error('Review unavailable')
  return response.json()
}
function age(a: Snapshot) {
  if (view.perspective === 'operator') return 'Physical state'
  const elapsed = view.time - a.measuredAt
  return elapsed > 0 ? `Stale · ${duration(elapsed)} old` : 'Observed now'
}
function eventLabel(e: Event) {
  if (e.private) return 'Physical event'
  if (e.tag === 'telemetry_summary') return 'Aggregate'
  if (e.measuredAt !== undefined) return 'Receipt'
  return e.actor || e.data.author ? 'Authored' : 'Ground log'
}
function eventRow(e: Event): Row {
  const by = e.actor ?? e.data.author ?? e.data.actor ?? e.role ?? 'system'
  const when = e.measuredAt !== undefined ? ` · measured ${clock(e.measuredAt)}` : ''
  return { tab: 'journal', key: `${e.private ? 'physical' : 'receipt'}:${e.seq}`, data: e,
    title: `${e.tag} · ${e.asset ?? by}`, state: `${eventLabel(e)} #${e.seq}`,
    caption: `${clock(e.time)} · ${by}${when}`, show() {
      details.append(node('h3', e.tag), node('p', `${eventLabel(e)} #${e.seq} · ${by}`),
        facts({ 'Logged': clock(e.time), 'Measured': e.measuredAt === undefined ? undefined : clock(e.measuredAt),
          'Receipt delay': !e.private && e.measuredAt !== undefined ? duration(e.time - e.measuredAt) : undefined,
          'Actor': e.actor, 'Role': e.role, 'Asset': e.asset }), node('h4', 'Evidence · times in T+ seconds'), facts(e.data))
      if (e.tag === 'plan' && typeof e.data.plan === 'string' && typeof e.data.version === 'number') {
        planVersion(e.data.plan, e.data.version)
      }
      related(e.data, e.asset ? [e.asset] : [])
    } }
}
function catalog(): Row[] {
  const list: Row[] = []
  for (const a of view.assets) list.push({ tab: 'fleet', key: a.id, data: a,
    title: a.name === a.id ? a.id : `${a.name} · ${a.id}`, state: a.outage ? 'Power outage' : a.status,
    tone: a.outage || ['lost', 'destroyed'].includes(a.status) || a.lost.length ? 'bad' : '', caption: `${a.body} / ${a.kind} · ${a.crew.length} crew · ${age(a)}`,
    show: () => assetPanel(a) })
  for (const s of view.shipments) list.push({ tab: 'cargo', key: s.shipment, data: s,
    title: `${s.from} → ${s.to} · ${s.shipment}`, state: s.status, tone: s.status === 'overdue' ? 'warn' : '',
    caption: `${s.owner} · ${s.accepted}/${s.amount} ${s.resource} accepted · due ${clock(s.due[1])}`,
    show: () => shipmentPanel(s) })
  for (const a of view.alerts) list.push({ tab: 'schedule', key: `watch:${a.watch}`, data: a,
    title: `${a.watch} · ${a.reason}`, state: a.acknowledged ? 'Acknowledged' : 'Decision due', tone: a.acknowledged ? '' : 'warn',
    caption: `${a.owner} · ${a.asset ?? 'Agency'} · triggered ${clock(a.time)}`, show() {
      details.append(node('h3', a.reason), node('h4', 'Watch · T+ seconds'), facts(a))
      if (a.evidence) details.append(button(`Receipt #${a.evidence}`, () => openHistory({ receipt: String(a.evidence) })))
      related(a)
    } })
  for (const p of view.plans) list.push({ tab: 'schedule', key: `${p.plan}:${p.id}`, data: p,
    title: `${p.title} · ${p.plan} v${p.version}`, state: 'Planned', caption: `${p.owner} · ${p.asset ?? p.id} · due ${clock(p.due)}`,
    show() {
      details.append(node('h3', p.title), node('p', 'Planned milestone · not execution evidence'),
        facts({ 'Owner': p.owner, 'Due': clock(p.due), 'After': p.after, 'Commitments': p.commitments }))
      planVersion(p.plan, p.version); related(p, [p.plan])
    } })
  for (const [kind, group] of [['Commitment', view.commitments], ['Order', view.schedule]] as const) {
    for (const o of group) {
      const due = o.due ?? o.expires
      list.push({ tab: 'schedule', key: `${kind}:${o.id}`, data: o, title: `${kind} ${o.id} · ${o.tool ?? o.asset}`,
        tone: ['short', 'overdue', 'missed'].includes(o.state ?? o.status ?? '') ? 'warn' : '',
        state: o.state ?? o.status ?? 'Pending', caption: `${o.owner ?? 'Agency'} · ${o.asset}${due === undefined ? '' : ` · ${o.due === undefined ? 'expires' : 'due'} ${clock(due)}`}`,
        show() {
          details.append(node('h3', `${kind} ${o.id}`), node('h4', 'Schedule · T+ seconds'), facts(o)); related(o, [o.id, o.asset])
        } })
    }
  }
  return list
}
function record(row: Row) {
  const b = button(row.title, () => inspect(row))
  b.className = 'record'; b.dataset.key = `${row.tab}:${row.key}`
  b.setAttribute('aria-pressed', String(row === selected))
  b.append(node('b', row.state, row.tone), node('span', row.caption))
  return b
}
function list() {
  const term = filter.value.trim().toLowerCase()
  const source = tab === 'journal' ? journal : rows
  const shown = source.filter(r => r.tab === tab && (!term || `${r.title} ${r.state} ${r.caption} ${JSON.stringify(r.data)}`.toLowerCase().includes(term)))
  results.replaceChildren(...shown.map(record))
  if (!shown.length) results.append(node('p', tab === 'journal' ? 'No matching evidence in the loaded pages.' : 'No matching records at this revision.'))
  more.hidden = tab !== 'journal' || !cursor
}
function draw() {
  chart($('map'), view.assets, view.shipments, frame.value,
    selected?.tab === 'fleet' ? selected.key : undefined, selected?.tab === 'cargo' ? selected.key : undefined,
    (kind, id) => inspect(rows.find(r => r.tab === kind && r.key === id)!))
}
function inspect(row?: Row, focus = true) {
  if (focus && !details.contains(document.activeElement)) returnTo = document.activeElement as HTMLElement
  selected = row
  details.replaceChildren()
  if (row) row.show()
  else details.append(node('h3', view.mission.title), node('p', view.mission.brief), node('h4', 'Mission objectives'),
    ...view.mission.objectives.map(text => node('p', text)), expand('Rules & windows · T+ seconds', view.mission), expand('Agency strategy', view.strategy))
  for (const b of document.querySelectorAll<HTMLElement>('[data-key]')) b.setAttribute('aria-pressed', String(row && b.dataset.key === `${row.tab}:${row.key}` || false))
  if (row?.tab === 'cargo') frame.value = ''
  if (row?.tab === 'fleet' && frame.value) frame.value = (row.data as Snapshot).body
  draw()
  document.querySelector('aside')!.scrollTop = 0
  if (focus) {
    details.focus()
    if (matchMedia('(max-width: 780px)').matches) document.querySelector('aside')!.scrollIntoView()
  }
}

function assetPanel(a: Snapshot) {
  details.append(node('h3', a.name), node('p', `${a.id} / ${a.kind} · ${a.status} · ${age(a)}`, view.time > a.measuredAt ? 'warn' : ''),
    facts({ 'Measured': clock(a.measuredAt), 'Received': view.perspective === 'operator' ? undefined : clock(a.receivedAt),
      'Position': `${a.body} · ${number(a.altitude / 1000)} km altitude`, 'Speed': `${number(a.speed)} m/s`, 'Mass': `${number(a.mass)} kg` }),
    node('h4', 'Crew & service'), facts({ 'Crew': a.crew, 'Lost': a.lost, 'Power': `${a.outage ? 'Outage' : 'Online'} · ${number(a.charge)} / ${number(a.capacity)} Wh`, 'Linked': a.links }))
  const actions = node('div', undefined, 'actions')
  actions.append(button('Asset journal', () => openHistory({ asset: a.id })))
  if (a.seq > 0 && view.perspective !== 'operator') actions.append(button(`Receipt #${a.seq}`, () => openHistory({ receipt: String(a.seq) })))
  details.append(actions)
  const service = a.service as Service
  for (const need of service.needs) details.append(expand(`${need.kind} · ${need.status} · ${need.owner} · due ${clock(need.due)}`, need))
  details.append(node('h4', 'Stores · kg or pieces'))
  const table = node('table'), head = table.createTHead().insertRow()
  for (const field of ['Resource', 'Total', 'Held', 'Floor', 'Free']) head.append(node('th', field))
  const body = table.createTBody()
  for (const [key, amount] of Object.entries(a.inventory)) {
    const tr = body.insertRow(); tr.append(node('td', key), node('td', number(amount)), node('td', number(a.reserved[key])), node('td', number(a.floors[key])))
    tr.insertCell().append(node('strong', number(a.free[key])))
  }
  details.append(body.rows.length ? table : node('p', 'No inventory reported.'), node('h4', 'Endurance · estimate'))
  const rates = Object.entries(a.rates)
  if (rates.length) {
    details.append(node('p', 'Free stock at measurement divided by observed net use per day. Constant use assumed, no future deliveries. Transfers can distort this estimate.'))
    const limits = node('dl')
    for (const [key, rate] of rates) {
      const available = a.free[key]
      const days = rate > 0 && available !== undefined ? available / rate : undefined
      const estimate = days === undefined ? 'Runway unknown' : `${number(days)} d at measurement · ${number(Math.max(0, days - (view.time - a.measuredAt) / day))} d remaining`
      limits.append(node('dt', key), node('dd', `${number(rate)} / d · ${estimate}`))
    }
    details.append(limits)
  } else details.append(node('p', 'Runway unknown · no observed change rate.'))
  const facility = a.facility as Facility | undefined
  if (facility && 'dispatch' in facility) {
    details.append(node('h4', 'Production & grid'), facts({ 'Output to date': `${number(facility.made)} kg`, 'Staff': facility.staff,
      'Generation': `${number(facility.dispatch.generated)} W`, 'Load': `${number(facility.dispatch.load)} W`,
      'Deficit to date': duration(facility.meter.deficit), 'Services': facility.dispatch.services }))
    for (const job of facility.jobs) details.append(expand(`${job.id} · ${job.recipe} · ${job.state} · ${job.done}/${job.count}`, job))
    if (!facility.jobs.length) details.append(node('p', 'No work orders reported.'))
  }
  details.append(node('h4', 'Maintenance · condition readings'), Object.keys(a.condition).length ? facts(a.condition) : node('p', 'No condition readings.'),
    expand('Equipment & full state vector · SI', a))
  related({ links: a.links }, [a.id])
}
function shipmentPanel(s: Shipment) {
  const stops = [s.from, ...s.via, s.to]
  details.append(node('h3', stops.join(' → ')), node('p', `${s.shipment} · ${s.status}`, s.status === 'overdue' ? 'warn' : ''),
    facts({ 'Owner': s.owner, 'Due window': s.due.map(clock).join(' – '), 'Manifest': `${s.amount} ${s.resource}`,
      'Confirmed': `${s.accepted} accepted · ${number(s.amount - s.accepted)} outstanding` }))
  details.append(node('h4', 'Affected stores · reported free stock'))
  for (const id of stops) {
    const asset = rows.find(r => r.tab === 'fleet' && r.key === id)
    if (!asset) { details.append(node('p', `${id} · no report`)); continue }
    const a = asset.data as Snapshot
    details.append(button(`${id} · ${number(a.free[s.resource])} ${s.resource} free · ${age(a)}`, () => inspect(asset)))
  }
  details.append(node('h4', 'Last reported movement'))
  if (s.latest) {
    const last = s.latest, a = view.assets.find(a => a.id === last.asset)
    details.append(facts({ 'Vehicle': last.asset, 'Leg': last.leg, 'Phase': last.phase, 'At': clock(last.time), 'Reason': last.reason,
      'Location': a ? `${a.body} · ${number(a.altitude / 1000)} km · ${age(a)}` : 'Missing vehicle report' }))
  } else details.append(node('p', 'No flight milestone reported. A booking is not a delivery.'))
  const flights = node('div')
  flights.append(node('h4', 'Ground flight records'))
  details.append(flights, button('Shipment journal', () => openHistory({}, s.shipment)))
  async function showFlights(offset: number) {
    const progress = node('p', 'Retrieving milestones…')
    flights.append(progress)
    try {
      const { record } = await request<{ record: { flights: FlightRecord[]; more: boolean } }>('shipment',
        { revision: view.revision, shipment: s.shipment, offset })
      progress.remove()
      for (const f of record.flights) {
        const leg = `${stops[f.leg]} → ${stops[f.leg + 1]}`
        flights.append(expand(`${f.flight} / ${f.asset} · ${leg} · ${f.phase} at ${clock(f.time)}`, {
          'Planned departure': clock(f.departure), 'Planned arrival': clock(f.arrival),
          'Reported phase': f.phase, 'Measured': clock(f.time), 'Received': f.receivedAt === undefined ? 'Unknown' : clock(f.receivedAt),
          'Manifest': f.amount, 'Delivered': f.delivered, 'Reason': f.reason,
        }))
      }
      if (!record.flights.length) flights.append(node('p', 'No flight assignment reported.'))
      if (record.more) {
        const next = button('More flights', () => { next.remove(); void showFlights(offset + record.flights.length) })
        flights.append(next)
      }
    } catch { progress.textContent = 'Flight records unavailable for this assignment.' }
  }
  void showFlights(0)
  related(s, [s.shipment, ...stops])
}
async function planVersion(plan: string, version: number) {
  const panel = node('div', 'Retrieving plan…'), controls = node('div', undefined, 'actions')
  details.append(panel)
  if (version > 1) controls.append(button(`Rewind to v${version - 1}`, () => load({ revision: view.revision, plan, version: version - 1 })))
  controls.append(button(`At creation of v${version}`, () => load({ revision: view.revision, plan, version })))
  try {
    const { record } = await request<{ record: { objective: string; author: string; created: number; milestones: Data[]; evidence?: number[] } }>('plan', { revision: view.revision, plan, version })
    panel.replaceChildren(node('h4', `${plan} v${version} · authored intent`), controls, node('p', `${record.author} · ${clock(record.created)}`), node('p', record.objective))
    for (const m of record.milestones) panel.append(expand(`${m.title} · ${clock(Number(m.due))} · forecast & dependencies`, m))
    for (const ref of record.evidence ?? []) controls.append(button(`Receipt #${ref}`, () => openHistory({ receipt: String(ref) })))
  } catch { panel.replaceChildren(node('p', 'Plan unavailable at this boundary.')) }
}
function related(data: object, subjects: string[] = []) {
  const ids = new Set(subjects)
  function collect(value: unknown) {
    if (typeof value === 'string') ids.add(value)
    else if (typeof value === 'object' && value) Object.values(value).forEach(collect)
  }
  collect(data)
  const matches = rows.filter(row => {
    if (selected === row) return false
    if (ids.has(row.key)) return true
    const d = row.data as Partial<Plan & Shipment>
    return (d.asset && ids.has(d.asset)) || (d.id && ids.has(d.id)) || (d.plan && ids.has(d.plan)) ||
      d.commitments?.some(id => ids.has(id)) || (d.via && [d.from, ...d.via, d.to, d.latest?.asset].some(id => id && ids.has(id)))
  })
  if (matches.length) details.append(node('h4', 'Linked records & competing work'), ...matches.map(record))
}

async function loadJournal(older = false) {
  pageRequest?.abort(); pageRequest = new AbortController()
  const signal = AbortSignal.any([requests.signal, pageRequest.signal])
  if (!older) { cursor = undefined; journal = [] }
  more.hidden = true
  const note = node('p', 'Retrieving evidence…')
  if (!older) results.replaceChildren()
  results.append(note)
  try {
    const page = await request<Page>('journal', { revision: view.revision, ...criteria, ...(cursor ? { cursor } : {}) }, signal)
    if (signal.aborted || page.revision !== view.revision || tab !== 'journal') return
    cursor = page.next
    journal.push(...page.events.map(eventRow)); list()
    if (criteria.receipt && journal.length) inspect(journal[0])
  } catch {
    if (!signal.aborted) note.textContent = 'Evidence unavailable. Check filters and retry.'
  }
}
function browse(next: Tab, focus = true) {
  tab = next
  for (const b of tabs) b.setAttribute('aria-pressed', String(b.dataset.tab === tab))
  $('heading').textContent = headings[tab]
  query.hidden = tab !== 'journal'
  filter.placeholder = tab === 'journal' ? 'Filter loaded pages' : 'Filter records'
  if (tab === 'journal') void loadJournal()
  else list()
  if (focus) { $('records').focus(); $('records').scrollIntoView() }
}
function openHistory(params: Record<string, string>, search = '') {
  criteria = params; filter.value = search
  for (const input of query.querySelectorAll('input')) input.value = params[input.name] ?? ''
  browse('journal')
}
function render(plan?: string) {
  const truth = view.perspective === 'operator'
  document.body.classList.toggle('truth', truth)
  $('authority').textContent = truth ? 'Operator truth · read only' : `${view.perspective} evidence · read only`
  $('anchor').textContent = `${view.id} · r${view.revision} · ${clock(view.time)}`
  $('world').textContent = truth ? 'Physical review' : `Ground observer / ${view.actor}`
  $('title').textContent = view.mission.title
  $('clock').textContent = clock(view.time)
  $('horizon').textContent = `T+${view.time} s / ${number(view.horizon / day)} d`
  $('revision').textContent = `Revision ${view.revision}`
  slider.max = String(maximum); slider.value = String(view.revision)
  slider.setAttribute('aria-valuetext', `Revision ${view.revision}, ${clock(view.time)}`)
  $<HTMLButtonElement>('prev').disabled = !view.revision
  $<HTMLButtonElement>('next').disabled = view.revision >= maximum
  $('inspection').textContent = `${view.perspective} / r${view.revision} · ${clock(view.time)}`
  const previous = frame.value, bodies = new Set(view.assets.map(a => a.body))
  frame.replaceChildren(new Option('All bodies', ''), ...Array.from(bodies, id => new Option(id, id)))
  if (bodies.has(previous)) frame.value = previous
  $('legend').textContent = 'Body-centred XY · separate scales · squares: sites, diamonds: stations, triangles: ships. Dots: estimated two-body coast at report. Dashes: open shipment links, not flight paths.'
  rows = catalog()
  const urgent = rows.filter(r => r.tone === 'warn' || r.tone === 'bad')
  $('alerts').hidden = !urgent.length
  $('alerts').replaceChildren(node('h2', `Needs attention · ${urgent.length}`), ...urgent.map(record))
  const keep = rows.find(r => r.tab === selected?.tab && r.key === selected.key)
  const milestone = plan ? rows.find(r => r.tab === 'schedule' && (r.data as Plan).plan === plan) : undefined
  inspect(keep ?? milestone ?? urgent[0] ?? rows[0], !!plan)
  browse(plan ? 'schedule' : tab, false)
}
async function load(params: { revision?: number; at?: number; plan?: string; version?: number } = {}) {
  requests.abort(); requests = new AbortController()
  const signal = requests.signal
  $('message').textContent = 'Retrieving mission records…'; $('retry').hidden = true
  main.setAttribute('aria-busy', 'true')
  try {
    const current = await request<View>('view', params, signal)
    if (signal.aborted) return
    view = current; maximum = Math.max(maximum, view.revision)
    cursor = undefined; journal = []; criteria = {}; filter.value = ''
    for (const input of query.querySelectorAll('input')) input.value = ''
    $('basis').textContent = params.at === undefined ? 'Last committed revision on or before this time.' : `Latest commit through T+${params.at} s.`
    $<HTMLInputElement>('day').value = String(+((params.at ?? view.time) / day).toFixed(10))
    $('message').textContent = ''; main.hidden = false; main.removeAttribute('aria-busy')
    render(params.plan)
  } catch {
    if (signal.aborted) return
    main.hidden = true; $('anchor').textContent = ''; $('message').textContent = 'Review unavailable. Check the observer assignment or reconnect.'
    $('retry').hidden = false; $('retry').onclick = () => load(params)
  }
}
slider.onchange = () => load({ revision: slider.valueAsNumber })
$('prev').onclick = () => load({ revision: view.revision - 1 })
$('next').onclick = () => load({ revision: view.revision + 1 })
$('latest').onclick = () => load()
$('seek').onsubmit = e => { e.preventDefault(); void load({ at: $<HTMLInputElement>('day').valueAsNumber * day }) }
$('brief').onclick = () => inspect()
$('back').onclick = () => { (returnTo?.isConnected && returnTo !== document.body ? returnTo : $('records')).focus() }
for (const b of tabs) b.onclick = () => { filter.value = ''; browse(b.dataset.tab as Tab) }
filter.oninput = list
frame.onchange = draw
query.onreset = () => openHistory({})
query.onsubmit = e => {
  e.preventDefault(); criteria = {}
  for (const input of query.querySelectorAll('input')) {
    if (!input.value.trim()) continue
    criteria[input.name] = ['from', 'to'].includes(input.name) ? String(input.valueAsNumber * day) : input.value.trim()
  }
  void loadJournal()
}
more.onclick = () => loadJournal(true)
matchMedia('(max-width: 780px)').onchange = () => { if (view) draw() }
void load()
