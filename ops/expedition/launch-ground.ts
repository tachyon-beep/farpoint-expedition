import { z } from 'zod'
import { mass } from '../../sim/flight.ts'
import { refresh } from '../../sim/hardware.ts'
import { norm, sub } from '../../sim/math.ts'
import { engineFactor } from '../../sim/rig.ts'
import { Rejection } from '../model.ts'
import { asset, emit, fail, name, random, tick, tool, uid, type Amounts, type Asset, type Data, type World } from '../endurance/core.ts'
import { cancelTransfer, catalog, free, kg, quantity, room, startTransfer, take } from '../endurance/custody.ts'
import { maintain, service, staff } from '../endurance/industry.ts'
import { battery, clearance, factor } from '../endurance/reliability.ts'
import { connect } from '../endurance/world.ts'
import { record, x, type Desk } from './core.ts'
import { available, charge } from './finance.ts'
import { installed, serviceable } from './engineering.ts'
import { qualified, release, reserve, reserveWorkshop, staffed } from './labor.ts'
import { deploymentFee, facility, manifest, passengers, starter, verifyAmounts } from './launch-base.ts'
import { move } from './workforce.ts'
import * as yard from './yard.ts'

export interface Slot {
  ship:string;at:number;manifest:Amounts;queue:string[];crew:string[];line?:string;worker:string
  readyAt:number;phase:'loading'|'booked'|'armed'|'scrubbed';expires?:number;reason?:string
}
export interface Inspection {site:string;at:number;repair:boolean;fact:number}
const fees={book:500,scrub:0,clear:250,arm:1200,inspect:100,repair:1200,deploy:deploymentFee}
const cycle=14400
// The airless range closes for particle weather, not aerodynamic wind.
// One met bulletin per launch interval, anchored to the planetary clock.
interface Bulletin {fluxIndex:number;opens:number;closes:number;clear:boolean}
function weather(w:World):Bulletin {
  const phase=Math.floor((w.epoch+w.now)/cycle),start=phase*cycle-w.epoch
  const flux=Math.floor(100*random(w.options.seed,'range-weather',phase)),opens=tick(start+600+60*flux),closes=tick(start+cycle)
  return {fluxIndex:flux,opens,closes,clear:w.now>=opens}
}
function hangar(w:World,ship:string){
  const home=w.assets.home,a=w.assets[ship]
  if(!home||!home.ground||!home.links.includes(ship)||!a||a.kind!=='ship'||a.links.length!==1||a.flight.status!=='landed'||a.flight.body!=='haven'
    ||norm(sub(a.flight.r,home.flight.r))>20||Math.abs(home.lat)>5||a.status!=='operational'||a.suspended)fail('RANGE','Require operational ship at the equatorial home range')
  return a
}
function staffedRange(w:World){
  const home=w.assets.home
  if(!service(w,home,'radio')||!service(w,home,'workshop')||!service(w,home,'port'))fail('RANGE','Range communications or ground equipment unavailable')
}
function damage(a:Asset){
  const f=a.flight
  return f.env!.damaged||f.rig!.parts.some(p=>p.failed)
}
// Also catch first touchdown from an inherited orbit or a member of a
// returning assembly. Those hulls may have no independent range departure.
export function needsRecovery(w:World,a:Asset){
  const state=x(w).launch.recovered[a.id]
  return state===false||state===undefined&&a.flight.status==='landed'&&w.checks[`${a.id}:landed:${a.flight.body}`]!==undefined
}
export function ready(w:World,a:Asset){
  const state=x(w).launch
  return a.kind==='ship'&&!a.suspended&&a.flight.status==='landed'&&!state.locked[a.id]&&!state.inspections[a.id]&&!state.deploying[a.id]
    &&!needsRecovery(w,a)&&!damage(a)&&serviceable(a)&&clearance(w,a)==='ready'&&yard.ready(w,a.id)&&!a.power.outage&&a.power.charge>0
    &&!!a.flight.stages[0]?.fuel&&a.flight.plant!.feedOpen&&free(w,a,'fuel')>0&&engineFactor(a.flight)>0
}
function boarding(w:World,p:Slot){
  if(p.crew.length)move(w,'home',p.ship,p.crew)
  p.phase='armed';p.expires=weather(w).closes
}
export function clearanceCheck(w:World,a:Asset){
  const state=x(w).launch
  if(!ready(w,a)||a.stock.line)fail('DISPATCH','Require fueled, serviced, inspected and available vehicle')
  if(a.flight.body!=='haven')return
  const p=state.slot
  if(!p||p.ship!==a.id||p.phase!=='armed'||!weather(w).clear||w.now>=p.expires!)fail('CLEARANCE','Book and arm this ship during the published window')
  hangar(w,a.id);staffedRange(w)
  if(!staffed(w,p.worker)||p.crew.some(id=>!a.ship.crew.includes(id)))fail('CLEARANCE','Crew or range complement changed')
  for(const r in p.manifest)if(!['oxygen','food','water'].includes(r)&&quantity(a,r)+1e-9<p.manifest[r])fail('CLEARANCE','Manifest changed after loading')
  release(w,p.worker);delete state.slot
}
function scrub(w:World,p:Slot,reason:string){
  if(p.line&&w.custody.transfers[p.line].state==='active')cancelTransfer(w,p.line)
  release(w,p.worker);p.phase='scrubbed';p.reason=reason
  emit(w,'home','range_scrub',{ship:p.ship,reason,releaseCredits:fees.clear})
}
function loading(w:World,p:Slot){
  if(p.line){
    const xfer=w.custody.transfers[p.line]
    if(xfer.state==='active')return
    if(xfer.state!=='complete')return scrub(w,p,xfer.reason??'Loading interrupted')
    delete p.line
  }
  const a=w.assets[p.ship],home=w.assets.home
  while(p.queue.length){
    const r=p.queue.shift()!,n=tick(p.manifest[r]-quantity(a,r))
    if(n<=0)continue
    if(free(w,home,r)+1e-9<n||room(a,r)+1e-9<n)return scrub(w,p,'Source or receiving capacity changed')
    try {p.line=startTransfer(w,home,a,r,n)}
    catch(e){if(!(e instanceof Rejection))throw e;scrub(w,p,e.message)}
    return
  }
  if(w.now>=p.readyAt){p.phase='booked';emit(w,'home','range_loaded',{ship:a.id,manifest:p.manifest,massKg:mass(a.flight)})}
}
function book(w:World,a:Asset,load:Amounts,crew:string[]){
  const state=x(w).launch,home=w.assets.home
  if(state.slot||home.stock.line||a.stock.line||state.inspections[a.id])fail('OCCUPIED','Home pad, loading line or vehicle busy')
  staffedRange(w)
  if(!qualified(w,'home','engineer',crew))fail('CREW','Range requires a qualified engineer staying on the ground')
  if(crew.some(id=>!home.ship.crew.includes(id)))fail('CREW','Embark only residents present at home')
  verifyAmounts(load)
  const queue=Object.keys(load),worker=uid(w,'range')
  let seconds=0,cargo=0
  for(const r of queue){
    const n=tick(load[r]-quantity(a,r))
    if(n<=0)continue
    if(n>room(a,r)+1e-9||n>free(w,home,r)+1e-9)fail('LOAD','Insufficient compatible storage or accessible stock: '+r)
    if(!['fuel','oxygen','water','co2'].includes(r))cargo+=n*kg(r)
    const rate=Math.min(factor(w,home,'port'),factor(w,a,'port'),catalog[r].interface==='cargo'?1:factor(w,home,'pump'))
    if(!rate)fail('LOAD','No serviceable loading path')
    seconds+=n*kg(r)/rate
  }
  if(cargo>room(a,'metal')+1e-9)fail('CAPACITY','Manifest exceeds common hold')
  charge(w,fees.book,'Range occupancy')
  reserve(w,'home','engineer',w.horizon+1,worker,crew)
  const p:Slot={ship:a.id,at:w.now,phase:'loading',worker,manifest:load,crew,queue,readyAt:tick(w.now+Math.max(600,Math.ceil(seconds)))}
  state.slot=p;loading(w,p)
  emit(w,'home','range_booking',{ship:a.id,manifest:load,crew,readyAt:p.readyAt})
  return {phase:p.phase,readyAt:p.readyAt,...weather(w)}
}
export const rangeOrder=tool('range_order','Home range: book exclusive pad and load to minimum onboard quantities, then arm and board. Scrub stops work; clear is paid release, not a refund.',
  z.strictObject({ship:name,action:z.enum(['book','arm','scrub','clear']),load:manifest.optional(),crew:passengers.optional()}),['fleet','dynamics','infrastructure'],(w,who,args)=>{
    const scope=w.grants[who.grant].assets
    if(scope&&!scope.includes('home'))fail('FORBIDDEN','Home range outside assignment')
    const state=x(w).launch,p=state.slot
    if(args.action==='book')return book(w,hangar(w,args.ship),args.load??{},args.crew??[])
    if(!p||p.ship!==args.ship)fail('OCCUPANCY','No matching range booking')
    if(args.action==='clear'){
      charge(w,fees.clear,'Clear launch stand')
      if(p.phase!=='scrubbed')scrub(w,p,'Released')
      delete state.slot;emit(w,'home','range_cleared',{ship:p.ship,credits:fees.clear});return {released:true}
    }
    if(args.action==='scrub'){scrub(w,p,'Controller abort');return {released:false}}
    if(p.phase!=='booked'||!weather(w).clear)fail('WINDOW','Await ready booking and published weather opening')
    const a=hangar(w,p.ship)
    staffedRange(w)
    if(!ready(w,a)||!staffed(w,p.worker)||a.stock.line)fail('HOLD','Check recovery, fuel, staffing and engineering clearance')
    if(available(w)<fees.arm)fail('CREDIT','Insufficient launch authority')
    boarding(w,p);charge(w,fees.arm,'Launch clearance')
    emit(w,'home','range_armed',{ship:a.id,until:p.expires,crew:p.crew})
    return {armed:true,until:p.expires}
  })
export const board=tool('range_board','Home met bulletin and pad occupancy, fees and portable facility kit.',z.strictObject({}),[],(w,who)=>{
  const p=x(w).launch.slot,scope=w.grants[who.grant].assets
  if(scope&&!scope.includes('home'))fail('FORBIDDEN','Home range outside assignment')
  return {window:weather(w),site:'home',slot:!p?null:scope&&!scope.includes(p.ship)?{occupied:true}:
    {ship:p.ship,at:p.at,readyAt:p.readyAt,phase:p.phase,reason:p.reason,until:p.expires},
    fees,preparationSeconds:600,handlingKgSecond:1,starter,facility,reactor:'Add 1 kg uranium to requested unload plus ≥0.01 kg reactor fuel for normal operation'}
},{read:true})
export function pad(d:Desk,ship:string,load:Amounts,crew:string[]=[]){
  const r=d.issue('range_order',{action:'book',ship,load,crew})
  d.wait(Number(r.readyAt))
  const bulletin=d.query('range_board'),window=bulletin.window as Bulletin
  if(!window.clear)d.wait(window.opens)
  d.issue('range_order',{action:'arm',ship})
}
function bayAvailable(w:World,a:Asset,site:Asset){
  return a.status==='operational'&&!a.suspended&&!a.flight.controls.throttle&&a.flight.status==='landed'&&
    (a===site?!a.links.length&&a.flight.body!=='haven'&&factor(w,a,'avionics')>0:site.links.includes(a.id)&&service(w,site,'workshop'))
}
function begin(w:World,a:Asset,site:Asset,repair:boolean,prepaid:boolean){
  const state=x(w).launch
  if(a.kind!=='ship'||state.inspections[a.id]||state.deploying[a.id]||state.locked[a.id]||!bayAvailable(w,a,site)||site.power.outage||site.power.charge<=20)fail('WORKSHOP','Require powered field computer or directly connected workshop and stationary ship')
  if(yard.busy(w,a.id)||w.reliability.jobs[a.id]||a.stock.line)fail('BUSY','Complete the existing work or transfer first')
  if(repair){
    const parts=2+a.flight.rig!.parts.filter(p=>p.failed).length
    if(a===site||state.diagnosed[a.id]!==true||free(w,site,'parts')<parts)fail('REPAIR',`Require failed inspection, connected workshop and ${parts} free parts`)
    if(available(w)<fees.repair||staff(w,site)<1||!reserveWorkshop(w,site.id,'frame:'+a.id,'engineer',true))fail('REPAIR','Require uncommitted workshop, labor and repair credits')
    maintain(w,site,1)
    take(w,site,'parts',parts,'airframe repair consumables')
  }
  if(!prepaid)charge(w,repair?fees.repair:fees.inspect,repair?'Airframe recovery and proof run':'Recovery inspection')
  site.power.charge-=20;battery(w,site,20)
  const at=tick(w.now+(repair?7800:600)),event={ship:a.id,site:site.id,at,repair}
  const fact=record(w,'inspection_started',event,a.id)
  state.recovered[a.id]=false;state.inspections[a.id]={site:site.id,at,repair,fact}
  emit(w,site.id,'inspection_started',event)
}
export function inspect(w:World,a:Asset,site:Asset,prepaid=false):void {begin(w,a,site,false,prepaid)}
export const inspectTool=tool('inspect_vehicle','Paid recovery survey and interlock test, 600 s. Use ship itself away from a pad; failed structure requires connected workshop recovery.',
  z.strictObject({asset:name,ship:name,repair:z.boolean().optional()}),['fleet','engineering'],(w,_,p)=>{
    const site=asset(w,p.asset)
    if(site.id!==p.ship&&!site.links.includes(p.ship))fail('WORKSHOP','No directly connected ship')
    begin(w,asset(w,p.ship),site,!!p.repair,false)
    return {completeAt:x(w).launch.inspections[p.ship].at}
  },{remote:'asset'})
export const retrieve=tool('recover_vehicle','Attach an intact landed hull to a working surface facility within 20 m for local turnaround, inspection or retirement.',
  z.strictObject({asset:name,ship:name}),['fleet','engineering'],(w,_,p)=>{
    const site=asset(w,p.asset),a=w.assets[p.ship]
    if(site.kind!=='site'||!a||a.kind!=='ship'||a.status!=='operational'||a.flight.status!=='landed'||a.links.length||!service(w,site,'port')
      ||a.flight.body!==site.flight.body||norm(sub(a.flight.r,site.flight.r))>20||!a.modules.includes('port'))fail('ACCESS','Require local untethered landed ship and functioning ground access')
    connect(w,site.id,a.id);a.ground=site.ground;a.reportAt=w.now
    return {linked:a.id}
  },{remote:'asset'})
export function cost(_w:World,tool:string,p:Data){
  if(tool==='range_order')return fees[p.action as 'book'|'arm'|'clear'|'scrub']
  if(tool==='inspect_vehicle')return p.repair?fees.repair:fees.inspect
  return tool==='deploy_facility'?fees.deploy:0
}
export function groundDue(w:World){
  const state=x(w).launch,p=state.slot
  if(p?.phase==='armed'&&w.now>=p.expires!){p.phase='booked';p.crew=[];delete p.expires;emit(w,'home','clearance_lapsed',{ship:p.ship})}
  if(p&&p.phase!=='scrubbed'){
    if(!staffed(w,p.worker)||!w.assets.home.links.includes(p.ship))scrub(w,p,'Range staffing or vehicle unavailable')
    else if(p.phase==='loading')loading(w,p)
  }
  for(const id in state.inspections){
    const j=state.inspections[id],a=w.assets[id],site=w.assets[j.site]
    const operating=bayAvailable(w,a,site)&&!site.power.outage&&(!j.repair||staffed(w,'frame:'+a.id))
    if(operating&&j.at>w.now)continue
    delete state.inspections[id]
    const f=a.flight
    if(j.repair){
      maintain(w,site,-1);release(w,'frame:'+a.id)
      // Renew strained attachments, not overheated or fatigue-exhausted
      // devices. Serial exposure, isolated breakers and spent starts stay.
      if(operating&&f.heat<.1&&f.plant!.computerK<348){
        f.env!.damaged=false
        for(const part of f.rig!.parts)if(part.failed&&part.load>=1&&part.temperature<348&&(part.fatigue??0)<1){
          part.failed=false;part.load=0
        }
        if(installed(a)){
          refresh(f)
          yard.invalidate(w,id,'Recovered structure needs powered test')
        }
      }
    }
    const passed=operating&&!damage(a)&&f.heat<.1&&f.plant!.computerK<348
    state.diagnosed[id]=!passed&&operating;state.recovered[id]=passed
    const result={ship:id,repair:j.repair,passed,condition:clearance(w,a),heat:f.heat,damage:f.env!.damaged}
    record(w,'vehicle_inspection',result,id,[j.fact]);emit(w,j.site,'vehicle_inspection',result)
  }
}
