import { z } from 'zod'
import { balanceBerths } from '../../sim/assembly.ts'
import { maneuverBerth, relativeReadings, tickBerths, unberth } from '../../sim/berth.ts'
import { mass } from '../../sim/flight.ts'
import type { Run } from '../../sim/missions.ts'
import type { Stored } from '../../sim/program.ts'
import { properties } from '../../sim/rig.ts'
import { asset, emit, fail, name, tick, tool, type Asset, type World } from '../endurance/core.ts'
import { MG } from '../endurance/custody-ledger.ts'
import { factor } from '../endurance/reliability.ts'
import { connect, disconnect, linked } from '../endurance/world.ts'
import { record, x } from './core.ts'

// The rigid docking solver consumes Program manifests. Its cargo calculation
// predates the custody ledger; include loose and held mass in the temporary
// manifest only. Flight, attitude, thermal and contact state are live.
function member(a:Asset):Stored {
  const extra=a.stock.looseMg/MG+a.stock.held
  return extra?{ship:{...a.ship,ore:a.ship.ore+extra},power:a.power,flight:a.flight,samples:a.samples,sent:a.sent}:a
}
function assembly(w:World,a:Asset,b:Asset) {
  const endpoints=new Set([a,b]),links:[string,string][]=[]
  for(const s of endpoints)for(const id of s.links){
    if(s.id<id)links.push([s.id,id])
    endpoints.add(w.assets[id])
  }
  const [active,...others]=Array.from(endpoints,member)
  return {flight:a.flight,samples:a.samples,sent:a.sent,frontier:{power:a.power,fleet:{target:null}},
    universe:{active:active.ship,others,links,losses:[],captures:0,launchesJoined:[]}} as unknown as Run
}
// Program's solver uses the active vessel as inertia root. The common
// calendar instead gives a station (or the first coasting hull) precedence.
// Re-root before solving, including after a transfer changes attached mass.
function rootAt(w:World,a:Asset){
  if(!a.links.length)return
  let attached=0
  for(const s of linked(w,a.id)){
    s.flight.rig!.attached=0
    if(a!==s)attached+=mass(s.flight)
  }
  a.flight.rig!.attached=attached
}
export function canonical(w:World,a:Asset){
  if(!a.links.length)return
  const all=linked(w,a.id),root=all.find(s=>s.kind==='station')??all[0]
  rootAt(w,root)
  balanceBerths(assembly(w,root,w.assets[root.links[0]]))
}
function available(w:World,a:Asset) {
  return a.status==='operational'&&a.flight.status==='flying'&&!a.suspended&&!a.power.outage&&a.power.charge>0
    &&a.modules.includes('port')&&factor(w,a,'port')>0&&factor(w,a,'seal')>0
}
function resetSweep(a:Asset) {
  const f=a.flight,h=f.berth!
  h.previous={r:[...f.r],q:[...f.rig!.q],body:f.body,center:h.origin??properties(f,true).center}
}
const port=z.int().min(0).max(31).optional()
export const berth=tool('orbital_berth','Onboard port radar, approach, compliant capture, latch (after ≥3 s settling), abort or physical spring separation. Only a hard latch opens custody lines.',
  z.strictObject({asset:name,peer:name,action:z.enum(['radar','approach','capture','latch','abort','separate']),port,peerPort:port}),['fleet','dynamics'],(w,_,p)=>{
    const a=asset(w,p.asset),b=w.assets[p.peer],contacts=x(w).launch.contacts
    if(!available(w,a))fail('PORT','Require powered working port in flight')
    const radar=b&&relativeReadings(a,b)
    if(!radar||radar.range===undefined)fail('RADAR','No contact within radar line of sight')
    if(p.action==='radar')return radar
    if(radar.range>250)fail('RANGE','Acquire port radar inside 250 m line of sight')
    if(!available(w,b))fail('PORT','No cooperating powered port')
    const pick=a.flight.berth!.selection
    if(p.action==='separate'){
      if(!a.links.includes(b.id)||!a.flight.berth!.mates.some(m=>m.id===b.id)||a.stock.line||b.stock.line)fail('PORT','Stop transfers and select a hard latch')
      if(linked(w,a.id).some(s=>s.flight.controls.throttle||s.flight.precision!.ionWatts||s.flight.berth!.selection?.since!==undefined))fail('PORT','Cut propulsion and clear soft captures before separation')
    }else if(p.action==='approach'){
      if(a.links.length||linked(w,b.id).includes(a)||pick?.since!==undefined)fail('PORT','Approach from independent free flight')
    }else if(pick?.id!==b.id||pick.passive)fail('PORT','Select this approach first')
    const run=assembly(w,a,b)
    try {
      if(p.action==='approach')maneuverBerth(run,{op:'approach',id:b.id,port:p.port,peerPort:p.peerPort})
      else if(p.action==='capture'){
        maneuverBerth(run,{op:'capture'})
        for(const s of [a,...linked(w,b.id)])resetSweep(s)
        contacts[a.id]=b.id
      }else if(p.action==='abort'){
        if(pick!.since===undefined)delete a.flight.berth!.selection
        else maneuverBerth(run,{op:'backoff'})
        delete contacts[a.id]
      }else if(p.action==='latch'){
        maneuverBerth(run,{op:'latch'})
        connect(w,a.id,b.id);canonical(w,a)
        delete contacts[a.id]
      }else{
        rootAt(w,a);balanceBerths(run);unberth(run,b.id);disconnect(w,a.id,b.id)
        canonical(w,a);canonical(w,b)
      }
    }catch(error){
      if(!(error instanceof Error)||error instanceof TypeError||error instanceof RangeError||error instanceof ReferenceError)throw error
      fail('BERTH',error.message)
    }
    const event={action:p.action,peer:b.id,massKg:mass(a.flight)-a.flight.rig!.attached,...relativeReadings(a,b)}
    record(w,'orbital_berth',event,a.id);emit(w,a.id,'orbital_berth',event)
    return event
  },{remote:'asset'})

export function contactLimit(w:World) {
  for(const id in x(w).launch.contacts)return tick(w.now+.1)
  return Infinity
}
export function settle(w:World,dt:number) {
  const contacts=x(w).launch.contacts
  for(const id in contacts){
    const a=w.assets[id],b=w.assets[contacts[id]],pick=a.flight.berth!.selection
    if(pick?.since!==undefined&&available(w,a)&&available(w,b)){
      const run=assembly(w,a,b)
      rootAt(w,b);tickBerths(run,dt)
      canonical(w,b)
      if(a.flight.berth!.selection?.since!==undefined){
        if(a.flight.t-pick.since<120)continue
        maneuverBerth(run,{op:'backoff'})
      }
    }
    delete contacts[id];delete a.flight.berth!.selection;delete b.flight.berth!.selection
    emit(w,id,'capture_released',{peer:b.id})
  }
}
