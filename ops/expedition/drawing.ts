import { z } from 'zod'
import { createFlight, tanks } from '../../sim/flight.ts'
import { overlaps, refresh, reindex, syncTanks, type Hull, type Line } from '../../sim/hardware.ts'
import { equipment, seats, type Build, type ModuleKind } from '../../sim/program.ts'
import type { Design, Flight, Vec } from '../../sim/types.ts'
import { fail, name, type Asset, type World } from '../endurance/core.ts'
import { x } from './core.ts'

const partId=z.string().max(48).regex(/^(hub(:\d+)?|(?:tank|engine):\d+:\d+|module:\d+|adapter:\d+)$/)
const coordinate=z.number().min(-500).max(500),vec=z.tuple([coordinate,coordinate,coordinate])
const connector=z.enum(['spine','payload','micro'])
const service=z.enum(['power','fuel','coolant','data'])
const rating={axialN:z.number().min(1).max(1e9).optional(),bendingNm:z.number().min(1).max(1e10).optional()}
const joint=z.strictObject({travel:vec,seconds:z.number().min(.1).max(3600),watts:z.number().min(1).max(10000)})
const mount=z.strictObject({part:partId,parent:partId.optional(),at:vec.optional(),plug:connector.optional(),socket:connector.optional(),
  joint:joint.optional(),group:name.optional(),...rating})
const adapter=z.strictObject({parent:partId,at:vec,plug:connector,socket:connector,...rating})
const circuit=z.strictObject({id:name,service,from:partId,to:partId,rate:z.number().min(.001).max(1e8),loss:z.number().min(0).max(.99).optional(),
  unit:z.enum(['W','kg/s','frames/s']).optional(),open:z.boolean().optional()})
const stage=z.strictObject({engine:z.enum(['torrent','forge','spire','wisp','needle']),engines:z.int().min(1).max(12),
  tank:z.enum(['pod','slim','core','heavy']),tanks:z.int().min(1).max(20)})
const moduleKind=z.enum(Object.keys(equipment) as [ModuleKind,...ModuleKind[]])
export const draftSchema=z.strictObject({drawing:name,stages:z.array(stage).min(1).max(6).optional(),modules:z.array(moduleKind).max(40).optional(),
  coupler:z.enum(['universal','probe','drogue']).optional(),shield:z.boolean().optional(),legs:z.boolean().optional(),chutes:z.int().min(0).max(12).optional(),
  payloadKg:z.int().nonnegative().max(100000).optional(),oxygenKg:z.int().nonnegative().max(50000).optional(),waterKg:z.int().nonnegative().max(100000).optional(),
  ignitions:z.int().nonnegative().max(512).optional(),mounts:z.array(mount).max(240).optional(),adapters:z.array(adapter).max(16).optional(),
  lines:z.array(circuit).max(320).optional(),replace:z.array(service).max(4).optional(),units:z.literal('SI').optional()})
export type Draft=z.input<typeof draftSchema>
export interface Component {
  id:string;kind:ModuleKind|'hub'|'tank'|'engine'|'adapter';model:string;kg:number;at:Vec;radius:number;height:number;stage?:number
  group:string;parent:string;socket:string;plug:string;axialN:number;bendingNm:number;joint?:z.infer<typeof joint>
}
export interface Drawing {
  drawing:string;revision:number;design:Design;draft:Draft;parts:Component[];dryKg:number;payloadKg:number;price:number;lines:Line[]
  capacity:{fuel:number;water:number;oxygen:number;co2:number};ignitions:number
}
export interface State {drawings:Record<string,Drawing[]>}
export function init():State {return {drawings:{}}}
export function drawing(w:World,id:string,revision?:number):Drawing {
  const all=x(w).engineering.drawings[id],d=revision===undefined?all?.at(-1):all?.[revision-1]
  if(!d)fail('DRAWING','No such released drawing revision')
  return structuredClone(d)
}
const stockModules:ModuleKind[]=['port','rcs','wheel','radiator','battery','relay']
const spine={plug:'spine',socket:'spine',axialN:30_000_000,bendingNm:100_000_000}
function compileLines(parts:Component[],p:Draft) {
  const lines:Line[]=[],ids=new Set<string>(),nodes=new Map(parts.map(c=>[c.id,c]))
  const line=(service:Line['service'],from:string,to:string,rate:number,id=`line${lines.length}`,loss=0,open=true)=>{
    if(ids.has(id))fail('CIRCUIT',`Repeated line ${id}`)
    lines.push({id,service,from,to,rate,loss,open,tripped:false,flow:0});ids.add(id)
  }
  const replace=new Set(p.replace)
  for(const c of parts)if(c.id!=='hub') {
    if(!replace.has('power'))line('power','hub',c.id,5000)
    if(!replace.has('data'))line('data','hub',c.id,100)
    if(!replace.has('coolant')&&c.kind==='radiator')line('coolant','hub',c.id,1000)
    if(!replace.has('fuel')&&c.kind==='engine')for(const t of parts)
      if(t.kind==='tank'&&t.stage===c.stage)line('fuel',t.id,c.id,1000)
  }
  for(const l of p.lines??[]) {
    const a=nodes.get(l.from),b=nodes.get(l.to)
    if(!a||!b||a===b)fail('CIRCUIT',`${l.id}: two distinct installed endpoints required`)
    if(l.unit&&l.unit!==(l.service==='fuel'?'kg/s':l.service==='data'?'frames/s':'W'))fail('UNIT',`${l.id}: units do not match ${l.service}`)
    if(l.service==='fuel'&&(a.kind==='engine'||b.kind!=='engine'&&b.kind!=='tank'&&b.kind!=='adapter'&&b.kind!=='brace'&&b.kind!=='hub'))
      fail('CIRCUIT',`${l.id}: incompatible feed terminals`)
    if(l.service!=='fuel'&&b.id==='hub')fail('CIRCUIT',`${l.id}: the hub supplies ${l.service}`)
    line(l.service,l.from,l.to,l.rate,l.id,l.loss,l.open)
  }
  return lines
}

/** Absolute body-frame cylinders. Only the original stage tree can leave
 * together. Extra service loops do not introduce additional structural parents. */
export function compile(input:Draft,revision=1):Drawing {
  const p=draftSchema.parse(input),stages=p.stages??[{engine:'wisp',engines:1,tank:'core',tanks:1}],ignitions=p.ignitions??0
  const kinds=p.modules??stockModules,oxygenKg=p.oxygenKg??0,waterKg=p.waterKg??0
  const modules:NonNullable<Build['modules']>=[]
  let nose=1.5
  for(const ports of [false,true])for(const [i,kind] of kinds.entries())if((kind==='port')===ports) {
    const radius=Math.cbrt(equipment[kind].mass/480)
    modules[i]={kind,at:[0,0,nose+radius],...(ports?{coupler:p.coupler??'universal'}:{})}
    nose+=2*radius
  }
  const build={modules,mounts:[] as NonNullable<Build['mounts']>,oxygenKg,waterKg}
  const boosterKg=1430+ignitions,extra=3*oxygenKg+Math.ceil(.2*waterKg)+ignitions
  const design:Design={name:p.drawing,stages,legs:p.legs??true,shield:p.shield??true,chutes:p.chutes??0,
    payload:extra+(stages.length-1)*boosterKg,build}
  const f=createFlight(design),parts:Component[]=[{id:'hub',kind:'hub',model:'command',at:[0,0,0],radius:1.5,height:3,
    kg:1250+Number(design.legs)*180+Number(design.shield)*200+design.chutes*60+extra,group:'core',parent:'',...spine}]
  let top=-1.5
  for(let i=stages.length-1;i>=0;i--) {
    const recoverable=i<stages.length-1,s=stages[i],group=recoverable?`stage${i}`:'core'
    const root=recoverable?`hub:${i}`:'hub'
    if(recoverable) {
      parts.push({id:root,kind:'hub',model:'recovery',at:[0,0,top-1.5],radius:1.5,height:3,kg:boosterKg,stage:i,group,parent:'hub',...spine})
      top-=3
    }
    for(const b of f.rig!.parts)if(b.stage===i) {
      const tank=b.kind==='tank',n=Number(b.id.split(':')[2])
      const at:Vec=[b.at[0],b.at[1],b.at[2]-3*(stages.length-1-i)]
      parts.push({id:b.id,kind:b.kind,model:tank?s.tank:s.engine,at,radius:b.radius,height:b.height,kg:b.mass,
        stage:i,group,parent:tank&&n===s.tanks-1?root:`tank:${i}:${tank?n+1:0}`,...spine})
      top=Math.min(top,at[2]-b.height/2)
    }
  }
  for(const b of f.rig!.parts)if(b.stage===undefined)parts.push({id:b.id,kind:b.kind,model:b.kind,at:b.at,radius:b.radius,height:b.height,
    kg:b.mass,group:'core',parent:'hub',...spine})
  for(const [i,a] of (p.adapters??[]).entries())parts.push({id:`adapter:${i}`,kind:'adapter',model:`${a.plug}-${a.socket}`,kg:80,radius:.45,height:.9,
    group:'core',...spine,...a,axialN:a.axialN??2_000_000,bendingNm:a.bendingNm??5_000_000})
  const nodes=new Map(parts.map(c=>[c.id,c])),mounted=new Set<string>()
  for(const spec of p.mounts??[]) {
    const {part,...patch}=spec,c=nodes.get(part)
    if(!c||part==='hub')fail('MOUNT',`No replaceable mount ${part}`)
    if(mounted.has(part))fail('MOUNT',`Multiple load paths at ${part}`)
    if(patch.joint&&(!['radiator','relay','wing','lab','drill'].includes(c.kind)||!patch.joint.travel.some(Boolean)))
      fail('JOINT',`${part}: choose a moving end effector and nonzero travel`)
    mounted.add(part);Object.assign(c,patch)
  }
  for(const [i,c] of parts.entries())if(i) {
    const seen=new Set([c.id])
    let n=c
    while(n.id!=='hub') {
      const next=nodes.get(n.parent)
      if(!next)fail('MOUNT',`${n.id}: disconnected parent ${n.parent}`)
      if(seen.has(next.id))fail('MOUNT',`${n.id}: unsupported structural loop via ${next.id}`)
      seen.add(next.id);n=next
    }
    const parent=nodes.get(c.parent)!
    if(parent.socket!==c.plug)fail('INTERFACE',`${parent.id} ${parent.socket} cannot mate ${c.id} ${c.plug}; insert a rated adapter`)
    if(parent.joint)fail('JOINT',`${parent.id}: cannot support a child on a moving end effector`)
    const expected=c.stage!==undefined&&c.stage<stages.length-1?`stage${c.stage}`:'core'
    if(c.group!==expected||(c.kind==='hub'?c.parent!=='hub':parent.group!==c.group))fail('GROUP',`${c.id}: unsupported release group or load path`)
    for(let k=0;k<i;k++)if(overlaps(c,parts[k]))fail('COLLISION',`${c.id} intersects ${parts[k].id}`)
    if(c.kind==='engine'||c.kind==='tank')build.mounts.push({kind:c.kind,stage:c.stage!,index:Number(c.id.split(':')[2]),at:c.at})
    if(c.id.startsWith('module:'))modules[Number(c.id.slice(7))].at=c.at
  }
  const lines=compileLines(parts,p),dryKg=parts.reduce((s,c)=>s+c.kg,0),places=seats(f)
  design.payload+=parts.filter(c=>c.kind==='adapter').length*80
  const price=Math.ceil(dryKg*2+lines.length*5+parts.reduce((n,c)=>n+(c.kind==='engine'?1500:50)+
    (c.joint?300:0)+c.axialN/1e6+c.bendingNm/1e7,0))
  return {drawing:p.drawing,revision,design,draft:p,parts,dryKg,payloadKg:p.payloadKg??5000,price,lines,ignitions,
    capacity:{fuel:f.stages.reduce((n,s)=>n+s.capacity,0),water:14*places+waterKg,oxygen:4*places+oxygenKg,co2:4*places}}
}
export function draw(w:World,p:Draft) {
  const book=x(w).engineering.drawings,d=compile(p,(book[p.drawing]?.length??0)+1)
  ;(book[d.drawing]??=[]).push(structuredClone(d))
  return d
}
export function installed(a:Asset):Hull|undefined {return a.flight.rig?.hull}
export function fit(f:Flight,d:Drawing,serials:Record<string,string>) {
  const rig=f.rig!,h:Hull={drawing:d.drawing,revision:d.revision,payloadKg:d.payloadKg,serials:{...serials},mounts:{},
    lines:structuredClone(d.lines),index:{},order:[],thrustMoment:[0,0,0],watts:0,solar:1,radiators:0,batteries:0,flow:0,throttle:1}
  if(rig.hull||new Set(Object.values(serials)).size!==d.parts.length||d.parts.some(c=>!serials[c.id]))fail('INSTALL','Incomplete or repeated hull serials')
  rig.hull=h
  for(const c of d.parts)if(c.id!=='hub') {
    if(c.kind==='adapter'||c.kind==='hub')rig.parts.push({id:c.id,kind:'brace',stage:c.stage,at:[...c.at],radius:c.radius,height:c.height,
      mass:c.kg,temperature:288,load:0,failed:false})
    const m=h.mounts[c.id]={parent:c.parent,base:[...c.at] as Vec,axialN:c.axialN,bendingNm:c.bendingNm,forceN:0,momentNm:0,
      powered:false,linked:false,flow:0,cooling:0,watts:0}
    if(c.joint)Object.assign(m,{joint:{...structuredClone(c.joint),position:0,target:0,latched:true,wh:0}})
    if(c.kind==='tank')Object.assign(m,{capacity:tanks[c.model].capacity,fuel:0})
  }
  if(f.plant)for(let i=0;i<f.plant.startsLeft.length;i++)f.plant.startsLeft[i]+=d.ignitions
  reindex(rig);syncTanks(f);refresh(f)
  if(f.berth)for(const c of d.parts)f.berth.radius=Math.max(f.berth.radius,Math.hypot(...c.at)+Math.max(c.radius,c.height/2))
}
export function install(_w:World,a:Asset,d:Drawing,serials:Record<string,string>) {
  fit(a.flight,d,serials)
  a.stock.capacity=d.payloadKg
}
