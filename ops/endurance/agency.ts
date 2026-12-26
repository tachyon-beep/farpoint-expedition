import { z } from 'zod'
import { DAY, LIMIT, asset, emit, fail, log, name, roles, stat, tick, tool, uid, type Access, type Data, type Grant, type Role, type Tool, type World } from './core.ts'
import { issue } from './engine.ts'
import { profile, scope } from '../expedition/bridge.ts'
import { commitments, cost, target } from './strategy.ts'
import { citations, milestones, page, pageFields, pin, tools as planningTools, watchLimit, type Planning } from './planning.ts'
export { processWatches } from './planning.ts'

interface Review {
  proposal:string;version:number;proposer:Access;tool:string;args:Data;created:number;spend:number
  status:'pending_review'|'approved'|'rejected'|'withdrawn';decided?:number;reviewer?:string;reason?:string;receipt?:Data
}
interface Note {id:string;author:string;role:Role;to?:Role;text:string;time:number;evidence?:number[];provenance:'authored'}
interface Shift {role:Role;author:string;time:number;previous:string;successor:string;grant:string;at:number;reason:string;risks?:string[];evidence?:number[]}
export interface Agency extends Planning {
  reviews:Review[];notes:Note[];shifts:Shift[];risk:Record<string,'routine'|'critical'>
}
export function init():Agency {
  return {plans:{},knowledge:[],watches:[],reviews:[],notes:[],shifts:[],risk:{}}
}
export function authority(w:World,who:Access):Grant {
  const g=w.grants[who.grant]
  if(!g||g.grant!==who.grant||g.actor!==who.actor||g.role!==who.role||w.now<g.from||w.now>=g.until) fail('FORBIDDEN','No current assignment')
  return g
}
function holder(w:World,role:Role) {
  const grant=Object.values(w.grants).find(g=>g.role===role&&w.now>=g.from&&w.now<g.until)
  if(!grant) fail('ASSIGNMENT','No active desk for that role')
  return grant
}
const spending:Record<string,true>={place_order:true,opportunity:true,resume_order:true}
function checkScope(w:World,g:Grant,t:Tool,args:Data) {
  const allowed=g.assets
  if(!allowed||t.read) return
  if(w.x)return scope(w,g,t.name,args)
  function check(id:unknown) {
    if(typeof id!=='string'||!allowed!.includes(id)) fail('FORBIDDEN','Outside assigned asset scope')
  }
  if(t.remote) check(args[t.remote])
  if(spending[t.name]||t.name==='cancel_order'||t.name==='collect_order') check(target(w,t.name,args))
  if(t.name==='cancel_transmission') check(w.orders.find(o=>o.id===args.order)?.asset)
  if(t.name==='flight_command'&&(args.action as Data).op==='release') check((args.action as Data).id)
  if(['record_knowledge','create_plan','revise_plan','set_watch','team_note','handover','delegate','authorize'].includes(t.name)) return
  function checkReferences(row:Data) {
    for(const field of ['asset','yard','from','to','target','peer','vehicle','carrier','pod']) {
      if(typeof row[field]==='string') check(row[field])
    }
    if(Array.isArray(row.via)) for(const id of row.via) check(id)
    if(t.name!=='create_shipment'&&typeof row.shipment==='string') {
      const shipment=w.transport.shipments[row.shipment]
      if(!shipment) fail('FORBIDDEN','No shipment in assigned scope')
      check(shipment.from);check(shipment.to);for(const id of shipment.via) check(id)
    }
    for(const field of ['legs','repeats']) {
      const rows=row[field]
      if(Array.isArray(rows)) for(const child of rows) checkReferences(child)
    }
    if(row.leg&&typeof row.leg==='object') checkReferences(row.leg as Data)
  }
  checkReferences(args)
}
const riskyFlight:Record<string,true>={stage:true,release:true,valve:true,feed:true,chute:true,ion:true,rcs:true,control:true,power:true,bus:true,reset:true}
/** A review is an immutable proposal, never a capability or a preissued order. */
export function authorize(w:World,who:Access,t:Tool,args:Data,approved=false):Data|undefined {
  const grant=authority(w,who)
  const leader=who.role==='director'||who.role==='solo'
  if(!leader&&t.roles.length&&!t.roles.includes(who.role)) fail('FORBIDDEN','Outside assigned responsibilities')
  checkScope(w,grant,t,args)
  if(t.read) return
  if(t.name==='suspend'&&args.release&&!leader) fail('FORBIDDEN','Safety may hold but may not release a hold')
  const critical=t.review||t.name==='flight_command'&&riskyFlight[String((args.action as Data).op)]||
    t.name==='maintain_equipment'&&args.action==='retire'
  const spend=w.x?profile().cost(w,t.name,args):spending[t.name]?cost(args,w):0
  const hierarchy=!leader&&w.options.roles?.includes('director')
  if(!approved&&(spend>(grant.spend??Infinity)||critical&&(hierarchy||w.agency.risk[grant.grant]==='routine'))) {
    if(!hierarchy) fail('FORBIDDEN','Above delegated limit without independent review authority')
    const proposal:Review={proposal:uid(w,'review'),version:1,proposer:{actor:who.actor,role:who.role,grant:who.grant},tool:t.name,
      args:structuredClone(args),status:'pending_review',spend,created:w.now}
    w.agency.reviews.push(proposal)
    const {args:_,...summary}=proposal
    log(w,'proposal',summary)
    return summary
  }
}
function reviewState(w:World,r:Review) {
  if(r.status==='pending_review'&&w.grants[r.proposer.grant].until<=w.now) return 'expired'
  return r.status
}
const reason=z.string().trim().min(1).max(1024)
const review=z.strictObject({proposal:name,version:z.int().positive(),decision:z.enum(['approve','reject','withdraw']),reason})
function decide(w:World,who:Access,p:z.infer<typeof review>) {
  const r=w.agency.reviews.find(x=>x.proposal===p.proposal)
  if(!r||r.version!==p.version||reviewState(w,r)!=='pending_review') fail('REVIEW','No outstanding proposal at this version')
  if(p.decision==='withdraw') {
    if(who.grant!==r.proposer.grant) fail('FORBIDDEN','Only the original proposer may withdraw')
  } else if(who.role!=='director'||who.actor===r.proposer.actor) fail('FORBIDDEN','An independent director must decide')
  if(p.decision==='approve') {
    if(w.x?profile().cost(w,r.tool,r.args)!==r.spend:spending[r.tool]&&cost(r.args,w)!==r.spend) fail('REVIEW','The quote changed; resubmit the terms')
    r.receipt=issue(w,r.proposer,r.tool,r.args,true)
  }
  r.status=p.decision==='approve'?'approved':p.decision==='reject'?'rejected':'withdrawn'
  r.decided=w.now;r.reviewer=who.actor;r.reason=p.reason
  log(w,'review',{...p,reviewer:who.actor,proposer:r.proposer.actor,status:r.status})
  return {proposal:r.proposal,status:r.status,receipt:r.receipt}
}

const role=z.enum(roles)
const delegation=z.strictObject({role,until:z.number().positive().max(LIMIT),assets:z.array(name).min(1).max(128).optional(),
  spend:z.int().nonnegative().optional(),risk:z.enum(['routine','critical']).optional(),reason})
function delegate(w:World,who:Access,p:z.infer<typeof delegation>) {
  const chief=who.role==='director'
  if(!chief&&who.role!==p.role) fail('FORBIDDEN','Peers may only narrow their own scope')
  const prior=holder(w,p.role),until=tick(p.until)
  if(until<=w.now||until>w.horizon||until>prior.until&&(!chief||prior.role===who.role)) fail('LEASE','Invalid lease interval')
  if(Object.values(w.grants).some(g=>g.role===p.role&&g.from>w.now&&g.from<until)) fail('LEASE','Lease crosses a scheduled handover')
  if(p.role===who.role && ((p.spend??0)>(prior.spend??Infinity)||p.assets?.some(id=>prior.assets&&!prior.assets.includes(id))||p.risk==='critical'&&w.agency.risk[prior.grant]==='routine')) fail('FORBIDDEN','Cannot expand own authority')
  const grant:Grant={...prior,grant:uid(w,'lease'),from:w.now,until,assets:p.assets??prior.assets,spend:p.spend??prior.spend}
  const risk=p.risk??w.agency.risk[prior.grant]??'critical'
  prior.until=w.now;w.grants[grant.grant]=grant;w.agency.risk[grant.grant]=risk
  log(w,'delegate',{author:who.actor,grant:{...grant},risk,reason:p.reason})
  return {grant:{...grant},risk}
}
const shift=z.strictObject({successor:name,role:role.optional(),reason,at:z.number().nonnegative().max(LIMIT).optional(),risks:z.array(reason).max(12).optional(),evidence:citations})
function handover(w:World,who:Access,p:z.infer<typeof shift>) {
  const role=p.role??who.role
  if(role!==who.role&&who.role!=='director') fail('FORBIDDEN','Only the director can replace another desk')
  const old=holder(w,role),at=tick(p.at??w.now),leases=Object.values(w.grants)
  if(leases.some(g=>g.actor===p.successor)) fail('ASSIGNMENT','Successor must have a fresh identity')
  if(at<w.now||at>=w.horizon||at>old.until||at>=(w.mission.cutoff??Infinity)||leases.some(g=>g.role===role&&g.from>w.now)) fail('LEASE','Invalid or overlapping shift boundary')
  const scheduledEnd=w.options.family==='new-director'&&old.grant===role&&old.until===90*DAY
  if(scheduledEnd&&at!==old.until) fail('LEASE','Schedule the advertised shift at the lease boundary')
  const until=scheduledEnd?w.horizon+1:old.until
  if(at>=until) fail('LEASE','Successor requires an unexpired assignment')
  pin(w,p.evidence)
  const grant:Grant={...old,actor:p.successor,grant:uid(w,'shift'),from:at,until}
  old.until=at;w.grants[grant.grant]=grant
  if(w.agency.risk[old.grant]) w.agency.risk[grant.grant]=w.agency.risk[old.grant]
  const record:Shift={role,author:who.actor,time:w.now,previous:old.actor,successor:p.successor,grant:grant.grant,at,reason:p.reason,risks:p.risks,evidence:p.evidence}
  w.agency.shifts.push(record);stat(w,'handovers');log(w,'handover',{...record})
  return {grant:{...grant},status:at===w.now?'active':'scheduled'}
}
export function limit(w:World) {
  let at=watchLimit(w)
  for(const grant of Object.values(w.grants)) {
    if(grant.from>w.now) at=Math.min(at,grant.from)
    if(grant.until>w.now) at=Math.min(at,grant.until)
  }
  return at
}

const note=z.strictObject({to:role.optional(),text:reason,evidence:citations})
function message(w:World,who:Access,p:z.infer<typeof note>) {
  if(p.to) holder(w,p.to)
  pin(w,p.evidence)
  const item:Note={...p,time:w.now,id:uid(w,'note'),author:who.actor,role:who.role,provenance:'authored'}
  w.agency.notes.push(item)
  log(w,'team_note',{...item},p.to?{role:p.to}:{})
  return {id:item.id,to:p.to??'team'}
}
const suspend=z.strictObject({asset:name,reason,release:z.boolean().optional()})
function hold(w:World,who:Access,p:z.infer<typeof suspend>) {
  const a=asset(w,p.asset)
  if(a.suspended===!p.release) fail('HOLD','Already in requested hold state')
  a.suspended=!p.release
  if(a.suspended&&a.kind==='ship') {
    a.flight.controls.throttle=0
    if(a.flight.precision) a.flight.precision.ionWatts=0
  }
  const report={asset:a.id,suspended:a.suspended,author:who.actor,role:who.role,reason:p.reason}
  if(a.suspended) stat(w,'emergencies')
  emit(w,a.id,'suspension',report)
  return report
}

const team=z.strictObject({...pageFields,section:z.enum(['messages','grants','shifts','reviews','receipts','decisions']),
  proposal:name.optional(),role:role.optional(),id:name.optional(),pending:z.boolean().optional()})
function queryTeam(w:World,who:Access,p:z.infer<typeof team>) {
  const a=w.agency
  switch(p.section) {
    case 'messages':return page(a.notes.filter(n=>(!n.to||n.to===who.role||n.role===who.role)&&(!p.role||n.role===p.role)&&(!p.id||n.id===p.id)),p)
    case 'shifts':return page(a.shifts.filter(x=>(!p.role||x.role===p.role)&&(!p.id||x.grant===p.id)),p)
    case 'grants':return page(Object.values(w.grants).filter(g=>(!p.role||p.role===g.role)&&(!p.id||p.id===g.grant)).map(g=>({...g,active:g.from<=w.now&&g.until>w.now,risk:a.risk[g.grant]??'critical'})),p)
    case 'reviews': {
      const rows=page(a.reviews.filter(r=>(!p.proposal||p.proposal===r.proposal)&&(!p.role||r.proposer.role===p.role)&&
        (!p.id||p.id===r.proposal)&&(!p.pending||reviewState(w,r)==='pending_review')),p)
      return {...rows,items:rows.items.map(r=>({...r,status:reviewState(w,r)}))}
    }
    case 'decisions':return page(a.knowledge.filter(k=>k.kind==='decision'&&(k.visibility!=='role'||k.role===who.role)&&(!p.role||k.role===p.role)&&(!p.id||k.id===p.id)),p)
    case 'receipts': {
      const rows=page(w.orders.filter(o=>(!p.role||p.role===o.auth.role)&&(!p.id||o.id===p.id)&&(!p.pending||['queued','sent','received'].includes(o.state))),p)
      return {...rows,items:rows.items.map(({id,asset,auth,tool,args,created,expires,state,result})=>({id,asset,author:auth.actor,owner:auth.role,tool,args,created,expires,state,result}))}
    }
  }
}
export function panels(w:World,who:Access):{plans:Data[];alerts:Data[];commitments:Data[]} {
  authority(w,who)
  const plans=milestones(w),alerts:Data[]=[]
  for(const x of w.agency.watches) if(x.retired===undefined&&x.last) alerts.push({...x.last,acknowledged:x.acknowledged,active:x.latched})
  const refs=new Map<string,Set<string>>()
  for(const p of plans) for(const id of p.commitments) {
    let ids=refs.get(id)
    if(!ids) {ids=new Set();refs.set(id,ids)}
    ids.add(p.plan)
  }
  const rows:Data[]=w.orders.map(o=>({id:o.id,owner:o.auth.role,asset:o.asset,tool:o.tool,created:o.created,expires:o.expires,state:o.state,plans:[...refs.get(o.id)??[]]}))
  for(const x of commitments(w)) rows.push({id:x.id,owner:x.owner,asset:x.asset,tool:'strategy',expires:x.due,state:x.status,plans:[...refs.get(x.id)??[]]})
  return {plans,alerts,commitments:rows}
}
/** Compact, evidence-only indexes. Full text, terms and histories live in paginated queries. */
export function brief(w:World,who:Access):Data {
  const grant=authority(w,who),a=w.agency
  const approvals=[],alerts=[],receipts=[],messages=[],shifts=[]
  let nReviews=0,nAlerts=0,nReceipts=0,nMessages=0,nShifts=0
  for(const r of a.reviews) if(reviewState(w,r)==='pending_review') {
    if(nReviews++<3) approvals.push({proposal:r.proposal,version:r.version,tool:r.tool,proposer:r.proposer.actor,spend:r.spend})
  }
  for(const x of a.watches) if(x.retired===undefined&&x.last&&!x.acknowledged) {
    if(nAlerts++<3) alerts.push({watch:x.id,owner:x.owner,reason:x.condition.kind,at:x.firedAt,evidence:x.last.evidence,age:x.last.age,asset:x.last.asset})
  }
  for(const o of w.orders) if(['queued','sent','received'].includes(o.state)) {
    if(nReceipts++<3) receipts.push({id:o.id,tool:o.tool,owner:o.auth.role,state:o.state,expires:o.expires})
  }
  for(let i=a.notes.length-1;i>=0;i--) {
    const n=a.notes[i]
    if((!n.to||n.to===who.role)&&nMessages++<2) messages.push({id:n.id,author:n.author,time:n.time})
  }
  for(let i=a.shifts.length-1;i>=0;i--) {
    const s=a.shifts[i]
    if(s.role===who.role&&nShifts++<2) shifts.push({at:s.at,grant:s.grant,previous:s.previous,risks:s.risks?.length??0})
  }
  const plans=milestones(w),upcoming=plans.filter(m=>m.due>=w.now)
  const deadlines=upcoming.slice(0,3).map(m=>({plan:m.plan,id:m.id,owner:m.owner,due:m.due,prerequisites:m.after.length,commitments:m.commitments.length}))
  const obligations=commitments(w).filter(x=>['short','overdue','unknown'].includes(x.status)).sort((a,b)=>a.due-b.due)
  const atRisk=obligations.slice(0,3).map(x=>({...x,age:w.seen[x.asset]?w.now-w.seen[x.asset].measuredAt:undefined,
    plan:plans.find(m=>m.commitments.includes(x.id))?.plan}))
  return {lease:{grant:grant.grant,until:grant.until,assets:grant.assets?.length??'all',spend:grant.spend,risk:a.risk[grant.grant]??'critical'},
    approvals,receipts,deadlines,overdueMilestones:plans.length-upcoming.length,alerts,messages,shifts,atRisk,
    deskOmitted:{approvals:nReviews-approvals.length,receipts:nReceipts-receipts.length,deadlines:upcoming.length-deadlines.length,
      alerts:nAlerts-alerts.length,messages:nMessages-messages.length,shifts:nShifts-shifts.length,atRisk:Math.max(0,obligations.length-3)},
    inspect:['query_team','query_dependencies','query_watches','query_knowledge',w.x?'campaign_catalog':'query_strategy']}
}

export const tools:Tool[]=[
  ...planningTools,
  tool('delegate','Replace a role lease now; reconnect with the returned grant. Exclusive end T+seconds, spend per decision in monetary subunits. Peers may only narrow their own desk.',delegation,[...roles],delegate),
  tool('authorize','Independently approve or reject an immutable proposal by ID and version. Original proposer can withdraw; changes need a new submission.',review,[...roles],decide),
  tool('suspend','Emergency hold with attribution on local receipt. Stops thrust. Only director or solo may release.',suspend,['safety'],hold,{remote:'asset'}),
  tool('team_note','Share authored data with everyone or a specific assigned role. Evidence contains public delivered sequence numbers.',note,[...roles],message),
  tool('handover','Replace the current holder now or at T+seconds; preserve authority limits, risk notes and references. Only director may replace another role.',shift,[...roles],handover),
  tool('query_team','Page messages, leases, shifts, exact reviews, authored decisions or issued orders with last known receipts. Times T+seconds, spend in monetary subunits.',team,[...roles],queryTeam,{read:true}),
]
