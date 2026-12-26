import type { Action, Catalog, View } from '../sim/types.ts'
import { bodies } from '../sim/orbit.ts'
import { altitudePlan } from '../sim/planning.ts'
import { clock, distance, el, escape, input, integer, list, select, speed, text } from './ui-instruments.ts'

const field = (id: string, label: string, value: number, min: number, max: number) =>
  `<label>${label}<input type="number" id="${id}" value="${value}" min="${min}" max="${max}" step="any" required></label>`
const choice = (id: string, label: string, options: Record<string,string>) =>
  `<label>${label}<select id="${id}">${Object.entries(options).map(([key, name]) => `<option value="${key}">${name}</option>`).join('')}</select></label>`

type Stop = Extract<Action, { op: 'advance' }>['until']
const stopConditions = {
  '': 'Duration only', apoapsis: 'Apoapsis', periapsis: 'Periapsis', soi: 'Gravity change (SOI)', empty: 'Empty stage',
  altitudeAbove: 'Altitude above', altitudeBelow: 'Altitude below', apoapsisAbove: 'Apoapsis above', touchdown: 'Touchdown',
  qAbove: 'Pressure above', qBelow: 'Pressure below', heatAbove: 'Heat above', sunlight: 'In sunlight', eclipse: 'In eclipse',
}
const frontierStops = {
  lowPower: 'Charge ≤20%', charged: 'Fully charged', link: 'Radio linked', blackout: 'No radio link', relay: 'Relay path', radarBelow: 'Radar altitude below',
}

export function resetPlan(v: View) {
  const maneuver = select('maneuver')
  maneuver.querySelector('optgroup')!.disabled = !v.assists
  if (v.flight.status === 'pad') maneuver.value = v.assists ? 'ascent' : 'advance'
  else if (v.station && !v.docked) maneuver.value = 'rendezvous'
  else if (v.assists && ['descent','highlands'].includes(v.mission.id)) maneuver.value = 'land'
  else maneuver.value = v.frontier ? 'advance' : 'burn'
  planFields(v)
}

export function planFields(v: View) {
  const fields = el('plan-fields')
  switch (select('maneuver').value) {
    case 'burn': {
      const component = (id: string, label: string, value = 0) => field(id, `${label} (m/s)`, value, -30000, 30000)
      fields.innerHTML = `<div class="pair">${component('prograde', 'Prograde', 50)}${component('radial', 'Radial')}${component('normal', 'Normal')}${field('burn-power', 'Throttle (%)', 100, .0001, 100)}</div>
        ${field('delay', 'Ignition delay (s)', 0, 0, 5e7)}
        <div class="quick"><button type="button" data-delay="now">Now</button><button type="button" data-delay="toApoapsis">At apoapsis</button><button type="button" data-delay="toPeriapsis">At periapsis</button></div>
        <div class="row"><span class="kicker">Burn / stage Δv</span><output id="budget"></output></div>
        <details id="transfer"><summary>Calculate orbit transfer</summary><div class="row">
        ${field('destination', 'Target altitude (km)', 200, 0, 1e11)}<button type="button" id="suggest">Set burn</button></div>
        <p id="transfer-note">For near-circular parking orbits. Calculates a first burn and estimates the second.</p></details>`
      input('destination').setAttribute('form', 'transfer-only')
      text('plan-help', 'Vacuum flight only. Positive components point along the orbit, outward and along the orbital normal. Negative values reverse direction. Allow time for engine alignment.')
      break
    }
    case 'rendezvous':
      if (v.universe?.target) {
        fields.innerHTML = ''
        text('plan-help', `Match ${v.universe.target} with finite burns and up to 24 phasing orbits. From a pad or airless surface, includes guided ascent. Requires near-circular, aligned orbits. Capture separately.`)
        break
      }
      fields.innerHTML = field('intercept', 'Time to intercept (s)', 60, 20, 350)
      text('plan-help', v.station ? `Approach ${v.station.name} and match velocity with finite burns. Start in vacuum within 10 km. Capture separately.` : 'Select an active probe in Ops or fly a mission with Waystation.')
      break
    case 'program':
      fields.innerHTML = `<label>Actions · JSON array<textarea id="program" rows="9" maxlength="48000" required spellcheck="false">[
  {"op":"advance","seconds":60},
  {"op":"guard","metric":"heat","max":0.8}
]</textarea></label>`
      text('plan-help', 'Paste up to 32 MCP flight actions. Guards stop the sequence and cut throttle. Use at for absolute mission seconds.')
      break
    case 'transfer': {
      const here = bodies[v.flight.body]
      const targets = Object.values(bodies).filter(b => b.id !== here.id && (b.parent === here.id ||
        (b.id === here.parent && b.parent) || (b.parent === here.parent && !b.inclination && !here.inclination)))
      fields.innerHTML = choice('body-target', 'Destination', Object.fromEntries(targets.map(b => [b.id, b.name]))) +
        field('approach', 'Target periapsis (km)', 50, 0, 1e9)
      const target = select('body-target')
      if (here.id === 'haven') target.value = ['vesper','foundry'].includes(v.mission.id) ? 'vesper' : 'lune'
      const setApproach = () => {
        const dest = bodies[target.value]
        if (dest) input('approach').value = String(dest.atmosphere / 1000 + 50)
        else text('plan-help', 'No coplanar transfer targets in this frame. Plan a vector burn instead.')
      }
      target.onchange = setApproach
      text('plan-help', 'Start in a circular equatorial orbit. Search for a burn and coast to the next encounter. Check the predicted periapsis; capture requires a separate burn.')
      setApproach()
      break
    }
    case 'advance': {
      const stops = { ...stopConditions, ...(v.frontier && frontierStops), ...(v.frontier?.site && { overSite: 'Over mission site' }), ...(v.station && { nearTarget: 'Target within range' }) }
      fields.innerHTML = choice('until', 'Stop at', stops) + field('threshold', 'Threshold (km)', 100, 0, 1e11) + field('seconds', 'Maximum duration (s)', 60, .001, 5e7)
      select('until').onchange = () => {
        const key = select('until').value, node = input('threshold')
        const threshold = /Above|Below|nearTarget/.test(key)
        node.parentElement!.hidden = node.disabled = !threshold
        const [unit, value, scale] = key === 'heatAbove' ? ['%', 80, .01] : key.startsWith('q') ? ['kPa', 30, 1000]
          : key === 'nearTarget' || key === 'radarBelow' ? ['m', 10, 1] : ['km', 100, 1000]
        node.parentElement!.firstChild!.textContent = `Threshold (${unit})`
        node.value = String(value)
        node.dataset.scale = String(scale)
      }
      select('until').dispatchEvent(new Event('change'))
      text('plan-help', 'Advance with the current throttle and steering. Stops at the selected event or the time limit, whichever comes first. Cut throttle first to coast.')
      break
    }
    case 'ascent':
      fields.innerHTML = field('target', 'Target orbit altitude (km)', v.flight.body === 'haven' ? 120 : 35, v.flight.body === 'haven' ? 100 : 10, 400) + field('azimuth', 'Launch heading (°)', ['polar','procurement'].includes(v.mission.id) ? 357 : 90, 0, 360)
      text('plan-help', 'Guidance handles liftoff, steering, staging and circularization in one command. Fly east (90°) for an equatorial orbit or north (0°) for a polar orbit.')
      break
    case 'circularize':
      fields.innerHTML = choice('at', 'Burn point', { apoapsis: 'Apoapsis', periapsis: 'Periapsis', now: 'Current position' })
      if (v.telemetry.orbit.apoapsis === null) select('at').value = v.telemetry.orbit.toPeriapsis === null ? 'now' : 'periapsis'
      text('plan-help', 'Coast to an orbital point, then burn to match circular speed. Choose a point above the atmosphere. Guidance can separate empty stages.')
      break
    case 'land':
      fields.innerHTML = ''
      text('plan-help', 'Brake and descend automatically on a body without atmosphere. Check the predicted touchdown and remaining fuel before committing.')
      break
  }
  updateBudget(v)
}

export function suggestTransfer(v: View, catalog: Catalog) {
  if (!input('destination').reportValidity()) return
  try {
    const altitude = input('destination').valueAsNumber * 1000
    const result = altitudePlan(v.flight, altitude)
    input('prograde').value = result.departure.toFixed(3)
    for (const id of ['normal', 'radial', 'delay']) input(id).value = '0'
    const second = `Then burn ${result.arrival.toFixed(2)} m/s prograde at ${result.secondBurnAt} in about ${clock(result.secondsBetweenBurnCenters)}. Preview to refine.`
    text('transfer-note', `First burn set. ${altitude < catalog.bodies[v.flight.body].atmosphere ? result.note : second}`)
    updateBudget(v)
  } catch (error) {
    text('transfer-note', (error as Error).message)
  }
}

export function updateBudget(v: View) {
  if (select('maneuver').value !== 'burn') return
  const requested = Math.hypot(...['prograde', 'radial', 'normal'].map(id => input(id).valueAsNumber))
  text('budget', `${Number.isFinite(requested) ? requested.toFixed(1) : '—'} / ${integer(v.telemetry.stageDeltaV)} m/s`)
  el('budget').classList.toggle('warning', requested > v.telemetry.stageDeltaV)
  for (const node of el('plan-fields').querySelectorAll<HTMLButtonElement>('[data-delay]')) {
    const key = node.dataset.delay as 'toApoapsis' | 'toPeriapsis' | 'now'
    const value = key === 'now' ? 0 : v.telemetry.orbit[key]
    node.disabled = value === null || value > 5e7 || v.flight.status !== 'flying'
    node.value = value?.toFixed(3) ?? ''
  }
}

export function planAction(): Action {
  const num = (id: string) => input(id).valueAsNumber
  switch (select('maneuver').value) {
    case 'burn': return { op: 'burn', prograde: num('prograde'), radial: num('radial'), normal: num('normal'), throttle: num('burn-power') / 100, delay: num('delay') }
    case 'advance': {
      const until = select('until').value as Stop | ''
      const value = input('threshold').disabled ? undefined : num('threshold') * Number(input('threshold').dataset.scale)
      return { op: 'advance', seconds: num('seconds'), until: until || undefined, value }
    }
    case 'ascent': return { op: 'ascent', altitude: num('target') * 1000, heading: num('azimuth') }
    case 'circularize': return { op: 'circularize', at: select('at').value as 'apoapsis' | 'periapsis' | 'now' }
    case 'land': return { op: 'land' }
    default: throw new Error('Select a maneuver')
  }
}

export function forecast(v: View, prediction: View, catalog: Catalog) {
  const { flight: f, telemetry: t } = prediction
  const elapsed = f.t - v.flight.t
  const rows: [string,string][] = [
    ['Elapsed', elapsed < 60 ? `${elapsed.toFixed(2)} s` : clock(elapsed)],
    ['Body', catalog.bodies[f.body].name], ['Status', f.status], ['Altitude', distance(t.altitude)], ['Surface speed', speed(t.surfaceSpeed)],
  ]
  if (f.status === 'flying') rows.push(['Apoapsis', distance(t.orbit.apoapsis)], ['Periapsis', distance(t.orbit.periapsis)], ['Inclination', `${t.orbit.inclination.toFixed(2)}°`])
  if (prediction.station) rows.push(['Target range', distance(prediction.station.distance)], ['Relative speed', speed(prediction.station.relativeSpeed)])
  rows.push(['Δv used', speed(f.expended - v.flight.expended)], ['Δv remaining', speed(t.deltaV)], ['Score', `${v.score} → ${prediction.score}`])
  const x = prediction.frontier
  if (x) {
    rows.push(['Radar height', distance(x.weather.radar)], ['Charge', `${x.power.charge.toFixed(1)} Wh`], ['Radio', x.power.link ?? 'No link'])
    if (x.site) rows.push(['Ground range', distance(x.site.distance)])
  }
  const last = f.events.at(-1), failed = prediction.outcome === 'failed'
  el('forecast').innerHTML = `<h2 class="${failed ? 'warning' : ''}">${failed ? 'Mission failure predicted' : 'Predicted result'}</h2>${list(rows)}
    ${last && last.t >= v.flight.t && last.text !== v.flight.events.at(-1)?.text ? `<p>${escape(last.text)}</p>` : ''}
    <p>Showing the predicted end state. Execute to apply this maneuver to your run.</p>`
}
