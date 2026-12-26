import { contact } from '../sim/operations.ts'
import { computerOnline, radioLink } from '../sim/plant.ts'
import type { Stored } from '../sim/program.ts'
import { log, type Agency, type Computer, type Order, type Payload, type ReceiptState } from './model.ts'
import { sense } from './sensors.ts'
import { shipOf } from './missions.ts'

export const eps=1e-7
export const terminal=(state:ReceiptState)=>['succeeded','rejected','expired','cancelled'].includes(state)
export const sequence=(a:Agency,id:string)=>a.orders[Number(id.slice(1))-1]
export const orderByTime=(x:Order,y:Order)=>y.priority-x.priority || Number(x.id.slice(1))-Number(y.id.slice(1))
// Binary transfer sizes, independent of the size of the JSON rendering. A
// telemetry frame has one quantized 32-bit channel and one status byte per key.
function bytes(data:Payload) {
  if(data.type==='frame') return 48+5*Object.keys(data.packet.frame).length
  if(data.type==='survey') return 16384
  return 24+Buffer.byteLength(JSON.stringify(data))
}
function pending(c:Computer) { return c.memory.reduce((sum,x)=>sum+bytes(x),0) }
export function buffer(a:Agency,c:Computer,data:Payload) {
  // Drop oldest expendable sample, never overwrite receipts for fresh data.
  const need=bytes(data)
  while(c.memory.length>=64 || pending(c)+need>65536) {
    const victim=c.memory.findIndex(x=>x.type==='frame')
    if(victim<0 && data.type==='frame') { c.dropped++;a.metrics.packetsLost++;return }
    c.memory.splice(Math.max(0,victim),1); c.dropped++;a.metrics.packetsLost++
  }
  c.memory.push(data)
}
export function acknowledge(a:Agency,o:Order,state:ReceiptState,detail:string,executed?:number) {
  o.phase=state
  if(terminal(state)) o.finished=a.now
  if(state==='rejected') a.metrics.failedCommands++
  buffer(a,a.computers[o.ship],{type:'ack',ack:{cmd:o.id,state,detail:detail.slice(0,220),executed,epoch:a.now,received:o.onboard}})
}
export function path(a:Agency,s:Stored) {
  const {link,latency}=contact(a.run,s.flight), r=radioLink(s)
  const landing=a.options.family==='landing', shadow=landing && a.now>=a.case.blackout!-eps && a.now<180-eps
  return {up:!!link && r.uplink && (!landing || a.now<30-eps),down:!!link && r.downlink && !shadow,
    link:link??'',delay:(latency??0)+a.case.backhaul,bps:r.bps,receiver:!!link && r.uplink && !shadow}
}
export function snapshot(a:Agency,s:Stored,linked:boolean) {
  const c=a.computers[s.ship.id]
  return sense(s,c.sensors,c.target?shipOf(a,c.target):undefined,linked)
}
export function sample(a:Agency,s:Stored) {
  const c=a.computers[s.ship.id]
  if(c.nextSample>a.now+eps) return
  c.nextSample=a.now+c.period
  if(!computerOnline(s)) return
  const radio=path(a,s)
  buffer(a,c,{type:'frame', packet:{ship:s.ship.id,frame:snapshot(a,s,radio.down),measuredAt:a.now,link:'',delay:0,bps:0,missed:0}})
}
function receive(a:Agency,ship:string,d:Payload) {
  if(d.type==='frame') {
    const packet={...d.packet,seq:++a.sampleSeq,receivedAt:a.now}
    a.archive.push(packet)
    if(a.archive.length>96) a.archive.shift()
  } else if(d.type==='ack') {
    const {cmd,state,detail,executed}=d.ack, o=sequence(a,cmd)
    // A late acquisition receipt cannot undo a terminal disposition.
    if(terminal(o.state) || (o.reportedAt??-1)>d.ack.epoch) return
    o.state=state; o.detail=detail; o.confirmed=a.now
    o.reportedAt=d.ack.epoch; o.reportedReceipt=d.ack.received
    if(executed!==undefined) o.executed=executed
    a.metrics.receiptCount++
    log(a,'receipt',`${state}: ${detail}`,{ship,command:cmd,actor:o.actor,role:o.role})
  } else if(d.type==='survey') {
    if(!a.surveys.includes(d.record)) a.surveys.push(d.record)
    shipOf(a,ship).power.downlinked.push(d.record)
    log(a,'science',`Survey ${a.surveys.length} received`,{ship})
  }
}
export function deliveries(a:Agency) {
  for(let i=0;i<a.wire.length;) {
    const w=a.wire[i]
    if(w.arrival>a.now+eps) {i++;continue}
    receive(a,w.ship,w.data); a.wire.splice(i,1)
  }
}
export function completeTransfers(a:Agency,s:Stored) {
  const c=a.computers[s.ship.id]
  if(c.tx && c.tx.end<=a.now+eps) {
    const tx=c.tx; delete c.tx
    if(path(a,s).down) {
      a.metrics.downlinkBytes+=bytes(tx.data)
      a.wire.push({ship:s.ship.id,data:tx.data,arrival:tx.arrival})
    } else buffer(a,c,tx.data)
  }
  if(c.rx) {
    const o=sequence(a,c.rx)
    if(o.transferEnd!<=a.now+eps) delete c.rx
  }
}
export function uplinks(a:Agency) {
  for(const o of a.orders) {
    if(terminal(o.phase)||o.phase==='executing') continue
    if((o.phase==='queued' || o.phase==='proposed') && o.expires<=a.now+eps) {
      o.phase=o.state='expired';o.detail='Ground validity window closed';o.confirmed=a.now
      log(a,'expiry',o.detail,{ship:o.ship,command:o.id});continue
    }
    if(o.phase!=='sent' || o.arrival!>a.now+eps) continue
    const s=shipOf(a,o.ship)
    if(!path(a,s).receiver) {
      // No RF path at reception: no remote error or other truth side channel.
      o.phase='expired';o.finished=a.now;a.metrics.packetsLost++;continue
    }
    o.onboard=a.now
    if(o.expires<a.now-eps) acknowledge(a,o,'expired','Arrived after validity window')
    else if(o.at!==undefined && o.at<a.now-eps) acknowledge(a,o,'rejected','Missed scheduled epoch')
    else if(!computerOnline(s)) acknowledge(a,o,'rejected','Computer offline at receipt')
    else {
      o.due=o.at??a.now
      if(o.due>a.now+eps) acknowledge(a,o,'received','Stored for scheduled epoch')
      else o.phase='received'
    }
  }
}
export function transmit(a:Agency,s:Stored) {
  const id=s.ship.id,c=a.computers[id]
  const order=c.rx?undefined:a.orders.filter(o=>o.phase==='queued' && o.ship===id).sort(orderByTime)[0]
  if(!order && (c.tx||!c.memory.length)) return
  const r=path(a,s)
  if(r.up && order) {
    const count=32+Buffer.byteLength(JSON.stringify(order.action??order.program??order.cancel))
    const end=a.now+8*count/r.bps
    if(a.options.family!=='landing' || end<=30+eps) {
      order.transferEnd=end;order.arrival=end+r.delay;order.transmitted=a.now;order.phase=order.state='sent';c.rx=order.id
      a.metrics.uplinkBytes+=count
    }
  }
  if(!r.down || c.tx || !c.memory.length) return
  const ack=c.memory.findIndex(x=>x.type==='ack')
  const index=ack>=0?ack:c.memory.findIndex(x=>x.type==='survey')
  const data=c.memory[Math.max(0,index)]
  const wh=data.type==='survey'?4:bytes(data)*.000002
  if(s.power.charge<=wh) return
  c.memory.splice(Math.max(0,index),1)
  if(data.type==='frame') {
    Object.assign(data.packet,{link:a.case.mode==='scientific'?'tracking network':r.link,delay:r.delay,bps:r.bps,missed:c.dropped})
    c.dropped=0
  }
  const end=a.now+8*bytes(data)/r.bps
  c.tx={end,arrival:end+r.delay,data}
  s.power.charge-=wh
}
