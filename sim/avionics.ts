import { bodies, elements } from './orbit.ts'
import { telemetry } from './flight.ts'
import { powerView } from './operations.ts'
import type { Run } from './missions.ts'
import type { Vec } from './types.ts'

// Noise keyed to mission and sampling epoch, not number/order of API reads.
// Slow calibration bias does not average away across consecutive packets.
function error(seed: number, channel: number, epoch: number) {
  let x = seed ^ Math.imul(channel, 0x45d9f3b) ^ Math.imul(epoch, 0x7f4a7c15)
  x = Math.imul(x ^ x>>>16, 0x7feb352d)
  x = Math.imul(x ^ x>>>15, 0x846ca68b)
  return ((x ^ x>>>16)>>>0) / 2**31 - 1
}
const rounded = (x: number, scale = 1) => Math.round(x * scale) / scale

interface Packet {
  measuredAt: number; lightTime: number | null; body: { radius: number; mu: number; atmosphere: number }
  status: string; position: Vec; velocity: Vec; altitude: number; periapsis: number; apoapsis: number | null
  period: number | null; toApoapsis: number | null; toPeriapsis: number | null
  fuel: number; charge: number; capacity: number; arrays: string; sunlight: boolean; economy: boolean
  records: number; downlinked: number; throttle: number; acceleration: number; reserve: number; mode: string; sequenceHalted: boolean
}

function sampleInstruments(r: Run): Packet {
  const f = r.flight, body = bodies[f.body], p = powerView(r), t = telemetry(f)
  function offset(channel: number) {
    return .65*error(r.seed,channel,-1) + .35*error(r.seed,channel,Math.floor(f.t/3))
  }
  const position = f.r.map((x,i)=>rounded(x + 20*offset(i+1))) as Vec
  const velocity = f.v.map((x,i)=>rounded(x + .14*offset(i+4),100)) as Vec
  const orbit = elements({ r:position, v:velocity },body)
  return { measuredAt:rounded(f.t,10), lightTime:p.latency == null ? null : rounded(p.latency,100),
    body:{ radius:body.radius, mu:body.mu, atmosphere:body.atmosphere }, status:f.status,
    position, velocity, altitude:rounded(Math.hypot(...position) - body.radius),
    periapsis:rounded(orbit.periapsis), apoapsis:orbit.apoapsis === null ? null : rounded(orbit.apoapsis),
    period:orbit.period === null ? null : rounded(orbit.period), toApoapsis:orbit.toApoapsis === null ? null : rounded(orbit.toApoapsis),
    toPeriapsis:orbit.toPeriapsis === null ? null : rounded(orbit.toPeriapsis),
    fuel:t.fuel ? Math.max(0,rounded(t.fuel*(1+.007*offset(7)),10)) : 0,
    charge:Math.min(p.capacity,Math.max(0,rounded(p.charge+offset(8)))), capacity:p.capacity,
    arrays:p.arrays, sunlight:p.sunlight, economy:p.economy, records:p.records.length, downlinked:p.downlinked.length,
    throttle:f.controls.throttle, acceleration:rounded(t.thrust*f.controls.throttle/t.mass + .003*offset(9),1000),
    reserve:rounded(t.stageDeltaV*(1+.008*offset(10))), mode:f.controls.mode, sequenceHalted:f.events.at(-1)?.text.startsWith('Sequence stopped') ?? false }
}
export interface Radio {
  last: Packet | null; connected: boolean; roundTrips: number; uplinkSeconds: number; downlinkSeconds: number
}
export function radioStart(run: Run): Radio {
  const connected = !!powerView(run).link
  return { last: connected ? sampleInstruments(run) : null, connected, roundTrips:0, uplinkSeconds:0, downlinkSeconds:0 }
}

// Commands in a batch execute onboard after one uplink. Advancing ground time
// during blackout needs no contact. A reply is a snapshot at emission, not a
// sample magically taken at the later reception epoch.
export function transmit(run: Run, wait: (seconds:number)=>void, idle: boolean) {
  const radio = run.radio!
  const path = powerView(run)
  if (!path.link) {
    if (idle) return
    throw new Error('No uplink. Advance time until link before sending commands.')
  }
  const delay = path.latency!
  radio.uplinkSeconds += delay
  wait(delay)
}
export function receive(run: Run, wait:(seconds:number)=>void) {
  const radio = run.radio!
  radio.connected = false
  if (run.flight.status === 'destroyed' || run.frontier!.failure) return
  const path = powerView(run)
  if (!path.link) return
  radio.last = sampleInstruments(run)
  radio.roundTrips++
  radio.downlinkSeconds += path.latency!
  wait(path.latency!)
  radio.connected = !!powerView(run).link
}
