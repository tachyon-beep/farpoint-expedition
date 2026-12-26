import assert from 'node:assert/strict'
import test from 'node:test'
import { inject, land, surface, transfer, type Fix } from '../ops/expedition/pilot.ts'
import { generate, withSystem } from '../ops/expedition/system.ts'
import { createFlight, designs, engines, mass, step } from '../sim/flight.ts'
import { DEG, dot, G0, norm, scale, sub } from '../sim/math.ts'
import { bodies } from '../sim/orbit.ts'
import type { Vec } from '../sim/types.ts'

const local:Fix={r:[110000,0,0],v:[0,Math.sqrt(1e9/110000),0],mu:1e9,radius:100000,body:'haven',spin:2*Math.PI/28800}
test('injection equilibrium, mass-independent braking and attitude saturation',()=>{
  const hold=inject(local,10000)
  assert.ok(hold.done&&norm(hold.acceleration)<1e-12)
  const radial=inject({...local,v:[8,local.v[1],0]},10000)
  assert.ok(!radial.done&&radial.acceleration[0]<0)
  const brake=transfer({...local,v:[180,0,0]},{r:[145000,0,0],v:[0,0,0]},12000)
  assert.ok(brake.acceleration[0]<-1)
  const terminal=land({...local,r:[100001,0,0],v:[-4,100001*local.spin,0]},surface(0,0),0,false,true)
  assert.ok(terminal.acceleration[0]>1)
})
test('real finite nozzle rotation, gravity and rocket mass budget converge on refinement',()=>withSystem(generate(42),()=>{
  const run=(h:number)=>{
    const f=createFlight({...designs.skiff,build:{}}),b=bodies.haven
    f.status='flying';f.r=[b.radius+20000,0,0];f.v=[0,0,0];f.controls.mode='hold';f.controls.throttle=.25
    f.rig!.swivel={axis:[1,0,0],aim:[0,1,0]}
    const before=mass(f)
    for(let i=0;i<Math.round(1/h);i++)step(f,h)
    const e=engines.wisp
    assert.ok(Math.abs(mass(f)-before+.25*e.thrust/(e.isp*G0))<1e-8)
    assert.ok(Math.abs(f.expended-e.isp*G0*Math.log(before/mass(f)))<1e-8)
    assert.ok(Math.abs(dot(f.rig!.swivel.axis,[0,1,0])-Math.sin(30*DEG))<1e-10)
    assert.ok(f.v[0]>2*f.v[1]&&f.v[1]>0)
    return f
  }
  const coarse=run(.1),refined=run(.01)
  assert.ok(norm(sub(coarse.v,refined.v))<.001)
  assert.ok(norm(sub(coarse.r,refined.r))<.003)
}))

test('great-circle command follows the short route across a longitude seam and near antipodes',()=>{
  const r=scale(surface(0,179),110000),v:Vec=[0,0,0]
  const across=land({...local,r,v},surface(0,-179),0,false,false)
  assert.ok(across.error<4000&&across.acceleration[1]<0)
  const opposite=land({...local,r,v},surface(0,-1),0,false,false)
  assert.ok(opposite.error>300000&&norm(opposite.acceleration)>1)
})
