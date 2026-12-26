import { createFlight, mass, telemetry } from '../sim/flight.ts'
import { vehicleCost } from '../sim/contracts.ts'
import { clamp } from '../sim/math.ts'
import { properties, type Rig } from '../sim/rig.ts'
import { equipment, type Build, type ModuleKind } from '../sim/program.ts'
import type { Catalog, Design, Flight, Scenario, Vec } from '../sim/types.ts'
import { button, dialog, el, escape, input, integer, list, select, text } from './ui-instruments.ts'
import { blueprint, partName } from './yard-blueprint.ts'

type Slot = { preset: string; design: Design }
type Part = Rig['parts'][number]
const vector = (at: Vec) => at.map(n => +n.toFixed(2)).join(' / ') + ' m'

export function shipyard(catalog: Catalog, load: (design: Design) => void, update: () => void) {
  const form = el<HTMLFormElement>('configuration'), custom = el('custom'), assembly = el('assembly')
  const setup = document.createElement('div'), plan = document.createElement('section'), tools = document.createElement('fieldset')
  setup.className = 'yard-setup'; plan.className = 'yard-plan'; tools.className = 'yard-tools'
  while (form.firstElementChild !== custom) setup.append(form.firstElementChild!)
  form.prepend(setup, plan)
  const chooser = select('design').closest('.row')!
  chooser.insertAdjacentHTML('beforebegin', `<fieldset id="yard-bay">
    <div class="row"><label class="grow">Editing spacecraft<select id="yard-slot"></select></label><button type="button" id="yard-unload">Unload</button></div>
    <div class="row"><label class="grow">Carried vehicle<select id="yard-cargo"></select></label><button type="button" id="yard-load">+ Load</button></div>
    <small id="yard-link"></small>
  </fieldset>`)
  plan.innerHTML = `<div class="yard-board">
    <div class="row"><strong class="kicker">Assembly</strong><div class="yard-views" role="group" aria-label="Blueprint projection">
      <button type="button" data-view="front" aria-pressed="true">Front</button><button type="button" data-view="side" aria-pressed="false">Side</button><button type="button" data-view="plan" aria-pressed="false">Top</button>
    </div></div>
    <svg id="yard-plot" viewBox="0 0 392 290" role="img" aria-label="Assembly in metres. Select a part to move it, or use the mounted part list."></svg>
    <div class="yard-centers"><span>CM · Mass</span><output id="yard-cm"></output><span>CP · Pressure</span><output id="yard-cp"></output></div>
    <div class="row"><label class="grow">Mounted part<select id="yard-part"></select></label><button type="button" id="yard-reset"></button></div>
    <div class="yard-axes">${['X','Y','Z'].map(axis => `<label>${axis} (m)<input type="number" required step="any" aria-label="Mount ${axis} in metres"></label>`).join('')}</div>
    <small id="yard-note"></small>
  </div>`
  tools.innerHTML = `<div class="row"><label class="grow">Equipment<select id="yard-kind">${Object.entries(equipment).map(([kind, item]) => `<option value="${kind}">${escape(item.name)} · ${item.mass} kg</option>`).join('')}</select></label><button type="button" id="yard-add">+ Fit</button></div>
    <small id="yard-kit"></small>
    <div class="row"><h2>Manifest</h2><button type="button" class="small" id="yard-crew-add">+ Crew</button></div>
    <div id="yard-crew"></div>
    <div class="pair"><label>Supplies (kg)<input id="yard-supplies" type="number" min="0" step="any" required></label><label>Spares (5 kg each)<input id="yard-spares" type="number" min="0" max="20" required></label></div>
    <small id="yard-capacity"></small>`
  custom.prepend(tools)
  const bay = el<HTMLFieldSetElement>('yard-bay'), slots = select('yard-slot'), cargo = select('yard-cargo')
  const installed = select('yard-part'), kind = select('yard-kind'), crew = el('yard-crew')
  const board = plan.querySelector<HTMLElement>('.yard-board')!
  const axes = [...plan.querySelectorAll<HTMLInputElement>('.yard-axes input')]
  const supplies = input('yard-supplies'), spares = input('yard-spares')
  cargo.innerHTML = Object.entries(catalog.designs).map(([key, d]) => `<option value="${escape(key)}">${escape(d.name)} · ${d.build?.modules?.filter(m => m.kind === 'port').length ?? 0} ports</option>`).join('')
  let ships: Slot[] = [], active = 0, override = false, selected = '', parts: Part[] = []
  let modules: NonNullable<Build['modules']>, mounts: NonNullable<Build['mounts']>
  let issue = '', slotOptions = '', partOptions = ''
  custom.addEventListener('input', e => {
    if (active && e.target !== kind) override = true
  })
  custom.addEventListener('click', e => {
    if (active && (e.target as Element).closest('button')) override = true
  }, true)
  function pick(id: string) {
    if (id === selected) return
    for (const axis of axes) axis.disabled = true
    selected = id
    update()
  }
  const plot = blueprint(plan.querySelector('svg')!, pick, move)
  for (const view of plan.querySelectorAll<HTMLButtonElement>('[data-view]')) view.onclick = () => {
    for (const b of plan.querySelectorAll('button[data-view]')) b.setAttribute('aria-pressed', String(b === view))
    plot.project(view.dataset.view as 'front' | 'side' | 'plan')
  }
  function crewRow(name: string) {
    const row = document.createElement('div')
    row.className = 'row'
    row.innerHTML = `<input class="grow" required maxlength="32" pattern=".*\\S.*" placeholder="Crew name" aria-label="Crew name"><button type="button" class="small">Remove</button>`
    const field = row.querySelector('input')!
    field.value = name
    row.querySelector('button')!.onclick = () => { row.remove(); update() }
    crew.append(row)
    return field
  }
  button('yard-crew-add').onclick = () => { crewRow('').focus(); update() }
  function edit(index: number) {
    active = index
    button('yard-unload').disabled = active === 0
    const { preset, design } = ships[index], build = design.build
    select('design').value = preset
    modules = build?.modules ?? []; mounts = build?.mounts ?? []
    crew.replaceChildren()
    for (const name of build?.crew ?? []) crewRow(name)
    supplies.value = String(build?.supplies ?? 0); spares.value = String(build?.spares ?? 0)
    selected = ''; parts = []
    for (const input of axes) input.disabled = true
    load(design)
    slots.value = String(active)
  }
  function preset(key: string): Slot {
    return {preset: key, design: structuredClone(catalog.designs[key])}
  }
  slots.onchange = () => {
    if (!form.reportValidity()) { slots.value = String(active); return }
    edit(+slots.value)
  }
  button('yard-load').onclick = () => {
    if (!form.reportValidity()) return
    ships.push(preset(cargo.value)); override = true
    edit(ships.length - 1)
  }
  button('yard-unload').onclick = () => {
    ships.splice(active, 1); override = true
    edit(0)
  }
  installed.onchange = () => pick(installed.value)
  function move(at: Vec) {
    // Auto-stacked parts on a very long vehicle can be outside the mount box.
    for (let i=0;i<3;i++) at[i] = clamp(at[i], -50, 50)
    if (active) override = true
    const [type, stage, index] = selected.split(':')
    if (type === 'module') modules[+stage].at = at
    else {
      const mount = mounts.find(m => m.stage === +stage && m.kind === type && m.index === +index)
      if (mount) mount.at = at
      else if (mounts.length < 96) mounts.push({ stage: +stage, kind: type as 'engine' | 'tank', index: +index, at })
    }
    update()
  }
  axes.forEach((field, i) => {
    field.oninput = e => {
      e.stopPropagation()
      if (!axes.every(a => a.validity.valid)) return
      const at: Vec = [...parts.find(p => p.id === selected)!.at]
      at[i] = clamp(field.valueAsNumber, -50, 50)
      if (field.valueAsNumber !== at[i]) field.value = String(at[i])
      move(at)
    }
  })
  button('yard-reset').onclick = () => {
    if (active) override = true
    const [type, stage, index] = selected.split(':')
    if (type === 'module') { modules.splice(+stage, 1); selected = '' }
    else mounts = mounts.filter(m => m.stage !== +stage || m.kind !== type || m.index !== +index)
    for (const a of axes) a.disabled = true
    update()
  }
  button('yard-add').onclick = () => {
    const k = kind.value as ModuleKind, n = modules.filter(m => m.kind === k).length
    const base = Math.min(0, ...parts.filter(p => !p.id.startsWith('module:')).map(p => p.at[2] - p.height/2))
    let at: Vec
    if (k === 'port') at = [0, 0, 1.75 + n * .5]
    else if (k === 'wheels' || k === 'wing') at = [0, 0, Math.max(-50, base + (k === 'wing' ? 1.2 : .18))]
    else {
      const side = modules.filter(m => !['port','wing','wheels'].includes(m.kind)).length
      at = [[2,-2,0,0][side%4], [0,0,2,-2][side%4], -Math.floor(side/4)*1.3]
    }
    selected = `module:${modules.length}`
    modules.push({ kind: k, at })
    update()
  }

  // Mount IDs refer to firing order, not the ordinal position of the editor row.
  function remapStage(from: number, to: number | null) {
    if (to === null) mounts = mounts.filter(m => m.stage !== from)
    for (const m of mounts) {
      if (to === null) { if (m.stage > from) m.stage-- }
      else if (m.stage === from) m.stage = to
      else if (m.stage === to) m.stage = from
    }
    selected = ''
    for (const axis of axes) axis.disabled = true
  }
  function preview(flight: Flight) {
    parts = flight.rig!.parts
    const part = parts.find(p => p.id === selected) ?? parts[0]
    selected = part.id
    const options = parts.map(p => `<option value="${escape(p.id)}">${escape(partName(p))} · ${integer(p.mass)} kg${p.kind === 'tank' ? ' dry' : ''}</option>`).join('')
    if (options !== partOptions) installed.innerHTML = partOptions = options
    installed.value = part.id
    const module = part.id.startsWith('module:'), mounted = mounts.some(m => `${m.kind}:${m.stage}:${m.index}` === part.id)
    const full = !module && !mounted && mounts.length >= 96
    text('yard-reset', module ? 'Remove' : 'Recenter')
    button('yard-reset').disabled = !module && !mounted
    axes.forEach((field, i) => {
      field.disabled = full
      if (field !== document.activeElement) field.value = String(+part.at[i].toFixed(5))
      field.min = String(Math.min(-50, +part.at[i].toFixed(5)))
      field.max = String(Math.max(50, +part.at[i].toFixed(5)))
    })
    const { center, pressure } = properties(flight)
    text('yard-cm', vector(center)); text('yard-cp', vector(pressure))
    text('yard-note', full ? '96 mount overrides in use. Recenter another part first.' :
      `Ø ${(2*part.radius).toFixed(2)} × ${part.height.toFixed(2)} m · Drag to move · 0.1 m snap · ±50 m from capsule, +Z nose.`)
    plot.show(flight, selected, center, pressure)
  }
  return {
    configure(s: Scenario) {
      const program = !!s.program
      dialog('workshop').classList.toggle('has-yard', program)
      tools.hidden = tools.disabled = bay.hidden = bay.disabled = plan.hidden = !program
      if (program) {
        plan.append(assembly)
        override = false
        ships = [s.design, ...s.payloads ?? []].map(preset)
        cargo.value = Object.hasOwn(catalog.designs, 'lander') ? 'lander' : s.design
        edit(0)
      } else {
        for (const field of [...axes, installed]) field.disabled = true
        custom.after(assembly)
      }
    },
    usePreset(key: string) {
      ships[active] = preset(key)
      if (active) override = true
      edit(active)
    },
    remapStage,
    pause() {
      // Do not let stale drag targets modify a draft after changing its stack.
      board.inert = axes.every(a => a.validity.valid)
      button('yard-add').disabled = button('yard-crew-add').disabled = true
    },
    summarize(design: Design, scenario: Scenario) {
      board.inert = false
      mounts = mounts.filter(m => m.index < design.stages[m.stage][m.kind === 'tank' ? 'tanks' : 'engines'])
      const names = Array.from(crew.querySelectorAll('input'), field => field.value.trim())
      design.build = { modules, mounts, crew: names, supplies: supplies.valueAsNumber, spares: spares.valueAsNumber }
      ships[active].design = design
      const seats = 2 + 4 * modules.filter(m => m.kind === 'cabin').length, capacity = 500 + 375 * (seats - 2)
      button('yard-crew-add').disabled = names.length >= seats
      button('yard-add').disabled = modules.length >= 32
      const item = equipment[kind.value as ModuleKind]
      text('yard-kit', `${integer(item.price)} credits · ${modules.length} / 32 installed · stays with capsule`)
      text('yard-capacity', `${names.length} / ${seats} seats · ${integer(capacity)} kg storage` + (names.length ? ` · ${(supplies.valueAsNumber/names.length).toFixed(1)} crewed days` : ' · uncrewed'))
      const choices = ships.map(({design:d}, i) => `<option value="${i}">${i ? 'Payload '+i : 'Carrier'} · ${escape(d.name)}</option>`).join('')
      if (choices !== slotOptions) { slots.innerHTML = slotOptions = choices; slots.value = String(active) }
      installed.disabled = false
      button('yard-load').disabled = ships.length >= 5
      let cost = 0, carried = 0
      const roster = new Set<string>()
      issue = ''
      const root = createFlight(ships[0].design)
      let edited = root
      for (const [index, { design:d }] of ships.entries()) {
        const build = d.build, gear = build?.modules ?? [], ports = gear.filter(m => m.kind === 'port').length
        const cabins = gear.filter(m => m.kind === 'cabin').length
        if (!index) text('yard-link', `${ships.length-1} / 4 loaded · ${ports} carrier ports · one port needed on each end.`)
        if (ports < (index ? 1 : ships.length-1)) issue ||= `${d.name} needs ${index ? 'a coupler' : 'one coupler per payload'}. Fit a Universal coupler or unload a payload.`
        if ((build?.crew?.length ?? 0) > 2 + 4*cabins) issue ||= `${d.name}: fit a habitat for more seats.`
        if ((build?.supplies ?? 0) > 500 + 1500*cabins) issue ||= `${d.name}: reduce supplies or fit a habitat.`
        for (const name of build?.crew ?? []) {
          if (roster.has(name)) issue ||= `Duplicate crew member: ${name}. Use a unique name on every spacecraft.`
          roster.add(name)
        }
        if (index) {
          const f = createFlight({...d, build: build ?? {}})
          carried += mass(f)
          if (active === index) edited = f
        }
        cost += vehicleCost(d)
      }
      root.rig!.attached = carried
      preview(edited)
      const bounds = design.stages.map(() => ({base:Infinity, nose:-Infinity}))
      for (const p of parts) if (p.stage !== undefined) {
        const range = bounds[p.stage]
        range.base = Math.min(range.base, p.at[2] - p.height/2)
        range.nose = Math.max(range.nose, p.at[2] + p.height/2)
      }
      const cards = el('stack').children
      for (const [index, {base,nose}] of bounds.entries()) {
        cards[index].querySelector('small')!.append(` · Z ${base.toFixed(1)} to ${nose.toFixed(1)} m`)
      }
      const t = telemetry(root), budget = scenario.budget
      assembly.innerHTML = `<div class="kicker">Launch stack · ${ships.length} craft</div>` + list([
        ['Full mass', `${integer(t.mass)} kg`], ['Haven pad TWR', t.twr.toFixed(2)], ['Full vacuum Δv', `${integer(t.deltaV)} m/s`],
        ['Cost (credits)', `${integer(cost)}${budget ? ` / ${integer(budget)}` : ''}`],
      ]) + (active ? `<p>Payload ${active} alone · ${integer(mass(edited))} kg · ${integer(telemetry(edited).deltaV)} m/s</p>` : '')
        + (budget && cost > budget ? '<p class="warning">Over the contract budget.</p>' : '')
        + (t.twr <= 1 ? '<p class="warning">Not enough thrust for a Haven launch.</p>' : '')
        + (issue ? `<p class="warning" role="alert">${escape(issue)}</p>` : '')
    },
    request() {
      if (issue) { assembly.scrollIntoView({block:'center'}); return }
      return { design: ships[0].design, payloads: override ? ships.slice(1).map(slot => slot.design) : undefined }
    },
  }
}
