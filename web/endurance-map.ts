import { bodies, elements, propagate } from '../sim/orbit.ts'
import type { State } from '../sim/types.ts'
import type { Snapshot } from '../ops/endurance/core.ts'

export interface Shipment {
  shipment: string; from: string; to: string; via: string[]; resource: string; amount: number
  owner: string; status: string; accepted: number; due: [number, number]
  latest?: { asset: string; leg: number; flight: string; phase: string; time: number; reason?: string }
}

type Point = [number, number]
const mint = '#77ebd0', amber = '#ffbc78', blue = '#97cffa'
function draw(parent: SVGElement, tag: string, attrs: Record<string, string | number>, text?: string) {
  const item = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [key, value] of Object.entries(attrs)) item.setAttribute(key, String(value))
  if (text) item.textContent = text
  parent.append(item)
  return item
}

// An osculating arc at the report, not a predicted receipt or a future position.
function arc(layer: SVGElement, a: Snapshot, project: (r: number[]) => Point) {
  const b = bodies[a.body]
  if (a.kind === 'site' || a.status !== 'flying' || a.altitude <= 0) return
  const state = { r: a.r, v: a.v } as State
  const { period } = elements(state, b)
  const span = Math.min(period ?? Infinity, 8 * Math.hypot(...a.r) / Math.max(1, a.speed))
  let path = `M${project(a.r)}`
  for (let i = 1; i <= 96; i++) {
    const { r } = propagate(state, b.mu, i * span / 96), d = Math.hypot(...r)
    if (d <= b.radius || d >= b.soi) break
    path += ` L${project(r)}`
  }
  draw(layer, 'path', { d: path, stroke: mint, 'stroke-dasharray': '3 4', fill: 'none' })
}

/** Each body has its own linear scale. All markers stay at the measured BCI position. */
export function chart(host: HTMLElement, assets: Snapshot[], cargo: Shipment[], frame: string,
    selected: string | undefined, route: string | undefined, pick: (kind: 'fleet' | 'cargo', id: string) => void) {
  const groups = new Map<string, Snapshot[]>()
  for (const a of assets) {
    if (frame && a.body !== frame) continue
    const group = groups.get(a.body)
    if (group) group.push(a)
    else groups.set(a.body, [a])
  }
  const narrow = host.clientWidth < 500, width = narrow ? 360 : 720
  const cols = Math.min(narrow ? 2 : 3, Math.max(1, groups.size)), tile = width / cols
  const height = Math.min(tile, narrow ? 260 : 330), rows = Math.max(1, Math.ceil(groups.size / cols))
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', `0 0 ${width} ${rows * height}`)
  svg.setAttribute('aria-hidden', 'true')
  const defs = draw(svg, 'defs', {}), grid = draw(defs, 'pattern', { id: 'grid', width: 20, height: 20, patternUnits: 'userSpaceOnUse' })
  draw(grid, 'path', { d: 'M20 0H0V20', stroke: '#243948', fill: 'none', opacity: .65 })
  draw(svg, 'rect', { width, height: rows * height, fill: 'url(#grid)' })
  const plates = draw(svg, 'g', {}), lanes = draw(svg, 'g', {}), marks = draw(svg, 'g', {})
  const positions = new Map<string, Point>()
  let n = 0
  for (const [body, group] of groups) {
    const x = tile * (n % cols + .5), y = height * (Math.floor(n / cols) + .5) + 5
    const b = bodies[body], scale = (height / 2 - 36) / Math.max(b.radius, ...group.map(a => Math.hypot(...a.r)))
    const project = (r: number[]): Point => [x + r[0] * scale, y - r[1] * scale]
    const clip = draw(defs, 'clipPath', { id: `clip${n}` })
    draw(clip, 'rect', { x: x - tile / 2, y: y - 5 - height / 2, width: tile, height })
    const plate = draw(plates, 'g', { 'clip-path': `url(#clip${n})` })
    draw(plate, 'text', { x: x - tile / 2 + 12, y: y - height / 2 + 16 }, `${b.name} / ${group.length}`)
    for (const r of [.5, 1]) draw(plate, 'circle', { cx: x, cy: y, r: r * (height / 2 - 36), stroke: '#435569', fill: 'none', 'stroke-dasharray': '1 4' })
    draw(plate, 'circle', { cx: x, cy: y, r: Math.max(2, b.radius * scale), fill: b.color, 'fill-opacity': .21, stroke: b.color })
    const focus = group.find(a => a.id === selected) ?? group.find(a => a.kind === 'ship')
    if (focus) arc(plate, focus, project)
    const km = 10 ** Math.floor(Math.log10(tile * .32 / scale / 1000))
    const sx = x - tile / 2 + 12, sy = y + height / 2 - 18
    draw(plate, 'path', { d: `M${sx} ${sy - 4}v4h${km * 1000 * scale}v-4`, fill: 'none', stroke: '#a7bbca' })
    draw(plate, 'text', { x: sx + km * 1000 * scale + 5, y: sy + 2 }, `${km} km`)
    for (const a of group) {
      const point = project(a.r), [px, py] = point
      positions.set(a.id, point)
      const mark = draw(marks, 'g', { transform: `translate(${px} ${py})`, 'data-pick': a.id })
      draw(mark, 'title', {}, `${a.name} · ${a.kind} · ${a.status} · T+${a.measuredAt} s`)
      draw(mark, 'circle', { r: 11, fill: 'transparent' })
      const shape = a.kind === 'site' ? 'M-5-5H5V5H-5Z' : a.kind === 'station' ? 'M0-7L7 0 0 7-7 0Z' : 'M0-7L6 6 0 3-6 6Z'
      draw(mark, 'path', { d: shape, fill: a.outage || ['lost', 'destroyed', 'retired'].includes(a.status) ? amber : mint, stroke: '#09131e', 'stroke-width': 1.5 })
      if (a.id === selected) {
        draw(mark, 'circle', { r: 11, fill: 'none', stroke: mint })
        const right = px < x
        draw(mark, 'text', { x: right ? 16 : -16, y: 4, 'text-anchor': right ? 'start' : 'end' }, a.id)
      }
      mark.onclick = () => pick('fleet', a.id)
    }
    n++
  }
  for (const s of cargo) {
    if (s.status === 'accepted' && s.shipment !== route) continue
    const stops = [s.from, ...s.via, s.to]
    for (let i = 1; i < stops.length; i++) {
      const from = positions.get(stops[i - 1]), to = positions.get(stops[i])
      if (!from || !to) continue
      const cx = (from[0] + to[0]) / 2, cy = Math.max(6, (from[1] + to[1]) / 2 - 48)
      const color = s.status === 'overdue' ? amber : blue
      const lane = draw(lanes, 'g', { 'data-pick': s.shipment })
      draw(lane, 'title', {}, `${s.shipment} · ${stops[i - 1]} to ${stops[i]} · ${s.status}`)
      const d = `M${from}Q${cx} ${cy} ${to}`
      draw(lane, 'path', { d, stroke: 'transparent', 'stroke-width': 14, fill: 'none' })
      draw(lane, 'path', { d, stroke: color, 'stroke-width': s.shipment === route ? 3 : 1.7, fill: 'none', 'stroke-dasharray': '9 4' })
      lane.onclick = () => pick('cargo', s.shipment)
    }
  }
  if (!groups.size) draw(svg, 'text', { x: 14, y: 25 }, 'No reported positions')
  host.replaceChildren(svg)
}
