import { DEG, clamp } from '../sim/math.ts'
import type { View, Vec } from '../sim/types.ts'
import { glow, type Paint } from './scene-sky.ts'

const tau=Math.PI*2, mono='Consolas, "Liberation Mono", monospace'
export function navball(ctx:Paint,w:number,h:number,view:View,velocity:Vec) {
  const {pitch,heading}=view.telemetry
  const r=clamp(Math.min(w*.094,h*.086),32,66)
  const x=r+(w<510?17:32),y=h-r-(w<510?20:32)
  ctx.save();ctx.translate(x,y)
  function disc(radius:number,color:string | CanvasGradient) {
    ctx.fillStyle=color;ctx.beginPath();ctx.arc(0,0,radius,0,tau);ctx.fill()
  }
  ctx.shadowBlur=16;ctx.shadowColor='#0413209c'
  disc(r+9,'#091421db');ctx.shadowBlur=0
  ctx.lineWidth=1;ctx.strokeStyle='#bccad466';ctx.stroke()
  for (let i=0;i<72;i++) {
    ctx.rotate(tau/72);ctx.fillStyle=i%3?'#667888':'#e8f6ff';ctx.fillRect(-.5,r+2,1,i%3?2:4)
  }
  ctx.save()
  const sky=ctx.createLinearGradient(0,-r,0,r)
  sky.addColorStop(0,'#184878');sky.addColorStop(.73,'#388fbb');sky.addColorStop(1,'#66adc3')
  disc(r,sky);ctx.clip()
  const p=pitch*DEG, hdg=heading*DEG, cp=Math.cos(p), sp=Math.sin(p)
  const earth=ctx.createLinearGradient(0,-r,0,r)
  earth.addColorStop(0,'#d39554');earth.addColorStop(1,'#743623')
  ctx.fillStyle=earth;ctx.beginPath()
  for (let i=0;i<=64;i++) {
    const a=i*Math.PI/64
    ctx.lineTo(-r*Math.cos(a),r*sp*Math.sin(a))
  }
  ctx.arc(0,0,r,0,Math.PI);ctx.fill()
  // Orthographic spherical graticule in the vessel's actual heading frame.
  function grid(lat:number|null,lon:number|null) {
    let visible=false;ctx.beginPath()
    for (let i=0;i<=96;i++) {
      const a=lat ?? (i/96-.5)*Math.PI, b=lon ?? (i/96-.5)*tau
      const f=Math.cos(a)*Math.cos(b), s=Math.sin(a)
      if (cp*f+sp*s<0) {visible=false;continue}
      const u=r*Math.cos(a)*Math.sin(b), v=r*(sp*f-cp*s)
      if (visible) ctx.lineTo(u,v); else ctx.moveTo(u,v)
      visible=true
    }
    ctx.lineWidth=lat===0?1.9:.75;ctx.strokeStyle=lat===0?'#effbff':'#d9f1ff78';ctx.stroke()
  }
  for (let i=-5;i<=5;i++) grid(i*Math.PI/12,null)
  for (let i=0;i<12;i++) grid(null,i*Math.PI/6-hdg)
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#deeefd';ctx.font=`bold ${r<43?8:10}px ${mono}`
  for (let i=0;i<4;i++) {
    const angle=i*Math.PI/2-hdg
    if (cp*Math.cos(angle)*.92+sp*.39<0) continue
    ctx.fillText('NESW'[i],r*.89*Math.sin(angle),r*(sp*.89*Math.cos(angle)-cp*.4))
  }
  const gloss=ctx.createRadialGradient(-r*.22,-r*.22,r*.23,0,0,r)
  gloss.addColorStop(0,'#e7faff15');gloss.addColorStop(.83,'#03121e0a');gloss.addColorStop(1,'#02091686')
  disc(r,gloss)
  if (view.telemetry.speed>1) {
    const [east,up,south]=velocity
    const f=east*Math.sin(hdg)-south*Math.cos(hdg), right=east*Math.cos(hdg)+south*Math.sin(hdg)
    const sign=cp*f+sp*up>=0?1:-1, x=right*sign*r*.92, y=(sp*f-cp*up)*sign*r*.92
    ctx.strokeStyle='#89ffbf';ctx.lineWidth=1.7
    ctx.beginPath();ctx.arc(x,y,5,0,tau);ctx.stroke()
    if (sign<0) {
      ctx.beginPath();ctx.moveTo(x-4,y-4);ctx.lineTo(x+4,y+4);ctx.moveTo(x+4,y-4);ctx.lineTo(x-4,y+4);ctx.stroke()
    }
  }
  ctx.restore()
  ctx.beginPath();ctx.moveTo(-r*.5,0);ctx.lineTo(-r*.2,0);ctx.lineTo(-r*.11,5);ctx.lineTo(0,0);ctx.lineTo(r*.11,5);ctx.lineTo(r*.2,0);ctx.lineTo(r*.5,0)
  ctx.strokeStyle='#44240a';ctx.lineWidth=4;ctx.stroke();ctx.strokeStyle='#ffb03f';ctx.lineWidth=2.5;ctx.stroke()
  ctx.textBaseline='middle';ctx.textAlign='center'
  const compact=w<520
  const labels=[`HDG ${String(Math.round(heading)%360).padStart(3,'0')}°`,`PIT ${pitch>=0?'+':''}${Math.round(pitch)}°`]
  for (const [i,label] of labels.entries()) {
    const top=(i ? 1 : -1)*(r+4)
    ctx.fillStyle='#0c1724ed';ctx.beginPath();ctx.roundRect(-32,top-9,64,18,4);ctx.fill()
    ctx.font=`600 ${compact?10:11}px ${mono}`;ctx.fillStyle='#f2f8ff';ctx.fillText(label,0,top+.5)
  }
  ctx.restore()
}

export function effects(ctx:Paint,view:View,x:number,y:number,dx:number,dy:number,pixelsPerMeter:number) {
  const {flight:f,telemetry:t}=view
  ctx.save()
  ctx.translate(x,y);ctx.rotate(Math.atan2(-dx,dy))
  const scale=pixelsPerMeter
  if (f.status==='destroyed') {
    for (let i=0;i<45;i++) {
      const u=Math.sin(53*i)*scale*(1+i*.13),v=Math.cos(17*i)*scale*(1+i*.14)
      glow(ctx,u,v,(2+i*.06)*scale,i%3===1?'#241c24b0':'#fa732293')
    }
    glow(ctx,0,0,scale*4,'#fffcbc')
  } else if (f.status==='flying') {
    const power=f.stages[0]?.fuel>0?f.controls.throttle:0
    if (power>0) {
      const air=t.density>.03
      const len=Math.hypot(dx,dy)*power*(air?9:13), width=scale*(air ? .86 : 1.45)*Math.sqrt(f.stages[0].engines)
      if (air) {
        for (let i=0;i<24;i++) {
          const k=(i+1)/24, r=width*(1+k*4)
          glow(ctx,Math.sin(i*31+f.t*13)*r*.47,len*(.72+2*k),r,'#fff2d966')
        }
      }
      for (let i=0;i<3;i++) {
        const r=width*(1-i*.27), h=len*(1-i*.26)*(1+.038*Math.sin(f.t*59+i))
        const g=ctx.createLinearGradient(0,0,0,h || 1)
        g.addColorStop(0,i?'#fffffa':'#ffe7b5');g.addColorStop(.43,i?'#fff5b5':air?'#ff941cdc':'#96c6ffee');g.addColorStop(1,air?'#ff551100':'#594af900')
        ctx.fillStyle=g;ctx.beginPath();ctx.moveTo(-r*.71,0);ctx.quadraticCurveTo(-r,h*.33,0,h);ctx.quadraticCurveTo(r,h*.33,r*.71,0);ctx.fill()
      }
      glow(ctx,0,0,width*2.6,'#fff1afdf')
    }
    if (f.heat>.17) {
      ctx.globalAlpha=clamp((f.heat-.17)*1.8,0,1)
      ctx.globalCompositeOperation='lighter'
      for (let i=0;i<32;i++) {
        const position=i/31
        glow(ctx,(i%2?1:-1)*(1.17+position*2)*scale,(.2-position*8)*scale,1.55*scale,position<.3?'#ff781dad':'#f232162e')
      }
    }
  }
  ctx.restore()
}
