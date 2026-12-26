import { add, clamp, cross, dot, norm, scale, sub, unit } from '../sim/math.ts'
import { elements, ephemeris } from '../sim/orbit.ts'
import type { Body, Catalog, State, Vec, View } from '../sim/types.ts'
import { globe, glow, stars, type Paint } from './scene-sky.ts'

const tau=2*Math.PI, mint='#65e6c4', orange='#ff915a', ivory='#f3f7fa', blue='#8dcaff'
const mono='Consolas, "Liberation Mono", monospace'
interface Point { x:number; y:number; depth:number }
interface Marker { point:Point; text:string; color:string; id?:string; radius:number; kind?:'ship'|'station'|'node' }
interface Hit { x:number;y:number;r:number;id:string }
export function lengthLabel(m:number) {
  if (m>=1e9) return `${+(m/1e9).toFixed(2)} Gm`
  if (m>=1e6) return `${+(m/1e6).toFixed(2)} Mm`
  if (m>=1e3) return `${+(m/1e3).toFixed(1)} km`
  return `${+m.toFixed(1)} m`
}

// Geometric osculating conics. Bound arcs crossing the planet stop at the
// surface. Open arcs end at the SOI instead of joining through the asymptote.
function conic(s:State, body:Body, apo:number|null, peri:number, point:(r:Vec)=>Point, markers:Marker[]) {
  const h=cross(s.r,s.v), p=dot(h,h)/body.mu
  const eVector=sub(scale(cross(s.v,h),1/body.mu),unit(s.r)), e=norm(eVector)
  const limit=body.soi, radius=body.radius
  const apoRadius=apo===null ? Infinity : radius+apo
  const segments: Point[][]=[]
  if (p<radius*1e-10) {
    const upper=point(scale(unit(s.r),Math.min(limit,apoRadius)))
    segments.push([point(scale(unit(s.r),radius)),upper])
    if (apo!==null && apoRadius<limit) markers.push({point:upper,text:`Ap ${lengthLabel(apo)}`,color:blue,radius:4,kind:'node'})
    return segments
  }
  const major=e>1e-9?unit(eVector):unit(s.r), minor=cross(unit(h),major)
  const at=(a:number,r:number) => point(add(scale(major,Math.cos(a)*r),scale(minor,Math.sin(a)*r)))
  const entry=peri>=0 ? 0 : Math.acos(clamp((p/radius-1)/e,-1,1))
  const exit=apoRadius<=limit ? Math.PI : Math.acos(clamp((p/limit-1)/e,-1,1))
  for (const sign of [-1,1]) {
    const arc:Point[]=[]
    for (let k=0;k<=192;k++) {
      const a=entry+(exit-entry)*k/192
      arc.push(at(sign*a,clamp(p/(1+e*Math.cos(a)),radius,limit)))
    }
    segments.push(arc)
    if (sign===1 && exit<Math.PI) markers.push({point:arc.at(-1)!,text:'SOI EXIT',color:orange,radius:4,kind:'node'})
    if (sign===-1 && entry>0) markers.push({point:arc[0],text:'SURFACE',color:orange,radius:4,kind:'node'})
  }
  if (apo!==null && apo>=0 && apoRadius<=limit) markers.push({point:at(Math.PI,apoRadius),text:`Ap ${lengthLabel(apo)}`,color:blue,radius:4,kind:'node'})
  if (peri>=0) markers.push({point:at(0,radius+peri),text:`Pe ${lengthLabel(peri)}`,color:blue,radius:4,kind:'node'})
  return segments
}

function annotations(ctx:Paint,markers:Marker[],w:number,h:number,hits:Hit[]) {
  const used:{l:number;t:number;r:number;b:number}[]=[]
  ctx.font=`600 11px ${mono}`;ctx.textBaseline='middle'
  for (const {point:{x,y},id,text,color,radius:r,kind} of markers) {
    if (x<0 || x>w || y<0 || y>h) continue
    if (id) hits.push({x,y,r:Math.max(r,13),id})
    ctx.lineWidth=1.7;ctx.strokeStyle=color;ctx.fillStyle='#071522'
    if (kind==='ship') {
      glow(ctx,x,y,22,'#65e6c494')
      ctx.fillStyle=mint
      ctx.beginPath();ctx.moveTo(x,y-8);ctx.lineTo(x+7,y+7);ctx.lineTo(x,y+4);ctx.lineTo(x-7,y+7);ctx.closePath();ctx.fill()
    } else if (kind==='station') {
      ctx.strokeRect(x-6,y-6,12,12)
    } else if (kind==='node') {
      ctx.beginPath();ctx.arc(x,y,r,0,tau);ctx.fill();ctx.stroke()
    }
    const width=ctx.measureText(text).width+15
    const d=r>60 ? 0 : r+8
    // Search around the anchor, keeping a leader when two or more craft overlap.
    const sides=r>60?[[0,0],[0,-23],[0,23]]:[[1,-1],[1,1],[-1,-1],[-1,1],[1,-2],[-1,2],[0,-3],[0,3]]
    for (const [sx,sy] of sides) {
      const cx=x+sx*(d+width/2), cy=y+sy*(d*.67+12), l=cx-width/2,t=cy-10
      if (l<5 || t<41 || l+width>w-5 || t+20>h-46) continue
      if (used.some(box=>l+width>box.l && l<box.r && t+20>box.t && t<box.b)) continue
      used.push({l:l-3,r:l+width+3,t:t-3,b:t+23})
      if (r<=60) {
        ctx.lineWidth=.8;ctx.strokeStyle=color+'a0';ctx.beginPath();ctx.moveTo(x+sx*r*.71,y+Math.sign(sy)*r*.71);ctx.lineTo(cx-sx*width/2,cy);ctx.stroke()
      }
      ctx.fillStyle='#08111ecc';ctx.beginPath();ctx.roundRect(l,t,width,20,4);ctx.fill()
      ctx.fillStyle=color;ctx.fillText(text,l+7,cy+.5)
      if (id) hits.push({x:cx,y:cy,r:Math.max(width/2,12),id})
      break
    }
  }
}

export function orbitChart() {
  let yaw=.38, tilt=1.11, zoom=1, dx=0,dy=0
  let focus='local', hits:Hit[]=[]
  function select(id:string) {
    focus=id;zoom=1;dx=dy=0;yaw=.38;tilt=1.11
  }
  return {
    select,
    get focus() {return focus},
    drag(x:number,y:number,pan:boolean) {
      if (pan) {dx+=x;dy+=y}
      else { yaw+=x*.006;tilt=clamp(tilt-y*.006,-Math.PI/2,Math.PI/2) }
    },
    scale(factor:number,x:number,y:number) {
      const next=clamp(zoom*factor,.025,200)
      dx=x+(dx-x)*next/zoom;dy=y+(dy-y)*next/zoom;zoom=next
    },
    hit(x:number,y:number) {
      return hits.find(h=>(h.x-x)**2+(h.y-y)**2<=h.r*h.r)?.id
    },
    draw(ctx:Paint,w:number,h:number,view:View,catalog:Catalog) {
      ctx.save();stars(ctx,w,h,yaw,tilt)
      const {flight:f,station,telemetry:{orbit}}=view, {bodies}=catalog, home=bodies[f.body]
      if (focus==='station' && !station) select('local')
      const rendezvous=focus==='station' && station
      const parent=home.parent && bodies[home.parent]
      const program=view.universe
      const tracked=focus.startsWith('craft:') ? program?.ships.find(p=>p.id===focus.slice(6) && !p.linked && p.status!=='destroyed') : undefined
      if (!tracked && focus.startsWith('craft:')) select('local')
      const primary=tracked ? bodies[tracked.body] : focus==='moons' ? (parent && parent.parent ? parent : home) : focus==='system' ? bodies.sol : bodies[focus] ?? home
      const all=Object.values(bodies), children=all.filter(b=>b.parent===primary.id)
      let extent=primary.radius*1.25
      if (focus==='local') extent=Math.max(extent,norm(f.r),Math.min(home.soi,(orbit.apoapsis ?? 0)+home.radius))
      else if (tracked) extent=Math.max(extent,norm(tracked.r),Math.min(primary.soi,(tracked.orbit.apoapsis ?? 0)+primary.radius))
      else if (rendezvous) extent=Math.max(22,rendezvous.distance*.72)
      else for (const child of children) extent=Math.max(extent,child.distance+child.radius)
      const ppm=.386*Math.min(w,h)*zoom/extent
      const sin=Math.sin(yaw), cos=Math.cos(yaw), st=Math.sin(tilt),ct=Math.cos(tilt)
      const project=(r:Vec):Point=>{
        const up=sin*r[0]+cos*r[1]
        return {x:w/2+dx+(cos*r[0]-sin*r[1])*ppm,y:h/2+dy-(st*up+ct*r[2])*ppm,depth:(st*r[2]-ct*up)*ppm}
      }
      const origin:Vec=rendezvous?scale(add(f.r,rendezvous.r),-.5):[0,0,0]
      const relative=(r:Vec) => project(add(origin,r))
      const center=project(origin), radius=primary.radius*ppm
      const markers:Marker[]=[], nodes:Marker[]=[]
      const stroke=(points:Point[],color:string,width:number,front?:boolean)=>{
        ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath()
        let pen=false
        for (let i=1;i<points.length;i++) {
          const a=points[i-1],b=points[i]
          if (front!==undefined && (a.depth+b.depth>=2*center.depth)!==front) {pen=false;continue}
          if (!pen) ctx.moveTo(a.x,a.y)
          ctx.lineTo(b.x,b.y);pen=true
        }
        ctx.stroke()
      }
      const ring=(s:State)=>{
        const tangent=scale(unit(s.v),norm(s.r)), points:Point[]=[]
        for (let j=0;j<=288;j++) {
          const a=tau*j/288
          points.push(relative(add(scale(s.r,Math.cos(a)),scale(tangent,Math.sin(a)))))
        }
        return points
      }
      const bodiesOnScreen:{body:Body;p:Point;r:number}[]=[]
      for (const child of children) {
        if (rendezvous) continue
        const state=ephemeris(child.id,f.t), p=relative(state.r), r=Math.max(5,child.radius*ppm)
        // At low viewing inclinations even a distant orbit can cross the chart.
        const normal=unit(cross(state.r,state.v))
        const foreshortening=Math.abs(st*normal[2]-ct*(sin*normal[0]+cos*normal[1]))
        if (foreshortening*child.distance*ppm<Math.hypot(w,h)/2+Math.hypot(dx,dy)) {
          stroke(ring(state),child.color+'57',1)
        }
        if (p.x+r<0 || p.y+r<0 || p.x-r>w || p.y-r>h) continue
        if (ppm*child.soi>r+3) {
          ctx.setLineDash([3,5]);ctx.strokeStyle=child.color+'77';ctx.lineWidth=1
          ctx.beginPath();ctx.arc(p.x,p.y,ppm*child.soi,0,tau);ctx.stroke();ctx.setLineDash([])
        }
        bodiesOnScreen.push({body:child,p,r})
      }
      const locate=(body:Body,r:Vec)=>{
        while (body!==primary && body.parent) {
          r=add(r,ephemeris(body.id,f.t).r);body=bodies[body.parent]
        }
        return body===primary ? relative(r) : null
      }
      const vessel=locate(home,f.r)
      if (vessel) markers.push({point:vessel,text:f.design.name.toUpperCase(),id:'local',color:mint,radius:9,kind:'ship'})
      const arcs=home===primary && f.status==='flying'?conic(f,home,orbit.apoapsis,orbit.periapsis,relative,nodes):[]
      const fleet=view.frontier?.fleet
      const path=station && !fleet?.target && !program?.target && home===primary?ring(station):null
      if (station && !program?.target && home===primary) markers.push({point:relative(station.r),text:`${station.name.toUpperCase()} · ${lengthLabel(station.distance)}`,color:orange,radius:8,id:'station',kind:'station'})
      const tracks: { arcs: Point[][]; color: string }[]=[]
      if (program) for (const ship of program.ships) {
        if (ship.linked || ship.status==='destroyed') continue
        const point=locate(bodies[ship.body],ship.r)
        if (!point) continue
        const target=program.target===ship.id
        const color=target ? orange : ship.distress ? '#ff9199' : ship===tracked ? ivory : '#c7aeff'
        const details=target && ship.range!==null ? ` · ${lengthLabel(ship.range)}` : ''
        markers.push({point,text:`${ship.id} ${ship.name.toUpperCase()}${details}`,color,radius:7,kind:'station',
          id:target && station && primary===home ? 'station' : `craft:${ship.id}`})
        if (ship.body===primary.id && ship.status==='flying') {
          const o=ship.orbit
          tracks.push({arcs:conic(ship,primary,o.apoapsis,o.periapsis,relative,ship===tracked?nodes:[]),color})
        }
      }
      if (fleet) for (const p of fleet.probes) {
        if (p.body!==primary.id || p.status!=='orbiting') continue
        const picked=p.id===fleet.target, o=elements(p,primary)
        const color=picked?orange:p.kind==='relay'?'#a5beff':p.kind==='tanker'?'#f7d278':'#e4adff'
        if (!picked) markers.push({point:relative(p.r),text:p.id.toUpperCase(),color,radius:6,kind:'station'})
        tracks.push({arcs:conic(p,primary,o.apoapsis,o.periapsis,relative,[]),color})
      }
      for (const front of [false,true]) {
        if (front && Math.hypot(center.x-w/2,center.y-h/2)<radius*1.5+Math.hypot(w,h)) {
          const r=Math.max(10,radius)
          if (primary.atmosphere && radius>55) {
            ctx.strokeStyle='#5698e152';ctx.lineWidth=1;ctx.setLineDash([2,6]);ctx.beginPath();ctx.arc(center.x,center.y,r+primary.atmosphere*ppm,0,tau);ctx.stroke();ctx.setLineDash([])
          }
          globe(ctx,primary,center.x,center.y,r)
          markers.push({point:center,text:primary.name.toUpperCase(),color:ivory,radius:r,id:primary.id})
        }
        if (tracks.length) {
          ctx.setLineDash([5,5])
          for (const track of tracks) for (const arc of track.arcs) stroke(arc,track.color,1.1,front)
          ctx.setLineDash([])
        }
        for (const arc of arcs) stroke(arc,mint,1.8,front)
        if (path) {ctx.setLineDash([6,7]);stroke(path,orange,1.45,front);ctx.setLineDash([])}
      }
      for (const {body,p,r} of bodiesOnScreen) {
        if (r>7) globe(ctx,body,p.x,p.y,r)
        else {
          glow(ctx,p.x,p.y,r*3,body.color+'98');ctx.fillStyle=body.color;ctx.beginPath();ctx.arc(p.x,p.y,r,0,tau);ctx.fill()
        }
        markers.push({point:p,text:body.name.toUpperCase(),color:body.color,radius:r,id:body.id})
      }
      hits=[];annotations(ctx,markers.concat(nodes),w,h,hits)
      const steps=10**Math.floor(Math.log10(96/ppm)), distance=steps*(96/ppm/steps>=5?5:96/ppm/steps>=2?2:1)
      const left=w-22-distance*ppm
      ctx.strokeStyle='#b1c5d5';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(left,36);ctx.lineTo(left,41);ctx.lineTo(w-22,41);ctx.lineTo(w-22,36);ctx.stroke()
      ctx.textAlign='right';ctx.fillStyle='#cadce9';ctx.fillText(lengthLabel(distance),w-22,25)
      ctx.restore()
      return rendezvous ? 'Rendezvous' : tracked ? `${primary.name} · ${tracked.id}` : primary.name
    },
  }
}
