import type { Action, Catalog, Mode, View } from '../sim/types.ts'
import { createScene } from './scene.ts'
import { createAtlas } from './atlas.ts'
import { createOperations } from './ui-operations.ts'
import { createProgram } from './ui-program.ts'
import { button, clock, controls, dialog, distance, el, escape, guidance, input, instruments, integer, list, mission, pilot, select, speed, systems, text, throttle } from './ui-instruments.ts'
import { forecast, planAction, planFields, resetPlan, suggestTransfer, updateBudget } from './ui-planner.ts'
import { workshop } from './ui-workshop.ts'

interface SavedRun {
  id: string; name: string; revision: number; outcome: string; score: number; actor: string; t: number
}
interface Report {
  id: string; revision: number; score: number; assists: boolean; seed: number; seconds: number; outcome: string
  deltaVSpent: number; deltaVRemaining: number
  participants: {actor: string; batches: number; actions: number; guided: number}[]
  tools: {actor: string; tool: string; requests: number; errors: number; elapsedMs: number}[]
}
interface Entry {
  revision: number; t: number; actor: string; actions: Action[]; altitude: number; speed: number
}
class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
async function api<T>(path: string, payload?: object): Promise<T> {
  const response = await fetch(`/api/${path}`, payload ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  } : { cache: 'no-store' })
  const data = await response.json()
  if (!response.ok) throw new HttpError(response.status, data.error)
  return data
}

const runKey = 'farpoint.run'
let catalog: Catalog
const scene = createScene(el('scene'))
const atlas = createAtlas(el('ground'))
const operations = createOperations(el('ops'), send)
const program = createProgram(el('fleet'), send)
let live: View & { trial?: { attemptsLeft: number; previewsLeft: number } }
let activeTab = 'pilot'
let camera: 'flight' | 'map' | 'atlas' = 'flight'
let displayed: View
let watching = false, playing = false, busy = false
let prediction: Action[] | undefined
let pending = Promise.resolve(), queued = 0, generation = 0
let toastTimer = 0, watchTimer = 0, tickTimer = 0
let lastTick = 0, playbackSession = 0
const modal = () => document.querySelector<HTMLDialogElement>('dialog[open]')

function notify(message: string, error = false) {
  window.clearTimeout(toastTimer)
  const popup = modal()
  if (popup && error) {
    const warning = popup.querySelector('.dialog-error') ?? document.createElement('p')
    warning.className = 'dialog-error'
    warning.textContent = message
    popup.querySelector('header')!.after(warning)
    return
  }
  const node = el('notice')
  node.hidden = false
  node.textContent = message
  node.classList.toggle('error', error)
  toastTimer = window.setTimeout(() => { node.hidden = true }, error ? 8000 : 3500)
}

function display(v: View) {
  displayed = v
  if (camera === 'atlas') atlas.update(v, catalog)
  else scene.update(v, catalog)
}

function setCamera(mode: typeof camera) {
  camera = mode
  for (const id of ['flight', 'map', 'atlas']) button(id).setAttribute('aria-pressed', String(mode === id))
  el('scene').hidden = mode === 'atlas'
  el('ground').hidden = mode !== 'atlas'
  if (mode !== 'atlas') scene.setMode(mode)
  display(displayed)
}

function lockControls() {
  const frozen = !live || !!prediction || busy || watching || live.outcome === 'failed'
  if (activeTab === 'ops' && live) operations.update(live, catalog, frozen)
  if (activeTab === 'fleet' && live?.universe) program.update(live, catalog, frozen)
  for (const node of document.querySelectorAll<HTMLInputElement>('[data-fly]')) {
    node.disabled = frozen || ((live.docked || !!live.frontier?.power.outage) && node.id === 'manual')
  }
  button('step').disabled = frozen || playing
  button('execute').disabled = busy
  button('edit-plan').disabled = busy
  button('leave-state').disabled = busy
  button('new-open').disabled = !live || busy
  button('runs-open').disabled = !live || busy
  button('fork').disabled = !live || busy
  el('branch').hidden = !!live?.trial
  button('leave-state').hidden = !!live?.trial
  for (const node of document.querySelectorAll<HTMLButtonElement>('.tabs button')) node.disabled = busy
  el('state-banner').hidden = !watching && !prediction
  if (watching || prediction) {
    text('state-text', live.trial ? `Trial · r${live.revision} · ${live.trial.attemptsLeft} attempts left` :
      prediction ? 'Preview · not yet applied' : `Watching · r${live.revision}`)
    text('leave-state', prediction ? 'Cancel' : 'Take control')
  }
  el('planner').hidden = !!prediction
  el('result').hidden = !prediction
  text('clock-label', prediction ? 'Predicted time' : playing ? 'In progress' : 'Mission time')
}

function draw(next: View, fresh = false) {
  const prev = fresh ? undefined : live
  live = next
  if (live.trial) watching = true
  if (fresh) {
    resetPlan(live)
    el('brief').hidden = true
    button('objective').setAttribute('aria-expanded', 'false')
    el('goals').hidden = false
    el('notice').hidden = true
    select('warp').value = '1'
    document.querySelector('aside')!.scrollTop = 0
    document.title = `${live.mission.name} · Farpoint`
    localStorage.setItem(runKey, `${watching ? 'watch:' : ''}${live.id}`)
    if (location.search) history.replaceState(null, '', location.pathname)
  }
  mission(live, prev)
  el('fleet-tab').hidden = !live.universe
  if (!fresh && live.universe && (prev?.universe?.active.id !== live.universe.active.id || prev.universe.target !== live.universe.target)) resetPlan(live)
  instruments(live, catalog)
  pilot(live, catalog, prev)
  if (!queued) controls(live)
  if (activeTab === 'systems') systems(live, catalog)
  if (activeTab === 'plan') updateBudget(live)
  if (activeTab === 'log') showLog()
  display(live)
  if (playing && prev) {
    const spent = prev.flight.stages[0]?.fuel && !live.flight.stages[0]?.fuel && prev.flight.stages.length === live.flight.stages.length
    if (spent || live.flight.status === 'destroyed' || live.outcome === 'failed' || live.frontier?.power.brownouts !== prev.frontier?.power.brownouts ||
      (prev.flight.status === 'flying' && live.flight.status === 'landed') || prev.flight.body !== live.flight.body) {
      pause()
      if (spent) notify('Stage empty · time paused')
    }
  }
  if (prev && prev.outcome !== live.outcome) {
    if (live.outcome === 'success') notify(`Mission complete · ${live.mission.name}`)
    if (live.outcome === 'failed') notify(live.flight.events.at(-1)?.text ?? 'Vehicle lost', true)
  }
  lockControls()
}

function clearPreview() {
  if (!prediction) return
  prediction = undefined
  display(live)
  instruments(live, catalog)
  lockControls()
}

function tab(name: string) {
  if (name !== 'plan') clearPreview()
  const rail = document.querySelector('aside')!
  for (const node of document.querySelectorAll<HTMLButtonElement>('[data-tab]')) {
    node.setAttribute('aria-pressed', String(name === node.dataset.tab))
    el(node.dataset.tab!).hidden = name !== node.dataset.tab
  }
  activeTab = name
  if (name === 'ops' || name === 'fleet') lockControls()
  if (name === 'systems') systems(live, catalog)
  if (name === 'plan') {
    pause()
    if (live.flight.status !== 'pad' && select('maneuver').value === 'ascent') {
      select('maneuver').value = live.flight.status === 'flying' ? 'burn' : 'advance'
      planFields(live)
    }
    updateBudget(live)
  }
  if (name === 'log') showLog(true)
  if (rail.scrollTop > el('goals').parentElement!.offsetHeight) rail.scrollTop = el('goals').parentElement!.offsetHeight
}

// One active write per run. A rejected revision invalidates every queued input
// based on it; never replay commands over another pilot's trajectory.
function send(actions: Action[]) {
  if (watching || prediction || busy || live.outcome === 'failed') return Promise.resolve()
  const token = generation
  queued++
  pending = pending.then(async () => {
    if (token !== generation || live.outcome === 'failed') return
    const { id, revision } = live
    const next = await api<View>('fly', { id, revision, actions })
    draw(next)
  }).catch((error: Error) => {
    generation++
    pause()
    if (error instanceof HttpError && error.status === 409 && !busy) {
      void openRun(live.id, true).then(() => notify('Run changed externally. Switched to watch mode.'))
    } else notify(error.message, true)
  }).finally(() => {
    queued--
    if (!queued) controls(live)
  })
  return pending
}

function pause() {
  window.clearTimeout(tickTimer)
  playing = false
  playbackSession++
  button('play').innerHTML = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M7 5v14l12-7z"/></svg>'
  button('play').title = 'Play (Space)'
  button('play').setAttribute('aria-label', 'Play')
  lockControls()
}

async function tick() {
  if (!playing) return
  const now = performance.now(), session = playbackSession
  const seconds = Math.min(.5, (now - lastTick) / 1000) * +select('warp').value
  lastTick = now
  if (seconds >= .001) await send([{ op: 'advance', seconds }])
  if (playing && session === playbackSession) tickTimer = window.setTimeout(tick, Math.max(0, 200 - (performance.now() - now)))
}

function play() {
  if (playing || button('play').disabled) return
  playing = true
  button('play').innerHTML = '<svg viewBox="0 0 24 24"><path stroke-width="4" d="M8 6v12m8-12v12"/></svg>'
  button('play').title = 'Pause (Space)'
  button('play').setAttribute('aria-label', 'Pause')
  lastTick = performance.now()
  tickTimer = window.setTimeout(tick, 200)
  lockControls()
}

async function preview() {
  pause()
  busy = true
  const maneuver = select('maneuver').value
  lockControls()
  text('preview', 'Calculating…')
  try {
    await pending
    const { id, revision } = live
    let actions: Action[]
    if (maneuver === 'transfer' || maneuver === 'rendezvous') {
      const request = maneuver === 'transfer' ? { target: select('body-target').value, periapsis: input('approach').valueAsNumber * 1000 }
        : live.universe?.target ? {} : { seconds: input('intercept').valueAsNumber }
      actions = (await api<{ actions: Action[] }>(maneuver, { id, revision, ...request })).actions
    } else if (maneuver === 'program') {
      actions = JSON.parse(el<HTMLTextAreaElement>('program').value)
      if (!Array.isArray(actions) || !actions.length) throw new Error('Provide a JSON array of 1–32 flight actions.')
    } else actions = [planAction()]
    const view = await api<View>('fly', { id, revision, preview: true, actions })
    prediction = actions
    forecast(live, view, catalog)
    const node = actions[0]
    if (maneuver === 'transfer' && node.op === 'burn') {
      const detail = document.createElement('p')
      detail.textContent = `Wait ${clock(node.delay!)} · burn ${node.prograde.toFixed(2)} m/s prograde · coast to ${catalog.bodies[view.flight.body].name}.`
      el('forecast').prepend(detail)
    }
    if (actions.length > 1) {
      const details = document.createElement('details')
      details.innerHTML = `<summary>Flight program · ${actions.length} actions</summary><pre>${escape(JSON.stringify(actions, null, 2))}</pre>`
      el('forecast').append(details)
    }
    display(view)
    instruments(view, catalog)
  } catch (error) {
    notify((error as Error).message, true)
  } finally {
    busy = false
    text('preview', 'Preview maneuver')
    lockControls()
  }
}

let logRequest = 0, logTime = -Infinity
function showLog(force = false) {
  text('calls', `${live.calls} calls · r${live.revision}`)
  const download = el<HTMLAnchorElement>('export')
  download.href = `/api/report?id=${live.id}`
  download.download = `farpoint-${live.id}.json`
  const events = live.flight.events
  el('events').innerHTML = events.slice().reverse().map(e => `<li><small>T+${clock(e.t)}</small>${escape(e.text)}</li>`).join('')
  if (playing && !force && performance.now() - logTime < 1500) return
  const request = ++logRequest
  logTime = performance.now()
  type Note = { actor: string; revision: number; message: string }
  api<{ entries: Entry[]; notes: Note[] }>(`log?id=${live.id}`).then(({ entries, notes }) => {
    if (request !== logRequest || activeTab !== 'log') return
    el('comms').hidden = !notes.length
    el('notes').innerHTML = notes.reverse().map(n => `<li><small>r${n.revision} · ${escape(n.actor)}</small>${escape(n.message)}</li>`).join('')
    const expanded = new Set(Array.from(el('history').querySelectorAll('details[open]'), node => node.id))
    el('history').innerHTML = entries.reverse().map(entry => {
      const { actor, actions, t, altitude, speed: velocity, revision } = entry
      const details = escape(JSON.stringify(actions, null, 2))
      const summary = actions.length ? actions.map(a => a.op).join(' · ') : 'Initial state'
      return `<li><small>r${revision} · ${escape(actor)} · T+${clock(t)}</small>
        <details id="cmd-${revision}" ${expanded.has(`cmd-${revision}`) ? 'open' : ''}><summary>${escape(summary)}</summary>
        <p>${distance(altitude)} · ${speed(velocity)}</p><pre>${details}</pre></details></li>`
    }).join('')
  }).catch((error: Error) => { if (request === logRequest) text('history', error.message) })
}

async function report() {
  pause()
  await pending
  dialog('report').showModal()
  text('report-data', 'Loading run data…')
  try {
    const r = await api<Report>(`report?id=${live.id}`)
    const overview = list([['Run', r.id], ['Revision', String(r.revision)], ['Seed', String(r.seed)],
      ['Outcome', `${r.outcome} · ${r.score}/100`], ['Guidance', r.assists ? 'Allowed' : 'Disabled'],
      ['Mission time', clock(r.seconds)], ['Δv spent', speed(r.deltaVSpent)], ['Δv remaining', speed(r.deltaVRemaining)]])
    const x = live.frontier
    const resources = x ? `<h2>Frontier systems</h2>${list([['Cost', `${integer(x.cost)} credits`], ['Science', String(x.power.science)],
      ['Time in shadow', clock(x.power.eclipseSeconds)], ['Brownouts', String(x.power.brownouts)], ['Probes deployed', String(x.fleet.deployed)],
      ['Propellant transferred', `${integer(x.fleet.transferred)} kg`]])}` : ''
    const actors = r.participants.map(p => `<h2>${escape(p.actor)}</h2>${list([['Batches', integer(p.batches)], ['Actions', integer(p.actions)], ['Guided maneuvers', integer(p.guided)]])}`)
    const tools = r.tools.map(t => `<div><h2>${escape(t.actor)} · ${escape(t.tool)}</h2><p>${integer(t.requests)} requests · ${integer(t.errors)} errors · ${integer(t.elapsedMs)} ms</p></div>`)
    const u = live.universe
    const fleet = u ? `<h2>Space program</h2>${list([['Launches',String(u.launches)],['Vessels',String(u.ships.length)],['Lost ships',String(u.losses.length)],['Captures',String(u.captures)],['Transfers',String(u.exchanged)],['Repairs',String(u.repairs)],['Station time',clock(u.stationSeconds)]])}` : ''
    el('report-data').innerHTML = overview + fleet + resources + actors.join('') + (tools.length ? `<h2>MCP activity</h2>${tools.join('')}` : '')
  } catch (error) {
    text('report-data', (error as Error).message)
  }
}

async function watch() {
  const id = live.id, token = generation
  if (!watching || busy) return
  try {
    const next = await api<typeof live>(`view?id=${id}`)
    if (token === generation && watching &&
        (next.revision !== live.revision || next.trial?.attemptsLeft !== live.trial?.attemptsLeft)) draw(next)
    else if (token === generation && activeTab === 'log') showLog()
  } catch (error) {
    if (token === generation) notify((error as Error).message, true)
  } finally {
    if (token === generation && watching) watchTimer = window.setTimeout(watch, 1200)
  }
}

async function changeRun(request: () => Promise<View>, follow = false) {
  if (busy) return
  pause()
  clearPreview()
  busy = true
  lockControls()
  window.clearTimeout(watchTimer)
  await pending
  generation++
  try {
    const next = await request()
    watching = follow
    modal()?.close()
    activeTab = 'pilot'
    draw(next, true)
    tab('pilot')
    setCamera('flight')
    scene.reset()
    window.scrollTo(0, 0)
  } catch (error) {
    notify((error as Error).message, true)
  } finally {
    busy = false
    lockControls()
    if (watching) watchTimer = window.setTimeout(watch, 1200)
  }
}

function openRun(id: string, follow = false) {
  return changeRun(() => api<View>(`view?id=${encodeURIComponent(id)}`), follow)
}

async function listRuns() {
  button('refresh').disabled = true
  text('run-list', 'Loading runs…')
  try {
    const { runs } = await api<{ runs: SavedRun[] }>('runs')
    el('run-list').innerHTML = runs.map(r => `<div class="row" data-run="${escape(r.id)}">
      <div class="grow"><b>${escape(r.name)}${r.id === live.id ? ' · current' : ''}</b>
      <small>${escape(r.id)} · r${r.revision}</small><small>${escape(r.actor)} · ${escape(r.outcome)} · ${r.score}/100</small></div>
      <button class="small" data-load>Load</button><button class="small" data-watch>Watch</button></div>`).join('')
  } catch (error) {
    text('run-list', (error as Error).message)
  } finally {
    button('refresh').disabled = false
  }
}

async function manageRuns() {
  pause()
  await pending
  input('revision').max = String(live.revision)
  input('revision').value = String(live.revision)
  dialog('runs').showModal()
  dialog('runs').scrollTop = 0
  await listRuns()
}

function setup() {
  const configure = workshop(catalog, (scenario, design, assists, seed, frontier, payloads) => {
    void changeRun(() => api<View>('new', { scenario, design, assists, seed, frontier, payloads }))
  })
  for (const close of document.querySelectorAll<HTMLButtonElement>('[data-close]')) close.onclick = () => close.closest('dialog')!.close()
  for (const popup of document.querySelectorAll('dialog')) popup.onclose = () => popup.querySelector('.dialog-error')?.remove()
  button('help').onclick = () => { pause(); dialog('guide').showModal() }
  button('new-open').onclick = () => { pause(); configure(live.mission.id) }
  button('runs-open').onclick = button('fork').onclick = manageRuns
  button('refresh').onclick = listRuns
  button('report-open').onclick = report
  el('branch').onsubmit = e => {
    e.preventDefault()
    const id = live.id, revision = input('revision').valueAsNumber
    void changeRun(() => api<View>('fork', { id, revision }))
  }
  el('run-list').onclick = e => {
    const target = (e.target as Element).closest('button')
    if (target) void openRun(target.closest<HTMLElement>('[data-run]')!.dataset.run!, target.hasAttribute('data-watch'))
  }
  button('leave-state').onclick = () => {
    if (prediction) clearPreview()
    else void openRun(live.id)
  }
  button('flight').onclick = () => setCamera('flight')
  button('map').onclick = () => setCamera('map')
  button('atlas').onclick = () => setCamera('atlas')
  button('reset').onclick = () => camera === 'atlas' ? atlas.reset() : scene.reset()
  button('play').onclick = () => playing ? pause() : play()
  button('step').onclick = () => send([{ op: 'advance', seconds: 1 }])
  select('warp').onchange = () => { lastTick = performance.now() }
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause() })
  button('objective').onclick = () => {
    el('brief').hidden = !el('brief').hidden
    button('objective').setAttribute('aria-expanded', String(!el('brief').hidden))
  }
  for (const node of document.querySelectorAll<HTMLButtonElement>('[data-tab]')) node.onclick = () => tab(node.dataset.tab!)
  button('launch').onclick = () => {
    select('warp').value = '1'
    void send([{ op: 'control', throttle: 1 }, { op: 'advance', seconds: .1 }])
    play()
  }
  button('guided').onclick = () => {
    tab('plan')
    select('maneuver').value = guidance(live, catalog)!
    planFields(live)
  }
  function power(value: number) {
    throttle(value)
    void send([{ op: 'control', throttle: value / 100 }])
  }
  button('idle').onclick = () => power(0)
  button('max').onclick = () => power(100)
  input('throttle').oninput = () => throttle(input('throttle').valueAsNumber)
  input('throttle').onchange = () => power(input('throttle').valueAsNumber)
  select('mode').onchange = () => {
    const mode = select('mode').value as Mode
    el('angles').hidden = mode !== 'pitch'
    void send([{ op: 'control', mode }])
  }
  for (const id of ['pitch', 'heading'] as const) input(id).onchange = () => {
    if (input(id).reportValidity()) void send([{ op: 'control', mode: 'pitch', [id]: input(id).valueAsNumber }])
    else input(id).value = String(live.flight.controls[id])
  }
  button('stage').onclick = () => {
    const s = live.flight.stages[0]
    if (s.fuel > 0) {
      pause()
      text('stage-warning', `You will discard ${integer(s.fuel)} kg of propellant. ${live.flight.stages.length === 1 ? 'Only the capsule will remain.' : 'The next engine will use your current throttle.'}`)
      dialog('confirm-stage').showModal()
    } else void send([{ op: 'stage' }])
  }
  button('separate').onclick = () => { dialog('confirm-stage').close(); void send([{ op: 'stage' }]) }
  for (const op of ['chute', 'sample', 'transmit', 'dock'] as const) button(op).onclick = () => send([{ op: op === 'dock' && live.docked ? 'undock' : op }])
  select('maneuver').onchange = () => planFields(live)
  el('plan-fields').oninput = () => updateBudget(live)
  el('plan-fields').onclick = e => {
    const node = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-delay]')
    if (node) input('delay').value = node.value
    if ((e.target as HTMLElement).id === 'suggest') suggestTransfer(live, catalog)
  }
  el('planner').onsubmit = e => { e.preventDefault(); void preview() }
  button('edit-plan').onclick = clearPreview
  button('execute').onclick = () => {
    const actions = prediction!
    clearPreview()
    tab('pilot')
    void send(actions)
  }
  window.addEventListener('keydown', e => {
    if (modal() || e.ctrlKey || e.metaKey || e.altKey || (e.target as Element).matches('input, select, textarea')) return
    const key = e.key.toLowerCase()
    if (key === ' ' && (e.target as Element).closest('button')?.matches(':focus-visible')) return
    if (e.repeat && !'wasd'.includes(key)) return
    if (key === 'm') setCamera(camera === 'map' ? 'flight' : 'map')
    else if (key === 'g') setCamera(camera === 'atlas' ? 'flight' : 'atlas')
    else if (key === '?') button('help').click()
    else if (key === ' ') { e.preventDefault(); button('play').click() }
    else if (key === 'x') button('idle').click()
    else if (key === 'z') button('max').click()
    else if (['w', 'a', 's', 'd'].includes(key) && !el<HTMLFieldSetElement>('manual').disabled) {
      const pitch = key === 'w' || key === 's'
      const node = input(pitch ? 'pitch' : 'heading')
      const value = node.valueAsNumber + (key === 'w' || key === 'd' ? 5 : -5)
      node.value = String(pitch ? Math.max(-90, Math.min(90, value)) : (value + 360) % 360)
      node.dispatchEvent(new Event('change'))
    }
  })
}

async function start() {
  lockControls()
  const params = new URLSearchParams(location.search)
  const saved = localStorage.getItem(runKey)
  const id = params.get('watch') || params.get('run') || saved?.replace(/^watch:/, '')
  watching = !!params.get('watch') || (!params.get('run') && !!saved?.startsWith('watch:'))
  catalog = await api<Catalog>('catalog')
  let initial: View | undefined
  if (id) {
    try {
      initial = await api<View>(`view?id=${encodeURIComponent(id)}`)
    } catch (error) {
      if (!(error instanceof HttpError) || ![400, 404].includes(error.status)) throw error
    }
  }
  if (!initial) {
    watching = false
    initial = await api<View>('new', { scenario: 'orbit' })
  }
  setup()
  draw(initial, true)
  if (watching) watchTimer = window.setTimeout(watch, 1200)
}

start().catch((error: Error) => {
  const node = el('notice')
  node.textContent = error.message
  const retry = document.createElement('button')
  retry.textContent = 'Retry'
  retry.onclick = () => location.reload()
  node.append(retry)
})
