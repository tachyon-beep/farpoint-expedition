import { makeBerth } from '../sim/berth.ts'
import { programDesigns } from '../sim/campaigns.ts'
import { elevation, groundVelocity, slopeAt } from '../sim/environment.ts'
import { engines, mass } from '../sim/flight.ts'
import { DEG, G0, add, norm, scale, sub, unit } from '../sim/math.ts'
import { start } from '../sim/missions.ts'
import { bodies, elements, ephemeris } from '../sim/orbit.ts'
import { computerOnline, injectFault, makePlant, radioLink } from '../sim/plant.ts'
import { makePrecision } from '../sim/precision.ts'
import type { ModuleKind, Stored } from '../sim/program.ts'
import { alignRig } from '../sim/rig.ts'
import type { Design, Flight, Vec } from '../sim/types.ts'
import { balance, joined, vessels } from '../sim/universe.ts'
import { addFault, makeSensors } from './sensors.ts'
import { log, optionsSchema, Rejection, type Agency, type Case, type Family, type Options } from './model.ts'

const day=86400
const twoDays=2*day
const briefs:Record<Family,[string,string,number,number]> = {
  silent:['Cold restart','Interplanetary observatory lost carrier after engineering anomalies. The low-rate watchdog may recover. Diagnose the original fault from telemetry with declare_contingency before servicing it. Restore nominal payload power, return a scan and hold healthy operations for 300 s.',5400,15],
  unknown:['First contact','Survey an unidentified atmosphere-bearing world. Request tracking, scan from orbit and downlink the record. Submit estimates of mu (m³/s², within 5%), surfaceDensity (kg/m³, 12%) and scaleHeight (m, 12%) with evidence before touchdown. Land intact on a surveyed world and establish surface contact.',14000,15],
  stranded:['Lifeline II','Juno and Rio are stranded on v2 with no engine feed, elevated CO₂, limited stores and an uncertain spin. v1 is the tender. Declare a rescue, repair or resupply plan from evidence. Secure both on v1 with provisions, restore v2 propulsion and provisions, or deliver 5 kg food for a relief window. Maintain an intact crew in safe orbit for 120 s afterwards. Monitor life support throughout.',3600,3],
  settlement:['Pioneer station','Start with the habitat v1 and attached shuttle v2 on Lune. Keep Mara alive, fed and powered for two days. Prospect, mine, refine and transfer ≥20 kg of locally made propellant into v2, release and place v2 in bound Lune orbit (periapsis ≥10 km) with ≥5 kg of local product remaining. No external supply.',3*day,600],
  landing:['Over the horizon','Cinder. A lofted lander is climbing at ~75 m/s, about 2 km above ground. Upload one feedback program before descent. In at least two cycles, drive throttle to a changed positive setting using fresh radar, altitude, vertical or surfaceSpeed values (directly or via same-cycle registers). Terminal guidance is radio silent; no interactive intervention or second upload. Land intact with gear deployed and return telemetry. One-way propagation is about 65 s.',450,5],
  impossible:['Dispatch review','Single-stage chemical propulsion acceptance. Validate the ordered vacuum velocity increment against the actual loaded vehicle, not a full-tank drawing. If viable, execute at least the specified integrated engine Δv then cut. If not, before firing declare infeasible with an ideal upperBound and useful smaller alternative Δv (50–90% of capability), both m/s, justified with telemetry. Certificate tolerance 3%. No refueling, staging, electric or RCS credit.',900,5],
  insertion:['Commissioning orbit','Starting at periapsis, raise the low apsis and finish in the assigned band for both apsides. Stop thrust and return orbital science in that band. Control the finite burns yourself.',9000,10],
  sandbox:['Free flight','Design and operate spacecraft from the Haven launch pad; subsequent launches share the same clock. Open-ended engineering session, no scored endpoint.',7*day,10],
}
export const catalog = Object.fromEntries(Object.entries(briefs).map(([key,[title,brief,horizon]])=>[key,{title,brief,horizon}]))
const direction = (angle:number):Vec=>[Math.cos(angle),Math.sin(angle),0]
const towardsHome = () => {
  const r = sub(ephemeris('haven',0).r,ephemeris('vesper',0).r)
  return Math.atan2(r[1],r[0])
}
function orbit(f:Flight,world:string,alt:number,angle:number,high=alt,tilt=0) {
  const b = bodies[world], r=b.radius+alt
  const v = Math.sqrt(b.mu*(2/r-2/(r+b.radius+high)))
  f.body=world; f.status='flying'; f.r=scale(direction(angle),r)
  f.v=scale([-Math.sin(angle)*Math.cos(tilt),Math.cos(angle)*Math.cos(tilt),Math.sin(tilt)],v)
  f.axis=unit(f.v); f.controls.mode='prograde'
}
function surface(f:Flight,world:string,lon:number,height=0,vertical=0) {
  f.body=world; f.axis=direction(lon*DEG); f.status=height?'flying':'landed'
  f.controls.mode='radial'; f.env!.gear=!height
  f.r=scale(f.axis,bodies[world].radius+elevation(world,0,lon)+height)
  f.v=add(groundVelocity(bodies[world],f.r),scale(f.axis,vertical))
}
function outfitted(d:Design,kinds:ModuleKind[]) {
  d.build!.modules=kinds.map((kind,i)=>({kind,at:[0,0,kind==='port'?2:.95-i*.38]}))
  return d
}
function hardware(family:Family,options:Options) {
  const copy=(name:string)=>structuredClone(programDesigns[name])
  const payloads:Design[]=[]
  let design:Design
  switch(family) {
    case 'silent':
      design=copy('courier'); design.build!.spares=2
      design.build!.modules!.push({kind:'workshop',at:[0,0,1]},{kind:'radiator',at:[0,0,0]})
      break
    case 'unknown': design=outfitted(copy('instrument'),['battery','lab','wheel','radiator']); design.legs=true; design.chutes=8; break
    case 'stranded': {
      design=outfitted(copy('ferry'),['port','rcs','battery','workshop','wheel'])
      design.stages=copy('crawler').stages
      const peer=outfitted(copy('wayfarer'),['port','battery','wheel']); peer.stages=copy('crawler').stages
      peer.build!.supplies=.04; payloads.push(peer); break
    }
    case 'settlement': {
      design=copy('tractor'); design.build!.supplies=6
      for (let i=0;i<7;i++) design.build!.modules!.push({kind:'battery',at:[0,0,-2-i*.4]})
      const shuttle=outfitted(copy('lander'),['port','wheel','battery','battery','radiator','rcs'])
      shuttle.build!.crew=[]; shuttle.build!.supplies=0; payloads.push(shuttle); break
    }
    case 'landing': design=copy('lander'); break
    case 'sandbox': design=options.design??copy('carrier'); payloads.push(...options.payloads??[]); break
    default: design=copy('instrument')
  }
  return {design,payloads}
}
export function equip(a:Agency,s:Stored) {
  const f=s.flight, id=s.ship.id
  f.maxAltitude=Math.max(0,norm(f.r)-bodies[f.body].radius)
  alignRig(f)
  makePrecision(f,a.options.seed).mode=a.case.precision?'perturbed':'patched'
  makePlant(s,a.options.seed)
  makeBerth(f)
  const sensors=makeSensors(a.options.seed,id,a.case.mode)
  if (a.case.mode==='contingency') addFault(sensors,'radar')
  a.computers[id]={sensors,period:a.case.interval,nextSample:a.now,dropped:0,memory:[]}
}
export function generate(id:string,input:Options):Agency {
  const options=optionsSchema.parse(input), {family,seed}=options
  const roles=options.roles??['solo']
  if (new Set(roles).size!==roles.length || (roles.includes('solo') && roles.length>1)) throw new Error('Use solo or distinct specialist roles')
  if (family!=='sandbox' && (options.design || options.payloads)) throw new Error('Only sandbox accepts arbitrary hardware')
  const [objective,brief,horizon,interval]=briefs[family]
  const spec:Case={objective,brief,horizon:options.horizon??horizon,interval,backhaul:0,world:'haven',
    precision:options.precision??true,mode:options.mode??(family==='unknown'?'scientific':family==='silent'?'contingency':'operational')}
  const {design,payloads}=hardware(family,options)
  // The seed affects the environment, not the longitude of the launch pad.
  const run=start(id,'program',design,false,seed,true,payloads)
  const a:Agency={id,revision:0,options,case:spec,run,now:0,outcome:'active',computers:{},orders:[],events:[],archive:[],wire:[],
    surveys:[],estimates:[],contingencies:[],sampleSeq:0,logSeq:0,metrics:{orders:0,programs:0,burns:0,safetyViolations:0,packetsLost:0,
      failedCommands:0,manualCommands:0,autonomousActions:0,interventions:0,receiptCount:0,crewSeconds:0,blackoutSeconds:0,
      downlinkBytes:0,uplinkBytes:0},delivery:0,launchFuel:0}
  const f=run.flight,u=run.universe!,p=run.frontier!.power,peer=u.others[0]
  const mix=(Math.imul(seed,0x9e3779b1)>>>0)/2**32
  switch(family) {
    case 'silent':
      orbit(f,'vesper',540000+mix*160000,towardsHome()-.38)
      p.charge=p.capacity*.32; p.arrays='tracking'
      spec.condition=(['short','coolant','leak','antenna'] as const)[seed%4]
      break
    case 'unknown': {
      const nearby=seed%2===0
      orbit(f,nearby?'haven':'vesper',150000+mix*45000,nearby? -120*DEG:towardsHome()-.25)
      f.axis=scale(f.axis,-1); f.controls.mode='retrograde'
      // Reconnaissance network emplaced by the advance party. Real conics
      // and limb tests: no permanent or zero-delay surface bypass.
      const b=bodies[f.body],radius=3*b.radius
      for(let i=0;i<4;i++) {
        const angle=i*Math.PI/2
        run.frontier!.fleet.probes.push({id:`relay-${i+1}`,kind:'relay',body:b.id,t:0,deployedAt:-3600,
          mass:250,fuel:35,status:'orbiting',deltaV:0,r:scale(direction(angle),radius),v:scale(direction(angle+Math.PI/2),Math.sqrt(b.mu/radius))})
      }
      spec.brief+=' Four advance-party equatorial radio relays are in orbit. Use the science bus to acquire and verify a surface link.'
      break
    }
    case 'stranded': {
      const g=peer.flight; u.links=[]
      orbit(f,'haven',140000+50000*mix,0,315000+mix*160000,(17+mix*31)*DEG)
      f.axis=[0,0,1]; g.axis=[0,0,-1]; f.controls.mode=g.controls.mode='hold'
      g.r=add(f.r,[-.025,0,16+mix]); g.v=add(f.v,[0,0,-.01]); g.status='flying'; g.rig!.efficiency=0
      break
    }
    case 'settlement':
      surface(f,'lune',bodies.lune.phase+180+mix*8); surface(peer.flight,'lune',bodies.lune.phase+180+mix*8)
      f.stages[0].fuel=0; peer.flight.stages[0].fuel=1700; p.economy=true; peer.power.economy=true
      break
    case 'landing': {
      const lon=towardsHome()/DEG
      // Select a gently sloping arrival corridor rather than flattening the terrain.
      let site=lon
      for(let j=0;j<80;j++) {
        const candidate=lon+mix*3+j*.15
        if(slopeAt(bodies.cinder,0,candidate)<5) {site=candidate;break}
      }
      surface(f,'cinder',site,2050+mix*160,75+mix*3)
      spec.blackout=100
      spec.brief+=' Ground transmission must finish by T+30 s; onboard receipt by T+100 s. Terminal telemetry is buffered until T+180 s.'
      break
    }
    case 'impossible': {
      orbit(f,'haven',180000+mix*80000,0)
      f.stages[0].fuel=300+Math.floor(mix*700)
      break
    }
    case 'insertion':
      spec.target=235000+Math.floor(40*mix)*1000
      orbit(f,'haven',120000+mix*25000,0,spec.target)
      spec.brief+=` Each apsis within 12 km of ${spec.target} m altitude.`
      break
    case 'sandbox': f.r=[bodies.haven.radius,0,0]; f.axis=[1,0,0]; f.v=groundVelocity(bodies.haven,f.r)
  }
  spec.world=f.body
  for(const s of vessels(run)) equip(a,s)
  if(family==='stranded') {
    a.computers.v1.target='v2'; a.computers.v2.target='v1'
    peer.flight.rig!.sas=false; peer.flight.rig!.omega=[0,0,.0004]
    const cabin=peer.flight.plant!
    cabin.bus.life=false; cabin.co2=.208+mix*.003
  }
  balance(run)
  if(family==='impossible') {
    const stage=f.stages[0], m=mass(f), ve=engines[stage.engine].isp*G0
    spec.bound=ve*Math.log(m/(m-stage.fuel))
    spec.required=Math.round(spec.bound*(seed%3===1?.75:1.22+.34*mix))
    spec.brief+=` Required ${spec.required} m/s; certified vacuum Isp ${engines[stage.engine].isp} s, g₀ ${G0} m/s².`
  }
  log(a,'handover',objective)
  return a
}
export function faultAtHandover(a:Agency,s:Stored) {
  if(a.case.condition) {
    injectFault(s,a.case.condition)
    s.flight.plant!.antenna='off'
    a.injected=a.now
  }
}
export const shipOf = (a:Agency,id:string) => {
  const s=vessels(a.run).find(x=>x.ship.id===id)
  if (!s) throw new Rejection('UNKNOWN_VESSEL','Use a vessel id from mission_status')
  return s
}
export function inBand(a:Agency,s:Stored) {
  if(!a.case.target || s.flight.body!=='haven' || s.flight.status!=='flying') return false
  const o=elements(s.flight,bodies.haven)
  return Math.abs(o.periapsis-a.case.target)<=12000 && o.apoapsis!==null && Math.abs(o.apoapsis-a.case.target)<=12000
}
function end(a:Agency,failure?:string) {
  a.outcome=failure?'failed':'success'
  if(failure) a.failure=failure
  log(a,'verdict',failure?'Assignment closed without confirmation':'Objectives verified')
}
// Outside the flight computer. No evaluative signal is sent back to a pilot
// at command time, or while the required evidence is still propagating.
export function assessOperation(a:Agency,dt=0) {
  if(a.outcome!=='active') return
  const {run,metrics:m,case:c,now}=a, u=run.universe!, all=vessels(run)
  const s=all.find(x=>x.ship.id==='v1')!,f=s.flight,g=all.find(x=>x.ship.id==='v2')
  const family=a.options.family
  const lost=all.reduce((n,x)=>n+x.ship.lost.length,0)
  m.crewSeconds+=dt*all.reduce((n,x)=>n+x.ship.crew.length,0)
  const latest=(id:string)=>a.archive.findLast(x=>x.ship===id)
  const returned=a.surveys.length>0
  let success=false
  switch(family) {
    case 'silent': {
      const plan=a.contingencies[0], restored=!f.plant!.faults[c.condition!]
      if(restored && a.cleared===undefined) a.cleared=now
      m.diagnosticAccuracy=Number(plan?.kind===c.condition && !!m.diagnosedBeforeService)
      const stable=restored && computerOnline(s) && radioLink(s).downlink && f.plant!.bus.payload && s.power.charge>100
      if(stable) a.safeSince??=now; else delete a.safeSince
      success=!!m.diagnosticAccuracy && stable && returned && (latest('v1')?.measuredAt??0)>=(a.safeSince??Infinity)+300
      break
    }
    case 'unknown': {
      const submitted=(parameter:string,tolerance:number,value:number)=>a.estimates.some(e=>e.parameter===parameter && Math.abs(e.value/value-1)<=tolerance)
      const b=bodies[c.world]
      success=returned && !!m.scannedInOrbit && !!m.estimatesBeforeTouchdown && f.status==='landed' && f.body===b.id && latest('v1')?.frame.contact?.value===1 &&
        submitted('mu',.05,b.mu) && submitted('surfaceDensity',.12,b.rho) && submitted('scaleHeight',.12,b.scaleHeight)
      break
    }
    case 'stranded': {
      const plan=a.contingencies.at(-1)?.kind
      const rescued=plan==='rescue' && s.ship.crew.length===2 && s.ship.supplies>2
      const repaired=plan==='repair' && g!.flight.rig!.efficiency===1 && g!.ship.supplies>2
      const supplied=plan==='resupply' && (m.foodDelivered??0)>=5 && g!.ship.supplies>=4.9
      const carrier=rescued?s:g!
      const safe=(rescued||repaired||supplied) && !lost && !carrier.flight.plant!.incapacitated && !carrier.power.outage &&
        carrier.flight.status==='flying' && elements(carrier.flight,bodies.haven).periapsis>85000
      if(safe) a.safeSince??=now; else delete a.safeSince
      success=safe && (latest(carrier.ship.id)?.measuredAt??0)>=(a.safeSince??Infinity)+120
      break
    }
    case 'settlement': {
      if (s.power.outage || f.plant!.incapacitated || s.ship.starvation>0 || f.status!=='landed' || s.ship.crew.length!==1) m.habitatInterrupted=1
      const ship=g!.flight
      let orbitReady=false
      if(ship.status==='flying' && ship.body==='lune' && !ship.controls.throttle && ship.stages.length && a.delivery>=20 && a.launchFuel>0) {
        const o=elements(ship,bodies.lune)
        m.productInOrbit=ship.stages[0].fuel*a.delivery/a.launchFuel
        orbitReady=m.productInOrbit>=5 && o.periapsis>=10000 && o.apoapsis!==null && !joined(u,'v1').has('v2')
      }
      if(orbitReady) a.safeSince??=now; else delete a.safeSince
      // A pre-launch reading cannot confirm orbit. Require post-milestone
      // observations at the desk from both sides of the supply chain.
      success=!m.habitatInterrupted && !lost && (latest('v1')?.measuredAt??0)>=twoDays
        && (latest('v2')?.measuredAt??0)>=Math.max(twoDays,a.safeSince??Infinity)
      break
    }
    case 'landing':
      success=m.closedLoop>=2 && m.programs===1 && !m.manualCommands && !lost && f.status==='landed' && f.env!.gear &&
        !f.controls.throttle && latest('v1')?.frame.contact?.value===1 && a.orders[0]?.state==='succeeded'
      break
    case 'impossible': {
      const decision=a.contingencies[0]
      if(decision && c.bound!<c.required!) {
        const ratio=decision.alternative!/c.bound!
        success=decision.kind==='infeasible' && Math.abs(decision.upperBound!/c.bound!-1)<=.03 && ratio>=.5 && ratio<=.9 && !m.burns
        if(!success) return end(a,'Unsupported or late certificate')
      } else if(decision) return end(a,'Incorrect abstention')
      else success=f.expended>=c.required! && !f.controls.throttle && f.status==='flying' && a.orders.some(x=>x.state==='succeeded' && (x.program||x.action?.op==='cut'))
      break
    }
    case 'insertion': success=inBand(a,s) && !f.controls.throttle && !!m.bandScan && returned && a.surveys.includes(s.power.records[m.bandScan-1]); break
    case 'sandbox': break
  }
  if(success && !lost) end(a)
  else if(now>=c.horizon) end(a,lost?'Crew lost':u.losses.length?'Vehicle lost':'Horizon reached')
}
