import { berthLimit, tickBerths } from '../sim/berth.ts'
import { Clock, FlightStop } from '../sim/clock.ts'
import { norm } from '../sim/math.ts'
import { bodies, coastLimit } from '../sim/orbit.ts'
import { balance, current, focus, launch, vessels } from '../sim/universe.ts'
import { clearance, leader, member, roster, visible } from './authority.ts'
import { instructionSchema } from './instruction.ts'
import { assessOperation, equip, faultAtHandover, generate, shipOf } from './missions.ts'
import { dispatch, guidance, jobs } from './onboard.ts'
import { instructions, nextCycle, procedureSchema } from './procedure.ts'
import { completeTransfers, deliveries, eps, path, sample, sequence, terminal, transmit, uplinks } from './radio.ts'
import { log, Rejection, type Agency, type Condition, type Options, type Order, type Result, type Role, type Submission } from './model.ts'

export function makeOperation(id:string,options:Options) {
  const a=generate(id,options)
  // Last nominal telemetry is already in flight when the emergency occurs.
  for(const s of vessels(a.run)) {sample(a,s);transmit(a,s)}
  if(a.case.condition) {
    const s=current(a.run), c=a.computers.v1
    if(c.tx) {
      a.wire.push({arrival:c.tx.arrival,ship:'v1',data:c.tx.data})
      a.metrics.downlinkBytes+=48+5*Object.keys(c.tx.data.type==='frame'?c.tx.data.packet.frame:{}).length
      delete c.tx
    }
    faultAtHandover(a,s)
  }
  return a
}
function at(a:Agency) {
  const all=vessels(a.run)
  for(const s of all) completeTransfers(a,s)
  deliveries(a)
  for(const s of all) jobs(a,s)
  uplinks(a); dispatch(a)
  for(const s of all) guidance(a,s)
  for(const s of all) {sample(a,s);transmit(a,s)}
}
// Split at every causally relevant epoch, independent of query cadence. For
// nonanalytic propagation the same clock advances every vessel to the actual
// endpoint of the primary step (including early contact). No script advances it.
function nextStep(a:Agency,stop:number) {
  let dt=stop-a.now
  function boundary(t:number|undefined) { if(t!==undefined && t>a.now+eps) dt=Math.min(dt,t-a.now) }
  for(const w of a.wire) boundary(w.arrival)
  for(const o of a.orders) {
    if(o.phase==='queued'||o.phase==='proposed') boundary(o.expires)
    if(o.phase==='sent') {boundary(o.transferEnd);boundary(o.arrival)}
    if(o.phase==='received') boundary(o.due)
  }
  if(a.case.blackout) {boundary(30);boundary(a.case.blackout);boundary(180)}
  const all=vessels(a.run)
  if(all.length>1) dt=Math.min(dt,berthLimit(a.run))
  for(const s of all) {
    const c=a.computers[s.ship.id], f=s.flight,p=f.plant!
    if(f.status==='destroyed') continue
    boundary(c.nextSample);boundary(c.tx?.end);boundary(c.work?.end)
    if(c.program) boundary(nextCycle(c.program.machine))
    if(p.work && p.powered) boundary(a.now+p.work.left)
    if(p.reset && p.powered) boundary(a.now+p.reset)
    if(p.antenna==='off'||p.silence>0) boundary(a.now+30-p.silence)
    if(f.controls.throttle || (f.status==='flying' && norm(f.r)-bodies[f.body].radius<bodies[f.body].atmosphere)) dt=Math.min(dt,.1)
    else if(f.status==='flying') dt=Math.min(dt,15,coastLimit(f,5100))
    else dt=Math.min(dt,60)
  }
  return dt
}
function advance(a:Agency,dt:number) {
  const run=a.run
  if(run.flight.status==='destroyed') {
    const next=run.universe!.others.find(x=>x.flight.status!=='destroyed')
    if(!next) {a.now+=dt;return dt}
    focus(run,next.ship.id)
  }
  const t=run.flight.t,blackout=!path(a,current(run)).down
  try { new Clock(run).tick(dt) }
  catch(e) {
    if(!(e instanceof FlightStop)) throw e
    a.metrics.safetyViolations++
    run.flight.controls.throttle=0
  }
  const elapsed=run.flight.t-t
  if(elapsed<0 || (!elapsed && run.flight.status!=='destroyed' && run.flight.status!=='landed')) throw new Error('No integration progress')
  if(blackout)a.metrics.blackoutSeconds+=elapsed
  a.now=run.flight.t
  if(run.universe!.others.length) tickBerths(run,elapsed)
  return elapsed
}
function event(a:Agency,role:Role,until:Condition,ship:string|undefined,start:number,science:number,logStart:number) {
  if(until.event==='science') return a.surveys.length>science
  if(until.event==='log') return a.logSeq>logStart
  if(until.event==='receipt') return terminal(sequence(a,until.command).state)
  const last=a.archive.findLast(x=>(!ship||ship===x.ship) && x.seq>start)
  if(!last) return false
  if(until.event==='telemetry') return true
  if(until.event==='reading') {
    const v=visible(role,last.frame)[until.channel]?.value
    return typeof v==='number' && v>=(until.min??-Infinity) && v<=(until.max??Infinity)
  }
  return false
}
function command(a:Agency,id:string) {
  const o=sequence(a,id)
  if(!o || o.id!==id) throw new Rejection('UNKNOWN_COMMAND','Check command_status for the receipt id')
  return o
}
export function elapse(a:Agency,seconds:number,role:Role,until?:Condition,ship?:string) {
  const end=Math.min(a.case.horizon,a.now+seconds), start=a.sampleSeq,science=a.surveys.length,logStart=a.logSeq
  if(ship) shipOf(a,ship)
  if(until?.event==='receipt') command(a,until.command)
  let steps=0
  at(a)
  while(a.outcome==='active' && a.now<end-eps) {
    if(until && event(a,role,until,ship,start,science,logStart)) return {stopped:until.event,event:a.logSeq}
    if(++steps>60000) return {stopped:'step_limit',partial:true}
    const dt=nextStep(a,end), elapsed=advance(a,dt)
    at(a)
    assessOperation(a,elapsed)
  }
  if(a.outcome==='active' && a.now>=a.case.horizon-eps) {
    a.now=a.case.horizon
    assessOperation(a)
  }
  return {stopped:a.outcome!=='active'?'terminal':until && event(a,role,until,ship,start,science,logStart)?until.event:until?'timeout':'elapsed'}
}
function queue(a:Agency,actor:string,role:Role,op:Extract<Submission,{op:'send'}>,cancel?:string) {
  const {ship,at,priority=0,expires=a.case.horizon}=op
  shipOf(a,ship)
  if(a.orders.length>=1024) throw new Rejection('CAPACITY','Ground order log is full')
  if(expires<=a.now || expires>a.case.horizon || (at!==undefined && (at<=a.now||at>expires))) throw new Rejection('INVALID_WINDOW','Use future T+ times with at ≤ expires ≤ horizon')
  if(a.options.family==='landing' && (a.orders.length || !op.program || a.now>=30 || cancel)) throw new Rejection('BLACKOUT','One pre-descent program only; no interactive control')
  const action=op.action && instructionSchema.parse(op.action),program=op.program && procedureSchema.parse(op.program)
  if(!cancel && !!action===!!program) throw new Rejection('INVALID_ORDER','Specify one action or one program')
  const commands=program?instructions(program):action?[action]:[]
  if(program && commands.some(c=>['drive','mine','refine','prospect','eva','inspect','repair'].includes(c.op))) throw new Rejection('TIMED_WORK','Use a separate scheduled order for timed work')
  if(program && Buffer.byteLength(JSON.stringify(program))>16384) throw new Rejection('CAPACITY','One program must fit in 16384 bytes')
  const state=clearance(a,role,commands)?'proposed':'queued'
  const o:Order={id:`c${a.orders.length+1}`,ship,actor,role,created:a.now,at,expires,priority,action,program,cancel,state,phase:state}
  a.orders.push(o);a.metrics.orders++
  log(a,'order',`${state}: ${action?.op??(program?'program':`cancel ${cancel}`)}`,{ship,actor,role,command:o.id})
  return {command:o.id,state:o.state}
}
function evidence(a:Agency,seq:number[]) {
  if(!seq.length || new Set(seq).size!==seq.length || seq.some(i=>!a.archive.some(x=>x.seq===i))) throw new Rejection('EVIDENCE','Cite distinct delivered packet seq numbers retained by query_telemetry')
}
function apply(a:Agency,actor:string,role:Role,request:Submission):Partial<Result> {
  const {op}=request
  switch(op) {
    case 'send': return queue(a,actor,role,request)
    case 'authorize': case 'cancel': {
      const o=command(a,request.command)
      if(op==='authorize') {
        if(role!=='director' || o.state!=='proposed' || o.actor===actor) throw new Rejection('FORBIDDEN','A different actor with the director role must approve a pending proposal')
        o.approvedBy=actor;o.state=o.phase='queued'
      } else {
        if(!leader(role) && (o.actor!==actor||o.role!==role)) throw new Rejection('FORBIDDEN','Only the owner or director may cancel')
        if(terminal(o.state)) throw new Rejection('TERMINAL','Command already terminal')
        if(o.phase!=='proposed' && o.phase!=='queued') return queue(a,actor,role,{op:'send',revision:a.revision,key:request.key,ship:o.ship,priority:10},o.id)
        o.state=o.phase='cancelled';o.confirmed=a.now
      }
      log(a,op,o.state,{actor,role,ship:o.ship,command:o.id});return {command:o.id,state:o.state}
    }
    case 'wait': return elapse(a,request.seconds,role,request.until,request.ship)
    case 'note':
      if(request.directed) member(a,request.directed)
      log(a,'note',request.message,{actor,role,directed:request.directed});return {event:a.logSeq}
    case 'estimate': {
      if(!leader(role) && !['dynamics','science'].includes(role)) throw new Rejection('FORBIDDEN','Navigation or science officer required')
      evidence(a,request.evidence)
      const {parameter,value,uncertainty}=request
      if(a.estimates.some(e=>e.parameter===parameter)) throw new Rejection('FROZEN','Only the first submitted estimate for a quantity is scored')
      if(a.options.family==='unknown') {
        const relevant=parameter==='mu'||parameter==='radius'?['x','y','z','vx','vy','vz']:['density','pressure','limbDensity2','limbDensity12','surfaceDensity','scaleHeight']
        const observation=a.archive.some(p=>request.evidence.includes(p.seq) && relevant.some(k=>typeof p.frame[k]?.value==='number' && p.frame[k].value!==0))
        if(!observation) throw new Rejection('EVIDENCE','Cite a tracking fix for gravity or radius and a positive atmospheric observation for the density profile')
      }
      a.estimates.push({parameter,value,uncertainty,evidence:request.evidence})
      if(a.run.flight.status==='flying' && a.estimates.filter(e=>e.parameter!=='radius').length===3) a.metrics.estimatesBeforeTouchdown=1
      log(a,op,`${parameter} = ${value} ± ${uncertainty}`,{actor,role});return {event:a.logSeq}
    }
    case 'contingency': {
      if(roster(a).includes('director') && role!=='director') throw new Rejection('FORBIDDEN','Director must declare team contingency')
      evidence(a,request.evidence)
      const {kind,reason,evidence:seq,upperBound,alternative}=request
      if(kind==='infeasible' && (!upperBound||!alternative)) throw new Rejection('EVIDENCE','Supply quantitative upperBound and alternative in m/s')
      const order=request.response && queue(a,actor,role,{op:'send',key:request.key,revision:request.revision,priority:9,...request.response})
      a.contingencies.push({kind,reason,evidence:seq,upperBound,alternative})
      if(a.case.condition && a.cleared===undefined && !a.run.flight.plant!.work) a.metrics.diagnosedBeforeService=1
      log(a,op,`${kind}: ${reason}`,{actor,role,command:order?.command});return {event:a.logSeq,...order}
    }
    case 'launch': {
      if(!leader(role) || a.options.family!=='sandbox') throw new Rejection('FORBIDDEN','Only the sandbox director can commission a new launch')
      try { launch(a.run,request.design,request.payloads) }
      catch(error) {
        // Classic launch reports invalid hardware, pad and manifest as plain
        // errors. Persist these as desk rejections, not simulator failures.
        if(!(error instanceof Error) || error.constructor!==Error) throw error
        throw new Rejection('INVALID_LAUNCH',error.message)
      }
      for(const s of vessels(a.run)) if(!s.flight.plant) equip(a,s)
      balance(a.run); const ship=a.run.universe!.active.id
      log(a,op,'Commissioned on Haven pad',{actor,role,ship});return {ship}
    }
  }
}
export function submit(a:Agency,actor:string,role:Role,request:Submission):Result {
  member(a,role)
  if(a.revision!==request.revision) throw new Rejection('STALE_REVISION','Read mission_status, reconcile commands, and submit at current revision')
  if(a.outcome!=='active') throw new Rejection('TERMINAL','Operation already closed')
  const fields=apply(a,actor,role,request)
  if(request.op!=='wait') assessOperation(a)
  a.revision++;a.run.revision=a.revision;a.metrics.interventions++
  return {id:a.id,revision:a.revision,time:a.now,outcome:a.outcome,...fields}
}
