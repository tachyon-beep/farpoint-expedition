import { airDensity, density, elevation, slopeAt, spin } from '../../sim/environment.ts'
import { add, clamp, DEG, dot, norm, scale, sub } from '../../sim/math.ts'
import { sunlight } from '../../sim/operations.ts'
import { ephemeris } from '../../sim/orbit.ts'
import { radiationRate } from '../../sim/precision.ts'
import { composition, deposit } from '../../sim/system.ts'
import type { Body, Flight, Vec } from '../../sim/types.ts'
import { DAY, random, type Asset, type World } from '../endurance/core.ts'
import { x } from './core.ts'

export const methods=['tracking','occultation','profile','radiation','radar','imagery','spectrum','sample','drill','assay'] as const
export type Method=typeof methods[number]
export const instruments={
  tracking:{module:'tracking',seconds:360,watts:120,description:'Radio/inertial arc: relative rail and apparent size; local free-fall or surface gravity for mu.'},
  occultation:{module:'tracking',seconds:180,watts:90,description:'Background-source limb attenuation, nominal density at reference height and 5 km.'},
  profile:{module:'lab',seconds:90,watts:60,description:'In situ pressure-head density versus altitude along the probe track.'},
  radiation:{module:'avionics',seconds:600,watts:8,description:'Unshielded onboard dosimetry at three epochs.'},
  radar:{module:'tracking',seconds:120,watts:500,description:'Active altimeter and grade over a 20 m baseline; line of sight and range <= 2,000 km.'},
  imagery:{module:'lab',seconds:60,watts:110,description:'Stereo relief and grade; illuminated line of sight or active lamp within 1 km.'},
  spectrum:{module:'lab',seconds:90,watts:180,description:'Surface frost proxy, not extractable yield; line of sight and range <= 2,000 km.'},
  sample:{module:'drill',seconds:180,watts:200,description:'Landed surface cutter. Optional recover takes a 2 kg serialized core from local material.'},
  drill:{module:'drill',seconds:600,watts:400,description:'Landed borehole test: remaining ice and ore. Optional recover takes a 2 kg core.'},
  assay:{module:'lab',seconds:300,watts:160,description:'Non-destructive ice and ore assay; sample must identify an acquired core in this hold.'},
} as const
export type Location={lat:number;lon:number}
export type Estimate={value:number;error:number;unit:string}
export type Calibration='standard'|'reference'
export interface Measurement {
  values:Record<string,Estimate>;raw:Record<string,{counts:number;quantum:number}>
  quality:number;correlation:string;footprint:{radius:number;unit:'m'}
  validUntil:number|null;frame:string;uncertainty:string;epochs:number[]
}
export interface Exposure extends Location {
  asset:string;body:string;method:Method;calibration:Calibration;start:number;end:number;fact:number;wh:number
  quality:number;recover:boolean;sample?:string;frames:Frame[]
}
interface Frame {at:number;range:number;r?:Vec;v?:Vec;altitude?:number;reading?:number;free?:boolean;landed?:boolean}
export interface Core extends Location {body:string;serial:string;ice:number;ore:number;fact:number;asset:string}

export function separation(a:Location,b:Location){
  const x=Math.sin((a.lat-b.lat)*DEG/2),y=Math.sin((a.lon-b.lon)*DEG/2)
  return 2*Math.asin(Math.sqrt(clamp(x*x+y*y*Math.cos(a.lat*DEG)*Math.cos(b.lat*DEG),0,1)))
}
export function subpoint(f:Flight,b:Body):Location{
  return {lat:Math.atan2(f.r[2],Math.hypot(f.r[0],f.r[1]))/DEG,lon:((Math.atan2(f.r[1],f.r[0])-spin(b)*f.t)/DEG%360+540)%360-180}
}
function position(w:World,id:string,f:Flight){
  const bodies=x(w).system.bodies
  let b=bodies[id],r:Vec=[0,0,0]
  while(b.parent){r=add(r,ephemeris(b.id,f.t,f.precision).r);b=bodies[b.parent]}
  return r
}
function normal(b:Body,p:Location,t:number):Vec{
  const phi=p.lat*DEG,theta=p.lon*DEG+spin(b)*t
  return [Math.cos(phi)*Math.cos(theta),Math.cos(phi)*Math.sin(theta),Math.sin(phi)]
}
function visible(w:World,f:Flight,target:Body,origin:Vec,to:Vec){
  const line=sub(to,origin),length2=dot(line,line)
  for(const b of Object.values(x(w).system.bodies)){
    if(b===target)continue
    const offset=sub(origin,position(w,b.id,f)),u=clamp(-dot(offset,line)/length2,0,1)
    if(norm(add(offset,scale(line,u)))<b.radius-.01)return false
  }
  return true
}
export function isMap(m:Method){return m==='radar'||m==='spectrum'||m==='imagery'}
export function isCore(m:Method){return m==='sample'||m==='drill'}

/** Geometry is sampled by the exposure calendar, never by an acceptance check or a read. */
export function frame(w:World,a:Asset,e:Exposure):Frame|undefined{
  const f=a.flight,b=x(w).system.bodies[e.body],local=f.body===e.body,at=w.now
  const landed=f.status==='landed'||f.status==='pad',radius=norm(f.r)
  if(e.method==='assay')return {at,range:0}
  if(isCore(e.method))return local&&landed&&separation(e,subpoint(f,b))*b.radius<1?{at,range:0}:undefined
  if(e.method==='profile'||e.method==='radiation'){
    if(!local)return
    const reading=e.method==='profile'?airDensity(f,b,f.r,radius,f.t):radiationRate(f)*24
    return {at,range:0,altitude:radius-b.radius,reading}
  }
  const origin=add(position(w,f.body,f),f.r),center=position(w,b.id,f)
  if(isMap(e.method)){
    if(!x(w).system.fields[e.body].solid)return
    const up=normal(b,e,f.t),offset=scale(up,b.radius+elevation(b.id,e.lat,e.lon)),spot=add(center,offset)
    const line=sub(origin,spot),range=norm(line)
    if(range>2e6||dot(line,up)<-.01||range>1&&!visible(w,f,b,origin,spot))return
    if(e.method==='imagery'&&range>1000&&(!sunlight(b.id,offset,f.t,f.precision)||dot(up,spot)>0))return
    return {at,range}
  }
  if(local){
    if(e.method==='occultation'&&radius<=b.radius+10)return
    return {at,range:radius,r:[...f.r],v:[...f.v],landed,free:f.status==='flying'&&!f.controls.throttle&&!f.precision?.ionWatts&&radius>b.radius+b.atmosphere}
  }
  const range=norm(sub(center,origin))
  if(range<=b.radius||!visible(w,f,b,origin,center))return
  return {at,range}
}

/** The material line and the bore rig share precisely one finite reservoir per cell. */
export function depositAt(w:World,body:string,lat:number,lon:number){
  const src=deposit(body,lat,lon)
  return w.industry.deposits[src.key]??={key:src.key,ice:src.kg,ore:src.ore,bearing:src.bearing,fraction:src.grade}
}

function angularSize(e:Exposure,b:Body){
  if(!isMap(e.method))return isCore(e.method)||e.method==='assay'?1:0
  const beam=e.method==='radar'?.0002:e.method==='imagery'?.00008:.0006
  return Math.min(Math.ceil(Math.PI*b.radius),Math.max(5,Math.ceil(Math.max(...e.frames.map(f=>f.range))*beam)))
}

/** A channel's scale is a power-of-ten bin, not the unknown exact value times a published percentage. */
export function readings(w:World,e:Exposure,core?:Core):Measurement{
  const b=x(w).system.bodies[e.body],frames=e.frames,first=frames[0],mid=frames[1],last=frames[2]
  const reference=e.calibration==='reference',method=e.method,radius=angularSize(e,b)
  // An angular detector tile is public. Never publish the extraction grid key:
  // its column count depends on the unmeasured radius.
  const area=radius?`${e.body}:${Math.round(e.lat)}:${(Math.round(e.lon*Math.cos(e.lat*DEG))+360)%360}`:e.body
  const epoch=Math.floor((w.epoch+e.start)/DAY)
  const correlation=[e.asset,instruments[method].module,area,e.calibration,epoch].join('/')
  const raw:Measurement['raw']={},values:Measurement['values']={}
  const quality=e.quality*(reference?1:.85),seed=w.options.seed
  function measure(key:string,value:number,unit:string,floor:number,relative=0,signed=false){
    const scale=Math.max(floor,relative*10**Math.ceil(Math.log10(Math.max(Number.MIN_VALUE,Math.abs(value)))))
    const error=scale*(reference?.5:1),quantum=error/10
    const gain=2*random(seed,'instrument-zero',correlation,key)-1
    const shot=2*random(seed,'detector',e.asset,area,method,key,w.epoch+e.start)-1
    // An untrimmed, derated transducer can exceed its nominal error band.
    const drift=reference?0:(1-e.quality)*8
    const n=Math.round((value+error*(drift+.75*gain+.2*shot))/quantum)
    const counts=signed?n:Math.max(0,n)
    raw[key]={counts,quantum};values[key]={value:counts*quantum,error,unit}
  }
  switch(method){
    case 'tracking':{
      measure('radius',b.radius,'m',1,.0005)
      measure('range',last.range,'m',1,.0005)
      if(b.parent){
        const rail=ephemeris(b.id,w.epoch+last.at,w.assets[e.asset].flight.precision)
        measure('distance',norm(rail.r),'m',1,.001)
        measure('speed',norm(rail.v),'m/s',.01,.001)
        measure('longitude',Math.atan2(rail.r[1],rail.r[0])/DEG,'deg',.1,0,true)
      }
      // A distant point does not reveal its own mass. Integrate the change of local
      // velocity against the inverse-square field (Simpson over a coast arc).
      if(first.free&&mid.free&&last.free){
        const field=(f:Frame)=>scale(f.r!,-1/norm(f.r!)**3)
        const basis=scale(add(add(field(first),scale(field(mid),4)),field(last)),(last.at-first.at)/6)
        const mu=dot(sub(last.v!,first.v!),basis)/dot(basis,basis)
        if(mu>0&&Number.isFinite(mu))measure('mu',mu,'m³/s²',1,.0025)
      }else if(frames.every(f=>f.landed))measure('mu',b.mu,'m³/s²',1,.003)
      break
    }
    case 'occultation':
      measure('density',density(b,0),'kg/m³',.00001,.01)
      measure('density5000m',density(b,5000),'kg/m³',.00001,.01)
      for(const [gas,fraction] of Object.entries(composition(b.id)))measure(gas,fraction,'fraction',.015)
      break
    case 'profile':case 'radiation':{
      const profile=method==='profile'
      for(const [i,f] of frames.entries()){
        measure('altitude'+i,f.altitude!,'m',1,.0005,true)
        measure('reading'+i,f.reading!,profile?'kg/m³':'µSv/day',profile?.000001:.01,.003)
      }
      const key=profile?'density':'doseRate'
      values[key]=values.reading2
      break
    }
    case 'radar':case 'imagery':{
      const coarse=method==='imagery'?2:1
      measure('elevation',elevation(b.id,e.lat,e.lon),'m',coarse*(1+radius/50),0,true)
      measure('slope',slopeAt(b,e.lat,e.lon),'deg',coarse*(.5+radius/200))
      break
    }
    case 'spectrum':{
      const frost=deposit(e.body,e.lat,e.lon)
      // The shallow veneer can be distinct from a depleted or lean seam underneath.
      const veneer=random(seed,'veneer',frost.key)
      measure('surfaceIce',.65*frost.grade+.35*veneer,'kg/kg',.07)
      break
    }
    case 'sample':case 'drill':{
      const d=depositAt(w,e.body,e.lat,e.lon)
      measure('iceFraction',d.ice/Math.max(1,d.ice+d.ore),'kg/kg',method==='drill'?.025:.1)
      if(method==='drill'){
        measure('ice',d.ice,'kg',.5,.01);measure('ore',d.ore,'kg',.5,.01)
      }
      break
    }
    case 'assay':
      measure('iceFraction',core!.ice/2,'kg/kg',.01);measure('oreFraction',core!.ore/2,'kg/kg',.01)
      break
  }
  const validity=method==='tracking'?DAY:method==='radar'||method==='imagery'?365*DAY:method==='assay'?null:method==='profile'||method==='radiation'?3600:DAY
  return {raw,values,correlation,quality,footprint:{radius,unit:'m'},validUntil:validity===null?null:e.end+validity,
    frame:method==='tracking'?'body-centred inertial; rail longitude from +X, +Z north':'body-fixed degrees, east positive',
    uncertainty:'nominal absolute half-width; includes shared zero offset, not drift on a derated standard calibration',
    epochs:frames.map(f=>f.at)}
}
