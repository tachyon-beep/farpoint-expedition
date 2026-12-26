import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { DAY, LIMIT, fail, log, name, roles, tick, tool, uid, type Access, type Data, type Role, type Snapshot, type Tool, type World } from './core.ts'
import { commitments } from './strategy.ts'
import { catalog } from './custody.ts'
import { summary as shipments } from './transport.ts'

const time=z.number().nonnegative().max(LIMIT)
const text=z.string().trim().min(1).max(1024)
const title=text.max(160)
const role=z.enum(roles)
export const citations=z.array(z.int().positive()).max(16).optional()
export const pageFields={offset:z.int().nonnegative().optional(),limit:z.int().positive().max(100).optional()}
export function page<T>(rows:T[],{offset=0,limit=20}:{offset?:number;limit?:number}) {
  const items=rows.slice(offset,offset+limit), end=offset+items.length
  return {items,total:rows.length,omitted:rows.length-items.length,next:end<rows.length?end:null}
}
export function pin(w:World,seqs?:number[]) {
  // Store validates packet visibility and raw retention at the same revision.
  for(const seq of seqs??[]) {
    if(seq>w.seq) fail('EVIDENCE','Citation is not a delivered record')
    if(!w.pinned.includes(seq)) w.pinned.push(seq)
  }
}
const reference=z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,79}$/)
const link=z.strictObject({kind:z.enum(['order','commitment','shipment','reservation','work','knowledge']),id:reference})
const milestone=z.strictObject({id:name,title,owner:role,earliest:time.optional(),due:time,asset:name.optional(),
  after:z.array(name).max(24).optional(),links:z.array(link).max(16).optional(),
  allocations:z.array(z.strictObject({resource:name,amount:z.number().positive(),units:title})).max(8).optional(),
  assumptions:z.array(title).max(8).optional(),forecast:text.optional(),contingency:text.optional()})
const planFields={objective:text,milestones:z.array(milestone).min(1).max(32),evidence:citations}
const planBody=z.strictObject(planFields)
type Milestone=z.infer<typeof milestone>
type Plan=z.infer<typeof planBody> & {plan:string;version:number;created:number;author:string;retired?:string}
const knowledge=z.strictObject({kind:z.enum(['observation','calculation','hypothesis','procedure','alternative','decision']),subject:title,text,
  confidence:z.number().min(0).max(1),asset:name.optional(),place:title.optional(),units:title.optional(),source:text.optional(),evidence:citations,
  validFrom:time.optional(),validUntil:time.optional(),supersedes:name.optional(),visibility:z.enum(['team','role']).optional()})
type Entry=z.infer<typeof knowledge> & {id:string;created:number;author:string;role:Role;provenance:'authored';supersededBy?:string}

function validate(w:World,items:Milestone[]) {
  const graph=new Map(items.map(m=>[m.id,m.after??[]]))
  if(graph.size!==items.length) fail('PLAN','Milestone ids must be distinct')
  const done=new Set<string>(), path:string[]=[]
  function visit(id:string) {
    if(done.has(id)) return
    const index=path.indexOf(id)
    if(index>=0) fail('CYCLE',`Dependency cycle: ${[...path.slice(index),id].join(' -> ')}`)
    const edges=graph.get(id)
    if(!edges) fail('PLAN',`Unknown prerequisite ${id}`)
    path.push(id); for(const dep of edges) visit(dep); path.pop(); done.add(id)
  }
  for(const m of items) {
    visit(m.id)
    if((m.earliest??0)>m.due) fail('PLAN','Reversed milestone window')
    for(const ref of m.links??[]) {
      if(ref.kind==='knowledge' && !w.agency.knowledge.some(k=>k.id===ref.id&&k.visibility!=='role')) fail('PLAN','A shared plan needs a shared knowledge reference')
    }
  }
}
function latest(w:World,id:string,version?:number) {
  const versions=w.agency.plans[id]
  const p=version===undefined?versions?.at(-1):versions?.[version-1]
  if(!p) fail('PLAN','Unknown plan or version')
  return p
}
function *active(w:World) {
  for(const versions of Object.values(w.agency.plans)) {
    const p=versions.at(-1)!
    if(!p.retired) yield p
  }
}
function linked(m:Milestone) {return m.links?.filter(x=>x.kind!=='knowledge').map(x=>x.id)??[]}
export function milestones(w:World) {
  const rows=[]
  for(const p of active(w)) for(const m of p.milestones) {
    rows.push({plan:p.plan,version:p.version,objective:p.objective,id:m.id,title:m.title,owner:m.owner,due:m.due,after:m.after??[],asset:m.asset,commitments:linked(m)})
  }
  return rows.sort((a,b)=>a.due-b.due)
}
function impact(before:Plan,after:Plan) {
  const changed=new Set<string>(), affected=new Set<string>(), refs=new Set<string>()
  const both=[...before.milestones,...after.milestones]
  for(const {id} of both) if(before.retired!==after.retired || !isDeepStrictEqual(before.milestones.find(x=>x.id===id),after.milestones.find(x=>x.id===id))) changed.add(id)
  // Walk both graphs: removing a link must not make its prior downstream work disappear.
  for(const id of changed) affected.add(id)
  let count
  do {
    count=affected.size
    for(const m of both) if(m.after?.some(id=>affected.has(id))) affected.add(m.id)
  } while(count!==affected.size)
  for(const m of both) if(affected.has(m.id)) for(const id of linked(m)) refs.add(id)
  return {from:before.version,to:after.version,objectiveChanged:before.objective!==after.objective,changed:[...changed],affected:[...affected],commitments:[...refs]}
}
function save(w:World,who:Access,body:z.infer<typeof planBody>,prior?:Plan,retired?:string) {
  if(prior?.retired) fail('PLAN','Plan is retired')
  validate(w,body.milestones);pin(w,body.evidence)
  const plan=prior?.plan??uid(w,'plan'),version=(prior?.version??0)+1
  const p:Plan={...body,plan,version,created:w.now,author:who.actor,retired}
  ;(w.agency.plans[plan]??=[]).push(p)
  log(w,'plan',{plan,version,author:who.actor,retired,evidence:p.evidence})
  return {plan,version,status:retired?'retired':'intent',impact:prior?impact(prior,p):undefined}
}
function linksTo(w:World,kind:string,id:string) {
  const links=[]
  for(const p of active(w)) for(const m of p.milestones) if(m.links?.some(x=>x.kind===kind&&x.id===id)) links.push({plan:p.plan,version:p.version,milestone:m.id})
  return links
}
function writeEntry(w:World,who:Access,p:z.infer<typeof knowledge>) {
  if((p.validFrom??w.now)>=(p.validUntil??Infinity)) fail('VALIDITY','Empty validity interval')
  const prior=p.supersedes?w.agency.knowledge.find(k=>k.id===p.supersedes):undefined
  if(p.supersedes && (!prior||prior.supersededBy||(prior.visibility??'team')!==(p.visibility??'team')||prior.visibility==='role'&&prior.role!==who.role)) fail('KNOWLEDGE','A supersession needs a current entry with the same visibility')
  pin(w,p.evidence)
  const entry:Entry={...p,id:uid(w,'knowledge'),created:w.now,role:who.role,author:who.actor,provenance:'authored'}
  if(prior) prior.supersededBy=entry.id
  w.agency.knowledge.push(entry)
  log(w,'knowledge',{id:entry.id,author:who.actor,supersedes:p.supersedes,evidence:p.evidence},p.visibility==='role'?{role:who.role}:{})
  return {id:entry.id,provenance:entry.provenance,affected:prior?linksTo(w,'knowledge',prior.id):[]}
}
const knowledgeQuery=z.strictObject({...pageFields,id:name.optional(),asset:name.optional(),place:title.optional(),subject:title.optional(),author:name.optional(),
  kind:knowledge.shape.kind.optional(),from:time.optional(),to:time.optional()})
function entries(w:World,who:Access,p:z.infer<typeof knowledgeQuery>) {
  const result=page(w.agency.knowledge.filter(k=> (k.visibility!=='role'||k.role===who.role)&&k.created>=(p.from??0)&&k.created<=(p.to??w.now)
    &&(!p.kind||k.kind===p.kind)&&(!p.id||k.id===p.id)&&(!p.asset||k.asset===p.asset)&&(!p.subject||k.subject===p.subject)&&(!p.place||k.place===p.place)&&(!p.author||k.author===p.author)),p)
  return {...result,items:result.items.map(k=>({...k,status:k.supersededBy?'superseded':w.now<(k.validFrom??0)?'future':w.now>=(k.validUntil??Infinity)?'expired':'current',
    referencedBy:linksTo(w,'knowledge',k.id)}))}
}

const rate=z.number().min(1e-9).max(1e12)
const supply={asset:name,resource:name,demandPerDay:rate.optional()}
const scenario=z.strictObject({...supply,productionPerDay:z.number().nonnegative().max(1e12).optional(),
  minDemand:rate.optional(),maxDemand:rate.optional(),delivery:z.strictObject({at:time,amount:rate,source:title}).optional()})
function stock(s:Snapshot|undefined,resource:string) {
  if(resource==='charge') return {usable:s?.charge,measured:s?.charge,units:'Wh'}
  return {usable:s?.free[resource],measured:s?.inventory[resource],reserved:s?.reserved[resource],floor:s?.floors[resource],units:catalog[resource]?.unit}
}
function estimate(w:World,p:z.infer<typeof scenario>) {
  const s=w.seen[p.asset],{usable,units,...observed}=stock(s,p.resource)
  const source={asset:p.asset,resource:p.resource,units,measuredAt:s?.measuredAt,receivedAt:s?.receivedAt,age:s?w.now-s.measuredAt:undefined,evidence:s?.seq}
  if(!s||!units||usable===undefined) return {...source,status:'unknown',reason:'No delivered usable amount'}
  const measured={...source,...observed,usable}
  if(!p.demandPerDay) return {...measured,status:'unknown',reason:'Demand per day is not specified'}
  if((p.minDemand??0)>p.demandPerDay||(p.maxDemand??Infinity)<p.demandPerDay) fail('RANGE','Demand must lie within its uncertainty range')
  const delivery=p.delivery
  if(delivery&&delivery.at<s.measuredAt) fail('RANGE','Scenario supply predates the observation')
  function depletion(demand:number,production=0) {
    if(demand<=production) return {limiter:'none under stated rates',days:null,until:null,remainingDays:null}
    const days=usable!/(demand-production),until=tick(s.measuredAt+days*DAY)
    return {limiter:p.resource,days,until,remainingDays:Math.max(0,(until-w.now)/DAY)}
  }
  const baseline=depletion(p.demandPerDay)
  const projected=depletion(p.demandPerDay,p.productionPerDay)
  const beforeGap=delivery&&(projected.until===null||delivery.at<=projected.until)
  const extra=beforeGap&&projected.days!==null?delivery.amount/(p.demandPerDay-(p.productionPerDay??0)):0
  const days=projected.days===null?null:projected.days+extra
  return {...measured,status:'inferred',assumptions:{demandPerDay:p.demandPerDay,rateUnits:`${units}/day`,replenishment:0},
    baseline,uncertainty:p.maxDemand||p.minDemand?{minDemand:p.minDemand,maxDemand:p.maxDemand,shortest:p.maxDemand?depletion(p.maxDemand):null,longest:p.minDemand?depletion(p.minDemand):null}:'unknown',
    conditional:delivery||p.productionPerDay!==undefined?{productionPerDay:p.productionPerDay??0,delivery,deliveryBeforeGap:beforeGap,days,until:days===null?null:tick(s.measuredAt+days*DAY)}:undefined}
}

const condition=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('deadline'),at:time}),
  z.strictObject({kind:z.literal('milestone'),plan:name,milestone:name,lead:time.optional()}),
  z.strictObject({kind:z.literal('silence'),asset:name,seconds:time.min(1)}),
  z.strictObject({kind:z.literal('reading'),asset:name,resource:name,below:z.number(),recoverAbove:z.number().optional()}),
  z.strictObject({kind:z.literal('runway'),...supply,demandPerDay:rate,belowDays:z.number().nonnegative(),recoverDays:z.number().nonnegative().optional()}),
  z.strictObject({kind:z.literal('commitment'),id:reference,state:name,source:z.enum(['order','strategy','reservation','work','shipment','flight']).optional()}),
])
const setWatch=z.strictObject({watch:name.optional(),action:z.enum(['set','ack','retire']).optional(),condition:condition.optional(),reminder:time.min(1).optional()})
type Condition=z.infer<typeof condition>
interface Watch {
  id:string;owner:Role;condition:Condition;created:number;reminder?:number;retired?:number
  latched:boolean;acknowledged:boolean;last?:Data;firedAt?:number
}
export interface Planning {plans:Record<string,Plan[]>;knowledge:Entry[];watches:Watch[]}
function set(w:World,who:Access,p:z.infer<typeof setWatch>) {
  const old=p.watch?w.agency.watches.find(x=>x.id===p.watch&&x.retired===undefined):undefined
  if(old&&old.owner!==who.role&&who.role!=='director') fail('FORBIDDEN','Watch belongs to another desk')
  if(p.watch&&!old) fail('WATCH','Unknown active watch')
  if(p.action==='ack'||p.action==='retire') {
    if(!old||p.condition||p.reminder) fail('WATCH','Specify only a watch and disposition')
    if(p.action==='ack') {
      if(!old.last) fail('WATCH','No alert to acknowledge')
      old.acknowledged=true
    } else old.retired=w.now
    log(w,'watch_update',{actor:who.actor,watch:old.id,action:p.action})
    return {watch:old.id,action:p.action}
  }
  const c=p.condition
  if(!c) fail('WATCH','Specify the complete condition')
  if(c.kind==='reading'&&(c.recoverAbove??c.below)<c.below || c.kind==='runway'&&(c.recoverDays??c.belowDays)<c.belowDays) fail('WATCH','Recovery must clear the trigger threshold')
  if(c.kind==='milestone') {
    const plan=latest(w,c.plan)
    if(plan.retired||!plan.milestones.some(m=>m.id===c.milestone)) fail('WATCH','Unknown active milestone')
  }
  if(!old&&w.agency.watches.filter(x=>x.retired===undefined).length>=64) fail('WATCH','Retire an active watch first (64 maximum)')
  const watch:Watch={id:old?.id??uid(w,'watch'),created:w.now,owner:old?.owner??who.role,condition:c,reminder:p.reminder,latched:false,acknowledged:false}
  if(old) w.agency.watches[w.agency.watches.indexOf(old)]=watch
  else w.agency.watches.push(watch)
  log(w,'watch_update',{actor:who.actor,watch:watch.id,condition:c,reminder:p.reminder})
  return {watch:watch.id,owner:watch.owner,action:'set'}
}

function deadline(w:World,x:Watch) {
  const c=x.condition
  switch(c.kind) {
    case 'deadline': return tick(c.at)
    case 'milestone': {
      const plan=latest(w,c.plan)
      const m=!plan.retired&&plan.milestones.find(y=>y.id===c.milestone)
      return m?tick(m.due-(c.lead??0)):Infinity
    }
    case 'silence': return tick((w.seen[c.asset]?.receivedAt??x.created)+c.seconds)
    case 'runway': {
      const s=w.seen[c.asset],{usable}=stock(s,c.resource)
      if(!s||usable===undefined) return Infinity
      const threshold=x.latched?c.recoverDays??c.belowDays:c.belowDays
      return tick(s.measuredAt+DAY*(usable/c.demandPerDay-threshold))
    }
    default: return Infinity
  }
}
export function watchLimit(w:World) {
  let limit=Infinity
  for(const x of w.agency.watches) if(x.retired===undefined) {
    const at=x.latched?(x.reminder?tick(x.firedAt!+x.reminder):Infinity):deadline(w,x)
    if(at>w.now&&at<limit) limit=at
  }
  return limit
}
type Evidence=Pick<Snapshot,'measuredAt'|'receivedAt'|'seq'>
interface Trigger {active:boolean;asset?:string;details:Data;source?:Evidence;permanent?:boolean}
function commitment(w:World,c:Extract<Condition,{kind:'commitment'}>):Trigger|undefined {
  if(!c.source||c.source==='order') {
    const o=w.orders.find(y=>y.id===c.id)
    if(o) {
      const r=o.result
      const source=r&&typeof r.executed==='number'&&typeof r.receivedAt==='number'&&typeof r.seq==='number'
        ?{measuredAt:r.executed,receivedAt:r.receivedAt,seq:r.seq}:undefined
      return {active:o.state===c.state,asset:o.asset,details:{state:o.state},source,permanent:true}
    }
  }
  if(!c.source||c.source==='strategy') {
    const obligation=commitments(w).find(y=>y.id===c.id)
    if(obligation) {
      const {asset,status}=obligation
      const source=['short','covered','overdue','unknown'].includes(status)?w.seen[asset]:undefined
      return {active:status===c.state,asset,details:{state:status},source}
    }
  }
  if(c.source==='flight') {
    const report=Object.hasOwn(w.transport.reports,c.id)?w.transport.reports[c.id]:undefined
    if(report) return {active:report.phase===c.state,asset:report.asset,details:{state:report.phase,measuredAt:report.time,receivedAt:report.receivedAt,age:w.now-report.time}}
  }
  if(c.source==='shipment') {
    const row=shipments(w).find(s=>s.shipment===c.id)
    if(row) return {active:row.status===c.state,asset:String(row.to),details:{state:row.status}}
  }
  if(c.source==='reservation'||c.source==='work') {
    for(const source of Object.values(w.seen)) {
      const custody=source.custody as {claims:Data[]}|undefined
      const facility=source.facility as {jobs?:Data[]}|undefined
      const rows=c.source==='reservation'?custody?.claims:facility?.jobs
      const row=rows?.find(r=>r.id===c.id)
      if(row) return {active:row.state===c.state,asset:source.id,source,details:{state:row.state}}
    }
  }
}
function evaluate(w:World,x:Watch):Trigger|undefined {
  const c=x.condition
  switch(c.kind) {
    case 'reading': {
      const {usable,units}=stock(w.seen[c.asset],c.resource)
      if(usable===undefined) return
      return {active:usable<=(x.latched?c.recoverAbove??c.below:c.below),asset:c.asset,details:{usable,units}}
    }
    case 'commitment': return commitment(w,c)
    default: {
      const at=deadline(w,x)
      if(c.kind==='runway'&&!Number.isFinite(at)) return
      const asset=c.kind==='milestone'?latest(w,c.plan).milestones.find(m=>m.id===c.milestone)?.asset:'asset' in c?c.asset:undefined
      return {active:w.now>=at,asset,details:{at}}
    }
  }
}
function related(w:World,c:Condition,asset?:string) {
  const plans=new Set<string>(), ids=new Set<string>()
  if(c.kind==='commitment') ids.add(c.id)
  for(const p of active(w)) {
    const affected=new Set<string>()
    for(const m of p.milestones) if((asset&&m.asset===asset)||(c.kind==='milestone'&&c.plan===p.plan&&c.milestone===m.id)||(c.kind==='commitment'&&linked(m).includes(c.id))) affected.add(m.id)
    if(!affected.size) continue
    plans.add(p.plan)
    let count
    do {
      count=affected.size
      for(const m of p.milestones) if(m.after?.some(id=>affected.has(id))) affected.add(m.id)
    } while(count!==affected.size)
    for(const m of p.milestones) if(affected.has(m.id)) for(const id of linked(m)) ids.add(id)
  }
  if(asset) {
    for(const o of w.orders) if(o.asset===asset&&!['confirmed','expired','rejected','cancelled'].includes(o.state)) ids.add(o.id)
    for(const item of commitments(w)) if(item.asset===asset) ids.add(item.id)
  }
  return {plans:[...plans].slice(0,20),commitments:[...ids].slice(0,20),
    omitted:{plans:Math.max(0,plans.size-20),commitments:Math.max(0,ids.size-20)}}
}
/** All ground watches are shared; ownership controls editing, not receipt of warnings. */
export function processWatches(w:World,_who?:Access) {
  const alerts:Data[]=[]
  for(const x of w.agency.watches) {
    if(x.retired!==undefined) continue
    const reading=evaluate(w,x)
    if(!reading) continue
    if(!reading.active) {x.latched=false;continue}
    if(x.latched&&(!x.reminder||tick(x.firedAt!+x.reminder)>w.now)) continue
    const {asset,details}=reading
    const s=x.condition.kind==='commitment'?reading.source:asset?w.seen[asset]:undefined
    const expired=s&&!reading.permanent&&s.receivedAt<w.now-(w.options.retention??7*DAY)&&!w.pinned.includes(s.seq)
    const alert={watch:x.id,owner:x.owner,time:w.now,reason:x.condition.kind,condition:x.condition,asset,
      reminder:x.latched,evidence:expired?undefined:s?.seq,rawExpired:expired,age:s?w.now-s.measuredAt:undefined,measuredAt:s?.measuredAt,receivedAt:s?.receivedAt,
      ...details,...related(w,x.condition,asset)}
    if(s?.seq&&!expired) pin(w,[s.seq])
    x.latched=true;x.firedAt=w.now;x.acknowledged=false;x.last=alert
    log(w,'watch_alert',alert,{asset});alerts.push(alert)
  }
  return alerts
}

export const tools:Tool[]=[
  tool('create_plan','Record shared intent; milestone windows in T+seconds, after references local milestone IDs. Never reserves or dispatches.',planBody,['planner'],(w,who,p)=>save(w,who,p)),
  tool('revise_plan','Replace a whole version, or supply retire with a reason instead. Orders and reservations are unaffected.',
    z.strictObject({plan:name,version:z.int().positive(),...planBody.partial().shape,retire:text.optional()}),['planner'],(w,who,p)=>{
      const prior=latest(w,p.plan)
      if(prior.version!==p.version) fail('PLAN','Version changed; retrieve the current plan')
      if(p.retire) {
        if(p.objective||p.milestones) fail('PLAN','Retire separately from changing intent')
        return save(w,who,{objective:prior.objective,milestones:prior.milestones,evidence:p.evidence??prior.evidence},prior,p.retire)
      }
      if(!p.objective||!p.milestones) fail('PLAN','Supply the complete revised objective and milestones')
      return save(w,who,{objective:p.objective,milestones:p.milestones,evidence:p.evidence},prior)
    }),
  tool('query_dependencies','List plans, or inspect a version and compare it with a prior version; times T+seconds. Links are authored references, not confirmations.',
    z.strictObject({...pageFields,plan:name.optional(),version:z.int().positive().optional(),compare:z.int().positive().optional()}),[...roles],(w,_who,p)=>{
      if(!p.plan) return page(Object.values(w.agency.plans).map(v=>{
        const {plan,objective,version,author,created,retired}=v.at(-1)!
        return {plan,objective,version,author,created,retired}
      }),p)
      const current=latest(w,p.plan,p.version)
      const {items,...info}=page(current.milestones,p)
      return {...current,...info,impact:p.compare?impact(latest(w,p.plan,p.compare),current):undefined,milestones:items}
    },{read:true}),
  tool('record_knowledge','Preserve attributed text, not a sensor. Cite delivered evidence seqs; confidence 0–1, validity T+seconds. Visibility team or same role.',knowledge,[...roles],writeEntry),
  tool('query_knowledge','Retrieve authored records, validity and affected assumptions. Inclusive creation times in T+seconds.',knowledgeQuery,[...roles],entries,{read:true}),
  tool('estimate_runway','Use observed free inventory (kg or each) or charge (Wh), demand per 86400 s from measurement. Production and one delivery at T+seconds are conditional only.',scenario,[...roles],(w,_who,p)=>estimate(w,p),{read:true}),
  tool('set_watch','Create or replace a shared ground watch; ack or retire by watch ID. Trigger at/below free amount, days left, report silence or T+seconds. Reminder in seconds.',setWatch,[...roles],set),
  tool('query_watches','Shared watch conditions, owners and latest evidence; age and time in seconds.',z.strictObject({...pageFields,retired:z.boolean().optional()}),[...roles],(w,_who,p)=>page(w.agency.watches.filter(x=>p.retired||x.retired===undefined),p),{read:true}),
]
