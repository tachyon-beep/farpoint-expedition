import { Euler, Vector3 } from 'three'
import type { BodyMark, TrackPoint } from '../ops/expedition/observer.ts'
import type { Snapshot } from '../ops/endurance/core.ts'

export interface Mark { key: string; label: string; kind: string; r: number[]; radius: number; error?: number; basis: string; time: number }
export function marks(bodies: BodyMark[], assets: Snapshot[], frame: string) {
  const points: Mark[] = []
  for (const b of bodies) {
    if (frame && b.id !== frame) continue
    const r = new Vector3()
    let error = 0
    if (!frame) {
      let child: BodyMark | undefined = b
      while (child?.parent) {
        error += child.error
        r.add(new Vector3(...child.r))
        child = bodies.find(parent => parent.id === child!.parent)
      }
    }
    points.push({ key: `body:${b.id}`, label: b.name, kind: 'body', r: r.toArray(), radius: b.radius, error, basis: b.basis, time: b.time })
  }
  for (const a of assets) if (a.body === frame) {
    points.push({ key: `asset:${a.id}`, label: a.id, kind: a.kind, r: a.r, radius: 0,
      error: (a.accuracy as TrackPoint['accuracy'])?.position, time: a.measuredAt, basis: a.seq ? `R${a.seq}` : 'physical' })
  }
  return points
}

/** Three-dimensional orthographic rotation, projected to SVG. No GPU required.
 * Both the chart and the keyboard table consume the same BCI vectors. */
export function navigator(host: HTMLElement, pick: (key: string) => void) {
  let yaw = -.28, tilt = -.86, zoom = 1
  let marks: Mark[] = [], selected = '', history: TrackPoint[] = []
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  host.replaceChildren(svg)
  function node(parent: SVGElement, tag: string, attrs: Record<string, string | number>, title?: string) {
    const e = document.createElementNS(ns, tag)
    for (const [key, value] of Object.entries(attrs)) e.setAttribute(key, String(value))
    if (title) e.textContent = title
    parent.append(e)
    return e
  }
  function draw() {
    if (!host.clientWidth) return
    const width = Math.max(300, host.clientWidth), height = Math.max(244, Math.min(400, width * .5))
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
    svg.replaceChildren()
    const rot = new Euler(tilt, 0, yaw, 'XYZ'), mirror = new Vector3(1, -1, 1)
    let extent = 1
    for (const m of marks) extent = Math.max(extent, Math.hypot(...m.r) + m.radius)
    for (const p of history) extent = Math.max(extent, Math.hypot(...p.r))
    const scale = zoom * Math.min(height, width) * .405 / extent
    const center = new Vector3(width / 2, height / 2, 0)
    const project = (v: number[]) => new Vector3(...v).applyEuler(rot).multiplyScalar(scale).multiply(mirror).add(center)
    const path = (v: number[][]) => v.map((p, i) => { const { x, y } = project(p); return `${i ? 'L' : 'M'}${x} ${y}` }).join(' ')
    const defs = node(svg, 'defs', {})
    const light = node(defs, 'radialGradient', { id: 'globe', cx: '.3', cy: '.25', r: '.75' })
    node(light, 'stop', { offset: '0%', 'stop-color': '#96def9' }); node(light, 'stop', { offset: '51%', 'stop-color': '#427ca8' })
    node(light, 'stop', { offset: '100%', 'stop-color': '#142d48' })
    const grid = node(svg, 'g', { stroke: '#2d4556', fill: 'none' })
    for (let i = 1; i <= 5; i++) {
      const d = extent / 5 * i
      node(grid, 'path', { d: path(Array.from({ length: 97 }, (_, j) => [d * Math.cos(j * Math.PI / 48), d * Math.sin(j * Math.PI / 48), 0])) })
    }
    const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
    for (const [i, axis] of axes.entries()) {
      const v = axis.map(n => n * extent), p = project(v)
      node(grid, 'path', { d: path([v.map(n => -n), v]), 'stroke-dasharray': '3 5' })
      node(svg, 'text', { x: p.x, y: p.y - 5 }, `+${'XYZ'[i]}`)
    }
    const ordered = marks.map(m => ({ m, pos: project(m.r) })).sort((a, b) => a.pos.z - b.pos.z)
    const layer = node(svg, 'g', {}), captions = node(svg, 'g', {})
    for (const { m, pos } of ordered) {
      const active = selected === m.key, tint = active ? '#77ebd0' : m.kind === 'body' ? '#97cffa' : '#ffbc78'
      const group = node(layer, 'g', { transform: `translate(${pos.x} ${pos.y})`, 'data-pick': m.key, class: active ? 'selected' : '' })
      const radius = Math.max(m.kind === 'body' ? 7 : 5, m.radius * scale)
      if (m.error) node(group, 'circle', { r: Math.max(radius + 5, m.error * scale), stroke: tint, 'stroke-dasharray': '2 3', fill: 'none' })
      if (m.kind === 'body') node(group, 'circle', { r: radius, stroke: tint, fill: 'url(#globe)' })
      else node(group, 'path', { d: m.kind === 'ship' ? 'M0 -8L6 7L0 4L-6 7Z' : m.kind === 'site' ? 'M-5 -5H5V5H-5Z' : 'M0 -6L6 0L0 6L-6 0Z', fill: tint, stroke: '#09131e' })
      if (active) node(group, 'circle', { r: radius + 3, stroke: tint, 'stroke-width': 2, fill: 'none' })
    }
    // Moons and their primaries can occupy the same pixel. Give every visible
    // neighbour its own labelled hit target without moving its physical mark.
    const visible = ordered.filter(({ pos }) => pos.x >= 0 && pos.x <= width && pos.y >= 0 && pos.y <= height).sort((a, b) => a.pos.x - b.pos.x)
    const slots = Math.floor((height - 54) / 18)
    for (const side of [-1, 1]) {
      const half = Math.ceil(visible.length / 2)
      const group = (visible.length === 1 || side < 0 ? visible.slice(0, half) : visible.slice(half)).sort((a, b) => a.pos.y - b.pos.y)
      if (visible.length === 1 && side > 0) break
      const show = group.slice(0, slots)
      const current = group.find(p => p.m.key === selected)
      if (current && !show.includes(current)) show[slots - 1] = current
      let last = 10
      for (const [i, { m, pos }] of show.entries()) {
        const y = Math.min(height - 28 - 18 * (show.length - i - 1), Math.max(last + 18, pos.y))
        const x = width / 2 + side * Math.min(width / 2 - 66, height * .6)
        last = y
        const active = selected === m.key
        const label = node(captions, 'g', { 'data-pick': m.key, class: active ? 'selected' : '' })
        node(label, 'path', { d: `M${pos.x} ${pos.y}L${x - 12 * side} ${y}H${x}`, stroke: active ? '#77ebd0' : '#53758a', fill: 'none' })
        node(label, 'text', { x: x + side * 5, y: y + 4, 'text-anchor': side > 0 ? 'start' : 'end' }, m.label.length > 9 && width < 550 ? m.label.slice(0, 8) + '…' : m.label)
      }
    }
    if (history.length) {
      const track = node(svg, 'g', { fill: 'none', stroke: '#77ebd0', 'pointer-events': 'none' })
      node(track, 'path', { d: path(history.map(p => p.r)), 'stroke-dasharray': '4 4' })
      for (const p of history) {
        const at = project(p.r)
        node(track, 'circle', { cx: at.x, cy: at.y, r: 2 })
      }
    }
    node(svg, 'text', { x: 12, y: 20 }, `3D / ${marks.length} marks`)
    node(svg, 'path', { d: `M12 ${height - 14}h56`, stroke: '#97cffa', 'stroke-width': 2 })
    node(svg, 'text', { x: 76, y: height - 10 }, `${+(56 / scale / 1000).toPrecision(3)} km`)
  }
  function reset() { yaw = -.28; tilt = -.86; zoom = 1; draw() }
  document.getElementById('yaw')!.onclick = () => { yaw -= .35; draw() }
  document.getElementById('pitch')!.onclick = () => { tilt += .3; draw() }
  document.getElementById('closer')!.onclick = () => { zoom = Math.min(50, zoom * 1.3); draw() }
  document.getElementById('farther')!.onclick = () => { zoom = Math.max(.1, zoom / 1.3); draw() }
  document.getElementById('reset')!.onclick = reset
  let origin: { x: number; y: number; yaw: number; tilt: number; key?: string } | undefined
  svg.onpointerdown = e => {
    origin = { x: e.clientX, y: e.clientY, yaw, tilt, key: (e.target as Element).closest('[data-pick]')?.getAttribute('data-pick') ?? undefined }
    svg.setPointerCapture(e.pointerId)
  }
  svg.onpointermove = e => {
    if (!origin) return
    const dx = e.clientX - origin.x, dy = e.clientY - origin.y
    if (Math.abs(dx) + Math.abs(dy) > 3) origin.key = undefined
    yaw = origin.yaw - dx / 100; tilt = origin.tilt + dy / 100; draw()
  }
  svg.onpointerup = () => { if (origin?.key) pick(origin.key); origin = undefined }
  svg.onpointercancel = () => { origin = undefined }
  new ResizeObserver(draw).observe(host)
  return (points: Mark[], key: string, track: TrackPoint[]) => {
    marks = points; selected = key; history = track; draw()
  }
}
