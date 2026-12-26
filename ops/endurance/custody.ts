import { z } from 'zod'
import { asset, emit, fail, name, stat, tick, tool, uid, type Access, type Amounts, type Asset, type Tool, type World } from './core.ts'
import { MG, catalog, kg, local, move, quantity, reconcile, room, validate, withdraw } from './custody-ledger.ts'
import { battery, duty, dutyLimit, factor } from './reliability.ts'

export { audit, cargo, catalog, delivered, hold, kg, local, peek, put, quantity, room, setup, stock, type Stock } from './custody-ledger.ts'
interface Claim {
  id:string;asset:string;resource:string;owner:string;amount:number;remaining:number;used:number;released:number;displaced:number
  at:number;expires:number;grant?:string;state:'confirmed'|'spent'|'released'|'expired'|'displaced'
}
interface Override {actor:string;grant:string;role:string;reason:string}
interface Transfer {
  id:string;asset:string;to:string;resource:string;amount:number;delivered:number;remaining:number;local:number;freshKg:number;originKg:number
  started:number;ended?:number;reason?:string;energyWh:number;workKg:number;state:'active'|'interrupted'|'complete'
  claim?:string;auto:boolean;owner?:string;reserveReceipt:boolean;resultClaim?:string;emergency?:Override
}
export interface Custody {
  claims:Record<string,Claim>;transfers:Record<string,Transfer>;active:string[];expiring:string[]
}
export function init():Custody {return {claims:{},transfers:{},active:[],expiring:[]}}

function request(r:string,n:number,zero=false) {
  validate(r,n,zero)
  if(Math.abs(Math.round(n*MG)/MG-n)>1e-10||(n>0&&n<1/MG)) fail('PRECISION','Use whole milligrams or whole items')
}
function committed(w:World,a:Asset,r:string) {
  let amount=0
  for(const id of a.stock.claims) {
    const c=w.custody.claims[id]
    if(c.resource===r&&c.expires>w.now) amount+=c.remaining
  }
  return amount
}
export function free(w:World,a:Asset,r:string):number {
  if(a.status!=='operational'||a.stock.lost) return 0
  return Math.max(0,quantity(a,r)-(a.stock.floors[r]??0)-committed(w,a,r))
}
export function setFloor(w:World,a:Asset,r:string,n:number) {
  request(r,n,true)
  const reserved=committed(w,a,r)
  if(reserved&&n+reserved>quantity(a,r)+1e-9) fail('COMMITTED','Protected floor would displace an existing reservation')
  if(n) a.stock.floors[r]=n
  else delete a.stock.floors[r]
  emit(w,a.id,'reserve_floor',{resource:r,amount:n})
}
export function reserve(w:World,a:Asset,r:string,n:number,expires:number,owner:string,grant?:string):string {
  request(r,n)
  if(!Number.isSafeInteger(Math.round(expires*MG))||tick(expires)<=w.now) fail('EXPIRY','Provide a finite future mission time on receipt')
  if(n>free(w,a,r)+1e-9) fail('STOCK','Insufficient free physical stock')
  const id=uid(w,'claim')
  const c:Claim={id,asset:a.id,resource:r,owner,grant,amount:n,remaining:n,used:0,released:0,displaced:0,at:w.now,expires:tick(expires),state:'confirmed'}
  w.custody.claims[id]=c;a.stock.claims.push(id);w.custody.expiring.push(id)
  emit(w,a.id,'reservation',{...c})
  return id
}
function claimAt(w:World,a:Asset,id:string,who?:Access) {
  const c=w.custody.claims[id]
  if(!c||c.asset!==a.id||c.state!=='confirmed') fail('CLAIM','No such outstanding local claim')
  if(w.x&&who&&c.owner.startsWith('market:'))fail('OWNER','Third-party market escrow')
  if(who&&c.owner!==who.actor&&who.role!=='director'&&who.role!=='solo') {
    const previous=c.grant?w.grants[c.grant]:undefined
    if(!previous||previous.role!==who.role||previous.until>w.now) fail('OWNER','Reservation belongs to another owner')
  }
  return c
}
function retire(w:World,a:Asset,c:Claim,state:Claim['state']) {
  c.state=state;c.released+=c.remaining;c.remaining=0
  a.stock.claims.splice(a.stock.claims.indexOf(c.id),1)
  w.custody.expiring.splice(w.custody.expiring.indexOf(c.id),1)
  emit(w,a.id,'reservation_closed',{...c})
}
export function release(w:World,a:Asset,id:string) {
  const c=claimAt(w,a,id), n=c.remaining
  retire(w,a,c,'released')
  if(a.stock.line&&w.custody.transfers[a.stock.line].claim===id) cancelTransfer(w,a.stock.line)
  return n
}
function spend(w:World,a:Asset,c:Claim,n:number) {
  c.used+=n;c.remaining=Math.max(0,c.amount-c.used-c.displaced)
  if(c.remaining<1e-9) retire(w,a,c,'spent')
}
// Crew survival, destruction and emergency draws cannot be blocked by a
// promise. Preserve older commitments first; never allocate a future arrival.
function impair(w:World,a:Asset,r:string,reason:string,emergency?:Override) {
  const ids=a.stock.claims
  let available=Math.max(0,quantity(a,r)-(a.stock.floors[r]??0))
  for(let i=0;i<ids.length;) {
    const c=w.custody.claims[ids[i]]
    if(c.resource!==r) {i++;continue}
    const loss=c.remaining-available
    available=Math.max(0,-loss)
    if(loss<=1e-9) {i++;continue}
    const first=!c.displaced
    c.displaced+=loss;c.remaining-=loss
    if(first||emergency) emit(w,a.id,'commitment_displaced',{claim:c.id,owner:c.owner,resource:r,amount:loss,remaining:c.remaining,reason,...emergency})
    if(c.remaining<1e-9) retire(w,a,c,'displaced')
    else i++
  }
}
export function take(w:World,a:Asset,r:string,n:number,sink:string,claim?:string,batch?:string):number {
  validate(r,n,true)
  if(!n) return 0
  if(!sink) fail('SINK','A physical sink is required')
  const c=claim?claimAt(w,a,claim):undefined, mandatory=sink==='life'
  const available=c?c.remaining:mandatory?quantity(a,r):free(w,a,r)
  if(c&&(c.resource!==r||c.expires<=w.now)) fail('CLAIM','Incompatible or expired reservation')
  if(!available||n>available+1e-9) fail('STOCK','Insufficient compatible stock')
  const share=withdraw(w,a,r,Math.min(n,available),sink,batch)
  if(c) spend(w,a,c,n)
  if(mandatory&&a.stock.claims.length) impair(w,a,r,'life')
  return share
}
export function sync(w:World,a:Asset) {
  if(!reconcile(w,a)||!a.stock.claims.length) return
  const checked=new Set<string>()
  for(const id of a.stock.claims) checked.add(w.custody.claims[id].resource)
  for(const r of checked) impair(w,a,r,a.stock.lost?'loss':'physical use')
}
/** The classic jet and ion kernels read the active stage. Present only the
 * correct feed for the duration of the kernel, preserving total inertia and
 * restoring the real chemical stage even if an actuator rejects a command. */
export function auxiliary<T>(w:World,a:Asset,r:'rcs'|'electric',run:()=>T):T {
  const f=a.flight, stage=f.stages[0], rig=f.rig!, available=Math.min(stage?.capacity??0,free(w,a,r))
  if(!stage||!available) fail('FEED','No usable '+r+' feed')
  const chemical=stage.fuel
  stage.fuel=available;rig.cargo+=chemical-available
  try {return run()}
  finally {
    const used=available-stage.fuel
    stage.fuel=chemical;rig.cargo-=chemical-available
    if(used>0) take(w,a,r,used,r+' exhaust')
  }
}

const whPerKg=.1
function link(w:World,a:Asset,b:Asset,r:string) {
  if(a===b||!a.links.includes(b.id)||!b.links.includes(a.id)) return 'No direct physical connection'
  for(const end of [a,b]) {
    if(end.status!=='operational'||end.suspended||end.stock.lost) return 'Inactive custodian'
    if(!end.modules.includes('port')||!factor(w,end,'port')||!factor(w,end,'seal')) return 'No working transfer port'
    if(end.power.outage||end.power.charge<=0) return 'Transfer bus unpowered'
    if((r==='fuel'||r==='electric'||r==='rcs')&&!end.flight.plant!.feedOpen) return 'Isolated propellant manifold'
    if((r==='water'||r==='oxygen'||r==='co2')&&!end.flight.plant!.bus.life) return 'Life support circuit isolated'
  }
  if(catalog[r].interface!=='cargo'&&a.kind!=='ship'&&(!a.modules.includes('pump')||!factor(w,a,'pump'))) return 'No working source pump'
}
function requireLine(w:World,a:Asset,b:Asset,r:string,n:number,claim?:string) {
  request(r,n)
  const reason=link(w,a,b,r)
  if(reason) fail('LINK',reason)
  if(a.stock.line||b.stock.line) fail('BUSY','An endpoint already has an active line')
  if(claim) {
    const c=claimAt(w,a,claim)
    if(c.resource!==r||c.expires<=w.now) fail('CLAIM','Expired or incompatible reservation')
  }
}
function discharge(w:World,a:Asset,wh:number) {
  a.power.charge=Math.max(0,a.power.charge-wh);battery(w,a,wh)
  if(!a.power.charge) {a.power.outage=true;a.power.brownouts++}
  stat(w,'transferWh',wh)
}
function dispatch(w:World,a:Asset,b:Asset,r:string,n:number,c?:Claim,override?:Override) {
  const before=quantity(a,r), floor=a.stock.floors[r]??0
  const fraction=move(w,a,b,r,n)
  if(c) spend(w,a,c,n)
  if(override) {
    impair(w,a,r,override.reason,override)
    const floorDraw=Math.min(before,floor)-Math.min(quantity(a,r),floor)
    if(floorDraw>0) stat(w,'floorDrawKg',floorDraw*kg(r))
  }
  return fraction
}
function fit(r:string,n:number) {
  const scale=catalog[r].unit==='kg'?MG:1
  return Math.floor(n*scale+1e-7)/scale
}
/** Settlement primitive for callers that have already elapsed their line
 * interval. MCP and transport use startTransfer to schedule that interval. */
export function transfer(w:World,a:Asset,b:Asset,r:string,n:number,claim?:string):number {
  requireLine(w,a,b,r,n,claim)
  const c=claim?w.custody.claims[claim]:undefined
  const amount=fit(r,Math.min(n,c?c.remaining:free(w,a,r),room(b,r),a.power.charge/(kg(r)*whPerKg)))
  if(!amount) return 0
  const local=dispatch(w,a,b,r,amount,c)*amount*kg(r)
  discharge(w,a,amount*kg(r)*whPerKg)
  emit(w,a.id,'transfer',{to:b.id,resource:r,amount,local,claim})
  return amount
}
export function startTransfer(w:World,a:Asset,b:Asset,r:string,n:number,claim?:string,owner?:string,emergency?:Override,reserveReceipt=!!owner):string {
  requireLine(w,a,b,r,n,claim)
  const available=emergency?quantity(a,r):claim?w.custody.claims[claim].remaining:free(w,a,r)
  if(n>available+1e-9) fail('STOCK','Insufficient transferable stock')
  if(n>room(b,r)+1e-9) fail('CAPACITY','Receiving store cannot fit the full transfer')
  const id=uid(w,'line'),auto=!claim&&!emergency
  if(auto) claim=reserve(w,a,r,n,w.horizon+1,owner??id)
  const x:Transfer={id,asset:a.id,to:b.id,resource:r,amount:n,delivered:0,remaining:n,local:0,freshKg:0,originKg:0,started:w.now,energyWh:0,workKg:0,
    state:'active',auto,claim,owner,emergency,reserveReceipt}
  w.custody.transfers[id]=x;w.custody.active.push(id)
  a.stock.line=b.stock.line=id;b.stock.incoming={resource:r,amount:n}
  emit(w,a.id,'transfer_started',{id,to:b.id,resource:r,amount:n,claim,owner,...emergency})
  return id
}
function finish(w:World,x:Transfer,reason?:string) {
  const a=asset(w,x.asset), b=asset(w,x.to)
  delete a.stock.line;delete b.stock.line;delete b.stock.incoming
  x.ended=w.now;x.reason=reason;x.state=x.remaining?'interrupted':'complete'
  const c=x.claim&&w.custody.claims[x.claim]
  if(x.auto&&c&&c.state==='confirmed') retire(w,a,c,'released')
  w.custody.active.splice(w.custody.active.indexOf(x.id),1)
  if(x.emergency&&x.delivered) stat(w,'emergencies')
  emit(w,a.id,'transfer_settled',{...x})
  emit(w,b.id,'transfer_receipt',{id:x.id,from:x.asset,resource:x.resource,received:x.delivered,local:x.local,remaining:x.remaining})
}
export function cancelTransfer(w:World,id:string) {
  const x=w.custody.transfers[id]
  if(!x||x.state!=='active') fail('TRANSFER','No active transfer')
  finish(w,x,'cancelled')
}
function throughput(w:World,x:Transfer) {
  const a=w.assets[x.asset],b=w.assets[x.to]
  return Math.min(factor(w,a,'port'),factor(w,b,'port'),catalog[x.resource].interface==='cargo'?1:factor(w,a,'pump'))
}
function pump(w:World,x:Transfer,dt:number) {
  const a=asset(w,x.asset),b=asset(w,x.to),r=x.resource,unit=kg(r)
  const reason=link(w,a,b,r)
  if(reason) return finish(w,x,reason)
  const c=x.claim?w.custody.claims[x.claim]:undefined
  // One kg per second. Paid work on an uncompleted serialized item is
  // retained across ticks, but never credited as a fraction of an item.
  const rate=throughput(w,x), available=c?c.remaining:quantity(a,r)
  if(!rate||!available) return finish(w,x,'Supply or equipment unavailable')
  // Exact milligram clock at nominal kg/s: fractional calendar cuts must
  // not push a paid item into the following microsecond.
  const accumulated=x.workKg+dt*rate
  const work=Math.min(x.amount*unit,w.x&&rate===1?tick(accumulated):accumulated,(x.delivered+available)*unit)
  const target=work*whPerKg,wh=Math.min(a.power.charge,Math.max(0,target-x.energyWh))
  const paid=x.energyWh+wh>=target-1e-12?work:(x.energyWh+wh)/whPerKg
  const earned=Math.max(0,paid/unit-x.delivered)
  const amount=fit(r,Math.min(x.remaining,available,earned)+(w.x?1e-10:0))
  const first=!x.energyWh
  discharge(w,a,wh);x.energyWh+=wh;x.workKg=paid
  if(catalog[r].interface!=='cargo') duty(w,a,'pump',wh/(whPerKg*rate),amount*unit,first)
  if(amount) {
    const accepted=b.stock.received.kg,lot=a.stock.lots[r],original=lot.origins[a.id]?.fresh??0
    x.local+=dispatch(w,a,b,r,amount,c,x.emergency)*amount*unit
    x.freshKg+=b.stock.received.kg-accepted
    x.originKg+=(original-(lot.origins[a.id]?.fresh??0))/MG
    x.delivered=Math.round((x.delivered+amount)*MG)/MG
    x.remaining=Math.round((x.amount-x.delivered)*MG)/MG
    b.stock.incoming!.amount=x.remaining
    if(x.reserveReceipt&&x.owner) {
      const existing=x.resultClaim&&w.custody.claims[x.resultClaim]
      if(existing&&existing.state==='confirmed') {existing.amount+=amount;existing.remaining+=amount}
      else if(amount<=free(w,b,r)+1e-9) x.resultClaim=reserve(w,b,r,amount,w.horizon+1,x.owner)
      else return finish(w,x,'Receipt used by protected floor')
    }
  }
  if(!x.remaining) return finish(w,x)
  if(!a.power.charge||x.energyWh+1e-10<target) return finish(w,x,'Power exhausted')
  if(c&&(!c.remaining||c.expires<=w.now)) return finish(w,x,'Reservation exhausted or expired')
  if(available-amount<1/MG-1e-10&&w.x||!w.x&&available<amount+1/MG||work>=x.amount*unit) finish(w,x,'Supply interrupted')
}
export function limit(w:World) {
  let next=Infinity
  for(const id of w.custody.expiring) {
    const expires=w.custody.claims[id].expires
    if(expires>w.now) next=Math.min(next,expires)
  }
  for(const id of w.custody.active) {
    const x=w.custody.transfers[id], a=asset(w,x.asset), unit=kg(x.resource)
    const target=catalog[x.resource].unit==='each'?x.delivered+1:x.amount
    const rate=throughput(w,x)
    if(rate) {
      const duration=Math.min(target*unit-x.workKg,a.power.charge/whPerKg)/rate
      const micros=w.x&&rate===1?Math.round(duration*MG):Math.ceil(duration*MG)
      next=Math.min(next,tick(w.now+Math.max(1,micros)/MG))
      if(catalog[x.resource].interface!=='cargo') next=Math.min(next,tick(w.now+dutyLimit(w,a,'pump',rate)))
    }
  }
  return next
}
export function advance(w:World,dt:number) {
  for(const id in w.assets) {
    const a=w.assets[id]
    if(a.kind==='ship'||a.status==='lost'||a.flight.status==='destroyed') sync(w,a)
  }
  for(let i=w.custody.active.length-1;i>=0;i--) pump(w,w.custody.transfers[w.custody.active[i]],dt)
}
export function due(w:World) {
  for(let i=w.custody.expiring.length-1;i>=0;i--) {
    const c=w.custody.claims[w.custody.expiring[i]]
    if(c.expires<=w.now) retire(w,asset(w,c.asset),c,'expired')
  }
  for(let i=w.custody.active.length-1;i>=0;i--) {
    const x=w.custody.transfers[w.custody.active[i]], reason=link(w,asset(w,x.asset),asset(w,x.to),x.resource)
    if(reason||x.claim&&w.custody.claims[x.claim].state!=='confirmed') finish(w,x,reason??'Reservation unavailable')
  }
}

export function snapshot(w:World,a:Asset) {
  const inventory:Amounts={},reserved:Amounts={},available:Amounts={},origin:Amounts={},space:Amounts={}
  const s=a.stock,x=s.line?w.custody.transfers[s.line]:undefined
  for(const r in catalog) {
    const n=quantity(a,r)
    if(n||s.lots[r]||s.floors[r]||r==='fuel'||r==='food'||r==='oxygen'||r==='water') {
      inventory[r]=n;available[r]=free(w,a,r);reserved[r]=committed(w,a,r);origin[r]=local(a,r)
    }
    space[r]=room(a,r)
  }
  const claims=s.claims.slice(0,32).map(id=>({...w.custody.claims[id]}))
  return {inventory,reserved,free:available,floors:{...s.floors},custody:{space,local:origin,claims,omitted:s.claims.length-claims.length,
    capacityKg:s.capacity,heldKg:s.held,encumberedKg:s.encumbered,
    line:x?{id:x.id,from:x.asset,to:x.to,resource:x.resource,delivered:x.delivered,outstanding:x.remaining}:null}}
}
const units={bulk:'kg',eachKg:Object.fromEntries(Object.entries(catalog).filter(([,m])=>m.unit==='each').map(([r,m])=>[r,m.kg]))}
const goods={asset:name,resource:name,amount:z.number().positive()},remote={remote:'asset'}
const transferSchema=z.strictObject({...goods,to:name,claim:name.optional()})
export const tools:Tool[]=[
  tool('query_inventory','Last delivered stock report for one asset. Bulk kg, whole items; projected arrivals are not free stock. Up to 32 claims and pending intents.',
    z.strictObject({asset:name,offset:z.int().nonnegative().optional()}),['logistics','fleet','infrastructure','engineering','safety','science','planner','dynamics'],(w,who,p)=>{
      const known=w.seen[p.asset],offset=p.offset??0
      const pending=[]
      let omitted=0,skipped=0
      for(const o of w.orders) if(o.auth.actor===who.actor&&(o.tool==='reserve_resources'||o.tool==='transfer_resources'||o.tool==='emergency_diversion')&&
        (o.asset===p.asset||o.args.to===p.asset)&&!['confirmed','cancelled','rejected','expired'].includes(o.state)) {
        if(skipped<offset) {skipped++;continue}
        if(pending.length<32) pending.push({id:o.id,tool:o.tool,args:o.args,state:o.state})
        else omitted++
      }
      if(!known) return {asset:p.asset,measuredAt:null,pending,omitted}
      return {asset:p.asset,units,measuredAt:known.measuredAt,receivedAt:known.receivedAt,age:w.now-known.measuredAt,
        inventory:known.inventory,reserved:known.reserved,free:known.free,floors:known.floors,custody:known.custody,pending,omitted}
    },{read:true}),
  tool('reserve_resources','Confirm a local hold on free kg or items until absolute mission second expires; not a transfer.',
    z.strictObject({...goods,expires:z.number().positive()}),['logistics'],(w,who,p)=>({
      claim:reserve(w,asset(w,p.asset),p.resource,p.amount,p.expires,who.actor,who.grant),expires:tick(p.expires)}),remote),
  tool('release_reservation','Release only unused stock from your confirmed local claim.',z.strictObject({asset:name,claim:name}),['logistics'],(w,who,p)=>{
    const a=asset(w,p.asset);claimAt(w,a,p.claim,who)
    return {claim:p.claim,released:release(w,a,p.claim)}
  },remote),
  tool('set_reserve_floor','Set the emergency floor in kg or items (0 to clear). Existing claims remain protected.',
    z.strictObject({...goods,amount:z.number().nonnegative()}),['logistics'],(w,_who,p)=>{
      setFloor(w,asset(w,p.asset),p.resource,p.amount);return {resource:p.resource,floor:p.amount}
    },{...remote,review:true}),
  tool('transfer_resources','Start a docked transfer to the receiver, kg or whole items; up to 1 kg/s and 0.1 source Wh/kg. Optional local claim.',
    transferSchema,['logistics'],(w,who,p)=>{
      const a=asset(w,p.asset);if(p.claim) claimAt(w,a,p.claim,who)
      return {transfer:startTransfer(w,a,asset(w,p.to),p.resource,p.amount,p.claim,who.actor,undefined,false),state:'active'}
    },remote),
  tool('cancel_transfer','Stop an active local line. Delivered stock stays at its receiver.',z.strictObject({asset:name,transfer:name}),['logistics'],(w,_who,p)=>{
    const x=w.custody.transfers[p.transfer]
    if(!x||x.asset!==p.asset) fail('TRANSFER','No such outbound line')
    cancelTransfer(w,x.id);return {transfer:x.id,delivered:x.delivered,remaining:x.remaining}
  },remote),
  tool('emergency_diversion','Divert linked stock, overriding commitments then floors only as kg or items move. Reason and displaced owners are recorded.',
    z.strictObject({...goods,to:name,reason:z.string().trim().min(1).max(300)}),['director'],(w,who,p)=>({
      transfer:startTransfer(w,asset(w,p.asset),asset(w,p.to),p.resource,p.amount,undefined,who.actor,{...who,reason:p.reason},false),state:'active'
    }),{...remote,review:true}),
  tool('discard_resources','Irreversibly expel uncommitted kg or items. Recorded as a disposal, not a delivery.',
    z.strictObject({...goods,reason:z.string().trim().min(1).max(300)}),['logistics'],(w,who,p)=>{
      request(p.resource,p.amount)
      const share=take(w,asset(w,p.asset),p.resource,p.amount,'disposal')
      emit(w,p.asset,'disposal',{...p,actor:who.actor,local:p.amount*share});return {discarded:p.amount}
    },{...remote,review:true}),
]
