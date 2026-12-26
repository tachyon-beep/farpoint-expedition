import { elevation } from '../sim/environment.ts'
import { clamp, DEG } from '../sim/math.ts'
import type { Body } from '../sim/types.ts'
import { horizon, wrap } from '../sim/track.ts'
import type { Fix, Geo, Landmark, Track, Vehicle } from '../sim/track.ts'
import { clock } from './ui-instruments.ts'

const mint = '#65e6c4', ice = '#a2cdff', amber = '#ffba70', gold = '#ffdf8d', ink = '#08111b'
const mono = 'Consolas, "Liberation Mono", monospace'
type Paint = CanvasRenderingContext2D
export interface Pixel { x: number; y: number }
export interface Frame {
  x: number; y: number; w: number; h: number; scale: number; lat: number; lon: number
}
export interface Chart {
  body: Body; texture: HTMLCanvasElement; sun: Geo | null; night: boolean; footprint: boolean
  landmarks: Landmark[]; vehicles: Vehicle[]; focus?: Vehicle; target?: Landmark; track?: Track
}

// One cached relief sheet per open map. The same heights used for contact
// drive the colour ramp, hill shading and contour lines; grain is decorative.
export function relief(body: Body) {
  const sheet = document.createElement('canvas')
  const w = sheet.width = 1024, h = sheet.height = w / 2
  const ctx = sheet.getContext('2d')!, image = ctx.createImageData(w, h)
  const star = body.id === 'sol', gas = body.id === 'brume', haven = body.id === 'haven'
  const heights = new Float32Array(w * h)
  let peak = 1
  for (let y = 0; y < h; y++) {
    const lat = 90 - (y + .5) * 180 / h
    for (let x = 0; x < w; x++) {
      const lon = (x + .5) * 360 / w - 180
      let z: number
      if (star || gas) {
        const eddy = Math.sin(lon * DEG * 7 + Math.sin(lat * DEG * 14)) * Math.cos(lat * DEG * 5)
        const band = Math.cos(lat * DEG * 12 + eddy * .6)
        z = .54 + (gas ? .22 * band : .16 * eddy) + .085 * Math.sin(lat * 1.9 + eddy * 5 + Math.cos(lon * DEG * 27))
      } else z = elevation(body.id, lat, lon)
      heights[y * w + x] = z
      if (z > peak) peak = z
    }
  }
  const tint = Number.parseInt(body.color.slice(1), 16)
  const red = tint >> 16, green = tint >> 8 & 255, blue = tint & 255
  let seed = body.id.charCodeAt(0)
  for (let i = 0; i < heights.length; i++) {
    const z = heights[i], f = z / peak
    const west = heights[i % w ? i - 1 : i + w - 1], north = heights[i < w ? i : i - w]
    seed = Math.imul(1664525, seed) + 1013904223 | 0
    const grain = seed / 2147483648
    const edge = Math.floor(z / 500) !== Math.floor(north / 500) && Math.floor(z / 500) !== Math.floor(west / 500)
    const slope = clamp((z * 2 - west - north) / peak, -.24, .24)
    const shade = 1 + slope * .83 + grain * .065 - (edge ? .095 : 0)
    let r: number, g: number, b: number
    if (haven) {
      const pole = Math.abs(1 - 2 * Math.floor(i / w) / h)
      if (pole > .8) {
        r = 116 + f * 74; g = 153 + f * 53; b = 176 + f * 40
      } else if (f < .37) {
        const coast = (f / .37) ** 5
        r = 10 + coast * 36; g = 46 + f * 66 + coast * 56; b = 78 + f * 82 + coast * 41
      } else {
        const sand = clamp((.41 - f) * 25, 0, 1), rock = clamp((f - .53) * 3, 0, 1)
        r = 51 + rock * 128 + sand * 94; g = 102 + rock * 45 + sand * 42; b = 80 + rock * 34 + sand * 31
      }
    } else {
      r = red * (.22 + .68 * f); g = green * (.22 + .68 * f); b = blue * (.24 + .72 * f)
    }
    const j = i * 4
    image.data[j] = r * shade; image.data[j + 1] = g * shade; image.data[j + 2] = b * shade; image.data[j + 3] = 255
  }
  ctx.putImageData(image, 0, 0)
  return sheet
}

// Fit the full plate carrée map at 1×. At higher zoom more of the viewport
// becomes useful, without doubling the world or panning beyond the poles.
export function frame(w: number, h: number, center: Geo, zoom: number): Frame {
  const width = Math.max(1, w - (w < 520 ? 14 : 72)), height = Math.max(1, h - (h < 225 ? 8 : 36))
  const scale = Math.min(width / 360, height / 180) * zoom
  const cw = Math.min(width, scale * 360), ch = Math.min(height, scale * 180)
  const pole = Math.max(0, 90 - ch / (2 * scale))
  return { x: (w - cw) / 2, y: (h - ch) / 2, w: cw, h: ch, scale, lon: wrap(center.lon), lat: clamp(center.lat, -pole, pole) }
}

export function position(box: Frame, p: Geo): Pixel {
  return { x: box.x + box.w / 2 + wrap(p.lon - box.lon) * box.scale, y: box.y + box.h / 2 - (p.lat - box.lat) * box.scale }
}

export function locationAt(box: Frame, p: Pixel): Geo | undefined {
  const { x, y, w, h, scale } = box
  if (p.x < x || p.x > x + w || p.y < y || p.y > y + h) return
  return { lon: wrap(box.lon + (p.x - x - w / 2) / scale), lat: clamp(box.lat - (p.y - y - h / 2) / scale, -90, 90) }
}

function shadow(ctx: Paint, box: Frame, sun: Geo) {
  const anti = position(box, { lat: 0, lon: sun.lon + 180 })
  const sd = Math.sin(sun.lat * DEG), cd = Math.cos(sun.lat * DEG)
  // Solve the solar elevation equation for the two hour angles at each
  // latitude, including continuous polar day/night. Tile across the date line.
  for (const altitude of [0, -4, -9]) {
    const path = new Path2D(), threshold = Math.sin(altitude * DEG)
    for (const side of [-1, 1]) {
      for (let i = 0, rows = Math.ceil(box.h / 2); i <= rows; i++) {
        const y = box.y + (side < 0 ? i : rows - i) * box.h / rows
        const lat = (box.lat + (box.y + box.h / 2 - y) / box.scale) * DEG
        const angle = Math.acos(clamp((Math.sin(lat) * sd - threshold) / (Math.cos(lat) * cd), -1, 1)) / DEG
        path.lineTo(anti.x + side * angle * box.scale, y)
      }
    }
    ctx.fillStyle = altitude === 0 ? '#030b21a1' : '#02091a36'
    for (const offset of [-360, 0, 360]) {
      ctx.save(); ctx.translate(offset * box.scale, 0); ctx.fill(path); ctx.restore()
    }
  }
}

function grid(ctx: Paint, box: Frame) {
  const { x, y, w, h, scale, lat, lon } = box
  const step = [1, 2, 5, 10, 15, 30, 45, 60, 90].find(d => d * scale >= 50) ?? 90
  ctx.font = `10px ${mono}`; ctx.fillStyle = '#9cb1c1'; ctx.lineWidth = 1
  ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'
  for (let a = Math.ceil((lon - w / scale / 2) / step) * step; a <= lon + w / scale / 2; a += step) {
    const u = Math.round(x + w / 2 + (a - lon) * scale) + .5
    ctx.strokeStyle = wrap(a) === 0 ? '#b9e8ff55' : '#b9e8ff26'
    ctx.beginPath(); ctx.moveTo(u, y); ctx.lineTo(u, y + h); ctx.stroke()
    if (y >= 16 && u > 18 && u < x * 2 + w - 18) ctx.fillText(`${Math.abs(wrap(a))}°${wrap(a) < 0 ? 'W' : wrap(a) > 0 ? 'E' : ''}`, u, y - 3)
  }
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle'
  for (let a = Math.ceil((lat - h / scale / 2) / step) * step; a <= lat + h / scale / 2; a += step) {
    const v = Math.round(y + h / 2 - (a - lat) * scale) + .5
    ctx.strokeStyle = a === 0 ? '#e8f7ff77' : '#b9e8ff26'
    ctx.beginPath(); ctx.moveTo(x, v); ctx.lineTo(x + w, v); ctx.stroke()
    if (x >= 32 && v > 5 && v < y * 2 + h - 5) ctx.fillText(`${Math.abs(a)}°${a < 0 ? 'S' : a > 0 ? 'N' : ''}`, x - 6, v)
  }
  ctx.strokeStyle = '#849eaf72'; ctx.strokeRect(x, y, w, h)
}

// Join along the shorter longitude arc. A segment crossing the map seam
// has a clipped copy on both sides, never a line through the entire map.
function line(ctx: Paint, box: Frame, points: Geo[], color: string, dash: number[], width: number) {
  const world = box.scale * 360
  ctx.beginPath()
  let prev = position(box, points[0])
  ctx.moveTo(prev.x, prev.y)
  for (let i = 1; i < points.length; i++) {
    const p = position(box, points[i]), dx = p.x - prev.x
    if (Math.abs(dx) > world / 2) {
      const shift = Math.sign(dx) * world
      ctx.lineTo(p.x - shift, p.y); ctx.moveTo(prev.x + shift, prev.y)
    }
    ctx.lineTo(p.x, p.y); prev = p
  }
  ctx.setLineDash(dash)
  ctx.strokeStyle = '#03111f99'; ctx.lineWidth = width + 2; ctx.stroke()
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); ctx.setLineDash([])
}

function ring(ctx: Paint, box: Frame, p: Geo, radius: number, color: string) {
  if (radius * box.scale / DEG < 2) return
  const lat = p.lat * DEG, c = Math.cos(radius), s = Math.sin(radius)
  const points: Geo[] = []
  for (let i = 0; i <= 180; i++) {
    const a = 2 * i * DEG
    const dest = Math.asin(clamp(Math.sin(lat) * c + Math.cos(lat) * s * Math.cos(a), -1, 1))
    const delta = Math.atan2(Math.sin(a) * s * Math.cos(lat), c - Math.sin(lat) * Math.sin(dest))
    points.push({ lat: dest / DEG, lon: p.lon + delta / DEG })
  }
  line(ctx, box, points, color, [4, 4], 1.4)
}

export function draw(ctx: Paint, box: Frame, chart: Chart, cursor?: Pixel) {
  const { body, texture, focus, track, sun, target } = chart
  const { x, y, w, h, scale } = box
  const world = 360 * scale
  ctx.clearRect(0, 0, w + x * 2, h + y * 2)
  ctx.save()
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip()
  for (const offset of [-360, 0, 360]) {
    const left = x + w / 2 + (offset - 180 - box.lon) * scale
    if (left < x + w && left + world > x) ctx.drawImage(texture, left, y + h / 2 + (box.lat - 90) * scale, world, world / 2)
  }
  if (sun && chart.night) shadow(ctx, box, sun)
  ctx.restore()
  grid(ctx, box)
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip()
  ctx.lineJoin = 'round'; ctx.lineCap = 'round'
  if (chart.footprint && focus) ring(ctx, box, focus, horizon(body, focus.altitude), '#f2faffbd')
  if (track) {
    // A returning equatorial track retraces part of the dashed arc.
    line(ctx, box, track.past, ice, [5, 5], 5)
    line(ctx, box, track.future, mint, [], 2)
  }
  const labels: { x: number; y: number; w: number }[] = []
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = `600 ${w < 475 ? 10 : 11}px ${mono}`
  function label(p: Pixel, text: string, color: string, below = false) {
    if (p.x < x || p.x > x + w || p.y < y || p.y > y + h) return
    const width = ctx.measureText(text).width + 10
    if (width > w) return
    const u = clamp(p.x - width / 2, x + 1, x + w - width - 1)
    for (const d of below ? [20, -20, 40, -40] : [-20, 20, -40, 40]) {
      const v = p.y + d
      if (v < y + 9 || v > y + h - 9 || labels.some(l => Math.abs(l.y - v) < 19 && l.x < u + width + 3 && l.x + l.w + 3 > u)) continue
      labels.push({ x: u, y: v, w: width })
      ctx.fillStyle = '#04101ee6'; ctx.beginPath(); ctx.roundRect(u, v - 8, width, 16, 4); ctx.fill()
      ctx.fillStyle = color; ctx.fillText(text, u + 5, v + .5)
      break
    }
  }
  function dot(p: Pixel, radius: number, color: string, stroke = ink) {
    ctx.beginPath(); ctx.arc(p.x, p.y, radius, 0, Math.PI * 2)
    ctx.fillStyle = color; ctx.fill(); ctx.strokeStyle = stroke; ctx.lineWidth = 1.7; ctx.stroke()
  }
  if (sun && chart.night) {
    const p = position(box, sun)
    ctx.strokeStyle = gold; ctx.lineWidth = 1.5; ctx.beginPath()
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4, dx = Math.cos(a), dy = Math.sin(a)
      ctx.moveTo(p.x + 6 * dx, p.y + 6 * dy); ctx.lineTo(p.x + 9 * dx, p.y + 9 * dy)
    }
    ctx.stroke(); dot(p, 4, gold)
  }
  const origin = focus && position(box, focus)
  if (focus && origin) label(origin, focus.name.slice(0, 23), mint)
  if (target) label(position(box, target), target.name, amber, true)
  for (const l of chart.landmarks) {
    const p = position(box, l)
    if (l.radius) ring(ctx, box, l, l.radius / body.radius, amber)
    dot(p, 4, l.radius ? amber : ice)
    if (l.name !== target?.name) label(p, l.name, l.radius ? amber : ice, true)
  }
  if (target) dot(position(box, target), 7, '#ffae5526', amber)
  function marker(v: Vehicle) {
    const p = position(box, v)
    if (v !== focus) label(p, v.name.slice(0, 23), ice)
    ctx.save(); ctx.translate(p.x, p.y)
    if (v.kind === 'Ship') {
      if (v === focus && track) {
        const next = track.future[1]
        ctx.rotate(Math.atan2(wrap(next.lon - v.lon), next.lat - v.lat))
      }
      ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(6, 6); ctx.lineTo(0, 3); ctx.lineTo(-6, 6); ctx.closePath()
    } else {
      ctx.rotate(Math.PI / 4); ctx.beginPath(); ctx.rect(-4.5, -4.5, 9, 9)
    }
    ctx.lineWidth = 2; ctx.strokeStyle = ink; ctx.stroke(); ctx.fillStyle = v === focus ? mint : ice; ctx.fill(); ctx.restore()
  }
  for (const v of chart.vehicles) if (v !== focus) marker(v)
  if (focus && origin) { marker(focus); dot(origin, 11, '#0000', mint) }
  let nearest: Fix | undefined
  if (track) {
    const final = track.future[track.future.length - 1]
    if (track.end) {
      const p = position(box, final)
      dot(p, 4, amber); label(p, `${track.end} +${clock(final.dt)}`, amber)
    }
    let best = 10
    if (cursor) {
      // Interpolate between fixes so a zoomed-in path remains inspectable
      // even when adjacent samples are many screen pixels apart.
      for (const series of [track.future, track.past]) {
        let p = position(box, series[0])
        for (let i = 1; i < series.length; i++) {
          const a = series[i - 1], b = series[i], next = position(box, b)
          const dx = wrap(b.lon - a.lon) * scale, dy = next.y - p.y
          const start = Math.abs(cursor.x - p.x) < Math.abs(cursor.x - next.x) ? p.x : next.x - dx
          const f = clamp(((cursor.x - start) * dx + (cursor.y - p.y) * dy) / (dx * dx + dy * dy || 1), 0, 1)
          const d = Math.hypot(start + dx * f - cursor.x, p.y + dy * f - cursor.y)
          if (d < best) {
            best = d
            nearest = { lat: a.lat + (b.lat - a.lat) * f, lon: wrap(a.lon + dx * f / scale),
              altitude: a.altitude + (b.altitude - a.altitude) * f, dt: a.dt + (b.dt - a.dt) * f, lit: f < .5 ? a.lit : b.lit }
          }
          p = next
        }
      }
    }
    const count = w > 620 ? 5 : 3
    for (let i = 1; i < count; i++) {
      const fix = track.future.find(p => p.dt >= final.dt * i / count)!
      const p = position(box, fix)
      if (origin && Math.hypot(p.x - origin.x, p.y - origin.y) < 28) continue
      dot(p, 3, fix.lit ? gold : ice)
      if (w > 365) label(p, `+${clock(fix.dt)}`, mint)
    }
    if (nearest) dot(position(box, nearest), 4, '#fff')
  }
  ctx.restore()
  return nearest
}
