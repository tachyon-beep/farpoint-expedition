import type { Action, Catalog, View } from '../sim/types.ts'
import type { FleetView, FrontierAction, Probe } from '../sim/frontier.ts'
import { clamp, cross, DEG, dot, norm, unit } from '../sim/math.ts'
import { relativeFix } from '../sim/navigation.ts'
import { bodies, elements } from '../sim/orbit.ts'
import { button, clock, distance, el, input, integer, percent, select, speed, text } from './ui-instruments.ts'

const stat = (label: string, id: string) => `<dt>${label}</dt><dd id="ops-${id}"></dd>`
const field = (label: string, id: string, value: number, limits = '') =>
  `<label>${label}<input id="ops-${id}" type="number" step="any" required value="${value}" ${limits}></label>`
const summary = (label: string, id: string) => `<summary>${label}<span id="ops-${id}"></span></summary>`
const kg = (n: number) => `${+n.toFixed(2)} kg`
const degrees = (n: number) => `${+n.toFixed(1)}°`
const payloads = { relay: 250, surveyor: 300, tanker: 1200 }

// Keep form controls and disclosure state mounted while the clock runs.
const panel = `<style>
  #ops details { border-top: 1px solid var(--rule); }
  #ops summary { display: flex; gap: 8px; align-items: center; cursor: pointer; padding: 14px 0; font-size: 14px; font-weight: 600; }
  #ops summary::-webkit-details-marker { display: none; }
  #ops summary::after { content: ''; width: 6px; height: 6px; flex: none; border: solid var(--dim); border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); margin: -3px 4px 0 2px; }
  #ops details[open] > summary::after { transform: rotate(225deg); margin-top: 3px; }
  #ops summary span { margin-left: auto; text-align: right; font: 12px var(--mono); color: var(--mint); overflow-wrap: anywhere; }
  #ops :is(section, form:not(.row), .stack) { display: grid; gap: 11px; min-width: 0; }
  #ops section { padding-bottom: 15px; }
  #ops .sub { border-top: 1px solid var(--rule); padding-top: 12px; }
  #ops dl { gap: 6px 10px; grid-template-columns: auto minmax(0, 1fr); }
  #ops p { font-size: 12px; overflow-wrap: anywhere; }
  #ops .gauge { margin: -4px 0 0; }
  #ops #ops-level { height: 100%; background: var(--mint); }
  #ops .warning { color: #ffab7d; }
  #ops .row:has(label) { align-items: end; }
  #ops .triple { display: grid; gap: 7px; grid-template-columns: repeat(3, minmax(0, 1fr)); }
  #ops .triple input { padding-inline: 7px; }
  #ops .report { white-space: pre-line; color: var(--dim); font: 12px/1.6 var(--mono); }
  #ops details details summary { font-size: 13px; padding: 10px 0; }
</style>
<section>
  <dl>${stat('Cost (credits)', 'cost')}</dl>
  <dl id="ops-deadline">${stat('Deadline', 'due')}${stat('Time left', 'remaining')}</dl>
  <div class="stack" id="ops-site"><div class="row"><h2 id="ops-site-name"></h2><small id="ops-body"></small></div>
    <dl>${stat('Lat / lon', 'coords')}${stat('Site radius', 'radius')}${stat('Range / bearing', 'bearing')}</dl>
  </div>
  <p class="warning" id="ops-failure"></p>
</section>
<fieldset id="ops-controls" disabled>
  <details id="ops-energy">${summary('Power', 'battery')}
    <section>
      <div class="gauge"><div id="ops-level"></div></div>
      <dl>${stat('Battery', 'charge')}${stat('Solar / draw', 'balance')}${stat('Endurance', 'endurance')}${stat('Arrays', 'array-state')}</dl>
      <div class="actions"><button id="ops-arrays"></button><button id="ops-economy"></button></div>
      <p id="ops-power-hint"></p>
      <dl>${stat('Sun distance', 'sun')}${stat('Time in shadow', 'shadow')}${stat('Brownouts', 'outages')}</dl>
    </section>
  </details>
  <details id="ops-science">${summary('Radio &amp; science', 'radio')}
    <section>
      <dl>${stat('Link', 'link')}${stat('One-way delay', 'delay')}${stat('Biome', 'biome')}${stat('Science', 'points')}</dl>
      <div class="actions"><button id="ops-scan">Scan</button><button id="ops-downlink">Downlink</button></div>
      <p id="ops-scan-hint"></p>
      <details id="ops-record-log">${summary('Survey records', 'record-count')}<p class="report" id="ops-records"></p></details>
    </section>
  </details>
  <details id="ops-entry">${summary('Entry &amp; landing', 'agl')}
    <section>
      <dl>${stat('Terrain', 'terrain')}${stat('Elevation / slope', 'slope')}${stat('Touchdown limit', 'safe')}${stat('Ground speed', 'ground')}${stat('Dynamic pressure', 'q')}</dl>
      <fieldset class="stack" id="ops-surfaces">
        <div class="actions"><button id="ops-brake"></button><button id="ops-gear"></button></div>
        <form id="ops-trim">
          <div class="pair">${field('Lift (0–1)', 'lift', 0, 'min="0" max="1"')}${field('Bank (°)', 'bank', 0, 'min="-180" max="180"')}</div>
          <button>Apply trim</button>
        </form>
      </fieldset>
      <p id="ops-trim-hint"></p>
      <dl>${stat('Wind toward', 'wind')}${stat('Airspeed', 'air')}${stat('Mach / sound speed', 'mach')}${stat('Angle of attack', 'aoa')}${stat('Heat flux', 'flux')}${stat('Peak Mach / load', 'peak')}${stat('Weather seed', 'seed')}</dl>
    </section>
  </details>
  <details id="ops-fleet">${summary('Fleet &amp; service', 'fleet-status')}
    <fieldset id="ops-bay"><section>
      <label>Navigation target<select id="ops-target"></select></label>
      <details id="ops-manifest">${summary('Probe manifest', 'phase-from')}<p class="report" id="ops-roster"></p></details>
      <div id="ops-contact" class="stack">
        <dl>${stat('Range', 'range')}${stat('Relative speed', 'relative')}${stat('Closing speed', 'closing')}</dl>
        <p id="ops-service"></p>
      </div>
      <div id="ops-supply" class="stack">
        <dl>${stat('Source fuel', 'supply-fuel')}${stat('Stage space', 'room')}</dl>
        <form id="ops-refuel" class="row">${field('Transfer (kg)', 'kg', 100, 'min="0"')}<button type="button" id="ops-max">Max</button><button>Refuel</button></form>
      </div>
      <div id="ops-probe" class="stack">
        <dl>${stat('Probe', 'probe-name')}${stat('Mass / fuel', 'probe-mass')}${stat('Apoapsis', 'probe-apo')}${stat('Periapsis', 'probe-peri')}${stat('Period / tilt', 'probe-orbit')}${stat('Remaining Δv', 'probe-dv')}</dl>
        <button id="ops-remote" hidden>Scan by surveyor · 12 Wh</button>
        <button id="ops-recover">Recover probe</button>
        <form class="sub" id="ops-impulse">
          <span class="kicker">Probe impulse · m/s</span>
          <div class="triple">${field('Prograde', 'prograde', 0)}${field('Radial', 'radial', 0)}${field('Normal', 'normal', 0)}</div>
          <button id="ops-burn">Trim probe</button>
          <p>Requires direct line of sight. Trim and refueling use the same probe fuel.</p>
        </form>
      </div>
      <form id="ops-deploy" class="sub">
        <dl>${stat('Payload left', 'payload')}${stat('Net mass released', 'released')}${stat('Probes deployed', 'deployed')}${stat('Fuel received', 'transferred')}</dl>
        <label>Payload<select id="ops-kind">${Object.entries(payloads).map(([name, mass]) => `<option value="${name}">${name[0].toUpperCase() + name.slice(1)} · ${mass} kg</option>`).join('')}</select></label>
        <div class="row">${field('Separation (m/s)', 'separation', 1, 'min="0.1" max="10"')}<button id="ops-release">Deploy probe</button></div>
        <p id="ops-deploy-hint"></p>
      </form>
    </section></fieldset>
  </details>
</fieldset>`

function updateMission(v: View, catalog: Catalog) {
  const { budget, cost, deadline, site, failure } = v.frontier!
  text('ops-cost', budget === null ? integer(cost) : `${integer(cost)} / ${integer(budget)}`)
  el('ops-cost').classList.toggle('warning', budget !== null && cost > budget)
  el('ops-failure').hidden = !failure
  if (failure) text('ops-failure', failure)
  el('ops-deadline').hidden = deadline === null
  if (deadline !== null) {
    text('ops-due', `T+${clock(deadline)}`)
    text('ops-remaining', v.flight.t > deadline ? 'Expired' : clock(deadline - v.flight.t))
  }
  const goal = site ?? catalog.scenarios.find(s => s.id === v.mission.id)?.site
  el('ops-site').hidden = !goal
  if (goal) {
    text('ops-site-name', goal.name)
    text('ops-body', catalog.bodies[goal.body].name)
    text('ops-coords', `${goal.lat.toFixed(3)}° / ${goal.lon.toFixed(3)}°`)
    text('ops-radius', distance(goal.radius))
    text('ops-bearing', site ? `${distance(site.distance)} · ${degrees(site.bearing)}` : 'Outside local frame')
  }
}

function updatePower(v: View, prev?: View) {
  const p = v.frontier!.power, net = p.generation - p.draw, ratio = p.charge / p.capacity
  const broken = p.arrays === 'broken', tracking = p.arrays === 'tracking', highQ = v.telemetry.q > 4000
  text('ops-battery', `${p.outage ? 'Outage' : p.sunlight ? 'Sunlit' : 'Eclipse'} · ${percent(ratio)} · ${net > 0 ? '+' : ''}${integer(net)} W`)
  el('ops-battery').classList.toggle('warning', p.outage || net < 0)
  el('ops-level').style.width = `${ratio * 100}%`
  el('ops-level').style.backgroundColor = p.outage || net < 0 ? 'var(--orange)' : ''
  text('ops-charge', `${p.charge.toFixed(1)} / ${p.capacity} Wh`)
  text('ops-balance', `${integer(p.generation)} / ${integer(p.draw)} W`)
  text('ops-endurance', p.endurance === null ? 'Sustained' : clock(p.endurance))
  text('ops-array-state', p.arrays)
  text('ops-arrays', broken ? 'Arrays lost' : tracking ? 'Stow arrays' : 'Deploy arrays')
  button('ops-arrays').disabled = broken || (!tracking && highQ)
  text('ops-economy', p.economy ? 'Exit economy' : 'Use economy')
  text('ops-power-hint', (p.outage ? 'Power out. Restore positive net power to restart. ' : '') +
    (broken ? 'Only body-mounted cells remain.' : 'Stow arrays before dynamic pressure exceeds 4 kPa.'))
  text('ops-sun', distance(p.solarDistance))
  text('ops-shadow', clock(p.eclipseSeconds))
  text('ops-outages', String(p.brownouts))

  const pending = p.records.length - p.downlinked.length
  text('ops-radio', `${p.link ? 'Linked' : 'No link'} · ${pending} queued`)
  el('ops-radio').classList.toggle('warning', !p.link)
  text('ops-link', p.link ?? 'Blackout')
  text('ops-delay', p.latency === null ? '—' : p.latency < 1 ? `${(p.latency * 1000).toFixed(1)} ms` : `${p.latency.toFixed(2)} s`)
  text('ops-biome', p.biome)
  text('ops-points', `${p.science} points`)
  const onPad = v.flight.status === 'pad', atSun = v.flight.body === 'sol'
  button('ops-scan').disabled = onPad || atSun || p.outage || p.charge < 12
  button('ops-downlink').disabled = !pending || !p.link || p.outage || p.charge < pending * 4
  text('ops-scan-hint', (onPad ? 'Launch to scan. ' : atSun ? 'No surveys around Sol. ' : 'Scan a new biome or altitude regime for 12 Wh. ') +
    (pending ? `Downlink all for ${4 * pending} Wh with a link to Haven.` : 'Downlink costs 4 Wh per record.'))
  el('ops-record-log').hidden = !p.records.length
  const old = prev?.frontier?.power
  if (!old || p.records.length !== old.records.length || p.downlinked.length !== old.downlinked.length) {
    text('ops-record-count', `${p.downlinked.length} / ${p.records.length} sent`)
    text('ops-records', p.records.map((id, i) => `${i < p.downlinked.length ? 'Sent' : 'Held'} · ${id}`).join('\n'))
  }
}

function updateEntry(v: View, prev?: View) {
  const w = v.frontier!.weather, f = v.flight, env = f.env!, old = prev?.flight.env
  text('ops-agl', `${distance(w.radar)} AGL`)
  text('ops-terrain', w.biome)
  text('ops-slope', `${distance(w.elevation)} / ${degrees(w.slope)}`)
  text('ops-safe', speed(w.safeSpeed))
  text('ops-ground', speed(v.telemetry.surfaceSpeed))
  text('ops-q', `${(v.telemetry.q / 1000).toFixed(2)} kPa`)
  text('ops-brake', env.brake ? 'Stow airbrake' : 'Open airbrake')
  text('ops-gear', !f.design.legs ? 'No gear' : env.gear ? 'Raise gear' : 'Lower gear')
  el<HTMLFieldSetElement>('ops-surfaces').disabled = v.docked || v.frontier!.power.outage || env.damaged
  button('ops-gear').disabled = !f.design.legs
  el('ops-trim').hidden = env.damaged
  if (env.lift !== old?.lift) input('ops-lift').value = String(env.lift)
  if (env.bank !== old?.bank) input('ops-bank').value = String(env.bank)
  text('ops-trim-hint', env.damaged ? 'Control surfaces and landing gear lost.' :
    `Active: ${percent(env.lift)} lift, ${degrees(env.bank)} bank. Bank 0° for up, +90° for right. Damage above 45 kPa with brake, 65 with gear, 90 clean.`)
  el('ops-trim-hint').classList.toggle('warning', env.damaged)
  const wind = norm(w.wind)
  if (wind) {
    const east = unit([-f.r[1], f.r[0], 0]), north = cross(unit(f.r), east)
    const heading = Math.atan2(dot(w.wind, east), dot(w.wind, north)) / DEG
    text('ops-wind', `${degrees((heading + 360) % 360)} · ${speed(wind)}`)
  } else text('ops-wind', '—')
  text('ops-air', w.soundSpeed ? speed(w.airspeed) : 'Vacuum')
  text('ops-mach', w.soundSpeed ? `${w.mach.toFixed(2)} / ${speed(w.soundSpeed)}` : '—')
  text('ops-aoa', w.airspeed ? degrees(w.angleOfAttack) : '—')
  text('ops-flux', `${(w.heatFlux / 1000).toFixed(2)} kW/m²`)
  text('ops-peak', `${env.maxMach.toFixed(2)} / ${env.maxLoad.toFixed(2)} g`)
  text('ops-seed', String(env.seed))
}

function updateTargets(fleet: FleetView, old: FleetView | undefined, catalog: Catalog, depot: boolean) {
  const target = select('ops-target')
  if (!old || fleet.probes.length !== old.probes.length || fleet.probes.some((p, i) => {
    const other = old.probes[i]
    return p.id !== other.id || p.status !== other.status || p.body !== other.body
  })) {
    target.replaceChildren(new Option(depot ? 'Waystation' : 'No target', ''))
    for (const p of fleet.probes) {
      const active = p.status === 'orbiting'
      const option = new Option(`${p.id} · ${active ? catalog.bodies[p.body].name : p.status}`, p.id)
      option.disabled = !active
      target.add(option)
    }
  }
  if (target.value !== (fleet.target ?? '')) target.value = fleet.target ?? ''
}

function updateManifest(v: View) {
  const fleet = v.frontier!.fleet
  const origin = fleet.probes.find(p => p.id === fleet.target) ?? v.flight
  const axis = unit(origin.r)
  text('ops-phase-from', `Arc from ${fleet.target ?? 'ship'}`)
  text('ops-roster', fleet.probes.map(p => {
    if (p.status !== 'orbiting') return `${p.id} · ${p.status}`
    const arc = p === origin || p.body !== origin.body ? '' : ` · ${degrees(Math.acos(clamp(dot(axis, unit(p.r)), -1, 1)) / DEG)}`
    return `${p.id} · ${bodies[p.body].name} · ${kg(p.fuel)} fuel${arc}`
  }).join('\n'))
}

function updateImpulse(probe: Probe, body: string) {
  const dv = Math.hypot(input('ops-prograde').valueAsNumber, input('ops-radial').valueAsNumber, input('ops-normal').valueAsNumber)
  text('ops-burn', dv ? `Trim probe · ${dv.toFixed(2)} m/s` : 'Trim probe')
  button('ops-burn').disabled = !dv || dv > probe.deltaV || body !== probe.body
}

function updateFleet(v: View, catalog: Catalog, prev?: View) {
  const { flight: f, station, docked } = v, fleet = v.frontier!.fleet
  const depot = v.mission.id === 'rendezvous' || v.mission.id === 'depot'
  const probe = fleet.probes.find(p => p.id === fleet.target)
  text('ops-fleet-status', docked ? 'Docked' : probe?.id ?? `${fleet.probes.length} / 8 probes`)
  updateTargets(fleet, prev?.frontier?.fleet, catalog, depot)
  el<HTMLFieldSetElement>('ops-bay').disabled = v.frontier!.power.outage
  const manifest = el<HTMLDetailsElement>('ops-manifest')
  manifest.hidden = !fleet.probes.length
  if (manifest.open) updateManifest(v)
  select('ops-target').disabled = docked || !fleet.probes.length
  el('ops-contact').hidden = !station && !probe && !depot
  const range = station?.distance ?? fleet.separation
  text('ops-range', range === null ? '—' : distance(range))
  text('ops-relative', station ? `${station.relativeSpeed.toFixed(2)} m/s` : '—')
  text('ops-closing', station ? `${relativeFix(f, station).closingSpeed.toFixed(2)} m/s` : '—')
  const wait = probe ? Math.ceil(probe.deployedAt + 60 - f.t) : 0
  const service = !!probe && fleet.inServiceRange
  text('ops-service', docked ? 'Docked at Waystation. Undock in Pilot.' : !station ? 'Target outside the local frame.' :
    !probe ? 'Dock in Pilot within 10 m at ≤1 m/s.' : service ? 'Matched · ready for service.' :
      `${wait > 0 ? `Commissioning: ${wait} s left. ` : ''}Match within 10 m at ≤1 m/s for service.`)
  el('ops-supply').hidden = probe ? probe.kind !== 'tanker' : !depot
  const source = probe ? probe.fuel : fleet.stationFuel, stage = f.stages[0]
  const room = stage ? stage.capacity - stage.fuel : 0, limit = Math.min(room, source)
  text('ops-supply-fuel', kg(source))
  text('ops-room', stage ? kg(room) : 'No active tank')
  el('ops-refuel').hidden = (!docked && !service) || limit <= 0
  input('ops-kg').max = String(limit)
  el('ops-probe').hidden = !probe
  if (probe) {
    const body = catalog.bodies[probe.body], orbit = elements(probe, body)
    text('ops-probe-name', `${probe.kind} · ${body.name}`)
    text('ops-probe-mass', `${kg(probe.mass)} / ${kg(probe.fuel)}`)
    text('ops-probe-apo', distance(orbit.apoapsis))
    text('ops-probe-peri', distance(orbit.periapsis))
    text('ops-probe-orbit', `${orbit.period === null ? 'Escape' : clock(orbit.period)} / ${degrees(orbit.inclination)}`)
    text('ops-probe-dv', `${probe.deltaV.toFixed(2)} m/s`)
    button('ops-remote').hidden = probe.kind !== 'surveyor' || probe.deployedAt < 0
    button('ops-remote').disabled = v.frontier!.power.charge < 12
    button('ops-recover').disabled = !service
    updateImpulse(probe, f.body)
  }
  text('ops-payload', kg(fleet.remainingPayload))
  text('ops-released', kg(f.env!.released))
  text('ops-deployed', String(fleet.deployed))
  text('ops-transferred', kg(fleet.transferred))
  updateDeployment(v)
}

function updateDeployment(v: View) {
  const fleet = v.frontier!.fleet, kind = select('ops-kind').value as Probe['kind']
  const reason = fleet.probes.length >= 8 ? 'All eight probe slots used.' : fleet.remainingPayload < payloads[kind] ? 'Not enough payload for this probe.' :
    v.docked ? 'Undock before deployment.' : v.flight.status !== 'flying' || v.telemetry.altitude <= bodies[v.flight.body].atmosphere ? 'Deploy in vacuum flight.' : ''
  button('ops-release').disabled = !!reason
  text('ops-deploy-hint', reason || 'Eject along the thrust axis, then select the probe as a target. Service unlocks after 60 s.')
}

export function createOperations(host: HTMLElement, send: (actions: Action[]) => void) {
  host.innerHTML = panel
  const controls = el<HTMLFieldSetElement>('ops-controls')
  let current: View
  function issue(action: FrontierAction) {
    if (!controls.disabled) send([action])
  }
  function submit(id: string, action: () => FrontierAction) {
    el(id).onsubmit = e => {
      e.preventDefault()
      if (!controls.disabled) issue(action())
    }
  }
  const num = (id: string) => input(`ops-${id}`).valueAsNumber
  button('ops-arrays').onclick = () => issue({ op: 'power', arrays: current.frontier!.power.arrays === 'tracking' ? 'stowed' : 'tracking' })
  button('ops-economy').onclick = () => issue({ op: 'power', economy: !current.frontier!.power.economy })
  for (const op of ['scan', 'downlink', 'recover'] as const) button(`ops-${op}`).onclick = () => issue({ op })
  button('ops-remote').onclick = () => issue({ op: 'scan', probe: current.frontier!.fleet.target! })
  button('ops-brake').onclick = () => issue({ op: 'trim', brake: !current.flight.env!.brake })
  button('ops-gear').onclick = () => issue({ op: 'trim', gear: !current.flight.env!.gear })
  submit('ops-trim', () => ({ op: 'trim', bank: num('bank'), lift: num('lift') }))
  select('ops-kind').onchange = () => updateDeployment(current)
  submit('ops-deploy', () => ({ op: 'deploy', kind: select('ops-kind').value as Probe['kind'], separation: num('separation') }))
  const manifest = el<HTMLDetailsElement>('ops-manifest')
  manifest.ontoggle = () => { if (manifest.open) updateManifest(current) }
  el('ops-impulse').oninput = () => {
    const fleet = current.frontier!.fleet
    const probe = fleet.probes.find(p => p.id === fleet.target)
    if (probe) updateImpulse(probe, current.flight.body)
  }
  const target = select('ops-target')
  target.onchange = () => {
    const id = target.value || null
    target.value = current.frontier!.fleet.target ?? ''
    issue({ op: 'target', id })
  }
  submit('ops-impulse', () => ({ op: 'trimProbe', id: current.frontier!.fleet.target!, prograde: num('prograde'), radial: num('radial'), normal: num('normal') }))
  const transfer = input('ops-kg')
  transfer.oninput = () => transfer.setCustomValidity(transfer.valueAsNumber === 0 ? 'Transfer a positive mass.' : '')
  button('ops-max').onclick = () => {
    transfer.value = transfer.max
    transfer.setCustomValidity('')
  }
  submit('ops-refuel', () => ({ op: 'refuel', kg: num('kg') }))

  return { update(v: View, catalog: Catalog, locked: boolean) {
    const prev = current?.id === v.id ? current : undefined
    current = v
    controls.disabled = locked || !v.frontier || v.outcome === 'failed'
    if (!v.frontier) return
    if (!prev) {
      for (const form of host.querySelectorAll('form')) form.reset()
      transfer.setCustomValidity('')
      const mission = v.mission.id
      const first = v.station || v.frontier.fleet.probes.length || ['constellation', 'procurement'].includes(mission) ? 'ops-fleet'
        : ['mapper', 'farside'].includes(mission) ? 'ops-science'
        : v.frontier.site || ['entry', 'aeronaut', 'descent'].includes(mission) ? 'ops-entry' : 'ops-energy'
      for (const group of host.querySelectorAll('details')) group.open = group.id === first
    }
    updateMission(v, catalog)
    updatePower(v, prev)
    updateEntry(v, prev)
    updateFleet(v, catalog, prev)
  } }
}
