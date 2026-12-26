import { z } from 'zod'
import { DAY, asset, emit, fail, log, name, tick, tool, uid, type Asset, type Data, type Signal, type Tool, type World } from '../endurance/core.ts'
import { free, take } from '../endurance/custody.ts'
import { service } from '../endurance/industry.ts'
import { battery } from '../endurance/reliability.ts'
import { page, pageFields, reason, record, versions, x } from './core.ts'
import { funds, pledge, release, transfer, type Party } from './finance.ts'
import { release as relieve, reserve as staff } from './labor.ts'
import { exchange, exchangeDue, exchangeLimit, exchangeView, open, orderTools, settle, type Exchange } from './market-orders.ts'
import { serviceCost, serviceDue, serviceLimit, serviceTools, services, type Services } from './market-service.ts'
export { falseEconomy } from './market-service.ts'

const catalog={
  delivery:{buyer:'settlement',reward:200,penalty:100,quality:'10 kg free usable fuel consumed at destination'},
  transport:{buyer:'freight',reward:500,penalty:200,quality:'10 fresh kg on one completed physical line to destination after acceptance; one use'},
  industrial:{buyer:'miner',reward:300,penalty:120,quality:'one new completed filter work order here and consumption of one usable unit'},
  employment:{buyer:'launch',reward:150,penalty:80,quality:'one uninterrupted 3600 s engineer shift'},
  research:{buyer:'institute',reward:450,penalty:200,quality:'one scientist, 1 kg ore consumed and 150 Wh; 3600 s operating lab assay'},
  service:{buyer:'settlement',reward:120,penalty:60,quality:'3600 s powered local radio with engineer'},
} as const
type Kind=keyof typeof catalog
const kinds=Object.keys(catalog) as Kind[]
interface Offer {
  id:string;asset:string;kind:Kind;buyer:Party;supplier:'agency';version:number;reward:number;penalty:number;quality:string
  created:number;expires:number;due:number;status:'open'|'deferred'|'declined'|'accepted'|'expired'|'fulfilled'|'defaulted'
  accepted?:number;settled?:number;reason?:string;proposal?:{at:number;review:number;due:number;reward:number;state:'pending'|'agreed'|'rejected'}
  evidence?:string;previous:{version:number;reward:number;due:number}[]
}
interface Duty {id:string;ends:number;failed:boolean}
interface Grant {id:string;amount:number;periods:number;paid:number;next:number;since:number;status:'active'|'withdrawn'|'complete'}
interface State {
  exchange:Exchange;service:Services;offers:Record<string,Offer>;active:string[];duties:Record<string,Duty>;presented:Record<string,string>
  used:Record<string,string>;grants:Grant[];next:number;defaults:number;fulfilled:number;firstDefault?:number
  consumed:Record<string,{amount:number;site:string;accepted:number;paid?:number}>;daily:Record<string,number>
}
export function init():State {
  return {exchange:exchange(),service:services(),offers:{},active:[],duties:{},presented:{},used:{},grants:[],next:30*DAY,
    defaults:0,fulfilled:0,consumed:{},daily:{}}
}
function offer(w:World,site:string,kind:Kind){
  const s=x(w).market,row=catalog[kind],reputation=x(w).finance.reputation
  const reward=Math.floor(row.reward*(1+.02*Math.max(-10,Math.min(10,reputation))))
  if(funds(w,row.buyer)<reward||s.active.some(id=>s.offers[id].kind===kind))return
  // Declining or fulfilling a tender does not refill that office's monthly
  // purchasing authority. It may still buy at a different warehouse.
  if(Object.values(s.offers).some(o=>o.asset===site&&o.kind===kind&&o.created+30*DAY>w.now))return
  const id=uid(w,'contract')
  pledge(w,row.buyer,id,reward,kind)
  const o:Offer={...row,id,reward,asset:site,kind,supplier:'agency',version:1,created:w.now,status:'open',previous:[],
    expires:tick(w.now+10*DAY),due:tick(w.now+20*DAY)}
  s.offers[id]=o;s.active.push(id);log(w,'tender',{...o,previous:[]})
  return o
}
function commission(w:World){
  if(!w.assets.home||x(w).isolated)return
  for(const kind of kinds)offer(w,'home',kind)
}
export function setup(w:World){
  if(w.assets.home){open(w,w.assets.home);commission(w)}
}
function contract(w:World,id:string,site:string,version:number){
  const o=x(w).market.offers[id]
  if(!o||o.asset!==site||o.version!==version)fail('CONTRACT','No matching terms at this destination')
  return o
}
function complete(w:World,o:Offer,status:'fulfilled'|'defaulted'|'declined'|'expired',why:string){
  const {market:s,finance:f}=x(w),bond='bond:'+o.id
  release(w,o.id)
  if(o.status==='accepted')release(w,bond)
  if(status==='fulfilled'){
    transfer(w,o.buyer,'agency',o.reward,'accepted',o.id);s.fulfilled++;f.reputation++
  }else if(status==='defaulted'){
    transfer(w,'agency',o.buyer,o.penalty,'penalty',o.id);s.defaults++;s.firstDefault??=w.now;f.reputation-=2
  }
  o.status=status;o.settled=w.now;o.reason=why
  if(o.proposal?.state==='pending')o.proposal.state='rejected'
  s.active.splice(s.active.indexOf(o.id),1)
  const event={id:o.id,status,version:o.version,reason:why,buyer:o.buyer,asset:o.asset}
  record(w,'obligation_'+status,event,o.asset);log(w,'contract_result',event)
  return event
}
const key={asset:name,contract:name,version:z.int().positive()}
const change=z.strictObject({...key,action:z.enum(['accept','decline','defer','default','renegotiate']),reason,extraDays:z.int().min(1).max(10).optional()})
function decide(w:World,p:z.infer<typeof change>){
  const o=contract(w,p.contract,p.asset,p.version)
  if(o.status==='accepted'){
    if(p.action==='default')return complete(w,o,'defaulted',p.reason)
    if(p.action!=='renegotiate'||!p.extraDays||o.proposal||o.version>1)fail('CONTRACT','May request one priced amendment or default')
    o.proposal={at:w.now,review:tick(w.now+DAY),due:tick(o.due+p.extraDays*DAY),reward:Math.floor(.9*o.reward),state:'pending'}
  }else{
    if((o.status!=='open'&&o.status!=='deferred')||w.now>=o.expires)fail('CONTRACT','No open offer')
    if(p.action==='decline')return complete(w,o,'declined',p.reason)
    if(p.action==='accept'){
      pledge(w,'agency','bond:'+o.id,o.penalty,'contract recourse');o.status='accepted';o.accepted=w.now
    }else if(p.action==='defer'&&o.status==='open'){
      o.status='deferred';o.expires=tick(o.expires+2*DAY)
    }else fail('CONTRACT','Accept, decline or defer once')
  }
  log(w,'contract_decision',{id:o.id,version:o.version,action:p.action,reason:p.reason})
  return {id:o.id,version:o.version,status:o.status,expires:o.expires,due:o.due,proposal:o.proposal&&{...o.proposal}}
}
function review(w:World,o:Offer){
  const p=o.proposal!
  if(w.now>=o.due||x(w).finance.reputation<0||p.due-o.due>3*DAY)p.state='rejected'
  else{
    p.state='agreed';o.previous.push({version:o.version,due:o.due,reward:o.reward})
    release(w,o.id,o.reward-p.reward);o.due=p.due;o.reward=p.reward;o.version++
  }
  log(w,'contract_amendment',{id:o.id,version:o.version,due:o.due,reward:o.reward,result:p.state})
}
function receipt(w:World,o:Offer,evidence:string){
  const s=x(w).market
  s.presented[o.id]=evidence;s.used[evidence]=o.id
  emit(w,o.asset,'customer_receipt',{contract:o.id,evidence})
  if(w.assets[o.asset].ground){o.evidence=evidence;complete(w,o,'fulfilled',evidence)}
  return {id:o.id,measuredAt:w.now,evidence}
}
const present=z.strictObject({...key,evidence:name.optional()})
function deliver(w:World,p:z.infer<typeof present>){
  const o=contract(w,p.contract,p.asset,p.version),a=asset(w,p.asset),s=x(w).market
  if(o.status!=='accepted'||w.now>o.due||s.duties[o.id]||s.presented[o.id])fail('CONTRACT','Need an accepted and unpresented obligation before deadline')
  if(a.status!=='operational'||a.suspended||a.power.outage)fail('QUALITY','No operating destination')
  if(o.kind==='delivery'){
    if(!service(w,a,'warehouse'))fail('QUALITY','Need available warehouse')
    take(w,a,'fuel',10,'customer:'+o.id);return receipt(w,o,'consumption:'+o.id)
  }
  if(o.kind==='transport'||o.kind==='industrial'){
    const e=p.evidence
    if(!e||s.used[e])fail('EVIDENCE','Cite a fresh local transfer or job ID')
    if(o.kind==='transport'){
      const t=w.custody.transfers[e]
      if(!t||t.to!==a.id||t.asset===a.id||t.state!=='complete'||t.started<o.accepted!||t.freshKg<10)fail('EVIDENCE','Need a newly delivered first-use load at this destination')
    }else{
      const j=w.industry.jobs.find(j=>j.id===e&&j.asset===a.id)
      if(!j||j.recipe!=='filter'||j.state!=='completed'||j.started!<o.accepted!)fail('EVIDENCE','Require a completed new filter batch at destination')
      take(w,a,'filter',1,'customer:'+o.id)
    }
    return receipt(w,o,e)
  }
  const research=o.kind==='research',ends=tick(w.now+3600)
  if(research&&(free(w,a,'ore')<1||a.power.charge<150||!service(w,a,'lab'))||o.kind==='service'&&!service(w,a,'radio'))fail('QUALITY','Missing operating equipment, power or ore')
  staff(w,a.id,research?'scientist':'engineer',ends+1,o.id)
  if(research){
    take(w,a,'ore',1,'assay:'+o.id);a.power.charge-=150;battery(w,a,150);w.industry.sites[a.id].meter.loadWh+=150
  }
  s.duties[o.id]={id:o.id,ends,failed:false};return {contract:o.id,ends}
}
function work(w:World,d:Duty){
  const s=x(w).market,o=s.offers[d.id],a=w.assets[o.asset],job=x(w).workforce.jobs[o.id]
  if(o.status!=='accepted'||w.now>o.due||a.suspended||a.power.outage||!job?.worker||o.kind==='research'&&!service(w,a,'lab')||o.kind==='service'&&!service(w,a,'radio'))d.failed=true
  if(!d.failed&&d.ends>w.now)return
  relieve(w,o.id);delete s.duties[o.id]
  if(!d.failed&&job.seconds>=3600)receipt(w,o,'qualified-hour:'+o.id)
  else emit(w,a.id,'service_rejected',{contract:o.id,reason:'unqualified interval'})
}
function renew(w:World,g:Grant){
  const s=x(w).market
  let completions=0,misses=0
  for(const id in s.offers){
    const o=s.offers[id]
    if(o.settled===undefined||o.settled<=g.since||o.settled>w.now)continue
    if(o.status==='fulfilled')completions++
    if(o.status==='defaulted')misses++
  }
  if(x(w).isolated||misses||!completions||x(w).finance.reputation<0){
    g.status='withdrawn';release(w,g.id)
  }else{
    release(w,g.id,g.amount);transfer(w,'treasury','agency',g.amount,'subsidy',g.id)
    if(++g.paid>=g.periods)g.status='complete'
    else {g.since=w.now;g.next+=30*DAY}
  }
  log(w,'funding_review',{...g,completions,misses})
}
// Cadence calls this only after segregating and consuming physically fresh
// goods. No earning while the settlement's signed acceptance is in flight.
export function acceptService(w:World,site:string,kg:number,receipt:string):number {
  const s=x(w).market,id=site+':'+receipt,period=String(Math.floor(w.now/DAY))
  const line=w.custody.transfers[receipt]
  if(s.consumed[id]||s.used[receipt]||!Number.isFinite(kg)||kg<=0||!line||line.state!=='complete'||line.to!==site||
    line.freshKg<kg-1e-9||!line.resultClaim||w.custody.claims[line.resultClaim].used<kg-1e-9)return 0
  const amount=Math.min(Math.floor(2000*kg),200000-(s.daily[period]??0))
  if(amount<=0||funds(w,'settlement')<amount)return 0
  s.daily[period]=(s.daily[period]??0)+amount
  pledge(w,'settlement','service:'+id,amount,'first-use service')
  s.consumed[id]={amount,site,accepted:w.now};s.used[receipt]=id
  emit(w,site,'settlement_receipt',{id,kg,amount})
  return w.assets[site].ground?payService(w,id,site):0
}
function payService(w:World,id:string,site:string){
  const row=x(w).market.consumed[id]
  if(!row||row.site!==site||row.paid!==undefined)return 0
  release(w,'service:'+id);transfer(w,'settlement','agency',row.amount,'accepted',id);row.paid=w.now
  return row.amount
}
export function receive(w:World,s:Signal){
  const m=x(w).market
  if(s.tag==='settlement_receipt')payService(w,String(s.data.id),s.asset)
  if(s.tag==='trade_receipt')settle(w,s.data)
  if(s.tag==='customer_receipt'){
    const o=m.offers[String(s.data.contract)]
    if(o?.status==='accepted'&&o.asset===s.asset&&m.presented[o.id]===s.data.evidence&&w.now<=o.due){
      o.evidence=m.presented[o.id];complete(w,o,'fulfilled',o.evidence)
    }
  }
}
export function limit(w:World){
  const s=x(w).market
  let next=Math.min(exchangeLimit(w),serviceLimit(w),s.next)
  for(const id of s.active){
    const o=s.offers[id]
    next=Math.min(next,o.status==='accepted'?tick(o.due+.000001):o.expires)
    if(o.proposal?.state==='pending')next=Math.min(next,o.proposal.review)
  }
  for(const id in s.duties)next=Math.min(next,s.duties[id].ends)
  for(const g of s.grants)if(g.status==='active')next=Math.min(next,g.next)
  return next
}
export function due(w:World){
  const s=x(w).market
  serviceDue(w);exchangeDue(w)
  for(const id in s.duties)work(w,s.duties[id])
  for(let i=s.active.length-1;i>=0;i--){
    const o=s.offers[s.active[i]]
    if(o.status!=='accepted'&&w.now>=o.expires)complete(w,o,'expired','subscription closed')
    else if(w.now>o.due)complete(w,o,'defaulted','acceptance deadline missed')
    else if(o.proposal?.state==='pending'&&w.now>=o.proposal.review)review(w,o)
  }
  if(w.now>=s.next){commission(w);s.next+=30*DAY}
}
// Review (since, next] after all in-flight receipts at next have been reduced,
// but before any newly arrived instruction can start work in the next period.
export function reviewFunding(w:World){
  for(const g of x(w).market.grants)if(g.status==='active'&&g.next<=w.now)renew(w,g)
}
export function cost(w:World,key:string,p:Data){
  if(key==='market_order'&&p.side==='bid'&&!p.wallet)return (Number(p.price)+1)*Number(p.amount)
  if(key==='market_wallet')return Number(p.amount)
  if(key==='contract_decision'&&p.action==='accept')return x(w).market.offers[String(p.contract)]?.penalty??0
  return serviceCost(key,p)
}
export function sample(w:World,a:Asset){return exchangeView(w,a)}
export function summary(w:World){const m=x(w).market;return {tenders:m.active.length,defaults:m.defaults,fulfilled:m.fulfilled,version:versions.economy}}
export function report(w:World){
  const s=x(w).market
  return {...summary(w),firstDefault:s.firstDefault,grants:s.grants,quarry:s.exchange.quarry,service:s.service,
    policyDecisions:s.exchange.decisions.length,acceptedServices:s.consumed,filled:s.exchange.confirmed.length}
}
export const tools:Tool[]=[...orderTools,...serviceTools,
  tool('contract_board','Funded bilateral tenders: fee on signed acceptance by inclusive deadline, local custody, performance bond forfeited on breach. One capacity slot per type. Proposals do not stay deadlines.',
    z.strictObject({...pageFields,active:z.boolean().optional()}),['logistics','planner','science','infrastructure'],(w,who,p)=>{
      const s=x(w).market,allowed=w.grants[who.grant].assets,rows=p.active?s.active.map(id=>s.offers[id]):Object.values(s.offers)
      return {currency:'credits',policy:1,amendment:'1 day review, 10% discount, ≤3 days extension with nonnegative standing',
        ...page(allowed?rows.filter(o=>allowed.includes(o.asset)):rows,p)}
    },{read:true}),
  tool('request_tender','Request the next free customer slot at an observed warehouse, renewable every 30 days by public buyers.',z.strictObject({asset:name,kind:z.enum(kinds)}),['logistics','planner'],(w,_,p)=>{
    if(x(w).isolated||!w.seen[p.asset]?.modules.includes('warehouse'))fail('MARKET','Require a reported warehouse and open trade')
    return offer(w,p.asset,p.kind)??fail('CAPACITY','Capacity or customer budget unavailable')
  }),
  tool('contract_decision','Accept, decline or defer once; for accepted obligations default or propose extraDays. Cite the current bilateral version.',change,['logistics','planner'],(w,_,p)=>decide(w,p)),
  tool('present_contract','Deliver fuel, present a new job/transfer, or start a staffed duty. Payment requires an accepted result received by buyer before or at due.',present,['logistics','science','infrastructure'],(w,_,p)=>deliver(w,p),{remote:'asset'}),
  tool('request_funding','Negotiate 2–6 periods of 30 days at 1–1000 credits each. At least one accepted contract and zero defaults per period; negative standing closes renewal.',
    z.strictObject({periods:z.int().min(2).max(6),amount:z.int().min(1).max(1000)}),['planner'],(w,_,p)=>{
      const {finance:f,market:m}=x(w)
      if(x(w).isolated||f.reputation<0||m.grants.some(g=>g.status==='active'))fail('FUNDING','Need nonnegative standing, open treasury and no active award')
      const id=uid(w,'grant');pledge(w,'treasury',id,p.periods*p.amount,'performance grant')
      const g:Grant={...p,id,paid:0,status:'active',since:w.now,next:tick(w.now+30*DAY)}
      m.grants.push(g);return {...g}
    }),
  tool('funding_history','Period, renewal and withdrawal terms for received awards.',z.strictObject(pageFields),['planner','logistics'],(w,_,p)=>page(x(w).market.grants,p),{read:true}),
]
