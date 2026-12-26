import { clamp } from '../sim/math.ts'
import { siteFix } from '../sim/navigation.ts'
import type { Catalog, View } from '../sim/types.ts'
import { clock, distance, integer } from './ui-instruments.ts'
import { draw, frame, locationAt, position, relief } from './atlas-chart.ts'
import type { Chart, Frame, Pixel } from './atlas-chart.ts'
import { features, inspect, project, subsolar, wrap } from '../sim/track.ts'
import type { Geo, Landmark } from '../sim/track.ts'

const styles = `
.fp-atlas { position:absolute; inset:0; container-type:size; display:grid; grid-template-rows:auto minmax(0,1fr) auto auto; background:radial-gradient(ellipse at center,#142637,#070f19 75%); isolation:isolate; color:var(--ink); user-select:none; }
.fp-atlas * { box-sizing:border-box; }
.fp-atlas :is(button,select) { height:30px; font:600 12px var(--sans); border:1px solid var(--edge); border-radius:6px; background:#172431; color:var(--ink); padding:0 8px; cursor:pointer; min-width:0; }
.fp-atlas :is(button,select):enabled:hover { background:#273c4f; border-color:#6d8296; }
.fp-atlas :focus-visible { outline:2px solid var(--mint); outline-offset:-2px; }
.fp-atlas :disabled { opacity:.52; cursor:default; }
.fp-atlas button[aria-pressed=true] { background:#143333; color:var(--mint); border-color:#316159; }
.fp-atlas .at-bar, .fp-atlas .at-key { display:flex; align-items:center; gap:7px; padding:12px 18px; }
.fp-atlas .at-bar strong { font-size:11px; letter-spacing:.12em; color:var(--mint); text-transform:uppercase; margin-right:5px; }
.fp-atlas .at-bar select { text-overflow:ellipsis; max-width:24%; }
.fp-atlas .at-bar .at-vehicle { flex:1; max-width:190px; }
.fp-atlas .at-bar button { font:17px var(--mono); width:30px; padding:0; }
.fp-atlas .at-bar .at-zoom { width:52px; font:600 12px var(--mono); }
.fp-atlas .at-minus { margin-left:auto; }
.fp-atlas .at-plot { position:relative; min-height:0; }
.fp-atlas canvas { position:absolute; inset:0; height:100%; width:100%; touch-action:none; cursor:crosshair; }
.fp-atlas canvas:active { cursor:grabbing; }
.fp-atlas .at-key { color:#bed0df; font-size:12px; gap:12px; padding-block:9px; justify-content:center; }
.fp-atlas .at-key span { white-space:nowrap; display:flex; align-items:center; gap:6px; }
.fp-atlas .at-key i { display:inline-block; width:21px; border-top:2px solid var(--mint); }
.fp-atlas .at-key span:first-child i { border-top:2px dashed #a2cdff; }
.fp-atlas .at-key .at-mark i { width:8px; height:8px; border:0; background:#a2cdff; border-radius:50%; }
.fp-atlas .at-key .at-mark .at-diamond { border-radius:0; transform:rotate(45deg); }
.fp-atlas .at-key .at-mark .at-pin { background:none; border:2px solid #ffba70; }
.fp-atlas .at-key button { font-size:11px; height:26px; }
.fp-atlas .at-key .at-tip { font-size:11px; color:var(--dim); margin-left:auto; }
.fp-atlas .at-info { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); padding:12px 0; background:#0d1722; border-top:1px solid var(--rule); }
.fp-atlas .at-info > div { padding:0 16px; overflow:hidden; position:relative; }
.fp-atlas .at-info > div+div { border-left:1px solid var(--rule); }
.fp-atlas .at-info :is(strong,b,small) { display:block; white-space:nowrap; text-overflow:ellipsis; overflow:hidden; }
.fp-atlas .at-info strong { font:600 10px var(--sans); text-transform:uppercase; color:var(--dim); letter-spacing:.09em; }
.fp-atlas .at-info b { font:500 13px var(--mono); margin-block:5px 3px; }
.fp-atlas .at-info small { font:12px var(--sans); color:#adbfce; font-variant-numeric:tabular-nums; }
.fp-atlas .at-pass strong { color:#ffba70; padding-right:18px; }
.fp-atlas .at-pass button { position:absolute; top:-3px; right:5px; height:22px; width:22px; padding:0; line-height:1; font-size:16px; background:none; border:none; }
.fp-atlas .at-status strong { color:var(--mint); }
@container (width < 935px) {
 .fp-atlas .at-key .at-tip { display:none; }
}
@container (width < 790px) {
 .fp-atlas .at-bar strong { display:none; }
 .fp-atlas .at-info > div { padding:0 9px; }
 .fp-atlas .at-info b { font-size:11px; }
 .fp-atlas .at-info small { font-size:11px; }
 .fp-atlas .at-bar { gap:5px; padding:9px; }
}
@container (width < 595px) {
 .fp-atlas .at-key .at-mark { display:none; }
 .fp-atlas .at-info { grid-template-columns:repeat(2,minmax(0,1fr)); gap:7px 0; padding:8px 0; }
 .fp-atlas .at-info .at-status { grid-column:1/-1; border-left:0; display:flex; align-items:center; gap:8px; }
 .fp-atlas .at-info .at-status b { margin:0; flex-shrink:0; }
 .fp-atlas .at-bar { gap:3px; padding:6px; }
 .fp-atlas .at-bar select { padding:0 2px; font-size:11px; }
 .fp-atlas .at-bar .at-vehicle { max-width:none; }
 .fp-atlas .at-bar button { width:25px; }
 .fp-atlas .at-bar .at-zoom { width:35px; font-size:10px; }
 .fp-atlas .at-key { padding:6px 2px; gap:6px; font-size:11px; }
 .fp-atlas .at-key button { padding:0 5px; }
 .fp-atlas .at-key i { width:13px; }
 .fp-atlas .at-info strong { font-size:9px; letter-spacing:.05em; }
}
@container (height < 375px) {
 .fp-atlas .at-bar,.fp-atlas .at-key,.fp-atlas .at-info { padding-block:5px; }
 .fp-atlas .at-info b { margin-block:2px; }
}
@container (height < 250px) {
 .fp-atlas { overflow:auto; grid-template-rows:auto 140px auto auto; }
}
`

function elapsed(dt: number) {
  const seconds = Math.round(Math.abs(dt))
  return (dt < 0 ? '−' : '+') + (seconds < 3600 ? clock(seconds).slice(3) : clock(seconds))
}

export function createAtlas(host: HTMLElement) {
  const root = document.createElement('div')
  root.className = 'fp-atlas'
  root.innerHTML = `<style>${styles}</style>
    <div class="at-bar">
      <strong>Ground track</strong>
      <select aria-label="Atlas body" title="View another body"></select>
      <select class="at-vehicle" aria-label="Tracked vehicle" title="Select a local craft or probe to project its orbit"></select>
      <select aria-label="Forecast length" title="Vacuum coast, up to six body rotations. Stops at the surface or a gravity boundary.">
        <option value="1">1 orbit</option><option value="3">3 orbits</option><option value="6">6 orbits</option>
      </select>
      <button class="at-minus" aria-label="Zoom out">−</button><button class="at-zoom" title="Fit map" aria-label="Fit map">1×</button><button aria-label="Zoom in">+</button>
    </div>
    <div class="at-plot"><canvas tabindex="0" aria-label="Ground track map. Drag or use arrows to pan, plus and minus to zoom. Click or press Enter to pin a location and estimate its next pass."></canvas></div>
    <div class="at-key">
      <span title="Back-projection of the current orbit, not recorded flight history"><i></i>Past</span>
      <span title="Predicted ground track without drag or thrust. Gold ticks are sunlit; blue ticks are in eclipse."><i></i>Coast</span>
      <span class="at-mark"><i class="at-diamond"></i>Fleet</span>
      <span class="at-mark"><i></i>Station</span>
      <span class="at-mark"><i class="at-pin"></i>Target</span>
      <button aria-pressed="true" title="Show the selected vehicle’s visible horizon">Horizon</button>
      <button aria-pressed="true" title="Show the subsolar point and night side">Night</button>
      <button aria-pressed="false" title="Keep the selected vehicle centred">Follow</button>
      <span class="at-tip">Drag to pan · Click to pin a pass</span>
    </div>
    <div class="at-info">
      <div><strong></strong><b></b><small></small></div>
      <div class="at-pass"><strong></strong><b></b><small></small><button hidden title="Clear pin" aria-label="Clear pin">×</button></div>
      <div class="at-status"><strong></strong><b></b><small></small></div>
    </div>`
  host.replaceChildren(root)
  const [planet, vehicle, span] = root.querySelectorAll('select')
  const [minus, fit, plus, footprint, night, follow, clear] = root.querySelectorAll('button')
  const [surface, pass, status] = root.querySelectorAll<HTMLElement>('.at-info > div')
  const [fleetKey, stationKey, targetKey] = root.querySelectorAll<HTMLElement>('.at-mark')
  const canvas = root.querySelector('canvas')!, ctx = canvas.getContext('2d')!
  let view: View, catalog: Catalog, chart: Chart | undefined, box: Frame | undefined
  let center: Geo = { lat: 0, lon: 0 }, zoom = 1, following = false, pin: Landmark | undefined
  let cursor: Pixel | undefined, request = 0, dirty = true, local = true
  function invalidate() {
    if (!request) request = requestAnimationFrame(paint)
  }
  function readout(node: HTMLElement, heading: string, main: string, sub: string) {
    const [a, b, c] = node.children
    if (a.textContent !== heading) a.textContent = heading
    if (b.textContent !== main) b.textContent = main
    if (c.textContent !== sub) c.textContent = sub
    node.title = `${heading} · ${main} · ${sub}`
  }
  function forecast(c: Chart) {
    const { body, target, focus, track } = c
    clear.hidden = !pin
    if (target && track) {
      const { rise, set, inView, closest, miss } = track.pass(target)
      const visible = inView || rise
      const start = inView ? 'Now' : rise ? elapsed(rise.dt) : 'Below horizon'
      const end = set ? ` → ${elapsed(set.dt)}` : visible ? ' → end' : ''
      const hit = target.radius && miss <= target.radius
      readout(pass, `Pass · ${target.name}`, start + end, `${hit ? 'In range' : 'Near'} ${elapsed(closest.dt)} · ${distance(miss)}`)
    } else if (target && focus) {
      const fix = siteFix({ r: focus.state.r, t: view.flight.t, body: body.id }, { ...target, radius: target.radius ?? 0, body: body.id })!
      readout(pass, `Range · ${target.name}`, `${distance(fix.distance)} · ${Math.round(fix.bearing)}°`, 'Ground distance · bearing')
    } else if (target) {
      readout(pass, target.name, target.radius ? `${distance(target.radius)} radius` : 'Surface point', 'No local vehicle')
    } else {
      readout(pass, 'Pass forecast', 'Click map to pin', track ? 'Rise, set & closest approach' : 'Select a ground location')
    }
    if (track && focus) {
      const change = track.light, end = track.future[track.future.length - 1]
      const event = change ? `${change.lit ? 'Sunrise' : 'Eclipse'} ${elapsed(change.dt)}` : `${track.end ?? 'Coast'} ${elapsed(end.dt)}`
      const link = focus.id === 'craft' && view.frontier ? ` · ${view.frontier.power.link ?? 'No link'}` : ''
      readout(status, `${focus.kind} · ${track.future[0].lit ? 'Sunlit' : 'Eclipse'}`, event, `${distance(focus.altitude)} ASL${link}`)
    } else {
      readout(status, `${body.name} · ${focus ? view.flight.status : 'Atlas'}`, `Day ${clock(body.rotation)}`, `Radius ${distance(body.radius)}`)
    }
  }
  function prepare(): Chart {
    const body = catalog.bodies[planet.value]
    const texture = chart?.body.id === body.id ? chart.texture : relief(body)
    const { vehicles, landmarks, site } = features(view, body)
    const focus = vehicles.find(v => v.id === vehicle.value) ?? vehicles[0]
    if (Math.max(1, vehicles.length) !== vehicle.options.length || vehicles.some((v, i) => v.id !== vehicle.options[i].value) || (!focus && vehicle.value)) {
      vehicle.replaceChildren(...vehicles.map(v => new Option(v.kind === 'Ship' || v.kind === 'Station' ? v.name : `${v.name} · ${v.kind}`, v.id)))
      if (!focus) vehicle.add(new Option('No craft', ''))
    }
    if (focus) vehicle.value = focus.id
    vehicle.disabled = !focus
    follow.disabled = !focus
    if (!focus) following = false
    span.disabled = !focus?.moving
    footprint.disabled = !focus?.moving
    night.disabled = !body.parent
    const track = focus?.moving ? project(body, view.flight.t, focus, Number(span.value), !!view.frontier) : undefined
    const target = pin ?? site ?? landmarks[0]
    fleetKey.hidden = !vehicles.some(v => v.id !== 'craft')
    stationKey.hidden = !landmarks.some(l => !l.radius)
    targetKey.hidden = !target
    const c = { body, texture, vehicles, landmarks, focus, track, target, sun: subsolar(body, view.flight.t),
      night: night.ariaPressed === 'true', footprint: footprint.ariaPressed === 'true' }
    forecast(c)
    return c
  }
  function paint() {
    request = 0
    if (!view || host.hidden) return
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h) return
    const ratio = Math.min(devicePixelRatio, 2)
    const width = Math.round(w * ratio), height = Math.round(h * ratio)
    if (width !== canvas.width || height !== canvas.height) { canvas.width = width; canvas.height = height }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    if (dirty || !chart) { chart = prepare(); dirty = false }
    if (following && chart.focus) center = chart.focus
    box = frame(w, h, center, zoom)
    follow.ariaPressed = String(following)
    minus.disabled = zoom <= 1; plus.disabled = zoom >= 16
    fit.textContent = `${+zoom.toFixed(1)}×`
    const point = cursor && locationAt(box, cursor)
    const nearest = draw(ctx, box, chart, point && cursor)
    const p = point ?? chart.target ?? chart.focus ?? box
    const info = inspect(chart.body, p, view.flight.t)
    const coord = `${Math.abs(p.lat).toFixed(2)}°${p.lat < 0 ? 'S' : 'N'} ${Math.abs(p.lon).toFixed(2)}°${p.lon < 0 ? 'W' : 'E'}`
    const heading = nearest ? `${nearest.dt < 0 ? 'Past' : 'Coast'} ${elapsed(nearest.dt)} · ${distance(nearest.altitude)}` : `${point ? 'Cursor' : chart.target?.name ?? 'Ground'} · ${info.lit ? 'Day' : 'Night'}`
    readout(surface, heading, coord, `${info.biome} · ${integer(info.h)} m · ${info.slope.toFixed(1)}°`)
    if (!view.frontier) surface.title += ' · Reference relief only; classic landings use a smooth sphere.'
  }
  function recenter() {
    const nearSeam = view.flight.body === planet.value && Math.abs(view.telemetry.lon) > 155
    zoom = 1; center = { lat: 0, lon: nearSeam ? 90 : 0 }; following = false; cursor = undefined
    invalidate()
  }
  function selectBody(id: string) {
    planet.value = id; vehicle.replaceChildren(); pin = undefined; dirty = true
    recenter()
  }
  function reset() {
    local = true; span.value = '1'; footprint.ariaPressed = night.ariaPressed = 'true'
    if (view) selectBody(view.flight.body)
  }
  function magnify(factor: number, anchor?: Pixel) {
    const next = clamp(zoom * factor, 1, 16)
    if (box && anchor && !following) {
      const p = locationAt(box, anchor)
      if (p) center = { lat: p.lat + (box.lat - p.lat) * zoom / next, lon: wrap(p.lon + wrap(box.lon - p.lon) * zoom / next) }
    }
    zoom = next; invalidate()
  }
  function choose(pixel: Pixel) {
    if (!box || !chart) return
    const bounds = box, focus = chart.focus
    const p = locationAt(bounds, pixel)
    if (!p) return
    const near = (g: Geo) => {
      const xy = position(bounds, g)
      return Math.hypot(xy.x - pixel.x, xy.y - pixel.y) < 10
    }
    const v = chart.vehicles.find(v => v !== focus && near(v))
    if (v) vehicle.value = v.id
    else pin = chart.landmarks.find(near) ?? { ...p, name: 'Pin' }
    dirty = true; invalidate()
  }
  planet.onchange = () => { local = planet.value === view.flight.body; selectBody(planet.value) }
  vehicle.onchange = span.onchange = () => { dirty = true; invalidate() }
  clear.onclick = () => { pin = undefined; dirty = true; invalidate() }
  minus.onclick = () => magnify(1 / 1.5)
  plus.onclick = () => magnify(1.5)
  fit.onclick = recenter
  follow.onclick = () => { following = !following; invalidate() }
  for (const button of [footprint, night]) button.onclick = () => {
    button.ariaPressed = String(button.ariaPressed !== 'true')
    if (chart) { chart.night = night.ariaPressed === 'true'; chart.footprint = footprint.ariaPressed === 'true' }
    invalidate()
  }
  canvas.addEventListener('wheel', e => {
    e.preventDefault()
    magnify(Math.exp(clamp(-e.deltaY * .002, -.65, .65)), { x: e.offsetX, y: e.offsetY })
  }, { passive: false })
  let drag: { id: number; start: Pixel; box: Frame; moved: boolean } | undefined
  canvas.onpointerdown = e => {
    if (!box || drag || e.button !== 0) return
    canvas.setPointerCapture(e.pointerId)
    drag = { id: e.pointerId, box, start: { x: e.offsetX, y: e.offsetY }, moved: false }
  }
  canvas.onpointermove = e => {
    if (drag && drag.id !== e.pointerId) return
    cursor = { x: e.offsetX, y: e.offsetY }
    if (drag) {
      const dx = cursor.x - drag.start.x, dy = cursor.y - drag.start.y
      if (Math.hypot(dx, dy) > 4) drag.moved = true
      if (drag.moved) {
        following = false
        center = { lon: wrap(drag.box.lon - dx / drag.box.scale), lat: clamp(drag.box.lat + dy / drag.box.scale, -90, 90) }
      }
    }
    invalidate()
  }
  canvas.onpointerup = e => {
    if (drag?.id !== e.pointerId) return
    if (!drag.moved) choose({ x: e.offsetX, y: e.offsetY })
    drag = undefined
  }
  canvas.onlostpointercapture = e => { if (drag?.id === e.pointerId) drag = undefined }
  canvas.onpointerleave = () => { cursor = undefined; invalidate() }
  canvas.onkeydown = e => {
    if (!box || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === '+' || e.key === '=') magnify(1.5)
    else if (e.key === '-') magnify(1 / 1.5)
    else if (e.key === 'Enter') choose({ x: box.x + box.w / 2, y: box.y + box.h / 2 })
    else if (e.key.startsWith('Arrow')) {
      const step = 45 / box.scale
      following = false
      center = { lon: wrap(box.lon + (e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0)),
        lat: clamp(box.lat + (e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0), -90, 90) }
      invalidate()
    } else return
    e.preventDefault()
  }
  new ResizeObserver(invalidate).observe(canvas)
  return {
    update(v: View, c: Catalog) {
      const fresh = view?.id !== v.id
      view = v; catalog = c
      if (fresh) {
        planet.replaceChildren(...Object.values(c.bodies).map(b => new Option(b.name, b.id)))
        reset()
      } else if (local && planet.value !== v.flight.body) selectBody(v.flight.body)
      dirty = true
      if (!host.hidden) invalidate()
    },
    reset,
  }
}
