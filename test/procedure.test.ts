import assert from 'node:assert/strict'
import test from 'node:test'
import type { Instruction } from '../ops/instruction.ts'
import { cycle, install, nextCycle, procedureSchema } from '../ops/procedure.ts'
import { makeSensors, sense } from '../ops/sensors.ts'
import { programDesigns } from '../sim/campaigns.ts'
import { Clock } from '../sim/clock.ts'
import { execute } from '../sim/commands.ts'
import { elevation, groundVelocity } from '../sim/environment.ts'
import { add, DEG, scale } from '../sim/math.ts'
import { start } from '../sim/missions.ts'
import { bodies } from '../sim/orbit.ts'
import { ignition, makePlant, service } from '../sim/plant.ts'
import { alignRig } from '../sim/rig.ts'
import { current } from '../sim/universe.ts'
import { landingPolicy } from '../ops/reference.ts'

test('one uploaded policy lands under noisy radar and Doppler with different delivery times and initial speeds', () => {
  for (const [b,seed,delivery,height,speed] of [
    [bodies.lune,1,24,4000,60],
    [bodies.lune,17,20,4000,76],
    [bodies.cinder,29,0,5000,15],
  ] as const) {
    const run = start('pilot','program',programDesigns.lander,false,seed,true)
    const f = run.flight, lon = b.phase+180
    f.body = b.id
    f.status = 'flying'
    f.axis = [Math.cos(lon*DEG),Math.sin(lon*DEG),0]
    f.maxAltitude = elevation(b.id,0,lon)+height
    f.r = scale(f.axis,b.radius+f.maxAltitude)
    f.v = add(groundVelocity(b,f.r),scale(f.axis,-speed))
    f.env!.gear = false
    alignRig(f)
    makePlant(current(run),seed)
    const clock = new Clock(run), sensors = makeSensors(seed,current(run).ship.id,'operational')
    if (delivery) clock.advance({op:'advance',seconds:delivery})
    const m = install(landingPolicy,f.t)
    let starts = 0
    while (m.status==='running' && f.t<delivery+landingPolicy.timeout) {
      cycle(m,f.t,sense(current(run),sensors),a=>{
        if (a.op==='settle') service(current(run),a)
        else if (a.op==='cut') execute(run,[{op:'cut'}])
        else if (a.op==='control' || a.op==='trim') {
          if (a.op==='control' && a.throttle!==undefined) {
            ignition(current(run),a.throttle)
            if (!f.controls.throttle) starts++
          }
          execute(run,[a])
        } else throw new Error(`Not a landing control: ${a.op}`)
      })
      if (m.status==='running') clock.advance({op:'advance',seconds:nextCycle(m)-f.t})
      assert.notEqual(f.status,'destroyed',JSON.stringify(f.events.slice(-2)))
    }
    assert.equal(f.status,'landed',m.reason)
    assert.equal(m.status,'complete',m.reason)
    assert.equal(starts,1)
    assert.equal(f.controls.throttle,0)
    assert.equal(f.env!.gear,true)
  }
})

test('admission rejects malformed math, invalid addresses and oversized code even on untaken paths', () => {
  const end = {op:'end'}
  for (const invalid of [
    {op:'drive',channel:'throttle',value:[.4,'+']},
    {op:'drive',channel:'pitch',value:[1,2]},
    {op:'set',register:0,value:['$16']},
    {op:'jump',to:2},
    {op:'until',when:[0],timeout:1,onTimeout:-1},
    {op:'act',action:{op:'control',throttle:Infinity}},
  ]) assert.equal(procedureSchema.safeParse({period:1,timeout:10,steps:[end,invalid]}).success,false)
  assert.equal(procedureSchema.safeParse({period:1,timeout:10,steps:Array(65).fill(end)}).success,false)
})

test('back edges yield, repeated polls cannot repeat commands, global timeout preempts the next iteration', () => {
  const m = install({period:.5,timeout:1.25,steps:[
    {op:'set',register:0,value:['$0',.4,'+']},
    {op:'drive',channel:'throttle',value:['$0']},
    {op:'jump',to:0},
  ]},20)
  const actions:Instruction[] = []
  for (const t of [20,20,20.1,20.5,21]) cycle(m,t,{},a=>actions.push(a))
  assert.equal(nextCycle(m),21.25)
  for (const t of [21.25,22]) cycle(m,t,{},a=>actions.push(a))
  assert.deepEqual(actions,[{op:'control',throttle:.4},{op:'control',throttle:.8},{op:'control',throttle:1},{op:'cut'}])
  assert.equal(m.status,'failed')
  assert.equal(nextCycle(m),Infinity)
})

test('a pending condition preserves its deadline through persistence; missing data never becomes zero', () => {
  let m = install({period:2,timeout:30,recover:4,steps:[
    {op:'act',action:{op:'control',throttle:.6}},
    {op:'until',when:['?radar'],timeout:2.5,onTimeout:3},
    {op:'end'},
    {op:'drive',channel:'pitch',value:['radar']},
    {op:'act',action:{op:'safe'}},
  ]},10)
  const actions:Instruction[] = []
  const dispatch = (a:Instruction)=>actions.push(a)
  cycle(m,10,{},dispatch)
  m = JSON.parse(JSON.stringify(m))
  cycle(m,12,{},dispatch)
  assert.equal(nextCycle(m),12.5)
  cycle(m,12.5,{},dispatch)
  assert.deepEqual(actions,[{op:'control',throttle:.6},{op:'cut'},{op:'safe'}])
  assert.match(m.recovered!,/radar unavailable/)
  assert.equal(m.status,'complete')
})

test('a rejected stage is not retried and failed recovery cannot recurse or issue nonfinite controls', () => {
  const m = install({period:1,timeout:30,recover:1,steps:[
    {op:'act',action:{op:'stage'}},
    {op:'drive',channel:'throttle',value:[1,0,'/']},
  ]},0)
  const attempts:Instruction[] = []
  cycle(m,0,{},a=>{
    attempts.push(a)
    if (a.op==='stage') throw new Error('Interlocked')
  })
  assert.deepEqual(attempts,[{op:'stage'},{op:'cut'},{op:'cut'}])
  assert.equal(m.executed,2)
  assert.match(m.recovered!,/Interlocked/)
  assert.match(m.reason!,/Nonfinite/)
  assert.equal(m.status,'failed')
})
