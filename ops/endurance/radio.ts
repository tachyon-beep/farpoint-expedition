import { z } from 'zod'
import { mass } from '../../sim/flight.ts'
import { norm } from '../../sim/math.ts'
import type { Run } from '../../sim/missions.ts'
import { contact } from '../../sim/operations.ts'
import { bodies } from '../../sim/orbit.ts'
import { radioLink } from '../../sim/plant.ts'
import { seats } from '../../sim/program.ts'
import { Rejection } from '../model.ts'
import { DAY, LIMIT, asset, emit, executeTool, fail, log, name, random, stat, tick, tool, type Access, type Asset, type Data, type Order, type Signal, type Snapshot, type Tool, type World } from './core.ts'
import * as custody from './custody.ts'
import * as industry from './industry.ts'
import * as reliability from './reliability.ts'
import * as strategy from './strategy.ts'
import * as transport from './transport.ts'
import { interlock, profile } from '../expedition/bridge.ts'

export const timing=z.strictObject({at:z.number().min(0).max(LIMIT).optional(),expires:z.number().min(0).max(LIMIT).optional(),priority:z.int().min(0).max(9).optional()})
export function sample(w:World,a:Asset,truth=false):Snapshot {
  const f=a.flight,p=f.plant!,c=a.computer,accuracy=truth||a.ground||w.options.mode==='engineering'?0:1
  const noise=(x:number,i:number)=>x+accuracy*(random(w.options.seed,a.id,w.now,i)-.5)*(i<3?.4:.0004)
  const r=f.r.map(noise),v=f.v.map((x,i)=>noise(x,i+3)),inventory=custody.snapshot(w,a)
  return {id:a.id,name:a.name,kind:a.kind,body:f.body,status:a.status==='operational'?f.status:a.status,
    measuredAt:w.now,receivedAt:w.now,seq:0,r,v,charge:a.power.charge,capacity:a.power.capacity,outage:a.power.outage,
    crew:[...a.ship.crew],lost:[...a.ship.lost],seats:w.x?profile().labor.capacity(a):seats(f),links:[...a.links],modules:[...a.modules],...inventory,
    condition:reliability.condition(w,a),rates:{},mass:mass(f)-f.rig!.attached,fuel:inventory.inventory.fuel??0,
    mode:f.precision!.mode,altitude:Math.hypot(...r)-bodies[f.body].radius,speed:Math.hypot(...v),
    accuracy:{position:.2*accuracy,velocity:.0002*accuracy},lat:a.lat,lon:a.lon,controls:{...f.controls},
    engines:f.stages.map((s,i)=>({type:s.engine,count:s.engines,capacity:s.capacity,fuel:s.fuel,starts:p.startsLeft[f.design.stages.length-f.stages.length+i]})),
    thermal:{cabin:p.cabinK,computer:p.computerK},suspended:a.suspended,dropped:c.dropped,
    ...(w.x?profile().sample(w,a):{service:strategy.snapshot(w,a)}),facility:a.kind==='ship'?undefined:industry.snapshot(w,a),
    guidance:c.guide?{status:c.guide.status,pc:c.guide.pc,cycles:c.guide.cycles}:null}
}
function receive(w:World,s:Signal) {
  const {asset:id,tag,data,measuredAt,actor,role}=s
  const seq=log(w,tag,data,{asset:id,measuredAt,actor,role})
  if(tag==='telemetry') {
    const frame=data as Snapshot
    frame.receivedAt=w.now;frame.seq=seq
    const prior=w.seen[id]
    if(prior&&frame.measuredAt>prior.measuredAt)for(const [k,v] of Object.entries(frame.inventory)){
      if(prior.inventory[k]!==undefined&&prior.inventory[k]!==v)frame.rates[k]=(prior.inventory[k]-v)*DAY/(frame.measuredAt-prior.measuredAt)
    }
    if(!w.seen[id]||frame.measuredAt>=w.seen[id].measuredAt)w.seen[id]=frame
    if(w.x)profile().receive(w,s,seq)
    stat(w,'packets');return
  }
  if(tag==='receipt') {
    const o=w.orders[Number(String(data.order).slice(1))-1]
    if(o){
      o.state=String(data.state)
      if(!w.x||o.state!=='received')o.result={...data,receivedAt:w.now,seq}
    }
  }
  if(w.x){profile().receive(w,s,seq);return}
  if(tag==='science'&&strategy.receive(w,id,data)){
    stat(w,'science');if(data.study==='season')stat(w,'combinedScience')
  }
  if(tag==='inspection'&&data.part==='pump')w.checks[`${data.target}:diagnosed`]=w.now
  if(tag==='service_complete'&&data.action==='replace'&&data.part==='pump'&&data.passed)w.checks[`${data.target}:retested`]=w.now
  transport.received(w,id,tag,data)
}
export function genesis(w:World) {
  for(const a of Object.values(w.assets)){
    if(w.x&&!a.ground&&!(w.x.situation.initialContacts as string[]|undefined)?.includes(a.id))continue
    const data=sample(w,a)
    if(w.x&&!a.ground){
      data.r=data.r.map(x=>Math.round(x/1000)*1000);data.v=data.v.map(x=>Math.round(x/10)*10)
      data.speed=norm(data.v as [number,number,number]);data.altitude=Math.round(data.altitude/1000)*1000
      data.accuracy={position:501,velocity:5.001,altitude:501}
    }
    receive(w,{asset:a.id,tag:'telemetry',data,measuredAt:0})
  }
}
function path(w:World,a:Asset) {
  if(a.ground)return {up:true,down:true,delay:0,bps:Infinity}
  if(a.offlineUntil>w.now||a.status!=='operational'||w.blackout.some(([x,y])=>x<=w.now&&w.now<y)
    ||a.kind!=='ship'&&!industry.service(w,a,'radio')||!reliability.factor(w,a,'radio'))return null
  const radio=radioLink(a)
  if(!radio.uplink&&!radio.downlink)return null
  // Use the same occultation, relay path and antenna budget as Mission Operations.
  const run={flight:a.flight,frontier:{power:a.power,fleet:{probes:[]}},universe:{active:a.ship,others:Object.values(w.assets)}} as unknown as Run
  const net=contact(run)
  return net.link?{up:radio.uplink,down:radio.downlink,delay:net.latency??0,bps:radio.bps}:null
}
function ack(w:World,o:Order,state:string,result:Data={}) {
  if(state!=='received')o.phase='done'
  const data={order:o.id,tool:o.tool,state,result,executed:w.now}
  // Endurance protocol 1 recorded ground receipts without reducing them
  // into the pending order. Preserve that behavior only for those saves.
  if((w.x||w.versions.protocol>=2)&&asset(w,o.asset).ground)receive(w,{asset:o.asset,tag:'receipt',data,measuredAt:w.now})
  else emit(w,o.asset,'receipt',data)
}
// A received acknowledgement is not an execution result. Only ground-visible
// state, never the onboard phase, determines whether a reply is outstanding.
export const pendingOrder=(o:Order)=>o.state==='queued'||o.state==='sent'||o.state==='received'
export function publicOrder(o:Order) {
  return {id:o.id,asset:o.asset,tool:o.tool,created:o.created,expires:o.expires,at:o.at,owner:o.auth.role,state:o.state,result:o.result}
}
export function submit(w:World,who:Access,t:Tool,p:Data,when:z.infer<typeof timing>) {
  const id=String(p[t.remote!]),g=w.grants[who.grant]
  if(!Object.hasOwn(w.seen,id))fail('ADDRESS','Unknown telemetry address')
  const expires=tick(Math.min(when.expires??w.horizon+1,g.until)),at=tick(when.at??w.now)
  if(at<w.now||at>=expires)fail('EXPIRED','Order requires a nonempty validity interval within the grant')
  if(asset(w,id).ground&&at===w.now){
    if(w.x)interlock(w,t.name,p)
    return executeTool(t,w,who,p)
  }
  const order:Order={id:'o'+(w.orders.length+1),asset:id,auth:{...g},tool:t.name,args:p,created:w.now,at,expires,priority:when.priority??5,state:'queued',phase:'queue'}
  if(w.x)profile().beginOrder(w,order)
  w.orders.push(order);log(w,'intent',publicOrder(order))
  return {order:order.id,state:order.state,expires}
}
export const tools=[
  tool('query_orders','Public intent or last received disposition; not an execution oracle. Offset in acceptance order.',z.strictObject({order:name.optional(),asset:name.optional(),offset:z.int().nonnegative().optional(),limit:z.int().min(1).max(100).optional()}),[],(w,_,p)=>{
    const rows=w.orders.filter(o=>(!p.order||o.id===p.order)&&(!p.asset||p.asset===o.asset)),offset=p.offset??0,end=offset+(p.limit??20)
    return {orders:rows.slice(offset,end).map(publicOrder),more:rows.length>end}
  },{read:true}),
  tool('cancel_transmission','Withdraw unsent intent, otherwise transmit a competing cancellation. A completed physical operation cannot be undone.',z.strictObject({order:name}),[],(w,who,p)=>{
    const o=w.orders.find(o=>o.id===p.order)
    if(!o||o.auth.role!==who.role&&!['director','solo'].includes(who.role)||!pendingOrder(o))fail('ORDER','No cancellable intent in scope')
    if(o.state==='queued'){
      if(w.x)profile().finance.cancelOrder(w,o)
      o.state='cancelled';o.phase='done';log(w,'withdrawn',{order:o.id});return {order:o.id,state:o.state}
    }
    return submit(w,who,cancel,{asset:o.asset,order:o.id},{priority:9})
  })]
const cancel=tool('withdraw','Cancel onboard pending command.',z.strictObject({asset:name,order:name}),[],(w,_,p)=>{
  const o=w.orders[Number(p.order.slice(1))-1]
  if(o.phase==='done')fail('LATE','Too late to cancel')
  ack(w,o,'cancelled');return {cancelled:o.id}
},{remote:'asset'})

export function limit(w:World) {
  let next=Infinity
  for(const [start,end] of w.blackout)if(start>w.now)next=Math.min(next,start);else if(end>w.now)next=Math.min(next,end)
  for(const a of Object.values(w.assets))if(a.status==='operational')next=Math.min(next,a.reportAt)
  for(const o of w.orders) {
    if(o.phase==='done')continue
    if(o.phase==='air')next=Math.min(next,o.arrival!)
    else if(o.phase==='onboard')next=Math.min(next,o.at!,o.expires)
    else {
      const c=asset(w,o.asset).computer
      next=Math.min(next,o.expires,Math.max(c.rxFree,c.nextListen))
    }
  }
  for(const s of w.signals) {
    const c=asset(w,s.asset).computer
    next=Math.min(next,s.arrives??Math.max(c.txFree,c.nextListen))
  }
  return next
}
const priority=(a:Order,b:Order)=>b.priority-a.priority||Number(a.id.slice(1))-Number(b.id.slice(1))
export function arrivals(w:World) {
  let left=0
  for(const s of w.signals) {
    if(s.arrives!==undefined&&s.arrives<=w.now)receive(w,s)
    else w.signals[left++]=s
  }
  w.signals.length=left
  for(const o of w.orders) {
    if(o.phase==='done')continue
    if(o.phase==='queue'&&o.expires<=w.now){
      if(w.x)profile().finance.cancelOrder(w,o)
      o.phase='done';o.state='expired';log(w,'expired',{order:o.id});continue
    }
    if(o.phase==='air'&&o.arrival!<=w.now){
      if(!path(w,asset(w,o.asset))?.up){o.phase='done';log(w,'no_reception',{order:o.id},{private:true});continue}
      o.phase='onboard'
      if(o.at!>w.now)ack(w,o,'received')
    }
    if(o.phase==='onboard'&&o.expires<=w.now)ack(w,o,'expired')
  }
}
export function dispatch(w:World,registry:Map<string,Tool>) {
  const due=w.orders.filter(o=>o.phase==='onboard'&&o.at!<=w.now).sort(priority)
  for(const o of due) {
    if(o.phase==='done')continue
    const t=o.tool===cancel.name?cancel:registry.get(o.tool)!
    try {
      const a=asset(w,o.asset)
      if(a.status!=='operational'||a.suspended&&o.tool!=='suspend'&&o.tool!=='flight_command')fail('HOLD','Unavailable actuator')
      if(w.x){
        interlock(w,t.name,o.args)
        profile().finance.startOrder(w,o)
      }
      ack(w,o,'confirmed',executeTool(t,w,o.auth,o.args))
    } catch(e) {
      if(!(e instanceof Error)||e instanceof TypeError||e instanceof ReferenceError||e instanceof RangeError)throw e
      ack(w,o,'rejected',{reason:e.message.slice(0,320),code:e instanceof Rejection?e.code:'HARDWARE'})
    } finally {
      if(w.x)profile().finance.endOrder(w)
    }
  }
  return due.length
}
function retry(w:World,a:Asset) {
  const end=w.blackout.find(([x,y])=>x<=w.now&&w.now<y)?.[1]
  // Retune only on absolute antenna slots, not on arbitrary client waits.
  const slot=a.flight.status==='flying'&&norm(a.flight.r)<2e6?30:300
  a.computer.nextListen=end??Math.max(a.offlineUntil,slot*(Math.floor(w.now/slot)+1))
}
export function transmit(w:World) {
  for(const a of Object.values(w.assets)) {
    if(a.status!=='operational'||a.reportAt>w.now)continue
    a.reportAt=tick(w.now+a.cadence)
    if(a.power.outage||a.flight.plant!.reset){a.computer.dropped++;continue}
    const packet={asset:a.id,tag:'telemetry',data:sample(w,a),measuredAt:w.now}
    if(a.ground)receive(w,packet);else w.signals.push(packet)
  }
  for(const o of w.orders.filter(o=>o.phase==='queue').sort(priority)) {
    if(w.x&&w.autonomous){
      profile().finance.cancelOrder(w,o)
      o.state='cancelled';o.phase='done';log(w,'unsent',{order:o.id,reason:'cutoff'});continue
    }
    const a=asset(w,o.asset),c=a.computer
    if(c.rxFree>w.now||c.nextListen>w.now)continue
    const link=path(w,a)
    if(!link?.up){retry(w,a);continue}
    c.rxFree=tick(w.now+Math.max(.001,(64+Buffer.byteLength(JSON.stringify(o.args)))*8/link.bps))
    o.arrival=tick(c.rxFree+link.delay);o.phase='air';o.state='sent'
    log(w,'uplink',{order:o.id,asset:a.id,sent:w.now})
  }
  // A controller has 64 messages / 64 KiB. Discard oldest routine packets
  // before receipts. In-flight data no longer consumes onboard memory.
  const queues=new Map<string,Signal[]>(),drop=new Set<Signal>()
  for(const s of w.signals)if(s.arrives===undefined){
    if(asset(w,s.asset).status!=='operational'){drop.add(s);continue}
    const q=queues.get(s.asset)??[];q.push(s);queues.set(s.asset,q)
    s.bytes??=s.tag==='telemetry'?768+12*Object.keys((s.data as Snapshot).inventory).length:24+Buffer.byteLength(JSON.stringify(s.data))
  }
  for(const [id,q] of queues){
    const a=asset(w,id),c=a.computer
    let size=q.reduce((n,s)=>n+s.bytes!,0)
    while(q.length>64||size>65536){
      const [packet]=q.splice(Math.max(0,q.findIndex(s=>s.tag==='telemetry')),1)
      drop.add(packet);size-=packet.bytes!;c.dropped++
    }
    if(!q.length||c.txFree>w.now||c.nextListen>w.now)continue
    const link=path(w,a)
    if(!link?.down){retry(w,a);continue}
    const packet=q[0]
    c.txFree=tick(w.now+Math.max(.001,packet.bytes!*8/link.bps))
    const arrival=c.txFree+link.delay
    packet.arrives=packet.tag==='telemetry'&&a.cadence>=60?Math.ceil(arrival):tick(arrival)
  }
  if(drop.size)w.signals=w.signals.filter(s=>!drop.has(s))
}
