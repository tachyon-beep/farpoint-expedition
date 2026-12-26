import { z } from 'zod'
import { DAY, EPS, LIMIT, asset, emit, fail, name, tick, tool, uid, type Asset, type Data, type Signal, type Tool, type World } from '../endurance/core.ts'
import { weigh } from '../endurance/custody-ledger.ts'
import { operating } from '../endurance/grid.ts'
import { due as dispatch } from '../endurance/industry.ts'
import { factor } from '../endurance/reliability.ts'
import { page, pageFields, record, x } from './core.ts'
import { charge } from './finance.ts'
import { breathable, capacity, ceiling, deficit, enlist, fit, hour, ratings, release, reserve, rotate, shift, tuition, wage,
  type Person, type Rating, type Shift, type Skill, type Workforce } from './labor.ts'
import { waterFactor } from './research.ts'

export { init, employed, freeRobots, onWatch, qualified, release, reserve, reserveRobot, staffed, supported } from './labor.ts'
export { winterColony } from './winter.ts'

function register(w:World,a:Asset){
  const s=x(w).workforce
  for(const id of a.ship.crew)if(!s.people[id])enlist(w,id,[...ratings])
  s.meters[a.id]??=w.reliability.parts[a.id].avionics.dose
}
export function setup(w:World){for(const id in w.assets)if(w.assets[id].ship.crew.length)register(w,w.assets[id])}

/** A started employee-day remains payable even after discharge. Resignation is
 * not repatriation: a nonemployee still occupies a seat and consumes stores. */
export function payroll(w:World){
  const people=x(w).workforce.people
  let amount=0
  for(const id in people)if(people[id].billable)amount+=wage
  return amount
}
function employmentNotice(p:Person,registered:boolean,at:number){
  if(at<p.reportedAt)return
  p.reportedAt=at;p.registered=registered
  if(registered)p.billable=true
}
/** Off-world changes reach the salary register only through delivered evidence.
 * A missing packet or a lost ship is not a ground-side death oracle. */
export function receive(w:World,s:Signal){
  const people=x(w).workforce.people
  if(s.tag==='telemetry'){
    const frame=s.data.workforce as {residents:{id:string;status:string}[]}
    for(const row of frame.residents)employmentNotice(people[row.id],row.status==='employed',s.measuredAt)
    for(const id of s.data.lost as string[])employmentNotice(people[id],false,s.measuredAt)
  }else if(s.tag==='employment'||s.tag==='resignation'){
    const id=String(s.data.person)
    if(s.tag==='resignation'||s.data.action==='resign'||s.data.action==='retain')employmentNotice(people[id],s.data.action==='retain',s.measuredAt)
  }
}
export function pay(w:World,ok:boolean){
  const people=x(w).workforce.people
  for(const id in people){
    const p=people[id]
    p.billable=p.registered
    if(p.status!=='employed'){
      if(ok)p.unpaid=0
      continue
    }
    if(ok){
      p.morale=Math.min(100,p.morale+(p.unpaid?10:2));p.unpaid=0
    }else{
      p.unpaid++;p.morale=Math.max(0,p.morale-25)
      if(p.unpaid>=3){
        p.status='resigned'
        if(w.assets[w.roster[id]].ground){employmentNotice(p,false,w.now);p.billable=false}
        emit(w,w.roster[id],'resignation',{person:id,missed:p.unpaid})
      }
    }
  }
  if(!ok){dispatch(w);rotate(w)}
}
function resident(w:World,a:Asset,id:string){
  const p=x(w).workforce.people[id]
  if(!p||w.roster[id]!==a.id||!a.ship.crew.includes(id))fail('CREW','Require a resident aboard this asset')
  return p
}
function berths(w:World,a:Asset,n:number){
  const p=a.flight.plant!
  if(n>capacity(a))fail('SEATS','Insufficient working berths')
  if(a.status!=='operational'||a.suspended||a.power.outage||!p.bus.life||!p.powered||!p.bus.coolant||p.faults.coolant||
    !factor(w,a,'filter')||a.kind!=='ship'&&!operating(w,a,'habitat')||!breathable(a,n)||p.incapacitated||p.water<=0||a.ship.supplies<=0)
    fail('HABITAT','Require pressurized, stocked, powered receiving quarters')
}
function occupancy(w:World,a:Asset,crew:string[]){
  const p=a.flight.plant!
  a.ship.crew=crew;p.occupants=crew.length
  if(!crew.length){p.stress=0;p.incapacitated=false;a.ship.starvation=0}
  // Recompute both cargo and linked inertia from authoritative stores.
  weigh(w,a)
  x(w).workforce.meters[a.id]=w.reliability.parts[a.id].avionics.dose
}
/** Atomic cross-hatch exchange. Relief can be simultaneous even when both
 * endpoints are full. The outgoing group can use a manual emergency hatch. */
export function move(w:World,from:string,to:string,crew:string[],relief:string[]=[]){
  const a=asset(w,from),b=asset(w,to)
  if(!a.links.includes(to)||!b.links.includes(from)||!crew.length)fail('LINK','Require a direct physical link and passengers')
  function after(end:Asset,outgoing:string[],incoming:string[]){
    if(!operating(w,end,'port')||!factor(w,end,'seal')||end.stock.line||end.flight.controls.throttle)
      fail('HATCH','Require two idle working hatches')
    if(outgoing.length&&!breathable(end,end.ship.crew.length))fail('HATCH','Require pressure access')
    if(new Set(outgoing).size!==outgoing.length)fail('CREW','Duplicate passenger')
    for(const id of outgoing){
      const p=resident(w,end,id)
      if(p.job&&x(w).workforce.jobs[p.job].kind!=='watch')fail('DUTY','Relieve assigned workers before boarding')
    }
    const remaining=end.ship.crew.filter(id=>!outgoing.includes(id)).concat(incoming)
    if(incoming.length)berths(w,end,remaining.length)
    return remaining
  }
  const left=after(a,crew,relief),right=after(b,relief,crew)
  const stress=Math.max(a.flight.plant!.stress,b.flight.plant!.stress),hunger=Math.max(a.ship.starvation,b.ship.starvation)
  for(const [end,occupants,incoming] of [[a,left,relief],[b,right,crew]] as const){
    occupancy(w,end,occupants)
    if(incoming.length){
      const p=end.flight.plant!
      p.stress=stress;p.incapacitated=stress>=120-EPS;end.ship.starvation=hunger
      for(const id of incoming)w.roster[id]=end.id
    }
    emit(w,end.id,'crew_rotation',{from,to,aboard:[...occupants]})
  }
  record(w,'crew_rotation',{from,to,crew,relief},from)
  if(a.kind!=='ship'||b.kind!=='ship')dispatch(w)
  rotate(w)
}

function attending(s:Workforce,p:Person){
  const j=p.job?s.jobs[p.job]:undefined
  return j&&(j.worker===p.id||j.kind==='instruction')
}
export function limit(w:World){
  const s=x(w).workforce
  let next=Infinity
  for(const id in s.jobs)next=Math.min(next,s.jobs[id].until)
  for(const id in s.people){
    const p=s.people[id]
    if(p.status==='dead'||p.status==='departed')continue
    if(p.dose<250000-EPS)next=Math.min(next,w.now+(250000-p.dose)*hour/8)
    if(attending(s,p))next=Math.min(next,w.now+ceiling(p)-p.fatigue)
    else if(p.resting)next=Math.min(next,w.now+2*p.fatigue)
    if(p.injury>EPS)next=Math.min(next,w.now+p.injury/(p.job?3:1))
  }
  return Math.max(w.now+1e-6,tick(next))
}
function shortage(w:World,a:Asset,dt:number,reason:string){
  const s=x(w).workforce,from=tick(w.now-dt),key=a.id,crew=a.ship.crew
  const prior=s.interruptions[s.recent[key]]
  if(prior&&prior.until===from&&prior.reason===reason&&prior.people.length===crew.length&&crew.every((id,i)=>id===prior.people[i]))prior.until=w.now
  else{
    const data={people:[...crew],reason,from}
    const fact=record(w,'support_interrupted',data,key)
    s.recent[key]=s.interruptions.push({asset:key,...data,fact,until:w.now})-1
    emit(w,key,'support_interrupted',data)
  }
  s.shortSeconds=tick(s.shortSeconds+dt*crew.length)
}
function earn(w:World,s:Workforce,j:Shift,dt:number){
  if(!j.worker&&!j.robot)return
  j.seconds=tick(j.seconds+dt)
  if(j.kind!=='instruction')return
  const learner=s.people[j.partner!],skill=j.skill as Rating
  const total=learner.credit[skill]=tick((learner.credit[skill]??0)+dt)
  if(total>=tuition-EPS){
    learner.skills.push(skill)
    const data={person:learner.id,instructor:j.worker,skill,seconds:total}
    emit(w,j.asset,'qualified',data);record(w,'qualified',data,j.asset)
  }
}
/** Called before metabolism, releases and maintenance settle the endpoint. */
export function advance(w:World,dt:number){
  const s=x(w).workforce
  for(const id in s.jobs)earn(w,s,s.jobs[id],dt)
  for(const id in w.assets){
    const a=w.assets[id],crew=a.ship.crew
    if(!crew.length)continue
    const reason=deficit(w,a)
    if(reason)shortage(w,a,dt,reason)
    s.personSeconds=tick(s.personSeconds+dt*crew.length)
    for(const name of crew){
      const p=s.people[name]
      if(reason)p.exposed=tick(p.exposed+dt)
      if(attending(s,p)){
        p.worked=tick(p.worked+dt)
        p.extra=tick(p.extra+Math.min(dt,Math.max(0,p.fatigue+dt-8*hour)))
        p.fatigue=tick((p.fatigue+dt)*2)/2
        if(p.fatigue>=ceiling(p)-EPS)p.resting=true
      }else{
        p.fatigue=Math.max(0,tick(p.fatigue*2-dt)/2)
        if(p.fatigue<=EPS)p.resting=false
        if(!reason&&p.injury>0)p.injury=Math.max(0,tick(p.injury-dt*(p.job?3:1)))
      }
    }
  }
}
export function due(w:World){
  const s=x(w).workforce
  for(const key in w.assets){
    const a=w.assets[key]
    if(!a.ship.crew.length)continue
    if(s.meters[key]===undefined)register(w,a)
    const reading=w.reliability.parts[key].avionics.dose,increment=Math.max(0,reading-s.meters[key])
    s.meters[key]=reading
    for(const id of a.ship.crew){
      const p=s.people[id]
      p.dose+=increment
      if(a.flight.plant!.incapacitated&&p.injury<=EPS){
        p.injuries++;p.injury=2*DAY;p.morale=Math.max(0,p.morale-20)
        const data={person:id,injuries:p.injuries,recovery:p.injury},recent=s.interruptions[s.recent[key]]
        record(w,'injury',data,key,recent?[recent.fact]:[]);emit(w,key,'injury',data)
      }
      if(p.fatigue>=ceiling(p)-EPS)p.resting=true
    }
  }
  for(const id in s.people){
    const p=s.people[id],key=w.roster[id]
    if(p.status==='dead'||p.status==='departed'||w.assets[key].ship.crew.includes(id))continue
    if(!w.assets[key].ship.lost.includes(id))fail('ROSTER','Unreconciled passenger manifest')
    p.status='dead';delete w.roster[id]
    if(w.assets[key].ground)employmentNotice(p,false,w.now)
    const last=s.interruptions[s.recent[key]]
    record(w,'death',{person:id},key,last?[last.fact]:[])
  }
  rotate(w)
}

function demand(w:World,a:Asset){
  const p=a.flight.plant!,n=a.ship.crew.length
  const live=a.kind==='ship'?p.bus.life&&p.powered&&factor(w,a,'filter')>0:w.industry.sites[a.id].dispatch.services.includes('habitat')
  const loop=live&&p.recycle
  return {food:n,oxygen:n*(loop?.19:.84),water:n*(loop?.24*(a.kind==='ship'?1:waterFactor(w,a.id)):3)}
}
export function sample(w:World,a:Asset):Data {
  const s=x(w).workforce,problem=deficit(w,a),last=s.interruptions[s.recent[a.id]]
  const residents=a.ship.crew.map(id=>{
    const p=s.people[id],job=p.job?s.jobs[p.job]:undefined
    const free=!problem&&!a.suspended&&!job&&fit(p,'resident')
    return {id,status:p.status,skills:[...p.skills],instructionSeconds:{...p.credit},job:job&&{...job},
      freeHours:free?(ceiling(p)-p.fatigue)/hour:0,workedHours:p.worked/hour,fatigueHours:p.fatigue/hour,resting:p.resting,
      overtime:p.overtime,extraHours:p.extra/hour,injuries:p.injuries,recoverySeconds:p.injury,exposedSeconds:p.exposed,
      doseMicroSv:Math.round(p.dose),morale:p.morale,unpaidDays:p.unpaid}
  })
  const hours=residents.reduce((n,p)=>n+p.freeHours,0)
  return {seats:capacity(a),occupied:residents.length,availableHours:hours,problem:problem||null,kgPerDay:demand(w,a),residents,
    lastInterruption:last&&{from:last.from,until:last.until,reason:last.reason,affected:last.people.length}}
}
const terms={payPerDay:wage,hireFee:100,retentionBonus:50,dischargeFee:20,trainingHours:tuition/hour,
  shifts:'8 fatigue hours, 12 on overtime. Recover 0.5 per idle hour. At the limit rest to zero. One job per person.',
  health:'Injury: 48 supported hours or 16 with care. −2 duty hours at morale <70 or dose ≥250000 µSv each. No duty below 25 morale.',
  estimates:'Measured at telemetry epoch; later arrivals, shifts, supplies and injuries are not projected.'}
export function summary(){return terms}
export function report(w:World){
  const s=x(w).workforce
  return {personSeconds:s.personSeconds,shortPersonSeconds:s.shortSeconds,interruptions:s.interruptions,
    people:Object.values(s.people).map(p=>({...p,asset:w.roster[p.id]??null})),jobs:s.jobs}
}
export function cost(_w:World,tool:string,p:Data){
  if(tool==='recruit_people')return (p.crew as string[]).length*terms.hireFee
  if(tool==='employment')return p.action==='retain'?terms.retentionBonus:p.action==='discharge'?terms.dischargeFee:0
  return 0
}
function assign(w:World,a:Asset,worker:string,skill:Skill,seconds:number,kind:Shift['kind'],partner?:string){
  const p=resident(w,a,worker),other=partner?resident(w,a,partner):undefined
  if(a.suspended||deficit(w,a)||p.job||!fit(p,skill)||other&&(p===other||other.job||
    (kind==='instruction'?!fit(other,'resident'):other.injury<=EPS)))fail('DUTY','Require distinct, available local participants and a qualified lead')
  const j=shift(w,uid(w,'duty'),a.id,skill,kind,w.now+seconds)
  j.worker=worker;p.job=j.id
  if(other){j.partner=other.id;other.job=j.id}
  x(w).workforce.jobs[j.id]=j
  emit(w,a.id,'shift_started',{...j});return {job:j.id,until:j.until}
}
const crew=z.array(name).min(1).max(128),skill=z.enum(ratings),work=z.union([skill,z.literal('resident')])
const remote={remote:'asset'}
export const tools:Tool[]=[
  tool('query_workforce','Page the last delivered staffing, training and welfare report. One human has one pool of hours shared across ratings.',
    z.strictObject({asset:name,...pageFields}),['logistics','engineering','safety','science','planner','fleet','infrastructure'],(w,who,p)=>{
      const allowed=w.grants[who.grant].assets
      if(allowed&&!allowed.includes(p.asset))fail('ASSIGNMENT','Outside staffing scope')
      const snap=w.seen[p.asset],view=snap?.workforce as (Data&{residents:Data[]})|undefined
      if(!view)return {state:'unknown'}
      const {residents,...site}=view
      return {...site,...page(residents,p),terms,measuredAt:snap.measuredAt,receivedAt:snap.receivedAt,age:w.now-snap.measuredAt}
    },{read:true}),
  tool('recruit_people','Hire a cohort at home. One initial rating or resident (unqualified); provide unique names. 100 credits each, then 10 per started day.',
    z.strictObject({asset:name,crew,skill:work}),['logistics','planner'],(w,_,p)=>{
      const a=asset(w,p.asset),s=x(w).workforce
      if(a.id!=='home'||!a.ground||x(w).isolated)fail('HIRING','Recruitment requires the open home labor market')
      if(new Set(p.crew).size!==p.crew.length||p.crew.some(id=>s.people[id]||w.roster[id]))fail('CREW','Supply unique new identities')
      berths(w,a,a.ship.crew.length+p.crew.length)
      const credits=cost(w,'recruit_people',p)
      charge(w,credits,'recruitment')
      for(const id of p.crew){enlist(w,id,p.skill==='resident'?[]:[p.skill]);w.roster[id]=a.id}
      occupancy(w,a,a.ship.crew.concat(p.crew));emit(w,a.id,'recruited',p)
      return {crew:p.crew,asset:a.id,credits}
    },remote),
  tool('move_people','Transfer passengers through directly linked working pressure hatches. Optional simultaneous relief list from the destination.',
    z.strictObject({asset:name,to:name,crew,relief:crew.optional()}),['logistics','fleet','safety'],(w,_,p)=>{
      move(w,p.asset,p.to,p.crew,p.relief);return {moved:p.crew,relief:p.relief??[]}
    },remote),
  tool('employment','Authorize overtime, restore standard limits, offer retention (+25 morale), accept resignation, or discharge a resigned worker at home.',
    z.strictObject({asset:name,person:name,action:z.enum(['overtime','standard','retain','resign','discharge'])}),['logistics','planner','safety'],(w,_,p)=>{
      const a=asset(w,p.asset),worker=resident(w,a,p.person)
      if(p.action==='discharge'){
        if(a.id!=='home'||worker.status!=='resigned'||worker.job||x(w).isolated)fail('EMPLOYMENT','Return an unassigned former employee to home first')
        charge(w,terms.dischargeFee,'home discharge');worker.status='departed';delete w.roster[worker.id]
        occupancy(w,a,a.ship.crew.filter(id=>id!==worker.id))
      }else if(p.action==='retain'){
        if(worker.unpaid)fail('EMPLOYMENT','Clear salary arrears before retention')
        charge(w,terms.retentionBonus,'retention');worker.morale=Math.min(100,worker.morale+25);worker.status='employed'
      }else{
        if(worker.status!=='employed'||worker.job)fail('EMPLOYMENT','Relieve this employee first')
        if(p.action==='resign')worker.status='resigned'
        else worker.overtime=p.action==='overtime'
      }
      if(a.ground)employmentNotice(worker,worker.status==='employed',w.now)
      emit(w,a.id,'employment',p);return {person:p.person,status:worker.status,overtime:worker.overtime}
    },remote),
  tool('staff_shift','Post a named qualified watch for at most 12 hours. End on fatigue or loss of service. Use when.at for a dated shift.',
    z.strictObject({asset:name,person:name,skill:work,hours:z.number().min(.01).max(12)}),['fleet','logistics','engineering','safety','science'],
    (w,_,p)=>assign(w,asset(w,p.asset),p.person,p.skill,p.hours*hour,'shift'),remote),
  tool('set_watchbill','Maintain a continuous local duty from the pool of fit employees. Automatic relief, never a robot. Disable to release the position.',
    z.strictObject({asset:name,skill:work,enabled:z.boolean()}),['fleet','logistics','engineering','safety'],(w,_,p)=>{
      const id=`watch:${p.asset}:${p.skill}`,s=x(w).workforce
      if(p.enabled&&!s.jobs[id]){
        reserve(w,p.asset,p.skill,LIMIT,id).kind='watch'
      }else if(!p.enabled)release(w,id)
      emit(w,p.asset,'watchbill',p);return {watch:id,enabled:p.enabled}
    },remote),
  tool('train_worker','Start or resume an eight-hour local course. Both instructor and learner attend; stopping preserves elapsed credit.',
    z.strictObject({asset:name,instructor:name,learner:name,skill}),['science','engineering','logistics'],(w,_,p)=>{
      const a=asset(w,p.asset),q=resident(w,a,p.learner)
      if(q.skills.includes(p.skill))fail('DUTY','Already certified')
      return assign(w,a,p.instructor,p.skill,tuition-(q.credit[p.skill]??0),'instruction',p.learner)
    },remote),
  tool('treat_worker','Assign an available local clinician. The injured patient recovers three times faster while care is staffed and services hold.',
    z.strictObject({asset:name,medic:name,patient:name}),['safety','logistics'],(w,_,p)=>{
      const a=asset(w,p.asset),q=resident(w,a,p.patient)
      return assign(w,a,p.medic,'medical',q.injury/3,'care',p.patient)
    },remote),
  tool('end_shift','Interrupt a named shift, class or treatment; retain accrued time. Stop other work at its originating service.',
    z.strictObject({asset:name,job:name}),['safety','logistics','fleet','engineering','science'],(w,_,p)=>{
      const j=x(w).workforce.jobs[p.job]
      if(!j||j.asset!==p.asset||!['shift','instruction','care'].includes(j.kind))fail('DUTY','No active local shift, class or treatment by that name')
      release(w,j.id);const data={job:j.id,seconds:j.seconds};emit(w,j.asset,'shift_interrupted',data);return data
    },remote),
]
