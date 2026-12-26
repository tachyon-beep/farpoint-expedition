import { z } from 'zod'
import { DAY, LIMIT, asset, emit, fail, name, tick, tool, uid, type Asset, type Data, type Tool, type World } from '../endurance/core.ts'
import { catalog, put, release, reserve, room, take } from '../endurance/custody.ts'
import { service } from '../endurance/industry.ts'
import { page, pageFields, record, x } from './core.ts'
import { funds, pledge, release as unpledge, transfer, type Party, collect } from './finance.ts'

const products={filter:{reference:10,base:90},fuel:{reference:100,base:4},metal:{reference:100,base:6}} as const
type Product=keyof typeof products
const goods=Object.keys(products) as Product[]
const fee=1,capacity=100
interface Quote {product:Product;unit:string;reference:number;base:number;floor:number;ceiling:number;price:number;unmet:number;stock:number;at:number;validUntil:number}
interface Title {claim:string;owner:Party;product:Product;at:number}
interface Order {id:string;side:'bid'|'ask';owner:Party;product:Product;amount:number;left:number;price:number;expires:number;at:number;rank:number;claim?:string;escrow?:string}
interface Wallet {id:string;asset:string;amount:number;used:boolean}
interface Fill {asset:string;bid:string;ask:string;buyer:Party;seller:Party;at:number;amount:number;price:number;product:Product}
interface Book {asset:string;rank:number;quotes:Record<Product,Quote>;orders:Order[];titles:Title[];next:number;round:number;fills:Fill[];receipts:Record<string,Quote>}
interface Payment {from:Party;to:Party;amount:number;fee:number;reason:string;id:string;release?:string}
export interface Exchange {
  books:Record<string,Book>;wallets:Record<string,Wallet>;pending:Record<string,Payment>;confirmed:Fill[]
  quarry:{oreKg:number;powerWh:number;tailingsKg:number;crew:number;completion?:number;output:number};decisions:Data[]
}
export function exchange():Exchange {
  return {books:{},wallets:{},pending:{},confirmed:[],quarry:{oreKg:900,powerWh:45000,tailingsKg:0,crew:2,output:0},decisions:[]}
}
function quote(w:World,product:Product,unmet:number,validUntil:number,stock:number):Quote {
  // Only free exchange float is for sale. Awarded title and a customer's
  // unlisted emergency stock are not supply, even within the same tank.
  const {reference,base}=products[product],floor=Math.ceil(base/2),ceiling=base*3
  const price=Math.max(floor,Math.min(ceiling,Math.round(base*(1+(reference-stock+unmet)/(2*reference)))))
  return {product,unit:catalog[product].unit,reference,base,floor,ceiling,price,stock,unmet,at:w.now,validUntil}
}
export function open(w:World,a:Asset){
  const ex=x(w).market.exchange
  if(ex.books[a.id]||a.kind==='ship'||a.status!=='operational'||!a.modules.includes('warehouse'))fail('MARKET','Need a new operational warehouse market')
  const next=(Math.floor(w.now/DAY)+1)*DAY
  const endowment=a.id==='home'&&room(a,'filter')>=10?10:0
  const quotes=Object.fromEntries(goods.map(p=>[p,quote(w,p,0,next,p==='filter'?endowment:0)])) as Record<Product,Quote>
  const b:Book={asset:a.id,quotes,next,rank:0,round:0,orders:[],titles:[],fills:[],receipts:{...quotes}}
  ex.books[a.id]=b
  if(endowment){
    put(w,a,'filter',endowment,'Haven consortium opening endowment')
    const claim=reserve(w,a,'filter',endowment,LIMIT+1,'market:miner')
    b.titles.push({owner:'miner',product:'filter',claim,at:w.now})
    list(w,a,b)
  }
  return {asset:b.asset,next}
}
function place(w:World,b:Book,owner:Party,p:Omit<Order,'id'|'rank'|'owner'|'left'|'at'>){
  const a=asset(w,b.asset),q=b.quotes[p.product]
  if(p.price<q.floor||p.price>q.ceiling||p.expires<=b.next)fail('TERMS','Use a price within bounds and expiry strictly after the next auction')
  if(b.orders.length>=128)fail('CAPACITY','Book full')
  const rank=b.rank+1,id=`trade-${rank}`,o:Order={...p,id,owner,at:w.now,rank,left:p.amount}
  if(p.side==='ask')o.claim??=reserve(w,a,p.product,p.amount,LIMIT+1,'market:'+owner)
  else if(!p.escrow){
    o.escrow=uid(w,'escrow');pledge(w,owner,o.escrow,p.amount*(p.price+fee),`${b.asset}:${id}`)
  }
  b.rank=rank;b.orders.push(o);return {id:o.id,rank:o.rank,amount:o.amount,at:o.at,expires:o.expires}
}
// A warehouse receipt changes rights over stock already in the same tank.
// The custody ledger never transports or re-mints a lot on a title transfer.
function convey(w:World,a:Asset,b:Book,ask:Order,bid:Order,n:number){
  release(w,a,ask.claim!)
  ask.left-=n;bid.left-=n
  if(ask.left)ask.claim=reserve(w,a,ask.product,ask.left,LIMIT+1,'market:'+ask.owner)
  if(bid.owner!=='agency'){
    const claim=reserve(w,a,ask.product,n,LIMIT+1,'market:'+bid.owner)
    b.titles.push({claim,owner:bid.owner,product:ask.product,at:w.now})
  }
  const fill={asset:a.id,at:w.now,bid:bid.id,ask:ask.id,buyer:bid.owner,seller:ask.owner,product:ask.product,amount:n,price:ask.price}
  b.fills.push(fill)
  record(w,'title_transfer',{...fill},a.id)
  const payment:Payment={id:uid(w,'fill'),from:bid.owner,to:ask.owner,amount:n*ask.price,fee:n*fee,reason:`${a.id}:${bid.id}/${ask.id}`}
  // Bids are collateralized at the limit, not the clearing price. Agency
  // balance changes wait for signed fills, including price improvement.
  if(bid.owner==='agency')payment.release=bid.escrow
  else {
    unpledge(w,bid.escrow!,n*(bid.price+fee))
    transfer(w,bid.owner,'trust',payment.amount+payment.fee,'goods',payment.reason)
    payment.from='trust'
  }
  notify(w,a,payment,{fill,bound:n*(bid.price+fee)})
}
function notify(w:World,a:Asset,payment:Payment,details:Data){
  x(w).market.exchange.pending[payment.id]=payment
  const notice={payment:payment.id,...details}
  emit(w,a.id,'trade_receipt',notice)
  if(a.ground)settle(w,notice)
}
export function settle(w:World,data:Data){
  const ex=x(w).market.exchange,id=String(data.payment),p=ex.pending[id]
  if(!p)return
  if(p.release)unpledge(w,p.release,Number(data.bound))
  if(p.amount){
    transfer(w,p.from,p.to,p.amount,'goods',p.reason)
    transfer(w,p.from,'exchange',p.fee,'fee',p.reason)
    ex.confirmed.push(data.fill as Fill)
  }
  if(p.release)collect(w)
  delete ex.pending[id]
}
function close(w:World,b:Book,o:Order){
  const a=asset(w,b.asset)
  if(o.side==='bid'){
    if(o.left){
      const bound=o.left*(o.price+fee)
      if(o.owner==='agency')notify(w,a,{from:'agency',to:'exchange',id:uid(w,'close'),amount:0,fee:0,reason:o.id,release:o.escrow},{bound,order:o.id})
      else unpledge(w,o.escrow!)
    }
  }else if(o.claim&&w.custody.claims[o.claim].state==='confirmed'){
    if(o.owner==='agency')release(w,a,o.claim)
    else b.titles.push({claim:o.claim,owner:o.owner,product:o.product,at:w.now})
  }
}
function list(w:World,a:Asset,b:Book){
  for(let i=b.titles.length-1;i>=0;i--){
    const t=b.titles[i],c=w.custody.claims[t.claim]
    if(c.state!=='confirmed'){b.titles.splice(i,1);continue}
    if(t.owner==='miner'&&b.orders.length<128){
      place(w,b,t.owner,{side:'ask',claim:c.id,product:t.product,amount:c.remaining,price:b.quotes[t.product].price,expires:b.next+4*DAY+1})
      b.titles.splice(i,1)
    }else if(t.owner!=='miner'&&t.at<w.now&&service(w,a,'warehouse')){
      take(w,a,t.product,c.remaining,'customer:'+t.owner,c.id);b.titles.splice(i,1)
    }
  }
}
function localDecisions(w:World,a:Asset,b:Book){
  const ex=x(w).market.exchange,q=ex.quarry
  // One terminal shift every five days. The offices use the last published
  // tape, not the current order flow, agency plans, or unreported free stock.
  if(a.id==='home'&&q.completion!==undefined&&w.now>=q.completion&&room(a,'filter')>=1){
    delete q.completion;q.tailingsKg++;q.output++
    put(w,a,'filter',1,'quarry '+q.output)
    const claim=reserve(w,a,'filter',1,LIMIT+1,'market:miner')
    b.titles.push({owner:'miner',product:'filter',at:w.now,claim})
  }
  if(b.round%5!==0)return
  const seen=b.receipts.filter
  if(a.id==='home'&&q.crew>=2&&q.completion===undefined&&q.oreKg>=3&&q.powerWh>=150&&funds(w,'miner')>=20&&
    (seen.unmet||seen.stock<seen.reference)){
    q.completion=w.now+DAY;q.oreKg-=3;q.powerWh-=150
    transfer(w,'miner','employees',20,'labor','consortium quarry')
    ex.decisions.push({at:w.now,office:'miner',observed:seen.at,action:'produce',units:1,completion:q.completion})
  }
  list(w,a,b)
  for(const owner of ['settlement','institute'] as const){
    const product=owner==='institute'?'filter':b.round%10?'fuel':'filter'
    const tape=b.receipts[product],amount=product==='filter'?2:10
    if(!tape||b.orders.length>=128)continue
    const price=Math.min(tape.ceiling,tape.price+(tape.unmet?1:0))
    if(funds(w,owner)<amount*(price+fee))continue
    place(w,b,owner,{side:'bid',product,amount,price,expires:b.next+1})
    ex.decisions.push({at:w.now,asset:a.id,office:owner,observed:tape.at,product,price,amount})
  }
}
function clear(w:World,b:Book){
  const a=asset(w,b.asset),trading=!x(w).isolated&&a.status==='operational'&&!a.suspended&&service(w,a,'warehouse')
  let capacityLeft=capacity
  if(trading)localDecisions(w,a,b)
  const asks:Order[]=[],bids:Order[]=[]
  for(const o of b.orders){
    if(o.expires<=w.now)continue
    if(o.side==='bid')bids.push(o)
    else {o.left=Math.min(o.left,Math.floor(w.custody.claims[o.claim!].remaining));if(o.left)asks.push(o)}
  }
  asks.sort((a,b)=>a.price-b.price||a.at-b.at||a.rank-b.rank)
  bids.sort((a,b)=>b.price-a.price||a.at-b.at||a.rank-b.rank)
  if(trading)for(const bid of bids)for(const ask of asks){
    if(!bid.left||!capacityLeft||ask.price>bid.price)break
    if(!ask.left||ask.product!==bid.product||ask.owner===bid.owner)continue
    const n=Math.min(ask.left,bid.left,capacityLeft)
    convey(w,a,b,ask,bid,n);capacityLeft-=n
  }
  b.next=w.now+DAY;b.round++
  for(const product of goods){
    let unmet=0,listed=0
    for(const o of bids)if(o.product===product)unmet+=o.left
    for(const o of asks)if(o.product===product)listed+=o.left
    b.quotes[product]=quote(w,product,unmet,b.next,listed)
  }
  let kept=0
  for(const o of b.orders){
    if(!o.left||o.expires<=w.now)close(w,b,o)
    else b.orders[kept++]=o
  }
  b.orders.length=kept
  if(trading)b.receipts={...b.quotes}
}
export function exchangeLimit(w:World){
  let next=Infinity
  const books=x(w).market.exchange.books
  for(const id in books){
    const b=books[id];next=Math.min(next,b.next)
    for(const o of b.orders)next=Math.min(next,o.expires)
  }
  return next
}
export function exchangeDue(w:World){
  const books=x(w).market.exchange.books
  for(const id in books){
    const b=books[id]
    if(w.now>=b.next)clear(w,b)
    else for(let i=b.orders.length-1;i>=0;i--){const o=b.orders[i];if(o.expires<=w.now){close(w,b,o);b.orders.splice(i,1)}}
  }
}
export function exchangeView(w:World,a:Asset){
  const b=x(w).market.exchange.books[a.id]
  return b?{at:w.now,next:b.next,quotes:{...b.quotes},orders:b.orders.filter(o=>o.owner==='agency').map(o=>({...o})),
    titles:b.titles.map(t=>({...t,quantity:w.custody.claims[t.claim].remaining}))}:{}
}
const schema=z.strictObject({asset:name,side:z.enum(['bid','ask']),product:z.enum(goods),amount:z.int().min(1).max(1000),price:z.int().positive().max(1000),
  expires:z.number().positive().max(LIMIT),wallet:name.optional()})
export const orderTools:Tool[]=[
  tool('open_market','Register a site or station warehouse at the next daily auction; no opening off-world inventory.',z.strictObject({asset:name}),['logistics'],(w,_,p)=>open(w,asset(w,p.asset)),{remote:'asset'}),
  tool('market_quotes','Last local quote tape and your orders. Credits per whole kg or piece; bids high first, asks low first, then elapsed placement and rank, pay ask + 1/unit. Title here only.',z.strictObject({asset:name}),['logistics','planner','infrastructure'],(w,who,p)=>{
    const scope=w.grants[who.grant].assets
    if(scope&&!scope.includes(p.asset))fail('ASSIGNMENT','Outside assigned markets')
    const frame=w.seen[p.asset],a=w.assets[p.asset]
    if(!frame)fail('ADDRESS','Unknown telemetry address')
    const view=a.ground?exchangeView(w,a):frame.market as Data
    return {asset:p.asset,...view,currency:'credits',fee,capacity,cadence:DAY,priceRule:'clamp(round(base*(1+(reference-stock+unmet)/(2*reference))),floor,ceiling)',receivedAt:a.ground?w.now:frame.receivedAt}
  },{read:true}),
  tool('market_wallet','Pre-fund one remote bid at exact (limit price + 1) × amount. No refund before signed fill, cancellation or expiry receipt.',z.strictObject({asset:name,amount:z.int().min(1).max(1001000)}),['logistics'],(w,_,p)=>{
    if(!w.seen[p.asset]||w.assets[p.asset].ground)fail('ADDRESS','Remote address required')
    const id=uid(w,'wallet');pledge(w,'agency',id,p.amount,`bid:${p.asset}`)
    x(w).market.exchange.wallets[id]={...p,id,used:false};return {wallet:id,...p}
  }),
  tool('market_order','Place a fully backed order. Remote bids require a wallet. Exclusive expiry after next auction; unmatched collateral held until expiry.',schema,['logistics'],(w,_,p)=>{
    const ex=x(w).market.exchange,b=ex.books[p.asset],a=asset(w,p.asset),wallet=p.wallet&&ex.wallets[p.wallet]
    if(!b||a.status!=='operational')fail('MARKET','No local market')
    if(!a.ground&&p.side==='bid'){
      if(!wallet||wallet.asset!==p.asset||wallet.used||wallet.amount!==(p.price+fee)*p.amount)fail('ESCROW','Need a matching funded unused wallet')
    }else if(p.wallet)fail('ESCROW','Wallet only for a remote bid')
    const result=place(w,b,'agency',{side:p.side,product:p.product,amount:p.amount,price:p.price,expires:tick(p.expires),escrow:p.wallet})
    if(wallet)wallet.used=true
    return result
  },{remote:'asset'}),
  tool('market_cancel','Cancel a local open order or return an unused wallet. Fills already executed stand.',z.strictObject({asset:name,id:name}),['logistics'],(w,_,p)=>{
    const ex=x(w).market.exchange,b=ex.books[p.asset],wallet=ex.wallets[p.id]
    if(wallet&&wallet.asset===p.asset&&!wallet.used){
      wallet.used=true;notify(w,asset(w,p.asset),{id:uid(w,'close'),from:'agency',to:'exchange',amount:0,fee:0,reason:p.id,release:p.id},{bound:wallet.amount})
    }else{
      const i=b?.orders.findIndex(o=>o.id===p.id&&o.owner==='agency')??-1
      if(i<0)fail('ORDER','No active order or unused wallet here')
      close(w,b,b.orders[i]);b.orders.splice(i,1)
    }
    return {cancelled:p.id}
  },{remote:'asset'}),
  tool('market_fills','Delivered exchange confirmations, not freight receipts.',z.strictObject({...pageFields,asset:name}),['logistics','planner'],(w,who,p)=>{
    const scope=w.grants[who.grant].assets
    if(scope&&!scope.includes(p.asset))fail('ASSIGNMENT','Outside assigned markets')
    return page(x(w).market.exchange.confirmed.filter(f=>f.asset===p.asset),p)
  },{read:true}),
]
