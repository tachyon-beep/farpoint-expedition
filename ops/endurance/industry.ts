import { z } from 'zod'
import { groundRating, spin } from '../../sim/environment.ts'
import { DEG, norm } from '../../sim/math.ts'
import { bodies } from '../../sim/orbit.ts'
import { EPS, LIMIT, asset, emit, fail, name, random, stat, tick, tool, uid, type Amounts, type Asset, type Setup, type Tool, type World } from './core.ts'
import { free, hold, kg, put, room, take } from './custody.ts'
import { count, idle, meter, network, operating, powerLimit, powerStep, recharge, request, type Dispatch, type Feeder, type Grid, type Meter } from './grid.ts'
import { acceptance, batteryKit, craft, massOf, modules, recipes, type Module, type Recipe, type RecipeId } from './recipes.ts'
import { duty, dutyLimit, factor } from './reliability.ts'
import { addAsset, connect } from './world.ts'
import { profile } from '../expedition/bridge.ts'
export { recipes }

interface Deposit {key:string;ice:number;ore:number;bearing:number;fraction:number}
interface Equipment {id:string;kind:Module;mass:number}
interface Pack {id:string;capacity:number;charge:number}
interface Site {
  dispatch:Dispatch;meter:Meter;survey?:Deposit;surveys:number;hardware:Equipment[];priority:Amounts
}
type State='requested'|'awaiting'|'reserved'|'active'|'suspended'|'completed'|'cancelled'|'failed'
interface Work {
  id:string;owner:string;asset:string;recipe:RecipeId;module?:Module;peer?:string;receive?:boolean
  count:number;done:number;at:number;started?:number;interval:number;priority:number;state:State;reason:string
  input:Amounts;machine:Module;held:boolean;paused:boolean;commissioning:boolean;startup:number
  progress:number;spentWh:number;heatWh:number;rate:number;batch:string;mass:number;watts:number;heat:number
}
export interface Industry {
  ids:string[];sites:Record<string,Site>;deposits:Record<string,Deposit>;feeders:Feeder[];jobs:Work[]
  maintenance:Amounts;packs:Record<string,Pack[]>
}
export function init():Industry {return {ids:[],sites:{},deposits:{},feeders:[],jobs:[],maintenance:{},packs:{}}}
export function setup(w:World,a:Asset,_config:Setup){
  if(a.kind==='ship')return
  const industry=w.industry
  industry.ids.push(a.id);industry.ids.sort()
  industry.sites[a.id]={dispatch:idle(),meter:meter(),surveys:0,hardware:[],priority:{}}
  a.power.capacity=a.power.charge=count(a,'battery')*1200
  if(w.options.family==='night-shift'&&a.modules.includes('solar'))a.power.arrays='stowed'
  w.checks[a.id+':deficit']=w.checks[a.id+':made']=0
}

// Same kilometre-scale, seam-free equal-latitude claims as sim/industry.
// Every survey is an observation, never a second copy of the deposit.
export function deposit(w:World,a:Asset):Deposit {
  const f=a.flight,b=bodies[f.body],r=b.radius
  const latitude=a.kind==='site'?a.lat:Math.atan2(f.r[2],Math.hypot(f.r[0],f.r[1]))/DEG
  const longitude=a.kind==='site'?a.lon:(Math.atan2(f.r[1],f.r[0])-spin(b)*f.t)/DEG
  if(w.x)return profile().survey.depositAt(w,b.id,latitude,longitude)
  const rows=Math.round(Math.PI*r/2000),row=Math.round(latitude*rows/90)
  const columns=Math.max(1,2*Math.round(Math.PI*r*Math.cos(row*Math.PI/(2*rows))/1000))
  const column=(Math.round(longitude*columns/360)%columns+columns)%columns
  const key=`${b.id}:${row}:${column}`
  const existing=w.industry.deposits[key]
  if(existing)return existing
  const bearing=groundRating(f,b).bearing/1000
  const ice=bearing?100*(20+Math.floor(random(w.options.seed,key,'ice')*80)):0
  const ore=bearing?100*(24+Math.floor(random(w.options.seed,key,'ore')*120)):0
  return w.industry.deposits[key]={key,ice,ore,bearing,fraction:ice/Math.max(1,ice+ore)}
}
export function survey(w:World,a:Asset,accuracy=.1):Deposit {
  const d=deposit(w,a),s=w.industry.sites[a.id]
  const serial=s?++s.surveys:w.now
  const measure=(field:'ice'|'ore'|'bearing')=>Math.round(d[field]*(1+accuracy*(2*random(w.options.seed,d.key,a.id,serial,field)-1))*10)/10
  const ice=measure('ice'),ore=measure('ore'),estimate={key:d.key,ice,ore,bearing:measure('bearing'),fraction:ice/Math.max(1,ice+ore)}
  if(s)s.survey=estimate
  return estimate
}
function labor(w:World,a:Asset){
  const services=w.industry.sites[a.id]?.dispatch.services
  const robot=services?services.includes('robot'):operating(w,a,'robot')
  return (a.flight.plant!.incapacitated?0:a.ship.crew.length)+(robot?count(a,'robot'):0)
}
function reserved(w:World,a:Asset,machine?:string){
  let n=(!machine||machine==='workshop')?w.industry.maintenance[a.id]??0:0
  if(w.x&&((machine==='refinery'&&profile().research.refineryInUse(w,a.id))||(machine==='drill'&&profile().survey.drillInUse(w,a.id))))n++
  for(const j of w.industry.jobs)if(j.asset===a.id&&j.held&&(!machine||j.machine===machine))n++
  return n
}
export function staff(w:World,a:Asset){
  if(w.x){
    const {qualified,freeRobots}=profile().labor
    return Math.max(0,Math.min(qualified(w,a.id,'engineer')+freeRobots(w,a.id),count(a,'workshop')-reserved(w,a,'workshop')))
  }
  return Math.max(0,Math.min(labor(w,a)-reserved(w,a),count(a,'workshop')-reserved(w,a,'workshop')))
}
export function maintain(w:World,a:Asset,delta:1|-1){
  w.industry.maintenance[a.id]=(w.industry.maintenance[a.id]??0)+delta
}
export function service(w:World,a:Asset,module:string):boolean {
  if(!operating(w,a,module)||a.power.outage)return false
  if(!w.x&&module==='workshop'&&labor(w,a)<(w.industry.maintenance[a.id]??0))return false
  if(a.kind==='ship')return a.power.charge>0
  return w.industry.sites[a.id].dispatch.services.includes(module)
}
const baseLoads:Record<string,number>={radio:35,tracking:60,robot:40,pump:70,workshop:200,lab:150,assembler:100}
const priorities:Amounts={radio:95,robot:90,workshop:85,pump:75,tracking:70,lab:65,assembler:60}
interface Load {a:Asset;priority:number;module?:string;job?:Work}
function bus(w:World,grid:Grid,loads:Load[]){
  // The habitat and computer outrank every configurable circuit, including
  // starts on a different node drawing from the same feeder.
  for(const {a,d} of grid.values()){
    const n=a.ship.crew.length,p=a.flight.plant!
    const heat=w.x&&w.industry.sites[a.id].meter.dark?80:0
    if(n&&p.bus.life&&p.bus.coolant&&!p.faults.coolant&&operating(w,a,'habitat')&&factor(w,a,'filter')>0&&n<=4*count(a,'habitat')
      &&!request(grid,a,120+100*n+heat,120+180*n))d.services.push('habitat')
  }
  for(const {a,d} of grid.values()){
    const plant=a.flight.plant!,site=w.industry.sites[a.id]
    const online=factor(w,a,'avionics')>0&&!request(grid,a,15,15)
    if(a.power.outage===online){
      if(!online)a.power.brownouts++
      else plant.boots++
      emit(w,a.id,online?'grid_restored':'grid_outage',{charge:a.power.charge})
    }
    a.power.outage=!online;plant.powered=online
    if(d.solarW)d.services.push('solar')
    if(d.reactorW)d.services.push('reactor')
    if(!online)continue
    for(const module of modules){
      if(!operating(w,a,module))continue
      if(module==='solar'||module==='reactor'||module==='habitat')continue
      if(module==='radiator'&&(!plant.radiatorOpen||!plant.bus.coolant||plant.faults.coolant))continue
      if(module==='refinery'&&factor(w,a,'pump')<=0)continue
      if(module==='radio'&&(!plant.bus.radio||plant.antenna==='off'))continue
      if(baseLoads[module])loads.push({a,module,priority:site.priority[module]??priorities[module]})
      else d.services.push(module)
    }
  }
}
function state(w:World,j:Work,next:State,reason=''){
  if(w.x&&next!=='active'&&next!=='reserved')profile().labor.release(w,j.id)
  if(j.state===next&&j.reason===reason)return
  j.state=next;j.reason=reason
  emit(w,j.asset,'work_state',{id:j.id,recipe:j.recipe,state:next,reason,done:j.done,progress:j.progress,spentWh:j.spentWh})
}
function check(w:World,a:Asset,j:Work,r:Recipe){
  const site=w.industry.sites[a.id]
  if(a.suspended)return 'safety stop'
  if(!service(w,a,j.machine))return j.machine+' offline'
  if(reserved(w,a,j.machine)+Number(!j.held)>count(a,j.machine))return j.machine+' berth'
  if(!w.x&&reserved(w,a)+Number(!j.held)>labor(w,a))return 'supervision'
  if(r.deposit||j.recipe==='survey'){
    if(a.kind!=='site')return 'surface claim'
    if(r.deposit&&!j.held){
      const source=deposit(w,a)
      if(site.survey?.key!==source.key)return 'survey'
      if(source[r.deposit]<r.output[r.deposit])return 'deposit depleted'
    }
  }
  if(j.recipe==='install'||j.recipe==='assemble'){
    if(w.industry.jobs.some(other=>other!==j&&other.asset===a.id&&other.held&&(other.recipe==='install'||other.recipe==='assemble')))return 'assembly berth'
    if(a.kind==='site'){
      if(site.survey?.key!==deposit(w,a).key)return 'survey'
      if(deposit(w,a).bearing<30)return 'bearing below 30 kPa'
    }else if(!service(w,a,'port'))return 'orbital assembly port'
    if(j.recipe==='assemble'&&(a.kind!=='station'||a.links.length>=4*count(a,'port')))return 'free orbital port'
    if(j.module==='drill'&&a.kind!=='site')return 'surface required'
    if(j.module==='reactor'&&a.modules.includes('reactor'))return 'occupied reactor foundation'
    if(j.commissioning&&factor(w,a,j.module!)<=0)return 'inoperable '+j.module
  }
  if(j.recipe==='remove'){
    if(!a.modules.includes(j.module!))return 'not installed'
    if(j.module==='port'&&a.links.length)return 'connected port'
    if(j.module==='habitat'&&a.ship.crew.length)return 'occupied habitat'
    if(j.module==='battery')return 'use transfer_battery'
    if(reserved(w,a,j.module)>Number(j.held&&j.module===j.machine))return 'module in use'
  }
  if(j.recipe==='transfer_battery'){
    const peer=w.assets[j.peer!],from=j.receive?peer:a,to=j.receive?a:peer
    if(!a.links.includes(peer.id)||!operating(w,peer,'port'))return 'physical link'
    if(w.industry.jobs.some(other=>other!==j&&other.held&&other.recipe==='transfer_battery'&&
      (other.asset===a.id||other.asset===peer.id||other.peer===a.id||other.peer===peer.id)))return 'battery connection busy'
    if(from.kind==='ship'){
      if(!w.industry.packs[from.id]?.length)return 'no freight battery'
    }else if(!operating(w,from,'battery'))return 'battery unavailable'
    if(!j.held&&to.kind==='ship'&&room(to,'scrap')<45)return 'freight capacity'
  }
  if(!j.held&&!j.commissioning){
    for(const resource in j.input)if(free(w,a,resource)+1e-9<j.input[resource])return 'input '+resource
    if(Object.keys(r.output).length&&!service(w,a,'warehouse'))return 'warehouse'
    let available=room(a,'waste')
    for(const resource in r.output){
      available-=r.output[resource]*kg(resource)
      if(available< -1e-9)return 'storage '+resource
    }
  }
  return ''
}
function begin(w:World,a:Asset,j:Work,r:Recipe){
  j.held=true
  if(j.commissioning)return
  j.started=w.now;j.batch=j.id+':'+(j.done+1);j.mass=massOf(j.input)
  if(r.deposit){
    const source=deposit(w,a)
    j.mass=r.output[r.deposit];source[r.deposit]-=j.mass
    source.fraction=source.ice/Math.max(1,source.ice+source.ore)
    emit(w,a.id,'excavation',{id:j.id,claim:w.x?a.id:source.key,resource:r.deposit,kg:j.mass})
  }
  for(const resource in j.input)take(w,a,resource,j.input[resource],'work:'+j.id,undefined,j.batch)
  hold(w,a,j.batch,j.mass,Math.max(j.mass,massOf(r.output)))
  if(j.recipe==='transfer_battery'&&!j.receive&&w.assets[j.peer!].kind==='ship')hold(w,w.assets[j.peer!],j.batch,0,45)
  state(w,j,'reserved')
}
function run(w:World,grid:Grid,a:Asset,j:Work){
  const r:Recipe=recipes[j.recipe],test=j.commissioning?acceptance(j.module!):undefined
  const surge=j.startup>EPS?r.surge:0
  j.watts=test?.watts??r.watts+surge;j.heat=test?.heat??r.heat+surge
  const skilled=j.recipe==='install'||j.recipe==='remove'||j.recipe==='assemble'
  const reason=check(w,a,j,r)||(w.x&&!profile().labor.reserveWorkshop(w,a.id,j.id,skilled?'engineer':'industrial')?'supervision':'')||request(grid,a,j.watts,j.heat)
  if(reason){
    if(j.commissioning){
      j.progress=0;j.held=false;j.paused=true
      state(w,j,'suspended','commissioning: '+reason)
    }else state(w,j,j.held?'suspended':'awaiting',reason)
    return
  }
  if(!j.held)begin(w,a,j,r)
  const unit=j.machine==='refinery'?'pump':j.machine
  if(j.state!=='active'&&(unit==='pump'||unit==='drill'))duty(w,a,unit,0,0,true)
  j.rate=factor(w,a,unit)
  state(w,j,'active')
}
const closed=(j:Work)=>j.state==='completed'||j.state==='cancelled'||j.state==='failed'
export function due(w:World){
  const ind=w.industry,grid=network(w,ind.ids),loads:Load[]=[]
  bus(w,grid,loads)
  for(const j of ind.jobs){
    if(closed(j)||j.paused||j.at>w.now+EPS)continue
    const a=w.assets[j.asset]
    if(a.status!=='operational'){j.held=false;state(w,j,'failed',a.status);continue}
    loads.push({a,job:j,priority:j.priority})
  }
  // A high-priority start also requests its prerequisites. Otherwise a
  // running machine could starve its own supervising robot at every tick.
  const dependencies:Amounts={}
  for(const entry of loads)if(entry.job){
    for(const id of ['robot',entry.job.machine]){
      const key=entry.a.id+':'+id
      dependencies[key]=Math.max(dependencies[key]??0,entry.priority)
    }
  }
  for(const entry of loads)if(entry.module)entry.priority=Math.max(entry.priority,dependencies[entry.a.id+':'+entry.module]??0)
  loads.sort((a,b)=>b.priority-a.priority)
  for(const {a,module,job} of loads){
    if(job)run(w,grid,a,job)
    else if(module){
      const watts=baseLoads[module]*count(a,module)
      if(!request(grid,a,watts,watts))grid.get(a.id)!.d.services.push(module)
    }
  }
  if(w.x){profile().research.reservePower(w,grid);profile().yard.reservePower(w,grid);profile().shoreDispatch(w,grid)}
  recharge(w,grid)
}
export function limit(w:World){
  let dt=Infinity
  for(const id of w.industry.ids){
    const a=w.assets[id]
    if(a.status==='operational')dt=Math.min(dt,powerLimit(w,a))
  }
  for(const j of w.industry.jobs){
    if(closed(j)||j.paused)continue
    if(j.at>w.now+EPS)dt=Math.min(dt,j.at-w.now)
    if(j.state!=='active')continue
    const r=recipes[j.recipe]
    if(j.startup>EPS)dt=Math.min(dt,j.startup)
    dt=Math.min(dt,((j.commissioning?600:r.seconds)-j.progress)/j.rate)
    if(j.machine==='drill'||j.machine==='refinery')dt=Math.min(dt,dutyLimit(w,w.assets[j.asset],j.machine==='drill'?'drill':'pump',j.mass*j.rate/r.seconds))
  }
  return tick(w.now+Math.max(.000001,dt))
}
function transferPack(w:World,a:Asset,j:Work){
  const peer=w.assets[j.peer!],from=j.receive?peer:a,to=j.receive?a:peer
  const src=w.industry.sites[from.id],dst=w.industry.sites[to.id]
  let pack:Pack
  if(src){
    const n=count(from,'battery'),p=from.power
    const i=src.hardware.findIndex(x=>x.kind==='battery')
    const item=i>=0?src.hardware.splice(i,1)[0]:undefined
    pack={id:item?.id??uid(w,'pack'),capacity:p.capacity/n,charge:p.charge/n}
    if(!item){
      // Factory-fitted packs are part of the dry rig, not cargo lots.
      const rig=from.flight.rig!,parts=from.flight.design.build!.modules!
      parts.splice(parts.findIndex(x=>x.kind==='battery'),1)
      rig.parts.splice(rig.parts.findIndex(x=>x.kind==='battery'),1);rig.moduleMass-=45
    }
    p.capacity-=pack.capacity;p.charge-=pack.charge
    from.modules.splice(from.modules.indexOf('battery'),1)
  }else pack=w.industry.packs[from.id].shift()!
  hold(w,from,pack.id,0,0)
  if(dst){
    dst.hardware.push({id:pack.id,kind:'battery',mass:45})
    to.modules.push('battery');to.power.charge+=pack.charge;to.power.capacity+=pack.capacity
  }else{
    hold(w,to,j.batch,0,0)
    ;(w.industry.packs[to.id]??=[]).push(pack)
  }
  hold(w,to,pack.id,45,dst?0:45)
  emit(w,a.id,'battery_handoff',{from:from.id,to:to.id,...pack})
}
function finish(w:World,a:Asset,j:Work){
  const site=w.industry.sites[a.id],r:Recipe=recipes[j.recipe]
  if(j.recipe==='install'&&!j.commissioning){
    j.progress=0;j.startup=0;j.commissioning=true
    state(w,j,'reserved','rated test')
    return
  }
  let useful=0
  if(j.recipe==='install'){
    const module=j.module!
    site.hardware.push({id:j.batch,kind:module,mass:j.mass});a.modules.push(module)
    hold(w,a,j.batch,j.mass,0)
    if(module==='battery')a.power.capacity+=1200
    if(module==='reactor')site.meter.reactorSeconds=0
    emit(w,a.id,'commissioned',{id:j.id,module,kg:j.mass})
  }else{
    hold(w,a,j.batch,0,0)
    if(j.recipe==='survey')emit(w,a.id,'terrain_survey',{id:j.id,...publicSurvey(w,a,survey(w,a))})
    if(j.recipe==='transfer_battery')transferPack(w,a,j)
    if(j.recipe==='remove'){
      // Removed units remain physically attached but isolated. Their mass,
      // wear and contents cannot be spent again as fresh structural stock.
      a.modules.splice(a.modules.indexOf(j.module!),1)
      emit(w,a.id,'decommissioned',{id:j.id,module:j.module})
    }
    if(j.recipe==='assemble'){
      const f=a.flight
      const ship=addAsset(w,{design:craft,body:f.body,altitude:norm(f.r)-bodies[f.body].radius,
        inventory:{rcs:0,electric:0,oxygen:0,water:0,co2:0,food:0,fuel:0,parts:0}})
      ship.power.charge=0;ship.flight.r=[...f.r];ship.flight.v=[...f.v]
      connect(w,a.id,ship.id);useful=j.mass
      emit(w,a.id,'assembled',{id:j.id,ship:ship.id,kg:j.mass})
    }
    for(const key in r.output){
      const n=r.output[key]
      put(w,a,key,n,'work:'+j.id,r.deposit?1:0,j.batch)
      if(key!=='waste'&&key!=='scrap')useful+=n*kg(key)
    }
  }
  if(useful){w.checks[a.id+':made']+=useful;stat(w,'production',useful)}
  if(j.recipe==='water'){
    stat(w,'waterBatches')
    if(w.blackout.some(([start,end])=>j.started!>=start&&w.now<=end))stat(w,'blackoutWaterBatches')
  }
  j.done++;j.held=false;j.commissioning=false;j.progress=0;j.mass=0;j.startup=120
  emit(w,a.id,'batch_complete',{id:j.id,batch:j.done,output:r.output,kg:useful,spentWh:j.spentWh,heatWh:j.heatWh})
  j.at=tick(w.now+j.interval)
  state(w,j,j.done===j.count?'completed':'requested')
}
export function advance(w:World,dt:number){
  for(const id of w.industry.ids){
    const a=w.assets[id]
    if(a.status==='operational')powerStep(w,a,dt)
  }
  for(const j of w.industry.jobs){
    if(j.state!=='active'||w.x&&!profile().labor.staffed(w,j.id))continue
    const a=w.assets[j.asset],r=recipes[j.recipe]
    if(a.status!=='operational')continue
    j.progress+=dt*j.rate;j.startup=Math.max(0,j.startup-dt)
    j.spentWh+=j.watts*dt/3600;j.heatWh+=j.heat*dt/3600
    if(j.machine==='drill'||j.machine==='refinery')duty(w,a,j.machine==='drill'?'drill':'pump',dt,j.mass*dt*j.rate/r.seconds)
    if(j.progress+1e-6>=(j.commissioning?600:r.seconds))finish(w,a,j)
  }
}

function facility(w:World,id:string){
  const a=asset(w,id)
  if(a.kind==='ship'||a.status!=='operational')fail('FACILITY','Requires an operational site or station')
  return a
}
function submit(w:World,a:Asset,owner:string,recipe:RecipeId,opts:{module?:Module;peer?:string;receive?:boolean;count?:number;at?:number;interval?:number;priority?:number}){
  const r=recipes[recipe],module=opts.module
  if((recipe==='install'||recipe==='remove')!==!!module)fail('MODULE','Specify a module only for install or remove')
  if(opts.at!==undefined&&opts.at<w.now-EPS)fail('SCHEDULE','Scheduled start already passed')
  if(opts.peer)asset(w,opts.peer)
  const j:Work={id:uid(w,'work'),owner,asset:a.id,recipe,module,peer:opts.peer,receive:opts.receive,
    count:opts.count??1,done:0,at:tick(opts.at??w.now),interval:opts.interval??0,priority:opts.priority??50,state:'requested',reason:'',
    input:recipe==='install'&&module==='battery'?batteryKit:r.input,machine:r.machine,held:false,paused:false,commissioning:false,
    startup:120,progress:0,spentWh:0,heatWh:0,rate:0,batch:'',mass:0,watts:0,heat:0}
  w.industry.jobs.push(j)
  emit(w,a.id,'work_requested',{id:j.id,owner,recipe,module,count:j.count,at:j.at,priority:j.priority})
  return {id:j.id,state:j.state}
}
function publicSurvey(w:World,a:Asset,s:Deposit){
  // The extraction address encodes the unmeasured radius in its grid spacing.
  return {...s,key:w.x?a.id:s.key}
}
export function snapshot(w:World,a:Asset){
  const s=w.industry.sites[a.id]
  if(!s)return {packs:w.industry.packs[a.id]?.map(p=>({...p}))??[]}
  return {meter:{...s.meter},dispatch:{...s.dispatch,services:[...s.dispatch.services]},survey:s.survey&&publicSurvey(w,a,s.survey),
    priority:{...s.priority},made:w.checks[a.id+':made'],staff:staff(w,a),
    jobs:w.industry.jobs.filter(j=>j.asset===a.id&&!closed(j)).map(j=>({...j})),
    feeders:w.industry.feeders.filter(e=>e.from===a.id||e.to===a.id).map(e=>({...e}))}
}
const priority=z.int().min(0).max(100)
const workRecipes=(Object.keys(recipes) as RecipeId[]).filter(r=>r!=='transfer_battery')
export const tools:Tool[]=[
  tool('facility_catalog','Batch seconds, W, heat W, initial 120 s surge W, product and waste kg or whole items; module test ratings.',z.strictObject({}),['infrastructure','engineering','logistics','planner'],()=>({recipes,batteryKit,acceptance:Object.fromEntries(modules.map(m=>[m,acceptance(m)]))}),{read:true}),
  tool('create_work_order','Queue local batches. at = earliest T+ seconds, interval = rest seconds after each, highest priority first. install/remove require module.',
    z.strictObject({asset:name,recipe:z.enum(workRecipes),module:z.enum(modules).optional(),at:z.number().min(0).max(LIMIT).optional(),count:z.int().min(1).max(10000).optional(),interval:z.number().min(0).max(LIMIT).optional(),priority:priority.optional()}),
    ['infrastructure','engineering','logistics'],(w,who,p)=>submit(w,facility(w,p.asset),who.actor,p.recipe,p),{remote:'asset'}),
  tool('control_work_order','Pause or resume local work, retry a failed test, or cancel. Cancellation converts the unfinished batch to scrap; no refunds.',
    z.strictObject({asset:name,job:name,action:z.enum(['pause','resume','cancel'])}),['infrastructure','engineering','logistics'],(w,_who,p)=>{
      const a=facility(w,p.asset),j=w.industry.jobs.find(x=>x.id===p.job&&x.asset===p.asset)
      if(!j||closed(j))fail('WORK','No open work order here')
      if(p.action==='cancel'){
        if(j.recipe==='transfer_battery'&&j.held&&!j.receive)hold(w,w.assets[j.peer!],j.batch,0,0)
        if(j.mass){
          hold(w,a,j.batch,0,0);put(w,a,'scrap',j.mass,'work:'+j.id,recipes[j.recipe].machine==='drill'?1:0,j.batch)
        }
        j.held=false;j.mass=0;state(w,j,'cancelled')
      }else{
        j.paused=p.action==='pause'
        state(w,j,j.paused?'suspended':'requested',j.paused?'operator':'')
      }
      return {id:j.id,state:j.state}
    },{remote:'asset'}),
  tool('transfer_battery','Move one 45 kg pack and its remaining Wh in 600 powered seconds via a direct port. Ship freight stays isolated. receive pulls from peer.',
    z.strictObject({asset:name,peer:name,receive:z.boolean().optional()}),['infrastructure','logistics'],(w,who,p)=>submit(w,facility(w,p.asset),who.actor,'transfer_battery',p),{remote:'asset'}),
  tool('configure_feeder','Set a directly connected port pair’s DC and heat ratings W. Zero opens a circuit. No stock transfer.',
    z.strictObject({asset:name,peer:name,watts:z.number().min(0).max(8000),cooling:z.number().min(0).max(6000)}),['infrastructure','engineering'],(w,_who,p)=>{
      const a=facility(w,p.asset),b=facility(w,p.peer)
      if(!a.links.includes(b.id)||!operating(w,a,'port')||!operating(w,b,'port'))fail('LINK','Require directly connected working ports')
      const [from,to]=[a.id,b.id].sort(),lines=w.industry.feeders
      const index=lines.findIndex(e=>e.from===from&&e.to===to)
      if(index>=0)lines.splice(index,1)
      if(p.watts||p.cooling)lines.push({from,to,watts:p.watts,cooling:p.cooling,flow:0,heat:0})
      lines.sort((a,b)=>a.from<b.from?-1:a.from>b.from?1:a.to<b.to?-1:1)
      emit(w,a.id,'feeder',p);return {...p}
    },{remote:'asset'}),
  tool('configure_facility','Set solar deployment, radiator or habitat recycling, or a service priority 0–100. Safety loads cannot be demoted.',
    z.strictObject({asset:name,arrays:z.enum(['stowed','tracking']).optional(),radiator:z.boolean().optional(),recycle:z.boolean().optional(),load:z.enum(['radio','robot','workshop','pump','tracking','lab','assembler']).optional(),priority:priority.optional()}),
    ['infrastructure','engineering'],(w,_who,p)=>{
      const a=facility(w,p.asset)
      if(!!p.load!==(p.priority!==undefined)||(!p.load&&!p.arrays&&p.radiator===undefined&&p.recycle===undefined))fail('SETTING','Choose equipment or a load and priority')
      if(p.arrays&&(!operating(w,a,'solar')||a.power.arrays==='broken'))fail('ARRAY','No functional array')
      if(p.arrays)a.power.arrays=p.arrays
      if(p.radiator!==undefined)a.flight.plant!.radiatorOpen=p.radiator
      if(p.recycle!==undefined)a.flight.plant!.recycle=p.recycle
      if(p.load)w.industry.sites[a.id].priority[p.load]=p.priority!
      emit(w,a.id,'facility_config',p);return {...p}
    },{remote:'asset'}),
]
