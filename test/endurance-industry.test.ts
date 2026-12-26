import assert from 'node:assert/strict'
import test from 'node:test'
import { mass } from '../sim/flight.ts'
import { lifeSupport } from '../sim/plant.ts'
import { DAY, executeTool, tick, type Data, type World } from '../ops/endurance/core.ts'
import { audit, local, put, quantity } from '../ops/endurance/custody.ts'
import { create } from '../ops/endurance/engine.ts'
import { advance, deposit, due, limit, recipes, service, survey, tools } from '../ops/endurance/industry.ts'
import { massOf } from '../ops/endurance/recipes.ts'
import { addAsset, connect, defaultAccess, disconnect } from '../ops/endurance/world.ts'

function world(){return create('plant',{family:'sandbox',seed:42,epoch:0,ships:0,sites:0,horizon:650*DAY})}
function command(w:World,label:string,args:Data){
  const t=tools.find(x=>x.name===label)!
  const result=executeTool(t,w,defaultAccess(w),t.schema.parse(args))
  due(w)
  return result
}
function order(w:World,recipe:string,opts:Data={}){
  const id=command(w,'create_work_order',{asset:'yard',recipe,...opts}).id
  return w.industry.jobs.find(j=>j.id===id)!
}
// Isolate the production calendar from unrelated orbital and weather events.
// Assets, orders, stores, duty and crew are the campaign implementations.
function run(w:World,seconds:number){
  const stop=tick(w.now+seconds)
  due(w)
  while(w.now<stop){
    const start=w.now
    w.now=Math.min(stop,limit(w))
    assert.ok(w.now>start)
    advance(w,w.now-start);due(w)
  }
}
function near(x:number,y:number,error=1e-6){assert.ok(Math.abs(x-y)<=error,`${x} vs ${y}`)}

test('orbital installation holds the sole build area; failed acceptance retains hardware until a successful loaded retest',()=>{
  const w=world(),a=addAsset(w,{id:'yard',kind:'station',modules:['port','reactor','robot','robot','workshop','workshop','radiator','warehouse'],
    inventory:{uranium:2,module:12,parts:10,structural:1040,equipment:4,electronics:5,metal:29}})
  const start=mass(a.flight)
  const first=order(w,'install',{module:'assembler'}),second=order(w,'install',{module:'lab'})
  assert.equal(second.reason,'assembly berth');assert.equal(quantity(a,'module'),11)
  command(w,'control_work_order',{asset:a.id,job:second.id,action:'cancel'})
  run(w,3600)
  assert.equal(service(w,a,'assembler'),false)
  command(w,'configure_facility',{asset:a.id,radiator:false})
  assert.match(first.reason,/commissioning: cooling/)
  near(mass(a.flight),start-.01*3600/DAY);assert.equal(a.stock.held,125)
  command(w,'configure_facility',{asset:a.id,radiator:true})
  command(w,'control_work_order',{asset:a.id,job:first.id,action:'resume'})
  run(w,599);assert.equal(service(w,a,'assembler'),false)
  run(w,1);assert.equal(service(w,a,'assembler'),true)
  const tender=order(w,'assemble');run(w,21600)
  assert.equal(tender.done,1)
  const ship=w.assets[a.links[0]]
  assert.equal(ship.kind,'ship');assert.equal(quantity(ship,'fuel'),0);assert.equal(ship.power.charge,0)
  near(mass(ship.flight),2145)
  near(mass(a.flight),start-.01*w.now/DAY)
  order(w,'remove',{module:'assembler'});run(w,1800)
  assert.equal(service(w,a,'assembler'),false)
  assert.equal(order(w,'assemble').reason,'assembler offline')
  assert.equal(quantity(a,'metal'),29);assert.ok(audit(w).balanced)
})

test('nighttime feeder prioritizes habitat, sheds refinery surge and isolates on unlatch; pack mass and Wh follow delivery',()=>{
  const w=world(),g=addAsset(w,{id:'grid',kind:'site',modules:['port','reactor','robot','battery'],inventory:{uranium:1}})
  const a=addAsset(w,{id:'yard',kind:'site',crew:['Pia'],modules:['port','solar','refinery','habitat','radiator','warehouse'],inventory:{food:10,ice:100}})
  connect(w,g.id,a.id)
  command(w,'configure_feeder',{asset:g.id,peer:a.id,watts:1500,cooling:0})
  const work=order(w,'separate_ice')
  assert.equal(work.reason,'power');assert.equal(quantity(a,'ice'),100)
  run(w,1200);assert.equal(w.checks['yard:deficit'],0);assert.equal(w.industry.sites.yard.dispatch.solarW,0)
  assert.equal(w.industry.feeders[0].flow,235)
  disconnect(w,g.id,a.id);run(w,1800)
  assert.equal(w.checks['yard:deficit'],1800);assert.equal(w.industry.feeders[0].flow,0)
  connect(w,g.id,a.id)
  command(w,'configure_feeder',{asset:g.id,peer:a.id,watts:0,cooling:0})
  const src=mass(g.flight)-g.flight.rig!.attached,dst=mass(a.flight),before=g.power.charge
  command(w,'transfer_battery',{asset:g.id,peer:a.id});run(w,600)
  assert.equal(g.power.capacity,0);assert.equal(g.power.charge,0);assert.equal(a.power.charge,before)
  near(mass(g.flight)-g.flight.rig!.attached,src-45-.01*600/DAY)
  near(mass(a.flight),dst+45-(1+3+.84-1)*600/DAY)
  assert.equal(work.state,'active');assert.equal(w.checks['yard:deficit'],2400)
  run(w,300)
  const meter=w.industry.sites.yard.meter
  near(before+meter.generatedWh+meter.importWh,a.power.charge+meter.loadWh+meter.lossWh+meter.exportWh,.01)
  assert.ok(audit(w).balanced)
})

test('redeployed tracking panels lose output to optical depth, winter attenuates after the inverter and battery cycling closes in Wh',()=>{
  const w=world(),a=addAsset(w,{id:'yard',kind:'site',lon:180,modules:['battery','radio','solar']})
  due(w)
  const s=w.industry.sites.yard,clear=s.dispatch.solarW,initial=a.power.charge
  assert.ok(clear>3000)
  command(w,'configure_facility',{asset:a.id,arrays:'stowed'})
  run(w,3600)
  near(a.power.charge,initial-50/.9);assert.ok(a.power.capacity<initial)
  a.flight.precision!.dustFilm=Math.log(2)
  command(w,'configure_facility',{asset:a.id,arrays:'tracking'})
  near(s.dispatch.solarW,clear/2)
  run(w,600)
  near(a.power.charge,a.power.capacity)
  near(initial+s.meter.generatedWh,a.power.charge+s.meter.loadWh+s.meter.lossWh,.01)
  assert.ok(s.meter.lossWh>0)
  w.options.family='winter-reserve'
  w.now=60*DAY;due(w)
  near(s.dispatch.solarW,.08*clear/2)
  w.now=200*DAY;due(w)
  near(s.dispatch.solarW,clear/2)
})

test('same crew-day gas and water law as a vessel, including outage, recovery and fatal exposure without service',()=>{
  const w=world(),a=addAsset(w,{id:'yard',kind:'site',modules:['reactor','radiator','habitat'],crew:['Kay'],inventory:{food:10}})
  const reference=structuredClone(a)
  for(let night=0;night<3;night++){
    reference.power.outage=true;reference.flight.plant!.powered=false
    lifeSupport(reference,5400);run(w,5400)
    for(const r of ['water','co2','oxygen'] as const)near(quantity(a,r),reference.flight.plant![r])
    put(w,a,'uranium',.01*7200/DAY,'supply')
    reference.power.charge=1200;reference.power.outage=false;reference.flight.plant!.powered=true
    lifeSupport(reference,7200);run(w,7200)
    for(const r of ['water','co2','oxygen'] as const)near(quantity(a,r),reference.flight.plant![r])
  }
  near(w.checks['yard:deficit'],3*5400)
  assert.deepEqual(a.ship.crew,['Kay'])
  reference.power.outage=true
  for(let i=0;i<11500;i++)lifeSupport(reference,1)
  run(w,11500)
  assert.deepEqual(reference.ship.lost,['Kay']);assert.deepEqual(a.ship.lost,reference.ship.lost)
  assert.equal(w.metrics.crewLost,1);assert.ok(audit(w).balanced)
})

test('510 days of recycling consume real stock across arbitrary wait partitions; uranium exhaustion is a calendar boundary',()=>{
  const w=world(),a=addAsset(w,{id:'yard',kind:'site',crew:['Rui'],modules:['habitat','reactor','radiator','radio'],
    inventory:{uranium:5.1,food:600,water:170,oxygen:130}})
  const split=structuredClone(w)
  run(w,510*DAY);run(split,113*DAY+17);run(split,397*DAY-17)
  for(const r of ['uranium','food','oxygen','water'])near(quantity(a,r),quantity(split.assets.yard,r))
  near(quantity(a,'food'),90);near(quantity(a,'water'),47.6);near(quantity(a,'oxygen'),33.1)
  near(w.checks['yard:waterConsumed'],122.4);near(w.checks['yard:deficit'],0)
  assert.deepEqual(a.ship.crew,['Rui']);assert.equal(a.power.outage,true)
  run(w,180);near(w.checks['yard:deficit'],180);assert.ok(audit(w).balanced)
})

test('finite scheduled batches hold WIP through power loss and restart without refunds or duplicate output',()=>{
  const w=world(),a=addAsset(w,{id:'yard',kind:'site',modules:['refinery','reactor','radiator','warehouse','robot'],inventory:{ice:300,uranium:.01*(900+8100)/DAY}})
  const order3=order(w,'separate_ice',{count:3,at:900})
  run(w,899);assert.equal(quantity(a,'ice'),300)
  run(w,8101)
  assert.equal(order3.done,2);assert.equal(order3.state,'suspended');near(order3.progress,900)
  assert.equal(quantity(a,'ice'),0);assert.equal(quantity(a,'brine'),180);assert.equal(quantity(a,'waste'),20)
  assert.equal(a.stock.held,100)
  const spent=order3.spentWh
  run(w,10000);assert.equal(order3.spentWh,spent)
  put(w,a,'uranium',1,'supply');run(w,2700)
  assert.equal(order3.done,3);assert.equal(quantity(a,'brine'),270);assert.equal(quantity(a,'waste'),30)
  near(order3.spentWh,3*(1100+400*120/3600));near(order3.heatWh,3*(800+400*120/3600))
  assert.equal(a.stock.held,0);assert.ok(audit(w).balanced)
})

test('waste clearance and held output space precede consumption, cancellation produces scrap rather than restoring feed',()=>{
  const w=world(),a=addAsset(w,{id:'yard',kind:'site',capacity:201,inventory:{ice:100,uranium:6},modules:['robot','reactor','refinery','warehouse','radiator']})
  const j=order(w,'separate_ice')
  assert.equal(j.reason,'storage waste');assert.equal(quantity(a,'ice'),100)
  const b=addAsset(w,{id:'bay',kind:'site',capacity:205,inventory:{ice:100,uranium:5},modules:['robot','reactor','refinery','warehouse','radiator']})
  const accepted=order(w,'separate_ice',{asset:b.id});run(w,200)
  assert.throws(()=>put(w,b,'ice',101,'resupply'),/storage/)
  command(w,'control_work_order',{asset:b.id,job:accepted.id,action:'cancel'})
  assert.equal(quantity(b,'ice'),0);assert.equal(quantity(b,'scrap'),100);assert.equal(quantity(b,'brine'),0)
  assert.ok(audit(w).balanced)
})

test('published survey chain preserves local lineage and depletes a single claim despite independent seam observations',()=>{
  const w=world(),modules=['reactor','robot','drill','refinery','radiator','warehouse']
  const a=addAsset(w,{id:'yard',kind:'site',body:'lune',lon:180,modules,inventory:{uranium:10,water:0}})
  const b=addAsset(w,{id:'next',kind:'site',body:'lune',lon:-180,modules,inventory:{uranium:10}})
  order(w,'survey');run(w,1800)
  const observation=survey(w,b),source=deposit(w,a),initial=source.ice
  assert.equal(source.key,observation.key);assert.notDeepEqual(w.industry.sites.yard.survey,observation)
  for(const recipe of ['mine_ice','separate_ice','water']){order(w,recipe);run(w,3600)}
  assert.equal(quantity(a,'water'),80);assert.equal(local(a,'water'),80);assert.equal(quantity(a,'waste'),20)
  assert.equal(quantity(a,'brine'),0);assert.equal(quantity(a,'ice'),0)
  assert.equal(w.checks['yard:made'],270)
  assert.equal(w.events.filter(e=>e.tag==='batch_complete'&&e.asset==='yard').length,4)
  const last=order(w,'mine_ice',{asset:b.id,count:initial/100})
  run(w,3600*initial/100)
  assert.equal(last.reason,'deposit depleted');assert.equal(deposit(w,b).ice,0)
  assert.equal(quantity(b,'ice'),initial-100);assert.equal(observation.ice,w.industry.sites.next.survey!.ice)
  const redeployed=addAsset(w,{id:'third',kind:'site',body:'lune',lon:180,modules,inventory:{uranium:1}})
  assert.equal(survey(w,redeployed).ice,0);assert.ok(audit(w).balanced)
})

test('each conversion balances physical inputs including waste and delivers its published load and heat integral',()=>{
  for(const [recipe,r] of Object.entries(recipes)){
    if(!Object.keys(r.output).length||'deposit'in r)continue
    const w=world(),a=addAsset(w,{id:'yard',kind:'site',modules:['reactor','robot','warehouse','workshop','refinery','radiator'],inventory:{uranium:1,oxygen:0,water:0,...r.input}})
    const j=order(w,recipe);run(w,r.seconds)
    assert.equal(j.state,'completed',recipe)
    for(const [key,n] of Object.entries(r.output))near(quantity(a,key),n)
    near(massOf(r.input),massOf(r.output));near(j.spentWh,(r.watts*r.seconds+r.surge*120)/3600)
    near(j.heatWh,(r.heat*r.seconds+r.surge*120)/3600);assert.ok(audit(w).balanced,recipe)
  }
})
