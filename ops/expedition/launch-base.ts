import { z } from 'zod'
import { groundVelocity, spin, terrainHeight } from '../../sim/environment.ts'
import { DEG, norm, sub } from '../../sim/math.ts'
import { DAY, asset, emit, fail, name, tick, tool, uid, type Amounts, type Asset, type World } from '../endurance/core.ts'
import { catalog, free, release, reserve, take } from '../endurance/custody.ts'
import { Rejection } from '../model.ts'
import { move as deliver, validate } from '../endurance/custody-ledger.ts'
import { due as dispatch, service } from '../endurance/industry.ts'
import { massOf } from '../endurance/recipes.ts'
import { battery, duty, factor } from '../endurance/reliability.ts'
import { addAsset, connect } from '../endurance/world.ts'
import { record, x, type Desk } from './core.ts'
import { charge } from './finance.ts'
import { chosenSite } from './survey.ts'
import { move } from './workforce.ts'
import { busy } from './yard.ts'

export const starter:Amounts={module:18,equipment:4,parts:4}
export const facility=['habitat','radio','port','pump','robot','warehouse','workshop','assembler','lab','drill','refinery','reactor','battery','radiator','tracking','robot']
export const deploymentFee=1600
const startupWh=120, capacity=100000, acceptance=900, generatorRate=.01/DAY
export const manifest=z.record(name,z.number().positive()).refine(load=>Object.keys(load).length<=Object.keys(catalog).length,'Manifest too long')
export const passengers=z.array(name).max(4).refine(l=>new Set(l).size===l.length,'Duplicate passenger')
export interface Deployment {
  site:string;ship:string;job:string;unload:Amounts;crew:string[];claims:string[];at:number;ends:number
  lat:number;lon:number;fact:number;fuel:number;phase:'unloading'|'anchoring'|'testing'
}
export interface Installation {asset:string;at:number;body:string;lat:number;lon:number;fact:number}
function position(w:World,a:Asset){
  const f=a.flight,b=x(w).system.bodies[f.body],r=norm(f.r)
  const lat=Math.atan2(f.r[2],Math.hypot(f.r[0],f.r[1]))/DEG
  const lon=((Math.atan2(f.r[1],f.r[0])-spin(b)*f.t)% (2*Math.PI)/DEG+540)%360-180
  if(Math.abs(r-b.radius-terrainHeight(b,f.r,f.t,r))>.5||norm(sub(f.v,groundVelocity(b,f.r)))>.1)fail('ANCHOR','Require safe rest on rotating terrain')
  return {lat,lon}
}
function clear(w:World,a:Asset){
  for(const id of w.industry.ids){
    const other=w.assets[id]
    if(other.kind==='site'&&other.flight.body===a.flight.body&&norm(sub(a.flight.r,other.flight.r))<100)return false
  }
  return true
}
function powered(w:World,a:Asset) {
  const f=a.flight,p=f.plant!
  return a.kind==='ship'&&a.status==='operational'&&f.status==='landed'&&!f.env!.damaged&&!a.suspended&&!a.power.outage&&a.power.charge>0
    &&p.powered&&p.bus.payload&&p.bus.radio&&p.antenna!=='off'&&!p.reset&&p.feedOpen&&p.bus.life&&a.modules.includes('port')
    &&factor(w,a,'radio')&&factor(w,a,'port')&&factor(w,a,'seal')&&!a.stock.line&&!a.links.length&&!f.controls.throttle
}
export function verifyAmounts(goods:Amounts) {
  for(const r in goods){
    const n=goods[r];validate(r,n)
    if(tick(n)!==n)fail('PRECISION','Whole milligrams or whole items only')
  }
}
export const deployTool=tool('deploy_facility','Land at a justified survey choice. Unload the starter kit plus specified stores, anchor, activate and test. Transfer optional crew only after acceptance.',
  z.strictObject({asset:name,site:name,unload:manifest,crew:passengers.optional()}),['infrastructure','fleet'],(w,_,p)=>{
    const a=asset(w,p.asset),state=x(w).launch,crew=p.crew??[],load=p.unload
    if(!powered(w,a)||a.power.charge<=startupWh||state.deploying[a.id]||state.inspections[a.id])fail('DEPLOY','Require idle powered lander, open feed, radio, payload, port and over 120 Wh')
    if(Object.hasOwn(w.assets,p.site)||busy(w,p.site)||Object.values(state.deploying).some(d=>d.site===p.site))fail('REGISTRY','Installation name unavailable')
    const {lat,lon}=position(w,a),f=a.flight
    if(!chosenSite(w,f.body,lat,lon))fail('SURVEY','Require prior measurements and justified choice near landing')
    if(!clear(w,a))fail('CLEARANCE','Keep 100 m clear of existing installations')
    verifyAmounts(load)
    if(massOf(load)>capacity||!(load.uranium>=.01))fail('STORES','Provide at least .01 kg of reactor fuel and fit the 100 t warehouse')
    if(crew.some(id=>!a.ship.crew.includes(id))||crew.length&&(!(load.water>0)||!(load.food>0)||!(load.oxygen>=crew.length)))fail('HABITAT','Require embarked residents, water, food and 1 kg oxygen per person')
    if(a.ship.crew.length&&free(w,a,'oxygen')-(load.oxygen??0)<a.ship.crew.length)fail('PRESSURE','Leave at least 1 kg oxygen per occupant in the lander')
    const work=massOf(load)+massOf(starter),seconds=Math.ceil(work/factor(w,a,'port')),fuel=tick(generatorRate*(seconds+3600+acceptance)+.000001)
    const goods:Amounts={...load}
    for(const r in starter)goods[r]=(goods[r]??0)+starter[r]
    for(const r in goods){
      const required=goods[r]+(r==='uranium'?fuel:0)
      if(free(w,a,r)+1e-9<required)fail('STORES',`Need ${required} accessible ${r} including starter and generator fuel`)
    }
    charge(w,deploymentFee,'Portable installation and commissioning')
    take(w,a,'uranium',fuel,'portable reactor startup cartridge')
    const at=tick(w.now+seconds),ends=tick(at+3600+acceptance),job=uid(w,'install'),claims=[]
    for(const r in goods)claims.push(reserve(w,a,r,tick(goods[r]),ends+1,job))
    a.power.charge-=startupWh;battery(w,a,startupWh)
    const event={site:p.site,job,lat,lon,at,ends,workKg:work,starter,unload:load,crew,startupWh,reactorKg:fuel}
    const fact=record(w,'starter_deployment',event,a.id)
    state.deploying[a.id]={site:p.site,ship:a.id,job,claims,unload:load,crew,lat,lon,at,ends,fact,fuel,phase:'unloading'}
    emit(w,a.id,'starter_deployment',event)
    return event
  },{remote:'asset'})
function finish(w:World,d:Deployment,interrupted:boolean) {
  const a=w.assets[d.ship],state=x(w).launch
  delete state.deploying[a.id]
  for(const id of d.claims)if(w.custody.claims[id].state==='confirmed')release(w,a,id)
  if(interrupted){
    record(w,'deployment_interrupted',{job:d.job,phase:d.phase},a.id,[d.fact]);emit(w,a.id,'deployment_interrupted',{job:d.job,phase:d.phase});return
  }
  const serials:string[]=[]
  for(const r in starter){
    const items=a.stock.lots[r].items!
    for(let i=0;i<starter[r];i++)serials.push(items[i].serial)
    take(w,a,r,starter[r],'installed:'+d.site)
  }
  // Site dry mass must equal the surrendered kit, not the defaults of a
  // new sandbox asset. Hub 1250 + port 75 + battery 45 + cabin 480 + 70.
  const site=addAsset(w,{id:d.site,kind:'site',lat:d.lat,lon:d.lon,body:a.flight.body,ground:false,capacity,cadence:a.cadence,
    inventory:{water:0,oxygen:0},modules:facility,design:{name:d.site,payload:70,legs:false,chutes:0,shield:false,stages:[],
      build:{modules:[{kind:'port',at:[0,0,2.5]},{kind:'battery',at:[0,0,.5]},{kind:'cabin',at:[0,0,-.5]}]}}})
  connect(w,site.id,a.id)
  for(const r in d.unload)deliver(w,a,site,r,d.unload[r])
  duty(w,a,'port',massOf(d.unload)+massOf(starter),massOf(d.unload)+massOf(starter))
  dispatch(w)
  if(!service(w,site,'radio')||!service(w,site,'robot')||!service(w,site,'reactor'))fail('ACCEPTANCE','Portable installation failed its powered test')
  // 1 kg/s winch, one hour anchoring, charge through the 95% inverter
  // and an acceptance run at the refinery's rated demand. Metered by
  // the dedicated startup cartridge, before normal site dispatch begins.
  const workKg=massOf(starter)+massOf(d.unload)
  const handlingWh=workKg*.1,anchorWh=800,testWh=3500*acceptance/3600
  const event={site:d.site,ship:a.id,job:d.job,lat:d.lat,lon:d.lon,serials,unload:d.unload,reactorKg:d.fuel,
    acceptanceSeconds:acceptance,handlingWh,anchorWh,testWh,chargeWh:site.power.charge,generatedWh:handlingWh+anchorWh+testWh+site.power.charge/.95}
  const fact=record(w,'facility_commissioned',event,site.id,[d.fact])
  state.sites[site.id]={asset:a.id,at:w.now,body:a.flight.body,lat:d.lat,lon:d.lon,fact}
  emit(w,site.id,'facility_commissioned',event)
  if(d.crew.length){
    try {move(w,a.id,site.id,d.crew)}
    catch(e){
      if(!(e instanceof Rejection))throw e
      emit(w,site.id,'boarding_held',{ship:a.id,crew:d.crew,reason:e.message})
    }
  }
  a.reportAt=w.now
}
export function commissioning(w:World) {
  const state=x(w).launch
  for(const id in state.deploying){
    const d=state.deploying[id],a=w.assets[id]
    if(!powered(w,a)||Object.hasOwn(w.assets,d.site)||busy(w,d.site)||d.crew.some(id=>!a.ship.crew.includes(id))||d.claims.some(id=>{
      const c=w.custody.claims[id];return c.state!=='confirmed'||c.displaced>1e-9
    }))finish(w,d,true)
    else if(w.now>=d.ends)finish(w,d,!clear(w,a))
    else if(w.now>=d.at){
      d.phase=d.phase==='unloading'?'anchoring':'testing'
      d.at=d.phase==='anchoring'?tick(d.ends-acceptance):d.ends
      emit(w,id,'deployment_progress',{job:d.job,phase:d.phase,until:d.at})
    }
  }
}
export function deploy(d:Desk,ship:string,site:string,unload:Amounts,crew:string[]=[]){
  d.issue('deploy_facility',{asset:ship,site,unload,crew})
  d.wait(d.now()+Math.ceil(massOf(unload)+massOf(starter))+7200)
}
