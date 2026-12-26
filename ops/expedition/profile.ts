import { DAY, fail, log, stat, tick, type Access, type Asset, type Data, type Mission, type Order, type Signal, type Tool, type World } from '../endurance/core.ts'
import { initialize, registry as commands } from '../endurance/engine.ts'
import { addAsset, facilityModules } from '../endurance/world.ts'
import * as physics from '../endurance/physics.ts'
import * as custody from '../endurance/custody.ts'
import * as industry from '../endurance/industry.ts'
import * as reliability from '../endurance/reliability.ts'
import * as agency from '../endurance/agency.ts'
import * as controls from '../endurance/flight.ts'
import * as radio from '../endurance/radio.ts'
import { breach, optionsSchemaX, versions, x, type Challenge, type Domain, type Family, type Options } from './core.ts'
import { generate, withSystem } from './system.ts'
import * as survey from './survey.ts'
import * as workforce from './workforce.ts'
import { rotate } from './labor.ts'
import * as finance from './finance.ts'
import * as market from './market.ts'
import * as engineering from './engineering.ts'
import * as yard from './yard.ts'
import * as launch from './launch.ts'
import * as flight from './flight.ts'
import * as cadence from './cadence.ts'
import * as automation from './automation.ts'
import * as research from './research.ts'
import * as network from './network.ts'
import { successor, successionTools } from './successor.ts'
import { auditCharter, charter, charterTools, continuation } from './charter.ts'

export { withSystem, finance, survey, research, yard }
export * as labor from './labor.ts'
export { chart } from './survey.ts'
export { abort } from './flight.ts'
export { electricInterval } from './successor.ts'
export { separate } from './engineering.ts'
export { assetLocked as locked, shoreDispatch, shoreWatts } from './launch.ts'

// The domain order is part of the profile version, not the order in which
// clients ask for tools. No role, planner or observer owns a separate clock.
const modules:Record<string,Domain>={finance,workforce,survey,engineering,yard,launch,flight,automation,cadence,research,market,network}
type Clock=Pick<Domain,'advance'|'due'|'limit'>
let intervals:Clock[]|undefined
export function calendar():Clock[]{
  return intervals??=[workforce,physics,custody,industry,reliability,finance,survey,engineering,yard,launch,flight,automation,cadence,research,market,network,
    agency,controls,radio,{limit:w=>challenge(x(w).family)?.limit?.(w)??Infinity}]
}
const handlers=Object.entries(modules)
let tools:Map<string,Tool>|undefined
export function registry(general:Tool[]){
  if(tools)return tools
  const all=[...general,...controls.tools.filter(t=>t.name!=='fire_impulse'),...radio.tools,...agency.tools,...custody.tools,...industry.tools,...reliability.tools,
    ...handlers.flatMap(([,m])=>m.tools??[]),...successionTools,...charterTools]
  const unique=new Map<string,Tool>()
  for(const t of all){
    if(unique.has(t.name))throw Error('Duplicate Expedition tool: '+t.name)
    unique.set(t.name,t)
  }
  return tools=unique
}
export function challenge(family:Family):Challenge|undefined {
  switch(family){
    case 'sandbox':return undefined
    case 'unknown-moon':return survey.unknownMoon
    case 'empty-launchpad':return launch.emptyLaunchpad
    case 'hundredth-flight':return cadence.hundredthFlight
    case 'broken-supply-chain':return network.brokenSupplyChain
    case 'winter-colony':return workforce.winterColony
    case 'stranded-fleet':return yard.strandedFleet
    case 'false-economy':return market.falseEconomy
    case 'automation-accident':return automation.automationAccident
    case 'successor':return successor
    case 'necessary-retreat':return network.necessaryRetreat
    case 'first-thousand-days':return charter
  }
}
function contract(o:Options){
  const c=challenge(o.family),variant=o.variant??'standard'
  if(c&&[o.horizon,o.epoch,o.ships,o.sites,o.cadence,o.precision,o.mode,o.generator].some(v=>v!==undefined))fail('FROZEN','Only the sandbox accepts physical overrides')
  if(variant==='relief'&&o.family!=='necessary-retreat'||variant==='high'&&o.family!=='false-economy')fail('VARIANT','Select a variant belonging to this family')
  const turnover=o.family==='successor'?30*DAY:o.family==='first-thousand-days'?500*DAY:undefined
  const horizon=tick(o.horizon??(c?.days??30)*DAY),epoch=tick(o.epoch??0)
  const mission:Mission={title:c?.title??'Expedition range',brief:c?.brief??'Engineering sandbox; no scored verdict.',objectives:[...c?.objectives??[]],
    rules:{...c?.rules,profile:versions.world,release:versions.score,family:o.family,turnover,attempts:o.attempts??500,
      propagation:o.precision?'perturbed':'patched',cadence:o.cadence??DAY/4,crewLossLimit:0,firstInsolvencyAllowed:false,
      perCrewDayKg:{food:1,oxygen:.19,water:.24},pressurePa:{oxygenMin:14000,co2MaxExclusive:2000},cabinK:[255,322]}}
  if(o.family==='first-thousand-days')mission.cutoff=900*DAY
  return {epoch,horizon,mission,turnover}
}
function home(w:World){
  const modules=[...facilityModules,'habitat','habitat','habitat','cabin','cabin','cabin','battery','battery','battery','robot','robot','workshop','assembler','drill','refinery','tracking','radiator']
  const a=addAsset(w,{id:'home',kind:'site',ground:true,name:'Haven Works',modules,capacity:2e6,
    crew:['Ada','Ben','Cy','Di','Eli','Fay','Gus','Hua'],inventory:{metal:300000,structural:300000,food:50000,oxygen:50000,water:50000,fuel:500000,rcs:5000,electric:2000,
      uranium:100,parts:400,electronics:400,equipment:200,module:150,pump:40,filter:60,seal:60,ore:5000,ice:5000}})
  a.flight.plant!.recycle=true
}
function populate(w:World,o:Options,c?:Challenge){
  if(o.sites!==0)home(w)
  if(c){c.setup?.(w);return}
  for(let i=1;i<(o.sites??1);i++)addAsset(w,{id:'yard'+i,kind:'site',lon:360*i/o.sites!,inventory:{uranium:40}})
  const n=o.ships??0,contacts:string[]=[]
  for(let i=0;i<n;i++)contacts.push(addAsset(w,{phase:2*Math.PI*(i+.25)/n,altitude:30000}).id)
  x(w).situation.initialContacts=contacts
}
function scheduleShift(w:World,at:number){
  for(const first of Object.values(w.grants)){
    const grant='next-'+first.role
    w.grants[grant]={...first,actor:'relief-'+first.role,grant,from:at}
    first.until=at
    w.agency.shifts.push({role:first.role,author:'charter',previous:first.actor,time:0,successor:w.grants[grant].actor,at,grant,reason:'Mandatory independent turnover'})
  }
}
export function create(id:string,input:Options):World {
  const o=optionsSchemaX.parse(input),{family,variant='standard',generator,...shared}=o
  const spec=contract(o),system=generate(o.seed,generator)
  return withSystem(system,()=>{
    const w=initialize(id,{...shared,family:'sandbox',cadence:o.cadence??DAY/4,attempts:o.attempts??500},spec)
    w.versions=versions
    w.x={family,variant,system,situation:{},facts:[],isolated:false,shifted:false,failed:{},
      survey:survey.init(),workforce:workforce.init(),finance:finance.init(),market:market.init(),engineering:engineering.init(),yard:yard.init(),
      launch:launch.init(),flight:flight.init(),automation:automation.init(),cadence:cadence.init(),research:research.init(),network:network.init()}
    if(spec.turnover)scheduleShift(w,spec.turnover)
    const c=challenge(family)
    populate(w,o,c)
    for(const [,m] of handlers)m.setup?.(w)
    industry.due(w);radio.genesis(w)
    log(w,'brief',{title:w.mission.title,objectives:w.mission.objectives,horizon:w.horizon,epoch:w.epoch})
    boundary(w,0)
    return w
  })
}
export function cost(w:World,key:string,args:Data){
  let n=0
  for(const [,m] of handlers)if(m.cost)n+=m.cost(w,key,args)
  if(!Number.isSafeInteger(n)||n<0)fail('QUOTE','No admissible monetary ceiling')
  return n
}
export function beginOrder(w:World,o:Order){finance.beginOrder(w,o,cost(w,o.tool,o.args))}
export function maintenance(w:World,p:Data){
  const id=String(p.target??p.asset)
  if(yard.busy(w,id)||x(w).yard.hulls[id]&&(p.action==='replace'||p.action==='retire'))fail('SERIAL','Use an available serialized yard and record the part disposition')
  if(p.action==='retire')network.checkClosure(w,id)
}
export function sample(w:World,a:Asset){
  const packet:Data={}
  for(const [key,m] of handlers)if(m.sample)packet[key]=m.sample(w,a)
  return packet
}
export function receive(w:World,s:Signal,seq:number){
  for(const [,m] of handlers)m.receive?.(w,s,seq)
}
export function panels(w:World,who:Access){
  const status:Data={}
  for(const [key,m] of handlers)if(m.summary)status[key]=m.summary(w,who)
  return {expedition:status,chart:survey.chart(w)}
}
export function brief(w:World,who:Access){
  const data:Data={}
  for(const [key,m] of handlers)if(m.summary)data[key]=m.summary(w,who)
  return data
}
const settled:Domain[]=[workforce,finance,engineering,yard,survey,launch,research,market,network]
const dispatch:Domain[]=[automation,cadence,flight]
export function boundary(w:World,dt:number){
  const state=x(w)
  if(!state.shifted&&w.now===w.mission.rules.turnover){
    state.shifted=true
    delete w.pending
    const grants=Object.values(w.grants).filter(g=>g.from===w.now)
    for(const g of grants){
      const previous=Object.values(w.grants).find(a=>a.role===g.role&&a.until===w.now)
      if(previous){g.assets=previous.assets;g.spend=previous.spend;w.agency.risk[g.grant]=w.agency.risk[previous.grant]??'critical'}
    }
    log(w,'turnover',{roles:grants.map(g=>g.role)});stat(w,'handovers',grants.length)
  }
  reliability.due(w);custody.due(w);industry.due(w)
  for(const m of settled)m.due?.(w)
  radio.arrivals(w)
  market.reviewFunding(w)
  automation.safety(w)
  if(radio.dispatch(w,commands(w)))industry.due(w)
  for(const m of dispatch)m.due?.(w)
  controls.due(w)
  // Local policies and timed commands can interrupt work after the elapsed
  // shifts settled. Release those duties before telemetry and the next interval.
  rotate(w)
  radio.transmit(w)
  if(w.metrics.crewLost)breach(w,'protected lives')
  challenge(state.family)?.monitor?.(w,dt)
}
function gates(w:World):Record<string,boolean>{
  const state=x(w),c=challenge(state.family)
  return {...c?.evaluate(w),...Object.fromEntries(Object.keys(state.failed).map(k=>[k,false])),
    'no protected life lost':!w.metrics.crewLost,'continuous solvency':finance.statement(w).firstInsolvency===undefined}
}
export function finish(w:World,coast:(copy:World,seconds:number)=>void){
  const state=x(w)
  if(state.family==='first-thousand-days')w.tail=continuation(w,coast)
  const result=gates(w)
  w.unmet=Object.keys(result).filter(k=>!result[k])
  if(state.family==='sandbox'){w.reason='Unscored development world';return}
  w.outcome=w.unmet.length?'failed':'success';w.reason=w.unmet.length?w.unmet.join('; '):'All mandatory gates met'
}
export function report(w:World){
  const state=x(w),domains:Data={}
  for(const [key,m] of handlers)if(m.report)domains[key]=m.report(w)
  if(state.family==='first-thousand-days')domains.charter=auditCharter(w)
  const funding=finance.statement(w)
  return {system:state.system.fingerprint,
    cost:funding.expenses,funding,domains,firstMisses:state.failed,incidents:state.facts.length,gates:gates(w)}
}
