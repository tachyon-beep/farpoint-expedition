import type { State, Vec } from './types.ts'

// Persistent Frontier state is separate from derived instruments and absent on classic saves.
export interface Environment {
  seed: number; brake: boolean; bank: number; lift: number; gear: boolean
  damaged: boolean; maxMach: number; maxLoad: number; released: number
}
export interface Weather {
  elevation: number; radar: number; slope: number; wind: Vec; airspeed: number; mach: number
  soundSpeed: number; angleOfAttack: number; heatFlux: number; biome: string; safeSpeed: number
}
export interface Probe extends State {
  deployedAt: number
  carrier?: string
  id: string; kind: 'relay' | 'surveyor' | 'tanker'; body: string; t: number; mass: number
  fuel: number; status: 'orbiting' | 'lost' | 'recovered'; deltaV: number
}
export interface Fleet {
  probes: Probe[]; target: string | null; stationFuel: number; transferred: number; deployed: number
}
export interface FleetView extends Fleet {
  remainingPayload: number; separation: number | null; inServiceRange: boolean
}
export interface Operations {
  charge: number; capacity: number; arrays: 'stowed' | 'tracking' | 'broken'; economy: boolean
  brownouts: number; outage: boolean; records: string[]; downlinked: string[]; eclipseSeconds: number
}
export interface PowerView extends Operations {
  sunlight: boolean; generation: number; draw: number; endurance: number | null; link: string | null
  latency: number | null; biome: string; science: number; solarDistance: number
}
export interface Site { name: string; body: string; lat: number; lon: number; radius: number }
export interface FrontierView {
  weather: Weather; fleet: FleetView; power: PowerView; site: (Site & { distance: number; bearing: number }) | null
  deadline: number | null; cost: number; budget: number | null; failure: string | null
}
export type FrontierAction =
  | { op: 'trim'; brake?: boolean; lift?: number; bank?: number; gear?: boolean }
  | { op: 'power'; arrays?: 'stowed' | 'tracking'; economy?: boolean }
  | { op: 'scan'; probe?: string }
  | { op: 'downlink' | 'recover' }
  | { op: 'deploy'; kind: Probe['kind']; separation?: number }
  | { op: 'target'; id: string | null }
  | { op: 'refuel'; kg: number }
  | { op: 'trimProbe'; id: string; prograde: number; radial?: number; normal?: number }
export type StopEvent = 'eclipse' | 'sunlight' | 'link' | 'relay' | 'blackout' | 'charged' | 'lowPower' | 'nearTarget' | 'overSite' | 'radarBelow' | 'heatAbove' | 'qAbove' | 'qBelow'
