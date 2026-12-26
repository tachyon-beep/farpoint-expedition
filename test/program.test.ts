import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Ledger } from '../ledger.ts'
import { execute, flySchema } from '../sim/commands.ts'
import { darkGoal, programDesigns } from '../sim/campaigns.ts'
import { catalog, start, view, type Run } from '../sim/missions.ts'
import { mass, telemetry } from '../sim/flight.ts'
import { add, norm, scale, sub } from '../sim/math.ts'
import { analyze, altitudePlan, bodyPlan } from '../sim/planning.ts'
import { intercept } from '../sim/intercept.ts'
import type { Action } from '../sim/types.ts'

function snapshot(r: Run) {
  return JSON.stringify({ ship:r.universe?.active.id, body:r.flight.body, status:r.flight.status, t:r.flight.t,
    telemetry:telemetry(r.flight), last:r.flight.events.slice(-6), goals:view(r).mission.goals, charge:r.frontier?.power.charge })
}
function fly(r: Run, ...actions: Action[]) {
  const request = flySchema.parse({id:'a'.repeat(16),revision:0,actions})
  const n = execute(r,request.actions)
  assert.equal(n,actions.length,snapshot(r))
  assert.notEqual(view(r).outcome,'failed',snapshot(r))
}
function complete(r: Run) {
  assert.equal(view(r).outcome,'success',snapshot(r))
  assert.equal(view(r).score,100)
}
function transfer(r: Run, dest: string, h: number) {
  const path = bodyPlan(r,dest,h).suggestion
  assert.ok(path,snapshot(r))
  fly(r,...path.actions)
  assert.equal(r.flight.body,dest,snapshot(r))
  assert.ok(Math.abs(telemetry(r.flight).orbit.periapsis-h)<1000,snapshot(r))
}
function returnHome(r: Run) {
  if (r.frontier!.power.arrays === 'tracking') fly(r,{op:'power',arrays:'stowed'})
  while (r.flight.stages.length) fly(r,{op:'stage'})
  fly(r,{op:'chute'},{op:'advance',seconds:80000,until:'touchdown'})
  complete(r)
}
const track: Action = {op:'power',arrays:'tracking'}
const dock: Action = {op:'dock'}
const target: Action = {op:'target',id:'v1'}
const ferry: Action = {op:'launch',design:programDesigns.ferry}
const ascent: Action = {op:'ascent',altitude:120000}
const capture: Action = {op:'circularize',at:'periapsis'}
const refine: Action[] = [{op:'drive',heading:90,meters:200},{op:'prospect'},{op:'mine',kg:100},{op:'refine',kg:50}]

test('modular expedition: orbit, split, redock, capture, leave a command ship, EVA, return to orbit, transfer and recover', () => {
  const r = start('expedition','pilgrimage')
  const initial = analyze(programDesigns.carrier,[programDesigns.lander])
  assert.equal(initial.mass,mass(r.flight))
  fly(r,ascent,track,{op:'release',id:'v2'})
  assert.equal(r.universe!.links.length,0)
  const s = r.universe!.others[0], m = mass(s.flight), active = mass(r.flight)
  const momentum = add(scale(r.flight.v,active),scale(s.flight.v,m))
  assert.ok(Math.abs(norm(sub(r.flight.v,s.flight.v))-.25)<1e-8)
  fly(r,dock)
  assert.ok(norm(sub(scale(r.flight.v,mass(r.flight)),momentum))<1e-5)
  fly(r,{op:'switch',id:'v2'},{op:'power',economy:true},{op:'switch',id:'v1'})
  transfer(r,'lune',35000)
  fly(r,capture,{op:'release',id:'v2'},{op:'switch',id:'v2'},{op:'trim',gear:true},{op:'land'})
  assert.equal(r.flight.status,'landed',snapshot(r))
  assert.equal(r.universe!.others[0].flight.status,'flying')
  fly(r,{op:'eva',crew:'Tess',heading:90,meters:12},target)
  const plan = intercept(r)
  fly(r,...plan.actions,dock,{op:'move',resource:'crew',name:'Tess',id:'v1'},
    {op:'move',resource:'samples',id:'v1'},{op:'release',id:'v1'},{op:'switch',id:'v1'})
  assert.deepEqual(r.samples,['lune'])
  assert.deepEqual(r.universe!.others[0].samples,[])
  assert.equal(r.universe!.others[0].ship.crew.length,0)
  transfer(r,'haven',30000)
  returnHome(r)
})

test('a retrograde lunar parking orbit can eject toward the parent without reversing orbit', () => {
  const r = start('return','descent')
  fly(r,{op:'land'},{op:'ascent',altitude:35000,heading:270})
  assert.ok(telemetry(r.flight).orbit.inclination>179)
  transfer(r,'haven',30000)
})

test('Lifeline: a disabled engine requires a second launch, capture and crew evacuation', () => {
  const r = start('rescue','lifeline')
  assert.equal(telemetry(r.flight).thrust,0)
  fly(r,{op:'inspect'},track)
  assert.throws(()=>execute(r,[{op:'repair'}]),/spare/)
  fly(r,ferry,target)
  assert.throws(()=>execute(r,[dock]),/within/)
  const plan = intercept(r)
  assert.ok(plan.range>=6 && plan.range<=9)
  fly(r,...plan.actions,dock,{op:'move',resource:'crew',name:'Juno',id:'v1',take:true},
    {op:'move',resource:'crew',name:'Rio',id:'v1',take:true},{op:'release',id:'v1'})
  assert.equal(r.universe!.others[0].ship.crew.length,0)
  fly(r,{op:'burn',prograde:-70})
  returnHome(r)
  assert.equal(r.universe!.others[0].flight.status,'flying')
  assert.equal(r.universe!.others[0].flight.t,r.flight.t)
})

test('unrestricted sandbox: an overloaded mount strands an astronaut; a newly designed craft evacuates her', () => {
  const {lander,carrier,ferry} = programDesigns
  const r = start('free','program',carrier,true,0,true,[{...lander,build:{
    ...lander.build,crew:['Ada'],mounts:[{stage:0,kind:'engine',index:0,at:[6,0,-5.5]}]
  }}])
  fly(r,ascent,track,{op:'release',id:'v2'},{op:'switch',id:'v2'})
  assert.ok(telemetry(r.flight).thrust>0)
  fly(r,{op:'control',mode:'hold',throttle:1},{op:'advance',seconds:.1},{op:'inspect'})
  assert.equal(telemetry(r.flight).thrust,0)
  assert.ok(r.flight.events.some(e=>/joint overload/.test(e.text)))
  const rescue = {...ferry,name:'Lifeboat',build:{modules:[{kind:'port' as const,at:[0,0,2] as [number,number,number]}],supplies:10}}
  fly(r,{op:'launch',design:rescue},{op:'target',id:'v2'})
  assert.equal(view(r).universe!.ships.find(s=>s.id==='v2')!.distress,'No engine response')
  fly(r,...intercept(r).actions,dock,{op:'move',resource:'crew',id:'v2',take:true,name:'Ada'},
    {op:'release',id:'v2'},{op:'burn',prograde:-70})
  while (r.flight.stages.length) fly(r,{op:'stage'})
  fly(r,{op:'chute'},{op:'advance',until:'touchdown',seconds:8000})
  assert.equal(r.flight.status,'landed')
  assert.deepEqual(r.universe!.active.crew,['Ada'])
  assert.deepEqual(r.universe!.losses,[])
  assert.equal(r.universe!.others.filter(x=>x.flight.status==='flying').length,2)
})

test('outpost: crew consume provisions while unattended, resupply and move the combined station', () => {
  const r = start('station','outpost')
  fly(r,ascent,track,{op:'advance',seconds:600},ferry,target)
  const plan = intercept(r)
  fly(r,...plan.actions,dock)
  const core = r.universe!.others[0], supply = core.ship.supplies, fuel = core.flight.stages[0].fuel
  assert.ok(supply < 5 && supply > 0)
  assert.throws(()=>execute(r,[{op:'move',resource:'supplies',amount:41,id:'v1'}]),/Insufficient/)
  const before = mass(r.flight)
  fly(r,{op:'move',resource:'supplies',amount:20,id:'v1'},{op:'move',resource:'fuel',amount:100,id:'v1'})
  assert.ok(Math.abs(mass(r.flight) - before)<1e-8)
  assert.equal(core.ship.supplies,supply+20)
  assert.equal(core.flight.stages[0].fuel,fuel+100)
  fly(r,{op:'burn',prograde:2},{op:'advance',seconds:3601})
  complete(r)
  assert.deepEqual(core.flight.v,r.flight.v)
  fly(r,{op:'release',id:'v1'},{op:'switch',id:'v1'},{op:'advance',seconds:86400})
  assert.ok(core.ship.supplies<supply+19)
  assert.ok(norm(sub(r.flight.r,r.universe!.others[0].flight.r))>100)
  fly(r,{op:'switch',id:'v2'})
  if (r.flight.stages.length>1) fly(r,{op:'stage'})
  transfer(r,'lune',35000)
  assert.equal(core.flight.body,'haven')
  assert.equal(core.flight.status,'flying')
  assert.equal(core.flight.t,r.flight.t)
})

test('Foreign soil: interplanetary reconnaissance, orbital repeater, rover entry and in situ fuel', () => {
  const r = start('supply','foundry')
  fly(r,{op:'switch',id:'v2'},{op:'power',economy:true},{op:'switch',id:'v1'},track)
  transfer(r,'vesper',170000)
  fly(r,capture,{op:'prospect'},{op:'deploy',kind:'relay'},{op:'release',id:'v2'},{op:'switch',id:'v2'})
  fly(r,{op:'trim',gear:true},{op:'burn',prograde:-105},{op:'chute'},{op:'advance',seconds:6000,until:'touchdown'})
  assert.equal(r.flight.status,'landed',snapshot(r))
  fly(r,track,...refine,{op:'scan'},{op:'advance',until:'link',seconds:60000},{op:'downlink'})
  complete(r)
  assert.equal(r.universe!.others[0].flight.body,'vesper')
  assert.equal(r.universe!.others[0].flight.status,'flying')
})

test('field sortie: industrial operations and a crewed EVA complete the local survey', () => {
  const r = start('survey','field')
  fly(r,...refine,{op:'eva',crew:'Mara',meters:80,heading:0})
  complete(r)
})

test('remote instruments: radio time, stale blackouts, finite burns and return of in-band data across world families', () => {
  for (const seed of [0,1,2,3]) {
    const r = start('science','darkstar',undefined,false,seed)
    const packet = r.radio!.last!
    assert.ok(packet?.lightTime && packet.position.some((x,i)=>x!==r.flight.r[i]))
    const goal = darkGoal(seed), plan = altitudePlan(r.flight,goal)
    fly(r,{op:'power',economy:true},{op:'burn',prograde:plan.departure},{op:'advance',until:'apoapsis',seconds:16000},
      {op:'burn',prograde:plan.arrival},{op:'scan'})
    if (!r.radio!.connected) {
      assert.deepEqual(r.radio!.last,packet)
      assert.throws(()=>execute(r,[{op:'downlink'}]),/No uplink/)
      fly(r,{op:'advance',seconds:16000,until:'link'})
    }
    fly(r,{op:'advance',seconds:16000,until:'link'},{op:'downlink'})
    complete(r)
    assert.ok(r.radio!.uplinkSeconds>0 && r.radio!.downlinkSeconds>0 && r.radio!.last!.measuredAt<r.flight.t)
  }
})

test('ship changes, probes, emergency repairs and losses are persistent and branch independently', t => {
  const dir = mkdtempSync(join(tmpdir(),'farpoint-ships-')), file = join(dir,'db')
  const db = new Ledger(file)
  t.after(()=>{db.db.close();rmSync(dir,{recursive:true,force:true})})
  const { id } = db.create({scenario:'program',design:catalog.designs.tug,payloads:[programDesigns.lander]},'nav')
  const v = db.fly({ id,revision:0,actions:[ascent,{op:'release',id:'v2'},{op:'switch',id:'v2'},{op:'burn',prograde:-210},{op:'switch',id:'v1'}]},'crew')
  assert.equal(v.universe!.active.id,'v1')
  const fork = db.fork(id,1,'ops')
  const loss = db.fly({id,revision:1,actions:[{op:'advance',seconds:5000}]},'ops')
  assert.equal(loss.universe!.ships.find(s=>s.id==='v2')!.status,'destroyed')
  assert.equal(loss.outcome,'active')
  assert.equal(db.get(fork.id).universe!.others[0].flight.status,'flying')
  const recovered = db.fly({id,revision:2,actions:[ferry]},'launch')
  assert.equal(recovered.universe!.active.id,'v3')
  assert.equal(recovered.flight.status,'pad')
  const checked = JSON.parse(execFileSync(process.execPath,['evaluate.ts',id],{env:{FARPOINT_DB:file},encoding:'utf8'}))
  assert.equal(checked.replay,'matched')
  const distressed = start('repair','lifeline',{...programDesigns.wayfarer,build:{...programDesigns.wayfarer.build,spares:1}})
  fly(distressed,{op:'inspect'},{op:'repair'})
  assert.ok(telemetry(distressed.flight).thrust>0 && distressed.universe!.active.spares===0)
})
