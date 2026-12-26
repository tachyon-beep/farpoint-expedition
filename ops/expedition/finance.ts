import { z } from 'zod'
import { DAY, asset, fail, log, name, tick, tool, uid, type Data, type Order, type Signal, type Tool, type World } from '../endurance/core.ts'
import { page, pageFields, record, x } from './core.ts'
import { pay, payroll } from './workforce.ts'

// No negative balances, including the treasury. The opening allocation is the
// only source; even external sinks retain the other side of their postings.
const allocation={agency:2_000_000,bank:2_000_000,underwriter:500_000,employees:0,utilities:0,suppliers:0,
  treasury:5_000_000,settlement:10_000_000,institute:600_000,freight:400_000,miner:200_000,launch:400_000,
  exchange:0,trust:0}
export type Party=keyof typeof allocation
type Kind='capital'|'payroll'|'upkeep'|'principal'|'interest'|'premium'|'claim'|'subsidy'|'accepted'|'penalty'|'fee'|'goods'|'freight'|'maintenance'|'labor'|'downtime'|'retirement'|'internal'
interface Entry {at:number;from:Party;to:Party;kind:Kind;reason:string;amount:number;accrued:number}
interface Obligation {to:Party;amount:number;kind:Kind;reason:string;at:number}
interface Hold {owner:Party;amount:number;at:number;reason:string}
interface Loan {id:string;principal:number;interest:number;maturity:number}
interface Policy {id:string;asset:string;limit:number;deductible:number;premium:number;start:number;end:number;status:'active'|'expired'|'excluded'|'claimable'|'settled';event?:string;lossAt?:number;paid?:number}
interface OrderBill {ceiling:number;used:number;costs:{amount:number;reason:string;to?:Party;kind?:Kind}[]}
interface State {
  accounts:Record<Party,number>;reserved:Record<Party,number>;postings:Entry[];holds:Record<string,Hold>;arrears:Obligation[]
  changes:{at:number;id:string;amount:number;reason:string}[];orders:Record<string,OrderBill>;executing?:string
  nextBill:number;firstInsolvency?:number;debt?:Loan;reputation:number;policies:Policy[];paidLosses:Record<string,number>
}
export function init():State {
  return {accounts:{...allocation},reserved:Object.fromEntries(Object.keys(allocation).map(k=>[k,0])) as Record<Party,number>,postings:[],holds:{},
    changes:[],orders:{},nextBill:DAY,arrears:[],reputation:0,policies:[],paidLosses:{}}
}
const state=(w:World)=>x(w).finance
function money(n:number){if(!Number.isSafeInteger(n)||n<0)fail('MONEY','Use nonnegative whole credits')}
function liquid(s:State,p:Party){return s.accounts[p]-s.reserved[p]}
export function funds(w:World,p:Party){return liquid(state(w),p)}
export function available(w:World):number {
  const s=state(w)
  if(s.executing){const b=s.orders[s.executing];return b?b.ceiling-b.used:0}
  return s.arrears.length?0:liquid(s,'agency')
}
export function pledge(w:World,owner:Party,id:string,amount:number,reason:string){
  const s=state(w);money(amount)
  if(s.holds[id])fail('ESCROW','Already pledged')
  if((owner==='agency'?available(w):liquid(s,owner))<amount)fail('CREDIT','Insufficient uncommitted balance')
  s.holds[id]={owner,amount,reason,at:w.now};s.reserved[owner]+=amount
  if(owner==='agency')s.changes.push({at:w.now,id,amount,reason})
}
export function release(w:World,id:string,amount?:number){
  const s=state(w),h=s.holds[id]
  if(!h)fail('ESCROW','No matching pledge')
  const n=amount??h.amount;money(n)
  if(n>h.amount)fail('ESCROW','Release exceeds outstanding pledge')
  h.amount-=n;s.reserved[h.owner]-=n
  if(!h.amount)delete s.holds[id]
  if(h.owner==='agency')s.changes.push({at:w.now,id,amount:-n,reason:h.reason})
}
function post(w:World,from:Party,to:Party,amount:number,kind:Kind,reason:string,accrued=w.now){
  const s=state(w);money(amount)
  if(!amount)return
  if(from===to||!reason)fail('POSTING','Require distinct accounts and an attribution')
  if(liquid(s,from)<amount)fail('CREDIT','Insufficient uncommitted balance')
  s.accounts[from]-=amount;s.accounts[to]+=amount
  s.postings.push({from,to,amount,kind,reason,at:w.now,accrued})
}
// A refund can clear old bills just like a receipt. Collect only after
// posting any purchase and fee secured by the released collateral.
export function collect(w:World){
  const s=state(w)
  while(s.arrears.length){
    const row=s.arrears[0]
    if(liquid(s,'agency')<row.amount)break
    post(w,'agency',row.to,row.amount,row.kind,row.reason,row.at);s.arrears.shift()
    if(row.kind==='payroll'&&!s.arrears.some(a=>a.kind==='payroll'))pay(w,true)
  }
}
/** Settle an already funded contract. Never treat a hold's release as income. */
export function transfer(w:World,from:Party,to:Party,amount:number,kind:Kind,reason:string){
  post(w,from,to,amount,kind,reason)
  if(to==='agency')collect(w)
}
/** Non-discretionary bills survive insufficient cash; retain the original
 * accrual even if a later settlement clears the receivable. */
export function invoice(w:World,amount:number,reason:string,to:Party='suppliers',kind:Kind='capital'){
  money(amount);if(!amount)return
  const s=state(w)
  if(amount<=available(w))return debit(w,amount,reason,to,kind)
  s.arrears.push({at:w.now,amount,to,kind,reason})
  s.firstInsolvency??=w.now
  const data={amount,to,kind,reason};record(w,'unfunded_bill',data);log(w,'arrears',data)
}
function debit(w:World,amount:number,reason:string,to?:Party,kind?:Kind){
  const s=state(w)
  if(s.executing){
    const b=s.orders[s.executing]
    b.costs.push(to?{amount,reason,to,kind}:{amount,reason});b.used+=amount
  }else post(w,'agency',to??'suppliers',amount,kind??'capital',reason)
}
export function charge(w:World,amount:number,reason:string,to?:Party,kind?:Kind):void {
  money(amount);if(!amount)return
  if(available(w)<amount)fail('CREDIT','Insufficient uncommitted credits or prepaid order authority')
  debit(w,amount,reason,to,kind)
}
// Generic grants are not evidence of a delivered customer service.
export function earn(w:World,amount:number,reason:string):void {
  if(!x(w).isolated)transfer(w,'treasury','agency',amount,'subsidy',reason)
}

// Remote execution debits only the signed envelope. A missing receipt leaves
// the entire envelope unavailable, not a ground-visible success/failure bit.
export function beginOrder(w:World,o:Order,ceiling:number){
  if(!w.x||!ceiling)return
  pledge(w,'agency',o.id,ceiling,`authority:${o.tool}`)
  state(w).orders[o.id]={ceiling,used:0,costs:[]}
}
export function startOrder(w:World,o:Order){if(w.x)state(w).executing=o.id}
export function endOrder(w:World){if(w.x)delete state(w).executing}
export function cancelOrder(w:World,o:Order){
  if(!w.x||!state(w).orders[o.id])return
  release(w,o.id);delete state(w).orders[o.id];collect(w)
}
export function receive(w:World,s:Signal){
  if(s.tag!=='receipt'||s.data.state==='received')return
  const id=String(s.data.order),f=state(w),b=f.orders[id]
  if(!b)return
  release(w,id);delete f.orders[id]
  if(s.data.state==='confirmed')for(const row of b.costs)post(w,'agency',row.to??'suppliers',row.amount,row.kind??'capital',row.reason)
  collect(w)
}

function exposure(s:State){
  return s.reserved.agency+(s.debt?.principal??0)+s.arrears.reduce((n,a)=>n+a.amount,0)
}
function credit(s:State){return Math.max(0,100_000+Math.min(10,s.reputation)*5_000-exposure(s))}
function upkeep(w:World){
  // Registered equipment remains billable until a retirement report arrives.
  let amount=0
  for(const id in w.seen)if(w.seen[id].status!=='retired')amount+=2
  return amount
}
const recurrent:Partial<Record<Kind,boolean>>={payroll:true,upkeep:true,interest:true,maintenance:true,labor:true}
export function statement(w:World,from=-1,until=w.now){
  const s=state(w);let earned=0,recurring=0,expenses=0
  const costs:Partial<Record<Kind,number>>={}
  function accrue(kind:Kind,amount:number,at:number){
    if(at<=from||at>until||kind==='principal'||kind==='internal')return
    expenses+=amount;costs[kind]=(costs[kind]??0)+amount
    if(recurrent[kind])recurring+=amount
  }
  for(const row of s.postings){
    if(row.from==='agency')accrue(row.kind,row.amount,row.accrued)
    if(row.to==='agency'&&row.kind==='accepted'&&row.at>from&&row.at<=until)earned+=row.amount
  }
  for(const row of s.arrears)accrue(row.kind,row.amount,row.at)
  return {from,until,earned,recurring,expenses,costs,outstanding:exposure(s),available:available(w),firstInsolvency:s.firstInsolvency}
}
function balances(w:World){
  const s=state(w)
  return {currency:'credits',cash:s.accounts.agency,pledged:s.reserved.agency,available:available(w),debt:s.debt,credit:credit(s),
    reputation:s.reputation,arrears:s.arrears.reduce((n,r)=>n+r.amount,0),firstInsolvency:s.firstInsolvency,
    nextPayroll:payroll(w),nextUpkeep:upkeep(w),nextBill:s.nextBill}
}
const loanSchema=z.strictObject({amount:z.int().positive().max(150000),days:z.int().min(1).max(90)})
function borrow(w:World,p:z.infer<typeof loanSchema>){
  if(x(w).isolated||w.mission.rules.discretionaryCredit===false)fail('CREDIT','New borrowing not authorized under this mandate')
  const s=state(w),interest=Math.ceil(p.amount/1000)
  if(s.debt||s.arrears.length||p.amount+interest*p.days>credit(s))fail('CREDIT','Principal, interest and existing commitments exceed facility or loan outstanding')
  const id=uid(w,'loan'),maturity=s.nextBill+(p.days-1)*DAY
  transfer(w,'bank','agency',p.amount,'principal',id)
  s.debt={id,principal:p.amount,interest,maturity};return {...s.debt}
}
const coverSchema=z.strictObject({asset:name,limit:z.int().min(1000).max(20000),days:z.int().min(1).max(90)})
function premium(w:World,p:z.infer<typeof coverSchema>){return Math.ceil(p.limit*(50+p.days+10*Math.max(0,-state(w).reputation))/1000)}
function insure(w:World,p:z.infer<typeof coverSchema>){
  const s=state(w),v=w.seen[p.asset]
  if(v?.kind!=='ship'||v.body!=='haven'||!v.links.includes('home')||v.crew.length||!w.assets.home?.ground||!w.assets.home.links.includes(p.asset))fail('COVER','Require a reported empty carrier berthed at Haven home')
  if(s.policies.some(t=>t.asset===p.asset&&t.end>w.now))fail('COVER','Existing coverage on this serial')
  const cost=premium(w,p),deductible=Math.ceil(p.limit/5)
  if(cost>available(w)||funds(w,'underwriter')<p.limit)fail('CREDIT','Insufficient premium or underwriting capacity')
  const id=uid(w,'policy'),end=tick(w.now+p.days*DAY)
  pledge(w,'underwriter',id,p.limit,`hull:${p.asset}`);post(w,'agency','underwriter',cost,'premium',id)
  const t:Policy={id,asset:p.asset,limit:p.limit,deductible,premium:cost,start:w.now,end,status:'active'}
  s.policies.push(t);return {...t}
}
function adjust(w:World,t:Policy){
  const a=asset(w,t.asset),home=w.assets.home
  // Observe at destruction only: a wreck rotating into view later cannot
  // become a fresh loss. A 20 m pad camera covers the terminal itself.
  const [u,v,z]=home.flight.r,[r,s,k]=a.flight.r
  if(a.status==='lost'&&a.flight.t===tick(w.epoch+w.now)&&w.now>t.start&&a.flight.body==='haven'&&!home.power.outage&&home.status==='operational'&&
    (u*(r-u)+v*(s-v)+z*(k-z)>=0||Math.hypot(r-u,s-v,k-z)<=20)){
    t.event=`loss:${a.id}`;t.lossAt=w.now;t.status=a.ship.lost.length?'excluded':'claimable'
    log(w,'loss_witness',{policy:t.id,event:t.event,classification:t.status})
    if(t.status==='excluded')release(w,t.id)
  }else if(w.now>=t.end){t.status='expired';release(w,t.id)}
}
function claim(w:World,id:string){
  const s=state(w),t=s.policies.find(p=>p.id===id)
  if(!t||!t.event||t.status!=='claimable'||s.paidLosses[t.event])fail('CLAIM','No unpaid certified loss on this policy')
  const n=t.limit-t.deductible
  release(w,id);transfer(w,'underwriter','agency',n,'claim',t.event)
  s.paidLosses[t.event]=n;t.paid=n;t.status='settled';return {...t}
}
export function limit(w:World){
  const s=state(w);let next=s.nextBill
  for(const t of s.policies)if(t.status==='active')next=Math.min(next,t.end)
  return next
}
export function due(w:World){
  const s=state(w)
  for(const t of s.policies)if(t.status==='active')adjust(w,t)
  if(s.nextBill>w.now)return
  const bill=s.nextBill;s.nextBill+=DAY
  collect(w)
  const wages=payroll(w),ok=available(w)>=wages
  invoice(w,wages,`salaries:${bill}`,'employees','payroll');pay(w,ok&&!s.arrears.some(r=>r.kind==='payroll'))
  invoice(w,upkeep(w),`registry:${bill}`,'utilities','upkeep')
  if(s.debt){
    const d=s.debt
    invoice(w,d.interest,d.id,'bank','interest')
    if(d.maturity<=w.now){invoice(w,d.principal,d.id,'bank','principal');delete s.debt}
  }
}
export function cost(w:World,tool:string,p:Data){
  if(tool==='insure_carrier')return premium(w,p as z.infer<typeof coverSchema>)
  if(tool==='draw_credit')return Number(p.amount)+Math.ceil(Number(p.amount)/1000)*Number(p.days)
  if(tool==='repay_credit')return state(w).debt?.principal??0
  return 0
}
export function summary(w:World){return balances(w)}
export function report(w:World){const s=state(w);return {...balances(w),...statement(w),accounts:s.accounts,opening:allocation,postings:s.postings.length}}
export const tools:Tool[]=[
  tool('finance_report','Agency balances now; expenses by accrual and earned acceptance in (from,until]. Registry 2/asset/day, wages 10/employee/day. Escrow is unavailable.',
    z.strictObject({from:z.number().nonnegative().optional(),until:z.number().nonnegative().optional()}),['planner','logistics','infrastructure','fleet','safety'],(w,_,p)=>{
      if((p.until??w.now)>w.now||(p.from??-1)>(p.until??w.now))fail('TIME','Use an elapsed accounting interval')
      return {...balances(w),...statement(w,p.from,p.until)}
    },{read:true}),
  tool('query_ledger','Agency postings, exposure changes, unpaid bills or loss certificates; oldest first. Positive changes encumber cash.',
    z.strictObject({...pageFields,section:z.enum(['postings','escrow','arrears','insurance'])}),['planner','logistics','safety'],(w,_,p)=>{
      const s=state(w)
      if(p.section==='escrow')return page(s.changes,p)
      if(p.section==='arrears')return page(s.arrears,p)
      if(p.section==='insurance')return page(s.policies,p)
      return page(s.postings.filter(r=>r.from==='agency'||r.to==='agency'),p)
    },{read:true}),
  tool('draw_credit','One loan, 0.1% principal rounded up each day-end through maturity; existing obligations consume the credit line.',loanSchema,['planner'],(w,_,p)=>borrow(w,p),{review:true}),
  tool('repay_credit','Repay outstanding principal early; accrued charges are not reversed.',z.strictObject({}),['planner'],w=>{
    const s=state(w),d=s.debt
    if(!d||available(w)<d.principal)fail('CREDIT','No repayable loan or insufficient free cash')
    post(w,'agency','bank',d.principal,'principal',d.id);delete s.debt;return {repaid:d.principal}
  }),
  tool('insure_carrier','Stated-value hull only: prior home berth, uncrewed total loss above powered Haven home horizon in (start,end], 20% deductible. Premium ceil(limit × (5% + days × 0.1% + negative reputation points × 1%)).',coverSchema,['planner','fleet'],(w,_,p)=>insure(w,p)),
  tool('claim_loss','Redeem an unpaid witnessed physical loss once; no replacement material.',z.strictObject({policy:name}),['planner','fleet'],(w,_,p)=>claim(w,p.policy)),
]
