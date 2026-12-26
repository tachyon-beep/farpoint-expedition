import { add, DEG, norm, scale, sub, unit } from './math.ts'
import type { Run } from './missions.ts'
import type { Stored } from './program.ts'
import { properties } from './rig.ts'
import { apply, compose, fromBody, initialAttitude, toBody, type Quaternion, type Tensor } from './rotation.ts'
import type { Flight, Vec } from './types.ts'
import { vessels } from './universe.ts'

const x: Vec = [1,0,0], y: Vec = [0,1,0], z: Vec = [0,0,1]
export const conjugate = ([i,j,k,w]: Quaternion): Quaternion => [-i,-j,-k,w]

// A port points out from the command hub through its mount. The six keys
// are indexed around this normal, with key zero on the local +X meridian.
interface Port {
  index: number; tip: Vec; q: Quaternion; coupler: 'universal' | 'probe' | 'drogue'; failed: boolean
}
export interface Mate { id: string; port: number; peerPort: number; rotation: Quaternion }
export interface Compound extends Tensor { center: Vec }

function ports(f: Flight, index?: number, occupied = false) {
  const available: Port[] = []
  let n = 0
  for (const p of f.rig!.parts) {
    if (p.kind !== 'port') continue
    const i = n++
    if (index !== undefined && index !== i) continue
    const circuit=f.rig!.hull?.mounts[p.id]
    if (!occupied && (p.failed || circuit && (!circuit.powered || !circuit.linked) || f.berth!.mates.some(m => m.port === i))) continue
    const mount = f.design.build!.modules![Number(p.id.slice('module:'.length))]
    const axis = norm(p.at) ? unit(p.at) : z
    const tip = add(p.at,scale(axis,p.radius))
    if (!occupied && norm(tip) < 1.5) continue // buried within the pressure hull
    available.push({ index:i, q:initialAttitude(axis), tip, coupler:mount.coupler ?? 'universal', failed:p.failed })
  }
  return available
}

export interface Pair { left: Port; right: Port }
export function portPair(a: Flight, b: Flight, port?: number, peerPort?: number, occupied = false): Pair | undefined {
  const peers = ports(b,peerPort,occupied)
  for (const left of ports(a,port,occupied)) for (const right of peers) {
    if (left.coupler === 'universal' || right.coupler === 'universal' || left.coupler !== right.coupler) return { left, right }
  }
}

// Positive roll measured about the active port's outward normal. A half
// turn around the transverse bisector opposes the normals and keys the ring.
export function matingRotation(left: Port, right: Port, roll: number): Quaternion {
  const half = Math.round(roll / 60) * 30 * DEG
  return compose(compose(left.q,[Math.cos(half),Math.sin(half),0,0]),conjugate(right.q))
}

export function registerMate(a: Stored, b: Stored, left: Port, right: Port, roll: number) {
  const rotation = matingRotation(left,right,roll)
  a.flight.berth!.mates.push({ id:b.ship.id, port:left.index, peerPort:right.index, rotation })
  b.flight.berth!.mates.push({ id:a.ship.id, port:right.index, peerPort:left.index, rotation:conjugate(rotation) })
}

// Rotate the symmetric tensor from the member's COM frame and shift to the
// root hub. rig.properties performs the one final shift to the system COM.
export function addInertia(total: Tensor, shape: Tensor, q: Quaternion, kg: number, offset: Vec) {
  const column = (axis: Vec) => fromBody(q,apply(shape,toBody(q,axis)))
  const a = column(x), b = column(y), c = column(z), [i,j,k] = offset
  total.inertia[0] += a[0] + kg*(j*j+k*k)
  total.inertia[1] += b[1] + kg*(i*i+k*k)
  total.inertia[2] += c[2] + kg*(i*i+j*j)
  total.products[0] += b[2] - kg*j*k
  total.products[1] += c[0] - kg*k*i
  total.products[2] += a[1] - kg*i*j
}

// Universe stores a single inertial COM trajectory per connected component.
// Each member retains its own body axes and the local coordinate of that COM,
// including after control transfers, fuel exchange and a split of the tree.
export function balanceBerths(run: Run) {
  const links = run.universe!.links, all = vessels(run)
  for (const s of all) {
    const state = s.flight.berth!
    delete state.compound; delete state.origin; delete state.root
    if (state.mates.length) state.mates = state.mates.filter(m => links.some(pair => pair.includes(s.ship.id) && pair.includes(m.id)))
  }
  if (!links.length) return
  const byId = new Map(all.map(s => [s.ship.id,s]))
  for (const [a,b] of links) {
    const left = byId.get(a)!, right = byId.get(b)!
    if (left.flight.berth!.mates.some(m => m.id === b)) continue
    // Payloads commissioned as an assembly have no free-flight encounter.
    const pair = portPair(left.flight,right.flight)
    if (!pair) throw new Error(`No exposed compatible payload ports on ${a} and ${b}`)
    registerMate(left,right,pair.left,pair.right,0)
  }
  for (const root of all) {
    const f = root.flight, state = f.berth!, rig = f.rig!
    if (state.root || !state.mates.length) continue
    const compound: Compound = { center:[0,0,0], inertia:[0,0,0], products:[0,0,0] }
    const nodes: { ship: Stored; hub: Vec; q: Quaternion }[] = [{ ship:root, hub:[0,0,0], q:[0,0,0,1] }]
    state.root = root.ship.id
    for (const node of nodes) {
      const parent = node.ship.flight
      for (const m of parent.berth!.mates) {
        const ship = byId.get(m.id)!, g = ship.flight, other = g.berth!
        if (other.root) continue
        other.root = root.ship.id
        const { left,right } = portPair(parent,g,m.port,m.peerPort,true)!
        const q = compose(node.q,m.rotation)
        const hub = add(node.hub,sub(fromBody(node.q,left.tip),fromBody(q,right.tip)))
        nodes.push({ ship, hub, q })
        const shape = properties(g,true), offset = add(hub,fromBody(q,shape.center))
        compound.center = add(compound.center,scale(offset,shape.kg))
        addInertia(compound,shape,q,shape.kg,offset)
        g.rig!.q = compose(rig.q,q)
        g.rig!.omega = toBody(q,rig.omega)
        g.rig!.tracking = rig.tracking
        g.axis = fromBody(g.rig!.q,z)
      }
    }
    compound.center = scale(compound.center,1/rig.attached)
    state.compound = compound
    const center = properties(f).center
    for (const node of nodes) node.ship.flight.berth!.origin = toBody(node.q,sub(center,node.hub))
  }
}
