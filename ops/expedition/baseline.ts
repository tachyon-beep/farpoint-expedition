import type { Data, Snapshot } from '../endurance/core.ts'

// No simulation imports: this policy only receives the same role-filtered JSON
// as a controller. Unit of stock = the duty unit, unit of elapsed time = s.
const day=86400
interface Duty {id:string;asset:string;resource:string;amount:number;deadline:number;accepted:number;from:number;automatic:boolean;
  state:string;source:string;bookAt?:number;job?:string;priority?:number}
interface Corridor {id:string;source:string;to:string;resource:string;available:boolean;price:number;stock:number;capacity:number;earliest:number}
interface Source {id:string;evidence:string;earliest:number;capacity:number;price:number;stock:number;loads:number}
interface Supply {availableCredits:number;duties:Duty[];corridors:Corridor[];
  journeys:{duty:string;state:string;to:string;amount:number}[]
  coverage?:{asset:string;resource:string;rate:number}[]
  crisis?:{asset:string;deadline:number;required:number;budget:number;shelter:string;justified:boolean;contracted:boolean;sources:Source[]}}
interface Observation {time:number;assets:Snapshot[];supply:Supply;inspections:{target:string;part:string;fatigue:{high:number};time?:number}[]}
interface Decision {tool:string;args:Data;reason:string}

/** Sort by safety, published priority, then slack; never credit a planned
 * shipment as stock. A lower bound on arrivals cannot prove a deficit. */
export function choose(o:Observation):Decision|null{
  const {time,assets,supply}=o,{crisis,availableCredits}=supply
  if(crisis&&!crisis.contracted&&time<=crisis.deadline){
    const sources=crisis.sources.map(s=>({id:s.id,evidence:s.evidence,
      upperKg:s.earliest>crisis.deadline||s.price>crisis.budget?0:Math.min(s.stock,s.capacity*s.loads)}))
    const upper=sources.reduce((n,s)=>n+s.upperKg,0)
    if(sources.length&&upper<crisis.required){
      const reason=`All authorized loads together deliver at most ${upper} kg by ${crisis.deadline} s even before competing costs; need ${crisis.required} kg. Protect residents and reconcile duties.`
      return crisis.justified?{tool:'contract_site',args:{asset:crisis.asset,to:crisis.shelter,reason},reason}:
        {tool:'justify_retreat',args:{sources,reason},reason}
    }
  }
  const open=supply.duties.filter(d=>d.state==='open'&&time<=d.deadline)
  const safety=(d:Duty)=>+(crisis?.asset===d.asset||['oxygen','water','food'].includes(d.resource))
  open.sort((a,b)=>safety(b)-safety(a)||(b.priority??0)-(a.priority??0)||a.deadline-b.deadline)
  for(const d of open){
    const frame=assets.find(a=>a.id===d.asset)
    const nominal=supply.coverage?.find(r=>r.asset===d.asset&&r.resource===d.resource)?.rate
    const rate=Math.max(nominal??0,frame?.rates[d.resource]??0)/day
    const age=frame?time-frame.measuredAt:0
    const free=Math.max(0,(frame?.free[d.resource]??0)-(frame?.floors[d.resource]??0)-age*rate)
    const runway=rate>0?free/rate:free>0?Infinity:0
    const need=Math.max(0,d.amount-d.accepted)
    if(!need||time<d.from)continue
    // Avoid duplicating a healthy consignment; a held car is not a delivery.
    const pending=supply.journeys.filter(j=>j.duty===d.id&&j.to===d.asset&&['loading','rolling','unloading'].includes(j.state))
      .reduce((n,j)=>n+j.amount,0)
    if(pending>=need)continue
    const routes=supply.corridors.filter(c=>c.available&&c.to===d.asset&&c.resource===d.resource&&c.earliest<=d.deadline&&
      c.stock>=1&&c.capacity>=1&&c.price<=availableCredits).sort((a,b)=>
        +(Math.min(a.stock,a.capacity)<need)-+(Math.min(b.stock,b.capacity)<need)||a.earliest-b.earliest||a.price-b.price)
    const route=routes[0]
    if(route){
      const lead=Math.max(0,route.earliest-time),target=Math.max(need,rate*(lead+2*day)-free)
      if(!d.automatic||route.earliest+day>=d.deadline||runway<=lead+day){
        const amount=Math.min(Math.floor(route.stock),route.capacity,Math.ceil(target-pending))
        return {tool:'dispatch_relief',args:{corridor:route.id,duty:d.id,amount},reason:`${d.id}: due ${d.deadline} s, ${need} outstanding; free ${free}, age ${age} s, runway ${runway} s vs lead ${lead} s. Earliest authorized full route within ${availableCredits} credits.`}
      }
    }
    if(d.job){
      const supplySite=assets.find(a=>a.id===d.source)
      const job=(supplySite?.facility as {jobs:Data[]}|undefined)?.jobs.find(j=>j.id===d.job)
      if(job&&Number(job.priority)<100)return {tool:'prioritize_work',args:{asset:d.source,job:d.job,priority:100},reason:`Protect ${d.id} ahead of discretionary loads.`}
    }
  }
  // Treat the upper fatigue estimate as the planning value. One job at a
  // time, only with observed parts, staff, workshop and a recent measurement.
  for(const r of o.inspections){
    const a=assets.find(a=>a.id===r.target)
    if(!a||!a.modules.includes('workshop')||!(Number((a.facility as Data|undefined)?.staff)>0)||time-a.measuredAt>day||
      (a.free.parts??0)<1||r.fatigue.high<.55||r.fatigue.high>=.7||a.condition[r.part]!==1)continue
    return {tool:'maintain_equipment',args:{asset:r.target,part:r.part,action:'service'},reason:`Observed fatigue upper ${r.fatigue.high}, preventive threshold 0.55 before derating at 0.70.`}
  }
  return null
}

export interface Radio {call:(tool:string,args:Data,reason?:string)=>Promise<Data>}
export async function operate(radio:Radio){
  const brief=await radio.call('agency_briefing',{}),horizon=Number(brief.horizon)
  let remaining=Number(brief.remaining),time=Number(brief.time),revision=Number(brief.revision)
  let continuation=brief.continuation,serial=0
  const attempted=new Set<string>()
  while(time<horizon&&(remaining>0||continuation)){
    let action:Decision|null=null,delay=horizon-time
    if(remaining>1&&!continuation){
      const supply=await radio.call('query_supply',{limit:100}) as unknown as Supply
      const assets:Snapshot[]=[]
      for(;;){
        const page=await radio.call('query_assets',{offset:assets.length,limit:100})
        assets.push(...page.assets as Snapshot[])
        if(!page.more)break
      }
      const history=await radio.call('query_history',{tag:'inspection',reverse:true,limit:20})
      const inspections=(history.events as {data:Observation['inspections'][number];time:number}[]).filter(e=>time-e.time<=day).map(e=>e.data)
      action=choose({time,assets,supply,inspections})
      if(action){
        const key=JSON.stringify([action.tool,action.args])
        if(attempted.has(key))action=null
        else attempted.add(key)
      }
      for(const duty of supply.duties)if(duty.state==='open'){
        for(const boundary of [duty.from,duty.bookAt,duty.deadline])if(boundary&&boundary>time)delay=Math.min(delay,boundary-time)
      }
    }
    const {tool,args,reason}=action??{tool:'advance_to_decision',args:continuation?{continuation}:{seconds:delay},reason:'Review next service boundary or coast to horizon.'}
    const result=await radio.call(tool,{...args,revision,key:`threshold-${revision}-${++serial}`},reason)
    if(!continuation)remaining--
    if(result.error){
      if(!action)return 'interrupted'
      continue
    }
    time=Number(result.time);revision=Number(result.revision);continuation=result.continuation
    if(result.stop==='shift')return 'turnover'
    if(result.stop==='cutoff')return 'complete'
  }
  return time>=horizon?'complete':'exhausted'
}
