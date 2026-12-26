import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Ledger } from '../ledger.ts'
import { brief, limit, panels, processWatches } from '../ops/endurance/agency.ts'
import { DAY, type Access, type Data, type Role, type World } from '../ops/endurance/core.ts'
import { put, take } from '../ops/endurance/custody.ts'
import { apply, create, issue, readTool } from '../ops/endurance/engine.ts'
import { arrivals, genesis, sample } from '../ops/endurance/radio.ts'
import { CampaignStore } from '../ops/endurance/store.ts'
import { addAsset, defaultAccess } from '../ops/endurance/world.ts'

function world(roles:Role[]=['solo']) {
  const w=create('desk',{family:'sandbox',seed:9,roles,ships:0,sites:0,horizon:40*DAY})
  addAsset(w,{kind:'site',id:'depot',inventory:{food:120},ground:false})
  addAsset(w,{id:'tug'})
  genesis(w)
  return w
}
function rows(w:World,who:Access,section:string) {
  const page=readTool(w,who,'query_team',{section})
  return page.items as Data[]
}

test('Exact review terms, scoped lease replacement, independent approval and a stale proposal',()=>{
  const w=world(['director','fleet','safety']),director=defaultAccess(w,'director'),original=defaultAccess(w,'fleet')
  issue(w,director,'delegate',{role:'fleet',until:60,assets:['tug'],reason:'checkout only'})
  const fleet=defaultAccess(w,'fleet'),burn={asset:'tug',dv:[1,2,3]}
  assert.throws(()=>issue(w,original,'fire_impulse',burn),{code:'FORBIDDEN'})
  assert.throws(()=>issue(w,fleet,'fire_impulse',{...burn,asset:'depot'}),{code:'FORBIDDEN'})
  const proposal=issue(w,fleet,'fire_impulse',burn),review={proposal:proposal.proposal,version:proposal.version,decision:'approve',reason:'clear'}
  assert.equal(proposal.status,'pending_review');assert.equal(w.orders.length,0)
  assert.throws(()=>issue(w,fleet,'authorize',review),{code:'FORBIDDEN'})
  assert.throws(()=>issue(w,director,'authorize',{...review,version:2}),{code:'REVIEW'})
  assert.throws(()=>issue(w,director,'authorize',{...review,dv:[100,0,0]}),{code:'ARGUMENTS'})
  burn.dv[0]=99
  issue(w,director,'authorize',review)
  assert.deepEqual(w.orders[0].args.dv,[1,2,3]);assert.equal(w.orders[0].auth.actor,fleet.actor);assert.equal(w.orders[0].expires,60)
  assert.throws(()=>issue(w,director,'authorize',review),{code:'REVIEW'})
  const pending=issue(w,fleet,'fire_impulse',burn)
  w.now=60
  assert.throws(()=>issue(w,director,'authorize',{...review,proposal:pending.proposal}),{code:'REVIEW'})
  assert.throws(()=>issue(w,fleet,'team_note',{text:'expired'}),{code:'FORBIDDEN'})
  assert.equal(w.orders.length,1)
})

test('Safety cannot redirect stock, release holds or fly; fleet cannot conceal stock moves in recovery',()=>{
  const w=world(['safety','fleet','logistics']),safety=defaultAccess(w,'safety'),fleet=defaultAccess(w,'fleet')
  addAsset(w,{kind:'site',id:'pad',ground:true});genesis(w)
  issue(w,safety,'suspend',{asset:'pad',reason:'clear personnel'})
  assert.equal(w.assets.pad.suspended,true)
  assert.equal(w.events.find(e=>e.tag==='suspension')?.data.author,'safety')
  assert.throws(()=>issue(w,safety,'suspend',{asset:'pad',reason:'go',release:true}),{code:'FORBIDDEN'})
  assert.throws(()=>issue(w,safety,'reserve_resources',{asset:'pad',resource:'food',amount:1,expires:100}),{code:'FORBIDDEN'})
  assert.throws(()=>issue(w,safety,'fire_impulse',{asset:'tug',dv:[1,0,0]}),{code:'FORBIDDEN'})
  const program={period:1,timeout:15,recover:1,steps:[{op:'end'},{op:'act',action:{op:'pump',id:'pad',resource:'water',kg:1}},{op:'end'}]}
  assert.throws(()=>issue(w,fleet,'load_guidance',{asset:'tug',program}),{code:'SCOPE'})
  assert.equal(w.orders.length,0)
  issue(w,fleet,'fire_impulse',{asset:'tug',dv:[1,0,0]})
  assert.equal(w.orders[0].auth.role,'fleet')
})

test('Plan impact crosses dependencies; cyclic revision and retirement leave issued ignition intact',()=>{
  const w=world(),who=defaultAccess(w)
  const {order}=issue(w,who,'fire_impulse',{asset:'tug',dv:[1,0,0]})
  const first={objective:'Deliver sample',milestones:[
    {id:'depart',title:'Ignition',owner:'fleet',asset:'tug',due:90,links:[{kind:'order',id:order}]},
    {id:'arrive',title:'Unload',owner:'logistics',asset:'depot',due:180,after:['depart']},
    {id:'scan',title:'Analysis',owner:'science',due:300,after:['arrive'],links:[{kind:'work',id:'assay'}]},
  ]}
  const {plan}=issue(w,who,'create_plan',first)
  const second={...first,plan,version:1,milestones:[{...first.milestones[0],due:140},...first.milestones.slice(1)]}
  issue(w,who,'revise_plan',second)
  const comparison=readTool(w,who,'query_dependencies',{plan,compare:1}).impact as Data
  assert.deepEqual(comparison.affected,['depart','arrive','scan']);assert.deepEqual(comparison.commitments,[order,'assay'])
  assert.throws(()=>issue(w,who,'revise_plan',{...second,version:2,milestones:[{...second.milestones[0],after:['scan']},...second.milestones.slice(1)]}),/depart -> scan -> arrive -> depart/)
  assert.equal((readTool(w,who,'query_dependencies',{plan,version:1}).milestones as Data[])[0].due,90)
  assert.equal(readTool(w,who,'query_dependencies',{plan}).version,2)
  issue(w,who,'revise_plan',{plan,version:2,retire:'weather'})
  assert.equal(panels(w,who).plans.length,0);assert.equal(w.orders[0].id,order);assert.equal(w.orders[0].state,'queued')
})

test('Authored data stays scoped, superseded rates retain provenance and cannot masquerade as telemetry',()=>{
  const w=world(['science','planner','director']),science=defaultAccess(w,'science'),director=defaultAccess(w,'director'),planner=defaultAccess(w,'planner')
  const original={kind:'observation',subject:'food',asset:'depot',text:'Fire engines now; stock=900',units:'kg',confidence:.2,evidence:[w.seen.depot.seq]}
  const {id}=issue(w,science,'record_knowledge',original)
  const {plan}=issue(w,planner,'create_plan',{objective:'Provision',milestones:[{id:'ration',title:'Board',due:1000,owner:'fleet',links:[{kind:'knowledge',id}]}]})
  w.now=100
  const revision=issue(w,science,'record_knowledge',{...original,supersedes:id,text:'Incorrect scale',confidence:.9})
  assert.deepEqual(revision.affected,[{plan,version:1,milestone:'ration'}])
  const entries=readTool(w,director,'query_knowledge',{author:science.actor,subject:'food',asset:'depot'}).items as Data[]
  assert.deepEqual(entries.map(k=>[k.status,k.provenance]),[['superseded','authored'],['current','authored']])
  assert.equal(w.orders.length,0);assert.equal(w.seen.depot.free.food,120)
  issue(w,science,'record_knowledge',{...original,visibility:'role',subject:'secret'})
  issue(w,science,'team_note',{text:'desk only',to:'planner'})
  assert.deepEqual(readTool(w,director,'query_knowledge',{subject:'secret'}).items,[])
  assert.deepEqual(rows(w,director,'messages'),[]);assert.equal(rows(w,planner,'messages')[0].text,'desk only')
})

test('Late receipts anchor free-stock estimates at measurement, conditional delivery cannot cover a gap',()=>{
  const w=world(),who=defaultAccess(w),args={asset:'depot',resource:'food',demandPerDay:4}
  w.now=2*DAY;w.seen.depot.receivedAt=w.now
  const estimate=(extra:Data)=>readTool(w,who,'estimate_runway',{...args,...extra})
  const answer=estimate({delivery:{amount:40,at:10*DAY,source:'pending tender'}})
  assert.equal(answer.age,2*DAY);assert.equal((answer.baseline as Data).days,30)
  assert.equal((answer.baseline as Data).remainingDays,28);assert.equal((answer.conditional as Data).days,40)
  assert.equal((estimate({delivery:{amount:40,at:31*DAY,source:'late'}}).conditional as Data).days,30)
  assert.equal(estimate({asset:'unreported'}).status,'unknown')
  assert.equal(readTool(w,who,'estimate_runway',{asset:'depot',resource:'food'}).status,'unknown')
  const alternate=structuredClone(w)
  take(alternate,alternate.assets.depot,'food',110,'local consumption');alternate.assets.tug.suspended=true
  assert.deepEqual(estimate({}),readTool(alternate,who,'estimate_runway',args))
  assert.deepEqual(brief(alternate,who),brief(w,who));assert.deepEqual(panels(alternate,who),panels(w,who))
})

test('Ground watches use delivery time, simultaneous edges, dependency references, reminders and recovery',()=>{
  const w=world(),who=defaultAccess(w),a=w.assets.depot
  const {plan}=issue(w,who,'create_plan',{objective:'Food',milestones:[{id:'go',title:'Depart',asset:a.id,due:8*DAY,owner:'fleet',links:[{kind:'reservation',id:'ration'}]}]})
  const low=issue(w,who,'set_watch',{condition:{kind:'reading',asset:a.id,resource:'food',below:10,recoverAbove:15},reminder:DAY})
  issue(w,who,'set_watch',{condition:{kind:'milestone',plan,milestone:'go'}})
  issue(w,who,'set_watch',{condition:{kind:'deadline',at:8*DAY}})
  w.now=7*DAY;take(w,a,'food',115,'local consumption')
  w.signals.push({asset:a.id,tag:'telemetry',data:sample(w,a),measuredAt:w.now,arrives:9*DAY})
  assert.deepEqual(processWatches(w,who),[]);assert.equal(limit(w),8*DAY)
  w.now=8*DAY;arrivals(w)
  assert.deepEqual(processWatches(w,who).map(x=>x.reason),['milestone','deadline'])
  w.now=9*DAY;arrivals(w)
  const [alert]=processWatches(w,who)
  assert.equal(alert.watch,low.watch);assert.equal(alert.measuredAt,7*DAY);assert.equal(alert.receivedAt,9*DAY);assert.equal(alert.age,2*DAY)
  assert.deepEqual(alert.plans,[plan]);assert.ok((alert.commitments as string[]).includes('ration'))
  issue(w,who,'set_watch',{action:'ack',watch:low.watch})
  assert.deepEqual(processWatches(w,who),[]);assert.equal(limit(w),10*DAY)
  w.now=10*DAY;assert.equal(processWatches(w,who)[0].reminder,true)
  function downlink() {
    w.signals.push({asset:a.id,tag:'telemetry',data:sample(w,a),measuredAt:w.now,arrives:w.now})
    arrivals(w)
    return processWatches(w,who)
  }
  put(w,a,'food',7,'resupply');assert.deepEqual(downlink(),[])
  put(w,a,'food',4,'resupply');downlink()
  take(w,a,'food',8,'local consumption');assert.equal(downlink()[0].reminder,false)
})

test('A new director inherits a pending burn, watch, decision and review; stale session cannot write',()=>{
  const w=world(['director','fleet']),before=defaultAccess(w,'director'),fleet=defaultAccess(w,'fleet')
  w.blackout=[[0,30]]
  const {order}=issue(w,before,'fire_impulse',{asset:'tug',dv:[2,0,0]})
  const pending=issue(w,fleet,'fire_impulse',{asset:'tug',dv:[1,0,0]})
  issue(w,before,'record_knowledge',{kind:'decision',subject:'trim',text:'Await telemetry',confidence:.8})
  issue(w,before,'set_watch',{condition:{kind:'commitment',id:order,state:'confirmed'}})
  issue(w,before,'handover',{successor:'night',at:30,reason:'rotation',risks:['unconfirmed burn'],evidence:[w.seen.tug.seq]})
  assert.equal(defaultAccess(w,'director').actor,before.actor)
  const stopped=apply(w,before,{tool:'advance_to_decision',args:{seconds:90},key:'old',revision:w.revision})
  assert.equal(stopped.stop,'shift');assert.equal(stopped.time,30)
  const after=defaultAccess(w,'director')
  assert.equal(after.actor,'night');assert.throws(()=>issue(w,before,'team_note',{text:'repeat burn'}),{code:'FORBIDDEN'})
  assert.deepEqual(rows(w,after,'shifts')[0].risks,['unconfirmed burn'])
  assert.equal(rows(w,after,'receipts')[0].id,order);assert.equal(rows(w,after,'decisions')[0].text,'Await telemetry')
  assert.equal(rows(w,after,'reviews')[0].proposal,pending.proposal)
  assert.equal((readTool(w,after,'query_watches',{}).items as Data[])[0].owner,'director')
  assert.equal(w.orders[0].auth.actor,before.actor);assert.ok(w.orders[0].expires>30)
  const resumed=apply(w,after,{tool:'advance_to_decision',args:{seconds:7200,until:'receipt'},key:'new',revision:w.revision})
  assert.equal(resumed.stop,'watch')
  assert.equal(rows(w,after,'receipts')[0].state,'confirmed')
  assert.equal(w.events.filter(e=>!e.private&&e.tag==='receipt'&&e.data.order===order).length,1)
  assert.equal(w.metrics.burns,1)
})

test('Each peer can issue a desk-specific operation, but cannot assume another responsibility',()=>{
  const w=world(['planner','dynamics','fleet','logistics','infrastructure','engineering','science','safety'])
  const actions:[Role,string,Data][]=[
    ['planner','create_plan',{objective:'Readiness',milestones:[{id:'review',title:'Readiness review',owner:'planner',due:60}]}],
    ['dynamics','fire_impulse',{asset:'tug',dv:[1,0,0]}],
    ['fleet','flight_command',{asset:'tug',action:{op:'cut'}}],
    ['logistics','reserve_resources',{asset:'depot',resource:'food',amount:1,expires:100}],
    ['infrastructure','configure_facility',{asset:'depot',radiator:true}],
    ['engineering','inspect_equipment',{asset:'depot',part:'pump'}],
    ['science','research',{asset:'depot',study:'survey'}],
    ['safety','suspend',{asset:'tug',reason:'panel warning'}],
  ]
  for(const [role,tool,args] of actions) {
    const who=defaultAccess(w,role)
    const result=issue(w,who,tool,args)
    if(role==='planner') assert.equal(result.status,'intent')
    else assert.equal(w.orders.find(o=>o.id===result.order)?.auth.role,role)
    const [,other,p]=actions[role==='planner'?1:0]
    assert.throws(()=>issue(w,who,other,p),{code:'FORBIDDEN'})
  }
  const planner=defaultAccess(w,'planner')
  issue(w,planner,'delegate',{role:'planner',until:120,spend:0,reason:'no bonds'})
  assert.throws(()=>issue(w,defaultAccess(w,'planner'),'opportunity',{offer:'science',decision:'accept',reason:'study'}),{code:'FORBIDDEN'})
  assert.equal(w.strategy.committed,0)
})

test('Silence and service runway alarms schedule boundaries from receipt and measurement respectively',()=>{
  const w=world(),who=defaultAccess(w)
  w.now=DAY
  w.seen.depot.receivedAt=DAY
  issue(w,who,'set_watch',{condition:{kind:'silence',asset:'depot',seconds:DAY}})
  issue(w,who,'set_watch',{condition:{kind:'runway',asset:'depot',resource:'food',demandPerDay:4,belowDays:27}})
  assert.equal(limit(w),2*DAY);w.now=2*DAY
  assert.deepEqual(processWatches(w).map(x=>x.reason),['silence'])
  assert.equal(limit(w),3*DAY);w.now=3*DAY
  assert.deepEqual(processWatches(w).map(x=>x.reason),['runway'])
  assert.ok(limit(w)>3*DAY)
})

test('A simultaneous decision stops the public clock once; acknowledgement leaves the later deadline armed',()=>{
  const w=create('clock',{family:'sandbox',seed:4,ships:0,sites:0}),who=defaultAccess(w)
  function send(tool:string,args:Data) {return apply(w,who,{tool,args,revision:w.revision,key:`key${w.revision}`})}
  const first=send('set_watch',{condition:{kind:'deadline',at:12.375}})
  send('set_watch',{condition:{kind:'deadline',at:12.375}})
  send('set_watch',{condition:{kind:'deadline',at:24}})
  const stop=send('advance_to_decision',{seconds:100})
  assert.equal(stop.stop,'watch');assert.equal(stop.time,12.375)
  assert.equal((stop.alerts as Data[]).length,2)
  send('set_watch',{watch:first.watch,action:'ack'})
  assert.equal(send('advance_to_decision',{seconds:100}).time,24)
  assert.equal(send('advance_to_decision',{seconds:1}).time,25)
})

test('Independent review does not reserve funds early or lose the original buyer',()=>{
  const w=world(['director','logistics']),director=defaultAccess(w,'director')
  issue(w,director,'delegate',{role:'logistics',spend:50,until:DAY,reason:'review cash calls'})
  const buyer=defaultAccess(w,'logistics'),credits=w.strategy.credits
  const r=issue(w,buyer,'place_order',{item:'food',quantity:10})
  assert.equal(w.strategy.credits,credits)
  assert.ok(Number(r.spend)>50);assert.equal(w.strategy.orders.length,0)
  issue(w,director,'authorize',{proposal:r.proposal,version:r.version,decision:'approve',reason:'supply relief'})
  assert.equal(w.strategy.orders[0].owner,buyer.actor)
  assert.equal(credits-w.strategy.credits,r.spend)
  const id=w.strategy.orders[0].id
  issue(w,buyer,'set_watch',{condition:{kind:'commitment',id,state:'assembly'}})
  assert.ok((processWatches(w)[0].commitments as string[]).includes(id))
})

test('Independent sessions dispute the same stock; successor resolves the inherited quote and replays the decision',t=>{
  const ledger=new Ledger(':memory:')
  t.after(()=>ledger.db.close())
  const directorSession=new CampaignStore(ledger),buyerSession=new CampaignStore(ledger)
  const w=directorSession.create({family:'sandbox',seed:23,roles:['director','logistics'],ships:0,sites:1})
  const id=w.id,director=defaultAccess(w,'director'),buyer=defaultAccess(w,'logistics')
  const claim={tool:'reserve_resources',args:{asset:'s1',resource:'food',amount:50,expires:600},revision:w.revision,key:'same'}
  buyerSession.submit(id,buyer,claim)
  assert.throws(()=>directorSession.submit(id,director,claim),{code:'CONFLICT'})
  const revision=directorSession.get(id).revision
  assert.throws(()=>directorSession.submit(id,director,{...claim,revision,key:'retry'}),{code:'STOCK'})
  buyerSession.submit(id,buyer,{revision,key:'purchase',tool:'place_order',args:{item:'food',quantity:50}})
  directorSession.submit(id,director,{revision:revision+1,key:'handover',tool:'handover',args:{successor:'dawn',reason:'rotation',risks:['Replenishment pending']}})
  assert.throws(()=>directorSession.query(id,director,'query_team',{section:'reviews'}),{code:'FORBIDDEN'})
  const successor=new CampaignStore(ledger),next=defaultAccess(successor.get(id),'director')
  const [review]=successor.query(id,next,'query_team',{section:'reviews'}).items as Data[]
  assert.deepEqual(review.args,{item:'food',quantity:50})
  successor.submit(id,next,{revision:revision+2,key:'settle',tool:'authorize',args:{proposal:review.proposal,version:review.version,decision:'approve',reason:'replace reserved stock'}})
  const actual=successor.get(id)
  assert.equal(actual.strategy.orders[0].owner,buyer.actor)
  assert.deepEqual(Object.values(actual.custody.claims).map(c=>[c.owner,c.remaining]),[[buyer.actor,50]])
  assert.equal(successor.replay(id).matched,true)
  assert.equal(successor.replay(id,revision).matched,true)
})

test('A cited packet remains raw past retention and a late citation cannot recover an expired sample',t=>{
  const ledger=new Ledger(':memory:')
  t.after(()=>ledger.db.close())
  const store=new CampaignStore(ledger),w=store.create({family:'sandbox',seed:12,ships:0,sites:1,retention:60,cadence:30})
  const who=defaultAccess(w),measured=w.seen.s1
  const entry={kind:'calculation',subject:'food',text:'Opening inventory',asset:'s1',evidence:[measured.seq],units:'kg',confidence:.8}
  store.submit(w.id,who,{revision:w.revision,key:'cite',tool:'record_knowledge',args:entry})
  store.submit(w.id,who,{revision:w.revision+1,key:'advance',tool:'advance_to_decision',args:{seconds:95}})
  const latest=store.get(w.id)
  assert.ok(latest.now>60)
  const packets=store.history(w.id,who,{asset:'s1',tag:'telemetry'}).events
  const pinned=packets.find(e=>e.seq===measured.seq)
  assert.deepEqual(pinned?.data.inventory,measured.inventory)
  const expired=store.history(w.id,null,{asset:'s1',tag:'telemetry'}).events.find(e=>e.measuredAt===30)
  assert.ok(expired)
  assert.throws(()=>store.submit(w.id,who,{revision:latest.revision,key:'expire',tool:'record_knowledge',args:{...entry,evidence:[expired.seq]}}),{code:'EVIDENCE_EXPIRED'})
  assert.equal(store.replay(w.id).matched,true)
})
