import assert from 'node:assert/strict'
import test from 'node:test'
import { elevation, groundVelocity, spin, terrainHeight } from '../sim/environment.ts'
import { createFlight, designs, engines, mass } from '../sim/flight.ts'
import { add, DEG, dot, G0, norm, sub } from '../sim/math.ts'
import { bodies, coastLimit, patch, propagate } from '../sim/orbit.ts'
import type { Body, State } from '../sim/types.ts'
import { lune, orbital, vesper, type Journey } from '../ops/endurance/navigation.ts'

const DAY = 86400
function parking(b: Body, altitude: number, phase: number): State {
  const r = b.radius+altitude, v = Math.sqrt(b.mu/r), c = Math.cos(phase), s = Math.sin(phase)
  return {r:[r*c,r*s,0], v:[-v*s,v*c,0]}
}

function verifyApproach(craft: State, target: State) {
  const distance = norm(sub(craft.r,target.r)), speed = norm(sub(craft.v,target.v))
  assert.ok(distance > 5.5 && distance < 6.5, `port range ${distance} m`)
  assert.ok(speed < .001, `port speed ${speed} m/s`)
}

// Fly the submitted vectors using the ordinary SOI detector, not the
// planner's departure and encounter estimates. Resolve changes of frame
// on the first microsecond tick across each boundary.
function transit(epoch: number, leg: Journey, origin: number, target: number, partition: number) {
  const {haven,iris,vesper,cinder} = bodies
  const craft = {...propagate(parking(haven,40e6,origin),haven.mu,leg.depart),body:haven.id,t:epoch+leg.depart}
  const events: { body: string; time: number }[] = []
  const vehicle = createFlight({...designs.skiff,payload:1500}), stage = vehicle.stages[0]
  let elapsed = 0, cost = 0
  for (const {offset,dv} of leg.burns) {
    assert.ok(offset >= elapsed && offset <= leg.duration)
    while (elapsed < offset) {
      const b = bodies[craft.body]
      const next = Math.min(offset, elapsed + partition, elapsed + coastLimit(craft))
      const at = (s: number) => ({...propagate(craft,b.mu,s-elapsed),body:b.id,t:epoch+leg.depart+s})
      let hi = Math.round(next*1e6), lo = Math.round(elapsed*1e6)
      assert.ok(hi > lo)
      if (patch(at(hi/1e6))) {
        while (hi-lo > 1) {
          const mid = Math.floor((hi+lo)/2)
          if (patch(at(mid/1e6))) hi = mid
          else lo = mid
        }
      }
      const end = at(hi/1e6)
      if (b === haven) assert.ok(norm(end.r) > iris.distance+iris.soi)
      if (b === vesper) assert.ok(norm(end.r) > cinder.distance+cinder.soi)
      if (patch(end)) events.push({body:end.body,time:end.t-epoch})
      Object.assign(craft,end)
      elapsed = hi/1e6
    }
    cost += norm(dv)
    stage.fuel -= mass(vehicle) * -Math.expm1(-norm(dv)/(engines[stage.engine].isp*G0))
    assert.ok(stage.fuel > 0, 'loaded single-stage skiff exhausted')
    craft.v = add(craft.v,dv)
  }
  assert.equal(elapsed,leg.duration)
  assert.ok(cost < 2200, `transfer cost ${cost} m/s`)
  assert.deepEqual(events.map(e=>e.body),['sol','vesper'])
  verifyApproach(craft,propagate(parking(vesper,15e6,target),vesper.mu,leg.depart+leg.duration))
  return events[0].time
}

test('two loaded departures cross the Haven SOI in distinct windows and brake outside Cinder by day 450', () => {
  for (const [epoch,origin,target] of [[0,0,0],[1.735*DAY,0,0],[5*DAY,0,0],[27314.25,2.7,-1.2]]) {
    for (const window of [0,1] as const) {
      const leg = vesper(epoch,window,origin,target)
      assert.ok(leg.depart > 0 && leg.depart+leg.duration < 450*DAY)
      const center = (14.37204265 + window*260.94026846)*DAY - epoch
      const crossing = transit(epoch,leg,origin,target,Infinity)
      assert.ok(Math.abs(crossing-center) < 5*DAY)
      const divided = transit(epoch,leg,origin,target,18037)
      assert.ok(Math.abs(divided-crossing) < .000002)
    }
  }
})

test('Lune shuttle clears relief on ascent and returns to the moving pad under braking', () => {
  const b = bodies.lune, altitude = 40000, phase = .75
  for (const [epoch,longitude] of [[0,0],[178549.142,-10],[5*DAY,134]]) {
    const pad = (t: number) => {
      const angle = longitude*DEG + t*spin(b), radius = b.radius+elevation(b.id,0,longitude)
      const r: State['r'] = [radius*Math.cos(angle),radius*Math.sin(angle),0]
      return {r,v:groundVelocity(b,r)}
    }
    const depot = (t: number) => propagate(parking(b,altitude,phase),b.mu,t)
    let earliest = 3*DAY
    for (const down of [false,true,false,true]) {
      const leg = lune(epoch,earliest,down,longitude,altitude,phase)
      const [first,last] = leg.burns, t = epoch+leg.depart
      assert.ok(leg.depart >= earliest)
      assert.ok(norm(first.dv) + norm(last.dv) < 750)
      const start = down ? depot(leg.depart) : pad(t)
      start.v = add(start.v,first.dv)
      if (!down) assert.ok(dot(start.r,start.v) > 0)
      const height = (p: State,dt: number) => norm(p.r)-b.radius-terrainHeight(b,p.r,t+dt,norm(p.r))
      for (let s = 0.25; s < last.offset; s++) {
        assert.ok(height(propagate(start,b.mu,s),s) > 0, `terrain strike after ${s}s`)
      }
      const end = propagate(start,b.mu,last.offset)
      end.v = add(end.v,last.dv)
      if (!down) {
        verifyApproach(end,depot(leg.depart+leg.duration))
      } else {
        const gap = height(end,last.offset)
        assert.ok(gap > .5 && gap < .7)
        let lo = 0, hi = leg.duration-last.offset
        while (hi-lo > 1e-6) {
          const mid = (lo+hi)/2
          if (height(propagate(end,b.mu,mid),last.offset+mid) > 0) lo = mid
          else hi = mid
        }
        const contact = propagate(end,b.mu,hi), site = pad(t+last.offset+hi)
        assert.ok(height(contact,last.offset+hi) <= 0)
        assert.ok(norm(sub(contact.r,site.r)) < .01)
        assert.ok(norm(sub(contact.v,site.v)) < 2)
      }
      earliest = leg.depart+leg.duration+4000
    }
  }
})

test('same-body tug phases both ways with the receiving port still ahead of contact', () => {
  const b = bodies.lune, low = {altitude:40000,phase:1.14}, high = {altitude:100000,phase:-.9}
  let earliest = 57034
  for (const [from,to] of [[low,high],[high,low]]) {
    const leg = orbital(b.id,earliest,from,to), [first,last] = leg.burns
    assert.ok(leg.depart >= earliest && leg.depart < earliest + DAY)
    const start = propagate(parking(b,from.altitude,from.phase),b.mu,leg.depart)
    start.v = add(start.v,first.dv)
    const end = propagate(start,b.mu,last.offset)
    const port = propagate(parking(b,to.altitude,to.phase),b.mu,leg.depart+leg.duration)
    assert.ok(dot(sub(end.r,port.r),sub(end.v,port.v)) < 0)
    end.v = add(end.v,last.dv)
    verifyApproach(end,port)
    earliest = leg.depart+leg.duration+3600
  }
  assert.throws(()=>orbital(b.id,earliest,low,{...low,phase:-2}),/distinct/)
})
