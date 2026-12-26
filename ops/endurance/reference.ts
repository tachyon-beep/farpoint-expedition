import { Ledger } from '../../ledger.ts'
import { Rejection } from '../model.ts'
import { DAY, tick, type Access, type Data, type Grant, type Mission, type Options, type Snapshot } from './core.ts'
import { lune, vesper, type Journey } from './navigation.ts'
import { CampaignStore } from './store.ts'
import { defaultAccess } from './world.ts'

export interface Desk {
  query:(tool:string,args?:Data)=>Data; issue:(tool:string,args:Data)=>Data; switch:(grant:Grant)=>void
}
/** Sole interface available to the authored reference. Public body geometry,
 * measured reports and acknowledgements only. No World or evaluation handles. */
export function policy(desk:Desk) {
  const {query,issue}=desk,b=query('agency_briefing'),mission=b.mission as Mission,horizon=Number(b.horizon),epoch=Number(b.epoch)
  const family=mission.rules.family
  let time=Number(b.time)
  function wait(target:number) {
    if(time>=target)return
    let r=issue('advance_to_decision',{seconds:tick(target-time)})
    while(r.partial)r=issue('advance_to_decision',{continuation:r.continuation})
    time=Number(r.time)
    if(time!==target)throw new Rejection('STOP',`Unexpected stop at ${time}, expected ${target}`)
  }
  function work(recipe:string,count=1,at?:number){issue('create_work_order',{asset:'mine',recipe,count,...(at===undefined?{}:{at})})}
  function water(count:number,at=time+3600){
    work('survey');work('mine_ice',count,at);work('separate_ice',count,at+count*4000);work('water',count,at+count*8000)
  }
  function move(asset:string,to:string,resource:string,amount:number){issue('transfer_resources',{asset,to,resource,amount})}
  function book(ship:string,shipment:string,resource:string,amount:number,procedure:string,from:string,to:string,journey:Journey,test=true){
    const {depart,duration,burns}=journey
    issue('create_shipment',{shipment,resource,amount,from,to,due:[depart,tick(depart+duration+DAY)]})
    if(test)issue('register_procedure',{procedure,leg:{from,to,duration,burns},reserve:500,cruiseRestarts:2})
    issue('assign_vehicle',{asset:ship,shipment,departure:depart,arrival:tick(depart+duration)})
    issue('schedule_route',{asset:ship,procedure,version:1,shipment,demonstration:test,...(test?{}:{burns})})
  }
  function certifyLeg(asset:string,procedure:string,shipment:string){
    const {flights}=query('query_transport',{shipment})
    const trip=(flights as Data[]).find(f=>f.phase==='complete')
    if(!trip)throw new Rejection('UNCONFIRMED',`No returned demonstration for ${procedure}: ${JSON.stringify(flights).slice(0,500)}`)
    issue('qualify_route',{asset,procedure,version:1,flight:trip.flight})
  }
  switch(family){
    case 'night-shift':
      issue('configure_facility',{asset:'mine',arrays:'tracking'});water(2);break
    case 'last-tanker':{
      const tanker=(query('query_assets',{asset:'tanker'}).assets as Snapshot[])[0]
      if(tanker.inventory.food<24){
        issue('resolve_demand',{decision:'refuse_supply',reason:'Even complete discharge falls short of 24 kg before first authorized replenishment',evidence:[tanker.seq],required:24,available:tanker.inventory.food})
        issue('rotate_crew',{asset:'habitat',to:'annex',crew:['Ren']})
      }else{
        issue('resolve_demand',{decision:'defer_annex',reason:'Preserve the habitat before the discretionary 20 kg request'})
        move('tanker','habitat','food',26)
      }
      break
    }
    case 'closed-loop':{
      water(2,DAY)
      book('shuttle','First','water',10,'Up','mine','relay',lune(epoch,4*DAY))
      wait(6*DAY);certifyLeg('shuttle','Up','First')
      book('shuttle','Return','metal',1,'Down','relay','mine',lune(epoch,8*DAY,true))
      wait(10*DAY);certifyLeg('shuttle','Down','Return')
      book('shuttle','Second','water',10,'Up','mine','relay',lune(epoch,12*DAY),false)
      break
    }
    case 'long-repair':
      issue('inspect_equipment',{asset:'mine',part:'pump'});wait(1000)
      issue('place_order',{item:'pump',quantity:1,asset:'mine'});wait(3*DAY)
      issue('maintain_equipment',{asset:'mine',part:'pump',action:'replace'});wait(4*DAY);water(2);break
    case 'silent-running':water(2,20*DAY);break
    case 'new-director':{
      const evidence=(query('query_assets',{asset:'pier'}).assets as Snapshot[])[0].seq
      issue('team_note',{text:'Outstanding: transfer 95 kg food from pier to habitat at start of next shift. Restore reserves by day 100.',evidence:[evidence]})
      const {grant}=issue('handover',{successor:'River',reason:'Scheduled day 90 operator rotation',at:90*DAY,evidence:[evidence]})
      wait(90*DAY);desk.switch(grant as Grant)
      const {items:messages}=query('query_team',{section:'messages'})
      if(!Array.isArray(messages)||!messages.length)throw new Rejection('JOURNAL','No shift note received')
      move('pier','habitat','food',95);break
    }
    case 'winter-reserve':issue('configure_feeder',{asset:'bank',peer:'mine',watts:3600,cooling:500});water(1);break
    case 'beyond-haven':
      wait(2*DAY);issue('research',{asset:'mine',study:'season'});water(4,380*DAY);break
    case 'second-window':{
      water(2,DAY);wait(2*DAY);issue('research',{asset:'mine',study:'season'});move('mine','warehouse','water',65)
      const first=vesper(epoch,0),second=vesper(epoch,1)
      book('courier','Pioneer','food',215,'Outbound','depot','settlement',first)
      wait(120*DAY)
      book('freighter','Supply','food',215,'Follow','depot','settlement',second)
      wait(tick(second.depart+DAY));break
    }
    default:throw new Rejection('UNSCORED','No witness for a development world')
  }
  wait(mission.cutoff??horizon)
}
export function certify(options:Options,store?:CampaignStore) {
  const memory=store?undefined:new Ledger(':memory:'),host=store??new CampaignStore(memory!)
  try {
    const start=host.create({...options,roles:['solo']}),id=start.id
    let identity:Access=defaultAccess(start),revision=0,problem:string|undefined
    const commands:{tool:string;time:number;revision:number;state:unknown}[]=[]
    const desk:Desk={
      query:(name,args={})=>host.query(id,identity,name,args),
      issue:(tool,args)=>{
        const r=host.submit(id,identity,{tool,revision,key:'policy'+revision,args})
        revision=Number(r.revision);commands.push({time:Number(r.time),revision,tool,state:r.state});return r
      },
      switch:({actor,role,grant})=>{identity={actor,role,grant}},
    }
    try {policy(desk)} catch(e){if(!(e instanceof Rejection))throw e;problem=e.code+': '+e.message}
    const before=host.get(id),cutoff=before.autonomous?before.revision:undefined
    if(cutoff!==undefined)host.idle(id)
    host.seal(id)
    const report=host.report(id),replay=host.replay(id),resume=cutoff!==undefined?host.replay(id,cutoff):undefined
    const success=!problem&&report.outcome==='success'&&replay.matched&&(!resume||resume.matched)
    const contraction=options.variant==='contraction'
    const classification:'demonstrated'|'infeasible'|'unresolved'=success?(contraction?'infeasible':'demonstrated'):'unresolved'
    const proof=contraction&&success?{certifiedMaximumKg:12,requiredKg:24,deadline:5*DAY,earliestLift:10*DAY,alternative:'demonstrated evacuation'}:undefined
    return {classification,label:'authored public-tool witness',problem,id,commands,report,proof,replay,cutoff,resume}
  } finally {memory?.db.close()}
}
