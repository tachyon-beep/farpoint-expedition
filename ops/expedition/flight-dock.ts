import { conjugate, matingRotation, portPair } from '../../sim/assembly.ts'
import { relativeReadings } from '../../sim/berth.ts'
import { add, norm, scale, sub, unit } from '../../sim/math.ts'
import { properties } from '../../sim/rig.ts'
import { apply, compose, fromBody } from '../../sim/rotation.ts'
import { executeTool, fail, type Access, type Asset, type World } from '../endurance/core.ts'
import { berth } from './launch-berth.ts'
import { cap, close, type Response } from './pilot.ts'

/** Clear, acquire and capture through the same port checks as a manual
 * approach. Only the grapple, not this autopilot, may constrain two hulls. */
export function dock(w:World,a:Asset,b:Asset,who:Access,mu:number,port?:number,peerPort?:number):Response {
  const f=a.flight,g=b.flight,rig=f.rig!,selection=f.berth!.selection
  const request=(action:string)=>executeTool(berth,w,who,{asset:a.id,peer:b.id,action,port,peerPort})
  const radar=relativeReadings(a,b)
  if(radar.range===undefined||a.computer.sensors.faults.berth)fail('RADAR','No line-of-sight rendezvous solution')
  const tidy=():Response=>({phase:'capture',error:radar.gap,interval:.25,acceleration:[0,0,0]})
  if(selection?.since!==undefined){
    if(radar.settle>=3&&radar.alignment<.5&&Math.abs(radar.rollError)<.5&&radar.spin<.25&&Math.hypot(radar.gap,radar.lateral)<.025){
      request('latch');return {...tidy(),done:true}
    }
    return tidy()
  }
  const separation=sub(g.r,f.r),velocity=sub(g.v,f.v)
  const gravity=sub(scale(g.r,mu/norm(g.r)**3),scale(f.r,mu/norm(f.r)**3))
  if(radar.range>250)return close(sub(separation,scale(unit(separation),80)),velocity,gravity)
  if(!selection)request('approach')
  const pick=f.berth!.selection!
  if(pick.id!==b.id||pick.passive)fail('PORT','Another approach owns this port')
  const pair=portPair(f,g,pick.port,pick.peerPort)
  if(!pair)fail('PORT','Incompatible or inaccessible ring')
  const measured=selection?radar:relativeReadings(a,b)
  if(measured.corridor&&measured.gap<=.32&&measured.lateral<.09&&measured.alignment<3&&Math.abs(measured.rollError)<5&&
     measured.closing>=0&&measured.closing<.13&&Math.hypot(measured.portVx,measured.portVy)<.04&&measured.spin<.5){
    f.controls.throttle=0;rig.torque=[0,0,0];w.physics.firing[a.id]=false
    request('capture');return tidy()
  }
  // Body wheel servo. Follow a fixed pair of keys to prevent roll chatter
  // halfway between equivalent mates. Torque and momentum are clipped by rig.
  const shape=properties(f),goal=compose(g.rig!.q,conjugate(matingRotation(pair.left,pair.right,0)))
  const dq=compose(conjugate(rig.q),goal)
  const rate=cap(scale([dq[0],dq[1],dq[2]],dq[3]<0?-.6:.6),.17)
  rig.torque=cap(scale(apply(shape,sub(rate,rig.omega)),1/(2400+5400*shape.wheels)),1)
  const tip=fromBody(g.rig!.q,sub(pair.right.tip,g.berth!.origin??properties(g,true).center))
  const normal=fromBody(compose(g.rig!.q,pair.right.q),[0,0,1])
  const aligned=measured.alignment<3&&Math.abs(measured.rollError)<5&&measured.spin<.5
  const offset=sub(add(tip,scale(normal,aligned?.06:12)),fromBody(goal,sub(pair.left.tip,shape.center)))
  return close(add(separation,offset),velocity,gravity)
}
