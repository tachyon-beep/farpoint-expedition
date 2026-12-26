import { createFlight, telemetry } from '../sim/flight.ts'
import { vehicleCost } from '../sim/contracts.ts'
import type { Catalog, Design, StageSpec } from '../sim/types.ts'
import { button, dialog, el, escape, input, integer, list, select, text } from './ui-instruments.ts'
import { shipyard } from './yard.ts'

export function workshop(catalog: Catalog, start: (scenario: string, design: Design, assists: boolean, seed: number, frontier: boolean, payloads?: Design[]) => void) {
  const form = el<HTMLFormElement>('configuration')
  const scenario = select('scenario'), preset = select('design'), custom = el<HTMLFieldSetElement>('custom'), stack = el('stack')
  const options = (values: Record<string, { name: string }>) => Object.entries(values).map(([id, value]) => `<option value="${escape(id)}">${escape(value.name)}</option>`).join('')
  scenario.innerHTML = ['Classic', 'Frontier', 'Program'].map((label,i) => `<optgroup label="${label}">${catalog.scenarios.filter(s => (s.program ? 2 : Number(!!s.frontier)) === i)
    .map(s => `<option value="${escape(s.id)}">${escape(s.name)} · ${escape(s.start)}</option>`).join('')}</optgroup>`).join('')
  const contract = () => catalog.scenarios.find(s => s.id === scenario.value)!
  const basic = options(Object.fromEntries(Object.entries(catalog.designs).filter(([,d]) => !d.build)))
  const all = options(catalog.designs)
  const yard = shipyard(catalog, load, summary)
  const engineOptions = options(catalog.engines), tankOptions = options(catalog.tanks)

  function stageEditor(spec: StageSpec) {
    const card = document.createElement('section')
    card.className = 'part'
    card.innerHTML = `<div class="row"><b class="grow"></b><button type="button" class="small" data-move="-1" aria-label="Fire earlier">↑</button><button type="button" class="small" data-move="1" aria-label="Fire later">↓</button><button type="button" class="small" data-remove>Remove</button></div>
      <div class="pair"><label>Engine<select name="engine">${engineOptions}</select></label><label>Count<input type="number" min="1" max="8" name="engines" required></label></div>
      <div class="pair"><label>Tank<select name="tank">${tankOptions}</select></label><label>Count<input type="number" min="1" max="12" name="tanks" required></label></div><small></small>`
    for (const key of ['engine','engines','tank','tanks'] as const) card.querySelector<HTMLInputElement | HTMLSelectElement>(`[name=${key}]`)!.value = String(spec[key])
    return card
  }

  function design(): Design {
    if (custom.disabled) return catalog.designs[preset.value]
    const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement
    const stages = Array.from(stack.children, node => {
      const value = (name: string) => node.querySelector<HTMLInputElement | HTMLSelectElement>(`[name=${name}]`)!.value
      return { engine: value('engine'), engines: +value('engines'), tank: value('tank'), tanks: +value('tanks') }
    })
    return { name: field('name').value.trim(), payload: field('payload').valueAsNumber, chutes: field('chutes').valueAsNumber,
      shield: field('shield').checked, legs: field('legs').checked, stages }
  }

  function summary() {
    const cards = stack.children
    button('add-stage').disabled = cards.length >= 8
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i]
      card.querySelector('b')!.textContent = `Stage ${i+1}`
      card.querySelector<HTMLButtonElement>('[data-move="-1"]')!.disabled = i === 0
      card.querySelector<HTMLButtonElement>('[data-move="1"]')!.disabled = i === cards.length - 1
      card.querySelector<HTMLButtonElement>('[data-remove]')!.disabled = cards.length === 1
    }
    if (!form.checkValidity()) {
      if (contract().program) yard.pause()
      text('assembly', 'Complete the highlighted fields to calculate vehicle performance.')
      return
    }
    const draft = design()
    if (!custom.disabled) draft.stages.forEach((s, i) => {
      const e = catalog.engines[s.engine]
      cards[i].querySelector('small')!.textContent = `${integer(e.thrust*s.engines/1000)} kN vacuum · ${e.isp} s Isp · ${integer(catalog.tanks[s.tank].capacity*s.tanks)} kg fuel`
    })
    if (contract().program) {
      yard.summarize(draft, contract())
      return
    }
    const t = telemetry(createFlight(draft))
    const cost = vehicleCost(draft), budget = contract().budget
    el('assembly').innerHTML = list([['Full mass', `${integer(t.mass)} kg`], ['Haven pad TWR', t.twr.toFixed(2)], ['Full vacuum Δv', `${integer(t.deltaV)} m/s`],
      ['Cost (credits)', `${integer(cost)}${budget ? ` / ${integer(budget)}` : ''}`]])
      + (budget && cost > budget ? '<p class="warning">Over the contract budget.</p>' : '')
      + (t.twr <= 1 ? '<p class="warning">Not enough thrust for a Haven launch.</p>' : '')
  }

  function usePreset() {
    custom.disabled = custom.hidden = true
    stack.replaceChildren()
    text('customize', 'Customize')
    summary()
  }
  function chooseScenario() {
    const selected = contract()
    preset.innerHTML = selected.program ? all : basic
    input('frontier').checked = input('frontier').disabled = !!selected.frontier
    text('scenario-info', selected.brief)
    preset.value = selected.design
    yard.configure(selected)
    if (!selected.program) usePreset()
  }
  scenario.onchange = chooseScenario
  preset.onchange = () => contract().program ? yard.usePreset(preset.value) : usePreset()
  button('customize').onclick = () => {
    if (contract().program) return yard.usePreset(preset.value)
    if (!custom.disabled) return usePreset()
    load(catalog.designs[preset.value])
  }
  function load(base: Design) {
    custom.disabled = custom.hidden = false
    text('customize', contract().program ? 'Reset vehicle' : 'Reset')
    for (const name of ['name', 'payload', 'chutes', 'shield', 'legs'] as const) {
      const control = form.elements.namedItem(name) as HTMLInputElement
      if (control.type === 'checkbox') control.checked = Boolean(base[name])
      else control.value = String(base[name])
    }
    stack.replaceChildren(...base.stages.map(stageEditor))
    summary()
  }
  button('add-stage').onclick = () => {
    const stages = catalog.designs[preset.value].stages
    const next = stageEditor(stages[stages.length - 1])
    stack.append(next)
    summary()
    next.scrollIntoView({ block: 'center' })
  }
  stack.onclick = e => {
    const target = (e.target as Element).closest('button')
    if (!target) return
    const section = target.closest('.part')!
    const index = Array.prototype.indexOf.call(stack.children, section)
    if (contract().program) yard.remapStage(index, target.hasAttribute('data-remove') ? null : index + Number(target.dataset.move))
    if (target.hasAttribute('data-remove')) section.remove()
    else if (target.dataset.move === '1') section.nextElementSibling!.after(section)
    else section.previousElementSibling!.before(section)
    summary()
  }
  form.oninput = e => {
    if (e.target !== scenario && e.target !== preset && e.target !== select('yard-slot') && e.target !== select('yard-part')) summary()
  }
  form.onsubmit = e => {
    e.preventDefault()
    summary()
    const request = contract().program ? yard.request() : { design: design(), payloads: undefined }
    if (request) start(scenario.value, request.design, input('assists').checked, input('seed').valueAsNumber, input('frontier').checked, request.payloads)
  }
  return (id: string) => {
    form.reset()
    scenario.value = id
    chooseScenario()
    dialog('workshop').showModal()
    dialog('workshop').scrollTop = 0
  }
}
