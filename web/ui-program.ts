import { vehicleCost } from '../sim/contracts.ts'
import { createFlight, mass, telemetry } from '../sim/flight.ts'
import { surveyedSite } from '../sim/industry.ts'
import { DEG, G0, sub } from '../sim/math.ts'
import { engineFactor, toBody } from '../sim/rig.ts'
import { siteFix } from '../sim/navigation.ts'
import { count, equipment, seats } from '../sim/program.ts'
import type { Track } from '../sim/program.ts'
import type { Action, Catalog, Design, View } from '../sim/types.ts'
import { button, clock, distance, dockReason, el, input, integer, percent, select, text } from './ui-instruments.ts'

type Campaign = View & Required<Pick<View, 'universe' | 'frontier'>>
type Resource = Extract<Action, { op: 'move' }>['resource']
const units = { fuel: 'kg', supplies: 'kg', ore: 'kg', spares: 'parts', charge: 'Wh' }
const kg = (n: number) => `${+n.toFixed(2)} kg`
const wh = (n: number) => `${+n.toFixed(1)} Wh`
const vector = (v: number[]) => v.map(n => +n.toFixed(3)).join(' / ')
const num = (id: string) => input(`fp-${id}`).valueAsNumber
const show = (id: string, value: string) => text(`fp-${id}`, value)
const stat = (label: string, id: string) => `<dt>${label}</dt><dd id="fp-${id}"></dd>`
const field = (label: string, id: string, value: number, min: number, max: number, step = 'any') =>
  `<label>${label}<input type="number" id="fp-${id}" required value="${value}" min="${min}" max="${max}" step="${step}"></label>`
const axes = (id: string, limit: number) => `<div class="fleet-triad">${['x','y','z'].map(k => field(k.toUpperCase(), `${id}-${k}`, 0, -limit, limit)).join('')}</div>`
const group = (name: string, id: string) => `<details id="fp-${id}"><summary>${name}<span id="fp-${id}-status"></span></summary><section>`
const meter = (label: string, id: string) => `<div><small>${label}</small><br><strong id="fp-${id}"></strong><div class="gauge"><div id="fp-${id}-level"></div></div></div>`
const crewField = '<label>Crew · one name per line<textarea rows="1" placeholder="Uncrewed"></textarea></label>'
const panel = `<fieldset class="fleet-panel" disabled>
  <section class="fleet-card fleet-active">
    <div class="row"><span id="fp-active" class="kicker"></span><small id="fp-location"></small></div>
    <h2 id="fp-ship"></h2>
    <div class="fleet-triad">${meter('Stage fuel', 'fuel')}${meter('Battery', 'battery')}${meter('Seats', 'crew')}</div>
    <p id="fp-target"></p><p class="warning" id="fp-alert"></p>
  </section>
  ${group('Flight roster', 'roster')}
    <div id="fp-contacts" class="fleet-stack"></div><p id="fp-roster-hint"></p>
    <dl id="fp-station">${stat('Supplies moved', 'delivered')}${stat('Fuel moved', 'delivered-fuel')}${stat('Station on arrays', 'station-time')}</dl>
  </section></details>
  ${group('Docked transfers', 'transfers')}
    <p id="fp-no-link">Dock or launch with a carried ship to exchange cargo.</p>
    <form id="fp-transfer">
      <label>Linked ship<select id="fp-peer"></select></label>
      <div class="pair">
        <label>Direction<select id="fp-direction"><option value="send">Send to ship</option><option value="take">Take from ship</option></select></label>
        <label>Resource<select id="fp-resource"><option value="crew">Crew</option><option value="samples">Samples</option><option value="fuel">Fuel</option><option value="supplies">Supplies</option><option value="ore">Ore</option><option value="spares">Spares</option><option value="charge">Charge</option></select></label>
      </div>
      <dl>${stat('Source', 'source')}${stat('Receiver', 'receiver')}</dl>
      <label id="fp-item-row"><span id="fp-item-label"></span><select id="fp-item"></select></label>
      <div class="row" id="fp-amount-row"><label><span id="fp-unit"></span><input type="number" id="fp-amount" value="1" min="0" step="any" required></label><button type="button" id="fp-max">Max</button></div>
      <button id="fp-move">Transfer</button><p id="fp-move-hint"></p>
    </form>
  </section></details>
  ${group('New launch', 'launch')}
    <form id="fp-build">
      <label>Blueprint<select id="fp-blueprint"></select></label>
      <label>Ship name<input id="fp-name" maxlength="40" pattern=".*\\S.*" required></label>
      ${crewField}
      <div class="pair">${field('Supplies (kg)', 'stores', 0, 0, 500)}${field('Spare parts', 'spares', 0, 0, 20, '1')}</div>
      <p id="fp-kit"></p>
      <div id="fp-payloads" class="fleet-stack"></div>
      <button type="button" id="fp-add">+ Attach ship</button>
      <dl>${stat('Launch mass', 'mass')}${stat('Pad TWR', 'twr')}${stat('Cost', 'cost')}</dl>
      <button class="primary" id="fp-place">Place on Haven pad</button><p id="fp-place-hint"></p>
      <p>Ignite in Pilot. For custom hardware use a launch action in Plan → Flight program.</p>
    </form>
  </section></details>
  ${group('Crew &amp; stores', 'life')}
    <dl>${stat('On board', 'names')}${stat('Supplies', 'food')}${stat('Endurance', 'endurance')}${stat('Samples', 'samples')}${stat('Ore bin', 'ore')}${stat('Spare parts', 'parts')}${stat('Free ports', 'ports')}</dl>
    <p id="fp-health"></p>
    <dl class="fleet-sub">${stat('Battery', 'charge')}${stat('Solar / draw', 'power')}${stat('Arrays', 'arrays')}${stat('Battery life', 'power-time')}</dl>
    <p>Manage arrays and economy mode in Ops.</p>
  </section></details>
  ${group('Maintenance', 'service')}
    <dl>${stat('Propulsion', 'efficiency')}${stat('Hottest part', 'heat')}${stat('Peak part load', 'load')}${stat('Repairs / program', 'repairs')}</dl>
    <p id="fp-damage" class="warning"></p>
    <div class="actions"><button id="fp-inspect">Inspect · 10 s</button><button id="fp-repair">Repair</button></div>
    <p id="fp-repair-hint"></p><p id="fp-event"></p>
    <details id="fp-components"><summary>Components<span id="fp-count"></span></summary><div class="fleet-parts">
      <table><thead><tr><th>Part</th><th>Temp.</th><th>Load</th></tr></thead><tbody id="fp-table"></tbody></table>
    </div></details>
  </section></details>
  ${group('Attitude &amp; jets', 'controls')}
    <dl>${stat('Spin (°/s)', 'spin')}${stat('Torque', 'command')}${stat('Gimbal (°)', 'deflection')}</dl>
    <form id="fp-trim">
      <label class="check"><input id="fp-sas" type="checkbox">Stability assist (SAS)</label>
      <span class="kicker">Body torque · −1 to +1</span>${axes('torque', 1)}
      <div class="pair">${field('Gimbal X (°)', 'gx', 0, -6, 6)}${field('Gimbal Y (°)', 'gy', 0, -6, 6)}</div>
      <div class="actions"><button type="button" id="fp-neutral">Zero inputs</button><button id="fp-apply">Apply trim</button></div>
      <p id="fp-apply-hint"></p>
    </form>
    <form id="fp-jets" class="fleet-sub">
      <span class="kicker">RCS impulse · ±5 m/s per axis</span>
      <dl id="fp-relative">${stat('Offset (m)', 'offset')}${stat('Match (m/s)', 'match')}</dl>
      ${axes('rcs', 5)}
      <button id="fp-fire">Fire jets</button><p id="fp-fire-hint"></p>
    </form>
  </section></details>
  ${group('Stage crossfeed', 'feed')}
    <form id="fp-pump">
      <div class="pair"><label>From<select id="fp-from"></select></label><label>To<select id="fp-to"></select></label></div>
      <dl>${stat('Available', 'available')}${stat('Free space', 'room')}</dl>
      <div class="row"><label>Propellant (kg)<input type="number" id="fp-kg" required min="0" step="any" value="10"></label><button type="button" id="fp-fill">Max</button></div>
      <button id="fp-crossfeed">Pump fuel</button><p id="fp-crossfeed-hint"></p>
    </form>
  </section></details>
  ${group('Surface operations', 'surface')}
    <dl>${stat('Lat / lon', 'coords')}${stat('Slope', 'slope')}${stat('Driven / walked', 'odometer')}${stat('Local deposit', 'site')}</dl>
    <p id="fp-survey"></p>
    <button id="fp-prospect">Prospect · 5 Wh</button><p id="fp-prospect-hint"></p>
    <div class="fleet-stack fleet-sub">
      <div class="actions"><button id="fp-sample">Take sample</button><button id="fp-transmit">Transmit</button></div>
      <p id="fp-science-hint"></p>
      <form id="fp-travel">
        <label>Traverse<select id="fp-mode"><option value="drive">Drive rover</option><option value="eva">EVA · out and back</option></select></label>
        <label id="fp-walker-row">Crew member<select id="fp-walker"></select></label>
        <div class="pair">${field('Heading (°)', 'heading', 90, 0, 360)}${field('One way (m)', 'meters', 200, 1, 5000)}</div>
        <button id="fp-go">Drive</button><p id="fp-go-hint"></p>
      </form>
    </div>
    <div class="fleet-stack fleet-sub">
      <span class="kicker">Extraction &amp; processing</span>
      <dl>${stat('Ore held', 'bin')}${stat('Tank space', 'tank')}${stat('Mined / refined', 'totals')}</dl>
      <form id="fp-mine-form"><div class="row">${field('Ore to extract (kg)', 'extract', 100, .1, 5000)}<button id="fp-mine">Mine</button></div><p id="fp-mine-hint"></p></form>
      <form id="fp-refine-form"><div class="row">${field('Fuel to produce (kg)', 'output', 50, .1, 5000)}<button id="fp-refine">Refine</button></div><p id="fp-refine-hint"></p></form>
    </div>
  </section></details>
</fieldset>`

// No user strings enter panel markup. Keep editors, option selection and open
// disclosures in place through clock ticks, telemetry refreshes and previews.
function options<T>(node: HTMLSelectElement, values: T[], value: (v: T) => string, label = value) {
  const old = node.value
  let changed = node.length !== values.length
  if (changed) node.length = values.length
  values.forEach((item, i) => {
    const option = node.options[i], key = value(item), name = label(item)
    if (option.value !== key) { option.value = key; changed = true }
    if (option.text !== name) option.text = name
  })
  if (changed) {
    node.value = old
    if (node.selectedIndex < 0 && values.length) node.selectedIndex = 0
  }
}

function gate(id: string, reason: string, hint = '') {
  const b = button(`fp-${id}`)
  b.disabled = !!reason
  b.title = reason
  show(`${id}-hint`, reason || hint)
}

function gauge(id: string, value: string, fraction: number, low = false) {
  show(id, value)
  const bar = el(`fp-${id}-level`)
  bar.style.width = `${fraction * 100}%`
  bar.classList.toggle('low', low)
}

function activeShip(v: Campaign, catalog: Catalog, ship: Track) {
  const { flight: f, universe: u, frontier: { power: p } } = v, a = u.active, stage = f.stages[0]
  const target = u.ships.find(s => s.id === u.target)
  show('active', `Active · ${a.id}`)
  show('location', `${catalog.bodies[f.body].name} · ${f.status}`)
  show('ship', f.design.name)
  const fuel = stage ? stage.fuel / stage.capacity : 0, charge = p.charge / p.capacity
  gauge('fuel', stage ? percent(fuel) : '—', fuel, fuel < .15)
  gauge('battery', percent(charge), charge, charge < .2)
  gauge('crew', `${a.crew.length}/${u.seats}`, a.crew.length / u.seats)
  show('target', target ? `Target ${target.id} · ${separation(target)}` : '')
  show('alert', [ship.distress, u.hoursLeft !== null && u.hoursLeft < 24 ? `${+u.hoursLeft.toFixed(1)} h of supplies` : ''].filter(Boolean).join(' · '))
  const time = u.hoursLeft === null ? 'Uncrewed' : clock(u.hoursLeft * 3600)
  show('life-status', time)
  show('names', a.crew.join(', ') || 'Uncrewed')
  show('food', kg(a.supplies))
  show('endurance', time)
  show('samples', v.samples.join(', ') || 'None')
  show('ore', `${+a.ore.toFixed(2)} / ${u.scoop} kg`)
  show('parts', String(a.spares))
  show('ports', String(u.ports))
  show('health', [a.starvation ? `Without supplies: ${clock(a.starvation)} of 24 h reserve.` : 'Allow 1 kg per crew member per day.', a.lost.length ? `Lost: ${a.lost.join(', ')}` : ''].join(' '))
  el('fp-health').classList.toggle('warning', !!a.starvation || !!a.lost.length)
  show('charge', `${+p.charge.toFixed(1)} / ${p.capacity} Wh`)
  show('power', `${integer(p.generation)} / ${integer(p.draw)} W`)
  show('arrays', `${p.arrays} · ${p.sunlight ? 'sunlit' : 'eclipse'}`)
  show('power-time', p.endurance === null ? 'Sustained' : clock(p.endurance))
}

function separation(s: Track) {
  if (s.status === 'destroyed') return 'Lost'
  if (s.linked) return 'Linked'
  return s.range === null || s.speed === null ? 'Outside local frame' : `${distance(s.range)} · ${s.speed.toFixed(2)} m/s`
}

interface Contact {
  card: HTMLElement
  details: HTMLDetailsElement
  update(v: Campaign, catalog: Catalog, ship: Track, idle: string, offline: string): void
}
function contact(id: string, issue: (action: Action) => void): Contact {
  const card = document.createElement('article')
  card.className = 'fleet-card fleet-stack'
  card.innerHTML = `<details><summary><span><b></b><small></small></span><span></span></summary>
    <dl>${['Apo / peri','Mass','Crew','Battery','Stage fuel','Supplies','Spares','Ore','Samples','Free ports'].map(label => `<dt>${label}</dt><dd></dd>`).join('')}</dl>
    </details><p class="warning"></p><div class="actions"><button>Switch</button><button>Target</button><button></button></div><p></p>`
  const [swap, target, joint] = card.querySelectorAll('button'), [alert, hint] = card.querySelectorAll('p')
  const details = card.querySelector('details')!
  const name = card.querySelector('b')!, location = card.querySelector('small')!, range = card.querySelector('summary > span:last-child')!
  const values = card.querySelectorAll('dd')
  card.setAttribute('aria-label', `Ship ${id}`)
  swap.onclick = () => issue({ op: 'switch', id })
  target.onclick = () => issue({ op: 'target', id: target.ariaPressed === 'true' ? null : id })
  return { card, details, update(v: Campaign, catalog: Catalog, s: Track, idle: string, offline: string) {
    const u = v.universe, aimed = u.target === id, lost = s.status === 'destroyed'
    const adjacent = s.linked && u.links.some(link => link.includes(id) && link.includes(u.active.id))
    card.classList.toggle('fleet-target', aimed)
    name.textContent = `${id} · ${s.name}`
    location.textContent = `${catalog.bodies[s.body].name} · ${s.status} · ${s.crew.length}/${s.seats} crew`
    range.textContent = aimed ? `Target · ${separation(s)}` : separation(s)
    alert.textContent = s.distress
    if (details.open) {
      const rows = [s.status === 'flying' ? `${distance(s.orbit.apoapsis)} / ${distance(s.orbit.periapsis)}` : '—', kg(s.mass), s.crew.join(', ') || 'None',
        `${+s.charge.toFixed(1)} / ${s.capacity} Wh`, kg(s.fuel), kg(s.supplies), String(s.spares), kg(s.ore), s.samples.join(', ') || 'None', String(s.ports)]
      rows.forEach((value, i) => { if (values[i].textContent !== value) values[i].textContent = value })
    }
    swap.parentElement!.hidden = lost
    swap.disabled = !!idle
    target.hidden = s.linked && !aimed
    target.disabled = !!offline
    target.ariaPressed = String(aimed)
    target.textContent = aimed ? 'Clear' : 'Target'
    joint.hidden = !adjacent && (!aimed || s.linked)
    joint.textContent = adjacent ? 'Release' : 'Dock'
    joint.onclick = () => issue(adjacent ? { op: 'release', id } : { op: 'dock' })
    const dock = dockReason(v,s)
    const release = v.flight.status === 'pad' ? 'Release after liftoff.' : idle
    joint.disabled = !!(offline || (adjacent ? release : dock))
    hint.textContent = lost ? '' : idle || offline || (s.linked ? adjacent ? release || 'Direct link · transfer or release.' : 'Switch to an adjacent ship to release.' : aimed ? dock : '')
  } }
}

function transfer(v: Campaign) {
  const u = v.universe, linked = u.ships.filter(s => s.linked && s.id !== u.active.id)
  show('transfers-status', `${linked.length} linked`)
  el('fp-transfer').hidden = !linked.length
  el('fp-no-link').hidden = !!linked.length
  if (!linked.length) return
  const peer = select('fp-peer')
  options(peer, linked, s => s.id, s => `${s.id} · ${s.name}`)
  const active = u.ships.find(s => s.id === u.active.id)!, other = linked[peer.selectedIndex]
  const take = select('fp-direction').value === 'take', from = take ? other : active, to = take ? active : other
  const key = select('fp-resource').value as Resource, named = key === 'crew' || key === 'samples'
  const item = select('fp-item'), amount = input('fp-amount')
  item.disabled = el('fp-item-row').hidden = !named
  amount.disabled = el('fp-amount-row').hidden = named
  show('move', `Transfer ${from.id} → ${to.id}`)
  if (named) {
    const crew = key === 'crew'
    show('item-label', crew ? 'Crew member' : 'Sample origin')
    options(item, from[key], n => n)
    show('source', `${from.id} · ${from[key].length} aboard`)
    show('receiver', `${to.id} · ${crew ? `${to.crew.length}/${to.seats} seats` : to.samples.join(', ') || 'No samples'}`)
    gate('move', !item.value ? `No ${key} aboard ${from.id}.` : crew && to.crew.length >= to.seats ? 'No free seats.' :
      !crew && to.samples.includes(item.value) ? 'That sample is already aboard.' : '')
    return
  }
  const unit = units[key], available = from[key]
  const room = key === 'charge' ? to.capacity - to.charge : key === 'fuel' ? to.fuelCapacity - to.fuel : key === 'spares' ? 20 - to.spares :
    key === 'ore' ? 500 * to.equipment.filter(k => k === 'hopper').length - to.ore : 500 + 1500 * to.equipment.filter(k => k === 'cabin').length - to.supplies
  const format = (n: number) => `${+n.toFixed(3)} ${unit}`
  const limit = Math.min(available, room)
  show('source', `${from.id} · ${format(available)}`)
  show('receiver', `${to.id} · ${format(to[key])} · ${format(room)} free`)
  show('unit', `Amount (${unit})`)
  amount.step = key === 'spares' ? '1' : 'any'
  amount.max = String(limit)
  button('fp-max').disabled = limit <= 0
  gate('move', available <= 0 ? `No ${key} aboard ${from.id}.` : room <= 0 ? `No room on ${to.id}.` :
    !(amount.valueAsNumber > 0) || !amount.validity.valid ? `Enter up to ${format(limit)}${key === 'spares' ? ' in whole parts' : ''}.` : '', key === 'fuel' ? 'Between active stages only.' : '')
}

function maintenance(v: Campaign, reason: string) {
  const { universe: u, flight: f } = v, r = f.rig!, broken = v.frontier.power.arrays === 'broken'
  let hottest = 0, load = 0
  const failed: string[] = []
  for (const part of r.parts) {
    hottest = Math.max(hottest, part.temperature)
    load = Math.max(load, part.load)
    if (part.failed) failed.push(part.stage === undefined ? `${part.kind} (${part.id})` : part.id)
  }
  if (broken) failed.push('solar arrays')
  if (r.efficiency !== 1) failed.push('propulsion')
  show('service-status', failed.length ? `${failed.length} fault${failed.length === 1 ? '' : 's'}` : 'Nominal')
  el('fp-service-status').classList.toggle('warning', !!failed.length)
  show('damage', failed.length ? `Failed: ${failed.join(', ')}` : '')
  show('efficiency', f.stages.length ? percent(engineFactor(f)) : 'No stage')
  show('heat', hottest ? `${integer(hottest)} K` : '—')
  show('load', percent(load))
  show('repairs', String(u.repairs))
  show('event', f.events.at(-1)?.text ?? '')
  button('fp-inspect').disabled = !!reason
  gate('repair', reason || (!failed.length ? 'No serviceable faults.' : !u.active.examined ? 'Inspect before repairing.' : !u.active.spares ? 'Bring a spare part.' :
    !u.active.crew.length && !count(f, 'workshop') ? 'Bring a crew member or a repair bay.' : ''), 'Repair one fault · 180 s and one spare part.')
  show('count', String(r.parts.length))
  if (!el<HTMLDetailsElement>('fp-components').open) return
  const table = el<HTMLTableSectionElement>('fp-table')
  while (table.rows.length > r.parts.length) table.deleteRow(-1)
  r.parts.forEach((p, i) => {
    const row = table.rows[i] ?? table.insertRow()
    if (!row.cells.length) { row.insertCell(); row.insertCell(); row.insertCell() }
    row.classList.toggle('warning', p.failed || p.load >= 1)
    const label = p.stage === undefined ? `${p.kind} ${p.id.split(':')[1]}` : p.id
    row.cells[0].textContent = `${label}${p.failed ? ' · failed' : ''}`
    row.cells[1].textContent = `${integer(p.temperature)} K`
    row.cells[2].textContent = percent(p.load)
  })
}

function mechanics(v: Campaign, offline: string) {
  const f = v.flight, r = f.rig!
  show('controls-status', `SAS ${r.sas ? 'on' : 'off'}${r.saturated ? ' · at limit' : ''}`)
  show('spin', vector(r.omega.map(n => n / DEG)))
  show('command', vector(r.torque))
  show('deflection', vector(r.gimbal))
  gate('apply', offline, 'Body axes · +Z points toward the nose. Turn SAS off for free rotation.')
  const target = v.universe.ships.find(s => s.id === v.universe.target && !s.linked && s.body === f.body)
  el('fp-relative').hidden = !target
  if (target) {
    show('offset', vector(toBody(r.q, sub(target.r, f.r))))
    show('match', vector(toBody(r.q, sub(target.v, f.v))))
  }
  const dv = Math.hypot(num('rcs-x'), num('rcs-y'), num('rcs-z'))
  const propellant = -v.telemetry.mass * Math.expm1(-dv / (240 * G0))
  gate('fire', offline || (!count(f, 'rcs') ? 'Install translation jets.' : f.status !== 'flying' ? 'Fire jets in flight.' :
    !f.stages[0]?.fuel ? 'No stage fuel.' : !dv ? 'Enter a nonzero body-axis impulse.' : propellant > f.stages[0].fuel ? `Requires ${kg(propellant)}.` : ''),
    `Δv ${dv.toFixed(3)} m/s · ${kg(propellant)} of stage fuel.`)
  const from = select('fp-from'), to = select('fp-to'), n = f.stages.length
  if (from.length !== n) {
    const stages = f.stages.map((_, i) => String(i))
    for (const menu of [from, to]) options(menu, stages, i => i, i => `Stage ${f.design.stages.length - n + Number(i) + 1}`)
    if (n > 1) { from.selectedIndex = 0; to.selectedIndex = 1 }
  }
  const source = f.stages[from.selectedIndex], receiver = f.stages[to.selectedIndex]
  const available = source?.fuel ?? 0, room = receiver ? receiver.capacity - receiver.fuel : 0
  show('feed-status', `${n} stages`)
  show('available', kg(available))
  show('room', kg(room))
  const limit = Math.min(available, room)
  input('fp-kg').max = String(limit)
  button('fp-fill').disabled = limit <= 0 || from.value === to.value
  gate('crossfeed', offline || (n < 2 ? 'Two stages required.' : from.value === to.value ? 'Select different stages.' : !available ? 'Source tank empty.' :
    !room ? 'Destination tank full.' : !(num('kg') > 0 && num('kg') <= limit) ? `Pump up to ${kg(limit)}.` : ''))
}

function surface(v: Campaign, reason: string) {
  const { flight: f, universe: u, frontier: { power: p, weather: w }, telemetry: t } = v, a = u.active
  const landed = f.status === 'landed', site = surveyedSite(f, a), stage = f.stages[0]
  const ground = reason || (landed ? '' : 'Land before surface work.')
  show('surface-status', landed ? w.biome : `${a.surveyed.length} surveyed`)
  show('coords', `${t.lat.toFixed(4)}° / ${t.lon.toFixed(4)}°`)
  show('slope', `${w.slope.toFixed(1)}°`)
  show('odometer', `${distance(a.driven)} / ${distance(a.walked)}`)
  show('site', site ? `${percent(site.grade)} · ${kg(site.remaining)}` : 'Not surveyed')
  const last = a.surveyed.at(-1), fix = last && !site && siteFix(f, { ...last, name: 'Survey', radius: 0 })
  show('survey', fix && last ? `Last survey: ${distance(fix.distance)} at ${fix.bearing.toFixed(1)}° · ${percent(last.grade)} grade` : '')
  gate('prospect', reason || (f.body === 'sol' || f.body === 'brume' ? 'No solid surface.' : f.status === 'pad' ? 'Launch before prospecting.' :
    !landed && !count(f, 'lab') ? 'Orbital prospecting requires a spectrometer.' : p.charge <= 5 ? 'Requires more than 5 Wh.' : ''), 'Survey the local ore deposit in 5 s.')
  const sample = ground || (v.samples.includes(f.body) ? 'Local sample aboard.' : '')
  const radio = !v.samples.length ? 'No samples to transmit.' : !p.link ? 'No radio contact.' : p.outage ? 'Power offline.' : ''
  button('fp-sample').disabled = !!sample
  button('fp-transmit').disabled = !!radio
  show('science-hint', `${sample || 'Sample mass: 2 kg.'} ${radio}`)
  const eva = select('fp-mode').value === 'eva', max = eva ? 2000 : 5000
  options(select('fp-walker'), a.crew, n => n)
  el('fp-walker-row').hidden = !eva
  input('fp-meters').max = String(max)
  show('go', eva ? 'Start EVA' : 'Drive')
  const blocked = eva ? !a.crew.length ? 'No crew aboard.' : w.slope > 40 ? 'EVA slope limit: 40°.' : '' :
    !count(f, 'wheels') ? 'Rover bogies required.' : f.rig!.attached ? 'Release other ships before driving.' : w.slope > 30 ? 'Drive slope limit: 30°.' : ''
  gate('go', ground || blocked, `0° north · 90° east · 1–${max} m.${eva ? ' Walk back with a sample.' : ''}`)
  const space = stage ? stage.capacity - stage.fuel : 0
  show('bin', `${+a.ore.toFixed(2)} / ${u.scoop} kg`)
  show('tank', kg(space))
  show('totals', `${kg(a.mined)} / ${kg(a.made)}`)
  const ore = num('extract'), fuel = num('output'), energy = site ? .5 * ore / site.grade : 0
  gate('mine', ground || (!count(f, 'drill') || !u.scoop ? 'Requires a drill and ore bin.' : !site ? 'Prospect here first.' :
    !input('fp-extract').validity.valid ? 'Extract 0.1–5,000 kg.' : ore > site.remaining ? `Deposit holds ${kg(site.remaining)}.` :
    ore > u.scoop - a.ore + 1e-9 ? `Bin space: ${kg(u.scoop - a.ore)}.` : p.charge <= .5 * Math.min(ore, 10) / site.grade ? 'Recharge before drilling.' : ''),
    `${wh(energy)} · ${clock(2 * energy)} to extract ${kg(ore)} of ore.`)
  gate('refine', ground || (!count(f, 'refinery') ? 'Requires a propellant reactor.' : !input('fp-output').validity.valid ? 'Produce 0.1–5,000 kg.' :
    fuel > space + 1e-9 ? `Active tank space: ${kg(space)}.` : 2 * fuel > a.ore + 1e-9 ? `Requires ${kg(2 * fuel)} of ore.` : p.charge <= Math.min(fuel, 5) * 5 ? 'Recharge before processing.' : ''),
    `${kg(fuel * 2)} ore + ${wh(fuel * 5)} → ${kg(fuel)} fuel · ${clock(fuel * 5)}.`)
}

// Blueprints are immutable launch configurations, not snapshots of spent
// stages. Remember visited ships when they leave the current docking tree.
function launchDesk() {
  const form = el<HTMLFormElement>('fp-build'), primary = select('fp-blueprint'), bay = el('fp-payloads')
  const templates = new Map<string, Design>()
  let current: Campaign, design: Design, payloads: Design[], cost: number, twr: number, error = ''

  function populate(menu: HTMLSelectElement) {
    const keys = Array.from(templates.keys())
    options(menu, keys, key => key, key => `${key.startsWith('@') ? `Reuse ${key.slice(1)} · ` : ''}${templates.get(key)!.name}`)
  }

  function load(menu: HTMLSelectElement, crew: HTMLTextAreaElement) {
    const d = templates.get(menu.value)!, build = d.build
    const occupied = new Set(current.universe.ships.flatMap(s => s.crew))
    for (const input of form.querySelectorAll('textarea')) if (input !== crew) {
      for (const name of input.value.split('\n')) occupied.add(name.trim())
    }
    crew.value = (build?.crew ?? []).map(name => {
      let unique = name
      for (let i = 2; occupied.has(unique); i++) unique = `${name.slice(0, 27)} ${i}`
      occupied.add(unique)
      return unique
    }).join('\n')
    crew.rows = Math.min(4, build?.crew?.length || 1)
    if (menu === primary) {
      input('fp-name').value = d.name
      input('fp-stores').value = String(build?.supplies ?? 0)
      input('fp-spares').value = String(build?.spares ?? 0)
      const modules = build?.modules ?? []
      input('fp-stores').max = String(500 + 1500 * modules.filter(m => m.kind === 'cabin').length)
      show('kit', modules.map(m => equipment[m.kind].name).join(' · ') || 'Command systems only · no docking port.')
    }
  }

  function validate() {
    const { universe: u, flight: f, frontier: x } = current
    const taken = new Set(u.ships.flatMap(s => s.crew))
    for (const name of u.active.lost) taken.add(name)
    let crewError = ''
    for (const d of [design, ...payloads]) for (const name of d.build!.crew!) {
      if (taken.has(name)) crewError = `${name} is already assigned. Use unique names.`
      if (name.length > 32) crewError = 'Limit crew names to 32 characters.'
      taken.add(name)
    }
    const full = u.serial + 1 + payloads.length >= 16
    const ports = design.build!.modules?.filter(m => m.kind === 'port').length ?? 0
    const add = button('fp-add')
    add.hidden = payloads.length >= Math.min(ports, 4) || full
    show('launch-status', `${u.serial} / 16 ships`)
    gate('place', error || crewError || (u.serial + payloads.length >= 16 ? 'Program limit: 16 ships, including losses.' :
      u.ships.some(s => s.status === 'pad') ? 'Launch pad occupied. Fly the stack in Pilot first.' :
      f.controls.throttle ? 'Cut throttle before changing ships.' : x.budget !== null && x.cost + cost > x.budget ? 'Over the program budget.' : ''),
      twr <= 1 ? 'Not enough thrust for liftoff at this mass.' : 'Places the stack on the pad and transfers control.')
    el('fp-place-hint').classList.toggle('warning', twr <= 1)
  }

  function estimate() {
    error = ''
    function read(container: Element) {
      const menu = container.querySelector('select')!, d = templates.get(menu.value)!
      const crew = container.querySelector('textarea')!.value.split('\n').map(n => n.trim()).filter(Boolean)
      return { ...d, build: { ...d.build, crew } }
    }
    design = read(form)
    design.name = input('fp-name').value.trim()
    design.build!.supplies = num('stores')
    design.build!.spares = num('spares')
    payloads = Array.from(bay.children, read)
    if (!design.name || !input('fp-stores').validity.valid || !input('fp-spares').validity.valid) {
      error = `Name the ship and load 0–${input('fp-stores').max} kg supplies and 0–20 spares.`
      for (const id of ['mass', 'twr', 'cost']) show(id, '—')
    } else {
      const carrier = createFlight(design)
      cost = vehicleCost(design)
      if (count(carrier, 'port') < payloads.length) error = 'Each attached ship needs a free port on the carrier.'
      for (const d of payloads) {
        const payload = createFlight(d)
        if (!count(payload, 'port')) error = `${d.name} needs a docking port.`
        if (d.build!.crew!.length > seats(payload)) error = `${d.name} has only ${seats(payload)} seats.`
        carrier.rig!.attached += mass(payload)
        cost += vehicleCost(d)
      }
      if (design.build!.crew!.length > seats(carrier)) error = `${design.name} has only ${seats(carrier)} seats.`
      twr = telemetry(carrier).twr
      show('mass', `${integer(mass(carrier))} kg`)
      show('twr', twr.toFixed(2))
      show('cost', `${integer(cost)} credits`)
    }
    validate()
  }

  form.oninput = event => {
    const node = event.target
    if (node instanceof HTMLSelectElement) load(node, node.closest('article,form')!.querySelector('textarea')!)
    estimate()
  }
  button('fp-add').onclick = () => {
    const card = document.createElement('article')
    card.className = 'fleet-card fleet-stack'
    card.innerHTML = `<div class="row"><span class="kicker">Carried ship</span><button type="button">Remove</button></div><label>Blueprint<select></select></label>${crewField}`
    const menu = card.querySelector('select')!
    populate(menu)
    menu.value = templates.has('lander') ? 'lander' : primary.value
    load(menu, card.querySelector('textarea')!)
    card.querySelector('button')!.onclick = () => { card.remove(); estimate() }
    bay.append(card)
    estimate()
  }
  return {
    action(): Action { return { op: 'launch', design, payloads } },
    update(v: Campaign, catalog: Catalog, fresh: boolean) {
      current = v
      if (fresh) {
        templates.clear()
        bay.replaceChildren()
        for (const [id, d] of Object.entries(catalog.designs)) templates.set(id, d)
      }
      const size = templates.size
      for (const s of v.universe.ships) {
        const d = s.id === v.universe.active.id ? v.flight.design : s.design
        if (d && !templates.has(`@${s.id}`)) templates.set(`@${s.id}`, d)
      }
      if (size !== templates.size) for (const menu of form.querySelectorAll('select')) populate(menu)
      if (fresh) {
        primary.value = ['lifeline', 'outpost'].includes(v.mission.id) && templates.has('ferry') ? 'ferry' : `@${v.universe.active.id}`
        load(primary, form.querySelector('textarea')!)
        estimate()
      } else validate()
    },
  }
}

export function createProgram(host: HTMLElement, send: (actions: Action[]) => Promise<void>) {
  host.innerHTML = panel
  const controls = host.querySelector('fieldset')!, launch = launchDesk()
  const contacts = new Map<string, Contact>()
  let current: Campaign, catalog: Catalog, locked = true, sending = false
  let offline = '', idle = ''

  async function issue(action: Action) {
    if (controls.disabled) return
    controls.disabled = sending = true
    try { await send([action]) }
    finally { sending = false; controls.disabled = locked }
  }
  function submit(form: string, action: () => Action) {
    const node = el<HTMLFormElement>(`fp-${form}`)
    node.onsubmit = e => {
      e.preventDefault()
      if (!node.querySelector<HTMLButtonElement>('button:not([type=button])')!.disabled) void issue(action())
    }
  }
  for (const op of ['inspect', 'repair', 'prospect', 'sample', 'transmit'] as const) button(`fp-${op}`).onclick = () => issue({ op })
  submit('build', launch.action)
  submit('transfer', () => {
    const resource = select('fp-resource').value as Resource
    const load = resource === 'crew' || resource === 'samples' ? { name: select('fp-item').value } : { amount: num('amount') }
    return { op: 'move', resource, id: select('fp-peer').value, take: select('fp-direction').value === 'take', ...load }
  })
  el('fp-transfer').oninput = () => transfer(current)
  button('fp-max').onclick = () => {
    input('fp-amount').value = input('fp-amount').max
    transfer(current)
  }
  submit('trim', () => ({ op: 'attitude', sas: input('fp-sas').checked,
    torque: [num('torque-x'), num('torque-y'), num('torque-z')], gimbal: [num('gx'), num('gy')] }))
  button('fp-neutral').onclick = () => {
    for (const field of el('fp-trim').querySelectorAll<HTMLInputElement>('input[type=number]')) field.value = '0'
  }
  submit('jets', () => ({ op: 'rcs', x: num('rcs-x'), y: num('rcs-y'), z: num('rcs-z') }))
  submit('pump', () => ({ op: 'feed', from: select('fp-from').selectedIndex, to: select('fp-to').selectedIndex, kg: num('kg') }))
  el('fp-jets').oninput = el('fp-pump').oninput = () => mechanics(current, offline)
  button('fp-fill').onclick = () => {
    input('fp-kg').value = input('fp-kg').max
    mechanics(current, offline)
  }
  submit('travel', () => {
    const heading = num('heading'), meters = num('meters')
    return select('fp-mode').value === 'eva' ? { op: 'eva', crew: select('fp-walker').value, heading, meters } : { op: 'drive', heading, meters }
  })
  submit('mine-form', () => ({ op: 'mine', kg: num('extract') }))
  submit('refine-form', () => ({ op: 'refine', kg: num('output') }))
  el('fp-surface').oninput = () => surface(current, offline || idle)
  el('fp-components').ontoggle = () => maintenance(current, offline || idle)

  return { update(v: View, nextCatalog: Catalog, frozen: boolean) {
    locked = frozen || !v.universe || v.outcome === 'failed'
    controls.disabled = locked || sending
    if (!v.universe) return
    const fresh = current?.id !== v.id, u = v.universe, f = v.flight
    const switched = fresh || current.universe.active.id !== u.active.id
    const previous = fresh ? undefined : current
    current = v as Campaign
    catalog = nextCatalog
    offline = f.status === 'destroyed' ? 'Ship lost. Switch ships or launch again.' : current.frontier.power.outage ? 'Power offline. Recharge in Ops.' : ''
    idle = f.controls.throttle ? 'Cut throttle first.' : ''
    if (fresh) {
      contacts.clear()
      el('fp-contacts').replaceChildren()
      for (const form of host.querySelectorAll('form')) form.reset()
      const first = f.status === 'landed' ? 'surface' : u.ships.length > 1 ? 'roster' : !f.rig!.efficiency ? 'service' : f.status === 'pad' ? 'life' : 'launch'
      for (const group of host.querySelectorAll('details')) group.open = group.id === `fp-${first}`
    }
    if (switched) {
      const r = f.rig!
      input('fp-sas').checked = r.sas
      input('fp-gx').value = String(r.gimbal[0])
      input('fp-gy').value = String(r.gimbal[1])
      for (const [i, axis] of ['x','y','z'].entries()) input(`fp-torque-${axis}`).value = String(r.torque[i])
      el<HTMLFormElement>('fp-jets').reset()
      select('fp-from').replaceChildren()
      select('fp-to').replaceChildren()
      select('fp-mode').value = !count(f, 'wheels') && u.active.crew.length ? 'eva' : 'drive'
      if (previous) {
        contacts.get(u.active.id)?.card.remove()
        contacts.delete(u.active.id)
        el<HTMLDetailsElement>('fp-roster').open = true
      }
    }
    activeShip(current, catalog, u.ships.find(s => s.id === u.active.id)!)
    show('roster-status', `${u.ships.length - u.losses.length} intact`)
    show('roster-hint', u.ships.length === 1 ? 'No other ships. Use New launch to add one.' : 'Expand a ship for its manifest. All ships share mission time.')
    el('fp-station').hidden = v.mission.id !== 'outpost'
    if (v.mission.id === 'outpost') {
      show('delivered', `${+u.supplyDelivered.toFixed(1)} / 20 kg`)
      show('delivered-fuel', `${+u.fuelDelivered.toFixed(1)} / 100 kg`)
      show('station-time', `${clock(u.stationSeconds)} / 1 h`)
    }
    for (const ship of u.ships) {
      if (ship.id === u.active.id) continue
      let entry = contacts.get(ship.id)
      if (!entry) {
        const id = ship.id, row = contact(id, issue)
        row.details.ontoggle = () => {
          const s = current.universe.ships.find(s => s.id === id)
          if (s && row.details.open) row.update(current, catalog, s, idle, offline)
        }
        contacts.set(ship.id, row)
        el('fp-contacts').append(row.card)
        entry = row
      }
      entry.update(current, catalog, ship, idle, offline)
    }
    launch.update(current, catalog, fresh)
    transfer(current)
    maintenance(current, offline || idle)
    mechanics(current, offline)
    surface(current, offline || idle)
  } }
}
