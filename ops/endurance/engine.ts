import { z } from 'zod'
import { engines, tanks } from '../../sim/flight.ts'
import { bodies } from '../../sim/orbit.ts'
import { equipment } from '../../sim/program.ts'
import { procedureGuide } from '../procedure.ts'
import { sensorGuide } from '../sensors.ts'
import { DAY, LIMIT, executeTool, fail, log, name, optionsSchema, tick, tool, versions,
  type Access, type Data, type Event, type Options, type Request, type Role, type Tool, type World } from './core.ts'
import * as agency from './agency.ts'
import * as campaign from './campaign.ts'
import * as custody from './custody.ts'
import * as flight from './flight.ts'
import * as industry from './industry.ts'
import * as physics from './physics.ts'
import * as radio from './radio.ts'
import * as reliability from './reliability.ts'
import * as strategy from './strategy.ts'
import * as transport from './transport.ts'
import { interlock, profile, within } from '../expedition/bridge.ts'

export { authority } from './agency.ts'
import { authority } from './agency.ts'
export function initialize(id:string,options:Options,{epoch,horizon,mission}:Pick<World,'epoch'|'horizon'|'mission'>):World {
  const roster=options.roles??['solo']
  if(new Set(roster).size!==roster.length||roster.includes('solo')&&roster.length>1)fail('ROSTER','Use solo or a unique team roster')
  const w:World={id,versions,options,revision:0,epoch,horizon,now:0,serial:0,nextId:0,seq:0,privateSeq:0,
    budget:options.attempts??250,spent:0,sealed:false,idle:false,autonomous:false,mission,outcome:'active',
    agency:agency.init(),industry:industry.init(),strategy:strategy.init(),custody:custody.init(),physics:physics.init(),
    transport:transport.init(),reliability:reliability.init(),metrics:{crewLost:0,kgDelivered:0,science:0,production:0,emergencies:0},
    orders:[],signals:[],events:[],assets:{},grants:{},seen:{},pinned:[],blackout:[],checks:{},roster:{},unmet:[]}
  for(const role of roster){
    const replace=options.family==='new-director'&&role===(roster.includes('director')?'director':roster[0])
    w.grants[role]={actor:role,role,grant:role,from:0,until:replace?90*DAY:w.horizon+1}
  }
  return w
}
export function create(id:string,input:Options):World {
  const options=optionsSchema.parse(input),{epoch,horizon,mission}=campaign.contract(options)
  const w=initialize(id,options,{epoch,horizon,mission})
  campaign.populate(w);industry.due(w);radio.genesis(w);campaign.monitor(w,0)
  log(w,'brief',{title:mission.title,objectives:mission.objectives,horizon,epoch})
  return w
}
export function visibleEvent(e:Event,role:Role,actor:string){
  return !e.private&&(!e.role||e.role===role)&&(!e.actor||e.actor===actor)
}
const units={time:'elapsed s; 86400 s/day',epoch:'planetary s at T+0',position:'BCI m',velocity:'BCI m/s',mass:'kg',power:'W',charge:'Wh',rates:'net consumption/day'}
function header(w:World){return {id:w.id,revision:w.revision,time:w.now}}
function base(w:World){return {...header(w),epoch:w.epoch,horizon:w.horizon,mission:w.mission,autonomous:w.autonomous,sealed:w.sealed,units}}
export function projection(w:World,who:Access):Data {
  authority(w,who)
  return {...base(w),role:who.role,assets:Object.values(w.seen),...agency.panels(w,who),
    ...(w.x?within(w,()=>profile().panels(w,who)):{shipments:transport.summary(w),strategy:strategy.summary(w)}),
    schedule:w.orders.filter(o=>!o.result).map(radio.publicOrder)}
}
export function operatorProjection(w:World):Data {
  const grant=Object.values(w.grants).find(x=>x.from<=w.now&&x.until>w.now)
  return within(w,()=>({...(grant?projection(w,grant):base(w)),role:'operator',assets:Object.values(w.assets).map(a=>radio.sample(w,a,true)),
    metrics:w.metrics,unmet:w.unmet,outcome:w.outcome}))
}
function briefing(w:World,who:Access) {
  const recent=Object.values(w.seen),omitted:Record<string,number>={}
  const out:Data={...base(w),assignment:authority(w,who),protocol:w.versions.protocol,assets:recent.length,
    remaining:Math.max(0,w.budget-w.spent),roles:[...new Set(Object.values(w.grants).filter(g=>g.from<=w.now&&g.until>w.now).map(g=>g.role))],
    next:'query_assets, query_orders, query_inventory, query_history, query_team; read farpoint://handbook',omitted}
  const pending=w.pending
  if(pending&&pending.grant===who.grant)out.continuation=pending.token
  const items:Data={...agency.brief(w,who),delayed:recent.filter(x=>w.now-x.measuredAt>2*DAY).map(x=>({asset:x.id,age:w.now-x.measuredAt})),
    awaiting:w.orders.filter(o=>!o.result&&o.state!=='cancelled'&&o.state!=='expired').map(radio.publicOrder),
    ...(w.x?profile().brief(w,who):{strategy:strategy.summary(w)}),fleet:recent.map(x=>({id:x.id,kind:x.kind,body:x.body,crew:x.crew.length,status:x.status,seq:x.seq}))}
  if(w.x) {
    // An asset-scoped lease may itself contain 128 long identifiers. The
    // grant and complete contract are independently addressable pages.
    const grant=authority(w,who)
    out.assignment={actor:who.actor,role:who.role,grant:who.grant,from:grant.from,until:grant.until}
    out.next='campaign_catalog section mission, query_assets, query_orders, query_team, query_history, farpoint://handbook'
    if(Buffer.byteLength(JSON.stringify(out))>6500){out.mission={title:w.mission.title,objectives:w.mission.objectives};omitted.mission=1}
  }
  const size=()=>Buffer.byteLength(JSON.stringify(out))
  for(const [key,item] of Object.entries(items)) {
    if(Object.hasOwn(out,key)||item===undefined)continue
    if(Array.isArray(item)) {
      const list:unknown[]=[];out[key]=list
      for(const value of item.slice(0,20)){list.push(value);if(size()>7300){list.pop();break}}
      if(item.length>list.length)omitted[key]=item.length-list.length
    } else {out[key]=item;if(size()>7300){delete out[key];omitted[key]=1}}
  }
  return out
}
const advanceSchema=z.strictObject({seconds:z.number().min(1e-6).max(LIMIT).optional(),continuation:name.optional(),until:z.enum(['receipt','telemetry','science','intent']).optional()})
const page={offset:z.int().nonnegative().optional(),limit:z.int().min(1).max(100).optional()}
const general=[
  tool('agency_briefing','Start here. Last delivered evidence, obligations, role, time, deadlines and remaining interventions.',z.strictObject({}),[],briefing,{read:true}),
  tool('query_assets','Page the latest known fleet manifests. Age is elapsed seconds since measurement, not receipt.',z.strictObject({...page,asset:name.optional(),body:name.optional(),kind:z.enum(['ship','site','station']).optional()}),[],(w,_,p)=>{
    const all=Object.values(w.seen).filter(x=>(!p.asset||p.asset===x.id)&&(!p.kind||p.kind===x.kind)&&(!p.body||p.body===x.body))
    const start=p.offset??0,rows=all.slice(start,start+(p.limit??20))
    return {assets:rows.map(x=>({...x,age:w.now-x.measuredAt})),omitted:all.length-rows.length,more:start+rows.length<all.length,units}
  },{read:true}),
  tool('campaign_catalog','Public ephemerides, mission constraints, onboard channels, materials or design catalog. No trajectory or policy solver.',z.strictObject({section:z.enum(['mission','geometry','hardware','materials','sensors','guidance'])}),[],(w,_,p)=>{
    if(w.x&&p.section==='geometry')return profile().chart(w)
    switch(p.section){case 'mission':return {...base(w),blackout:w.blackout};case 'geometry':return {bodies,epoch:w.epoch,units};case 'hardware':return {engines,tanks,equipment};case 'materials':return {catalog:custody.catalog};case 'sensors':return sensorGuide;case 'guidance':return procedureGuide}
  },{read:true}),
  tool('advance_to_decision','Advance seconds, stopping at watches, requested receipt/event, shift or cutoff. Resume partial progress using only continuation and a fresh key/revision.',advanceSchema,[],advance),
]
let registered:Map<string,Tool>|undefined
export function registry(w?:World):Map<string,Tool> {
  if(w?.x)return profile().registry(general)
  if(!registered){
    const tools=[...general,...flight.tools,...radio.tools,...agency.tools,...custody.tools,...industry.tools,...reliability.tools,...strategy.tools,...transport.tools,...campaign.tools]
    registered=new Map(tools.map(t=>[t.name,t]))
    if(registered.size!==tools.length)throw new Error('Duplicate campaign tool')
  }
  return registered
}
export function permitted(role:Role,t:Tool){return !t.roles.length||role==='director'||role==='solo'||t.roles.includes(role)}
function validate(schema:z.ZodObject,input:Data):Data {
  const parsed=schema.safeParse(input)
  if(!parsed.success)fail('ARGUMENTS',z.prettifyError(parsed.error).slice(0,900))
  return parsed.data
}
export function readTool(w:World,who:Access,key:string,args:Data):Data {
  authority(w,who)
  const t=registry(w).get(key)
  if(!t?.read||!permitted(who.role,t))fail('ACCESS','No such read in this assignment')
  return within(w,()=>({...header(w),...executeTool(t,w,who,validate(t.schema,args))}))
}
export function issue(w:World,who:Access,key:string,input:Data,approved=false):Data {
  const t=registry(w).get(key)
  if(!t||t.read)fail('ACCESS','No such write in this assignment')
  const {when,...payload}=input
  const p=validate(t.schema,t.remote?payload:input),timing=t.remote&&when!==undefined?validate(radio.timing,when as Data):undefined
  flight.validateControls(key,p)
  const proposal=agency.authorize(w,who,t,timing?{...p,when:timing}:p,approved)
  if(proposal)return proposal
  if(w.x&&!t.remote)interlock(w,t.name,p)
  return t.remote?radio.submit(w,who,t,p,timing??{}):executeTool(t,w,who,p)
}
export function apply(w:World,who:Access,request:Request):Data {
  return within(w,()=>decision(w,who,request))
}
function decision(w:World,who:Access,request:Request):Data {
  authority(w,who)
  if(w.sealed||w.autonomous||w.now>=w.horizon||w.now>=(w.mission.cutoff??Infinity))fail('CLOSED','Campaign intervention window closed')
  if(request.revision!==w.revision)fail('CONFLICT','Read the current briefing and revise')
  const before=w.now,continuing=request.tool==='advance_to_decision'&&request.args.continuation!==undefined
  if(!continuing)delete w.pending
  const disposition=issue(w,who,request.tool,request.args)
  if(w.now===before){
    const alerts=boundary(w,0,who)
    if(alerts.length)disposition.alerts=alerts
  }
  w.revision++
  log(w,'decision',{tool:request.tool,actor:who.actor,role:who.role,revision:w.revision},{role:who.role})
  if(w.x)return {state:disposition.status??'accepted',campaign:w.id,id:w.id,...disposition,revision:w.revision,time:w.now}
  return {state:disposition.status??'accepted',...disposition,...header(w)}
}

// The phase barrier runs after *all* domains settle their elapsed work. Never
// let one domain observe a neighbor already operating in the next interval.
interface Domain {limit?:(w:World)=>number;advance?:(w:World,dt:number)=>void;due?:(w:World)=>void}
const calendar:Domain[]=[physics,custody,industry,reliability,strategy,transport,agency,flight,radio,campaign]
const phases:Domain[]=[physics,reliability,custody,industry,strategy,transport,agency]
function boundary(w:World,dt:number,who?:Access) {
  if(w.now>=(w.mission.cutoff??Infinity)&&!w.autonomous){w.autonomous=true;log(w,'cutoff',{time:w.now})}
  if(w.x)profile().boundary(w,dt)
  else {
    for(const d of phases)d.due?.(w)
    radio.arrivals(w)
    if(radio.dispatch(w,registry()))industry.due(w)
    flight.due(w);radio.transmit(w);strategy.settleOffers(w)
    campaign.monitor(w,dt)
  }
  return agency.processWatches(w,who)
}
function run(w:World,end:number,who?:Access,until?:string) {
  const domains:Domain[]=w.x?profile().calendar():calendar
  let chained=0
  while(w.now<end) {
    const from=w.events.length
    let next=Math.min(end,w.autonomous?Infinity:w.mission.cutoff??Infinity)
    for(const d of domains)if(d.limit)next=Math.min(next,d.limit(w))
    next=tick(next)
    if(!Number.isFinite(next)||next<w.now)throw new Error(`Invalid calendar boundary ${next} from ${w.now}`)
    const dt=tick(next-w.now)
    if(dt>0){
      w.now=next;chained=0
      for(const d of domains)d.advance?.(w,dt)
    }else if(++chained>128)fail('CHAIN','Same-time work limit reached; no causal progress')
    const alerts=boundary(w,dt,who)
    if(!who)continue
    if(w.autonomous)return {stop:'cutoff'}
    if(w.grants[who.grant].until<=w.now)return {stop:'shift'}
    if(alerts.length)return {stop:'watch',alerts}
    if(until)for(let i=from;i<w.events.length;i++){
      const event=w.events[i]
      if(event.tag===until&&visibleEvent(event,who.role,who.actor))return {stop:until,event:event.seq}
    }
  }
  return {stop:w.now===w.horizon?'horizon':'elapsed'}
}
export function elapse(w:World,seconds:number) {
  if(!(seconds>0)||w.now>=w.horizon)fail('TIME','No remaining interval')
  within(w,()=>{
    boundary(w,0);run(w,Math.min(w.horizon,tick(w.now+seconds)))
    if(w.now===w.horizon)finish(w)
  })
}
function advance(w:World,who:Access,p:z.infer<typeof advanceSchema>) {
  let end:number,until=p.until as string|undefined
  if(p.continuation){
    const c=w.pending
    if(!c||c.revision!==w.revision||c.actor!==who.actor||c.grant!==who.grant||p.continuation!==c.token||p.seconds!==undefined||until!==undefined)fail('CONTINUATION','Stale or foreign continuation')
    end=c.end;until=c.until
  }else {
    if(p.seconds===undefined)fail('TIME','Supply seconds or a continuation')
    end=Math.min(w.horizon,tick(w.now+p.seconds))
  }
  delete w.pending
  const bound=Math.min(end,w.now+30*DAY,w.grants[who.grant].until)
  const result=run(w,tick(bound),who,until)
  if(w.now===w.horizon)finish(w)
  const partial=result.stop==='elapsed'&&end>w.now
  if(partial)w.pending={actor:who.actor,grant:who.grant,revision:w.revision+1,token:'resume'+(w.revision+1),end,until}
  return {...result,remainingSeconds:tick(end-w.now),partial,...(partial?{stop:'slice',state:'partial',continuation:w.pending!.token}:{})}
}
function finish(w:World){
  if(w.outcome!=='active')return
  const coast=(copy:World,seconds:number)=>run(copy,tick(copy.now+seconds))
  if(w.x)profile().finish(w,coast)
  else campaign.finish(w,coast)
  log(w,'terminal',{outcome:w.outcome,unmet:w.unmet},{private:true})
}
export function idle(w:World){
  w.idle ||= !w.spent&&!w.revision
  delete w.pending
  const remaining=tick(w.horizon-w.now)
  if(remaining<=0)return finish(w)
  let span=w.autonomous||w.x?Math.min(remaining,30*DAY):remaining
  if(w.x)for(const boundary of [Number(w.mission.rules.turnover),w.mission.cutoff??Infinity]){
    if(boundary>w.now)span=Math.min(span,tick(boundary-w.now))
  }
  elapse(w,span)
}
export function report(w:World):Data {
  return {...base(w),versions:w.versions,options:w.options,family:w.x?.family??w.options.family,attempts:w.spent,remaining:w.budget-w.spent,
    idle:w.idle,outcome:w.outcome,reason:w.reason,metrics:w.metrics,unmet:w.unmet,tail:w.tail,checks:w.checks,
    ...(w.x?within(w,()=>profile().report(w)):{cost:strategy.spent(w),funding:{credits:w.strategy.credits,incurred:w.strategy.incurred,committed:w.strategy.committed},
      deliveries:transport.deliveries(w),research:w.strategy.receipts}),custody:custody.audit(w),
    reserves:Object.fromEntries(Object.values(w.assets).map(a=>[a.id,custody.snapshot(w,a).free])),
    assets:Object.values(w.assets).map(a=>({id:a.id,status:a.status,body:a.flight.body,crew:a.ship.crew,lost:a.ship.lost,wear:a.wear}))}
}
