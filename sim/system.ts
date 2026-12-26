import { DEG } from './math.ts'
import type { Body } from './types.ts'

export interface Bounds {
  maxAttempts: number
  asteroids: number
  binarySeparation: number // m, semimajor axis of the relative orbit
  havenDistance: number // m
}
export interface Field {
  kind: 'star' | 'rock' | 'giant' | 'moon' | 'asteroid' | 'companion'
  solid: boolean
  eccentricity: number
  node: number // degrees
  peri: number // argument of periapsis, degrees
  relief: number // upper bound, m
  terrain: number // radians
  weather: number // uint32
  geology: number // radians
  gases: Record<string, number> // molar fractions
  j2: number
}
export interface System {
  version: 1
  seed: number
  bounds: Bounds
  bodies: Record<string, Body>
  fields: Record<string, Field>
  activity: number // stellar phase, cycles
  rejected: string[][]
  fingerprint: string
}

// Node's async resource chain, not the process, owns the binding. Browser
// clients consume reported frames or the historical catalogue only. Do not
// import a Node builtin into the client bundle, even transitively.
const hooks = typeof process === 'undefined' ? undefined : process.getBuiltinModule?.('node:async_hooks')
const contexts = hooks && new hooks.AsyncLocalStorage<System>()
export function currentSystem(): System | undefined { return contexts?.getStore() }

// A reopened snapshot has lost its property descriptors. Freeze the complete
// tree once per object identity, before any ephemeris cache can reference it.
const immutable = new WeakSet<System>()
export function sealSystem(s: System): System {
  if (!immutable.has(s)) {
    function lock(value: object) {
      for (const child of Object.values(value)) if (child && typeof child === 'object') lock(child)
      Object.freeze(value)
    }
    lock(s)
    immutable.add(s)
  }
  return s
}
export function withSystem<T>(s: System, fn: () => T): T {
  if (!contexts) throw new Error('Generated simulation requires a server invocation')
  if (s.version !== 1) throw new Error('Unsupported planetary system revision')
  return contexts.run(sealSystem(s), fn)
}
export function terrainLimit(id: string): number { return currentSystem()?.fields[id].relief ?? 5100 }
export function composition(id: string): Record<string, number> {
  const s = currentSystem()
  if (!s) throw new Error('Composition requires a generated system')
  return s.fields[id].gases
}

// Equal-latitude kilometre claims. Evaluate at the cell centre, never at the
// first drill, so two visitors agree even near a pole or across the date line.
// Returns pristine quantities. Only the campaign custody ledger depletes them.
export function deposit(id: string, lat: number, lon: number) {
  const s = currentSystem()
  if (!s) throw new Error('Claims require a generated system')
  const r = s.bodies[id].radius, field = s.fields[id]
  const rows = Math.round(Math.PI*r/2000), row = Math.round(lat*rows/90)
  const phi = row*Math.PI/(2*rows), c = Math.cos(phi), z = Math.sin(phi)
  const columns = Math.max(1, 2*Math.round(Math.PI*r*c/1000))
  const column = (Math.round(lon*columns/360)%columns+columns)%columns
  const key = `${id}:${row}:${column}`
  if (!field.solid) return { key, kg: 0, ore: 0, grade: 0, bearing: 0 }
  const angle = column*2*Math.PI/columns, x = c*Math.cos(angle), y = c*Math.sin(angle)
  const phase = field.geology
  const wave = Math.sin(3*x+6*y+4*z+phase)*Math.cos(8*x-3*z-phase)
  const vein = Math.sin(12*x-5*y+6*z+phase+wave)
  // A young moon has a broad volatile-rich basin and a stripped shoulder.
  // Their position follows the tidal axis, with seed-dependent local veins.
  const basin = id === 'lune' ? c*Math.cos(angle+135*DEG)*Math.cos(phase) : 0
  const grade = id === 'lune' ? .41+.37*Math.tanh(10*basin)+.035*wave : .44+.22*wave+.1*vein
  const total = Math.round(16000+4200*wave+2200*vein)
  const kg = Math.round(total*grade)
  const bearing = 25+275*(.5+.5*Math.sin(phase+13*z+9*x*c))**2
  return { key, kg, ore: total-kg, grade: kg/total, bearing }
}
