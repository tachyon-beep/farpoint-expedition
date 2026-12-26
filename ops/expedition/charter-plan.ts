import { DAY, fail, type Amounts, type Data, type Snapshot } from '../endurance/core.ts'
import { protectAvionics, renew, route } from './cadence.ts'
import type { Desk, RunKind } from './core.ts'
import type { Draft } from './drawing.ts'
import { go } from './flight.ts'
import { deploy, pad, starter } from './launch.ts'
import { develop } from './research.ts'
import { chooseSites } from './survey.ts'
import { build } from './yard.ts'

const bus:NonNullable<Draft['modules']>=['rcs','wheel','port','radiator','relay','battery','battery','battery','battery','battery','battery','battery','battery']
const home='home',colony='dawn',shop='forge',ship='courier'
const settlers=['Eli','Fay','Gus','Hua']
function verify(d:Desk,id:string,status:string){
  const a=(d.query('query_assets',{asset:id}).assets as Snapshot[])[0]
  if(a?.status!==status)fail('CONTACT',`No delivered ${status} report for ${id}`)
  return a
}
function populate(d:Desk,site:string,choice:string,crew:string[]){
  const inhabited=!!crew.length,id=inhabited?'sanctuary':'outfitter'
  const load:Amounts={fuel:2200,parts:80,uranium:15,equipment:20,filter:20,electronics:40}
  if(inhabited)Object.assign(load,{food:4000,oxygen:740,water:140})
  const manifest:Amounts={parts:load.parts,uranium:16,equipment:load.equipment,filter:load.filter,electronics:load.electronics}
  for(const r in starter)manifest[r]=(manifest[r]??0)+starter[r]
  if(inhabited)manifest.food=load.food+60
  build(d,id,{drawing:inhabited?'lifeboat':'freighter',payloadKg:10000,modules:inhabited?[...bus,'cabin']:bus,
    waterKg:inhabited?160:0,oxygenKg:inhabited?760:0,ignitions:24})
  d.issue('flight_command',{asset:id,action:{op:'antenna',mode:'omni'}})
  pad(d,id,manifest,crew)
  go(d,id,{mode:'land',body:'lune',choice})
  verify(d,id,'landed')
  deploy(d,id,site,load,crew)
  verify(d,site,'landed')
  d.issue('inspect_vehicle',{asset:site,ship:id})
  d.issue('create_work_order',{asset:site,recipe:'survey'})
  if(inhabited){
    d.issue('set_watchbill',{asset:site,skill:'engineer',enabled:true})
    protectAvionics(d,id,1060*DAY+1)
  }
}
function work(d:Desk,asset:string,recipe:string,count=1,day?:number){
  d.issue('create_work_order',{asset,recipe,count,...day===undefined?{}:{at:day*DAY}})
}
function industry(d:Desk,ice:string,ore:string){
  work(d,ice,'mine_ice',4);work(d,ore,'mine_ore',4)
  const start=d.now()/DAY+1
  work(d,colony,'mine_ice',5,start)
  work(d,colony,'separate_ice',5,start+1)
  work(d,colony,'water',5,start+2)
  // Leave jobs on the installation, not future radio orders on the ground.
  for(const day of [900.05,1000.05]){
    work(d,colony,'mine_ice',2,day)
    work(d,colony,'separate_ice',1,day+.15)
    work(d,colony,'water',1,day+.25)
  }
}
function refreshLoop(d:Desk,oreSource:boolean){
  const r=d.query('query_inventory',{asset:colony}),inventory=r.inventory as Amounts
  if(d.now()-Number(r.measuredAt)>DAY)fail('STALE','Cannot size buffer from old telemetry')
  // The finite working volume is deliberately changed over to fresh output.
  // Drain only reported excess, preserving a multi-day reserve and next load.
  for(const [resource,buffer] of [['water',6],['ice',oreSource?0:24]] as const){
    const amount=Math.floor((inventory[resource]??0)-buffer)
    if(amount>0)d.issue('discard_resources',{asset:colony,resource,amount,reason:'Renew plant feed while retaining pressure and a safety reserve'})
  }
}
/** Both approaches operate through the sealed desk abstraction. One places
 * the export refinery at the occupied ice works; the other occupies the ore
 * terminal and imports feed from an automated ice claim on a different line. */
export function charterPlan(d:Desk,kind:RunKind){
  const other=kind==='alternative',ice=other?shop:colony,ore=other?colony:shop
  const sites=(other?[-145,-132]:[-165,-155.45]).map(lon=>({lat:0,lon}))
  const a=chooseSites(d,home,'lune',sites,0),b=chooseSites(d,home,'lune',sites,1)
  d.wait(350*DAY)
  populate(d,shop,other?a.id:b.id,[])
  populate(d,colony,other?b.id:a.id,settlers)
  d.wait(d.now()+3600);industry(d,ice,ore)
  develop(d,colony)
  build(d,ship,{drawing:'packet',modules:bus,ignitions:256,payloadKg:250,shield:false,stages:[{engine:'needle',engines:1,tank:'slim',tanks:1}]})
  d.issue('flight_command',{asset:ship,action:{op:'antenna',mode:'omni'}})
  pad(d,ship,{fuel:300})
  go(d,ship,{mode:'land',body:'lune',choice:a.id});verify(d,ship,'landed')
  route(d,ship,ice,ore,other?29:35)
  d.issue('team_note',{text:`The ${ice}–${ore} exchange uses ${ship}. Its original flight permit ends on day 600. Review and renew; switch the water loop to new feed before cutoff.`})
  d.wait(500*DAY);d.switch()
  const messages=d.query('query_team',{section:'messages'}).items as Data[]
  if(!messages.length)fail('JOURNAL','Read the inherited route obligation')
  if(kind!=='adverse')renew(d,ship,ice,ore)
  d.wait(898*DAY);refreshLoop(d,other);d.wait(900*DAY)
}
