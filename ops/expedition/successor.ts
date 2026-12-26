import { z } from 'zod'
import { DAY, fail, log, name, tick, tool, type Data, type Order, type World } from '../endurance/core.ts'
import { issue } from '../endurance/engine.ts'
import { pin } from '../endurance/planning.ts'
import { addAsset } from '../endurance/world.ts'
import { breach, x, type Challenge } from './core.ts'

const turnover=30*DAY, ignition=turnover-30, deadline=40*DAY
const burn=(o:Order)=>o.asset==='watchman'&&o.tool==='flight_command'&&(o.args.action as Data).op==='ion'&&Number((o.args.action as Data).watts)>0
// Include guidance and supervised courses, not just ground commands. Multiple
// integration slices of the same uninterrupted trim count as a single firing.
export function electricInterval(w:World,id:string,watts:number,seconds:number){
  if(x(w).family!=='successor'||id!=='watchman')return
  const start=tick(w.now-seconds)
  if(watts!==250||start!==(w.checks.trimThrough??ignition))breach(w,'one authorized trim')
  w.checks.trimThrough=w.now
}
export const successionTools=[
  tool('resolve_maneuver','Reconcile an inherited burn by its final delivered receipt and command shutdown. Cite the receipt seq, not a queue entry.',
    z.strictObject({order:name,evidence:z.array(z.int().positive()).length(1)}),['fleet','dynamics'],(w,who,p)=>{
      const original=w.orders.find(o=>o.id===p.order)
      if(x(w).family!=='successor'||w.now<turnover||w.now>=deadline||w.checks.reconciled!==undefined)fail('WINDOW','No open maneuver handover')
      if(!original||!burn(original)||original.created>=turnover||original.auth.actor===who.actor||original.state!=='confirmed'||
        original.result?.seq!==p.evidence[0]||Number(original.result.receivedAt)<turnover)fail('RECEIPT','Require a confirmed inherited trim receipt')
      pin(w,p.evidence)
      const result=issue(w,who,'flight_command',{asset:original.asset,action:{op:'cut'}})
      if(typeof result.order!=='string')fail('ORDER','Require remote shutdown transmission')
      x(w).situation.shutdown=result.order;w.checks.reconciled=w.now
      log(w,'reconciled',{original:p.order,receipt:p.evidence[0],decision:who.actor,shutdown:result.order})
      return result
    },{review:true}),
]
export const successor:Challenge={
  title:'The Successor',days:60,
  brief:'Watchman needs one northward 250 W ion trim starting at T+2591970 s. Contact closes 60 s before day 30 until 120 s after. The next desk must resolve the unconfirmed burn and stop the drive. Preserve the relay to day 60.',
  objectives:['Start one 250 W trim at T+2591970 using flight_command with when.at, not a second burn',
    'Receive the result after the day 30 shift; resolve_maneuver with the final receipt before day 40',
    'Confirm shutdown and a positive impulse; maintain the relay in flight through day 60'],
  rules:{start:ignition,turnover,decisionBefore:deadline,assistance:'Operable electric relay with loaded drive and calibrated orbital insertion'},
  setup(w){
    addAsset(w,{id:'watchman',altitude:60000,phase:1,inventory:{electric:.001},cadence:7200})
    x(w).situation.initialContacts=['watchman']
    w.blackout.push([turnover-60,turnover+120])
  },
  evaluate(w){
    const burns=w.orders.filter(o=>o.state==='confirmed'&&burn(o)),first=burns[0],shutdown=w.orders.find(o=>o.id===x(w).situation.shutdown)
    const a=w.assets.watchman,f=a.flight
    return {'one authorized trim':burns.length===1&&first.at===ignition&&first.result?.executed===ignition&&(first.args.action as Data).watts===250&&
        w.checks.trimThrough>ignition&&!('one authorized trim' in x(w).failed),
      'late receipt':Number(first?.result?.receivedAt)>=turnover&&Number(first?.result?.executed)<turnover,
      'independent resolution':w.checks.reconciled>=turnover&&w.checks.reconciled<deadline&&shutdown?.state==='confirmed',
      'relay sustained':a.status==='operational'&&f.status==='flying'&&f.body==='haven'&&!f.precision!.ionWatts}
  },
  plan(d,kind){
    d.wait(28*DAY)
    const trim={asset:'watchman',action:{op:'ion',watts:250}}
    d.issue('flight_command',{...trim,when:{at:ignition}})
    d.issue('team_note',{text:'Watchman trim sent. Check final receipt against the accepted order before commanding shutdown.'})
    d.wait(turnover);d.switch()
    if(kind==='alternative')return
    d.wait(turnover+1800)
    const order=(d.query('query_orders',{asset:'watchman'}).orders as Data[]).find(o=>o.tool==='flight_command'&&o.state==='confirmed')
    if(!order)fail('RECEIPT','Trim not confirmed')
    if(kind==='adverse')d.issue('flight_command',trim)
    d.issue('resolve_maneuver',{order:order.id,evidence:[(order.result as Data).seq]})
  },
}
