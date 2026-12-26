import type { Environment, FrontierAction, FrontierView, Site, StopEvent } from './frontier.ts'
import type { Build, ProgramAction, ProgramView } from './program.ts'
import type { Rig } from './rig.ts'
import type { Plant } from './plant.ts'
import type { Precision } from './precision.ts'
import type { Berth } from './berth.ts'
// All vectors are body-centred inertial, +Z north. SI units; angles in degrees.
export type Vec = [number, number, number]
export interface State { r: Vec; v: Vec }
export interface Body {
  id: string; name: string; color: string; mu: number; radius: number; rotation: number // seconds
  soi: number; atmosphere: number; rho: number; scaleHeight: number
  parent: string | null; distance: number; phase: number; inclination: number
}
export interface Orbit {
  apoapsis: number | null; periapsis: number; period: number | null; eccentricity: number
  inclination: number; toApoapsis: number | null; toPeriapsis: number | null; energy: number
}
export interface StageSpec { engine: string; engines: number; tank: string; tanks: number }
export interface Design {
  build?: Build
  name: string; payload: number; shield: boolean; legs: boolean; chutes: number
  stages: StageSpec[] // firing order
}
export interface Stage extends StageSpec { fuel: number; capacity: number; dry: number }
export type Mode = 'pitch' | 'prograde' | 'retrograde' | 'normal' | 'antinormal' | 'radial' | 'inward' | 'surfaceRetrograde' | 'hold'
export interface Controls { throttle: number; mode: Mode; pitch: number; heading: number }
export interface Flight extends State {
  plant?: Plant
  precision?: Precision
  berth?: Berth
  rig?: Rig
  env?: Environment
  t: number; body: string; design: Design; stages: Stage[]; controls: Controls; axis: Vec
  status: 'pad' | 'flying' | 'landed' | 'destroyed'; chute: 'packed' | 'armed' | 'open' | 'cut'
  heat: number; ablator: number; peakQ: number; peakG: number; peakHeat: number
  maxAltitude: number; expended: number // integrated engine delta-v
  events: { t: number; text: string }[]
}
export interface Telemetry {
  mass: number; fuel: number; thrust: number; twr: number; deltaV: number; stageDeltaV: number
  altitude: number; speed: number; surfaceSpeed: number; vertical: number; horizontal: number
  pitch: number; heading: number; q: number; g: number; density: number; lat: number; lon: number
  orbit: Orbit
}
export type Action =
  | ProgramAction
  | FrontierAction
  | { op: 'control'; throttle?: number; mode?: Mode; pitch?: number; heading?: number }
  | { op: 'advance'; seconds: number; until?: 'apoapsis' | 'periapsis' | 'soi' | 'empty' | 'altitudeAbove' | 'altitudeBelow' | 'apoapsisAbove' | 'touchdown' | StopEvent; value?: number; stopOnTimeout?: boolean }
  | { op: 'at'; time: number }
  | { op: 'guard'; metric: 'fuel' | 'deltaV' | 'charge' | 'heat' | 'q' | 'altitude' | 'vertical' | 'distance' | 'time' | 'periapsis' | 'apoapsis' | 'surfaceSpeed' | 'link' | 'sunlight'; min?: number; max?: number }
  | { op: 'stage' | 'chute' | 'cut' | 'dock' | 'undock' | 'sample' | 'transmit' }
  | { op: 'burn'; prograde: number; radial?: number; normal?: number; delay?: number; throttle?: number }
  | { op: 'ascent'; altitude: number; heading?: number }
  | { op: 'circularize'; at: 'apoapsis' | 'periapsis' | 'now' }
  | { op: 'land' }
export interface Goal { text: string; achieved: boolean }
export interface Mission { id: string; name: string; brief: string; goals: Goal[] }
export interface Station extends State { name: string; distance: number; relativeSpeed: number }
export interface View {
  universe?: ProgramView
  frontier?: FrontierView
  id: string; revision: number; flight: Flight; telemetry: Telemetry; mission: Mission; score: number
  outcome: 'active' | 'success' | 'failed'; station: Station | null; docked: boolean; samples: string[]
  calls: number; assists: boolean
}
export interface Scenario { id: string; name: string; brief: string; design: string; start: string; frontier?: boolean; deadline?: number; budget?: number; site?: Site; program?: boolean; payloads?: string[] }
export interface Catalog {
  scenarios: Scenario[]; bodies: Record<string, Body>; designs: Record<string, Design>
  engines: Record<string, { name: string; mass: number; thrust: number; isp: number; seaIsp: number }>
  tanks: Record<string, { name: string; dry: number; capacity: number }>
}
