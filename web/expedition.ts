import type { Event, Snapshot } from '../ops/endurance/core.ts'
import type { TrackPoint } from '../ops/expedition/observer.ts'
import { marks, navigator } from './expedition-map.ts'
import { appendRow, button, catalog, clock, day, fmt, inventory, links, node, packet, schematic, table, type Params, type Row, type View } from './expedition-panels.ts'
import { compare, investigation } from './expedition-review.ts'

// Replaced by esbuild. A desk never downloads the private investigation client.
declare const OPERATOR_UI: boolean
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const frame = $<HTMLSelectElement>('frame'), slider = $<HTMLInputElement>('slider'), filter = $<HTMLInputElement>('filter')
const main = document.querySelector('main')!, results = $('results'), details = $('details'), review = $('review'), more = $('more')
const form = $<HTMLFormElement>('query'), tabs = $('tabs'), retry = $('retry')
const sections = ['Navigator', 'Supply', 'Decisions', 'Journal']
if (OPERATOR_UI) sections.push('Incidents', 'Matches')
let view: View, rows: Row[] = [], tab = sections[0], selected = '', asset = '', compact = false
let points: TrackPoint[] = [], events: Row[] = [], cursor: string | undefined, criteria: Params = {}, selectedPart: string | undefined
let anchor: HTMLElement | undefined, active = new AbortController(), journalRequest = 0, trackRequest = 0
const chart = typeof SVGSVGElement === 'function' && typeof ResizeObserver === 'function' ? navigator($('map'), pick) : undefined
const fragment = new URLSearchParams(location.hash.slice(1))
let maximum = 0

function failed(action: () => void) {
  $('message').textContent = 'Review unavailable. Check this revision and launch URL or reconnect.'
  retry.hidden = false; retry.onclick = action
  main.hidden = true; retry.focus()
}
async function request<T>(route: string, values: Params = {}): Promise<T | undefined> {
  const { signal } = active
  const query = new URLSearchParams()
  if (route !== 'view') query.set('revision', String(view.revision))
  for (const [k, v] of Object.entries(values)) query.set(k, String(v))
  try {
    const response = await fetch(`${route}?${query}`, { signal, cache: 'no-store', redirect: 'error', credentials: 'omit' })
    if (!response.ok) throw new Error('Unavailable')
    const data = await response.json()
    if (!signal.aborted && (route === 'view' || data.revision === view.revision)) return data
  } catch {
    if (!signal.aborted) failed(() => load(route === 'view' ? values : { revision: view.revision }))
  }
}
function pin() {
  const hash = new URLSearchParams({ revision: String(view.revision), tab, frame: frame.value })
  if (selected) hash.set('focus', selected)
  if (compact) hash.set('compact', '1')
  history.replaceState(null, '', `#${hash}`)
}
function draw() {
  $('visual').hidden = compact
  $('compact').setAttribute('aria-pressed', String(compact))
  if (!compact) chart?.(marks(view.bodies, view.assets, frame.value), selected, points.filter(p => p.body === frame.value))
}
// A skip link must not replace the selected revision in the URL fragment.
document.querySelector<HTMLAnchorElement>('a[href="#records"]')!.onclick = e => {
  e.preventDefault()
  document.getElementById('records')!.focus()
}
function inspect(title: string, focus = true) {
  if (document.activeElement instanceof HTMLElement && !details.contains(document.activeElement)) anchor = document.activeElement
  details.replaceChildren(node('h3', title))
  if (focus) {
    details.focus({ preventScroll: true })
    requestAnimationFrame(() => { if (document.activeElement === details) details.scrollIntoView({ block: 'start' }) })
  }
}
function brief(focus = true) {
  inspect(view.mission.title, focus)
  details.append(node('p', view.mission.brief))
  if (view.mission.objectives.length) {
    const objectives = node('ul')
    for (const goal of view.mission.objectives) objectives.append(node('li', goal))
    details.append(objectives)
  }
  details.append(packet('Contract and units', view.mission.rules))
  for (const [domain, evidence] of Object.entries(view.expedition ?? {})) details.append(packet(domain, evidence))
}
function list() {
  const nav = tab === 'Navigator', journal = tab === 'Journal'
  const group = (r: Row) => ['body', 'asset'].includes(r.kind) ? 'Navigator' : ['duty', 'carrier', 'corridor', 'coverage', 'service', 'inspection', 'crisis', 'alert'].includes(r.kind) ? 'Supply' : 'Decisions'
  const keyword = filter.value.toLowerCase()
  let shown = journal ? events : rows.filter(r => group(r) === tab)
  if (keyword) shown = shown.filter(r => [r.key, r.label, r.state, r.note, JSON.stringify(r.data)].some(s => s.toLowerCase().includes(keyword)))
  results.replaceChildren()
  if (!shown.length) { results.append(node('p', 'No matching records at this boundary.')); return }
  const body = table(nav ? ['Object', 'Frame / state', 'Position m / ± m', 'Source'] : ['Record', 'Kind', 'Status', 'Context'])
  const plotted = nav ? new Map(marks(view.bodies, view.assets, frame.value).map(m => [m.key, m])) : undefined
  for (const row of shown) {
    const b = button(row.label, () => pick(row.key)); b.setAttribute('aria-pressed', String(row.key === selected))
    const m = plotted?.get(row.key)
    const tr = nav ? appendRow(body, b, `${row.note} · ${row.state}`, `${(m?.r ?? row.data.r as number[]).map(n => fmt(n)).join(', ')} / ±${fmt(m?.error ?? Number(row.data.error ?? (row.data.accuracy as TrackPoint['accuracy'])?.position ?? 0))}`,
      m ? `${m.basis} · ${m.kind === 'body' && !OPERATOR_UI ? 'T=0' : clock(m.time)}` : 'Other frame') : appendRow(body, b, row.kind, row.state, row.note)
    if (selected === row.key) tr.className = 'selected'
    if (m) tr.dataset.mark = m.key
  }
  results.append(body.parentElement!)
}
function openJournal(params: Params) {
  criteria = params
  for (const input of form.querySelectorAll('input')) input.value = String(params[input.name] ?? '')
  browse('Journal')
}
async function journal(older = false) {
  const id = ++journalRequest
  if (!older) { events = []; cursor = undefined; results.replaceChildren() }
  more.hidden = true
  const data = await request<{ events: Event[]; next?: string }>('journal', cursor ? { ...criteria, cursor } : criteria)
  if (!data || id !== journalRequest || tab !== 'Journal') return
  for (const e of data.events) {
    const key = `${e.private ? 'P' : 'R'}${e.seq}`
    events.push({ key, label: `${key} / ${e.tag}`, kind: e.private ? 'local' : e.measuredAt === undefined ? 'ground' : 'delivered',
      state: e.asset ?? e.role ?? 'team', note: clock(e.time), data: e.data, event: e })
  }
  cursor = data.next; more.hidden = !cursor; list()
  if (criteria.receipt && events.length) pick(events[0].key)
}
function browse(section: string, focus = true) {
  active.abort(); active = new AbortController()
  tab = section; filter.value = ''; form.hidden = tab !== 'Journal'; more.hidden = true
  for (const b of tabs.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.textContent === tab))
  $('heading').textContent = tab
  document.querySelector<HTMLElement>('.chart')!.hidden = tab !== 'Navigator'
  $('alerts').hidden = !view.alerts?.length || !['Supply', 'Navigator'].includes(tab)
  results.replaceChildren(); review.replaceChildren(); filter.hidden = false
  if (tab === 'Journal') void journal()
  else if (OPERATOR_UI && ['Incidents', 'Matches'].includes(tab)) {
    filter.hidden = true
    let version = 0
    const context = { view, details, host: review, asset: asset || view.assets[0]?.id || '', part: selectedPart,
      request: async <T>(route: string, params: Params) => {
        const id = ++version, data = await request<T>(route, params)
        if (id === version) return data
      }, inspect, pick, seek: (revision: number) => load({ revision }) }
    if (tab === 'Incidents') investigation(context); else compare(context)
  } else {
    if (tab === 'Supply' && view.supply) review.append(node('p', `${view.supply.availableCredits} credits available · ${view.supply.basis}`))
    list()
  }
  draw(); pin()
  if (focus) { $('records').focus(); $('records').scrollIntoView({ block: 'nearest' }) }
}
async function track(a: Snapshot, host: HTMLElement, cursor?: string) {
  const n = ++trackRequest
  const data = await request<{ points: TrackPoint[]; summaries: number; next?: string }>('track', cursor ? { asset: a.id, cursor } : { asset: a.id })
  if (n !== trackRequest || !data || !host.isConnected) return
  points.push(...data.points)
  host.replaceChildren(node('h4', 'Trajectory · received positions'))
  const body = table(['T+ s', 'Frame', 'BCI m', '± m'])
  for (const p of points) {
    appendRow(body, button(String(p.measuredAt), () => openJournal({ receipt: p.seq })), p.body, p.r.map(n => fmt(n)).join(', '), fmt(p.accuracy?.position))
  }
  if (points.length) host.append(body.parentElement!)
  else host.append(node('p', 'No individual position reports on this page.'))
  if (data.summaries) host.append(node('p', `${data.summaries} aggregate intervals on this page. No reconstructed samples.`))
  if (data.next) host.append(button('Older positions', () => track(a, host, data.next)))
  draw()
}
async function surveys(body: string, host: HTMLElement, offset = 0) {
  const result = await request<{ items: { id: string; method: string; observedAt: number; seq: number; stale: boolean }[]; nextOffset?: number }>('surveys', { body, offset })
  if (!result || !host.isConnected) return
  host.replaceChildren(node('h4', 'Delivered surveys · T+ seconds'))
  for (const item of result.items) host.append(packet(`${item.method} · ${item.id} · R${item.seq} · ${item.observedAt} s${item.stale ? ' · stale' : ''}`, item))
  if (!result.items.length) host.append(node('p', 'No delivered measurements in this scope.'))
  if (offset) host.append(button('Prior measurements', () => surveys(body, host, offset - 20)))
  if (result.nextOffset) host.append(button('More measurements', () => surveys(body, host, result.nextOffset)))
}
function assetPanel(a: Snapshot, row: Row) {
  const metric = node('div', undefined, 'metric')
  metric.append(node('strong', `${a.body} / ${a.kind} · ${a.status}`), node('small', `${a.seq ? 'Observation R' + a.seq : 'Physical state'} · age ${fmt(view.time - a.measuredAt)} s`))
  details.append(metric, node('p', `Measured T+${a.measuredAt} s${a.seq ? ` · received T+${a.receivedAt} s` : ''}`))
  const actions = links(row, rows, pick, openJournal)
  actions.prepend(button('Asset journal', () => openJournal({ asset: a.id })))
  if (OPERATOR_UI) actions.prepend(button('Trace incident', () => browse('Incidents')))
  details.append(actions)
  const body = table(['State', 'Body-centred inertial', '± per axis'])
  const accuracy = a.accuracy as TrackPoint['accuracy']
  appendRow(body, 'm', a.r.map(n => fmt(n)).join(', '), fmt(accuracy?.position))
  appendRow(body, 'm/s', a.v.map(n => fmt(n)).join(', '), fmt(accuracy?.velocity))
  details.append(body.parentElement!, node('p', `${fmt(a.charge)} / ${fmt(a.capacity)} Wh · ${a.outage ? 'power outage' : 'powered'} · ${fmt(a.mass)} kg`))
  details.append(schematic(a, view, (part, data) => {
    selectedPart = part
    inspect(`${a.id} / ${part}`)
    details.append(node('p', `Condition at T+${a.measuredAt} s · ${a.seq ? 'observed' : 'physical'}`), button('Return to asset', () => pick(row.key)),
      button('Equipment history', () => { openJournal({ asset: a.id }); filter.value = part }))
    if (OPERATOR_UI) details.append(button('Trace component', () => browse('Incidents')))
    details.append(packet('Component record', data, true))
  }), node('h4', 'Inventory & depletion'), inventory(a, view))
  const history = node('div')
  details.append(history, packet('Complete state and sources', a)); void track(a, history)
}
function pick(key: string, focus = true) {
  const row = rows.find(r => r.key === key) ?? events.find(e => e.key === key)
  if (!row) return
  selected = key; selectedPart = undefined; points = []; trackRequest++
  const d = row.data
  if (row.kind === 'asset') { asset = String(d.id); frame.value = String(d.body) }
  if (row.kind === 'body') { asset = ''; frame.value = '' }
  if ((row.kind === 'asset' || row.kind === 'body') && tab !== 'Navigator') browse('Navigator', false)
  inspect(row.label, focus)
  if (row.kind === 'asset') assetPanel(d as Snapshot, row)
  else {
    details.append(node('p', `${row.kind} · ${row.state} · ${row.note}`))
    if (row.kind === 'body') {
      const b = view.bodies.find(b => b.id === d.id)!
      details.append(node('p', `Parent-relative m: ${b.r.join(', ')} · radius ${fmt(b.radius)} m`),
        node('p', OPERATOR_UI ? `Physical at T+${b.time} s` : 'Astronomical T=0 · nominal bin uncertainty only. Circular chart coordinates are not live positions.'),
        button(`Centre ${b.name}`, () => { frame.value = b.id; draw(); list(); pin() }))
      for (const a of view.assets.filter(a => a.body === b.id)) details.append(button(`${a.kind} · ${a.id}`, () => pick(`asset:${a.id}`)))
      const records = node('div')
      details.append(records); void surveys(b.id, records)
    }
    if (row.kind === 'coverage') details.append(node('p', 'Estimate only · observed free stock at reported daily consumption; no new supply assumed.'))
    if (row.kind === 'plan') details.append(node('p', 'Authored plan · not executed or reserved.'))
    if (row.kind === 'order') details.append(node('p', 'Intent · only confirmed receipts establish execution.'))
    if (row.event) details.append(node('p', `T+${row.event.time} s · ${row.event.measuredAt === undefined ? 'no separate measurement' : 'measured T+' + row.event.measuredAt + ' s'}`))
    details.append(links(row, rows, pick, openJournal), packet('Source record', row.event ?? row.data, true))
  }
  draw(); pin()
  for (const b of results.querySelectorAll('button')) {
    const selected = b.textContent === row.label
    b.setAttribute('aria-pressed', String(selected)); b.closest('tr')!.classList.toggle('selected', selected)
  }
  if (row.kind === 'asset' || row.kind === 'body') list()
}
async function load(params: Params = {}, restore = false) {
  active.abort(); active = new AbortController(); main.hidden = true; retry.hidden = true
  $('message').textContent = 'Retrieving committed evidence…'
  const current = await request<View>('view', params)
  if (!current) return
  view = current; maximum = Math.max(maximum, view.revision)
  main.hidden = false; $('message').textContent = ''
  document.body.classList.toggle('truth', OPERATOR_UI)
  $('authority').textContent = OPERATOR_UI ? 'Physical review · read only' : `${view.perspective} evidence · ${view.actor}`
  $('anchor').textContent = `r${view.revision} · ${clock(view.time)}${view.grant ? ` · grant ${view.grant}` : ''}`
  $('title').textContent = view.mission.title; $('world').textContent = view.id
  $('clock').textContent = clock(view.time); $('horizon').textContent = `T+${view.time} s / ${fmt(view.horizon / day)} d`
  $('revision').textContent = `Revision ${view.revision}`; slider.max = String(maximum); slider.value = String(view.revision)
  $<HTMLButtonElement>('prev').disabled = !view.revision; $<HTMLButtonElement>('next').disabled = view.revision >= maximum
  $('basis').textContent = params.at === undefined ? 'Latest commit at or before this time.' : `T+${params.at} s → r${view.revision}, T+${view.time} s`
  $('inspection').textContent = `${view.perspective} · r${view.revision} / ${clock(view.time)}`
  const previous = restore ? fragment.get('focus') : selected
  const oldFrame = restore ? fragment.get('frame') : frame.value
  selected = ''; selectedPart = undefined; asset = ''; points = []; rows = catalog(view); events = []; criteria = {}; cursor = undefined
  for (const input of form.querySelectorAll('input')) input.value = ''
  frame.replaceChildren(new Option('System', ''), ...view.bodies.map(b => new Option(`${b.name} / local`, b.id)))
  if (oldFrame && view.bodies.some(b => b.id === oldFrame)) frame.value = oldFrame
  const alerts = rows.filter(r => r.kind === 'alert')
  $('alerts').replaceChildren(node('h2', `Ground alerts · ${alerts.length}`), ...alerts.map(r => button(`${r.label} · ${r.state} / ${r.note}`, () => pick(r.key))))
  if (restore) {
    compact = !chart || fragment.get('compact') === '1'
    const section = fragment.get('tab')
    if (section && sections.includes(section)) tab = section
  }
  if (previous?.startsWith('asset:') && rows.some(r => r.key === previous)) asset = previous.slice(6)
  browse(tab, false)
  if (previous && rows.some(r => r.key === previous) && (tab === 'Navigator' || !/^(asset|body):/.test(previous))) pick(previous, false)
  else brief(false)
}
for (const tab of sections) tabs.append(button(tab, () => browse(tab)))
$('prev').onclick = () => load({ revision: view.revision - 1 })
$('next').onclick = () => load({ revision: view.revision + 1 })
slider.onchange = () => load({ revision: slider.valueAsNumber })
$('latest').onclick = () => load()
$('seek').onsubmit = e => { e.preventDefault(); void load({ at: Number(($<HTMLInputElement>('day').valueAsNumber * day).toFixed(6)) }) }
$('brief').onclick = () => brief()
$('back').onclick = () => { const target = anchor?.isConnected && anchor !== document.body ? anchor : $('records'); target.focus(); target.scrollIntoView({ block: 'nearest' }) }
$('compact').hidden = !chart
$('compact').onclick = () => { compact = !compact; draw(); pin() }
frame.onchange = () => { draw(); list(); pin() }
filter.oninput = list
form.onsubmit = e => { e.preventDefault(); openJournal(Object.fromEntries([...new FormData(form)].filter(([, value]) => value).map(([k, value]) => [k, String(value)]))) }
form.onreset = () => openJournal({})
more.onclick = () => journal(true)
// Keep a restored page blank until the original capability is revalidated.
window.onpagehide = () => { main.hidden = true; active.abort() }
window.onpageshow = e => { if (e.persisted) location.reload() }
void load(fragment.has('revision') ? { revision: fragment.get('revision')! } : {}, true)
