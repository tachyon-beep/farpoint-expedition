import { add, clamp, cross, DEG, dot, norm, scale, sub, unit } from '../../sim/math.ts'
import type { State, Vec } from '../../sim/types.ts'

/** Body-centred, inertial SI. Inputs are sampled locally, not a propagated
 * future trajectory. The only output to propulsion is a requested acceleration. */
export interface Fix extends State { body:string; radius:number; spin:number; mu:number }
export interface Response { acceleration:Vec; phase:string; interval:number; error:number; done?:boolean }
export function surface(lat:number,lon:number,angle=0):Vec {
  const phi=lat*DEG,theta=lon*DEG+angle
  return [Math.cos(theta)*Math.cos(phi),Math.sin(theta)*Math.cos(phi),Math.sin(phi)]
}
export function separation(left:Vec,right:Vec){return Math.atan2(norm(cross(left,right)),dot(left,right))}
export function cap(vector:Vec,max:number){const n=norm(vector);return n>max?scale(vector,max/n):vector}
const east=(u:Vec):Vec=>Math.hypot(u[0],u[1])>1e-9?unit([-u[1],u[0],0]):[0,1,0]
const plane=(v:Vec,u:Vec)=>sub(v,scale(u,dot(u,v)))
const velocity=(d:number,brake:number,limit:number)=>Math.sign(d)*Math.min(limit,Math.sqrt(2*brake*Math.abs(d)),.14*Math.abs(d))

// Radial feedback and the transverse velocity loop are coupled by the
// polar-coordinate centripetal and angular momentum terms. Omitting them
// causes the controller to climb in turns and undershoot insertion.
function polar(f:Fix,along:Vec,height:number,limit:number,brake:number,touch=false){
  const r=norm(f.r),up=unit(f.r),vr=dot(f.v,up),vt=plane(f.v,up)
  const goal=height-(r-f.radius),rate=velocity(goal,brake,limit)
  const radial=clamp(((touch?Math.min(-.65,rate):rate)-vr)/2,-1.6,1.6)
  const lateral=add(cap(scale(sub(along,vt),.4),1.5),scale(vt,vr/r))
  return add(scale(up,radial+f.mu/(r*r)-dot(vt,vt)/r),lateral)
}
export function inject(f:Fix,altitude:number):Response {
  const r=norm(f.r),up=unit(f.r),error=r-f.radius-altitude
  const along=scale(east(up),Math.sqrt(f.mu/(f.radius+altitude)))
  return {acceleration:polar(f,along,altitude,65,.42),phase:error< -200?'climb':'inject',interval:.5,error,
    done:Math.abs(error)<.75&&norm(sub(f.v,along))<.008}
}

/** Move around an obstructing primary at positive clearance before committing
 * to a direct approach. A unit tangent at antipodes is underdetermined. */
export function depart(f:Fix,center:Vec):Response {
  const up=unit(f.r),tangent=plane(unit(center),up)
  const along=scale(norm(tangent)<1e-8?east(up):unit(tangent),Math.min(132,Math.sqrt(.25*f.radius)))
  return {acceleration:polar(f,along,1200,24,.25),phase:'depart',interval:1,error:separation(up,center)*f.radius}
}

/** Optical line of sight and closing speed to a moving centre, also valid
 * across a patch: the relative state is invariant under origin translation.
 * Command velocity falls on a braking parabola BEFORE reaching the new SOI. */
export function transfer(f:Fix,center:State,radius:number):Response {
  const dr=sub(center.r,f.r),error=norm(dr)-radius-1600
  const desired=add(center.v,scale(unit(dr),velocity(error,.5,180)))
  const dv=sub(desired,f.v),cruise=error>40000&&norm(dv)<4
  const acceleration=add(cap(scale(dv,cruise?.15:.35),1.5),scale(f.r,f.mu/norm(f.r)**3))
  return {acceleration,interval:cruise?4:1,error,phase:error<40000?'brake':cruise?'cruise':'escape'}
}

/** Fly the short great circle in the body-fixed frame. Drop below the
 * clearance shelf only after range and transverse speed have both closed. */
export function land(f:Fix,point:Vec,localHeight:number,short:boolean,descending:boolean):Response {
  const r=norm(f.r),up=unit(f.r),tangent=plane(point,up),error=separation(up,point)*r
  const ground:Vec=[-f.r[1]*f.spin,f.r[0]*f.spin,0]
  const residual=norm(plane(sub(f.v,ground),up))
  const final=descending||error<1.5&&residual<.35
  const speed=velocity(error,short?.18:.34,Math.min(134,Math.sqrt(.26*f.radius)))
  const along=add(ground,scale(norm(tangent)<1e-9?east(up):unit(tangent),speed))
  const height=final?localHeight:short?115:Math.min(1200,Math.max(180,.04*error))
  const acceleration=polar(f,along,height,short?7:60,short?.19:.36,final)
  if(short&&!final)return {acceleration:cap(acceleration,.57),phase:speed<residual?'brake':'hop',interval:.5,error}
  return {acceleration,phase:final?'descend':'approach',interval:final?.25:1,error}
}

/** Constrain a moving-frame correction to the stopping parabola. */
export function close(dr:Vec,dv:Vec,gravityDifference:Vec):Response {
  const error=norm(dr),speed=velocity(error,.12,80)
  const acceleration=sub(cap(scale(add(dv,scale(unit(dr),speed)),.4),.7),gravityDifference)
  return {acceleration,error,phase:error>250?'rendezvous':'align',interval:error>250?1:.25}
}
