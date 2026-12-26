import type { PerspectiveCamera } from 'three'
import type { Body, View } from '../sim/types.ts'
import { clamp, DEG } from '../sim/math.ts'

const tau = Math.PI*2
export type Paint = CanvasRenderingContext2D
export function surface(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width; canvas.height = height
  return canvas.getContext('2d')!
}
function random(seed: number) {
  return () => {
    seed = Math.imul(seed,1664525)+1013904223|0
    return (seed>>>0)/4294967296
  }
}
function gradient(ctx:Paint,y0:number,y1:number,...colors:string[]) {
  const g=ctx.createLinearGradient(0,y0,0,y1)
  colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color))
  return g
}
export function glow(ctx:Paint,x:number,y:number,r:number,color:string) {
  const g=ctx.createRadialGradient(x,y,0,x,y,r)
  g.addColorStop(0,color); g.addColorStop(1,color.slice(0,7)+'00')
  ctx.fillStyle=g
  ctx.fillRect(x-r,y-r,r*2,r*2)
}

// Periodic value noise, indexed in equirectangular UV space. Each body gets its
// own terrain field, shared by the flight horizon and map discs.
function noiseField(seed: number) {
  const rng=random(seed), field=Float32Array.from({length:65536},rng)
  return (x:number,y:number,n:number) => {
    x*=n; y*=n
    const i=Math.floor(x), j=Math.floor(y), a=i&(n-1), b=(i+1)&(n-1)
    const l=(j&255)*256, h=((j+1)&255)*256
    const u=x-i, v=y-j, s=u*u*(3-2*u), t=v*v*(3-2*v)
    return (field[l+a]*(1-s)+field[l+b]*s)*(1-t)+(field[h+a]*(1-s)+field[h+b]*s)*t
  }
}
interface Texture { data: Uint8ClampedArray; width: number; height: number }
const textures = new Map<string,Texture>()
function texture(body: Body) {
  const cached = textures.get(body.id)
  if (cached) return cached
  const haven=body.id==='haven', giant=body.id==='brume', star=body.id==='sol'
  const width=haven ? 1536 : 768, height=width/2, data=new Uint8ClampedArray(width*height*4)
  const noise=noiseField(body.id.charCodeAt(0)*167+body.id.length)
  const color=Number.parseInt(body.color.slice(1),16), red=color>>16, green=color>>8&255, blue=color&255
  const relief=new Float32Array(width)
  for (let y=0;y<height;y++) {
    const v=y/height, lat=Math.abs(2*v-1)
    let previous=0
    for (let x=0;x<width;x++) {
      const u=x/width, offset=(noise(u,v,8)-.5)*.092, a=u+offset, b=v*.5+offset
      const fine=(noise(a,b,128)-.5)*.072+(noise(a,b,256)-.5)*.05
      const z=noise(a,b,8)*.47 + noise(a,b,16)*.25 + noise(a,b,32)*.16 + noise(a,b,64)*.12 + fine
      const slope=clamp((z-previous)*2.7+(z-relief[x])*2,-.22,.22)
      previous=z; relief[x]=z
      let r:number,g:number,bl:number
      if (haven) {
        if (z<.495) {
          const coast=clamp((z-.42)*13,0,1)**3
          r=12+coast*21; g=48+z*28+coast*91; bl=95+z*33+coast*57
        } else {
          const rock=clamp((z-.57)*7,0,1), sand=clamp((.52-z)*35,0,1)
          r=54+rock*100+slope*208+sand*99; g=103+rock*22+slope*181+sand*38; bl=69+rock*19+slope*151+sand*30
        }
        const cyclone=noise(a+.05*z,b+5,16)
        const cloud=noise(a+cyclone*.07,b*1.7,32)*.59+noise(a,b*2,64)*.22+noise(u,v,128)*.19+fine
        const white=clamp(Math.max((cloud-.56)*3.5,(lat+z*.24-.94)*11),0,.95)
        r+=(246-r)*white; g+=(249-g)*white; bl+=(255-bl)*white
      } else if (star) {
        r=255; g=145+z*120; bl=52+z*100
      } else {
        const band=giant ? Math.sin(v*99+offset*31)*.099+Math.cos(v*165+z)*.08 : 0
        const k=.55+z*.68+slope+band
        r=red*k; g=green*k; bl=blue*k
      }
      const i=(y*width+x)*4
      data[i]=r; data[i+1]=g; data[i+2]=bl; data[i+3]=255
    }
  }
  if (!body.atmosphere && !star) {
    const rng=random(42+body.id.length)
    for (let i=0;i<680;i++) {
      const cx=rng()*width, cy=rng()*height, radius=1+Math.pow(rng(),4)*18
      for (let y=Math.max(0,Math.floor(cy-radius)); y<Math.min(height,cy+radius); y++) {
        for (let x=Math.floor(cx-radius);x<cx+radius;x++) {
          const dx=(x-cx)/radius, dy=(y-cy)/radius, d=Math.sqrt(dx*dx+dy*dy)
          if (d>1) continue
          const p=(y*width+((x+width)%width))*4, k=d>.82 ? 1.07-.21*(dx+dy) : .83+(dx+dy)*d*.32
          data[p]*=k; data[p+1]*=k; data[p+2]*=k
        }
      }
    }
  }
  const result={data,width,height}
  textures.set(body.id,result)
  return result
}

const discs = new Map<string,HTMLCanvasElement>()
export function globe(ctx:Paint,body:Body,x:number,y:number,r:number) {
  const sun=body.id==='sol'
  if (sun || body.atmosphere) glow(ctx,x,y,r*(sun?2.9:1.44),sun?'#ffad43dc':'#3d91ffc0')
  let canvas=discs.get(body.id)
  if (!canvas) {
    const n=body.id==='haven'?640:384, target=surface(n,n), image=target.createImageData(n,n), pixels=image.data
    const tex=texture(body)
    for (let j=0; j<n; j++) for (let i=0; i<n; i++) {
      const a=(i+.5)*2/n-1, b=(j+.5)*2/n-1, t=1-a*a-b*b
      if (t<0) continue
      const c=Math.sqrt(t), k=sun?1:.115+Math.max(0,.48*c-.74*a-.48*b)*1.06
      const u=.5+Math.atan2(a,c)/tau, v=.5+Math.asin(b)/Math.PI
      const source=(Math.floor(v*tex.height)*tex.width+Math.floor(u*tex.width))*4
      const p=(j*n+i)*4, air=sun?0:Math.pow(1-c,3)*(body.atmosphere ? 1 : .22)
      pixels[p]=tex.data[source]*k+93*air; pixels[p+1]=tex.data[source+1]*k+164*air; pixels[p+2]=tex.data[source+2]*k+236*air; pixels[p+3]=255
    }
    target.putImageData(image,0,0)
    canvas=target.canvas; discs.set(body.id,canvas)
  }
  ctx.drawImage(canvas,x-r,y-r,r*2,r*2)
}

const starRandom=random(1741)
const lights=Array.from({length:1700},()=>[starRandom(),starRandom(),starRandom()**4])
export function stars(ctx:Paint,w:number,h:number,yaw=0,pitch=0) {
  ctx.fillStyle=gradient(ctx,0,h,'#050916','#0a1424','#060b14'); ctx.fillRect(0,0,w,h)
  glow(ctx,w*.73,h*.65,w*.48,'#24497844')
  const width=Math.max(1200,w), height=Math.max(920,h)
  for (const [u,v,l] of lights) {
    const x=((u+yaw/tau*4)%1+1)%1*width, y=((v+pitch*.9)%1+1)%1*height
    if (x>w || y>h) continue
    ctx.fillStyle=l>.94?'#cee6ff':l>.6?'#91b3d6':'#547098'
    const s=.68+l*.93
    ctx.fillRect(x,y,s,s)
    if (l>.963) glow(ctx,x+.5,y+.5,4,'#95c6ff87')
  }
}

// A full turn of the coastal launch range. World-space bearings remain fixed
// when orbiting the craft; foreground concrete is projected separately below.
const panoramaWidth=6284, skyline=1024
let range: HTMLCanvasElement | undefined
function panorama() {
  if (range) return range
  const ctx=surface(panoramaWidth,skyline+135), rng=random(73)
  const w=panoramaWidth
  ctx.fillStyle=gradient(ctx,350,skyline,'#123666','#1c5799','#348ac7','#72bbe3','#ffe5c1')
  ctx.fillRect(0,0,w,skyline+135)
  const sx=w*.5-650, sy=skyline-217
  glow(ctx,sx,sy,630,'#ffd79188'); glow(ctx,sx,sy,208,'#fff0baa1'); glow(ctx,sx,sy,75,'#fff3bdca')
  ctx.fillStyle='#fffde6'; ctx.beginPath(); ctx.arc(sx,sy,24,0,tau); ctx.fill()
  for (let i=0;i<85;i++) {
    const x=rng()*w, y=skyline-60-rng()**2*520, size=40+rng()*220
    ctx.fillStyle=gradient(ctx,y-size*.17,y+size*.043,'#fff9e8b0','#fff4dd9e','#e7edff40')
    ctx.beginPath()
    for (let j=0;j<42;j++) {
      const u=rng()*2-1, h=(1-Math.abs(u))*.14*rng()+.009
      ctx.moveTo(x+u*size,y); ctx.ellipse(x+u*size,y-size*h*.28,size*(rng()*.23+.065),size*h,-.053,0,tau)
    }
    ctx.fill()
  }
  // Layered sawtooth ranges with alternating sunlit and shaded faces.
  for (let layer=0; layer<4; layer++) {
    const spacing=[13,22,11,5][layer], base=skyline+layer*6
    const shade=['#b2bbc6','#869fb0','#648aa0','#477582'][layer], lit=['#ebd8c7','#c6c4be','#91abae','#689191'][layer]
    const ridge=(x:number) => {
      const coast=.12+.88*Math.pow(.5+.5*Math.cos(x*.005-12.4),1.4)
      const height=(113-layer*28)*coast*(.84+.29*Math.sin(x*.024+layer*3)+.15*Math.sin(x*.079)+rng()*.19)
      return base-height
    }
    let prev=ridge(0)
    for (let x=0;x<w;x+=spacing) {
      const next=ridge(x+spacing)
      ctx.fillStyle=shade; ctx.beginPath(); ctx.moveTo(x,prev); ctx.lineTo(x+spacing+1,next); ctx.lineTo(x+spacing+1,base+50); ctx.lineTo(x,base+50); ctx.fill()
      if (next<prev) {
        ctx.fillStyle=layer===0 && next<base-87?'#ffe7d0':lit
        ctx.beginPath(); ctx.moveTo(x,prev); ctx.lineTo(x+spacing,next); ctx.lineTo(x+spacing*.75,prev+(base-prev)*.52); ctx.fill()
      }
      prev=next
    }
  }
  ctx.fillStyle=gradient(ctx,skyline+12,skyline+102,'#a3c8ca','#639aaf','#406f8d')
  ctx.fillRect(0,skyline+14,w,121)
  for (let j=0;j<1300;j++) {
    const x=w*rng(),y=skyline+16+82*rng()
    ctx.fillStyle=Math.abs(x-sx)<rng()*100?'#fff1caac':'#dfefec5c'
    ctx.fillRect(x,y,3+rng()*27,.25+rng())
  }
  for (let x=0; x<w;x+=3) {
    const line=skyline+61+19*Math.sin(x*.014)+26*Math.sin(x*.006)
    ctx.fillStyle='#456963'; ctx.fillRect(x,line-rng()*4,3,130)
    ctx.fillStyle='#66836a'; ctx.fillRect(x,line+8+rng()*5,3,110)
    ctx.fillStyle='#90a483'; ctx.fillRect(x,line+28+rng()*4,3,92)
  }
  range=ctx.canvas
  return range
}

function rangeView(ctx:Paint,w:number,h:number,camera:PerspectiveCamera,yaw:number,horizon:number,focal:number,altitude:number) {
  const scale=focal/1000
  ctx.fillStyle=gradient(ctx,Math.max(horizon,0),h,'#839789','#536961','#476055'); ctx.fillRect(0,0,w,h)
  const y=horizon-skyline*scale
  if (y>0) {ctx.fillStyle='#123666';ctx.fillRect(0,0,w,y+1)}
  const span=panoramaWidth*scale, center=(.5-yaw/tau)*span
  for (let x=(w*.5-center)%span-span;x<w;x+=span) {
    if (x+span>0) ctx.drawImage(panorama(),x,y,span,(skyline+135)*scale)
  }
  const m=camera.matrixWorldInverse.elements
  const plane=-altitude-1.86
  function slab(x:number,z:number,a:number,b:number,c:string) {
    // Clip ground polygons against the eye plane when looking along the runway.
    ctx.beginPath()
    let lastX=0,lastY=0,lastZ=0
    for (let i=-1;i<4;i++) {
      const u=i===1 || i===2?a:x, v=i===0 || i===1?z:b
      const px=m[0]*u+m[4]*plane+m[8]*v+m[12], py=m[1]*u+m[5]*plane+m[9]*v+m[13]
      const d=-(m[2]*u+m[6]*plane+m[10]*v+m[14])
      if (i>=0) {
        if ((d>.1)!==(lastZ>.1)) {
          const t=(.1-lastZ)/(d-lastZ)
          ctx.lineTo(w/2+(lastX+t*(px-lastX))*focal*10,h/2-(lastY+t*(py-lastY))*focal*10)
        }
        if (d>.1) ctx.lineTo(w/2+px*focal/d,h/2-py*focal/d)
      }
      lastX=px;lastY=py;lastZ=d
    }
    ctx.fillStyle=c;ctx.fill()
  }
  slab(-195,-143,193,143,'#73856c')
  slab(-180,-38,180,-27,'#56636b'); slab(-10,-125,2,120,'#5f6d72')
  for (let i=-18;i<18;i++) slab(i*10,-32.6,i*10+6,-32.34,'#ccd1bf')
  slab(-45,-24,45,27,'#616f75')
  slab(-44,-23,44,26,'#849093')
  for (let i=-4;i<=4;i++) slab(10*i,-23,10*i+.094,26,'#647278')
  for (let i=-2;i<=2;i++) slab(-44,10*i,44,10*i+.105,'#647278')
  for (const x of [-21,21]) {
    slab(x,-45,x+4,74,'#465863'); slab(x+.18,-43,x+.28,74,'#efbc58'); slab(x+3.75,-43,x+3.86,74,'#efbc58')
  }
  slab(-13,-12,13,12,'#bdc3bd'); slab(-12.8,-11.8,12.8,11.8,'#69767c')
  slab(-10,-8,19,9,'#36485465')
}

// Short-scale relief below the resolution of the globe. Tile in ground metres,
// not screen space, so craters and ridges stay put through a terminal descent.
let reliefTile: Float32Array | undefined
function groundRelief() {
  if (reliefTile) return reliefTile
  const tile=new Float32Array(512*512), noise=noiseField(702), rng=random(147)
  for (let y=0;y<512;y++) for (let x=0;x<512;x++) {
    const u=x/512,v=y/512
    tile[y*512+x]=.42*noise(u,v,16)+.25*noise(u,v,64)+.33*noise(u,v,256)-.5
  }
  for (let i=0;i<90;i++) {
    const x=Math.floor(rng()*512),y=Math.floor(rng()*512),r=3+Math.floor(38*rng()**4)
    for (let dx=-r;dx<=r;dx++) for (let dy=-r;dy<=r;dy++) {
      const d=Math.sqrt(dx*dx+dy*dy)/r
      if (d>=1) continue
      const k=(dx+dy)/r
      tile[((y+dy)&511)*512+((x+dx)&511)]+=d>.8 ? (.17-.32*k)*(1-d)*5 : -.17+.38*k*d
    }
  }
  reliefTile=tile
  return tile
}

let scratch: {ctx:Paint; image:ImageData} | undefined
function planet(ctx:Paint,w:number,h:number,camera:PerspectiveCamera,focal:number,body:Body,view:View) {
  const radar=view.frontier?.weather.radar ?? view.telemetry.altitude
  const altitude=view.universe ? Math.max(.5,radar+camera.position.y) : Math.max(3,radar)
  const distance=1+altitude/body.radius, tangent=distance*distance-1
  const m=camera.matrixWorld.elements, invF=1/focal
  const lat=view.telemetry.lat*DEG, lon=view.telemetry.lon*DEG
  const cp=Math.cos(lat), sp=Math.sin(lat), air=body.atmosphere/body.radius
  const detail=altitude<30000 && body.id!=='sol' && body.id!=='brume' ? groundRelief() : null
  const groundX=lon*cp*body.radius+(view.universe?camera.position.x:0)
  const groundY=-lat*body.radius+(view.universe?camera.position.z:0)
  const contrast=clamp(1-altitude/30000,0,1)*(air ? .32 : 1)
  // Uniform pixel rays intersect the actual surface sphere, not a translated
  // horizon sprite. This keeps the limb correct even during a flyby or tilt.
  if (!scratch || scratch.image.width!==w || scratch.image.height!==h) {
    const ctx=surface(w,h)
    scratch={ctx,image:ctx.createImageData(w,h)}
  } else scratch.image.data.fill(0)
  const {image}=scratch, pixels=image.data, tex=texture(body)
  for (let y=0;y<h;y++) {
    const v=(h*.5-y)*invF
    const dy=m[5]*v-m[9]
    if (dy>=0 && (!air || tangent>=air*1.5)) continue
    const x0=m[4]*v-m[8], z0=m[6]*v-m[10]
    for (let x=0;x<w;x++) {
      const u=(x-w*.5)*invF, raySq=1+u*u+v*v
      // Above the local horizontal, blend out the haze instead of clipping it at the zenith-facing ray.
      const delta=dy<0 ? distance*distance*dy*dy-tangent*raySq : -tangent*raySq-dy*.55
      const p=(y*w+x)*4
      if (delta<0) {
        if (!air || delta < -air*raySq*1.5) continue
        const t=Math.exp(4*delta/(air*raySq))
        pixels[p]=55+110*t*t; pixels[p+1]=132+83*t; pixels[p+2]=247; pixels[p+3]=255*t
        continue
      }
      const root=Math.sqrt(delta), t=tangent/(root-distance*dy)
      const east=t*(m[0]*u+x0), south=t*(m[2]*u+z0), up=distance+t*dy
      const a=.5+(Math.atan2(east,up*cp+south*sp)+lon)/tau
      const b=.5-Math.asin(clamp(up*sp-south*cp,-1,1))/Math.PI
      const col=(a-Math.floor(a))*tex.width, row=b*(tex.height-1)
      const ix=Math.floor(col), iy=Math.floor(row), fx=col-ix, fy=row-iy
      const source=(iy*tex.width+ix)*4
      const right=ix===tex.width-1 ? source-(tex.width-1)*4 : source+4
      const stride=iy===tex.height-1 ? 0 : tex.width*4
      const rim=1-root/Math.sqrt(raySq), scatter=air ? rim*rim : 0
      let light=.91-.54*east+.2*south
      if (detail && t*body.radius<50000) {
        const x=groundX+east*body.radius, y=groundY+south*body.radius, range=t*body.radius
        const coarse=detail[(Math.floor(y/48)&511)*512+(Math.floor(x/48)&511)]
        const medium=detail[(Math.floor(y/3)&511)*512+(Math.floor(x/3)&511)]
        const fine=detail[(Math.floor(y*4)&511)*512+(Math.floor(x*4)&511)]
        const relief=coarse*.8+medium*3000/(3000+range)+fine*280/(280+range)
        light+=relief*(1-range/50000)*contrast
      }
      for (let i=0;i<3;i++) {
        const top=tex.data[source+i]*(1-fx)+tex.data[right+i]*fx
        const bottom=tex.data[source+stride+i]*(1-fx)+tex.data[right+stride+i]*fx
        pixels[p+i]=(top*(1-fy)+bottom*fy)*light+scatter*(i===0?114:i===1?144:170)
      }
      pixels[p+3]=255
    }
  }
  scratch.ctx.putImageData(image,0,0)
  ctx.drawImage(scratch.ctx.canvas,0,0,w,h)
}
export function background(ctx:Paint,w:number,h:number,camera:PerspectiveCamera,view:View,body:Body,yaw:number,elevation:number,atRange:boolean) {
  const altitude=Math.max(0,view.frontier?.weather.radar ?? view.telemetry.altitude), focal=h/2/Math.tan(camera.fov*DEG/2)
  const dip=Math.acos(body.radius/(body.radius+altitude))
  const horizon=h/2-focal*Math.tan(elevation-dip)
  const beach=atRange ? clamp(1-(altitude-75)/1250,0,1) : 0
  if (beach<1) {
    stars(ctx,w,h,yaw,elevation)
    if (body.atmosphere) {
      const haze=Math.exp(-altitude/(body.scaleHeight*1.55))
      if (haze>.001) {
        ctx.globalAlpha=haze
        ctx.fillStyle=gradient(ctx,horizon-h*.98,horizon,'#164282','#4e9ed3','#dae7ee');ctx.fillRect(0,0,w,h)
        ctx.globalAlpha=1
      }
    }
    planet(ctx,w,h,camera,focal,body,view)
  }
  if (beach>0) {
    ctx.globalAlpha=beach
    rangeView(ctx,w,h,camera,yaw,horizon,focal,altitude)
    ctx.globalAlpha=1
  }
}
