import { maneuverBerth, unberth } from '../sim/berth.ts'
import { execute } from '../sim/commands.ts'
import { surfaceAction } from '../sim/industry.ts'
import { computerOnline, ignition, pump, service } from '../sim/plant.ts'
import { ion } from '../sim/precision.ts'
import type { Stored } from '../sim/program.ts'
import { balance, focus, joined, maintenance, vessels } from '../sim/universe.ts'
import { calibrate, requestTracking } from './sensors.ts'
import { visible } from './authority.ts'
import { inBand, shipOf } from './missions.ts'
import { acknowledge, buffer, eps, orderByTime, path, sequence, snapshot, terminal } from './radio.ts'
import { cycle, install, nextCycle } from './procedure.ts'
import type { Agency, Computer, Order, WorkAction } from './model.ts'
import type { Instruction } from './instruction.ts'

const message=(e:unknown)=>{
  // Programming errors must fail the transaction, not become vehicle faults.
  if(!(e instanceof Error) || e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError) throw e
  return e.message.replace(/^Action 1 \(\w+\): /,'')
}
function select(a:Agency,id:string) {
  if(a.run.universe!.active.id!==id) focus(a.run,id)
}
function stop(s:Stored) {
  s.flight.controls.throttle=0
  s.flight.precision!.ionWatts=0
}
function abortWork(a:Agency,c:Computer,why:string) {
  if(!c.work) return
  const w=c.work
  delete c.work
  acknowledge(a,sequence(a,w.order),'rejected',`${why}; remaining ${w.remaining.toFixed(3)}`)
}
const quantity=(w:WorkAction)=>'meters' in w?w.meters:'kg' in w?w.kg:1
function batch(w:WorkAction,n:number):WorkAction {
  if(w.op==='drive') return {...w,meters:Math.min(n,20)}
  if('kg' in w) return {...w,kg:Math.min(n,w.op==='mine'?10:5)}
  return w
}
function interval(a:Agency,w:WorkAction,clock:((s:number)=>void)|'prepaid') {
  if(w.op==='inspect'||w.op==='repair') maintenance(a.run,w.op==='repair',clock)
  else surfaceAction(a.run,w as Exclude<WorkAction,{op:'inspect'|'repair'}>,clock)
}
// The existing industrial kernel buys one indivisible batch before advancing.
// Yield there. Commit output only after all craft reach the reserved epoch and
// re-check inventory and power. No private advancement of the shared universe.
class Reserved { seconds:number; constructor(seconds:number) {this.seconds=seconds} }
function reserve(a:Agency,s:Stored,c:Computer,o:Order,w:WorkAction,remaining=quantity(w)) {
  const item=batch(w,remaining)
  try { interval(a,item,seconds=>{throw new Reserved(seconds)}) }
  catch(e) {
    if(!(e instanceof Reserved)) throw e
    c.work={order:o.id,item,remaining,end:a.now+e.seconds,trips:s.power.brownouts,resets:s.flight.plant!.boots}
    return
  }
  throw new TypeError('Work started without an interval')
}
export function jobs(a:Agency,s:Stored) {
  const c=a.computers[s.ship.id],p=s.flight.plant!
  if(c.servicing && !p.work) {
    acknowledge(a,sequence(a,c.servicing),'succeeded','Service interval complete'); delete c.servicing
  }
  const w=c.work
  if(!w) return
  if(!computerOnline(s) || w.trips!==s.power.brownouts || w.resets!==p.boots || !p.bus.payload || p.incapacitated) {
    abortWork(a,c,'Work interrupted'); return
  }
  if(w.end>a.now+eps) return
  const order=sequence(a,w.order)
  try {
    select(a,s.ship.id)
    interval(a,w.item,'prepaid')
    balance(a.run)
    const remaining=w.remaining-quantity(w.item)
    if(remaining>eps) reserve(a,s,c,order,order.action as WorkAction,remaining)
    else {
      delete c.work
      const detail=w.item.op==='inspect'?s.flight.events.at(-1)!.text:`${w.item.op} complete`
      acknowledge(a,order,'succeeded',detail)
    }
  } catch(e) { abortWork(a,c,message(e)) }
}
function move(a:Agency,s:Stored,cmd:Extract<Instruction,{op:'move'}>) {
  const other=shipOf(a,cmd.id), [src,dst]=cmd.take?[other,s]:[s,other]
  if(a.computers[other.ship.id].work) throw new Error('Transfer partner is working')
  if(cmd.resource==='crew' && src.flight.plant!.incapacitated) throw new Error('Crew unable to transfer')
  const before=dst.flight.stages[0]?.fuel??0
  execute(a.run,[cmd])
  if(cmd.resource==='supplies' && dst.ship.id==='v2') a.metrics.foodDelivered=(a.metrics.foodDelivered??0)+cmd.amount!
  if(cmd.resource==='fuel' && a.options.family==='settlement') {
    // v1 begins with a dry tank. Product can be returned or consumed but not
    // multiplied by repeatedly pumping it across the same docking seal.
    const kg=dst.flight.stages[0].fuel-before
    if(dst.ship.id==='v2') a.delivery=Math.min(src.ship.made,a.delivery+kg)
    else a.delivery=Math.max(0,a.delivery-kg)
    a.launchFuel=dst.ship.id==='v2'?dst.flight.stages[0].fuel:src.flight.stages[0].fuel
  }
}
function act(a:Agency,s:Stored,o:Order,cmd:Instruction,automatic=false) {
  const f=s.flight,p=f.plant!,c=a.computers[o.ship],r=a.run
  if(!computerOnline(s) && cmd.op!=='cut') throw new Error('Computer offline')
  if(c.work && !['cut','safe','abort_work','bus','power','reset','antenna','sampling'].includes(cmd.op)) throw new Error('Vehicle working; wait or abort_work')
  if(p.incapacitated && ['repair','move','eva'].includes(cmd.op)) throw new Error('Crew incapacitated')
  if(!p.bus.payload && ['scan','sample','prospect','mine','refine','drive','deploy','ion','eva','inspect','repair'].includes(cmd.op)) throw new Error('Payload circuit offline')
  select(a,o.ship)
  switch(cmd.op) {
    case 'cut': stop(s); return
    case 'safe':
      stop(s); abortWork(a,c,'Safe mode'); s.power.economy=true
      service(s,{op:'antenna',mode:'omni'});service(s,{op:'bus',circuit:'payload',on:false});return
    case 'abort_work': if(!c.work) throw new Error('No active work');abortWork(a,c,'Aborted');return
    case 'sampling': c.period=cmd.seconds;c.nextSample=a.now;return
    case 'calibrate': calibrate(s,c.sensors,cmd.instrument);return
    case 'track':
      if(!path(a,s).down) throw new Error('No tracking station')
      requestTracking(s,c.sensors,cmd.seconds);c.nextSample=a.now;return
    case 'ion':
      if(!p.feedOpen||p.work) throw new Error('Isolated feed or service underway')
      ion(f,cmd.watts);return
    case 'bus': case 'antenna': case 'valve': case 'recycle': case 'radiator': case 'reset': case 'settle': case 'desaturate': case 'service':
      service(s,cmd)
      if(cmd.op==='service' && p.work && !automatic) c.servicing=o.id
      balance(r);return
    case 'approach': case 'capture': case 'latch': case 'backoff':
      maneuverBerth(r,cmd)
      if(cmd.op==='approach') c.target=cmd.id
      return
    case 'release': unberth(r,cmd.id);return
    case 'pump': {
      if(cmd.id===o.ship || !joined(r.universe!,o.ship).has(cmd.id)) throw new Error('Connect both spacecraft before pumping')
      const peer=shipOf(a,cmd.id)
      pump(cmd.take?peer:s,cmd.take?s:peer,cmd.resource,cmd.kg)
      balance(r);return
    }
    case 'prospect': case 'drive': case 'eva': case 'mine': case 'refine': case 'inspect': case 'repair':
      if(automatic) throw new Error('Use a scheduled work order for timed maintenance or industry')
      reserve(a,s,c,o,cmd);return
    case 'move': move(a,s,cmd);return
    case 'control': {
      if(cmd.throttle) {
        const ids=joined(r.universe!,o.ship)
        if(ids.size>1 && vessels(r).some(x=>x.ship.id!==o.ship && ids.has(x.ship.id) && x.flight.controls.throttle)) throw new Error('Another assembly engine is firing')
        ignition(s,cmd.throttle)
        if(!f.controls.throttle) a.metrics.burns++
      }
      // This hot path executes at guidance frequency. No campaign scoring,
      // clock movement or compound rebalance is necessary to set a reference.
      const {mode,heading,pitch,throttle}=cmd
      if(mode===undefined && pitch===undefined && heading===undefined && throttle===undefined) throw new Error('Specify a control setting')
      if(throttle!==undefined) f.controls.throttle=throttle
      if(heading!==undefined) f.controls.heading=heading
      if(pitch!==undefined) f.controls.pitch=pitch
      if(mode) f.controls.mode=mode
      else if(heading!==undefined || pitch!==undefined) f.controls.mode='pitch'
      return
    }
    case 'scan': {
      execute(r,[cmd])
      if(f.status==='flying' && !cmd.probe) {
        a.metrics.scannedInOrbit=1
        if(inBand(a,s)) a.metrics.bandScan=s.power.records.length
      }
      buffer(a,c,{type:'survey',record:s.power.records.at(-1)!});return
    }
    case 'target': execute(r,[cmd]); c.target=cmd.id?.startsWith('v')?cmd.id:undefined;return
    case 'rcs': case 'feed': if(!p.feedOpen) throw new Error('Propellant feed isolated');execute(r,[cmd]);return
    case 'attitude': case 'trim': case 'power': case 'deploy': case 'trimProbe': case 'recover': case 'refuel': case 'sample': case 'chute': case 'stage':
      execute(r,[cmd]);return
    default: throw new TypeError(`Unimplemented instruction ${cmd.op}`)
  }
}
function cancel(a:Agency,s:Stored,id:string) {
  const o=sequence(a,id),c=a.computers[o.ship]
  if(terminal(o.phase)||c.servicing===id) throw new Error('Command already completed or irreversible')
  if(c.work?.order===id) delete c.work
  const program=c.program?.order===id?c.program:undefined
  if(program) {stop(s);delete c.program}
  acknowledge(a,o,'cancelled','Cancelled onboard',program?.machine.executed)
}
export function dispatch(a:Agency) {
  const due=a.orders.filter(x=>x.phase==='received' && x.due!<=a.now+eps).sort(orderByTime)
  for(const o of due) {
    if(o.phase!=='received') continue
    const s=shipOf(a,o.ship),c=a.computers[o.ship]
    try {
      if(!computerOnline(s)) throw new Error('Computer offline at execution')
      if(o.cancel) cancel(a,s,o.cancel)
      else if(o.program) {
        if(c.program) throw new Error('Program slot occupied')
        c.program={order:o.id,machine:install(o.program,a.now),resets:s.flight.plant!.boots+s.power.brownouts}
        a.metrics.programs++
      } else {
        act(a,s,o,o.action!)
        a.metrics.manualCommands++
      }
      const continuing=c.program?.order===o.id || c.work?.order===o.id || c.servicing===o.id
      acknowledge(a,o,continuing?'executing':'succeeded',continuing?'Started':'Applied')
    } catch(e) {acknowledge(a,o,'rejected',message(e))}
  }
}
export function guidance(a:Agency,s:Stored) {
  const c=a.computers[s.ship.id],job=c.program
  if(!job) return
  const m=job.machine, o=sequence(a,job.order)
  if(!computerOnline(s) || job.resets!==s.flight.plant!.boots+s.power.brownouts) {
    stop(s);acknowledge(a,o,'rejected','Volatile program lost on reset',m.executed);delete c.program;return
  }
  if(nextCycle(m)>a.now+eps) return
  const initial=s.flight.controls.throttle
  let sample:number|undefined
  cycle(m,a.now,visible(o.role,snapshot(a,s,path(a,s).down)),(cmd,measuredAt)=>{
    act(a,s,o,cmd,true); a.metrics.autonomousActions++
    if(cmd.op==='control' && cmd.throttle!==undefined) sample=measuredAt
  })
  // Only the final applied setting can affect the next integration interval.
  const throttle=s.flight.controls.throttle
  if(throttle>0 && throttle!==initial && sample!==undefined && sample>(m.feedbackAt??-Infinity)) {
    m.feedbackAt=sample
    a.metrics.closedLoop=(a.metrics.closedLoop??0)+1
  }
  if(m.status!=='running') {
    acknowledge(a,o,m.status==='complete'?'succeeded':'rejected',m.reason??m.recovered??'Program complete',m.executed)
    delete c.program
  }
}
