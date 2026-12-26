import * as T from 'three'
import { clamp, cross, DEG, dot, sub, unit } from '../sim/math.ts'
import type { Catalog, Vec, View } from '../sim/types.ts'
import { thrustAxis } from '../sim/rig.ts'
import { effects, navball } from './scene-hud.ts'
import { lengthLabel, orbitChart } from './scene-map.ts'
import { launchSite, orbitalStation, satellite, trackedVehicle, vehicle } from './scene-model.ts'
import { renderer } from './scene-render.ts'
import { background } from './scene-sky.ts'

type Mode = 'flight' | 'map'
const vertical=new T.Vector3(0,1,0)
const styles=`
.fp-view { position:absolute; inset:0; background:#07101d; isolation:isolate; touch-action:none; user-select:none; cursor:grab; container-type:inline-size; }
.fp-view canvas { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; }
.fp-view [hidden] { display:none !important; }
.fp-view .fp-title { position:absolute; inset:0 0 auto; padding:21px 23px 36px; color:#fff; font:600 12px var(--sans); text-shadow:0 1px 4px #101c2b75; pointer-events:none; background:linear-gradient(#03102166, transparent); }
.fp-title strong { display:flex; align-items:center; gap:10px; letter-spacing:.11em; }
.fp-title strong::before { content:''; width:8px; height:8px; background:var(--mint); box-shadow:0 0 10px #65e6c483; border-radius:50%; }
.fp-title strong span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.fp-title i { font:normal 12px var(--mono); opacity:.72; }
.fp-title small { display:block; margin:7px 0 0 18px; font:11px var(--mono); letter-spacing:.035em; opacity:.93; }
.fp-view .fp-controls, .fp-view .fp-focus { display:flex; align-items:center; gap:4px; position:absolute; bottom:20px; right:20px; }
.fp-view .fp-focus { left:20px; right:auto; }
.fp-view button, .fp-view .fp-hint { border:1px solid #cff0ff30; color:#ebf3fa; background:#071321b8; border-radius:6px; font:600 10px var(--sans); letter-spacing:.07em; height:31px; padding:0 10px; cursor:pointer; text-transform:uppercase; }
.fp-view button.fp-zoom { width:31px; padding:0; font:18px var(--mono); }
.fp-view button:hover { background:#30465e; }
.fp-view button[aria-pressed=true] { background:#173b3a; border-color:#65e6c480; color:var(--mint); }
.fp-view .fp-hint { font:11px var(--sans); text-transform:none; letter-spacing:.01em; display:flex; align-items:center; height:29px; cursor:inherit; pointer-events:none; }
.fp-view .fp-hint:empty { display:none; }
@container (width<720px) { .fp-view .fp-hint { display:none; } .fp-view .fp-title { padding:15px 15px 25px; font-size:11px; } .fp-view .fp-controls { right:12px; bottom:12px; } .fp-view .fp-focus { bottom:12px; left:12px; } .fp-view button { padding:0 6px; } }
@container (width<410px) { .fp-view .fp-focus button { font-size:9px; padding:0 4px; } .fp-view .fp-controls { gap:2px; } .fp-view button.fp-zoom { width:27px; } }
`

function hullKey(ship: NonNullable<View['universe']>['ships'][number]) {
  const h = ship.hull!
  return `${ship.id}:${ship.remainingStages}:${h.arrays}:${h.gear}:${h.brake}:${h.chute}:${h.failed.join(',')}`
}

export function createScene(host:HTMLElement) {
  const root=document.createElement('div');root.className='fp-view'
  root.innerHTML=`<style>${styles}</style>
    <canvas></canvas><canvas></canvas><canvas></canvas>
    <div class="fp-title"><strong><span></span><i>/</i><span></span></strong><small></small></div>
    <div class="fp-focus" role="group" aria-label="Map focus" hidden>
      <button data-focus="local" title="Fit current trajectory">Local</button>
      <button data-focus="moons" title="Fit planet and moons">Moons</button>
      <button data-focus="system" title="Fit planetary system">System</button>
      <button data-focus="station" title="Fit spacecraft and target" hidden>Target</button>
    </div>
    <div class="fp-controls">
      <span class="fp-hint"></span><button class="fp-both" hidden>Frame both</button>
      <button class="fp-zoom" aria-label="Zoom out" title="Zoom out" data-zoom="0.8">−</button>
      <button class="fp-zoom" aria-label="Zoom in" title="Zoom in" data-zoom="1.25">+</button>
    </div>`
  host.replaceChildren(root)
  const [back,space,overlay]=root.querySelectorAll('canvas')
  const bg=back.getContext('2d')!,hud=overlay.getContext('2d')!
  const [label,subject]=root.querySelectorAll('.fp-title span'), subline=root.querySelector('small')!
  const hint=root.querySelector('.fp-hint')!,focuses=root.querySelector<HTMLElement>('.fp-focus')!,both=root.querySelector<HTMLButtonElement>('.fp-both')!
  const chart=orbitChart(), camera=new T.PerspectiveCamera(40,1,.06,1000000)
  const render=renderer(space), {rocket,site,station}=render
  const stationOffset=new T.Vector3(), target=new T.Vector3(), thrust=new T.Vector3()
  const stationSize=new T.Vector3(), localDirection=new T.Vector3()
  const inverse=new T.Quaternion()
  const center=new T.Vector3(), rotated=new T.Vector3(), basis=new T.Matrix4()
  const bodyToLocal=new T.Quaternion(), modelToBody=new T.Quaternion(Math.SQRT1_2,0,0,Math.SQRT1_2)
  const source=new T.Vector3(), origin=new T.Vector3(), exhaust=new T.Vector3()
  let nozzles:T.Vector3[]=[], span=0
  let view:View, catalog:Catalog, mode:Mode='flight', dirty=false
  let yaw=.29, tilt=0, zoom=1, frameStation=false, minTilt=0, maxTilt=0
  let lastAssembly='', lastTarget='', height=0, padHeight=0, padLongitude:number|undefined
  let width=0, heightPx=0
  function drawFlight() {
    const {flight:f,telemetry:t}=view, body=catalog.bodies[f.body], alt=Math.max(0,view.frontier?.weather.radar ?? t.altitude)
    const w=width,h=heightPx
    const active=f.stages.length, parachute=f.chute==='open'
    const arrays=view.frontier?.power.arrays==='tracking'
    const program=view.universe
    let key=`${view.id}:${active}:${parachute}:${arrays}:${f.env?.gear}:${f.env?.brake}:${f.env?.released}`
    if (program) {
      key+=`:${program.active.id}`
      for (const ship of program.ships) if (ship.linked && ship.hull) key+=`:${hullKey(ship)}`
      for (const part of f.rig!.parts) if (part.failed) key+=`:${part.id}`
    }
    if (key!==lastAssembly) {
      const craft=vehicle(f,catalog,arrays,program)
      height=craft.height;span=craft.width;center.copy(craft.center);nozzles=craft.nozzles
      rocket.geometry.dispose();rocket.geometry=craft.geometry
      lastAssembly=key
    }
    const up=unit(f.r), east:Vec=Math.abs(up[2])>.99999999?[0,1,0]:unit(cross([0,0,1],up)), south=cross(east,up)
    const local=(v:Vec):Vec=>[dot(v,east),dot(v,up),dot(v,south)]
    thrust.set(...local(f.axis)).normalize()
    rocket.visible=f.status!=='destroyed'
    if (f.rig) {
      // Basis rows are local axes in the inertial frame. Apply the full body
      // attitude between that change of frame and the mesh's +Y to +Z turn.
      basis.set(...east,0,...up,0,...south,0,0,0,0,1)
      bodyToLocal.setFromRotationMatrix(basis)
      rocket.quaternion.set(...f.rig.q).premultiply(bodyToLocal).multiply(modelToBody)
    } else rocket.quaternion.setFromUnitVectors(vertical,thrust)
    rotated.copy(center).applyQuaternion(rocket.quaternion)
    rocket.position.set(0,height/2,0).sub(rotated)
    // In local east/up/south coordinates the deck falls away on ascent and
    // recedes west as the launch site rotates under the moving spacecraft.
    if (f.status==='pad') padLongitude=t.lon
    const west=padLongitude===undefined?Infinity:((padLongitude-t.lon+540)%360-180)*DEG*body.radius
    const north=t.lat*DEG*body.radius
    const atRange=f.body==='haven' && Math.hypot(west,north)<220
    site.visible=atRange && alt<290
    if (site.visible) {
      if (padHeight===0 || (f.status==='pad' && padHeight!==height)) {
        site.geometry.dispose();site.geometry=launchSite(height);padHeight=height
      }
      site.position.set(west,-alt,north)
    }
    const ship=program?.ships.find(s=>s.id===program.target)
    const partner=ship?.linked ? null : view.station
    station.visible=!!partner && (partner.distance<1600 || frameStation)
    if (partner) {
      const kind=ship ? `${view.id}:${hullKey(ship)}` : view.frontier?.fleet.probes.find(p=>p.id===partner.name)?.kind ?? 'station'
      if (kind!==lastTarget) {
        station.geometry.dispose()
        station.geometry=ship ? trackedVehicle(ship) : kind==='station'?orbitalStation():satellite(kind)
        station.quaternion.identity()
        if (ship) station.geometry.boundingBox!.getSize(stationSize)
        lastTarget=kind
      }
      stationOffset.set(...local(sub(partner.r,f.r)))
      if (ship) {
        station.quaternion.set(...ship.hull!.q).premultiply(bodyToLocal).multiply(modelToBody)
        // The flight model co-locates locked reference points. Resolve the
        // last few metres at the visible hulls, even at spring separation.
        if (partner.distance<1e-5) stationOffset.copy(thrust)
        stationOffset.normalize()
        localDirection.copy(stationOffset).applyQuaternion(inverse.copy(rocket.quaternion).invert())
        const own=height*Math.abs(localDirection.y)+span*Math.hypot(localDirection.x,localDirection.z)
        localDirection.copy(stationOffset).applyQuaternion(inverse.copy(station.quaternion).invert())
        const other=stationSize.x*Math.abs(localDirection.x)+stationSize.y*Math.abs(localDirection.y)+stationSize.z*Math.abs(localDirection.z)
        stationOffset.multiplyScalar(Math.max(partner.distance,(own+other)/2+.25))
      }
      station.position.copy(stationOffset);station.position.y+=height/2
      if (view.docked) station.position.addScaledVector(thrust,height*.5+4)
    }
    const tracking=!!partner && (frameStation || view.docked)
    const size=f.rig ? Math.max(height,span) : Math.max(height+(parachute?13:0),arrays?10*Math.max(h/w,1):0)
    target.set(0,height/2,0)
    if (parachute && !f.rig) target.addScaledVector(thrust,6.35)
    let framing=Math.max(size,5.5)
    if (tracking) {
      target.lerp(station.position,.5)
      framing=Math.max(framing,stationOffset.length()+(ship ? Math.max(size,stationSize.length()) : lastTarget==='station'?27:6))
    }
    const dip=Math.acos(body.radius/(body.radius+alt))
    const rover=program && f.status==='landed' && f.rig?.parts.some(p=>p.kind==='wheels')
    const baseElevation=rover ? .19 : dip-.049-Math.min(.082,dip*.21)
    const distance=framing*2.025/zoom*Math.max(1,h/w*(tracking?1.25:.83))
    const floor=Math.asin(clamp((.7-target.y-alt)/distance,-1,1))
    minTilt=Math.max(-1.52,floor)-baseElevation;maxTilt=1.52-baseElevation
    tilt=clamp(tilt,minTilt,maxTilt)
    const elevation=baseElevation+tilt
    camera.aspect=w/h;camera.updateProjectionMatrix()
    camera.position.set(Math.sin(yaw)*Math.cos(elevation),Math.sin(elevation),Math.cos(yaw)*Math.cos(elevation)).multiplyScalar(distance).add(target)
    camera.lookAt(target);camera.updateMatrixWorld()
    background(bg,w,h,camera,view,body,yaw,elevation,atRange)
    render.draw(camera,w,h,Math.min(devicePixelRatio,2))
    if (view.frontier && !view.frontier.power.sunlight) {
      hud.fillStyle='#07183866'
      hud.fillRect(0,0,w,h)
    }
    const firing=f.rig && f.status==='flying' && f.controls.throttle>0 && f.stages[0]?.fuel>0 && f.rig.efficiency>0
    const count=firing ? nozzles.length : 1
    if (firing && f.rig) thrust.set(...local(thrustAxis(f.rig,{axis:f.axis,q:f.rig.q})))
    const focal=h/(2*Math.tan(camera.fov*DEG/2))
    for (let i=0;i<count;i++) {
      if (firing) source.copy(nozzles[i]).applyQuaternion(rocket.quaternion).add(rocket.position)
      else if (f.rig) source.set(0,height/2,0).addScaledVector(thrust,-height/2)
      else source.copy(rocket.position)
      origin.copy(source).project(camera)
      if (origin.z<=0 || origin.z>=1) continue
      exhaust.copy(source).sub(thrust).project(camera)
      const px=focal/(Math.max(1,source.distanceTo(camera.position))*(firing ? Math.sqrt(f.stages[0].engines) : 1))
      if (!f.rig || firing || f.status==='destroyed' || f.heat>.17) {
        effects(hud,view,(1+origin.x)*w/2,(1-origin.y)*h/2,(exhaust.x-origin.x)*w/2,(origin.y-exhaust.y)*h/2,px)
      }
    }
    if (partner) {
      const p=station.position.clone().project(camera)
      const x=clamp((1+p.x)*w/2,46,w-46), y=clamp((1-p.y)*h/2,96,h-86)
      hud.textAlign='center';hud.fillStyle='#091522ce';hud.beginPath();hud.roundRect(x-39,y-43,78,21,5);hud.fill()
      hud.fillStyle='#ffb37b';hud.font='bold 11px monospace';hud.fillText(lengthLabel(partner.distance),x,y-29)
      hud.strokeStyle='#ffb37b';hud.lineWidth=1.5;hud.strokeRect(x-11,y-11,22,22)
    }
    navball(hud,w,h,view,local(unit(f.v)))
    label.textContent=body.name.toUpperCase();subject.textContent=f.design.name.toUpperCase()
    subline.textContent=`${Math.abs(t.lat).toFixed(3)}° ${t.lat<0?'S':'N'}   ${Math.abs(t.lon).toFixed(3)}° ${t.lon<0?'W':'E'}`
    both.hidden=!partner || view.docked
    both.textContent=frameStation?'Follow ship':'Frame both'
    hint.textContent='Drag to orbit  ·  Scroll to zoom'
  }
  function draw() {
    dirty=false
    if (!view) return
    width=root.clientWidth;heightPx=root.clientHeight
    if (!width || !heightPx) return
    const ratio=Math.min(devicePixelRatio,2)
    for (const ctx of [bg,hud]) {
      const w=Math.round(width*ratio),h=Math.round(heightPx*ratio)
      if (ctx.canvas.width!==w || ctx.canvas.height!==h) {ctx.canvas.width=w;ctx.canvas.height=h}
      ctx.setTransform(ratio,0,0,ratio,0,0)
    }
    hud.clearRect(0,0,width,heightPx)
    space.hidden=mode==='map';focuses.hidden=mode==='flight'
    if (mode==='flight') drawFlight()
    else {
      const focus=chart.draw(bg,width,heightPx,view,catalog)
      label.textContent=focus.toUpperCase();subject.textContent='ORBITAL MAP'
      subline.textContent=chart.focus==='station'?'RELATIVE POSITION':'OSCULATING PATHS'
      hint.textContent='Drag to rotate  ·  Shift-drag to pan  ·  Click to focus'
      both.hidden=true
      for (const button of focuses.querySelectorAll('button')) {
        button.hidden=button.dataset.focus==='station' && !view.station
        button.setAttribute('aria-pressed',String(button.dataset.focus===chart.focus))
      }
    }
  }
  function invalidate() {
    if (!dirty) {dirty=true;requestAnimationFrame(draw)}
  }
  function reset() {
    if (mode==='map') chart.select('local')
    else {yaw=.29;tilt=0;zoom=1;frameStation=false}
    invalidate()
  }
  function magnify(factor:number,x=0,y=0) {
    if (mode==='map') chart.scale(factor,x,y)
    else zoom=clamp(zoom*factor,.13,4.5)
    invalidate()
  }
  both.addEventListener('click',()=>{frameStation=!frameStation;zoom=1;invalidate()})
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-zoom]')) button.addEventListener('click',()=>magnify(Number(button.dataset.zoom)))
  for (const button of focuses.querySelectorAll('button')) button.addEventListener('click',()=>{chart.select(button.dataset.focus!);invalidate()})
  const pointers=new Map<number,PointerEvent>()
  let traveled=0
  root.addEventListener('contextmenu',e=>e.preventDefault())
  root.addEventListener('pointerdown',e=>{
    if ((e.target as Element).closest('button')) return
    root.setPointerCapture(e.pointerId);pointers.set(e.pointerId,e);traveled=pointers.size===1 ? 0:10
    root.style.cursor='grabbing'
  })
  root.addEventListener('pointermove',e=>{
    const previous=pointers.get(e.pointerId)
    if (!previous) {
      if (mode==='map') root.style.cursor=chart.hit(e.offsetX,e.offsetY)?'pointer':'grab'
      return
    }
    pointers.set(e.pointerId,e)
    const dx=e.clientX-previous.clientX,dy=e.clientY-previous.clientY
    traveled+=Math.hypot(dx,dy)
    if (pointers.size>1) {
      const other=Array.from(pointers.values()).find(p=>p.pointerId!==e.pointerId)!
      const separation=Math.hypot(other.clientX-previous.clientX,other.clientY-previous.clientY)
      if (separation>1) magnify(Math.hypot(other.clientX-e.clientX,other.clientY-e.clientY)/separation)
    } else if (mode==='map') chart.drag(dx,dy,e.shiftKey || e.buttons===2)
    else {yaw=(yaw-dx*.007)%(2*Math.PI);tilt=clamp(tilt+dy*.006,minTilt,maxTilt)}
    invalidate()
  })
  root.addEventListener('pointerup',e=>{
    if (!pointers.delete(e.pointerId)) return
    root.style.cursor='grab'
    if (traveled<5 && mode==='map') {
      const hit=chart.hit(e.offsetX,e.offsetY)
      if (hit) {chart.select(hit);invalidate()}
    }
  })
  root.addEventListener('lostpointercapture',e=>{pointers.delete(e.pointerId);root.style.cursor='grab'})
  root.addEventListener('wheel',e=>{
    e.preventDefault()
    const rect=root.getBoundingClientRect()
    magnify(Math.exp(-clamp(e.deltaY*(e.deltaMode?17:1),-250,250)*.00165),e.clientX-rect.left-width/2,e.clientY-rect.top-heightPx/2)
  },{passive:false})
  new ResizeObserver(invalidate).observe(root)
  space.addEventListener('webglcontextrestored',invalidate)
  return {
    update(next:View,data:Catalog) {
      if (view?.id!==next.id || view?.universe?.active.id!==next.universe?.active.id) {
        yaw=.29;tilt=0;zoom=1;frameStation=false;padLongitude=undefined;chart.select('local')
      }
      if (next.flight.status==='pad') padLongitude=next.telemetry.lon
      // A docked Program ship remains selected for transfers. Its next
      // release must not drag the camera back out to the old assembly.
      if (!next.station || next.station.name!==view?.station?.name || next.docked ||
          next.flight.status!==view.flight.status || next.universe?.ships.some(s=>s.id===next.universe?.target && s.linked)) frameStation=false
      view=next;catalog=data;invalidate()
    },
    setMode(next:Mode) {mode=next;root.style.cursor='grab';invalidate()},
    reset,
  }
}
