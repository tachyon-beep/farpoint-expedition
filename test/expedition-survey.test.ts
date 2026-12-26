import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { Ledger } from '../ledger.ts'
import { type Data, type World } from '../ops/endurance/core.ts'
import { config } from '../ops/endurance/director.ts'
import { apply, elapse, readTool } from '../ops/endurance/engine.ts'
import { degrade } from '../ops/endurance/reliability.ts'
import { defaultAccess } from '../ops/endurance/world.ts'
import { x, type Desk } from '../ops/expedition/core.ts'
import { create, withSystem } from '../ops/expedition/profile.ts'
import { ExpeditionStore } from '../ops/expedition/store.ts'
import { depositAt, localObservation, unknownMoon, type Observation } from '../ops/expedition/survey.ts'
import { deposit } from '../sim/system.ts'

function desk(w:World):Desk{
  const who=defaultAccess(w)
  return {issue:(tool,args)=>apply(w,who,{tool,args,revision:w.revision,key:'test'+w.revision}),query:(tool,args={})=>readTool(w,who,tool,args),
    wait:at=>elapse(w,at-w.now),now:()=>w.now,switch:()=>assert.fail('Unexpected crew rotation')}
}
function records(d:Desk,p:Data={}){return d.query('survey_records',p).items as Observation[]}

test('public comparisons use only cited evidence, not mass, geology, hazard or trial execution',()=>{
  const start=create('priors',{family:'sandbox',seed:42}),other=structuredClone(start)
  const system=x(other).system
  system.bodies.lune.mu*=1.5;system.fields.lune.geology+=Math.PI;system.activity+=.2
  const inspect=(w:World)=>withSystem(x(w).system,()=>{
    const d=desk(w),p={body:'lune',method:'radar',asset:'home',lat:0,lon:-165}
    const chart=d.query('campaign_catalog',{section:'geometry'})
    const cost=d.issue('observe_target',p);d.wait(120)
    const [map]=records(d)
    const comparison=d.query('compare_surveys',{body:'lune',evidence:[map.id],altitudes:[500,2000],alternatives:[{lat:0,lon:120}]})
    assert.deepEqual((comparison.circular as Data[]).map(r=>r.speed),[null,null])
    assert.throws(()=>d.query('compare_surveys',{body:'lune',evidence:['m_probe_1']}),/received measurements/)
    assert.throws(()=>d.issue('choose_site',{body:'lune',evidence:[map.id],alternatives:[{lat:0,lon:120}],index:0,reason:'Test'}),/map footprint/)
    return {chart,cost,comparison,records:records(d),watch:d.query('query_watches')}
  })
  assert.deepEqual(inspect(other),inspect(start))
})

test('blackout preserves local acquisition, receipt epoch, revisions and finite recorder capacity',()=>{
  const w=create('recorder',{family:'unknown-moon',seed:42})
  withSystem(x(w).system,()=>{
    const d=desk(w),p={asset:'probe',body:'lune',method:'profile'}
    w.blackout=[[120,1300]]
    for(let k=0;k<9;k++)d.issue('observe_target',{...p,when:{at:130+k*110}})
    d.wait(1100)
    const local=localObservation(w,'probe','profile')!
    assert.equal(local.observedAt,990)
    assert.equal(local.receivedAt,undefined)
    assert.equal(local.values.density.unit,'kg/m³')
    assert.deepEqual(records(d),[])
    assert.throws(()=>d.issue('estimate_body',{body:'lune',quantity:'density',unit:'kg/m³',error:1,value:0,reason:'Not received',evidence:[local.id]}),/received measurements/)
    d.wait(1500)
    const returned=records(d)
    assert.equal(returned.length,8)
    assert.ok(returned.every(o=>o.receivedAt>1300&&o.observedAt<1300))
    assert.equal(w.orders.at(-1)?.state,'rejected')
    assert.match(JSON.stringify(w.orders.at(-1)?.result),/STORAGE/)
    d.issue('relay_survey',{asset:'probe',id:local.id});d.wait(1650)
    assert.deepEqual(records(d),returned)
  })
})

test('overlapping map resolutions, occultation and dosimetry retain independent coverage, time and physical cost',()=>{
  const w=create('geometry',{family:'sandbox',seed:42})
  withSystem(x(w).system,()=>{
    const d=desk(w),a=w.assets.home,p={asset:'home',body:'lune'},site={lat:0,lon:-165}
    const before=a.power.charge
    const run=d.issue('observe_target',{...p,...site,method:'radar'})
    assert.equal(a.power.charge,before-500*120/3600)
    assert.throws(()=>d.issue('observe_target',{...p,method:'occultation'}),/already reserved/)
    d.wait(Number(run.completeAt))
    d.issue('observe_target',{...p,...site,method:'spectrum'});d.wait(210)
    d.issue('observe_target',{...p,method:'occultation'});d.wait(390)
    d.issue('observe_target',{...p,body:'haven',method:'radiation'});d.wait(990)
    d.issue('observe_target',{...p,body:'haven',method:'imagery',lat:0,lon:0});d.wait(1050)
    const [radar,spectral,limb,dose,image]=records(d)
    const compared=d.query('compare_surveys',{body:'lune',alternatives:[site],evidence:[radar.id,spectral.id]})
    assert.deepEqual((compared.sites as Data[])[0].measurements,[radar.id,spectral.id])
    assert.ok(radar.footprint.radius<spectral.footprint.radius)
    // The second point is inside the spectrum but outside the radar beam.
    const selection={body:'lune',alternatives:[site,{lat:0,lon:-164}],index:1,reason:'Assess the edge of the ice signal.'}
    assert.throws(()=>d.issue('choose_site',{...selection,evidence:[spectral.id]}),/distinct measured map/)
    for(const evidence of [[spectral.id,radar.id],[radar.id,spectral.id]]){
      assert.equal(d.issue('choose_site',{...selection,evidence}).lon,-164)
    }
    assert.ok(limb.values.density.value<=limb.values.density.error)
    assert.deepEqual(dose.epochs,[390,690,990])
    assert.equal(dose.values.doseRate.unit,'µSv/day')
    assert.ok(image.values.slope.value<=image.values.slope.error)
    const spent=w.metrics.surveyWh
    d.issue('observe_target',{...p,method:'radar',lat:0,lon:0});d.wait(1170)
    assert.ok(w.metrics.surveyWh>spent)
    assert.deepEqual(records(d,{method:'radar'}),[radar])
    a.power.charge=.001
    assert.throws(()=>d.issue('observe_target',{...p,method:'radar',...site}),/Insufficient charge/)
  })
})

test('biased duplicate scans do not tighten the interval and the reference calibration preserves a contradiction',()=>{
  const w=create('bias',{family:'sandbox',seed:42})
  withSystem(x(w).system,()=>{
    const d=desk(w),a=w.assets.home
    degrade(w,a,'tracking',.86)
    const p={asset:'home',body:'haven',method:'tracking'}
    for(const calibration of ['standard','standard','reference']){
      const run=d.issue('observe_target',{...p,calibration})
      d.wait(Number(run.completeAt))
    }
    const rows=records(d),[one,two,revised]=rows
    assert.equal(one.correlation,two.correlation)
    assert.equal(one.values.mu.error,two.values.mu.error)
    assert.ok(Math.abs(revised.values.mu.value-x(w).system.bodies.haven.mu)<=revised.values.mu.error)
    assert.equal(Object.hasOwn(one,'fact'),false)
    const ids=rows.map(o=>o.id)
    assert.throws(()=>d.query('compare_surveys',{body:'haven',evidence:[ids[0],ids[0]]}),/once/)
    const result=d.query('compare_surveys',{body:'haven',evidence:ids})
    assert.equal((result.changes as {revision:{mu:{disjoint:boolean}}}[])[2].revision.mu.disjoint,true)
    d.issue('estimate_body',{body:'haven',quantity:'mu',unit:'m³/s²',value:1,error:1,reason:'An intentionally bad hypothesis',evidence:[one.id]})
    assert.deepEqual(records(d),rows)
    assert.equal((d.query('survey_records',{section:'hypotheses'}).items as Data[])[0].provenance,'authored')
  })
})

test('spectra and borehole tests create no stock. Recovery exhausts the shared cell and assay identifies the material serial',()=>{
  const w=create('sample',{family:'sandbox',seed:42}),untouched=structuredClone(w)
  withSystem(x(w).system,()=>{
    const d=desk(w),a=w.assets.home,where={asset:'home',body:'haven'}
    const reservoir=depositAt(w,'haven',0,0),virgin=deposit('haven',0,0)
    // This particular claim has already been mined to a lean remnant. Surface frost remains.
    Object.assign(reservoir,{ice:0,ore:2,fraction:0})
    d.issue('observe_target',{...where,method:'spectrum',lat:0,lon:0});d.wait(90)
    d.issue('observe_target',{...where,method:'drill'});d.wait(690)
    const [surface,bore]=records(d)
    assert.ok(surface.values.surfaceIce.value>bore.values.iceFraction.value+bore.values.iceFraction.error)
    assert.equal(a.samples.length,0);assert.equal(reservoir.ore,2)
    d.issue('observe_target',{...where,method:'drill',recover:true});d.wait(1290)
    const core=records(d).at(-1)!
    assert.ok(core.serial)
    assert.equal(reservoir.ore,0);assert.equal(a.stock.lots.sample.mg,2_000_000)
    d.issue('observe_target',{...where,method:'assay',sample:core.id});d.wait(1590)
    const assay=records(d).at(-1)!
    assert.equal(assay.serial,core.serial);assert.equal(assay.sample,core.id)
    d.issue('observe_target',{...where,method:'drill',recover:true});d.wait(2190)
    assert.equal(records(d).at(-1)?.serial,undefined);assert.equal(a.samples.length,1)
    assert.equal(depositAt(untouched,'haven',0,0).ore,virgin.ore)
    assert.deepEqual(deposit('haven',0,0),virgin)
  })
})

test('same-tick estimates and site commitments after course dispatch cannot backdate a landing',()=>{
  const w=create('dispatch',{family:'unknown-moon',seed:42}),d=desk(w)
  const body='lune',site={lat:0,lon:-165}
  d.issue('observe_target',{asset:'probe',body,method:'tracking',calibration:'reference'})
  d.issue('observe_target',{asset:'home',body,method:'radar',...site})
  d.wait(720)
  const [map]=records(d,{method:'radar'}),[arc]=records(d,{method:'tracking'})
  const fit=arc.values.mu
  w.assets.probe.ground=true // synchronous dispatch, with the desk clock still paused
  d.issue('fly_course',{asset:'probe',mode:'land',body,...site,mu:Number(fit.value.toPrecision(2))})
  d.issue('estimate_body',{body,quantity:'mu',...fit,evidence:[arc.id],reason:'Fit after dispatch.'})
  d.issue('choose_site',{body,alternatives:[site],index:0,evidence:[map.id],reason:'Commit after dispatch.'})
  d.wait(4320)
  const [flight]=x(w).flight.history
  assert.ok(flight.ok&&flight.dv>0)
  assert.equal(flight.start,720)
  const result=unknownMoon.evaluate(w)
  for(const objective of unknownMoon.objectives.slice(0,3))assert.equal(result[objective],false,objective)
})

test('reconnaissance, powered descent and a received assay beat transferred assumptions and a direct unsurveyed attempt',()=>{
  let previousCourse:Data|undefined
  for(const [seed,kind] of [[42,'positive'],[43,'adverse'],[42,'direct']] as const){
    const w=create('moon',{family:'unknown-moon',seed})
    withSystem(x(w).system,()=>{
      const d=desk(w)
      if(kind==='direct'){
        d.issue('fly_course',{asset:'probe',mode:'land',body:'lune',lat:0,lon:120});d.wait(3600)
        assert.equal(w.metrics.surveyWh,undefined)
        d.issue('observe_target',{asset:'probe',body:'lune',method:'drill',recover:true});d.wait(4500)
      }else unknownMoon.plan(d,kind)
      const results=unknownMoon.evaluate(w),flight=x(w).flight.history[0]
      assert.ok(flight&&flight.dv>0,JSON.stringify(flight?.reason))
      assert.equal(Object.values(results).every(Boolean),kind==='positive',JSON.stringify({results,reason:flight.reason}))
      const course=w.orders.find(o=>o.tool==='fly_course')!.args
      if(kind==='positive'){
        previousCourse=course
        assert.ok(flight.ok&&flight.error<=150&&flight.feedback>0)
        assert.ok(w.metrics.surveyWh>0)
        assert.equal(w.assets.probe.samples.length,1)
        const measured=records(d,{method:'tracking'})[0]
        assert.ok(measured.observedAt<600&&measured.receivedAt>=600)
        const pending=structuredClone(w),s=x(pending).survey
        const id=s.received.pop()!
        delete s.observations[id].receivedAt
        assert.equal(Object.values(unknownMoon.evaluate(pending)).every(Boolean),false)
      }else if(kind==='adverse'){
        assert.deepEqual(course,previousCourse)
        assert.equal(results[unknownMoon.objectives[0]],false)
        assert.equal(results[unknownMoon.objectives[3]],false)
      }else {
        assert.ok(flight.ok&&Math.abs(flight.lon-120)<1)
        const direct=records(d,{method:'drill'})[0]
        assert.ok(direct.serial&&direct.values.iceFraction.value<.5)
      }
    })
  }
})

test('assigned SDK shows the same Lune evidence, watch and pagination before a distinguishing receipt and replays both arcs',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'survey-')),file=join(dir,'assigned.sqlite'),ledger=new Ledger(file),store=new ExpeditionStore(ledger)
  t.after(()=>{ledger.db.close();rmSync(dir,{recursive:true,force:true})})
  async function run(seed:number){
    const w=store.create({family:'unknown-moon',seed}),client=new Client({name:'survey',version:'1'})
    const transport=new StdioClientTransport({...config(w,'solo',file).mcpServers.farpoint,stderr:'inherit'})
    await client.connect(transport)
    async function call(name:string,args:Data){
      const result=CallToolResultSchema.parse(await client.callTool({name,arguments:args}))
      const {id,campaign,...data}=result.structuredContent!
      assert.ok(!result.isError,JSON.stringify(data))
      assert.equal(campaign??id,w.id)
      return data
    }
    try{
      const catalogue=await call('campaign_catalog',{section:'geometry'})
      const lune=(catalogue.bodies as Data).lune
      await call('observe_target',{asset:'probe',body:'lune',method:'tracking',key:'measure',revision:0})
      await call('set_watch',{condition:{kind:'silence',asset:'probe',seconds:500},key:'watch',revision:1})
      const stop=await call('advance_to_decision',{seconds:580,revision:2,key:'outage'})
      const watch=await call('query_watches',{limit:1}),records=await call('survey_records',{limit:1})
      assert.equal(stop.time,500);assert.deepEqual(records.items,[])
      await call('advance_to_decision',{seconds:240,revision:3,key:'reopen'})
      const arrived=(await call('survey_records',{limit:1})).items as Observation[]
      assert.ok(arrived[0].observedAt<500&&arrived[0].receivedAt>=600)
      assert.equal(store.replay(w.id).matched,true)
      return {before:{lune,watch,records,stop},mu:arrived[0].values.mu.value}
    }finally{await client.close()}
  }
  const first=await run(42),second=await run(43)
  assert.deepEqual(first.before,second.before);assert.notEqual(first.mu,second.mu)
})
