import assert from 'node:assert/strict'
import test from 'node:test'
import { berthLimit, makeBerth, maneuverBerth, relativeReadings, tickBerths, unberth } from '../sim/berth.ts'
import { groundVelocity, terrainHeight } from '../sim/environment.ts'
import { drift, mass } from '../sim/flight.ts'
import { add, cross, DEG, dot, norm, scale, sub, unit } from '../sim/math.ts'
import { start, type Run } from '../sim/missions.ts'
import { bodies } from '../sim/orbit.ts'
import { alignRig, mechanicalAction, properties } from '../sim/rig.ts'
import { apply, fromBody } from '../sim/rotation.ts'
import type { Design, Flight, Vec } from '../sim/types.ts'
import { balance, current, switchShip, tickUniverse, vessels } from '../sim/universe.ts'

function vehicle(coupler: 'probe' | 'drogue' | 'universal'): Design {
  return { name:coupler, payload:0, legs:false, shield:false, chutes:0,
    stages:[{engine:'wisp',engines:1,tank:'pod',tanks:1}],
    build:{ modules:[{kind:'port',at:[0,0,2],coupler},{kind:'rcs',at:[0,0,0]}] } }
}

function rendezvous(range: number, second: 'probe' | 'drogue' = 'drogue') {
  const r = start('test','program',vehicle('probe'),false,4,true,[vehicle(second)])
  r.universe!.links = []; balance(r)
  const [a,b] = vessels(r), radius = 950000, speed = Math.sqrt(bodies.haven.mu*(2/radius-1/990000))
  for (const {flight:f} of [a,b]) {
    f.r = [radius,0,f === r.flight ? 0 : range]
    f.v = [0,speed*Math.cos(28*DEG),speed*Math.sin(28*DEG)]
    f.status = 'flying'; f.controls.mode = 'hold'; f.axis = [0,0,f === r.flight ? 1 : -1]
    alignRig(f); makeBerth(f)
  }
  return { r,a,b }
}

function coast(r: Run, steps: number) {
  for (let i = 0; i < steps; i++) {
    drift(r.flight,.1); tickUniverse(r,.1); tickBerths(r,.1)
  }
}
function angular(f: Flight) {
  return fromBody(f.rig!.q,apply(properties(f),f.rig!.omega))
}
function totals(a: Flight, b: Flight) {
  const ma = mass(a), mb = mass(b)
  return { v:add(scale(a.v,ma),scale(b.v,mb)), r:add(scale(a.r,ma),scale(b.r,mb)),
    angular:add(add(angular(a),angular(b)),scale(cross(sub(b.r,a.r),sub(b.v,a.v)),ma*mb/(ma+mb))) }
}

test('inclined eccentric rescue: coast to a spinning port, damp before latch, conserve both momenta through re-root and release', () => {
  const {r,a,b} = rendezvous(16)
  b.flight.rig!.sas = false; b.flight.rig!.omega = [0,0,.0004]
  b.flight.r[0] -= .025; b.flight.v[2] -= .01
  maneuverBerth(r,{op:'approach',id:'v2'})
  mechanicalAction(a.flight,{op:'rcs',x:0,y:0,z:.14})
  assert.ok(berthLimit(r) <= .1)
  for (let i = 0; i < 900 && relativeReadings(a,b).gap > .28; i++) coast(r,1)
  const contact = relativeReadings(a,b)
  assert.ok(contact.gap > .24 && contact.gap <= .28 && contact.closing > .14)
  assert.ok(Math.abs(contact.rollError) > 1)
  maneuverBerth(r,{op:'capture'})
  assert.throws(() => maneuverBerth(r,{op:'latch'}),/settling/)
  coast(r,12)
  const saved: Run = JSON.parse(JSON.stringify(r))
  coast(saved,24)
  const [left,right] = vessels(saved), f = left.flight, g = right.flight
  const settled = relativeReadings(left,right), previous = totals(f,g), kg = mass(f)+mass(g)
  const separate = properties(f).inertia[0]+properties(g).inertia[0]
  assert.ok(settled.captured && Math.abs(settled.gap) < .01 && Math.abs(settled.rollError) < .1)
  maneuverBerth(saved,{op:'latch'})
  assert.equal(mass(f),kg)
  assert.ok(properties(f).inertia[0] > separate)
  assert.ok(norm(sub(angular(f),previous.angular)) < 1e-6)
  assert.equal(relativeReadings(left,right).latched,1)
  switchShip(saved,'v2')
  assert.ok(norm(sub(angular(g),previous.angular)) < 1e-6)
  unberth(saved,'v1')
  const after = totals(f,g)
  assert.ok(norm(sub(after.r,previous.r)) < 1e-4)
  assert.ok(norm(sub(after.v,previous.v)) < 1e-6)
  assert.ok(norm(sub(after.angular,previous.angular)) < 1e-6)
  assert.ok(dot(unit(sub(g.r,f.r)),sub(g.v,f.v)) > .24)
  coast(saved,5)
  assert.ok(relativeReadings(left,right).gap > .35)
})

test('capture requires a complementary ring, corridor, controlled tip speeds, keyed roll and angular alignment', () => {
  const incompatible = rendezvous(7,'probe')
  assert.equal(relativeReadings(incompatible.a,incompatible.b).compatible,0)
  assert.throws(() => maneuverBerth(incompatible.r,{op:'approach',id:'v2'}),/compatible/)
  const {r,a,b} = rendezvous(7), f = a.flight, g = b.flight
  maneuverBerth(r,{op:'approach',id:'v2'})
  const tip: Vec = [0,0,2+Math.cbrt(75/480)-properties(f).center[2]]
  const close = () => maneuverBerth(r,{op:'capture'})
  g.r = add(f.r,add(scale(tip,2),[.25,0,.2]))
  g.v = add(f.v,[0,0,-.1])
  assert.equal(relativeReadings(a,b).corridor,0)
  assert.throws(close,/corridor/)
  g.r[0] = f.r[0]
  for (const dv of [[0,0,-.21],[0,.06,-.1],[0,0,.01]] as Vec[]) {
    g.v = add(f.v,dv); assert.throws(close,/speed/)
  }
  g.v = add(f.v,[0,0,-.1])
  g.rig!.omega = [0,0,.03]
  assert.throws(close,/angular/)
  g.rig!.omega = [0,0,0]; g.rig!.q = [Math.cos(12*DEG),Math.sin(12*DEG),0,0]
  assert.throws(close,/keys/)
  g.axis = [Math.sin(8*DEG),0,-Math.cos(8*DEG)]; alignRig(g)
  g.r = add(f.r,sub(add(tip,[0,0,.2]),fromBody(g.rig!.q,tip)))
  assert.throws(close,/axes/)
  g.r = scale(f.r,-1)
  assert.deepEqual(relativeReadings(a,b),{})
})

test('swept port contact damages equipment and rebounds; high-speed traversal cannot tunnel through a ship', () => {
  for (const speed of [1,60]) {
    const {r,a,b} = rendezvous(speed === 1 ? 7 : 30), f = a.flight, g = b.flight
    g.v = add(f.v,[0,0,-speed])
    const before = totals(f,g)
    g.r[2] -= speed; f.t++; g.t++
    tickBerths(r,1)
    assert.ok(g.r[2] > f.r[2] && g.v[2] > f.v[2])
    assert.ok(norm(sub(totals(f,g).v,before.v)) < 1e-6)
    if (speed === 1) {
      assert.equal(g.status,'flying')
      assert.equal(relativeReadings(a,b).compatible,0)
    } else assert.deepEqual([...r.universe!.losses].sort(),['v1','v2'])
  }
})

test('two untargeted background craft can strike each other without moving the distant active craft', () => {
  const tug = vehicle('universal')
  tug.build!.modules!.push({kind:'port',at:[2,0,0]})
  const r = start('test','program',tug,false,0,true,[vehicle('probe'),vehicle('drogue')])
  r.universe!.links = []; balance(r)
  const [a,b,c] = vessels(r)
  for (const s of [a,b,c]) {
    const f = s.flight
    f.status = 'flying'; f.r = [950000,s === a ? 50000 : 0,s === c ? 30 : 0]
    f.axis = [0,0,s === c ? -1 : 1]; alignRig(f); makeBerth(f)
  }
  const anchor = [...a.flight.v]
  c.flight.v = add(b.flight.v,[0,0,-60]); c.flight.r[2] = -30
  tickBerths(r,1)
  assert.deepEqual([...r.universe!.losses].sort(),['v2','v3'])
  assert.deepEqual(a.flight.v,anchor)
})

test('a carried payload disconnects on the rotating surface, including at the pole', () => {
  const r = start('test','program',vehicle('probe'),false,0,true,[vehicle('drogue')])
  const body = bodies.lune, f = r.flight
  f.status = 'landed'; f.body = 'lune'; f.r = [0,0,body.radius]; f.axis = [0,0,1]; alignRig(f)
  for (const s of vessels(r)) makeBerth(s.flight)
  balance(r)
  unberth(r,'v2')
  const peer = r.universe!.others[0], g = peer.flight
  assert.ok(norm(sub(g.r,current(r).flight.r)) > 4)
  assert.ok(Math.abs(norm(g.r)-body.radius-terrainHeight(body,g.r,g.t,norm(g.r))) < 1e-6)
  assert.deepEqual(g.v,groundVelocity(body,g.r))
  assert.equal(berthLimit(r),Infinity)
})
