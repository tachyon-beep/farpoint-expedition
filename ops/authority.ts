import { Rejection, type Agency, type Log, type Role } from './model.ts'
import type { Frame } from './sensors.ts'
import type { Instruction } from './instruction.ts'

export const responsibility={
  dynamics:'track target sampling calibrate',
  guidance:'control trim attitude chute rcs approach capture latch backoff release stage settle desaturate target sampling',
  systems:'bus power radiator recycle reset service desaturate move pump inspect repair prospect mine refine drive eva abort_work calibrate',
  propulsion:'control feed valve settle stage ion rcs move service',
  science:'scan sample prospect mine refine drive eva deploy recover calibrate track sampling trimProbe target',
  comms:'track antenna power bus deploy trimProbe target sampling reset',
}
const groups={
  dynamics:'star imu radar doppler optical nav tracking air berth environment',
  guidance:'star imu radar doppler optical nav tracking air berth fuel thermal',
  propulsion:'fuel plant inventory nav imu thermal environment',
  science:'survey nav tracking environment air optical inventory',
  comms:'tracking optical plant nav',
  systems:'plant environment fuel thermal inventory berth air',
}
export const leader=(role:Role)=>role==='director'||role==='solo'
export const roster=(a:Agency):Role[]=>a.options.roles??['solo']
export function member(a:Agency,role:Role) {
  if(!roster(a).includes(role)) throw new Rejection('FORBIDDEN','Role is not assigned to this operation')
}
export function visible(role:Role,frame:Frame) {
  if(role==='director'||role==='solo') return frame
  const allowed=groups[role].split(' ')
  return Object.fromEntries(Object.entries(frame).filter(([,x])=>x.instrument==='panel' || allowed.includes(x.instrument)))
}
export function seeLog(role:Role,e:Log) {
  return !e.directed||e.role===role||e.directed===role||role==='director'
}
export function clearance(a:Agency,role:Role,actions:Instruction[]) {
  let review=false
  for(const x of actions) {
    if(a.options.family==='impossible' && !['control','cut','power','safe','sampling','calibrate','track','settle','antenna'].includes(x.op)) {
      throw new Rejection('CONTRACT','Chemical acceptance only: no other propulsion, staging, servicing or changes of mass')
    }
    if(role==='solo'||role==='director'||x.op==='cut'||x.op==='safe') continue
    if(!responsibility[role].split(' ').includes(x.op) || (role==='comms' && x.op==='bus' && x.circuit!=='radio') ||
      (role==='propulsion' && ((x.op==='service' && x.system!=='leak') || (x.op==='move' && x.resource!=='fuel'))) ||
      (role==='propulsion' && x.op==='control' && (x.mode!==undefined || x.pitch!==undefined || x.heading!==undefined))) {
      throw new Rejection('FORBIDDEN',`${role} may not command ${x.op}`)
    }
    review ||= ['stage','release','capture','latch','move','pump','service','reset','eva','ion','deploy','valve'].includes(x.op) ||
      (x.op==='control'&&!!x.throttle) || (x.op==='bus'&&!x.on)
  }
  return review && roster(a).includes('director')
}
