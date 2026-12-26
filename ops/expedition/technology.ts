import { DAY, random, type Amounts } from '../endurance/core.ts'
import { engines } from '../../sim/flight.ts'

export const paths=['entry','solar','propulsion','propellant','habitation','landing'] as const
export type Path=typeof paths[number]
export type Construction='mature'|'reinforced'|'light'
export type Verdict='interrupted'|'supported'|'contradicted'|'inconclusive'
export interface Protocol {
  application:string; control:string; observable:string; conditions:string; observations:string[]; flight:boolean
  required:string[]; input:Amounts; seconds:number; watts:number; certifiedPct:number; fee:number
}
// All gains are relative to a simultaneous control; positive is better. The
// certified rating is conservative, not a fitted bonus from the best trial.
export const catalogue:Record<Path,Protocol>={
  entry:{application:'shielded vehicle; tested atmosphere',control:'standard 75 MJ/m² ablator',observable:'reduction in coupon loss (%)',
    conditions:'pulse test at measured flight load, 75 kJ minimum dose per coupon, one control flight per trial',observations:['profile'],flight:true,
    required:['radiator'],input:{electronics:1,metal:2},seconds:7200,watts:1200,certifiedPct:15,fee:220},
  solar:{application:'tracking facility arrays',control:'4 kW reference inverter at Haven distance',observable:'increase in post-exposure Wh (%)',
    conditions:'24 h accelerated irradiance/dose chamber, equal area; calibrated against field dosimeter',observations:['radiation'],flight:false,
    required:['solar'],input:{electronics:1,metal:1},seconds:DAY,watts:220,certifiedPct:12,fee:140},
  propulsion:{application:'tested engine family on standard chemical feed',control:'catalogue chamber and nozzle',observable:'increase in sustained vacuum thrust (%)',
    conditions:'matched scale stands, 4 × 90 s burns each with 3 hot restarts and a cooling interval',observations:[],flight:false,
    required:['pump','radiator'],input:{electronics:1,equipment:1,fuel:12},seconds:10800,watts:900,certifiedPct:5,fee:300},
  propellant:{application:'local refinery, same source cell',control:'72 kg chemical product per 80 kg water',observable:'increase in compatible chemical yield (%)',
    conditions:'two 5 kg samples from local water line; assay and seal compatibility test; 94% accepted yield',observations:['assay'],flight:false,
    required:['refinery'],input:{electronics:1,water:10},seconds:3600,watts:750,certifiedPct:4,fee:200},
  habitation:{application:'powered recycling habitats',control:'occupied water meter; nominal 0.24 kg/person-day',observable:'reduction in net water demand (%)',
    conditions:'48 h continuously occupied duty; paired side-stream condensate collector',observations:[],flight:false,
    required:['habitat'],input:{electronics:1,parts:1},seconds:2*DAY,watts:120,certifiedPct:20,fee:120},
  landing:{application:'autonomous terminal navigation on tested body',control:'guided touchdown residual against surveyed terrain',observable:'increase in tolerable navigation error (%)',
    conditions:'radar footprint and calibrated tracking, independent physical controlled touchdowns over distinct terrain',observations:['radar','tracking'],flight:true,
    required:['tracking'],input:{electronics:1},seconds:5400,watts:400,certifiedPct:25,fee:180},
}
export const builds={
  mature:{input:{parts:2},kg:10,lifeDays:3000,inspectionDays:2400,fee:60,seconds:3600},
  reinforced:{input:{parts:1,electronics:1},kg:6,lifeDays:1500,inspectionDays:1200,fee:140,seconds:7200},
  light:{input:{electronics:2},kg:2,lifeDays:60,inspectionDays:45,fee:190,seconds:7200},
}
export const services={
  commission:{input:{},seconds:3600,watts:500,fee:50},
  inspect:{input:{},seconds:900,watts:180,fee:15},
  service:{input:{parts:1},seconds:3600,watts:400,fee:80},
  refine:{input:{water:80},seconds:10800,watts:2800,fee:35},
}
export interface Conditions {
  engine?:string; doseRate?:number; peakHeat?:number; iceFraction?:number; density?:number; slope?:number; distance?:number
  waterKg:number; personDays:number; lab:number; quality:number; inputLocal:number
}
export interface Reading {
  control:number; candidate:number; unit:string; gainPct:number; uncertaintyPct:number; diagnostics:Amounts; admissible:boolean
}
const rounded=(n:number)=>Math.round(n*1e6)/1e6

/** Paired test benches. Separate fabrication variation from bounded paired
 * instrument error. Calibration error is common to the two channels; repeats
 * never reduce the stated uncertainty. No random cursor or trial-number seed. */
export function measure(path:Path,c:Conditions,seed:number,specimen:string,instrument:string,start:number):Reading {
  const scatter=2*random(seed,'coupon',path,specimen)-1
  const uncertaintyPct=rounded(1+(1-c.quality)*3+(1-c.lab)*12)
  const noise=(2*random(seed,'paired-gauge',instrument,start)-1)*uncertaintyPct
  const gain=(rated:number)=>.01*(rated+scatter+noise)
  const reading=(control:number,candidate:number,unit:string,diagnostics:Amounts,admissible=true,lower=false):Reading=>{
    // The review desk can reproduce the gain using only the returned values.
    control=rounded(control);candidate=rounded(candidate)
    const gainPct=control>0?rounded((candidate/control-1)*(lower?-100:100)):0
    return {control,candidate,unit,diagnostics,admissible,uncertaintyPct,gainPct}
  }
  switch(path){
    case 'entry':{
      // Cycle a weak exposure on the same pair of coupons for a resolvable
      // mass loss, not more replications. Mask large pulses to keep both
      // heaters within 6 MJ of the chamber's 8.64 MJ electrical budget.
      const flightMJm2=7.5*c.peakHeat!,areaM2=Math.min(1,3/flightMJm2)
      const pulses=Math.min(72000,Math.ceil(.075/flightMJm2)),heatMJ=flightMJm2*areaM2*pulses
      const control=heatMJ/75,absorbedMJ=heatMJ*(1-gain(21))
      return reading(control,absorbedMJ/75,'kg lost',{flightMJm2,areaM2,pulses,heatMJ,densityKgM3:c.density!,absorbedMJ},heatMJ>=.075,true)
    }
    case 'solar':{
      const dose=Math.max(0,c.doseRate!),retention=Math.exp(-dose/50000),referenceWh=96*retention
      const outputWh=96*(1+gain(18))*Math.sqrt(retention)
      return reading(referenceWh,outputWh,'Wh',{doseMicroSv:dose,incidentWh:480,controlRetention:retention,candidateRetention:Math.sqrt(retention)},retention>.8)
    }
    case 'propulsion':{
      const engine=engines[c.engine!],exhaust=engine.isp*9.80665
      // A higher-flow injector doesn't improve specific impulse. Divide the
      // fixed charge in proportion to mass flow over equal firing intervals.
      const controlKg=12/(2+gain(10)),candidateKg=12-controlKg
      const control=controlKg*exhaust/360,candidate=candidateKg*exhaust/360
      const restarts=Math.floor(3*c.lab)
      return reading(control,candidate,'N',{seconds:360,restarts,controlKg,candidateKg,fullScaleN:engine.thrust*candidate/control},restarts===3)
    }
    case 'propellant':{
      const assay=c.iceFraction!,control=4.5,product=Math.min(5,control*(1+gain(8)))
      const purity=1-Math.max(0,.1-assay)*.25
      return reading(control,product,'kg fuel',{iceFraction:assay,purity,inputLocal:c.inputLocal,rejectKg:5-product},purity>=.99&&product>=4.7&&c.inputLocal>0)
    }
    case 'habitation':{
      const control=c.waterKg/Math.max(1e-12,c.personDays),candidate=control*(1-gain(26))
      return reading(control,candidate,'kg/person-day',{personDays:c.personDays,waterKg:c.waterKg,collectedKg:(control-candidate)*c.personDays},c.personDays>=2-1e-7&&Math.abs(control-.24)<1e-5,true)
    }
    case 'landing':{
      const residual=c.distance!,slope=Math.abs(c.slope!)
      const control=100/(1+.02*slope+residual/100),candidate=control*(1+gain(33))
      return reading(control,candidate,'m',{residualM:residual,slopeDeg:slope},residual<100&&slope<20)
    }
  }
}
export function verdict(path:Path,minimum:number,r:Reading):Verdict {
  if(!r.admissible||r.gainPct+r.uncertaintyPct<minimum)return 'contradicted'
  if(r.gainPct-r.uncertaintyPct<Math.max(minimum,catalogue[path].certifiedPct))return 'inconclusive'
  return 'supported'
}
