import { advanceDomain } from '../../sim/clock.ts'
import { spin } from '../../sim/environment.ts'
import { engines, event, mass, telemetry } from '../../sim/flight.ts'
import { add, clamp, dot, G0, norm, scale, sub } from '../../sim/math.ts'
import { panelPower } from '../../sim/operations.ts'
import { bodies, bodyList, coastLimit, elements, ephemeris, patch, propagate } from '../../sim/orbit.ts'
import { terrainLimit } from '../../sim/system.ts'
import { advancePlant, plantDraw } from '../../sim/plant.ts'
import { exposure, ION_EXHAUST, ION_NEWTONS_PER_WATT, makePrecision, patchedSky, perturbations, precisionSky } from '../../sim/precision.ts'
import { coolingTime, engineFactor, finishRig, properties, stepServices } from '../../sim/rig.ts'
import { compose, fromBody, toBody, type Quaternion } from '../../sim/rotation.ts'
import { loseCrew, provisions } from '../../sim/universe.ts'
import type { Flight, State, Vec } from '../../sim/types.ts'
import { DAY, emit, stat, tick } from './core.ts'
import { auxiliary, free } from './custody.ts'
import type { Asset, Data, Setup, World } from './core.ts'
import { battery, factor, ignition } from './reliability.ts'
import { profile } from '../expedition/bridge.ts'

// Persist the start of an uninterrupted Kepler arc. Repeatedly deriving a
// new osculating ellipse at unrelated radio instants loses transfer accuracy.
interface Arc extends State { t:number; body:string; end:State; until:number }
export interface Physics {
  arcs:Record<string,Arc>; firing:Record<string,boolean>
  packs:Record<string,{nominal:number;usable:number}>
}
export function init():Physics { return {arcs:{},firing:{},packs:{}} }
export function setup(w:World,a:Asset,config:Setup) {
  const f=a.flight
  const precision=f.precision ?? makePrecision(f,w.options.seed)
  precision.mode=(config.precision ?? w.options.precision) ? 'perturbed' : 'patched'
  f.t=w.epoch+w.now
  if(a.kind==='ship') w.physics.packs[a.id]={nominal:a.power.capacity,usable:a.power.capacity}
}

interface Domain {
  root:Asset; members:Asset[]; lo:number; hi:number; circular:boolean
}
const order=(a:Asset,b:Asset)=>a.id<b.id?-1:a.id>b.id?1:0
const rank=(a:Asset)=>a.kind==='site'?0:a.kind==='station'?1:2
const burning=(f:Flight)=>!!(f.controls.throttle && f.stages[0]?.fuel && engineFactor(f))
const analytic=(f:Flight)=>f.status==='flying' && f.precision?.mode!=='perturbed' && !f.precision?.ionWatts && !burning(f)
const floor=(f:Flight)=>Math.max(bodies[f.body].atmosphere,f.env||f.precision?.mode==='perturbed'?terrainLimit(f.body):0)
const same=(x:Vec,y:Vec)=>x[0]===y[0] && x[1]===y[1] && x[2]===y[2]
const zero:Vec=[0,0,0]

// The root is the actuator in use, or the fixed installation. Membership is
// transitive. Only the root carries the rest of the assembly's mass.
function domains(w:World,bounds:boolean) {
  const groups:Domain[]=[], used=new Set<string>()
  for(const a of Object.values(w.assets).sort(order)) {
    if(a.status!=='operational'||used.has(a.id)) continue
    const members=[a]
    if(a.links.length) {
      used.add(a.id)
      for(const s of members) for(const id of s.links) {
        if(!used.has(id) && w.assets[id].status==='operational') {used.add(id);members.push(w.assets[id])}
      }
      members.sort((x,y)=>rank(x)-rank(y)||Number(burning(y.flight))-Number(burning(x.flight))||order(x,y))
    }
    const root=members[0], f=root.flight, b=bodies[f.body]
    let lo=b.radius,hi=Infinity,circular=false
    if(bounds && analytic(f) && norm(f.r)>b.radius+b.atmosphere) {
      const o=elements(f,b)
      lo=b.radius+Math.max(o.periapsis,0);hi=b.radius+(o.apoapsis??Infinity)
      circular=o.eccentricity<1e-11 && o.inclination<1e-9
    }
    groups.push({root,members,lo,hi,circular})
  }
  return groups
}

// A cabin is 3 m across. Hard links and stationary pads are not independent
// hulls. Ground contact is rated by the terrain integrator instead.
const hull=3, dangerous=4
function approach(x:Domain,y:Domain) {
  const f=x.root.flight,g=y.root.flight
  if(f.body!==g.body || f.status!=='flying' || g.status!=='flying' || x.lo>y.hi+hull || y.lo>x.hi+hull) return Infinity
  if(x.circular && y.circular && Math.abs(x.lo-y.lo)<1e-6) return Infinity
  const dr=sub(g.r,f.r),dv=sub(g.v,f.v),d=norm(dr),speed=norm(dv)
  if(!speed && !d && analytic(f) && analytic(g)) return Infinity
  // For central fields |a(r)-a(s)| <= 2 mu |r-s|/min(|r|,|s|)^3.
  // Bound displacement by d/2, so separation never exceeds 1.5 d.
  const mu=bodies[f.body].mu
  const relative=analytic(f)&&analytic(g) ? 3*mu*d/Math.min(x.lo,y.lo)**3 : 16*mu/bodies[f.body].radius**2
  const gap=Math.max(0,Math.min(d/2,d-hull))
  if(d<=hull+1e-5) {
    if(speed<dangerous && relative<.1) return Math.min(60,(dangerous-speed)/Math.max(.001,relative))
    return .02
  }
  return Math.max(.02,2*gap/(speed+Math.sqrt(speed*speed+2*relative*gap)))
}

function rotated(r:Vec,angle:number):Vec {
  const c=Math.cos(angle),s=Math.sin(angle)
  return [r[0]*c-r[1]*s,r[0]*s+r[1]*c,r[2]]
}
function position(f:Flight,dt:number) {
  const b=bodies[f.body]
  return f.status==='flying'?propagate(f,b.mu,dt).r:rotated(f.r,spin(b)*dt)
}

// Search the fast side of the local arc. A sign change brackets a limb;
// near a possible tangent search both halves even if the ends agree. This
// catches an eclipse that starts and ends within a single housekeeping step.
function daylight(f:Flight,h:number) {
  const b=bodies[f.body], orbital=f.status==='flying', precise=f.precision?.mode==='perturbed'
  if(!b.parent && !precise) return h
  // Exact disk tangencies for coplanar, circular, prograde planet orbits.
  // The second angle is the finite distance from the planet to Sol.
  if(orbital && !precise && b.parent==='sol' && !b.inclination && !f.r[2] && !f.v[2]) {
    const radius=norm(f.r), n=Math.sqrt(b.mu/radius**3)
    if(Math.abs(f.v[0]+n*f.r[1])+Math.abs(f.v[1]-n*f.r[0])<1e-8) {
      const tau=2*Math.PI,rail=Math.sqrt(bodies.sol.mu/b.distance**3)
      const phase=Math.atan2(f.r[1],f.r[0])-b.phase*Math.PI/180-(f.t%(tau/rail))*rail
      const limb=Math.asin(b.radius/radius)+Math.asin(b.radius/b.distance)
      for(const angle of [limb,-limb]) {
        const eta=((angle-phase)%tau+tau)%tau/(n-rail)
        if(eta>1e-8) h=Math.min(h,eta)
      }
      return h
    }
  }
  const sky=precise?precisionSky:patchedSky
  const shadow=(dt:number)=>sky(f.body,dt?position(f,dt):f.r,f.t+dt).shadow
  const r=norm(f.r), angular=orbital?Math.max(norm(f.v)/r,Math.sqrt(b.mu/r**3)):spin(b)
  const curvature=4*r*(angular+2e-6)**2 + (b.parent && bodies[b.parent].parent ? 4*bodies[b.parent].mu/b.distance**2 : 0)
  function first(lo:number,left:number,hi:number,right:number):number {
    const width=hi-lo
    if((left>0)!==(right>0)) {
      for(let i=0;i<28 && hi-lo>1e-6;i++) {
        const middle=lo+(hi-lo)*clamp(left/(left-right),.1,.9), value=shadow(middle)
        if((value>0)===(left>0)) {lo=middle;left=value}
        else {hi=middle;right=value}
      }
      return hi
    }
    if(width<.02 || Math.min(Math.abs(left),Math.abs(right))>curvature*width*width/8) return Infinity
    const mid=(lo+hi)/2, value=shadow(mid)
    // Near a distant limb the signed tangent margin can be tiny for an
    // entire orbit. A monotone segment needs no search for an interior peak.
    if(value>=Math.min(left,right) && value<=Math.max(left,right) && Math.min(Math.abs(left),Math.abs(right))>4*Math.abs(left-2*value+right)) return Infinity
    const start=first(lo,left,mid,value)
    return Number.isFinite(start)?start:first(mid,value,hi,right)
  }
  return Math.min(h,first(0,shadow(0),h,shadow(h)))
}

function solarSpan(f:Flight) {
  const b=bodies[f.body],r=norm(f.r)
  return f.status==='flying'?Math.min(900,.45*r/Math.max(norm(f.v),Math.sqrt(b.mu/r))):Math.min(3600,b.rotation/16)
}
/** Duration in seconds, for the facility grid's separate power calendar. */
export function sunlightLimit(a:Asset) {
  const f=a.flight
  return Math.max(.000001,daylight(f,solarSpan(f)))
}

// Include rail motion in the perturbed bound, without exposing the Encke
// integration substep as a fleet-wide calendar event.
function encounter(f:Flight) {
  const b=bodies[f.body], r=norm(f.r), v=norm(f.v), s=f.stages[0]
  const powered=burning(f)?engines[s.engine].thrust*s.engines/(mass(f)-s.fuel):0
  const g=6*b.mu/(r*r)+powered+(f.precision?.ionWatts??0)*ION_NEWTONS_PER_WATT/1250
  const bound=(gap:number,speed:number,a:number)=>gap<=0?0:2*gap/(speed+Math.sqrt(speed*speed+2*a*gap))
  let dt=Math.min(bound(r/2,v,g),bound(r-b.radius-floor(f),v,g))
  if(b.parent) dt=Math.min(dt,bound(b.soi-r,v,g))
  for(const c of bodyList()) if(c.parent===b.id) {
    const rail=ephemeris(c.id,f.t,f.precision)
    dt=Math.min(dt,bound(norm(sub(f.r,rail.r))-c.soi,norm(sub(f.v,rail.v)),g+4*b.mu/c.distance**2+2*c.mu/c.soi**2))
  }
  return Math.max(.05,dt)
}

// coastLimit has a 0.1 s minimum for the classic clock. Re-bracket the
// actual change of frame in that final arc to the first representable tick.
function keplerLimit(f:Flight) {
  const h=coastLimit(f,f.env?terrainLimit(f.body):0)
  if(h>.101) return h
  const crossed=(s:number)=>patch({...propagate(f,bodies[f.body].mu,s),t:f.t+s,body:f.body,precision:f.precision})
  if(!crossed(h)) return h
  let l=0,r=h
  while(r-l>1e-8) {
    const mid=(l+r)/2
    if(crossed(mid)) r=mid
    else l=mid
  }
  return r
}
function flow(w:World,a:Asset) {
  const f=a.flight,s=f.stages[0],p=f.plant!
  let use=p.feedOpen && p.faults.leak ? .04*p.severity : 0
  if(burning(f)) {
    const e=engines[s.engine]
    use+=s.engines*e.thrust*f.controls.throttle*factor(w,a,'engine')*engineFactor(f)/(e.isp*G0)
  }
  return use
}
function lifeLimit(a:Asset) {
  const f=a.flight,p=f.plant!,people=a.ship.crew.length
  if(!people || f.status==='pad') return Infinity
  const live=p.bus.life && p.powered, recycle=live && p.recycle
  const starving=a.ship.supplies>0?a.ship.supplies*DAY/people:DAY-a.ship.starvation
  const water=p.water>0?p.water*DAY/(3*people*(recycle?.08:1)):Infinity
  const rt=8.314*p.cabinK/(3*people), oxygen=p.oxygen-14000*.032/rt, co2=2000*.044/rt-p.co2
  if(oxygen<=0 || co2<=0 || p.cabinK<255 || p.cabinK>322) return Math.min(starving,p.stress<120?120-p.stress:600-p.stress)
  return Math.min(starving,water,p.water?Infinity:144*((p.stress<120?120:600)-p.stress),
    oxygen*DAY/(people*(recycle?.19:.84)),live?Infinity:co2*DAY/people)
}

/** Absolute mission time. No local thermal or precision timestep is charged
 * to other domains unless there can be an external consequence. */
export function limit(w:World) {
  const groups=domains(w,true)
  let dt=Infinity
  for(let i=0;i<groups.length;i++) {
    const d=groups[i], f=d.root.flight, b=bodies[f.body]
    if(f.status==='flying' && norm(f.r)<=b.radius+b.atmosphere) dt=Math.min(dt,.1)
    else if(burning(f)) dt=Math.min(dt,5,encounter(f))
    else if(f.status==='flying') dt=Math.min(dt,analytic(f)?keplerLimit(f):encounter(f))
    for(const a of d.members) if(a.kind==='ship') {
      const g=a.flight,p=g.plant!,power=a.power,rate=flow(w,a)
      if(rate && g.stages[0]?.fuel) {
        const available=burning(g)?Math.min(g.stages[0].fuel,free(w,a,'fuel')):g.stages[0].fuel
        if(available>0) dt=Math.min(dt,available/rate)
      }
      if(g.precision!.ionWatts) {
        const feed=free(w,a,'electric')
        if(feed>0) dt=Math.min(dt,feed*ION_EXHAUST/(g.precision!.ionWatts*ION_NEWTONS_PER_WATT))
      }
      if(p.reset && p.powered) dt=Math.min(dt,p.reset)
      if(p.work && p.powered) dt=Math.min(dt,p.work.left)
      const shore=w.x?profile().shoreWatts(w,a):0
      if(power.outage) {
        const solar=factor(w,a,'solar')
        if((solar||shore) && factor(w,a,'battery')) {
          const surplus=panelPower(g,power).watts*solar+shore-plantDraw(g,power,0)
          dt=Math.min(dt,sunlightLimit(a))
          if(surplus>0 && power.capacity>0) dt=Math.min(dt,Math.max(.01,(Math.min(.5,power.capacity)-power.charge)*3600/surplus))
        }
      } else if(power.charge>0) {
        const draw=plantDraw(g,power,g.precision?.ionWatts??0)
        const reserve=power.charge*3600/(draw+(p.occupants?180:0))
        if(reserve<900) {
          const net=draw-panelPower(g,power).watts*factor(w,a,'solar')-shore
          dt=Math.min(dt,sunlightLimit(a),net>0?power.charge*3600/net:Infinity)
        } else dt=Math.min(dt,reserve)
      }
      dt=Math.min(dt,lifeLimit(a))
    }
    for(let j=0;j<i;j++) dt=Math.min(dt,approach(d,groups[j]))
  }
  return tick(w.now+Math.max(.000001,Math.ceil(dt*1e6)/1e6))
}

// Embedded Dormand-Prince 5(4) for distant, unpowered, drag-free flight.
// Never use the restricted two-body solution as the selected dynamics here.
// In the near field, including the entire thin atmosphere, advanceDomain
// uses the stock Encke/rig/drag integrator with its own substep bound.
const tableau=[
  [1/5],
  [3/40,9/40],
  [44/45,-56/15,32/9],
  [19372/6561,-25360/2187,64448/6561,-212/729],
  [9017/3168,-355/33,46732/5247,49/176,-5103/18656],
  [35/384,0,500/1113,125/192,-2187/6784,11/84],
  [5179/57600,0,7571/16695,393/640,-92097/339200,187/2100,1/40],
]
const abscissa=[0,1/5,3/10,4/5,8/9,1,1]
function distant(f:Flight,h:number) {
  const b=bodies[f.body], kg=mass(f), end=f.t+h
  while(f.t<end) {
    h=Math.min(h,end-f.t)
    const stages:State[]=[]
    let r=f.r,v=f.v,solution:State|undefined
    for(let i=0;i<tableau.length;i++) {
      const {j2,photon,tide}=perturbations(b.id,r,f.t+h*abscissa[i],kg)
      const acceleration=add(add(j2,photon),add(tide,scale(r,-b.mu/norm(r)**3)))
      stages.push({r:v,v:acceleration})
      r=[...f.r];v=[...f.v]
      const row=tableau[i]
      for(let j=0;j<row.length;j++) {
        const step=h*row[j],k=stages[j]
        for(let d=0;d<3;d++) {r[d]+=step*k.r[d];v[d]+=step*k.v[d]}
      }
      if(i===5) solution={r,v}
    }
    const error=Math.max(norm(sub(solution!.r,r))/(.0005+norm(r)*1e-13),norm(sub(solution!.v,v))/1e-6)
    if(error>1 && h>.01) {h*=.5;continue}
    f.r=solution!.r;f.v=solution!.v;f.t+=h
    f.maxAltitude=Math.max(f.maxAltitude,norm(f.r)-b.radius)
    exposure(f,h)
  }
}

function quiet(f:Flight) {
  const rig=f.rig!
  return f.status==='flying' && !burning(f) && !f.precision?.ionWatts && f.controls.mode==='hold' &&
    same(rig.omega,zero) && same(rig.torque,zero) && !rig.saturated && !f.heat &&
    !rig.vibration && same(f.plant!.momentum,zero)
}
function arcFor(w:World,a:Asset) {
  const f=a.flight, key=a.id, prior=w.physics.arcs[key]
  if(prior && prior.until===f.t && prior.body===f.body && same(prior.end.r,f.r) && same(prior.end.v,f.v)) return prior
  // Control instructions may modify the actual state arrays in place.
  const r:Vec=[...f.r],v:Vec=[...f.v]
  return w.physics.arcs[key]={r,v,t:f.t,body:f.body,until:f.t,end:{r,v}}
}

interface Notice { id:string; time:number; tag:string; data:Data }
function note(w:World,queue:Notice[],a:Asset,tag:string,data:Data) {
  queue.push({id:a.id,time:tick(a.flight.t-w.epoch),tag,data})
}
interface PlantRate { solar:number; shore:number; radiator:number; filter:number; battery:number; discharge:number; trips:number }
function ratings(w:World,a:Asset):PlantRate {
  const pack=w.physics.packs[a.id]
  // A real, independently exchanged pack changes nominal storage, not the
  // permanent calendar/cycle degradation of the remaining cells.
  if(pack.usable>0) pack.nominal*=a.power.capacity/pack.usable
  else pack.nominal+=a.power.capacity
  if(a.flight.rig?.hull)pack.nominal=300+1200*a.flight.rig.hull.batteries
  return {solar:factor(w,a,'solar'),shore:w.x?profile().shoreWatts(w,a):0,radiator:factor(w,a,'radiator'),filter:factor(w,a,'filter'),
    battery:factor(w,a,'battery'),discharge:0,trips:0}
}

function powerStep(w:World,a:Asset,rate:PlantRate,dt:number,log:Notice[]) {
  const f=a.flight,p=f.plant!,power=a.power,prec=f.precision!,pack=w.physics.packs[a.id]
  if(power.arrays==='tracking' && bodies[f.body].atmosphere && norm(f.r)<bodies[f.body].radius+bodies[f.body].atmosphere && telemetry(f).q>4000) {
    power.arrays='broken';event(f,'Solar arrays torn away · dynamic pressure exceeded 4 kPa')
    note(w,log,a,'array_loss',{body:f.body})
  }
  const ion=prec.ionEnergy*3600/dt
  prec.ionEnergy=0
  // Substeps are bounded at both limbs before flight. The midpoint sample
  // cannot average away a discharge by using sunlight after an eclipse.
  const panel=panelPower(f,power,dt<1&&(!w.x||f.status==='flying')?sub(f.r,scale(f.v,dt/2)):position(f,-dt/2),f.t-dt/2)
  const generated=panel.watts*rate.solar+rate.shore, draw=plantDraw(f,power,ion), before=power.charge
  const outage=power.outage, priorBoots=p.boots,tripped=p.tripped
  if(panel.shadow>0) power.eclipseSeconds+=dt
  const delta=(generated-draw)*dt/3600, discharge=Math.min(before,Math.max(0,-delta))
  const charge=clamp(before+delta,0,power.capacity)
  const delivered=Math.min(draw,generated+before*3600/dt)
  if(f.rig?.hull)stepServices(f,dt,draw,delivered)
  rate.discharge+=discharge
  // A crossing is the *end* of the powered interval. Settle work, pumps
  // and metabolism on the old supply before shedding loads at its endpoint.
  // Keep the bus isolated until it has enough energy to complete a boot.
  const restart=outage && charge>=Math.min(.5,power.capacity) && charge>0
  const radiator=p.radiatorOpen
  p.radiatorOpen=radiator && rate.radiator>0
  advancePlant(f,power,dt,discharge,Math.max(0,delivered-.64*ion),panel.sun,panel.side)
  p.radiatorOpen=radiator
  const lost=a.ship.lost.length, impaired=p.incapacitated, recycle=p.recycle
  p.recycle=recycle && rate.filter>0
  provisions(a.ship,f,dt,a)
  p.recycle=recycle
  if(a.ship.lost.length!==lost) {
    const people=a.ship.lost.slice(lost)
    p.occupants=a.ship.crew.length
    stat(w,'crewLost',people.length);note(w,log,a,'crew_loss',{people})
  } else if(impaired!==p.incapacitated) note(w,log,a,'crew_condition',{incapacitated:p.incapacitated})
  // advancePlant computes health and temperature-dependent derating. Apply
  // it to the currently mounted Wh, not to a launch-time copy of the pack.
  const derate=clamp(1-.006*Math.max(0,275-p.cabinK,p.cabinK-315),.45,1)
  pack.usable=power.capacity=pack.nominal*p.health*derate*rate.battery
  power.charge=Math.min(charge,power.capacity)
  if(power.charge<=1e-10) power.charge=0
  power.outage=!power.charge || outage && !restart
  if(power.outage && !outage) {
    power.brownouts++;rate.trips++;power.economy=true
    p.boots++;p.reset=8;p.powered=false;p.bus.payload=p.bus.wheels=false
    f.controls.throttle=prec.ionWatts=0;f.rig!.torque=[0,0,0]
    event(f,'Power loss · throttle cut');stat(w,'brownouts')
    note(w,log,a,'power_loss',{boots:p.boots})
  } else if(outage && !power.outage) {
    p.powered=p.bus.B || p.bus.A && !p.faults.short
    event(f,'Power restored');note(w,log,a,'power_restored',{boots:p.boots})
  }
  if(tripped!==p.tripped || priorBoots!==p.boots && !power.outage)
    note(w,log,a,'plant_reset',{boots:p.boots,tripped:p.tripped,computerK:p.computerK})
}

function serviceSpan(a:Asset,rate:PlantRate,remaining:number) {
  const f=a.flight,p=f.plant!,power=a.power
  let dt=Math.min(remaining,solarSpan(f),300)
  if(f.status==='flying') {
    if(f.precision?.ionWatts) dt=Math.min(dt,5)
    else if(f.controls.mode!=='hold' || norm(f.rig!.omega)>.0001 || norm(f.rig!.torque)) dt=Math.min(dt,15)
  }
  if(p.reset && p.powered) dt=Math.min(dt,p.reset)
  if(p.work && p.powered) dt=Math.min(dt,p.work.left)
  const trip=p.tripped?325:348
  if(Math.abs(p.computerK-trip)<12 || p.occupants && (p.cabinK>315 || p.cabinK<265)) dt=Math.min(dt,5)
  if(Math.abs(p.computerK-trip)<.5 || p.occupants && (Math.abs(p.cabinK-322)<.1 || Math.abs(p.cabinK-255)<.1)) dt=Math.min(dt,.05)
  if(p.occupants) {
    const rt=8.314*p.cabinK/(3*p.occupants)
    if(Math.abs(p.oxygen*rt/.032-14000)<15 || Math.abs(p.co2*rt/.044-2000)<3) dt=Math.min(dt,.05)
  }
  if(power.outage && rate.battery && (rate.solar||rate.shore)) {
    const surplus=panelPower(f,power).watts*rate.solar+rate.shore-plantDraw(f,power,0)
    if(surplus>0) dt=Math.min(dt,Math.max(.01,(Math.min(.5,power.capacity)-power.charge)*3600/surplus))
  }
  if(dt>1) dt=daylight(f,dt)
  return Math.min(remaining,Math.max(.000001,dt))
}

function balance(d:Domain) {
  for(const a of d.members) a.flight.rig!.attached=0
  for(const a of d.members) if(a!==d.root) d.root.flight.rig!.attached+=mass(a.flight)
}
function follow(d:Domain,dt:number,previous?:Quaternion) {
  const f=d.root.flight
  const delta=previous && compose(f.rig!.q,[-previous[0],-previous[1],-previous[2],previous[3]])
  for(const a of d.members) if(a!==d.root) {
    const g=a.flight
    g.r=[...f.r];g.v=[...f.v];g.body=f.body;g.t=f.t;g.status=f.status
    g.maxAltitude=Math.max(g.maxAltitude,norm(g.r)-bodies[g.body].radius)
    if(dt) {
      exposure(g,dt)
      const shape=properties(g)
      g.heat*=Math.exp(-dt/coolingTime(shape))
      const q=compose(delta!,g.rig!.q),omega=toBody(q,fromBody(f.rig!.q,f.rig!.omega))
      finishRig(g,shape,{axis:fromBody(q,[0,0,1]),q,omega,alpha:zero,saturated:false,tracking:true},dt)
    }
  }
}

function travel(w:World,d:Domain,seconds:number,log:Notice[]) {
  const a=d.root,f=a.flight,b=bodies[f.body],end=w.epoch+w.now,rig=f.rig!
  const service=d.members.filter(x=>x.kind==='ship').map(ship=>({ship,rate:ratings(w,ship)}))
  balance(d)
  if(a.kind==='ship' && (f.controls.throttle || f.precision!.ionWatts) && (!factor(w,a,'engine') || !factor(w,a,'avionics') || a.suspended || a.power.outage)) {
    f.controls.throttle=f.precision!.ionWatts=0
  }
  const startFuel=f.stages[0]?.fuel??0,efficiency=rig.efficiency
  // A claim expiring at this endpoint still protected its store throughout
  // the elapsed interval. Custody retires it in the next calendar phase.
  const ledger=a.stock.claims.length?{...w,now:tick(w.now-seconds)}:w
  if(f.precision!.ionWatts && free(ledger,a,'electric')<=1e-8) f.precision!.ionWatts=0
  const usable=burning(f)?Math.min(startFuel,free(ledger,a,'fuel')):0
  if(usable<=1e-8) f.controls.throttle=0
  const fired=burning(f),held=fired?startFuel-usable:0
  const startDv=f.expended,ionWatts=f.precision!.ionWatts
  let poweredSeconds=0
  if(fired) {
    // Isolate committed propellant without removing its gravitational mass.
    f.stages[0].fuel=usable;rig.cargo+=held
    rig.efficiency*=factor(w,a,'engine')
  }
  const altitude=norm(f.r)-b.radius, vacuum=altitude>floor(f)
  const inertial=vacuum && quiet(f)
  const arc=inertial && analytic(f)?arcFor(w,a):undefined
  if(!arc) delete w.physics.arcs[a.id]
  const far=inertial && !arc && altitude>2*(b.atmosphere+24*b.scaleHeight+5100)+b.radius &&
    Math.sqrt((altitude+b.radius)**3/b.mu)>3000
  const active=fired || f.status==='flying' && !vacuum || !!f.precision!.ionWatts
  if(active) stat(w,'activeSeconds',seconds)
  if(arc) {
    const o=elements(f,b)
    if(o.toApoapsis!==null && o.toApoapsis<=seconds) f.maxAltitude=Math.max(f.maxAltitude,o.apoapsis!)
  }
  while(end-f.t>1e-8 && f.status!=='destroyed') {
    const before=f.t,old=f.status,pose=rig.q,burningNow=burning(f)
    let dt=end-before
    if(fired || f.status==='flying' && !vacuum) dt=Math.min(dt,.1)
    for(const {ship,rate} of service) dt=serviceSpan(ship,rate,dt)
    if(arc) {
      const t=before+dt
      const next=propagate(arc,b.mu,t-arc.t)
      f.t=t;f.r=next.r;f.v=next.v;f.maxAltitude=Math.max(f.maxAltitude,norm(f.r)-b.radius)
      exposure(f,dt)
    } else if(far) distant(f,dt)
    else if(f.precision!.ionWatts) auxiliary(ledger,a,'electric',()=>advanceDomain(f,dt))
    else advanceDomain(f,dt,a.power.outage?f.axis:undefined)
    const elapsed=f.t-before
    if(elapsed<=0) {
      if(f.status===old) throw new Error('Unresolvable physical time step')
      continue
    }
    if(burningNow) poweredSeconds+=elapsed
    if(d.members.length>1) follow(d,elapsed,pose)
    if(old!==f.status) {
      if(f.status==='landed') {
        for(const member of d.members) {
          w.checks[`${member.id}:landed:${f.body}`]=tick(f.t-w.epoch)
          note(w,log,member,'touchdown',{body:f.body,detail:f.events.at(-1)?.text})
        }
        stat(w,'landings')
      } else if(old!=='flying') {stat(w,'liftoffs');note(w,log,a,'liftoff',{body:f.body})}
    }
    for(const {ship,rate} of service) powerStep(w,ship,rate,elapsed,log)
  }
  if(arc || far) {
    // Exponential part cooling and zero-load relaxation have an exact
    // semigroup for a stationary, torque-free hull.
    const shape=properties(f)
    finishRig(f,shape,{axis:f.axis,q:rig.q,omega:rig.omega,alpha:zero,saturated:false,tracking:rig.sas && f.plant!.powered && f.plant!.bus.wheels},seconds)
    if(arc) {arc.end={r:[...f.r],v:[...f.v]};arc.until=end}
  }
  if(fired) {
    if(rig.efficiency) rig.efficiency=efficiency
    if(!f.stages[0].fuel) note(w,log,a,'burnout',{body:f.body})
    f.stages[0].fuel+=held;rig.cargo-=held
    const fuel=startFuel-f.stages[0].fuel
    if(fuel>0) {
      if(!w.physics.firing[a.id]) stat(w,'burns')
      ignition(w,a,fuel,poweredSeconds,!w.physics.firing[a.id])
    }
  }
  const delivered=f.expended-startDv
  if(delivered>0){
    stat(w,'deltaV',delivered)
    // Chemical and electric actuators are mutually exclusive. A drive may
    // have cut out by this endpoint, so attribute the elapsed interval.
    if(w.x&&ionWatts)profile().electricInterval(w,a.id,ionWatts,seconds)
    if(w.x&&fired&&rig.upgrade?.thrust===1.05)profile().research.propulsion(w,a.id,delivered)
  }
  w.physics.firing[a.id]=burning(f)
  for(const {ship,rate} of service) if(rate.discharge || rate.trips) battery(w,ship,rate.discharge,rate.trips)
  f.t=end
  if(f.status==='flying' && patch(f)) {
    for(const member of d.members) {
      if(b.parent===f.body) w.checks[`${member.id}:departed:${b.id}`]=w.now
      w.checks[`${member.id}:entered:${f.body}`]=w.now
      note(w,log,member,'gravity_transfer',{from:b.id,to:f.body})
      event(member.flight,`Gravity transfer · ${b.name} → ${bodies[f.body].name}`)
    }
    stat(w,'gravityTransfers')
  }
  if(d.members.length>1) {follow(d,0);balance(d)}
}

function lost(w:World,a:Asset,log:Notice[]) {
  const f=a.flight,crew=a.ship.crew.length
  f.status='destroyed';a.status='lost'
  f.controls.throttle=f.precision!.ionWatts=0
  loseCrew(a.ship);f.plant!.occupants=0
  stat(w,'losses');stat(w,'crewLost',crew)
  note(w,log,a,'asset_loss',{body:f.body,crew,reason:f.events.at(-1)?.text??'Compound lost'})
  for(const id of a.links) w.assets[id].links=w.assets[id].links.filter(x=>x!==a.id)
  a.links=[];f.rig!.attached=0
}

/** Settle each domain exactly once at the committed endpoint. Swept hulls
 * use common start/end positions, not a partially advanced registry. */
export function advance(w:World,dt:number) {
  const groups=domains(w,false),log:Notice[]=[]
  // Only sweep intervals promoted by the look-ahead, never a chord
  // spanning a substantial fraction of a safe orbit.
  const starts=dt<=.100001?groups.map(({root:{flight:f}})=>({body:f.body,r:f.r,v:f.v,flying:f.status==='flying'})):[]
  for(const d of groups) travel(w,d,dt,log)
  for(let i=0;i<starts.length;i++) for(let j=0;j<i;j++) {
    const x=groups[i],y=groups[j],a=starts[i],b=starts[j],f=x.root.flight,g=y.root.flight
    if(!a.flying || !b.flying || a.body!==b.body || a.body!==f.body || b.body!==g.body) continue
    const from=sub(a.r,b.r),direction=sub(a.v,b.v),speed=norm(direction)
    if(speed<=dangerous || dot(from,direction)>=0) continue
    const path=sub(sub(f.r,g.r),from),len2=dot(path,path)
    if(!len2 || norm(add(from,scale(path,clamp(-dot(from,path)/len2,0,1))))>hull) continue
    for(const d of [x,y]) for(const s of d.members) {
      s.flight.status='destroyed';event(s.flight,`Collision at ${speed.toFixed(2)} m/s`)
      note(w,log,s,'collision',{other:(d===x?y:x).root.id,speed})
    }
    stat(w,'collisions')
  }
  for(const d of groups) for(const a of d.members) if(a.flight.status==='destroyed') lost(w,a,log)
  const now=w.now
  for(const item of log.sort((a,b)=>a.time-b.time || (a.id<b.id?-1:a.id>b.id?1:0))) {
    w.now=Math.min(now,item.time)
    emit(w,item.id,item.tag,item.data)
  }
  w.now=now
}
