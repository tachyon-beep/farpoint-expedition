// Operator-side planning for patched, equatorial development flights only.
// Inputs are the published ephemerides and initial elements, never the fleet.
import { elevation, spin } from '../../sim/environment.ts'
import { add, DEG, dot, norm, scale, sub, unit } from '../../sim/math.ts'
import { bodies, coastLimit, elements, ephemeris, propagate, transfer } from '../../sim/orbit.ts'
import type { Body, State, Vec } from '../../sim/types.ts'

export interface Journey {
  depart: number // mission elapsed seconds
  duration: number
  burns: { offset: number; dv: Vec }[] // seconds after departure, BCI m/s
}

interface Parking { altitude: number; phase: number } // metres, radians at mission start
const TAU = 2 * Math.PI, DAY = 86400, standOff = 6
const tick = (s: number) => Math.round(s * 1e6) / 1e6
const motion = (b: Body, r: number) => Math.sqrt(b.mu / r**3)
const axis = (a: number): Vec => [Math.cos(a), Math.sin(a), 0]
const east = (a: number): Vec => [-Math.sin(a), Math.cos(a), 0]

// First phase alignment at/after earliest; either orbit may be the faster.
function alignment(earliest: number, phase: number, rate: number) {
  const period = TAU / Math.abs(rate), first = phase / rate
  return tick(first + Math.ceil((earliest - first) / period) * period)
}

/** Hohmann transfer between different coplanar circular levels, free of intervening moons. */
export function orbital(body: string, earliest: number, from: Parking, to: Parking): Journey {
  const b = bodies[body], r = b.radius + from.altitude, d = b.radius + to.altitude
  if (r === d || Math.min(r,d) <= b.radius + b.atmosphere || Math.max(r,d) >= b.soi) {
    throw new Error('Need distinct circular orbits in vacuum inside one SOI')
  }
  const n = motion(b,r), m = motion(b,d), duration = tick(Math.PI / motion(b,(r+d)/2))
  // Approach from ahead going up (the depot overtakes us), behind going down.
  const shift = Math.sign(d-r) * standOff / d
  const depart = alignment(earliest, to.phase - from.phase + m*duration + shift - Math.PI, n-m)
  const angle = from.phase + n*depart, v = scale(east(angle), n*r*Math.sqrt(2*d/(r+d)))
  const end = propagate({r:scale(axis(angle),r),v}, b.mu, duration)
  return {depart, duration, burns:[
    {offset:0, dv:sub(v,scale(east(angle),n*r))},
    {offset:duration, dv:sub(scale(east(to.phase + m*(depart+duration)),m*d),end.v)},
  ]}
}

/** Equatorial Lune pad (longitude in degrees) ↔ prograde depot. Times exclude port operations. */
export function lune(epoch: number, earliest: number, down = false, longitude = 0, altitude = 40000, phase = 0): Journey {
  const b = bodies.lune, w = spin(b), site = longitude*DEG + w*epoch
  const r = b.radius + elevation(b.id,0,longitude) + (down ? .6 : 0), d = b.radius + altitude
  if (d <= r || d >= b.soi) throw new Error('Need a depot above the pad within Lune orbit')
  const n = motion(b,d)
  // Pick a steep outward component to clear terrain, then solve for the
  // tangential component from energy and angular momentum at apoapsis d.
  const energy = 2*b.mu*(1/r - 1/d), up = .82*Math.sqrt(energy)
  const along = Math.sqrt((energy-up*up)/(1-(r/d)**2)), apoSpeed = along*r/d
  const start: State = {r:[r,0,0],v:[up,along,0]}
  const flight = tick(elements(start,b).toApoapsis!)
  const apo = propagate(start,b.mu,flight).r, sweep = Math.atan2(apo[1],apo[0])
  if (down) {
    // Reflect the rising arc about the apsis and run it in reverse. Kill
    // horizontal motion relative to the pad before the final free fall.
    const depart = alignment(earliest, site - phase + w*flight - sweep, n-w)
    const angle = phase+n*depart, end = site+w*(depart+flight)
    const arrival = propagate({r:scale(axis(angle),d),v:scale(east(angle),apoSpeed)},b.mu,flight)
    const brake = sub(add(scale(east(end),w*r),scale(axis(end),-.1)),arrival.v)
    return {depart, duration:tick(flight+2), burns:[
      {offset:0,dv:scale(east(angle),apoSpeed-n*d)}, {offset:flight,dv:brake},
    ]}
  }
  const depart = alignment(earliest, phase - site + n*flight + standOff/d - sweep, w-n)
  const angle = site+w*depart, v = add(scale(axis(angle),up),scale(east(angle),along))
  const arrival = propagate({r:scale(axis(angle),r),v},b.mu,flight)
  return {depart, duration:flight, burns:[
    {offset:0,dv:sub(v,scale(east(angle),w*r))},
    {offset:flight,dv:sub(scale(east(phase+n*(depart+flight)),n*d),arrival.v)},
  ]}
}

// Local planar shooting: differentiate propagated end position w.r.t. the
// two burn components. The initial estimates already lie near the desired
// branch. Reject a miss rather than treating a requested ETA as an arrival.
function shoot(start: State, mu: number, dt: number, target: Vec) {
  let v = start.v
  const coast = (velocity: Vec) => propagate({r:start.r, v:velocity},mu,dt)
  for (let i = 0; i < 10; i++) {
    const end = coast(v), miss = sub(target,end.r)
    if (norm(miss) < .001) return {dv:sub(v,start.v),end}
    const step = .001
    const a = sub(coast(add(v,[step,0,0])).r,end.r), b = sub(coast(add(v,[0,step,0])).r,end.r)
    const det = a[0]*b[1] - a[1]*b[0]
    v = add(v,[step*(miss[0]*b[1]-miss[1]*b[0])/det, step*(a[0]*miss[1]-a[1]*miss[0])/det, 0])
  }
  throw new Error('Transfer correction failed to converge')
}

// Closest time to the requested date when the station radius has the
// specified bearing relative to the Sun→planet line.
function slot(b: Body, r: number, phase: number, bearing: number, epoch: number, date: number) {
  const n = motion(bodies.sol,b.distance), rate = motion(b,r)-n
  return alignment(date - Math.PI/rate, b.phase*DEG + epoch*n + bearing - phase, rate)
}

/** Haven 40,000 km altitude → Vesper 15,000 km altitude. Full planetary epoch in seconds. */
export function vesper(epoch: number, window: 0|1, havenPhase = 0, vesperPhase = 0): Journey {
  const {sol,haven,vesper:dest} = bodies
  const ideal = transfer({...ephemeris(haven.id,epoch),body:sol.id,t:epoch},dest.id)
  const synodic = TAU / (motion(sol,haven.distance) - motion(sol,dest.distance))
  const center = ideal.wait + window*synodic
  const r = haven.radius+40e6, d = dest.radius+15e6, n = motion(haven,r), m = motion(dest,d)
  // Leave on the outward side of the depot, beyond Iris's entire orbital
  // band. Aim roughly prograde in Sol, accounting for finite escape energy.
  const depart = slot(haven,r,havenPhase,.55,epoch,center-DAY)
  const angle = havenPhase + n*depart, t0 = epoch + depart
  const escape = Math.sqrt(ideal.deltaV**2 + 2*haven.mu*(1/r - 1/haven.soi))
  const v = scale(unit(ephemeris(haven.id,t0).v),escape)
  const outbound = {r:scale(axis(angle),r),v,body:haven.id,t:t0}
  const exit = coastLimit(outbound), edge = propagate(outbound,haven.mu,exit)
  const home = ephemeris(haven.id,t0+exit), correction = 2*DAY
  const cruise = propagate({r:add(edge.r,home.r),v:add(edge.v,home.v)},sol.mu,correction-exit)

  // Target the leading side of Vesper near the station's retrograde-facing
  // tangent, temporarily ignoring focusing by the destination. The approach
  // burn inside its SOI below corrects that approximation, not the host.
  const arrive = slot(dest,d,vesperPhase,2.3,epoch,depart+ideal.flightTime)
  const duration = tick(arrive-depart), bearing = vesperPhase + m*arrive
  const station = {r:scale(axis(bearing),d),v:scale(east(bearing),m*d)}
  const goal = add(ephemeris(dest.id,t0+duration).r,station.r)
  const solar = shoot(cruise,sol.mu,duration-correction,goal)
  const transit = {r:cruise.r,v:add(cruise.v,solar.dv)}
  function relative(offset: number) {
    const craft = propagate(transit,sol.mu,offset-correction), planet = ephemeris(dest.id,t0+offset)
    return {r:sub(craft.r,planet.r),v:sub(craft.v,planet.v)}
  }
  let lo = duration-4*DAY, hi = duration
  if (norm(relative(lo).r) <= dest.soi) throw new Error('Unbracketed Vesper approach')
  while (hi-lo > 1e-7) {
    const mid = (lo+hi)/2
    if (norm(relative(mid).r) > dest.soi) lo = mid
    else hi = mid
  }
  const approach = tick(hi+5400), inbound = propagate(relative(hi),dest.mu,approach-hi)
  const intercept = shoot(inbound,dest.mu,duration-approach,station.r)
  const ahead = unit(sub(station.v,intercept.end.v))
  const capture = shoot(inbound,dest.mu,duration-approach,add(station.r,scale(ahead,standOff)))
  if (dot(capture.end.r,capture.end.v) >= 0) throw new Error('Capture would pass inside the high station orbit')
  return {depart,duration,burns:[
    {offset:0,dv:sub(v,scale(east(angle),r*n))},
    {offset:correction,dv:solar.dv},
    {offset:approach,dv:capture.dv},
    {offset:duration,dv:sub(station.v,capture.end.v)},
  ]}
}
