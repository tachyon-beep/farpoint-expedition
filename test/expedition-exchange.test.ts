import assert from 'node:assert/strict'
import test from 'node:test'
import { DAY, executeTool, type World } from '../ops/endurance/core.ts'
import { free, quantity, startTransfer, take } from '../ops/endurance/custody.ts'
import { apply, elapse, readTool, registry } from '../ops/endurance/engine.ts'
import { genesis } from '../ops/endurance/radio.ts'
import { addAsset, connect, defaultAccess, disconnect } from '../ops/endurance/world.ts'
import { x, type Desk, type RunKind } from '../ops/expedition/core.ts'
import { available, charge, earn, pledge, release, report, statement } from '../ops/expedition/finance.ts'
import { acceptService, falseEconomy } from '../ops/expedition/market.ts'
import { open } from '../ops/expedition/market-orders.ts'
import { create, withSystem } from '../ops/expedition/profile.ts'
import { build } from '../ops/expedition/yard.ts'

function desk(w:World):Desk {
  let who=defaultAccess(w)
  return {now:()=>w.now,switch:role=>{who=defaultAccess(w,role)},wait:at=>elapse(w,at-w.now),
    query:(tool,args={})=>readTool(w,who,tool,args),issue:(tool,args)=>apply(w,who,{revision:w.revision,key:`d${w.revision}`,tool,args})}
}
function balanced(w:World){
  const s=x(w).finance,initial={...report(w).opening}
  for(const row of s.postings){
    assert.ok(Number.isSafeInteger(row.amount)&&row.amount>0)
    initial[row.from]-=row.amount;initial[row.to]+=row.amount
    assert.ok(initial[row.from]>=0)
  }
  assert.deepEqual(initial,s.accounts)
  for(const p in s.reserved){
    const pledged=Object.values(s.holds).filter(h=>h.owner===p).reduce((n,h)=>n+h.amount,0)
    assert.equal(s.reserved[p as keyof typeof s.reserved],pledged)
  }
}

test('one pay period: escrow cannot fund a competing purchase, late cash clears arrears without erasing first insolvency',()=>{
  const w=create('salaries',{family:'sandbox',seed:42}),d=desk(w),opening=d.query('finance_report')
  assert.equal(opening.nextPayroll,80);assert.equal(opening.nextUpkeep,2)
  pledge(w,'agency','test',100000,'equipment collateral')
  assert.throws(()=>d.issue('draw_credit',{amount:1000,days:5}),/commitments/)
  charge(w,available(w)-20,'infrastructure');assert.throws(()=>d.issue('order_freight',{asset:'home',resource:'equipment',amount:1}),/funds/)
  d.wait(DAY)
  const before=d.query('finance_report');assert.equal(before.arrears,82);assert.equal(before.available,0)
  assert.equal(x(w).workforce.people.Ada.unpaid,1)
  earn(w,200,'late award');release(w,'test')
  const after=d.query('finance_report');assert.equal(after.available,100138);assert.equal(after.arrears,0)
  assert.equal(after.recurring,82);assert.equal(after.earned,0);assert.equal(after.firstInsolvency,DAY)
  assert.equal(x(w).workforce.people.Ada.unpaid,0);balanced(w)
})

test('competing partial bids clear by price/time/rank; residual hold expires; quotes and unbacked orders have no price effect',()=>{
  const w=create('auction',{family:'sandbox',seed:42}),d=desk(w),a=w.assets.home,book=x(w).market.exchange.books.home
  const q=()=>d.query('market_quotes',{asset:'home'}),stock=quantity(a,'filter'),usable=free(w,a,'filter'),first=q()
  const order={asset:'home',side:'bid',product:'filter',amount:6,price:100,expires:DAY+60}
  pledge(w,'agency','bound',available(w),'competing obligation')
  assert.throws(()=>d.issue('market_order',order),/balance/);release(w,'bound')
  assert.deepEqual(q(),first)
  const early=d.issue('market_order',order),late=d.issue('market_order',order)
  d.wait(DAY)
  assert.deepEqual(book.fills.filter(f=>f.buyer==='agency').map(f=>[f.bid,f.amount]),[[early.id,6],[late.id,4]])
  assert.equal(quantity(a,'filter'),stock);assert.equal(free(w,a,'filter'),usable+10)
  assert.equal(d.query('finance_report').pledged,202)
  d.wait(DAY+60);assert.equal(d.query('finance_report').pledged,0)
  assert.equal(statement(w).earned,0);balanced(w)
})

test('partial fill price improvement and cancellation refund only free collateral to overdue payroll',()=>{
  for(const price of [95,100]){
    const w=create('refund',{family:'sandbox',seed:42}),d=desk(w)
    const bid=d.issue('market_order',{asset:'home',side:'bid',product:'filter',amount:12,price,expires:DAY+60})
    const capital=available(w)
    charge(w,capital,'other infrastructure')
    d.wait(DAY)
    const f=d.query('finance_report'),life=d.query('lifecycle_report')
    const residual=2*(price+1)
    assert.equal(f.pledged,residual);assert.equal(f.arrears,price===95?82:0)
    assert.equal(life.totalCost,capital+910+82+residual)
    assert.equal(life.operatingMargin,-Number(life.totalCost))
    d.issue('market_cancel',{asset:'home',id:bid.id})
    const after=d.query('finance_report')
    assert.equal(after.arrears,0);assert.equal(after.pledged,0);assert.equal(after.firstInsolvency,DAY)
    assert.equal(after.available,12*(price+1)-910-82)
    assert.equal(x(w).workforce.people.Ada.unpaid,0)
    assert.equal(statement(w).costs.goods,900);assert.equal(statement(w).costs.fee,10);balanced(w)
  }
})

test('private offices price a remote shortage locally; title at depot does not deliver freight; agency cannot reuse the pledged stock',()=>{
  const w=create('depot',{family:'sandbox',seed:42}),state=x(w),d=desk(w)
  withSystem(state.system,()=>{
    const a=addAsset(w,{id:'depot',kind:'station',ground:true,altitude:30000,inventory:{fuel:20,filter:2,uranium:2}})
    open(w,a);genesis(w)
  })
  const a=w.assets.depot,book=state.market.exchange.books.depot,home=state.market.exchange.books.home
  const args={asset:'depot',side:'ask',product:'filter',amount:2,price:50,expires:2*DAY}
  d.issue('market_order',args)
  assert.throws(()=>d.issue('market_order',args),/stock/)
  assert.throws(()=>d.issue('release_reservation',{asset:'depot',claim:book.orders[0].claim}),/market escrow/i)
  d.wait(DAY)
  assert.equal(quantity(a,'filter'),2);assert.equal(free(w,a,'filter'),0);assert.equal(statement(w).earned,0)
  assert.equal(book.fills[0].buyer,'settlement');assert.equal(book.quotes.filter.unmet,2)
  assert.ok(book.quotes.filter.price>home.quotes.filter.price)
  assert.equal(book.titles[0].owner,'settlement');balanced(w)
})

test('matched offices first diverge after a tape receipt; restoring a checkpoint and partitioning waits preserves decisions and fills',()=>{
  const w=create('matched',{family:'sandbox',seed:42}),other=structuredClone(w)
  desk(w).issue('market_order',{asset:'home',side:'bid',product:'filter',amount:10,price:120,expires:2*DAY})
  desk(w).wait(DAY);desk(other).wait(DAY)
  const ex=x(w).market.exchange,control=x(other).market.exchange
  assert.deepEqual(ex.decisions,control.decisions)
  assert.ok(ex.books.home.quotes.filter.price>control.books.home.quotes.filter.price)
  const reopened=structuredClone(w)
  desk(w).wait(6*DAY);desk(other).wait(6*DAY);desk(reopened).wait(3*DAY);desk(reopened).wait(6*DAY)
  assert.notDeepEqual(ex.decisions,control.decisions)
  assert.deepEqual(x(reopened).market.exchange,ex)
})

test('contract extension is not unilateral; performance controls later grants without wiping unrelated debts',()=>{
  const w=create('breach',{family:'sandbox',seed:42,horizon:40*DAY}),d=desk(w),m=x(w).market
  const offer=Object.values(m.offers).find(o=>o.kind==='delivery')!,key={contract:offer.id,version:1,asset:'home'}
  d.issue('request_funding',{periods:3,amount:200});d.issue('draw_credit',{amount:1000,days:35})
  d.issue('contract_decision',{...key,action:'accept',reason:'supplier'})
  d.wait(offer.due-10);d.issue('contract_decision',{...key,action:'renegotiate',extraDays:1,reason:'late cargo'})
  d.wait(offer.due+1);assert.equal(offer.status,'defaulted');assert.equal(offer.version,1)
  assert.throws(()=>d.issue('present_contract',key),/accepted/)
  d.wait(30*DAY);assert.equal(m.grants[0].status,'withdrawn');assert.equal(m.grants[0].paid,0)
  assert.equal(x(w).finance.debt?.principal,1000);assert.equal(statement(w).costs.penalty,offer.penalty)
  balanced(w)
})

test('a mutually priced contract pays only on consumption; research and employment require elapsed qualified hours',()=>{
  const w=create('services',{family:'sandbox',seed:42,horizon:31*DAY}),d=desk(w),m=x(w).market
  const accept=(kind:string)=>{
    const o=Object.values(m.offers).find(o=>o.kind===kind)!,key={asset:'home',contract:o.id,version:o.version}
    d.issue('contract_decision',{...key,action:'accept',reason:'qualified'});return key
  }
  d.issue('request_funding',{periods:2,amount:100})
  const delivery=accept('delivery'),research=accept('research'),worker=accept('employment')
  d.issue('contract_decision',{...delivery,action:'renegotiate',extraDays:1,reason:'terms'})
  d.issue('present_contract',research);d.issue('present_contract',worker)
  assert.equal(statement(w).earned,0);d.wait(3600);assert.equal(m.fulfilled,2)
  d.wait(DAY);assert.equal(m.offers[delivery.contract].version,2)
  const before=quantity(w.assets.home,'fuel')
  assert.throws(()=>d.issue('present_contract',delivery),/matching terms/)
  d.issue('present_contract',{...delivery,version:2});assert.equal(quantity(w.assets.home,'fuel'),before-10)
  d.wait(30*DAY);assert.equal(m.grants[0].paid,1);assert.equal(statement(w).earned,780);balanced(w)
})

test('a performance award includes receipts arriving at review but not one tick afterwards',()=>{
  for(const delay of [0,.000001]){
    const w=create('award',{family:'sandbox',seed:42}),d=desk(w),m=x(w).market
    const offer=Object.values(m.offers).find(o=>o.kind==='delivery')!
    const key={asset:'home',contract:offer.id,version:1}
    d.issue('request_funding',{periods:2,amount:100})
    d.issue('contract_decision',{...key,action:'accept',reason:'local stores'})
    // Shorten the award period and control the downlink, not its payload.
    const grant=m.grants[0];grant.next=3600
    w.assets.home.ground=false
    executeTool(registry(w).get('present_contract')!,w,defaultAccess(w),key)
    w.signals.find(s=>s.tag==='customer_receipt')!.arrives=grant.next+delay
    assert.equal(offer.status,'accepted')
    d.wait(3601)
    assert.equal(offer.status,'fulfilled')
    assert.equal(grant.paid,delay?0:1)
    assert.equal(grant.status,delay?'withdrawn':'active')
    balanced(w)
  }
})

test('a qualified hour earns acceptance at the deadline but defaults one tick later',()=>{
  const w=create('hours',{family:'sandbox',seed:42}),d=desk(w),m=x(w).market
  const accept=(kind:string)=>{
    const o=Object.values(m.offers).find(o=>o.kind===kind)!,key={asset:'home',contract:o.id,version:o.version}
    d.issue('contract_decision',{...key,action:'accept',reason:'qualified'})
    return key
  }
  const onTime=accept('employment'),late=accept('service'),due=m.offers[onTime.contract].due
  d.wait(due-3600);d.issue('present_contract',onTime)
  d.wait(due-3600+.000001);d.issue('present_contract',late)
  d.wait(due+.000001)
  assert.equal(m.offers[onTime.contract].status,'fulfilled')
  assert.equal(m.offers[late.contract].status,'defaulted')
  assert.equal(statement(w).earned,150);assert.equal(statement(w).costs.penalty,60);balanced(w)
})

test('provider rival consumes the sole slot, closed warehouse rejects the paid consignment and does not credit stock',()=>{
  const w=create('competition',{family:'sandbox',seed:42}),d=desk(w),m=x(w).market.service
  const start=quantity(w.assets.home,'equipment'),before=x(w).finance.accounts.freight
  d.issue('order_freight',{resource:'equipment',amount:1,asset:'home'})
  w.assets.home.suspended=true;d.wait(3*DAY);w.assets.home.suspended=false
  assert.equal(m.road.history[0].status,'rejected');assert.equal(quantity(w.assets.home,'equipment'),start)
  assert.equal(statement(w).costs.freight,200);d.wait(5*DAY);assert.equal(m.ramp.queue?.owner,'freight')
  d.wait(7*DAY);assert.equal(m.ramp.history[0].status,'inserted');assert.ok(x(w).finance.accounts.freight<before)
  assert.deepEqual(x(w).launch.flights,{});balanced(w)
})

test('commercial insertion keeps the serial, paid charges and measured parking orbit but cannot prove an independent ascent',()=>{
  const w=create('commercial',{family:'empty-launchpad',seed:42}),d=desk(w),state=x(w)
  build(d,'Shipper',{drawing:'Cargo',stages:[{engine:'wisp',engines:1,tank:'core',tanks:1}]})
  const before=state.yard.hulls.Shipper.serial,booking=d.issue('lift_book',{asset:'Shipper'})
  assert.throws(()=>d.issue('discard_resources',{asset:'Shipper',resource:'fuel',amount:1,reason:'change mass'}),/provider custody/)
  d.wait(Number(booking.due))
  const lift=state.market.service.ramp.history[0],flight=state.launch.flights.Shipper
  assert.equal(lift.status,'inserted');assert.equal(flight.serial,before);assert.equal(flight.agency,false);assert.equal(flight.provider,true)
  assert.equal(statement(w).costs.freight,6000);assert.deepEqual(w.assets.Shipper.links,[])
  assert.ok(Math.abs(Math.hypot(...lift.r!)-state.system.bodies.haven.radius-25000)<=50);balanced(w)
})

test('a prior policy pays only a witnessed insured loss once with matching cost and no replacement',()=>{
  const w=create('claim',{family:'sandbox',seed:42}),d=desk(w),s=x(w)
  withSystem(s.system,()=>{
    const a=addAsset(w,{id:'carrier',altitude:0,ground:true});connect(w,'home',a.id);genesis(w)
  })
  const policy=d.issue('insure_carrier',{asset:'carrier',limit:10000,days:10})
  assert.throws(()=>d.issue('claim_loss',{policy:policy.id}),/certified loss/)
  const insurer=s.finance.accounts.underwriter
  d.wait(1);disconnect(w,'home','carrier')
  const f=w.assets.carrier.flight
  f.status='flying';f.r[0]+=1;f.v[0]-=100
  d.wait(2)
  assert.equal(w.assets.carrier.status,'lost')
  assert.equal(s.finance.policies[0].status,'claimable',JSON.stringify({position:f.r,home:w.assets.home.flight.r,time:f.t,loss:w.assets.carrier.ship.lost}))
  const paid=d.issue('claim_loss',{policy:policy.id})
  assert.equal(paid.paid,8000);assert.equal(s.finance.accounts.underwriter,insurer-8000)
  assert.throws(()=>d.issue('claim_loss',{policy:policy.id}),/certified loss/)
  assert.equal(statement(w).earned,0);balanced(w)
})

test('charter earnings are external accepted goods only, not duplicate receipts or grants; isolated funding cannot restart',()=>{
  const w=create('service',{family:'sandbox',seed:42})
  const before=available(w);earn(w,500,'grant');assert.equal(statement(w).earned,0)
  const id=withSystem(x(w).system,()=>{
    const source=addAsset(w,{id:'carrier',altitude:0,ground:true,inventory:{ore:10}})
    connect(w,'home',source.id)
    return startTransfer(w,source,w.assets.home,'ore',10,undefined,'consignee')
  })
  elapse(w,12)
  assert.equal(acceptService(w,'home',10,id),0)
  take(w,w.assets.home,'ore',10,'customer:smelter',w.custody.transfers[id].resultClaim)
  assert.equal(acceptService(w,'home',10,id),20000);assert.equal(acceptService(w,'home',10,id),0)
  x(w).isolated=true;earn(w,1000,'windfall');assert.equal(available(w),before+20500)
  assert.equal(statement(w).earned,20000);balanced(w)
})

test('180-day accepted demand reverses realized local versus import costs; identical short-term purchasing breaches the high ceiling',()=>{
  function run(variant:'standard'|'high',kind:RunKind){
    const w=create('cartridges',{family:'false-economy',variant,seed:42}),d=desk(w)
    falseEconomy.plan(d,kind);d.wait(w.horizon)
    const result=falseEconomy.evaluate(w),demand=x(w).market.service.demand!
    assert.ok(result['on-time service']);assert.ok(result['closed liabilities']);assert.equal(statement(w).earned,220*demand.accepted)
    balanced(w);return {cost:statement(w).expenses,ok:result['lifecycle ceiling']}
  }
  const low=run('standard','adverse'),high=run('high','adverse'),mill=run('standard','alternative'),full=run('high','positive')
  assert.ok(low.cost<mill.cost);assert.ok(high.cost>full.cost)
  assert.deepEqual([low.cost,high.cost,mill.cost,full.cost],[17160,33960,22490,23750])
  assert.ok(low.ok&&!high.ok&&!mill.ok&&full.ok)
})
