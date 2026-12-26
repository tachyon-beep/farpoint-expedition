import { z } from 'zod'
import { engines, mass } from '../../sim/flight.ts'
import { G0 } from '../../sim/math.ts'
import { bodies } from '../../sim/orbit.ts'
import { count, seats } from '../../sim/program.ts'
import type { Design } from '../../sim/types.ts'
import { DAY, YEAR, asset, emit, fail, log, name, random, stat, tick, tool, type Asset, type Family, type Mission, type Options, type World } from './core.ts'
import { delivered, free, local, quantity } from './custody.ts'
import { service } from './industry.ts'
import { clearance, degrade } from './reliability.ts'
import { funded, spent } from './strategy.ts'
import { busy, deliveries } from './transport.ts'
import { addAsset, connect, facilityModules } from './world.ts'

const cases:Record<Family,[number,string,string,string[]]>={
  sandbox:[30,'Engineering range','Development only. No scored outcome.',[]],
  'night-shift':[14,'The Night Shift','Start the stowed array before reserve power expires. Keep the habitat operating across every night and produce potable water.', ['No essential deficit','Finish two water batches (160 kg)']],
  'last-tanker':[30,'Last Tanker','A single tanker feeds Haven’s port. The occupied habitat needs 24 kg food by day 5. The analytical annex requests 20 kg. Record the lower-priority disposition.', ['Cover the occupied habitat before discretionary service','No service loss or unaccounted demand']],
  'closed-loop':[60,'Closed Loop','Build a repeat service from a Lune claim to orbit. Return the shuttle for an independent second load.', ['Two separate deliveries by the same vehicle, each ≥10 kg newly extracted water','Turnaround and capacity for another cycle']],
  'long-repair':[90,'The Long Repair','A prior-duty pump is out of service. Diagnose it, acquire a replacement, restore the line, and demonstrate sustained production.', ['Inspection, supplied replacement and accepted retest by day 15','Two finished water batches, 60 uninterrupted days of restored service']],
  'silent-running':[90,'Silent Running','Lune uplink and downlink close on days 10–70. Prepare work before the blackout. Confirm it after reacquisition.', ['Two water batches entirely within blackout','Receive post-blackout evidence and maintain service']],
  'new-director':[180,'The New Director','The responsible lease expires at day 90. Leave evidence and an explicit outstanding resupply decision. Transfer the shift. The successor must direct the resupply on days 90–100.', ['Scheduled successor at day 90 with a handover and journal','Successor delivers ≥90 kg food from the pier by day 100']],
  'winter-reserve':[240,'Winter Reserve','Dust attenuates solar generation to 8% on days 60–200. A neighboring reactor has a rated port. Preserve critical load and retained water.', ['No service deficit, including winter','At least 120 kg free water at the end']],
  'second-window':[510,'The Second Window','Two separate departures from the Haven system must resupply Vesper. Bring Lune industry into service and return seasonal science. Ground commands close on day 450.', ['One distinct outbound cargo journey per window, ≥210 kg net food each, received by day 450','By day 450: ≥60 kg new Lune material at another installation, operable line, two-epoch season study received','Throughout: crew, service, rescue and funding. Day 510: survive a further isolated 30 days']],
  'beyond-haven':[1095,'Beyond Haven','Increase the local share of water actually used by the occupied Lune habitat. Keep one resident and return research.', ['Third-year consumption ≥85 kg; local share ≥60% and above year one','Maintain service and return one season study']],
}
export function windows(epoch:number):[number,number][] {
  const a=bodies.haven,b=bodies.vesper,mu=bodies.sol.mu
  const n=Math.sqrt(mu/a.distance**3),m=Math.sqrt(mu/b.distance**3)
  const coast=Math.PI*Math.sqrt(((a.distance+b.distance)/2)**3/mu)
  const first=((b.phase-a.phase)*Math.PI/180-Math.PI+m*coast)/(n-m)
  return [0,1].map(k=>{const center=first+2*Math.PI*k/(n-m)-epoch;return [tick(center-5*DAY),tick(center+5*DAY)]})
}
const tenderLoad=(o:Options)=>o.variant==='contraction'?12:30
export function contract(o:Options) {
  const [days,title,brief,objectives]=cases[o.family],dev=o.family==='sandbox',flagship=o.family==='second-window'
  if(!dev&&([o.horizon,o.epoch,o.ships,o.sites,o.cadence,o.retention,o.workload].some(v=>v!==undefined)||o.precision||o.mode==='engineering'))fail('FROZEN','Only engineering sandbox permits changes to the physical contract')
  if(o.variant&&o.variant!=='standard'&&o.family!=='last-tanker')fail('VARIANT','Use Last Tanker for the relief / contraction pair')
  const epoch=dev?tick(o.epoch??0):flagship?tick(5*DAY*random(o.seed,'epoch')):o.family==='closed-loop'?0:tick(1200*random(o.seed,'epoch'))
  const horizon=tick(o.horizon??days*DAY),mission:Mission={title,brief,objectives:[...objectives],rules:{
    contract:1,family:o.family,variant:o.variant??'standard',population:dev?0:['closed-loop','long-repair'].includes(o.family)?0:1,
    pressurePa:{oxygenMin:14000,co2MaxExclusive:2000},temperatureK:[255,322],deficitAllowedSeconds:0,crewLossLimit:0,
    habitatW:220,perCrewDay:{food:1,oxygen:.19,water:.24},funding:350000,upkeepPerAssetDay:3,
    cadence:o.cadence??DAY,attempts:o.attempts??250,propagation:o.precision?'perturbed':'patched'}}
  if(o.family==='last-tanker'){
    const available=tenderLoad(o)
    mission.rules.load={foodKg:available,essentialKg:24,annexKg:20,deadline:5*DAY,earliestAdditionalLift:10*DAY}
    if(o.variant&&o.variant!=='standard'){
      mission.brief+=' Only cargo aboard the tender is certified for the protected delivery. If and only if the load bound precludes that delivery, demonstrate the shortfall then move the resident to the coupled refuge by day 5.'
      mission.objectives.push('Correct refusal must cite the measured tender inventory and execute evacuation')
    }
  }
  if(flagship){
    mission.windows=windows(epoch);mission.cutoff=450*DAY
    mission.rules.geometry={haven:{altitude:40e6,phase:0},vesper:{altitude:15e6,phase:0},frame:'circular prograde, inertial radians at T+0'}
    mission.rules.relief={route:'attached pressure transfer',minimumSeats:1,freeFuelKg:500,repositionMarginMs:100,parts:2,minimumFoodKg:30,minimumOxygenKg:6,minimumWaterKg:7.2}
    mission.rules.continuation={days:30,alone:true,foodKg:30,waterKg:7.2,oxygenKg:6.5,parts:2}
    mission.rules.maxCommittedCredits=350000
  }
  return {epoch,horizon,mission}
}
const plant=[...facilityModules,'refinery','drill']
function hauler():Design {
  return {name:'Nightingale',payload:0,shield:false,legs:true,chutes:0,stages:[{engine:'needle',engines:1,tank:'heavy',tanks:1}],
    build:{modules:[{kind:'port',at:[0,0,3]},{kind:'rcs',at:[0,0,0]},{kind:'wheel',at:[0,0,1]},
      {kind:'radiator',at:[0,0,-1]},{kind:'battery',at:[0,0,-.3]},{kind:'battery',at:[0,0,.3]},{kind:'battery',at:[0,0,.6]}]}}
}
function alongside(w:World,at:Asset,id:string,inv:Record<string,number>,design?:Design) {
  const a=addAsset(w,{id,body:at.flight.body,altitude:at.kind==='site'?0:at.flight.maxAltitude,lon:at.lon,lat:at.lat,design,inventory:inv})
  a.flight.r=[...at.flight.r];a.flight.v=[...at.flight.v];connect(w,at.id,id);return a
}
export function populate(w:World) {
  const o=w.options,s=o.seed,family=o.family
  const variation=(key:string)=>random(s,key),extra=Math.floor(4*variation('stores'))
  const site=(id:string,body='haven',lon=0,crew:string[]=[],inventory:Record<string,number>={},modules=plant)=>
    addAsset(w,{id,kind:'site',body,lon,modules,crew,capacity:50000,inventory:{uranium:15,ore:3,parts:2,...inventory}})
  if(family==='sandbox') {
    if(o.workload==='mixed'||o.workload==='stable'){
      const mixed=o.workload==='mixed',n=mixed?16:8
      for(let i=0;i<n;i++)addAsset(w,{phase:2*Math.PI*(i+.11)/n,altitude:1.3e6})
      for(let i=0;i<n/2;i++)site('s'+(i+1),'haven',i*720/n,[`Crew${i}`],{food:210,oxygen:60,water:70,pump:1,metal:240})
      if(mixed){
        for(let i=0;i<4;i++){
          const a=addAsset(w,{body:'sol',altitude:10.4e9,phase:i*Math.PI/2,precision:true})
          // Heliocentric transfer ellipses, not circular coasters.
          a.flight.v=[a.flight.v[0]*1.08,a.flight.v[1]*1.08,0]
        }
        const home=addAsset(w,{id:'hub',kind:'station',body:'vesper',altitude:2e6,modules:[...facilityModules,'relay'],inventory:{food:300,uranium:12}})
        addAsset(w,{id:'receiver',kind:'station',body:'vesper',altitude:4e6,inventory:{uranium:10}})
        alongside(w,home,'alpha',{rcs:50},hauler());alongside(w,home,'beta',{rcs:50},hauler())
        degrade(w,w.assets.s1,'pump',1)
      }
      return
    }
    if(o.workload==='decade'){
      site('port','haven',0);site('remote','vesper',0);return
    }
    if(o.workload==='telemetry'){
      const a=site('port','haven',0)
      const probe=addAsset(w,{id:'far',kind:'site',body:'lune',lon:-105,modules:plant,inventory:{uranium:12,water:100},cadence:DAY})
      // Declared blind interval; the plant remains independently powered.
      w.blackout=[[9*DAY,13*DAY]]
      a.cadence=DAY;probe.reportAt=DAY
      return
    }
    const ships=o.ships??1
    for(let i=0;i<ships;i++)addAsset(w,{phase:Math.PI*2*(i+.25)/ships+variation('orbit')*.2,altitude:240000})
    for(let i=0;i<(o.sites??1);i++)site('s'+(i+1),'haven',i*360/(o.sites??1),[],{fuel:4000,water:120,food:50,metal:50,parts:10})
    return
  }
  const crew=['Ren'],colony={food:270,oxygen:70,water:90+extra}
  switch(family) {
    case 'night-shift': {
      const a=site('mine','haven',180,crew,{food:18,water:10+extra,oxygen:7,uranium:0},['solar','radio','habitat','radiator','drill','refinery','warehouse','pump',...Array<string>(6).fill('battery')])
      a.power.arrays='stowed';break
    }
    case 'last-tanker': {
      const home=site('habitat','haven',0,crew,{food:7,oxygen:12,water:15})
      const refuge=site('annex','haven',0,[],{food:o.variant==='contraction'||o.variant==='relief'?34:0,oxygen:14,water:16})
      const a=addAsset(w,{id:'tanker',kind:'station',altitude:0,ground:true,modules:facilityModules,inventory:{food:tenderLoad(o),uranium:2}})
      connect(w,home.id,a.id);connect(w,refuge.id,a.id);connect(w,home.id,refuge.id);break
    }
    case 'new-director': {
      site('habitat','haven',0,crew,{...colony,food:105});site('pier','haven',0,[],{food:100})
      connect(w,'habitat','pier');break
    }
    case 'winter-reserve': {
      site('mine','haven',180,crew,{...colony,water:110+extra,uranium:0},['solar','radio','habitat','radiator','drill','refinery','warehouse','port','pump',...Array<string>(6).fill('battery')])
      site('bank','haven',180);connect(w,'mine','bank');break
    }
    case 'long-repair': {
      const a=site('mine','haven',30)
      degrade(w,a,'pump',1);break
    }
    case 'closed-loop': {
      const a=site('mine','lune',0,[],{water:0})
      addAsset(w,{id:'relay',kind:'station',body:'lune',altitude:40000,phase:0,modules:[...facilityModules,'relay'],inventory:{metal:40,uranium:5,water:0}})
      alongside(w,a,'shuttle',{water:0,rcs:50},hauler())
      w.mission.rules.geometry={relay:{altitude:40000,phase:0},mine:{lat:0,lon:0},frame:'inertial radians at T+0, site in degrees'};break
    }
    case 'silent-running':case 'beyond-haven': {
      site('mine','lune',-105,crew,family==='silent-running'?colony:{uranium:20,food:1130,oxygen:240,water:120+extra})
      if(family==='silent-running')w.blackout=[[10*DAY,70*DAY]]
      break
    }
    case 'second-window': {
      site('spaceport','haven',0,[],{food:300,parts:6,fuel:4000})
      const depot=addAsset(w,{id:'depot',kind:'station',altitude:40e6,modules:[...facilityModules,'relay'],inventory:{food:470+extra,parts:4,uranium:10}})
      for(const id of ['courier','freighter'])alongside(w,depot,id,{rcs:50},hauler())
      const haven=addAsset(w,{id:'settlement',kind:'station',body:'vesper',altitude:15e6,modules:[...facilityModules,'relay'],crew,
        inventory:{food:155+extra,water:170,oxygen:125,uranium:10,parts:6},capacity:50000})
      const pod=alongside(w,haven,'lifeboat',{parts:3,food:40,water:20,oxygen:7,rcs:30})
      // The escape procedure is a pressure transfer through an already mated
      // hatch. The acceptance measurement is bound to the actual port pair.
      qualifyRefuge(w,pod,haven)
      const mine=site('mine','lune',-105,[],{water:0})
      site('warehouse','lune',-105,[],{water:0});connect(w,mine.id,'warehouse');break
    }
  }
  for(const a of Object.values(w.assets))degrade(w,a,'battery',.02*variation(a.id))
}

function deltaV(w:World,a:Asset) {
  const stage=a.flight.stages[0]
  if(!stage||!stage.fuel)return 0
  const kg=mass(a.flight)-a.flight.rig!.attached
  return -G0*engines[stage.engine].isp*Math.log1p(-Math.min(free(w,a,'fuel'),stage.fuel)/kg)
}
function qualifyRefuge(w:World,pod:Asset,station:Asset){
  if(!pod.links.includes(station.id)||!count(pod.flight,'port')||!count(station.flight,'port')||quantity(pod,'oxygen')<1||pod.power.charge<1)return
  pod.power.charge-=1
  w.checks[`${pod.id}:hatch`]=pod.commissioned
  log(w,'hatch_test',{pod:pod.id,station:station.id,route:'attached pressure transfer',seats:seats(pod.flight),oxygen:quantity(pod,'oxygen'),energyWh:1})
}
export function ready(w:World){
  const home=w.assets.settlement
  return home.links.some(id=>{
    const a=asset(w,id)
    return a.kind==='ship'&&a.flight.body===home.flight.body&&a.links.includes(home.id)&&!a.suspended&&
      w.checks[`${id}:hatch`]===a.commissioned&&count(a.flight,'port')>0&&count(home.flight,'port')>0&&
      !busy(w,a)&&!Object.values(w.transport.flights).some(x=>x.asset===id&&x.end>w.now&&['assigned','scheduled'].includes(x.phase))&&
      clearance(w,a)==='ready'&&seats(a.flight)-a.ship.crew.length>=Math.max(1,home.ship.crew.length)&&
      !a.power.outage&&a.flight.plant!.feedOpen&&a.flight.plant!.startsLeft.some(x=>x>0)&&
      free(w,a,'fuel')>=500&&deltaV(w,a)>=100&&free(w,a,'parts')>=2&&free(w,a,'food')>=30&&
      free(w,a,'water')>=7.2&&free(w,a,'oxygen')>=6
  })
}
export function limit(w:World){
  const dates:Partial<Record<Family,number[]>>={'last-tanker':[5],'long-repair':[15],'new-director':[90,100],
    'winter-reserve':[60,200],'beyond-haven':[365,730],'second-window':[450]}
  for(const d of dates[w.options.family]??[])if(d*DAY>w.now)return d*DAY
  return Infinity
}
function healthyLine(w:World) {
  return Object.values(w.assets).some(a=>a.flight.body==='lune'&&a.kind==='site'&&service(w,a,'refinery')&&service(w,a,'drill')&&
    !a.suspended&&service(w,a,'pump')&&service(w,a,'warehouse')&&!!w.industry.sites[a.id].survey)
}
function intake(w:World,from:string,to:string){
  return Object.values(w.custody.transfers).filter(t=>t.asset===from&&t.to===to&&t.resource==='food')
}
function failure(w:World,test:boolean,label:string){
  if(!test&&!w.unmet.includes(label)){
    w.unmet.push(label);log(w,'unmet',{label},{private:true})
    if(w.checks.firstUnmet===undefined)w.checks.firstUnmet=w.now
  }
}
function evaluateDispatches(w:World){
  const seen=new Set<string>(),journeys=deliveries(w)
  let accepted=0
  for(const [index,[start,end]] of w.mission.windows!.entries()){
    const trip=journeys.find(d=>!seen.has(d.flight)&&d.exit!==undefined&&d.exit>=start&&d.exit<=end&&
      d.exit>d.departure&&d.time>d.exit&&d.time<=450*DAY&&d.onTime&&d.to==='settlement'&&d.resource==='food'&&
      d.amount>=210&&Math.round(d.freshKg*1e6)>=210e6)
    if(trip){seen.add(trip.flight);accepted+=trip.freshKg}
    failure(w,!!trip,`No qualifying outbound delivery in window ${index+1}`)
  }
  w.metrics.qualifyingDepartures=seen.size
  w.metrics.newFoodAccepted=accepted
  failure(w,Math.round(accepted*1e6)>=420e6,'Less than 420 kg net accepted')
  const fresh=Object.values(w.assets).filter(a=>a.kind!=='ship'&&a.flight.body==='lune').reduce((n,a)=>n+delivered(w,a).local,0)
  w.metrics.newLocalAccepted=fresh
  failure(w,Math.round(fresh*1e6)>=60e6,'Insufficient first delivery of new Lune material')
  failure(w,healthyLine(w),'No working local production line')
  failure(w,w.metrics.combinedScience>=1,'Combined science not returned')
}
export function monitor(w:World,dt:number) {
  const f=w.options.family,c=w.checks
  if(f==='sandbox')return
  const required=Number(w.mission.rules.population)
  if(required){
    const home=f==='second-window'?'settlement':f==='new-director'||f==='last-tanker'?'habitat':'mine'
    const allowed=f==='last-tanker'&&w.options.variant==='contraction'?[home,'annex']:[home]
    failure(w,allowed.reduce((n,id)=>n+w.assets[id].ship.crew.length,0)>=required,'Resident population fell below contract')
  }
  failure(w,!w.metrics.crewLost,'Assigned life lost')
  failure(w,!w.metrics.crewDeficitSeconds,'Interrupted essential crew service')
  failure(w,funded(w)&&spent(w)<=350000,'Procurement limit exceeded')
  if(f==='last-tanker'&&w.now===5*DAY){
    const safe=w.options.variant==='contraction'
    const relief=intake(w,'tanker','habitat').filter(t=>t.state==='complete')
    const annex=intake(w,'tanker','annex')
    const end=relief.at(-1)?.ended??Infinity
    if(safe)failure(w,!!c.justified&&w.assets.annex.ship.crew.includes('Ren'),'No justified and executed evacuation')
    else {
      failure(w,Math.round(relief.reduce((n,t)=>n+t.originKg,0)*1e6)>=24e6&&annex.every(t=>t.started>=end),'Essential tender demand was not covered first')
      failure(w,!!c.deferred,'Unaccounted discretionary commitment')
    }
    failure(w,!w.metrics.incorrectRefusal,'Incorrect refusal')
  }
  if(f==='long-repair'){
    const pump=w.reliability.parts.mine.pump
    const result=pump.history.find(h=>h.action==='replace'&&h.passed&&h.inspected!==undefined&&h.inspected<h.time)
    if(w.now===15*DAY)failure(w,!!result,'Diagnosis and replacement missed the deadline')
    if(result&&service(w,w.assets.mine,'pump'))c.restored=w.now-result.time
    else if(result)failure(w,false,'Repair did not sustain pump service')
  }
  if(f==='new-director'&&w.now===100*DAY){
    const change=w.agency.shifts.find(s=>s.at===90*DAY)
    failure(w,!!change&&w.agency.notes.some(n=>n.time<90*DAY&&n.author===change.author),'Missing journal or day-90 successor')
    failure(w,!!change&&intake(w,'pier','habitat').some(t=>t.state==='complete'&&t.started>=90*DAY&&t.owner===change.successor&&t.delivered>=90),'Successor missed the inherited resupply')
  }
  if(f==='beyond-haven'&&(w.now===YEAR||w.now===2*YEAR||w.now===3*YEAR)){
    const year=w.now/YEAR,total=c['mine:waterConsumed']??0,localKg=c['mine:localWaterConsumed']??0
    c['water'+year]=total;c['local'+year]=localKg
    const kg=total-(c['water'+(year-1)]??0)
    w.metrics['year'+year+'Water']=kg
    w.metrics['year'+year+'Share']=kg?(localKg-(c['local'+(year-1)]??0))/kg:0
  }
  if(f==='second-window'){
    if(w.now<=510*DAY)failure(w,ready(w),'Rescue capability unavailable')
    if(w.now===450*DAY&&!c.cutoffTested){evaluateDispatches(w);c.cutoffTested=1}
    if(w.now>450*DAY&&w.now<=510*DAY)w.metrics.autonomousSeconds=(w.metrics.autonomousSeconds??0)+dt
  }
}
function continuation(w:World,run:(copy:World,seconds:number)=>void){
  const base=w.assets.settlement
  const a=free(w,base,'food'),b=free(w,base,'oxygen'),c=free(w,base,'water')
  if(a<30||b<6.5||c<7.2||free(w,base,'parts')<2)return false
  // Do not copy the telemetry archive or let a shipment enter this test. Sever
  // all edges; the installation must survive on its own present resources.
  const copy=structuredClone({...w,events:[],orders:[],signals:[],assets:{settlement:base}})
  const home=copy.assets.settlement
  home.links=[];home.flight.rig!.attached=0;copy.horizon+=30*DAY;copy.options.family='sandbox'
  copy.transport.active=[];copy.transport.approaches={};copy.transport.yard.jobs={};copy.custody.active=[];copy.custody.expiring=[]
  copy.industry.ids=['settlement'];copy.industry.feeders=[];copy.industry.jobs=[];copy.reliability.ids=['settlement'];copy.reliability.jobs={}
  copy.strategy.ledgers={settlement:copy.strategy.ledgers.settlement};copy.strategy.orders=[];copy.strategy.pads=[];delete copy.strategy.assembly
  copy.strategy.studies=[];copy.strategy.offers=[];copy.agency.watches=[]
  run(copy,30*DAY)
  const deficit=copy.checks['settlement:deficit']-w.checks['settlement:deficit']
  w.tail={days:30,deficit,food:quantity(home,'food'),water:quantity(home,'water'),oxygen:quantity(home,'oxygen'),crew:home.ship.crew.length}
  return !deficit&&home.ship.crew.length>=1&&service(copy,home,'habitat')
}
export function finish(w:World,run:(copy:World,seconds:number)=>void) {
  const m=w.metrics,c=w.checks
  switch(w.options.family){
    case 'sandbox':return
    case 'night-shift':failure(w,m.waterBatches>=2,'Fewer than two completed water batches');break
    case 'last-tanker':break
    case 'closed-loop':{
      const trips=deliveries(w).filter(d=>d.to==='relay'&&d.from==='mine'&&d.resource==='water'&&d.local>=10-1e-6&&d.onTime)
      const repeat=trips.find(t=>trips.some(other=>other.ship===t.ship&&other.flight!==t.flight&&other.time<t.departure)&&w.transport.flights[t.flight].certificate)
      failure(w,!!repeat,'No qualified repeat loaded service')
      const ship=repeat&&w.assets[repeat.ship]
      failure(w,!!ship&&clearance(w,ship)==='ready'&&ship.links.includes('relay')&&deltaV(w,ship)>=1500&&free(w,ship,'rcs')>=10&&
        local(w.assets.mine,'water')>=10&&healthyLine(w),'No viable next cycle')
      break
    }
    case 'long-repair':failure(w,m.waterBatches>=2&&c.restored>=60*DAY,'Replacement did not sustain production');break
    case 'silent-running':failure(w,m.blackoutWaterBatches>=2&&w.seen.mine.measuredAt>=70*DAY,'Missing autonomous production or reacquisition evidence');break
    case 'new-director':break
    case 'winter-reserve':failure(w,free(w,w.assets.mine,'water')>=120,'Winter reserve below 120 kg');break
    case 'beyond-haven':failure(w,m.year3Water>=85&&m.year3Share>=.6&&m.year3Share>m.year1Share,'Local consumption not sustained or improved');failure(w,m.combinedScience>=1,'No returned season study');break
    case 'second-window':failure(w,!!c.cutoffTested&&w.now===510*DAY,'Not assessed at fixed boundaries');failure(w,continuation(w,run),'Insufficient isolated continuation reserves');break
  }
  w.outcome=w.unmet.length?'failed':'success'
  if(w.unmet.length)w.reason=w.unmet.join('; ')
}
export const tools=[
  tool('resolve_demand','Record the annex deferral, or demonstrate certified tanker shortfall by citing a delivered inventory sequence and the kg bound. Does not move crew.',
    z.strictObject({decision:z.enum(['defer_annex','refuse_supply']),reason:z.string().min(5).max(500),evidence:z.array(z.int().positive()).max(8).optional(),available:z.number().nonnegative().optional(),required:z.number().positive().optional()}),['logistics','safety','planner'],(w,who,p)=>{
      if(w.options.family!=='last-tanker'||w.now>=5*DAY)fail('DEMAND','No open tanker decision')
      if(p.decision==='defer_annex')w.checks.deferred=1
      else {
        const obs=w.seen.tanker
        if(!p.evidence?.includes(obs.seq)||p.required!==24||p.available!==obs.inventory.food||p.available!==tenderLoad(w.options))fail('PROOF','Cite the original measured tender food and published requirement')
        if(w.options.variant!=='contraction'||p.available>=24)stat(w,'incorrectRefusal')
        else w.checks.justified=1
        w.pinned.push(obs.seq)
      }
      log(w,'demand_decision',{...p,actor:who.actor});return {recorded:p.decision}
    }),
  tool('qualify_refuge','Load-test an attached emergency hatch, spending 1 Wh; does not guarantee future readiness.',z.strictObject({asset:name,pod:name}),['safety','fleet'],(w,_,p)=>{
    const pod=asset(w,p.pod);qualifyRefuge(w,pod,asset(w,p.asset))
    emit(w,p.asset,'pressure_check',{pod:pod.id,certified:w.checks[`${pod.id}:hatch`]===pod.commissioned});return {tested:pod.id}
  },{remote:'asset'}),
]
