import type { Design, Flight, Orbit, State, Vec } from './types.ts'
import type { Operations } from './frontier.ts'

// Mount coordinates in metres in the vehicle frame (+Z nose). An omitted build
// uses classic dynamics. A build, even an empty one, requests rigid dynamics.
export const equipment = {
  port: { name: 'Universal coupler', mass: 75, price: 500 },
  cabin: { name: 'Four-seat habitat', mass: 480, price: 1800 },
  wheels: { name: 'Rover bogies', mass: 130, price: 920 },
  drill: { name: 'Core drill', mass: 110, price: 1600 },
  refinery: { name: 'Propellant reactor', mass: 240, price: 2400 },
  hopper: { name: '500 kg ore bin', mass: 60, price: 440 },
  battery: { name: '1.2 kWh pack', mass: 45, price: 380 },
  relay: { name: 'Repeater dish', mass: 35, price: 600 },
  lab: { name: 'Imaging spectrometer', mass: 65, price: 1250 },
  wheel: { name: 'Torque wheel', mass: 55, price: 580 },
  rcs: { name: 'Translation jets', mass: 45, price: 490 },
  wing: { name: 'Fin pair', mass: 90, price: 420 },
  brace: { name: 'Structural truss', mass: 80, price: 360 },
  radiator: { name: 'Heat exchanger', mass: 50, price: 550 },
  workshop: { name: 'Repair bay', mass: 150, price: 1300 },
} as const
export type ModuleKind = keyof typeof equipment
export interface Build {
  modules?: { kind: ModuleKind; at: Vec; coupler?: 'universal' | 'probe' | 'drogue' }[]
  // One entry per displaced part; indices are zero-based in original firing order.
  mounts?: { stage: number; kind: 'engine' | 'tank'; index: number; at: Vec }[]
  crew?: string[]; supplies?: number; spares?: number
}
export interface ManualAction { op: 'attitude'; sas?: boolean; torque?: Vec; gimbal?: [number, number] }
export interface JetAction { op: 'rcs'; x: number; y: number; z: number }
export interface FeedAction { op: 'feed'; from: number; to: number; kg: number }
export type MechanicAction = ManualAction | JetAction | FeedAction
export type SurfaceAction =
  | {op: 'drive'; heading: number; meters: number}
  | {op: 'prospect'}
  | {op: 'mine' | 'refine'; kg: number}
  | {op: 'eva'; crew: string; meters: number; heading: number}
export interface OreSite { body: string; lat: number; lon: number; grade: number; remaining: number }
export interface Manifest {
  id: string; launched: number; crew: string[]; supplies: number; spares: number
  examined?: boolean
  ore: number; mined: number; made: number; driven: number; walked: number
  surveyed: OreSite[]; starvation: number; lost: string[]
}
export interface Stored {
  ship: Manifest; flight: Flight; power: Operations; samples: string[]; sent: string[]
}
export interface Program {
  active: Manifest; others: Stored[]; target: string | null; links: [string,string][]
  sites: OreSite[]; serial: number; captures: number; exchanged: number; crewMoved: string[]; sampleMoves: string[]
  launches: number; losses: string[]; anomalies: number; repairs: number; stationSeconds: number
  fuelDelivered: number; supplyDelivered: number; data: string[]; landed: string[]; liftoffs: string[]
  rejoined: boolean; orbitalSamples: string[]; launchesJoined: number[]; inBand?: string
}
export interface Track extends State {
  design?: Design; remainingStages: number; fuelCapacity: number
  hull?: { q: [number,number,number,number]; arrays: boolean; gear: boolean; brake: boolean; chute: Flight['chute']; failed: string[] }
  id: string; name: string; body: string; status: Flight['status']; mass: number; fuel: number
  ports: number; seats: number; crew: string[]; supplies: number; spares: number; ore: number; samples: string[]
  charge: number; capacity: number; linked: boolean; range: number | null; speed: number | null
  orbit: Orbit; distress: string | null; equipment: ModuleKind[]
}
export interface ProgramView extends Omit<Program, 'others' | 'sites'> {
  ships: Track[]; seats: number; ports: number; scoop: number; hoursLeft: number | null
}
export type ProgramAction = MechanicAction | SurfaceAction
  | {op:'launch'; design: Design; payloads?: Design[]}
  | {op:'switch' | 'release'; id:string}
  | {op:'move'; id:string; resource:'samples' | 'crew' | 'fuel' | 'supplies' | 'ore' | 'spares' | 'charge'; take?:boolean; amount?:number; name?:string}
  | {op:'inspect' | 'repair'}

export function count(f: Flight, kind: ModuleKind) {
  let n = 0
  for (const mod of f.design.build?.modules ?? []) if (mod.kind === kind) n++
  if (n && f.rig) for (const p of f.rig.parts) if (p.kind === kind) {
    const circuit=f.rig.hull?.mounts[p.id]
    if (circuit && kind==='brace' && !p.id.startsWith('module:')) continue
    if (p.failed || circuit && kind!=='brace' && kind!=='cabin' && kind!=='hopper' && kind!=='wing' &&
        (!circuit.linked || !circuit.powered)) n--
  }
  return n
}
export const seats = (f: Flight) => 2 + 4 * count(f, 'cabin')
export const storesMass = (s: Manifest, samples: string[]) => 85 * s.crew.length + s.supplies + 5 * s.spares + s.ore + 2 * samples.length
export function manifest(id: string, f: Flight): Manifest {
  const b = f.design.build
  return { id, launched: f.t, crew: [...b?.crew ?? []], supplies: b?.supplies ?? 0, spares: b?.spares ?? 0, ore: 0, mined: 0, made: 0,
    driven: 0, walked: 0, surveyed: [], starvation: 0, lost: [] }
}
