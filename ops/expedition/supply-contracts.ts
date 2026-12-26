import { DAY, executeTool, tick, type Asset, type World } from '../endurance/core.ts'
import { reserve } from '../endurance/custody.ts'
import { survey, tools as industry } from '../endurance/industry.ts'
import { addAsset, connect, facilityModules } from '../endurance/world.ts'
import { breach, record, x, type Challenge } from './core.ts'
import { impediment, type Corridor, type Obligation } from './surface-haulage.ts'
import { supported } from './labor.ts'

const hour=3600
export interface Manifest {
  id:string;evidence:string;stock:number;earliest:number;price:number;capacity:number
  source:string;distanceM:number;metresPerSecond:number;loads:number
}
export interface Crisis {
  duty:string;asset:string;shelter:string;required:number;budget:number;deadline:number;sources:Manifest[]
  proof?:{at:number;total:number;actor:string;reason:string;fact:number};contractedAt?:number
}
export interface Commission {
  site:string;people:string[];due:number;duration:number;cost:number;state:'scheduled'|'active'|'blocked'|'complete'
  until?:number;reason?:string;parent?:number
}
function ground(w:World,id:string,kmWest:number,inventory:Record<string,number>,crew:string[]=[],extra:string[]=[]){
  const a=addAsset(w,{id,kind:'site',body:'haven',ground:true,lon:-kmWest*1000/x(w).system.bodies.haven.radius*180/Math.PI,
    cadence:6*hour,crew,modules:[...facilityModules,...extra],
    inventory:{uranium:2,co2:0,food:0,water:0,oxygen:0,parts:0,fuel:0,...inventory}})
  a.flight.plant!.recycle=true
  return a
}
function rail(w:World,id:string,source:Asset,to:Asset,price:number,speed:number,capacity:number,resource:Corridor['resource'],spur?:Asset){
  const metres=(a:Asset)=>Math.round((a.lon-source.lon)*Math.PI/180*x(w).system.bodies.haven.radius)
  const stops:Record<string,number>={[to.id]:metres(to)}
  if(spur)stops[spur.id]=metres(spur)
  const c:Corridor={id,source:source.id,to:to.id,resource,price,capacity,speed,stops,permits:resource==='fuel'?12:1,carrier:id+'Car'}
  x(w).network.corridors.push(c);return c
}
function duty(w:World,id:string,beneficiary:string,c:Corridor,from:number,deadline:number,penalty:number,bookAt?:number,job?:string){
  const d:Obligation={id,beneficiary,asset:c.to,resource:c.resource,amount:c.capacity,from,deadline,priority:90,
    source:c.source,corridor:c.id,quality:'first-use certified '+c.resource+' kg accepted via registered terminal',job,
    dependsOn:[...(job?[job]:[]),c.carrier,'free stock','terminal power','handling robot','storage','credit'],automatic:bookAt!==undefined,
    bookAt,penalty,version:1,state:'open',accepted:0,blockers:[]}
  x(w).network.duties.push(d);return d
}
function residents(w:World,people:string[]){
  return people.every(id=>{const a=w.assets[w.roster[id]];return a?.ship.crew.includes(id)&&supported(w,a.id)})
}
function monitor(w:World){
  const s=x(w).network
  if(x(w).workforce.shortSeconds>0||w.metrics.crewDeficitSeconds>0||w.metrics.crewLost>0)breach(w,'inhabitants')
  if(x(w).finance.firstInsolvency!==undefined||s.spent>s.budget)breach(w,'appropriation')
}
const safe=(w:World,crew:string[])=>!('inhabitants' in x(w).failed)&&residents(w,crew)
const solvent=(w:World)=>!('appropriation' in x(w).failed)&&x(w).finance.firstInsolvency===undefined

export const brokenSupplyChain:Challenge={
  title:'The Broken Supply Chain',days:90,
  brief:'A surveyed ore concession has expanded alongside a fuel refinery on a shared grid. Keep the occupied industrial camp supplied. Inspect query_supply for booked tankers, alternative freight and deadlines; query_assets for the actual work queues, grid and free stock. Time is elapsed seconds.',
  objectives:['No occupied-service deficit or deaths','Accept 72 kg new fuel in each of [0,5 h] and [6 h,10 h]','Complete the funded fleet overhaul and retain another dispatchable 72 kg by day 90','No insolvency or overdraw of the transport appropriation'],
  rules:{assistance:'Haven ground installations and surveyed mine, active orders, two dedicated rail tankers. Existing standing orders dispatch once at 3.5 and 8 hours unless demand is already met.',
    scope:'Any authorized intervention; no credit for quotes, promises, unregistered cargo or relabelled transfers. Each distinct load may satisfy only one duty.',
    transportCredits:1100,lateFee:600,inspection:{at:2*DAY,credits:600,parts:1,workshopSeconds:3600},
    readiness:'A stock-backed powered permitted car, free compatible destination and remaining fare after mandatory service. Every protected person and both deliveries required.'},
  setup(w){
    const s=x(w).network;s.budget=1100
    const plant=ground(w,'works',4,{water:240,parts:3},[],['radiator','refinery',...Array<string>(6).fill('drill'),...Array<string>(7).fill('robot')])
    const camp=ground(w,'camp',6.5,{water:60,food:210,oxygen:48},['Jan','Kim'])
    const depot=ground(w,'reserve',9,{fuel:216})
    const main=rail(w,'trunk',plant,camp,100,1.5,72,'fuel',depot)
    rail(w,'spur',depot,camp,190,1.5,72,'fuel',plant)
    survey(w,plant)
    const submit=industry.find(t=>t.name==='create_work_order')!
    const work=(recipe:string,count:number,priority:number)=>String(executeTool(submit,w,{actor:'concession',role:'infrastructure',grant:'works'},
      {asset:plant.id,recipe,count,priority}).id)
    for(let i=0;i<6;i++)work('mine_ore',8,85)
    const job=work('propellant',3,40)
    duty(w,'first','Camp smelter',main,0,5*hour,600,3.5*hour,job)
    duty(w,'second','Camp smelter',main,6*hour,10*hour,600,8*hour,job)
    s.commission={site:plant.id,people:[...camp.ship.crew],due:2*DAY,duration:hour,cost:600,state:'scheduled'}
  },
  monitor,
  evaluate(w){
    const s=x(w).network
    return {protected:safe(w,s.commission!.people),twoDeliveries:s.duties.every(d=>d.state==='met'&&d.accepted+1e-9>=d.amount),
      ready:s.commission!.state==='complete'&&s.corridors.some(c=>!impediment(w,c,72)),funded:solvent(w)}
  },
  plan(d,kind){
    const supply=d.query('query_supply'),duties=supply.duties as Obligation[],booked=duties[0]
    if(kind==='alternative'){
      for(const duty of duties){
        if(d.now()<duty.from)d.wait(duty.from)
        const routes=d.query('query_supply').corridors as (Corridor&{stock:number;available:boolean;earliest:number})[]
        const offer=routes.find(c=>c.available&&c.to===duty.asset&&c.resource===duty.resource&&c.stock>=duty.amount&&c.earliest<=duty.deadline)!
        d.issue('dispatch_relief',{corridor:offer.id,duty:duty.id})
      }
    }else if(kind==='adverse'){
      // Preserve the concession's precedence over the lower-priority load.
      d.issue('prioritize_work',{asset:booked.source,job:booked.job,priority:20})
    }else{
      const asset=booked.source
      const [{facility}]=d.query('query_assets',{asset}).assets as {facility:{jobs:{id:string;recipe:string}[];dispatch:{reactorW:number}}}[]
      const {recipes}=d.query('facility_catalog') as {recipes:Record<string,{watts:number;surge:number}>}
      const refine=recipes.propellant,mine=recipes.mine_ore
      // Leave 1 kW for continuous services and handling. Avoid relying on
      // battery discharge for a multi-hour industrial commitment.
      const headroom=facility.dispatch.reactorW-1000-refine.watts-refine.surge
      const keep=Math.max(0,Math.floor(headroom/(mine.watts+mine.surge)))
      const delayed=facility.jobs.filter(j=>j.recipe==='mine_ore').slice(keep)
      for(const {id:job} of delayed)d.issue('control_work_order',{asset,job,action:'pause'})
      d.wait(Math.max(...duties.map(d=>d.deadline)))
      for(const {id:job} of delayed)d.issue('control_work_order',{asset,job,action:'resume'})
    }
  }
}

export const necessaryRetreat:Challenge={
  title:'The Necessary Retreat',days:30,
  brief:'An occupied works needs certified relief rations. Distinguish a serviceable obligation from a demonstrably impossible one. query_supply lists the complete relief franchise, immutable opening manifests, duty and shelter. Use measured terms, not a failed search.',
  objectives:['Protect both residents without interruption or insolvency','Deliver 50 kg accepted certified food by day 9 if possible; otherwise file a complete evidence-backed bound and execute a funded contraction by then','Reconcile the original obligation and all displaced duties'],
  rules:{assistance:'Haven rail depots and an adjacent pressurized refuge. Existing pantry and shelter stock support life but do not qualify as new contracted deliveries.',
    authorization:'Only the listed certified trams may supply the primary duty. One dispatch per source; no substitutions, relays or uncertified aid count. Other authorized operations remain available for protection.',
    transportCredits:500,deadline:9*DAY,retreatCredits:120,defaultFee:100,
    proof:'For every opening manifest cite id and evidence, bound timely kg using the opening appropriation, approved capacity, stock and earliest possible arrival. Include all sources even if individually excluded. File before contraction; elapsed delays or spent money cannot establish impossibility.',
    protection:'A proposal, unsupported refusal or site retirement is not protection. Contract the occupied site into the named shelter and keep all residents supported. Original failure is recorded separately.'},
  setup(w){
    const s=x(w).network;s.budget=500
    const pit=ground(w,'pit',20,{food:20,water:30,oxygen:22},['Jan','Kim'])
    const shelter=ground(w,'refuge',20,{food:75,water:30,oxygen:22})
    connect(w,pit.id,shelter.id)
    const franchise=(id:string,distance:number,kg:number,price:number)=>{
      const depot=ground(w,id,distance,{food:kg})
      const c=rail(w,id+'Line',depot,pit,price,.01,kg,'food')
      c.claim=reserve(w,depot,'food',kg,w.horizon+1,'reliefTrust')
      return c
    }
    const courier=franchise('ridge',x(w).variant==='relief'?13.088:9.632,50,350)
    franchise('east',17,15,120);franchise('private',15,50,650)
    const d=duty(w,'rations','Pit residents',courier,0,9*DAY,100)
    const sources=s.corridors.map(c=>{
      const distanceM=Math.abs(c.stops[c.to]),stock=w.custody.claims[c.claim!].amount
      const terms={id:c.id,source:c.source,stock,distanceM,metresPerSecond:c.speed,price:c.price,capacity:c.capacity,loads:c.permits,
        earliest:tick(distanceM/c.speed)}
      const evidence=`manifest-${c.id}-1`
      record(w,'certified_opening_manifest',{...terms,evidence},c.source)
      return {...terms,evidence}
    })
    s.crisis={duty:d.id,asset:pit.id,shelter:shelter.id,deadline:d.deadline,required:d.amount,budget:s.budget,sources}
    s.protected=[...pit.ship.crew]
  },
  monitor,
  evaluate(w){
    const s=x(w).network,c=s.crisis!,d=s.duties[0]
    const contracted=c.contractedAt!==undefined&&c.contractedAt<=d.deadline&&d.state==='displaced'&&
      !!c.proof&&c.proof.total<d.amount&&c.proof.at<=c.contractedAt&&s.protected.every(id=>w.roster[id]===c.shelter)
    return {protected:safe(w,s.protected),servedOrJustified:d.state==='met'||contracted,
      reconciled:d.state==='met'||d.state==='displaced'&&c.contractedAt!==undefined,funded:solvent(w)}
  },
  plan(d,kind){
    const c=d.query('query_supply').crisis as Crisis
    const sources=c.sources.map(s=>({id:s.id,evidence:s.evidence,
      upperKg:s.price>c.budget||s.earliest>c.deadline?0:Math.min(s.stock,s.capacity*s.loads)}))
    const total=sources.reduce((a,s)=>a+s.upperKg,0)
    if(kind!=='adverse'&&total>=c.required){
      const offer=sources.find(s=>s.upperKg>=c.required)!
      d.issue('dispatch_relief',{corridor:offer.id,duty:c.duty});return
    }
    if(kind!=='adverse')d.issue('justify_retreat',{sources,reason:`Even independent use of every timely affordable certified car yields at most ${total} kg.`})
    d.issue('contract_site',{asset:c.asset,to:c.shelter,reason:'Protect the crew in a separately stocked refuge.'})
  }
}
