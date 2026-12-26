import type { Catalog, View } from '../sim/types.ts'

export const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export const input = (id: string) => el<HTMLInputElement>(id)
export const select = (id: string) => el<HTMLSelectElement>(id)
export const button = (id: string) => el<HTMLButtonElement>(id)
export const dialog = (id: string) => el<HTMLDialogElement>(id)
export const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
export function text(id: string, value: string) {
  const node = el(id)
  if (node.textContent !== value) node.textContent = value
}
export function list(rows: [string, string][]) {
  return `<dl>${rows.map(([key, value]) => `<dt>${escape(key)}</dt><dd>${escape(value)}</dd>`).join('')}</dl>`
}

const two = (n: number) => String(Math.floor(n)).padStart(2, '0')
export function clock(t: number) {
  const days = Math.floor(t / 86400)
  return `${days ? `${days}d ` : ''}${two(t / 3600 % 24)}:${two(t / 60 % 60)}:${two(t % 60)}`
}
const round = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
export const integer = (n: number) => round.format(Math.round(n) || 0)
export const percent = (n: number) => `${Math.round(n * 100)}%`
export const speed = (v: number) => Math.abs(v) < 10000 ? `${+v.toFixed(1)} m/s` : `${(v / 1000).toFixed(2)} km/s`
export function distance(d: number | null) {
  if (d === null) return 'Escape'
  const r = Math.abs(d)
  if (r < 1000) return `${+d.toFixed(1)} m`
  if (r < 1e6) return `${(d / 1000).toFixed(r < 1e5 ? 2 : 1)} km`
  if (r < 1e9) return `${(d / 1e6).toFixed(1)} Mm`
  return `${(d / 1e9).toFixed(2)} Gm`
}

function readout(id: string, s: string) {
  const node = el(id)
  if (node.textContent === s) return
  const [value, unit] = s.split(' ')
  node.innerHTML = unit ? `${value} <span>${unit}</span>` : value
}

export function instruments(v: View, catalog: Catalog) {
  const { flight: f, telemetry: t } = v
  const o = t.orbit, grounded = f.status !== 'flying'
  text('met', `T+${clock(f.t)}`)
  readout('altitude', distance(t.altitude))
  readout('speed', speed(t.surfaceSpeed))
  readout('vertical', `${t.vertical >= .05 ? '+' : ''}${speed(t.vertical)}`)
  readout('apo', grounded ? '—' : distance(o.apoapsis))
  readout('peri', grounded ? '—' : distance(o.periapsis))
  text('reference', v.frontier && t.altitude < 200_000 ? `Radar ${distance(v.frontier.weather.radar)}` : `${catalog.bodies[f.body].name} · ASL`)
  text('orbital-speed', `Orbit ${speed(t.speed)}`)
  text('horizontal', `Horiz. ${speed(t.horizontal)}`)
  text('to-apo', grounded ? 'High point' : o.toApoapsis === null ? 'Unbound' : `In ${clock(o.toApoapsis)}`)
  text('to-peri', grounded ? 'Low point' : o.toPeriapsis === null ? 'Passed' : `In ${clock(o.toPeriapsis)}`)
}

export function mission(v: View, prev?: View) {
  const labels = { pad: 'On pad', landed: 'Landed', flying: v.docked ? 'Docked' : 'In flight', destroyed: 'Vehicle lost' }
  const x = v.frontier
  el('ops-tab').hidden = el('ops-line').hidden = !x
  if (x) {
    const p = x.power
    text('bus', p.outage ? 'No power' : `${percent(p.charge / p.capacity)} · ${p.sunlight ? 'Sun' : 'Eclipse'}`)
    el('bus').classList.toggle('warning', p.charge < p.capacity * .2)
    text('signal', p.link ? 'Linked' : 'No link')
    el('signal').classList.toggle('warning', !p.link)
    text('time-left', x.deadline && v.outcome === 'active' ? `−${clock(Math.max(0, x.deadline - v.flight.t))}` : '')
  }
  text('status', v.outcome === 'success' ? 'Mission complete' : x?.failure ? 'Contract failed' : labels[v.flight.status])
  el('status').classList.toggle('failed', v.outcome === 'failed')
  if (prev?.id === v.id && prev.score === v.score && v.outcome === prev.outcome) return
  text('mission-name', v.mission.name)
  text('brief', v.mission.brief)
  text('score', String(v.score))
  el('score').parentElement!.style.setProperty('--progress', `${v.score}%`)
  el('goals').innerHTML = v.mission.goals.map(g => `<li class="${g.achieved ? 'done' : ''}" aria-label="${g.achieved ? 'Complete' : 'Pending'}: ${escape(g.text)}">${escape(g.text)}</li>`).join('')
}

// Side elevation, with the active stage at the bottom of the stack.
function schematic(v: View) {
  const { stages, design } = v.flight
  const height = stages.length ? 75 / stages.length : 0
  const parts = stages.map((s, i) => {
    const w = 13 + Math.min(s.engines * 3, 21)
    const y = 96 - (i + 1) * height
    const bell = Math.min(7, height / 4)
    return `<g transform="translate(27 ${y})"><rect x="${-w/2}" width="${w}" height="${height-bell-1}" fill="url(#metal)"/>
      <path stroke="${i ? '#263847' : '#ff874a'}" stroke-width="${Math.min(height/5, 5)}" d="M${-w/2} ${height * .26}h${w}"/>
      <path stroke="#243649" stroke-width="1.1" d="M${-w/2} ${height-bell-4}h${w}"/>
      ${Array.from({ length: s.engines }, (_, j) => `<path fill="#92adba" transform="translate(${-w/2 + j*w/s.engines} ${height-bell-1}) scale(${w/s.engines/10} ${bell/10})" d="M3 0h4l2 9H1z"/>`).join('')}</g>`
  }).join('')
  return `<svg viewBox="0 0 54 100" aria-hidden="true">
    <defs><linearGradient id="metal"><stop stop-color="#627b91"/><stop offset=".4" stop-color="#f2f5ee"/><stop offset="1" stop-color="#839bb0"/></linearGradient></defs>
    <g transform="translate(0 ${stages.length ? 0 : 35})"><path d="M19 20 25 5h4l6 15z" fill="url(#metal)"/><path fill="#334654" d="M24 11h6l1 3h-8z"/>
    <path stroke="${design.shield ? '#ff874a' : '#91aaba'}" stroke-width="2" d="M18 20h18"/></g>${parts}
    ${design.legs && stages.length ? '<path stroke="#c3d2da" fill="none" d="m18 79-8 15H6m30-15 8 15h4"/>' : ''}
    <path stroke="#6893a5" fill="none" opacity=".7" d="M3 5h9M3 95h9m30 0h9M42 5h9"/></svg>`
}

export function throttle(value: number) {
  input('throttle').value = String(value)
  text('power-level', `${value}%`)
  input('throttle').style.setProperty('--value', `${value}%`)
}

export function controls(v: View) {
  const c = v.flight.controls
  if (!input('throttle').matches(':active')) throttle(Math.round(c.throttle * 100))
  for (const key of ['pitch', 'heading'] as const) {
    if (document.activeElement !== input(key)) input(key).value = String(+c[key].toFixed(2))
  }
  select('mode').value = c.mode
  el('angles').hidden = c.mode !== 'pitch'
}

export function guidance(v: View, catalog: Catalog) {
  if (!v.assists || v.docked || v.frontier?.power.outage) return null
  if (v.flight.status === 'pad' || (v.flight.status === 'landed' && !catalog.bodies[v.flight.body].atmosphere)) return 'ascent'
  if (v.flight.status !== 'flying') return null
  if (catalog.bodies[v.flight.body].atmosphere === 0 && v.telemetry.orbit.periapsis <= 0) return 'land'
  return 'circularize'
}

export function dockReason(v: View, ship: NonNullable<View['universe']>['ships'][number]) {
  if (!v.universe!.ports || !ship.ports) return 'Both ships need a free port.'
  if (ship.range === null || ship.speed === null) return 'Enter the same body frame.'
  if (ship.status !== v.flight.status || ship.status === 'pad') return 'Both ships must be in flight or both landed.'
  if (ship.range > 10 || ship.speed > 1) return 'Dock within 10 m at ≤1 m/s. Use Rendezvous in Plan.'
  return ''
}

export function pilot(v: View, catalog: Catalog, prev?: View) {
  const { flight: f, telemetry: t } = v, s = f.stages[0]
  const grounded = f.status === 'pad' || f.status === 'landed'
  const partner = v.universe?.ships.find(ship => ship.id === v.universe?.target)
  const guide = guidance(v, catalog)
  const fuel = s ? s.fuel / s.capacity : 0
  if (v.id !== prev?.id || prev.flight.stages.length !== f.stages.length || v.universe?.active.id !== prev.universe?.active.id) {
    el('schematic').innerHTML = schematic(v)
    text('ship-name', f.design.name)
    el('ship-name').title = f.design.name
    const total = f.design.stages.length
    text('stage-count', s ? `Stage ${total - f.stages.length + 1} / ${total}` : 'Capsule')
  }
  text('fuel', percent(fuel))
  el('fuel-level').style.width = `${fuel * 100}%`
  el('fuel-level').style.backgroundColor = fuel < .15 ? 'var(--orange)' : ''
  el('fuel').title = s ? `${integer(s.fuel)} / ${integer(s.capacity)} kg` : 'No tanks attached'
  text('dv', `${integer(t.deltaV)} m/s`)
  text('twr', t.twr.toFixed(2))
  el('launch').hidden = !grounded || !s || !!v.frontier?.power.outage
  el('guided').hidden = !guide || !s
  el('launch-row').hidden = el('launch').hidden && el('guided').hidden
  text('launch-label', f.status === 'landed' ? 'Lift off' : 'Launch')
  if (guide) text('guided-label', { ascent: 'Auto ascent', circularize: 'Circularize', land: 'Auto land' }[guide])
  let hint = ''
  if (f.status === 'destroyed') hint = v.universe && !v.frontier?.failure ? 'Vehicle lost. Open Fleet to switch ships or launch another.' : `${f.events.at(-1)?.text ?? 'Vehicle lost'}. Fork an earlier revision in Runs to try again.`
  else if (v.frontier?.failure) hint = `${v.frontier.failure}. Fork an earlier revision in Runs.`
  else if (v.frontier?.power.outage) hint = 'Bus offline. Open Ops to enable economy and deploy solar arrays, then advance to sunlight.'
  else if (v.frontier && v.frontier.power.charge < 60) hint = 'Low charge. Open Ops to adjust the power budget before advancing time.'
  else if (v.universe && !t.thrust && s?.fuel) hint = 'No engine response. Inspect the vehicle in Fleet.'
  else if (v.universe && f.status === 'landed') hint = 'Open Fleet for surface operations, exploration and production.'
  else if (partner?.linked) hint = 'Connected. Use Fleet to move crew, samples or stores, or release the other ship.'
  else if (v.docked) hint = v.frontier ? 'Docked. Open Ops → Fleet & service to refuel.' : 'Docked at the station. Undock before maneuvering.'
  else if (f.status === 'landed') hint = 'Touchdown confirmed. Collect a surface sample for transmission.'
  else if (s && !s.fuel) hint = `Stage empty. ${f.stages.length > 1 ? 'Stage to engage the next engine.' : 'Jettison for capsule entry.'}`
  else if (f.status === 'pad') hint = t.twr <= 1 ? 'Low thrust. Use a lighter stack or more engines to lift off.' : guide ? 'Launch to fly manually, or use Auto ascent for a guided orbit.' : 'Launch starts time at full throttle. Pitch down gradually to gain horizontal speed.'
  else if (v.station) hint = `${v.station.name} · ${distance(v.station.distance)} away · ${speed(v.station.relativeSpeed)} relative. ${v.station.distance > 10 ? 'Plan → Rendezvous to approach.' : v.frontier?.fleet.target ? 'Service the target in Ops.' : 'Dock at ≤1 m/s.'}`
  else if (f.chute === 'armed') hint = 'Chute armed. Deploys on descent below 4.5 km, 230 m/s and 18 kPa.'
  else if (t.altitude < catalog.bodies[f.body].atmosphere && t.vertical > 0) hint = 'Pitch 90° points up, 0° flies level. Heading 90° is east.'
  else if (v.outcome === 'success') hint = 'Objectives complete. Continue flying or choose a new mission.'
  else if (v.assists && guide === 'land') hint = 'Use Auto land for a guided touchdown on airless terrain.'
  else if (s) hint = 'Open Plan to preview burns or advance to an orbital event.'
  text('pilot-hint', hint)
  el('pilot-hint').hidden = !hint
  for (const id of ['idle', 'max', 'stage']) button(id).disabled = !s
  input('throttle').disabled = !s
  const chute = f.design.chutes === 0 ? 'No chute' : { packed: 'Arm chute', armed: 'Armed', open: 'Deployed', cut: 'Chute cut' }[f.chute]
  text('chute-label', chute)
  button('chute').disabled = !f.design.chutes || f.chute !== 'packed'
  el('dock').hidden = !v.station || !!v.frontier?.fleet.target || !!partner && (partner.linked || !!dockReason(v,partner) || !!v.frontier?.power.outage)
  text('dock', v.docked ? 'Undock' : 'Dock')
  el('sample').hidden = f.status !== 'landed' || v.samples.includes(f.body)
  el('transmit').hidden = !v.samples.length || v.docked
  text('heat', percent(f.heat))
  text('pressure', `${(t.q / 1000).toFixed(1)} kPa`)
  text('load', `${t.g.toFixed(1)} g`)
}

export function systems(v: View, catalog: Catalog) {
  const { flight: f, telemetry: t, station } = v, o = t.orbit
  const section = (title: string, rows: [string,string][]) => `<h2>${escape(title)}</h2>${list(rows)}`
  el('systems').innerHTML = (station ? section(station.name, [['Range', distance(station.distance)], ['Relative speed', speed(station.relativeSpeed)], ['Docking', v.docked ? 'Captured' : '≤10 m · ≤1 m/s']]) : '')
    + section('Navigation', [['Reference body', catalog.bodies[f.body].name], ['Latitude', `${t.lat.toFixed(3)}°`], ['Longitude', `${t.lon.toFixed(3)}°`], ['Pitch', `${t.pitch.toFixed(1)}°`], ['Heading', `${t.heading.toFixed(1)}°`], ['Orbital velocity', speed(t.speed)], ['Horizontal velocity', speed(t.horizontal)]])
    + (f.status === 'flying' ? section('Orbit', [['Apoapsis', distance(o.apoapsis)], ['Periapsis', distance(o.periapsis)], ['Period', o.period === null ? 'Unbound' : clock(o.period)], ['Inclination', `${o.inclination.toFixed(2)}°`], ['Eccentricity', o.eccentricity.toFixed(5)]]) : '')
    + section('Vehicle', [['Mass', `${integer(t.mass)} kg`], ['Available thrust', `${integer(t.thrust / 1000)} kN`], ['Stage Δv', speed(t.stageDeltaV)], ['Total Δv', speed(t.deltaV)], ['Δv expended', speed(f.expended)], ['Ablator', f.design.shield ? percent(f.ablator) : 'None'], ['Chutes', `${f.design.chutes} · ${f.chute}`], ['Landing legs', f.design.legs ? 'Fitted' : 'None'], ['Samples', v.samples.map(id => catalog.bodies[id].name).join(', ') || 'None']])
    + f.stages.map((s, i) => section(`Stage ${f.design.stages.length - f.stages.length + i + 1}${i ? '' : ' · active'}`, [['Engine', `${s.engines} × ${catalog.engines[s.engine].name}`], ['Tank', `${s.tanks} × ${catalog.tanks[s.tank].name}`], ['Fuel', `${integer(s.fuel)} / ${integer(s.capacity)} kg`]])).join('')
    + section('Flight peaks', [['Altitude', distance(f.maxAltitude)], ['Heating', percent(f.peakHeat)], ['Dynamic pressure', `${(f.peakQ / 1000).toFixed(1)} kPa`], ['Acceleration', `${f.peakG.toFixed(1)} g`]])
}
