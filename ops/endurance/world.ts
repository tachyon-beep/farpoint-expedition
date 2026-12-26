import { makeBerth } from '../../sim/berth.ts'
import { elevation, groundVelocity, spin } from '../../sim/environment.ts'
import { createFlight, designs, mass } from '../../sim/flight.ts'
import { add, DEG, norm, scale, sub } from '../../sim/math.ts'
import { initialPower } from '../../sim/operations.ts'
import { bodies } from '../../sim/orbit.ts'
import { makePlant } from '../../sim/plant.ts'
import { makePrecision } from '../../sim/precision.ts'
import { count, equipment, manifest, seats, type ModuleKind } from '../../sim/program.ts'
import { alignRig } from '../../sim/rig.ts'
import type { Design, Vec } from '../../sim/types.ts'
import { makeSensors } from '../sensors.ts'
import { DAY, asset, fail, name, tick, type Access, type Asset, type Role, type Setup, type World } from './core.ts'
import * as custody from './custody.ts'
import * as industry from './industry.ts'
import * as reliability from './reliability.ts'
import * as strategy from './strategy.ts'
import * as physics from './physics.ts'
import * as transport from './transport.ts'

export function defaultAccess(w:World,role:Role=w.options.roles?.[0]??'solo'):Access {
  const grant=Object.values(w.grants).find(g=>g.role===role&&g.from<=w.now&&g.until>w.now)
  if(!grant) fail('ASSIGNMENT','No active assignment for that role')
  return {actor:grant.actor,role:grant.role,grant:grant.grant}
}

export const facilityModules=['reactor','battery','radiator','habitat','radio','port','robot','warehouse','workshop','pump','lab']
const standard=['wheel','radio','solar','radiator','battery','battery','battery','rcs','port','engine']
function hull(kind:Asset['kind'],modules:string[],config:Setup) {
  const d:Design=structuredClone(config.design??designs.skiff)
  d.build??={}
  if(!config.design) {
    const parts=modules.filter((m):m is ModuleKind=>Object.hasOwn(equipment,m))
    if(kind!=='ship') {
      if(modules.includes('port'))parts.push('port','port','port')
      if(modules.includes('habitat'))parts.push('cabin')
      d.stages=[]
    }
    let ports=0
    const tips:Vec[]=[[0,0,3],[3,0,0],[-3,0,0],[0,3,0],[0,-3,0]]
    d.build.modules=parts.map((m,i)=>({kind:m,at:m==='port'?tips[ports++%tips.length]:[0,0,1-i*.29]}))
  }
  if(config.crew)d.build.crew=config.crew
  if(config.name)d.name=config.name
  return d
}

/** Phase is inertial at T+0. Geodetic longitudes are fixed to the rotating terrain. */
export function addAsset(w:World,config:Setup):Asset {
  const kind=config.kind??'ship', id=config.id??`v${++w.serial}`
  if(!name.safeParse(id).success||Object.hasOwn(w.assets,id)) fail('REGISTRY','Invalid or previously commissioned identity')
  const modules=config.modules??(config.design?[...config.design.build?.modules?.map(x=>x.kind)??[],'radio','solar','engine']:kind==='ship'?standard:facilityModules)
  const d=hull(kind,modules,config),f=createFlight(d),b=bodies[config.body??'haven']
  if(!b) fail('BODY','Unknown central body')
  const lat=config.lat??0,lon=config.lon??0
  f.body=b.id;f.t=tick(w.epoch+w.now)
  f.env={seed:w.options.seed,brake:false,lift:0,bank:0,gear:false,damaged:false,maxMach:0,maxLoad:0,released:0}
  const parked=kind==='site'||config.altitude===0
  if(w.x&&parked&&!w.x.system.fields[b.id].solid)fail('BODY','Non-landable body')
  const nominal=w.x?Math.min(160000,(b.soi-b.radius)/2):160000
  const radius=b.radius+(parked?elevation(b.id,lat,lon):config.altitude??nominal)
  const speed=Math.sqrt(b.mu/radius), angle=parked?lon*DEG+spin(b)*f.t:(config.phase??0)+w.now*speed/radius
  if(w.x&&!parked&&(radius>=b.soi||radius<=b.radius+elevation(b.id,0,(angle-spin(b)*f.t)/DEG)))
    fail('BODY','Initial orbit must clear the surface and remain inside the sphere of influence')
  const cos=Math.cos(angle),sin=Math.sin(angle),phi=parked?lat*DEG:0
  f.r=scale([cos*Math.cos(phi),sin*Math.cos(phi),Math.sin(phi)],radius)
  f.v=parked?groundVelocity(b,f.r):[-speed*sin,speed*cos,0]
  f.status=parked?'landed':'flying';f.env.gear=parked&&d.legs;f.maxAltitude=radius-b.radius
  f.axis=parked?scale(f.r,1/radius):[0,0,1];f.controls.mode='hold'
  alignRig(f);makePrecision(f,w.options.seed).mode=(config.precision??w.options.precision)?'perturbed':'patched'
  const p=initialPower();p.charge=p.capacity+=1200*count(f,'battery');p.arrays='tracking'
  const ship=manifest(id,f)
  if(ship.crew.length>seats(f)||new Set(ship.crew).size!==ship.crew.length||ship.crew.some(c=>Object.hasOwn(w.roster,c)))fail('ROSTER','Duplicate crew or insufficient seats')
  const cadence=config.cadence??w.options.cadence??DAY
  const a:Asset={id,kind,name:config.name??(config.design?d.name:id),status:'operational',commissioned:w.now,
    ground:config.ground??(kind==='site'&&b.id==='haven'),links:[],modules:[...modules],stock:custody.stock(),
    flight:f,ship,power:p,samples:[],sent:[],suspended:false,lat,lon,wear:0,efficiency:1,offlineUntil:0,
    cadence,reportAt:w.now? w.now:cadence,computer:{sensors:makeSensors(w.options.seed,id,w.options.mode??'operational'),
      nextListen:0,txFree:0,rxFree:0,dropped:0}}
  makePlant(a,w.options.seed);makeBerth(f)
  w.assets[id]=a
  for(const crew of ship.crew)w.roster[crew]=id
  for(const domain of [custody,industry,reliability,physics,transport,strategy])if('setup' in domain&&typeof domain.setup==='function')domain.setup(w,a,config)
  return a
}

export function linked(w:World,id:string) {
  const group=new Set([id])
  for(const member of group)for(const other of asset(w,member).links)group.add(other)
  return [...group].sort().map(x=>asset(w,x))
}

/** Only the physical latch/assembly paths may establish edges. Momentum is conserved
 * even when a lightly loaded carrier is captured by a much heavier station. */
export function connect(w:World,left:string,right:string) {
  const a=asset(w,left),b=asset(w,right),group=linked(w,left)
  if(a===b||a.links.includes(right)||a.flight.body!==b.flight.body||norm(sub(a.flight.r,b.flight.r))>20||norm(sub(a.flight.v,b.flight.v))>.5)fail('LINK','Require distinct co-moving endpoints without an existing direct link')
  // A second passage within an assembly closes a loop, not a second mass.
  const all=group.includes(b)?group:group.concat(linked(w,right));let momentum:Vec=[0,0,0],kg=0
  for(const s of all){const m=mass(s.flight)-s.flight.rig!.attached;momentum=add(momentum,scale(s.flight.v,m));kg+=m}
  const root=all.find(s=>s.kind!=='ship')??a
  for(const s of all){s.flight.r=[...root.flight.r];s.flight.v=scale(momentum,1/kg);s.flight.status=root.flight.status;s.flight.rig!.attached=0}
  root.flight.rig!.attached=kg-mass(root.flight)
  a.links.push(right);b.links.push(left);a.links.sort();b.links.sort()
}
export function disconnect(w:World,left:string,right:string) {
  const a=asset(w,left),b=asset(w,right)
  if(!a.links.includes(right))fail('LINK','Not connected')
  a.links.splice(a.links.indexOf(right),1);b.links.splice(b.links.indexOf(left),1)
  a.flight.berth!.mates=a.flight.berth!.mates.filter(m=>m.id!==right)
  b.flight.berth!.mates=b.flight.berth!.mates.filter(m=>m.id!==left)
  custody.due(w)
  for(const id of [left,right]) {
    const members=linked(w,id),root=members.find(s=>s.kind!=='ship')??members[0]
    for(const s of members)s.flight.rig!.attached=0
    for(const s of members)if(s!==root)root.flight.rig!.attached+=mass(s.flight)
  }
}
