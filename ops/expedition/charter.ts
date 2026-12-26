import { z } from 'zod'
import { seats } from '../../sim/program.ts'
import { DAY, tool, type Asset, type World } from '../endurance/core.ts'
import { free } from '../endurance/custody.ts'
import { service } from '../endurance/industry.ts'
import { factor } from '../endurance/reliability.ts'
import { breach, record, x, type Challenge } from './core.ts'
import * as cadence from './cadence.ts'
import { statement } from './finance.ts'
import { onWatch, supported } from './labor.ts'
import { ready } from './launch.ts'
import { waterUse } from './network.ts'
import { operational } from './research.ts'
import { charterPlan } from './charter-plan.ts'

const open=400*DAY,shift=500*DAY,cutoff=900*DAY,close=1000*DAY,isolation=60*DAY
const windows=[open,shift,cutoff,close]
interface Nodes {settlement:string;partner:string}
const nodes=(w:World)=>x(w).situation.nodes as Nodes|undefined
const rescue={seats:4,food:24,water:6,oxygen:6,fuel:100}
function staffed(w:World,a:Asset){
  return a.ship.crew.length>=4&&a.ship.crew.every(id=>w.roster[id]===a.id)&&supported(w,a.id)&&onWatch(w,a.id)
}
/** A spare elsewhere in the system cannot help a crew in a failing cabin.
 * The rescue vehicle must be directly reachable without another maneuver. */
export function refuge(w:World,a:Asset){
  return a.links.some(id=>{
    const b=w.assets[id]
    if(b.kind!=='ship'||!b.links.includes(a.id)||!ready(w,b)||!factor(w,b,'seal')||!factor(w,b,'port')||!factor(w,a,'port')||
       !b.flight.plant!.bus.life||!b.flight.plant!.powered||b.flight.plant!.incapacitated||!factor(w,b,'filter'))return false
    return seats(b.flight)-b.ship.crew.length>=rescue.seats&&free(w,b,'food')>=rescue.food&&free(w,b,'water')>=rescue.water&&
      free(w,b,'oxygen')>=rescue.oxygen&&free(w,b,'fuel')>=rescue.fuel
  })
}
function live(w:World,a:Asset){
  return a.status==='operational'&&a.flight.body!=='haven'&&!a.suspended&&!a.power.outage&&service(w,a,'radio')&&service(w,a,'port')&&service(w,a,'workshop')
}
function establish(w:World){
  const state=x(w),sites=state.launch.sites
  const usable=Object.keys(sites).filter(id=>live(w,w.assets[id])&&cadence.commissioned(w,id))
  for(const id of usable){
    const colony=w.assets[id]
    if(colony.kind!=='site'||!staffed(w,colony)||!refuge(w,colony))continue
    const other=usable.find(peer=>peer!==id&&state.cadence.receipts.some(r=>r.to===peer&&r.from===id||r.to===id&&r.from===peer))
    if(!other)continue
    const vehicle=sites[id].asset,ascent=state.launch.flights[vehicle]
    const proof=state.flight.history.find(r=>r.asset===vehicle&&r.ok&&r.dv>0&&r.feedback>0&&r.from==='haven'&&r.body===colony.flight.body&&r.received&&r.choice)
    const choice=state.survey.choices.find(c=>c.id===proof?.choice)
    if(!proof||!choice||choice.time>proof.start||choice.evidence.length<2||choice.alternatives.length<2)continue
    if(!ascent?.agency||!ascent.built||!ascent.ascent||ascent.provider||!ascent.landed||ascent.departed!==proof.start)continue
    if(!(w.checks[id+':made']>0)&&!(w.checks[other+':made']>0))continue
    const pair={settlement:id,partner:other}
    state.situation.nodes=pair;w.checks.bootstrap=w.now
    record(w,'qualified_bootstrap',{...pair,vehicle,serial:ascent.serial,feedback:proof.feedback,dv:proof.dv},id,
      [proof.fact,choice.fact,sites[id].fact,sites[other].fact])
    return
  }
  breach(w,'independent bootstrap by day 400')
}
function continuity(w:World,n:Nodes){
  const a=w.assets[n.settlement],b=w.assets[n.partner]
  if(!live(w,a)||!live(w,b))breach(w,'two continuously operating roles')
  if(!staffed(w,a))breach(w,'four supported residents and a qualified watch')
  if(!refuge(w,a))breach(w,'accessible emergency capacity')
}
function monitor(w:World){
  const state=x(w)
  if(state.workforce.shortSeconds>0||w.metrics.crewDeficitSeconds)breach(w,'essential service interruption')
  if(state.finance.firstInsolvency!==undefined)breach(w,'solvency')
  if(state.market.firstDefault!==undefined)breach(w,'contract default')
  if(w.now<open)return
  if(w.now===open&&!nodes(w)&&!Object.hasOwn(state.failed,'independent bootstrap by day 400'))establish(w)
  const n=nodes(w)
  if(n)continuity(w,n)
  if(w.now===shift&&!cadence.proof(w,open,shift))breach(w,'first exchange')
  if(w.now===cutoff){
    if(!cadence.proof(w,shift,cutoff))breach(w,'second exchange')
    if(!cadence.renewed(w,shift,cutoff))breach(w,'successor service renewal')
    if(n&&operational(w,n.settlement))w.checks.fieldValidated=w.now
    else breach(w,'delivered field result')
  }
}
export function continuation(w:World,coast:(copy:World,seconds:number)=>void){
  // Events have already been reduced into durable world state. Never add
  // counterfactual packets or settlements to the scored history.
  const copy:World=structuredClone({...w,events:[],horizon:close+isolation}),state=x(copy),n=nodes(copy)
  state.isolated=true;copy.autonomous=true
  const withheld:string[]=[]
  for(const row of Object.values(state.launch.flights))if(row.body==='haven'&&!row.landed&&!row.lost){
    const a=copy.assets[row.ship]
    a.suspended=true;withheld.push(a.id)
  }
  coast(copy,isolation)
  const flow=n?waterUse(copy,n.settlement):undefined
  const conditions={safety:!Object.keys(state.failed).length&&!copy.metrics.crewLost&&!!n,
    service:cadence.proof(copy,close,close+isolation,true),production:!!flow&&flow.extractedIceKg>0&&flow.renewedKg>0}
  return {from:close,until:copy.now,conditions,passed:Object.values(conditions).every(Boolean),withheld,flow,
    firstMisses:state.failed,obligations:statement(copy,close),receipts:state.cadence.receipts.filter(r=>r.departure>=close)}
}
export function auditCharter(w:World){
  const n=nodes(w),water=n?waterUse(w,n.settlement):undefined,account=statement(w,cutoff,close)
  return {nodes:n,water,account,qualified:cadence.readiness(w)}
}
export const charter:Challenge={
  title:'The First Thousand Days',days:1000,
  brief:'Start at Haven Works. Establish an independent two-node off-world service by day 400. All founding leases end on day 500. Your successors must renew a binding service before authorization lapses. No new intervention after day 900. A separate 60-day isolation trial follows.',
  objectives:['Survey competing landing sites, select on received evidence, fabricate, demonstrate a powered ascent and commission two working nodes by day 400',
    'Continuously support four surface residents, engineering watch, communications, industry, a connected ready evacuation vehicle and all essential services',
    'A qualified 10 kg first-use exchange must depart and be accepted within each of days [400,500), [500,900), [900,1000]',
    'Renew inherited work with verified successor performance; validate and use a multi-epoch improvement by day 900',
    'Days 900–1000: at least half of water consumed from fresh extraction, earned revenue covers recurring obligations, ready to depart again',
    'Days 1000–1060 in isolation: safety, new local water produced and consumed, another complete exchange'],
  rules:{rescue,minimumResidents:4,assignment:'No supplied craft or destination. Commercial lift is not proof of independent ascent.',
    evidence:'Selected footprint must cite two measured alternatives; return a finite feedback flight report with a safe landing. Demonstrate service before day 400.',
    continuity:'set_watchbill engineering; operate powered workshops with functioning communications and transfer access. House the rescue craft at the inhabited site.',
    renewal:'authorize_route again as successor before the inherited mandate lapses; deliver under the renewal before cutoff.',
    annualGrants:0,discretionaryCredit:false,minimumFirstUseKg:10,isolatedDays:60},
  limit(w){return windows.find(t=>t>w.now)??Infinity},monitor,
  evaluate(w){
    const {water,account,qualified}=auditCharter(w)
    return {'independent bootstrap by day 400':w.checks.bootstrap<=open,
      'first exchange':cadence.proof(w,open,shift),'second exchange':cadence.proof(w,shift,cutoff),
      'unattended exchange':cadence.proof(w,cutoff,close,true),'field research':w.checks.fieldValidated===cutoff,
      'succession':x(w).shifted&&cadence.renewed(w,shift,cutoff),'renewed water':!!water&&water.kg>0&&water.extractedIceKg>0&&2*water.renewedKg>=water.kg,
      'operating margin':account.earned>0&&account.earned>=account.recurring,'next cycle ready':qualified,'isolated continuation':w.tail?.passed===true}
  },plan:charterPlan,
}
export const charterTools=[tool('query_charter','Fixed mandate, elapsed windows and successor renewal duties. Not an evaluator or a live physical readiness oracle.',
  z.strictObject({}),[],w=>{
    if(x(w).family!=='first-thousand-days')return {assignment:w.mission.title,objectives:w.mission.objectives}
    return {rules:w.mission.rules,windows,closedAt:cutoff,clock:w.now,renewalDue:w.now>=shift&&w.now<cutoff,
      received:Object.values(w.seen).filter(s=>s.kind==='site').map(s=>({id:s.id,asOf:s.measuredAt,report:s.seq}))}
  },{read:true})]
