import type { Flight, Vec } from '../sim/types.ts'
import type { Rig } from '../sim/rig.ts'
import { equipment, type ModuleKind } from '../sim/program.ts'
import { clamp } from '../sim/math.ts'
import { escape } from './ui-instruments.ts'

type Part = Rig['parts'][number]
export function partName(part: Part) {
  const [type, stage, index] = part.id.split(':')
  if (type === 'module') return `${+stage + 1} · ${equipment[part.kind as ModuleKind].name}`
  return `S${+stage + 1} · ${type === 'engine' ? 'Engine' : 'Tank'} ${+index + 1}`
}

const views = { front: [0, 2], side: [1, 2], plan: [0, 1] } as const
const colors = ['#7bc3ff', '#ac98ff', '#ffba6a', '#62d0bd']
const W = 392, H = 290

// Keep the same transform throughout a drag, even when extending the stack.
export function blueprint(svg: SVGSVGElement, pick: (id: string) => void, move: (at: Vec) => void) {
  let view: keyof typeof views = 'front'
  let scale = 1, ox = 0, oy = 0
  let drag: { pointer: number; at: Vec; start: DOMPoint } | undefined
  const point = (e: PointerEvent) => new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse())
  svg.onpointerdown = e => {
    if (drag || e.button !== 0) return
    const node = (e.target as Element).closest<SVGGElement>('[data-part]')
    if (!node) return
    const at = node.dataset.at!.split(',').map(Number) as Vec
    drag = { pointer: e.pointerId, at, start: point(e) }
    svg.setPointerCapture(e.pointerId)
    pick(node.dataset.part!)
  }
  svg.onpointermove = e => {
    if (e.pointerId !== drag?.pointer) return
    const p = point(e), [x, y] = views[view], at: Vec = [...drag.at]
    const snap = (value: number) => clamp(Math.round(value * 10) / 10, -50, 50)
    at[x] = snap(at[x] + (p.x - drag.start.x) / scale)
    at[y] = snap(at[y] - (p.y - drag.start.y) / scale)
    move(at)
  }
  svg.onlostpointercapture = e => {
    if (e.pointerId !== drag?.pointer) return
    drag = undefined
    draw()
  }

  let flight: Flight, selected: string, center: Vec, pressure: Vec
  function draw() {
    const [u, v] = views[view], plan = view === 'plan'
    const parts = flight.rig!.parts
    if (!drag) {
      let left = -2, right = 2, bottom = -2, top = 2
      for (const {at, radius, height} of parts) {
        const dy = plan ? radius : height / 2
        left = Math.min(left, at[u] - radius); right = Math.max(right, at[u] + radius)
        bottom = Math.min(bottom, at[v] - dy); top = Math.max(top, at[v] + dy)
      }
      scale = Math.min((W - 104) / (right - left), (H - 46) / (top - bottom))
      ox = W / 2 - (left + right) / 2 * scale
      oy = H / 2 + (bottom + top) / 2 * scale
    }
    const grid = 10 ** Math.floor(Math.log10(42 / scale))
    const step = grid * (grid * scale < 11 ? 5 : grid * scale < 21 ? 2 : 1), tick = step * scale
    const x = (p: Vec) => ox + p[u] * scale, y = (p: Vec) => oy - p[v] * scale
    const diameter = 3 * scale
    let drawing = `<defs>
      <pattern id="yard-grid" width="${tick}" height="${tick}" x="${ox}" y="${oy}" patternUnits="userSpaceOnUse"><path d="M0 ${tick}V0H${tick}" stroke="#20374c" fill="none"/></pattern>
      <linearGradient id="yard-metal"><stop stop-color="#687f95"/><stop offset=".35" stop-color="#e9f1f2"/><stop offset=".66" stop-color="#c1d3dd"/><stop offset="1" stop-color="#526c84"/></linearGradient>
    </defs><rect width="100%" height="100%" fill="url(#yard-grid)"/>
    <path d="M${ox} 0V${H}M0 ${oy}H${W}" stroke="#446079" stroke-dasharray="4 4"/>
    <g transform="translate(${ox} ${oy}) scale(${diameter / 100})" fill="url(#yard-metal)" stroke="#c9e1eb" stroke-width="1.5">
      ${plan ? '<circle r="50"/><circle r="27" fill="#25384b"/><circle r="13" fill="#f89244"/>' : '<path d="M-50 50V18L-23 -43H23L50 18V50Z"/><path d="M-34 -8L-26 -26H26L34 -8Z" fill="#13344e"/><path d="M-50 27H50V37H-50ZM-22 -44V-50H22V-44Z" fill="#ff852b"/>'}
    </g>`
    let highlighted = ''
    for (const part of parts) {
      const {id, at, kind} = part, stage = +id.split(':')[1]
      const r = Math.max(2, part.radius * scale), h = Math.max(2, part.height * scale / 2)
      const module = id.startsWith('module:'), color = module ? '#ffad69' : colors[stage % colors.length]
      let shape: string
      if (plan) shape = `<circle r="${r}" fill="${color}" fill-opacity=".28"/><circle r="${r * .67}" fill="none"/>`
      else if (kind === 'engine') shape = `<path d="M${-r} ${h}L${-r * .41} ${-h}H${r * .41}L${r} ${h}Z" fill="#25374a"/><path d="M${-r} ${h}H${r}" stroke="#ff954e" stroke-width="2"/>`
      else if (module) shape = `<rect x="${-r}" y="${-h}" width="${2*r}" height="${2*h}" rx="2" fill="#69452a"/><path d="M${-r} 0H${r}M0 ${-h}V${h}"/>`
      else shape = `<rect x="${-r}" y="${-h}" width="${2*r}" height="${2*h}" rx="${r*.17}" fill="url(#yard-metal)"/>
        <rect x="${-r}" y="${h*.44}" width="${2*r}" height="${h*.35}" fill="#142235" stroke="none"/>
        <path d="M${-r} ${h*.82}H${r}" stroke-width="${Math.max(1,h*.11)}"/>
        ${h > 10 && r > 9 ? `<text fill="#233849" stroke="none" text-anchor="middle" y="2">S${stage+1}</text>` : ''}`
      const icon = `<g data-part="${escape(id)}" data-at="${at}" transform="translate(${x(at)} ${y(at)})" stroke="${color}">
        <title>${escape(partName(part))} · ${at.join(', ')} m</title>${shape}<circle r="8" fill="transparent" stroke="none"/>
        ${id === selected ? `<rect x="${-r-4}" y="${-(plan?r:h)-4}" width="${2*r+8}" height="${2*(plan?r:h)+8}" rx="4" fill="none" stroke="#70ffdc" stroke-width="2"/><circle r="3" fill="#65e6c4" stroke="#07263b"/>` : ''}</g>`
      if (id === selected) highlighted = icon
      else drawing += icon
    }
    const marker = (p: Vec, label: string, color: string, side: number) => {
      const end = side > 0 ? W - 38 : 38
      return `<g pointer-events="none" transform="translate(${x(p)} ${y(p)})" stroke="${color}"><path d="M0 0H${end-x(p)}" stroke-dasharray="3 3"/><circle r="5.5" fill="#0c1b29" stroke-width="2"/><path d="M-3 0H3M0 -3V3"/><text x="${end-x(p)+side*14}" y="4" text-anchor="middle" fill="${color}" stroke="none">${label}</text></g>`
    }
    svg.innerHTML = drawing + highlighted + marker(center, 'CM', '#67ffd6', -1) + marker(pressure, 'CP', '#ffab73', 1)
      + `<g fill="#93aec7" pointer-events="none"><path d="M14 ${H-16}v5h${tick}v-5" fill="none" stroke="#94aec6"/><text x="${22+tick}" y="${H-10}">${+step.toPrecision(3)} m</text><text x="${W-14}" y="${H-10}" text-anchor="end">+${'XYZ'[u]} →   +${'XYZ'[v]} ↑</text></g>`
  }
  return {
    project(next: keyof typeof views) { view = next; if (flight) draw() },
    show(f: Flight, id: string, cm: Vec, cp: Vec) {
      flight = f; selected = id; center = cm; pressure = cp
      draw()
    },
  }
}
