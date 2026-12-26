import { z } from 'zod'
import { addInertia, balanceBerths, conjugate, matingRotation, portPair, registerMate, type Compound, type Mate, type Pair } from './assembly.ts'
import { groundVelocity, terrainHeight } from './environment.ts'
import { event, mass } from './flight.ts'
import { add, clamp, cross, DEG, dot, norm, scale, sub, unit } from './math.ts'
import type { Run } from './missions.ts'
import { bodies } from './orbit.ts'
import { count, type Stored } from './program.ts'
import { alignRig, mechanicalAction, properties, type Rig } from './rig.ts'
import { apply, compose, fromBody, inverse, toBody, type Quaternion, type Tensor } from './rotation.ts'
import type { Flight, Vec } from './types.ts'
import { balance, dockShip, lose, release, trackShip, vessels } from './universe.ts'

const port = z.int().min(0).max(31).optional()
export const berthSchema = z.discriminatedUnion('op',[
  z.strictObject({ op:z.literal('approach'), id:z.string().min(1).max(40), port, peerPort:port }),
  z.strictObject({ op:z.literal('capture') }), z.strictObject({ op:z.literal('latch') }), z.strictObject({ op:z.literal('backoff') }),
])
export type BerthAction = z.infer<typeof berthSchema>
export const berthGuide = {
  design:'Port normal = mount vector from hull hub, face one module radius beyond mount. Use [0,0,2] for an exposed nose. Universal mates any; otherwise probe to drogue. Clear the approach of other parts.',
  navigation:'Same-body LOS: range and rangeRate to 100 km; port solutions within 250 m. XYZ and Vxyz are target minus own mating face position and inertial velocity (including spin), in own port frame, +Z outward. Positive closing = -portVz. Angular errors in degrees; six keys, roll modulo 60°.',
  approach:'approach {id,port?,peerPort?} tracks and selects exposed free ports (zero-based port order; defaults to first compatible pair). No autopilot. Use attitude and RCS (body m/s). Stay inside both forward cones: transverse offset ≤0.12 + 0.15 × axial gap (m).',
  capture:'capture with engines off, gap 0–0.4 m, lateral ≤0.12 m, closing 0–0.2 m/s, transverse ≤0.05 m/s, alignment ≤5°, roll error ≤8°, relative spin ≤1°/s. Keep still through soft capture; latch after ≥3 s when settled. Only a hard link permits transfer.',
  separation:'backoff before contact spends RCS for 0.2 m/s retreat; during soft capture opens the grapple with spring recoil. Use release {id} after latching. Surface disconnect deploys horizontally; new docking requires flight.',
}

interface Selection { id: string; port: number; peerPort: number; since?: number; passive?: boolean }
export interface Berth {
  selection?: Selection; mates: Mate[]
  // Linked ships share an inertial COM. origin is its position in this member's body frame.
  root?: string; origin?: Vec; compound?: Compound
  radius: number; previous: { r: Vec; q: Quaternion; body: string; center: Vec }
}
const nose: Vec = [0,0,1], key: Vec = [1,0,0], zero: Vec = [0,0,0]
const center = (f: Flight) => f.berth?.origin ?? properties(f,true).center
const spin = (f: Flight) => fromBody(f.rig!.q,f.rig!.omega)
const rootId = (s: Stored) => s.flight.berth!.root ?? s.ship.id
function root(all: Stored[], s: Stored) {
  const id = s.flight.berth!.root
  return id && id !== s.ship.id ? all.find(x => x.ship.id === id)! : s
}

// Store the start of each physical sweep in the save, never in a process-local cache.
function snapshot(f: Flight) {
  return { body:f.body, r:[...f.r] as Vec, q:[...f.rig!.q] as Quaternion, center:center(f) }
}
export function makeBerth(f: Flight): Berth {
  let radius = 1.5
  for (const part of f.rig!.parts) radius = Math.max(radius,norm(part.at)+Math.max(part.radius,part.height/2))
  return f.berth = { mates:[], radius, previous:snapshot(f) }
}

function geometry(a: Flight, b: Flight, {left,right}: Pair) {
  const qa = a.rig!.q, qb = b.rig!.q
  const ra = fromBody(qa,sub(left.tip,center(a))), rb = fromBody(qb,sub(right.tip,center(b)))
  const d = add(sub(b.r,a.r),sub(rb,ra)), wa = spin(a), wb = spin(b)
  const v = add(sub(b.v,a.v),sub(cross(wb,rb),cross(wa,ra)))
  const frame = compose(qa,left.q), peer = compose(qb,right.q)
  const [portX,portY,gap] = toBody(frame,d), [portVx,portVy,portVz] = toBody(frame,v)
  const [x,y,z] = scale(toBody(frame,fromBody(peer,nose)),-1)
  const [i,j] = toBody(frame,fromBody(peer,key)), roll = Math.atan2(j,i)/DEG
  const alignment = Math.acos(clamp(z,-1,1))/DEG, lateral = Math.hypot(portX,portY)
  const [u,w,h] = toBody(peer,d)
  const corridor = gap >= 0 && h <= 0 && lateral <= .12+.15*gap && Math.hypot(u,w) <= .12-.15*h
  const readings = { portX, portY, portZ:gap, gap, lateral, portVx, portVy, portVz, closing:-portVz,
    pitchError:Math.atan2(-y,Math.hypot(x,z))/DEG, yawError:Math.atan2(x,z)/DEG,
    rollError:roll-60*Math.round(roll/60), alignment, spin:norm(sub(wb,wa))/DEG, corridor:Number(corridor) }
  return { d, v, roll, readings }
}

/** Local rendezvous radar; no signal across body boundaries or behind the limb. */
export function relativeReadings(s: Stored, target: Stored): Record<string,number> {
  const a = s.flight, b = target.flight
  if (a === b || a.body !== b.body || a.status === 'destroyed' || b.status === 'destroyed') return {}
  const d = sub(b.r,a.r), range = norm(d)
  if (range > 100_000) return {}
  const line = unit(d), along = -dot(a.r,line)
  if (along > 0 && along < range && norm(add(a.r,scale(line,along))) < bodies[a.body].radius) return {}
  const data: Record<string,number> = { range, rangeRate:dot(sub(b.v,a.v),line) }
  if (range > 250 || !a.berth || !b.berth) return data
  const mate = a.berth.mates.find(m => m.id === target.ship.id)
  const pick = a.berth.selection?.id === target.ship.id ? a.berth.selection : undefined
  const pair = portPair(a,b,(mate ?? pick)?.port,(mate ?? pick)?.peerPort,!!mate)
  data.latched = Number(!!mate); data.captured = Number(pick?.since !== undefined)
  data.settle = pick?.since === undefined ? 0 : a.t-pick.since
  data.compatible = Number(!!pair && !pair.left.failed && !pair.right.failed)
  if (pair) Object.assign(data,geometry(a,b,pair).readings)
  return data
}

// Moment about the pair's common centre, not about the planet (which would
// subtract enormous, nearly equal orbital momenta at each capture).
function momentum(a: Flight, b: Flight) {
  const l = (f: Flight) => fromBody(f.rig!.q,apply(properties(f),f.rig!.omega))
  const ma = mass(a), mb = mass(b), fraction = mb/(ma+mb), reduced = ma*fraction
  const d = sub(b.r,a.r), dv = sub(b.v,a.v)
  return { d, r:add(a.r,scale(d,fraction)), v:add(a.v,scale(dv,fraction)),
    angular:add(add(l(a),l(b)),scale(cross(d,dv),reduced)) }
}
function powered(f: Flight) {
  return f.controls.throttle > 0 || !!f.precision?.ionWatts
}
function clear(a: Flight, b: Flight, message: string) {
  delete a.berth!.selection; delete b.berth!.selection
  event(a,message); event(b,message)
}

// Resolve common angular motion plus a specified relative translation. This
// also works in reverse when the separation springs extend off the COM line.
function shareMotion(a: Flight, b: Flight, v: Vec, angular: Vec, d: Vec, pull: Vec) {
  const ma = mass(a), mb = mass(b), fraction = mb/(ma+mb), reduced = ma*fraction
  const inertia: Tensor = { inertia:[0,0,0], products:[0,0,0] }
  addInertia(inertia,properties(a),a.rig!.q,reduced,d)
  addInertia(inertia,properties(b),b.rig!.q,0,zero)
  const omega = apply(inverse(inertia),sub(angular,scale(cross(d,pull),reduced)))
  const dv = add(cross(omega,d),pull)
  a.v = sub(v,scale(dv,fraction)); b.v = add(a.v,dv)
  for (const h of [a,b]) {
    h.rig!.omega = toBody(h.rig!.q,omega); h.rig!.tracking = false
  }
}

// Damp the compliant ring toward the nearest key. Translation is a bounded
// first-order damper on tip error, not a jump to coincident centres. Solve a
// common spin including the damper's orbital moment so internal forces cannot
// create linear or angular momentum. The scheduler limits contact to 0.1 s.
function settle(all: Stored[], left: Stored, right: Stored, pick: Selection, dt: number) {
  const f = left.flight, g = right.flight, a = root(all,left).flight, b = root(all,right).flight
  const pair = portPair(f,g,pick.port,pick.peerPort)
  if (!pair || a.body !== b.body || a.status !== 'flying' || b.status !== 'flying' || powered(a) || powered(b)) {
    clear(f,g,'Soft capture released · contact interrupted'); return
  }
  const pose = geometry(f,g,pair)
  if (norm(pose.d) > .55 || norm(pose.v) > .5 || pose.readings.spin > 2 || pose.readings.alignment > 7 || Math.abs(pose.readings.rollError) > 10) {
    clear(f,g,'Soft capture released · ring travel exceeded'); return
  }
  const p = momentum(a,b), q = g.rig!.q
  const goal = compose(f.rig!.q,matingRotation(pair.left,pair.right,pose.roll))
  const dq = compose(goal,conjugate(q)), k = (1-Math.exp(-2*dt))*(dq[3]<0 ? -1 : 1)
  const turn: Quaternion = [k*dq[0],k*dq[1],k*dq[2],1-Math.abs(k)+k*dq[3]]
  b.rig!.q = compose(turn,b.rig!.q); b.axis = fromBody(b.rig!.q,nose)
  if (b !== g) g.rig!.q = compose(turn,q)
  const error = geometry(f,g,pair).d, pull = scale(error,-Math.min(2,.25/norm(error)))
  shareMotion(a,b,p.v,p.angular,p.d,pull)
}

export function maneuverBerth(run: Run, action: BerthAction): void {
  const all = vessels(run), own = all[0], a = own.flight, state = a.berth!, pick = state.selection
  const id = action.op === 'approach' ? action.id : pick?.id
  const peer = all.find(s => s.ship.id === id)
  if (!peer || rootId(peer) === rootId(own)) throw new Error('Select another independent ship with approach')
  const g = peer.flight, b = root(all,peer).flight
  if (a.body !== b.body || a.status !== 'flying' || b.status !== 'flying') throw new Error('Dock in free flight about the same body')
  if (action.op === 'backoff') {
    const pair = portPair(a,g,pick!.port,pick!.peerPort,true)!
    const axis = fromBody(pair.left.q,nose)
    if (pick!.since === undefined) {
      const [x,y,z] = scale(axis,-.2)
      mechanicalAction(a,{op:'rcs',x,y,z}); delete state.selection
    } else {
      const p = momentum(a,b)
      shareMotion(a,b,p.v,p.angular,p.d,scale(fromBody(a.rig!.q,axis),.15))
      clear(a,g,'Soft capture aborted · spring release')
    }
    balance(run); return
  }
  const choice = action.op === 'approach' ? action : pick!
  const pair = portPair(a,g,choice.port,choice.peerPort)
  if (!pair) throw new Error('Need two exposed, working, free, compatible ports')
  if (action.op === 'approach' || action.op === 'capture') {
    if (all.some(s => s.flight.berth!.selection?.since !== undefined && (rootId(s) === rootId(own) || rootId(s) === rootId(peer)))) {
      throw new Error('Assembly already in soft capture')
    }
    if (action.op === 'approach') {
      trackShip(run,peer.ship.id)
      state.selection = { id:peer.ship.id, port:pair.left.index, peerPort:pair.right.index }; return
    }
  }
  if (powered(a) || powered(b)) throw new Error('Cut both drives before contact')
  if (own.power.outage) throw new Error('Docking actuator has no power')
  const { readings:r, roll, d, v } = geometry(a,g,pair)
  if (action.op === 'capture') {
    if (!r.corridor || r.gap > .4 || r.lateral > .12) throw new Error('Outside capture corridor or ring travel')
    if (r.closing < 0 || r.closing > .2 || Math.hypot(r.portVx,r.portVy) > .05) throw new Error('Unsafe port closing or transverse speed')
    if (r.alignment > 5 || Math.abs(r.rollError) > 8 || r.spin > 1) throw new Error('Misaligned port axes, keys or angular rates')
    pick!.since = a.t
    g.berth!.selection = { id:own.ship.id, port:pair.right.index, peerPort:pair.left.index, since:a.t, passive:true }
    event(a,`Soft capture · ${peer.ship.id}`); event(g,`Soft capture · ${own.ship.id}`); return
  }
  if (pick?.since === undefined || a.t-pick.since < 3-1e-8 || norm(d) > .025 || norm(v) > .035 || r.alignment > .5 || Math.abs(r.rollError) > .5 || r.spin > .25) {
    throw new Error('Wait for soft capture and at least 3 s of ring settling')
  }
  if ([a,g].some(f => count(f,'port') <= f.berth!.mates.length)) throw new Error('Repair failed couplers before latching')
  const p = momentum(a,b)
  // Program's legacy dockShip expects colocated point masses within 10 m.
  // Collapse only *after* physical capture, including long off-axis stacks.
  registerMate(own,peer,pair.left,pair.right,roll)
  clear(a,g,'Mechanical latches closed')
  a.r = g.r = p.r; a.v = g.v = p.v
  run.universe!.target = peer.ship.id
  dockShip(run)
  a.rig!.omega = apply(inverse(properties(a)),toBody(a.rig!.q,p.angular)); a.rig!.tracking = false
  balanceBerths(run)
  for (const s of all) if (rootId(s) === own.ship.id) s.flight.berth!.previous = snapshot(s.flight)
}

// Bounding volume about the common COM, also valid for asymmetric builds.
function extent(f: Flight) {
  const state = f.berth!
  return state.radius + (state.origin ? norm(state.origin) : state.radius)
}

/** Scheduler look-ahead. Swept part tests still catch a complete transit in one step. */
export function berthLimit(run: Run): number {
  if (!run.universe!.others.length) return Infinity
  const all = vessels(run)
  let limit = Infinity
  for (let i = 0; i < all.length; i++) for (let j = i+1; j < all.length; j++) {
    const a = all[i].flight, b = all[j].flight
    if (a.status !== 'flying' || b.status !== 'flying' || a.body !== b.body || rootId(all[i]) === rootId(all[j])) continue
    const margin = norm(sub(b.r,a.r))-extent(a)-extent(b)-25
    if (margin <= 0) return .1
    const relative = norm(sub(b.v,a.v))
    if (relative) limit = Math.min(limit,Math.max(.1,.75*margin/relative))
  }
  return limit
}

type Part = Rig['parts'][number]
interface Ball { arm: Vec; before: Vec; radius: number; part?: Part; port?: number }
// Hull and mounted modules are swept spheres; tanks and engines use the
// larger of transverse radius and half-height. Only build these up close.
function balls(f: Flight) {
  const prev = f.berth!.previous, c = center(f), q = f.rig!.q
  const items: Ball[] = []
  let portIndex = 0
  function put(at: Vec, radius: number, part?: Part) {
    const arm = fromBody(q,sub(at,c))
    const before = prev.body === f.body ? fromBody(prev.q,sub(at,prev.center)) : arm
    items.push({ arm, before, radius, part, port:part?.kind === 'port' ? portIndex++ : undefined })
  }
  put(zero,1.5)
  for (const p of f.rig!.parts) put(p.at,Math.max(p.radius,p.height/2),p)
  return items
}

// Earliest root on [0,1]. Projecting onto the line avoids subtracting nearly
// equal large numbers in the discriminant of a fast grazing intersection.
function sweep(start: Vec, step: Vec, radius: number) {
  if (dot(start,start) <= radius*radius) return 0
  const length2 = dot(step,step), toward = -dot(start,step)
  if (toward <= 0) return Infinity
  const t = toward/length2, closest = add(start,scale(step,t))
  const chord = radius*radius-dot(closest,closest)
  if (chord < 0) return Infinity
  const contact = t-Math.sqrt(chord/length2)
  return contact <= 1 ? Math.max(0,contact) : Infinity
}

interface Impact {
  a: Stored; b: Stored; left: Ball; right: Ball; t: number; n: Vec; depth: number
}

function encounter(a: Stored, b: Stored): Impact | undefined {
  const f = a.flight, g = b.flight, before = f.berth!.previous, other = g.berth!.previous
  const end = sub(g.r,f.r)
  const start = before.body === f.body && other.body === g.body ? sub(other.r,before.r) : end
  if (!Number.isFinite(sweep(start,sub(end,start),extent(f)+extent(g)))) return
  const left = balls(f), right = balls(g)
  let first: Impact | undefined
  for (const x of left) for (const y of right) {
    // Only the selected compliant rings can touch without a hull collision.
    const pick = f.berth!.selection
    if (pick?.since !== undefined && pick.id === b.ship.id && x.port === pick.port && y.port === pick.peerPort) continue
    const from = add(start,sub(y.before,x.before)), to = add(end,sub(y.arm,x.arm))
    const path = sub(to,from), radius = x.radius+y.radius
    const t = sweep(from,path,radius)
    if (t >= (first?.t ?? Infinity)) continue
    const contact = add(from,scale(path,t))
    const n = norm(contact) ? unit(contact) : unit(scale(path,-1))
    first = { a,b,left:x,right:y,t,n,depth:Math.max(0,radius-norm(contact)) }
  }
  return first
}

function damage(run: Run, all: Stored[], hit: Stored, part: Part | undefined, closing: number, impulse: number) {
  const f = hit.flight, id = rootId(hit)
  event(f,`Collision · ${part?.id ?? 'hull'} · ${closing.toFixed(2)} m/s`)
  if (closing < .5) return
  if (part) {
    part.failed = true
    part.load = Math.max(1,part.load)
    event(f,`${part.id} failed · impact`)
  } else if (f.env) f.env.damaged = true
  if (impulse/mass(root(all,hit).flight) < 4 && !(part?.kind === 'tank' && closing >= 2)) return
  for (const member of all) if (rootId(member) === id) {
    const g = member.flight
    g.status = 'destroyed'; g.controls.throttle = 0
    event(g,'Impact breach · vehicle lost')
    lose(run.universe!,member.ship,g)
  }
}

function collide(run: Run, all: Stored[], hit: Impact, dt: number) {
  const { a,b,left,right,n,t } = hit
  const f = root(all,a).flight, g = root(all,b).flight
  if (f.status !== 'flying' || g.status !== 'flying') return
  // Frictionless impact with a small rebound. Include both contact arms in
  // the effective inverse mass; equal and opposite impulses also spin hulls.
  function contact(h: Flight, ball: Ball, sign: number) {
    const arm = add(add(ball.before,scale(sub(ball.arm,ball.before),t)),scale(n,sign*ball.radius))
    const axis = toBody(h.rig!.q,cross(arm,n)), response = apply(inverse(properties(h)),axis)
    return { arm, response, compliance:1/mass(h)+dot(axis,response) }
  }
  const x = contact(f,left,1), y = contact(g,right,-1)
  const relative = add(sub(g.v,f.v),sub(cross(spin(g),y.arm),cross(spin(f),x.arm)))
  const closing = -dot(relative,n)
  if (closing <= 0) return
  const impulse = 1.15*closing/(x.compliance+y.compliance)
  function kick(h: Flight, response: Vec, sign: number, fraction: number) {
    const dv = sign*impulse/mass(h)
    h.v = add(h.v,scale(n,dv))
    h.r = add(h.r,scale(n,dv*(1-t)*dt+sign*fraction*(hit.depth+1e-6)))
    h.rig!.omega = add(h.rig!.omega,scale(response,sign*impulse))
    h.rig!.tracking = false
  }
  const fraction = mass(g)/(mass(f)+mass(g))
  kick(f,x.response,-1,fraction); kick(g,y.response,1,1-fraction)
  damage(run,all,a,left.part,closing,impulse)
  damage(run,all,b,right.part,closing,impulse)
}

/** Call once at the common endpoint after both active and background propagation. */
export function tickBerths(run: Run, dt: number): void {
  const u = run.universe!
  if (!u.others.length) {
    // A subsequent launch must not sweep the old craft all the way from its pad.
    run.flight.berth!.previous = snapshot(run.flight)
    return
  }
  const all = vessels(run)
  if (u.links.length || all.some(s => s.flight.berth!.root)) balanceBerths(run)
  let changed = false
  for (const s of all) {
    const pick = s.flight.berth!.selection
    if (pick?.since === undefined || pick.passive) continue
    const peer = all.find(o => o.ship.id === pick.id)!
    settle(all,s,peer,pick,dt); changed = true
  }
  const impacts: Impact[] = []
  for (let i = 0; i < all.length; i++) for (let j = i+1; j < all.length; j++) {
    const a = all[i], b = all[j], f = a.flight, g = b.flight
    if (f.body !== g.body || f.status !== 'flying' || g.status !== 'flying' || rootId(a) === rootId(b)) continue
    const hit = encounter(a,b)
    if (hit) impacts.push(hit)
  }
  if (impacts.length) {
    for (const hit of impacts.sort((a,b) => a.t-b.t)) collide(run,all,hit,dt)
    if (u.losses.length) u.links = u.links.filter(([a,b]) => !u.losses.includes(a) && !u.losses.includes(b))
    changed = true
  }
  if (changed && (u.links.length || u.losses.length)) balance(run)
  for (const s of all) s.flight.berth!.previous = snapshot(s.flight)
}

// Maximum extent of the complete component along the release rail.
function reach(all: Stored[], id: string, axis: Vec) {
  let r = 0
  for (const s of all) if (rootId(s) === id) {
    for (const ball of balls(s.flight)) r = Math.max(r,dot(axis,ball.arm)+ball.radius)
  }
  return r
}

/** Release an adjacent hard link without letting the two components overlap. */
export function unberth(run: Run, peerId: string): void {
  const all = vessels(run), own = all[0], a = own.flight, peer = all.find(s => s.ship.id === peerId)
  const mate = a.berth!.mates.find(m => m.id === peerId)
  if (!peer || !mate) throw new Error('Release an adjacent vessel')
  if (powered(a) || all.some(s => rootId(s) === own.ship.id && s.flight.berth!.selection?.since !== undefined)) {
    throw new Error('Cut propulsion and clear soft captures before release')
  }
  const g = peer.flight, ca = center(a), cb = center(g), r = a.r, v = a.v
  const angular = fromBody(a.rig!.q,apply(properties(a),a.rig!.omega))
  const pair = portPair(a,g,mate.port,mate.peerPort,true)!
  const axis = fromBody(compose(a.rig!.q,pair.left.q),nose)
  release(run,peerId)
  const other = root(all,peer), b = other.flight
  if (a.status === 'flying') {
    const da = fromBody(a.rig!.q,sub(center(a),ca)), db = fromBody(g.rig!.q,sub(center(g),cb))
    const baseline = sub(db,da)
    const limit = reach(all,own.ship.id,axis)+reach(all,other.ship.id,scale(axis,-1))
    const d = add(baseline,scale(axis,.3+Math.max(0,limit-dot(baseline,axis))))
    a.r = sub(r,scale(d,mass(b)/(mass(a)+mass(b)))); b.r = add(a.r,d)
    shareMotion(a,b,v,angular,d,scale(axis,.25))
  } else {
    // Surface jacks carry the reaction. Lower the departing stack upright
    // onto local terrain, offset tangentially even at a pole.
    const up = unit(r), east = unit(cross(Math.abs(up[2]) > .99 ? key : nose,up))
    let clearance = 0
    for (const s of all) if (rootId(s) === other.ship.id) clearance = Math.max(clearance,extent(s.flight))
    let distance = 2+reach(all,own.ship.id,east)+clearance
    // Additional landers use the same deployment strip, never the same spot.
    const parked = all.filter(s => s.flight.status === 'landed' && s.flight.body === a.body
      && rootId(s) !== other.ship.id && rootId(s) !== own.ship.id)
    for (let i = 0; i < parked.length;) {
      const h = parked[i++].flight, offset = sub(h.r,r), gap = clearance+extent(h)+2
      if (norm(sub(offset,scale(east,distance))) < gap) {
        distance = dot(offset,east)+gap
        parked.splice(i-1,1); i = 0
      }
    }
    const body = bodies[a.body], point = add(r,scale(east,distance))
    b.axis = unit(point); alignRig(b); b.rig!.omega = [0,0,0]
    b.r = scale(b.axis,body.radius+terrainHeight(body,point,b.t,norm(point)))
    b.v = groundVelocity(body,b.r)
  }
  balance(run)
  for (const s of all) if (rootId(s) === own.ship.id || rootId(s) === other.ship.id) s.flight.berth!.previous = snapshot(s.flight)
}
