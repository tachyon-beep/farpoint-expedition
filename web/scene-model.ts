import * as T from 'three'
import type { Catalog, Flight, StageSpec, Vec } from '../sim/types.ts'
import { createFlight } from '../sim/flight.ts'
import type { Rig } from '../sim/rig.ts'
import type { ProgramView, Track } from '../sim/program.ts'
import { add, sub, scale, unit, cross } from '../sim/math.ts'

const tau = 2 * Math.PI
const ivory = 0xf7f5eb, paint = 0xd3dce0, seam = 0x9bafba, black = 0x1c2631, steel = 0x506170
const dark = 0x303f4b, orange = 0xff6824, copper = 0xd05c22, gold = 0xffb436
const polar = (r: number, y: number, a: number): Vec => [r * Math.sin(a), y, r * Math.cos(a)]
const up: Vec = [0, 1, 0]

// Bake the many small struts, ribs, decals and panels into one indexed mesh per assembly.
class Parts {
  offset: Vec = [0,0,0]
  positions: number[] = []
  normals: number[] = []
  colors: number[] = []
  indices: number[] = []
  vertex(p: Vec, n: Vec, c: number) {
    this.positions.push(p[0]+this.offset[0], p[1]+this.offset[1], p[2]+this.offset[2])
    this.normals.push(...n)
    this.colors.push(c >> 16, (c >> 8) & 255, c & 255)
  }
  quad(a: Vec, b: Vec, c: Vec, d: Vec, color: number) {
    const i = this.positions.length / 3, n = unit(cross(sub(b, a), sub(c, a)))
    for (const p of [a, b, c, d]) this.vertex(p, n, color)
    this.indices.push(i, i+1, i+2, i, i+2, i+3)
  }
  box(x: number, y: number, z: number, w: number, h: number, d: number, c: number, yaw = 0) {
    const s = Math.sin(yaw), t = Math.cos(yaw)
    const p = (a: number, b: number, f: number): Vec => [x + (a*w*t + f*d*s)/2, y + b*h/2, z + (f*d*t - a*w*s)/2]
    for (const i of [-1, 1]) {
      this.quad(p(-i,-1,i), p(i,-1,i), p(i,1,i), p(-i,1,i), c)
      this.quad(p(i,-1,i), p(i,-1,-i), p(i,1,-i), p(i,1,i), c)
      this.quad(p(-1,i,i), p(1,i,i), p(1,i,-i), p(-1,i,-i), c)
    }
  }
  pipe(a: Vec, b: Vec, radius: number, color: number, count = 6) {
    const y = unit(sub(b,a)), x = unit(cross(y, Math.abs(y[2]) > .95 ? up : [0,0,1])), z = cross(x,y)
    const i = this.positions.length / 3
    for (let j = 0; j < count; j++) {
      const angle = tau*j/count, n = add(scale(x, Math.sin(angle)), scale(z, Math.cos(angle)))
      const offset = scale(n, radius)
      this.vertex(add(a,offset),n,color); this.vertex(add(b,offset),n,color)
      const l = i+2*j, r = i+2*((j+1)%count)
      this.indices.push(l,r,r+1,l,r+1,l+1)
    }
  }
  hull(y: number, h: number, r: number, c: number, top = r, x = 0, z = 0, count = 40) {
    const i = this.positions.length / 3
    for (let j = 0; j < count; j++) {
      const a = tau*j/count, n = unit(polar(h, r-top, a))
      const point = (radius: number, altitude: number): Vec => [x + radius*Math.sin(a), altitude, z + radius*Math.cos(a)]
      this.vertex(point(r,y),n,c); this.vertex(point(top,y+h),n,c)
      this.vertex(point(r,y),[0,-1,0],c); this.vertex(point(top,y+h),up,c)
      const l = i+4*j, t = i+4*((j+1)%count)
      this.indices.push(l,t,t+1,l,t+1,l+1)
      if (j > 0 && j+1 < count) this.indices.push(i+2,t+2,l+2,i+3,l+3,t+3)
    }
  }
  // Curved stripe or marking resting on a tank skin.
  patch(y: number, h: number, r: number, a: number, w: number, color: number, top = r) {
    const n = Math.ceil(w*7)
    for (let j=0; j<n; j++) {
      const l = a - w/2 + w*j/n, t = l+w/n
      this.quad(polar(r+.009,y,l),polar(r+.009,y,t),polar(top+.009,y+h,t),polar(top+.009,y+h,l),color)
    }
  }
  finish() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.normals, 3))
    g.setAttribute('color', new T.Uint8BufferAttribute(this.colors, 3, true))
    g.setIndex(this.indices)
    return g
  }
}

function dimensions(s: StageSpec, catalog: Catalog) {
  const fuel = catalog.tanks[s.tank].capacity
  const radius = Math.max(1.15, .95 + Math.cbrt(fuel/52000), Math.sqrt(s.engines)*.78)
  const length = 1.6 + Math.min(s.tanks, 4) * Math.min(4.9, 1.8 + fuel/5600) + Math.max(0, s.tanks-4)*1.35
  return {radius, length}
}
function stage(p: Parts, y: number, s: StageSpec, catalog: Catalog, lower: boolean, nextRadius: number, legs: boolean) {
  const {radius: r, length} = dimensions(s, catalog)
  const nozzles = s.engines, bell = Math.min(.85, .69*r/Math.sqrt(nozzles))
  for (let j=0; j<nozzles; j++) {
    const [x,,z] = polar(nozzles > 1 ? r*.64 : 0,y,tau*j/nozzles + .8)
    p.hull(y,.94,bell,dark,bell*.43,x,z,24)
    p.hull(y+.07,.065,bell*1.01,seam,bell,x,z,24)
    p.hull(y+.6,.12,bell*.68,copper,bell*.68,x,z,20)
    p.hull(y+.89,.2,bell*.5,steel,bell*.5,x,z,20)
    p.hull(y-.005,.004,bell*.89,0x060d19,bell*.89,x,z,24)
  }
  y += 1
  p.hull(y,.38,r*.78,black,r); y += .38
  p.hull(y,length,r,ivory)
  p.hull(y,.18,r+.03,steel)
  p.hull(y+.22,.56,r+.018,black)
  p.hull(y+.79,.13,r+.045,orange)
  for (let j=1; j<s.tanks; j++) {
    const line = y + length*j/s.tanks
    p.hull(line,.045,r+.022,seam)
    p.hull(line+.082,.04,r+.02,paint)
  }
  for (let j=0; j<8; j++) {
    const a = tau*j/8
    p.patch(y+length-.99, .97, r, a, .395, black)
    p.patch(y+.19,.59,r+.021,a,.16,paint)
  }
  for (let j=0; j<4; j++) {
    const a = .32+j*tau/4
    // Raised umbilical raceway and its clamps.
    const angle = a-.77
    p.box(...polar(r,y+length/2,angle),.135,length-.15,.15,seam,angle)
    p.box(...polar(r+.07,y+length/2,angle),.095,length-.22,.06,ivory,angle)
    for (let k=0; k<5; k++) p.box(...polar(r+.086,y+.38+k*(length-.76)/4,angle),.155,.042,.05,steel,angle)
    if (lower && !legs) {
      // Swept stabilizers with a painted leading edge.
      const angle = a+.73
      const root = polar(r*.95,y+2.88,angle), tip = polar(r*1.88,y-.12,angle)
      for (const side of [-1,1]) {
        const d = polar(.065*side,0,angle+Math.PI/2)
        const quad: [Vec,Vec,Vec,Vec] = [add(polar(r*.96,y-.58,angle),d),add(polar(r*1.88,y-.64,angle),d),add(tip,d),add(root,d)]
        if (side === 1) quad.reverse()
        p.quad(...quad,black)
      }
      p.pipe(tip,root,.078,orange)
      p.pipe(polar(r*1.88,y-.64,angle),tip,.078,steel)
    }
    if (legs) {
      const foot = polar(r*1.93,0,a+.54)
      p.pipe(polar(r,y+1.7,a+.54),foot,.1,paint)
      p.pipe(polar(r,y+.41,a+.54),foot,.067,steel)
      p.hull(0,.13,.36,black,.22,foot[0],foot[2],10)
    }
    const top = y+length-1.04
    // Flight-test livery, stencil serial and a chevron.
    p.patch(top-.5,.46,r,a,.52,orange)
    p.patch(top-.39,.071,r+.013,a,.34,ivory)
    p.patch(top-.29,.052,r+.013,a,.34,ivory)
    if (length > 5) {
      const font = ['11101','10101','10101','10101','11101']
      for (const [row, line] of font.entries()) for (let k=0;k<line.length;k++) {
        if (line[k] === '1') p.patch(top-1.04-row*.159,.164,r,a+.094*(k-2),.097,black)
      }
    }
  }
  p.hull(y+length-.045,.19,r+.032,black)
  p.hull(y+length+.145,.13,r+.02,orange)
  p.hull(y+length+.27,.53,r,paint,nextRadius)
  return y+length+.8
}

function canopy(p: Parts, y: number) {
  const radius = 5.6
  for (let i=0; i<24; i++) {
    const a = i*tau/24, b = (i+1)*tau/24
    p.pipe(polar(.54,y-1,a),polar(radius,y+9,a),.015,dark,4)
    for (let j=0; j<7; j++) {
      const knot = (t: number, k: number) => polar(radius*Math.cos(k*.204),y+9+3.5*Math.sin(k*.204),t)
      const stripe=i%4<2 || j===0
      const a0=knot(a,j), b0=knot(b,j), a1=knot(a,j+1), b1=knot(b,j+1)
      p.quad(a0,b0,b1,a1,stripe ? orange : ivory)
      p.quad(b0,a0,a1,b1,stripe ? copper : paint)
    }
  }
}

function solarWings(p: Parts, y: number, offset: number, columns: number) {
  for (const side of [-1, 1]) {
    p.box(side * (offset + columns*.42) / 2, y, 0, offset + columns*.42, .1, .13, gold)
    for (let i = 0; i < columns; i++) {
      const x = side * (offset + (i+.5) * .86)
      p.box(x, y, 0, .84, 1.42, .075, steel)
      for (let j = 0; j < 6; j++) {
        p.box(x, y + (j-2.5)*.22, 0, .78, .204, .091, j%2 ? 0x344f8a : 0x233f79)
      }
      p.box(x, y, 0, .018, 1.32, .1, seam)
    }
  }
}

export function satellite(kind: string) {
  const p = new Parts(), tank = kind === 'tanker'
  p.hull(-.65, 1.3, .6, tank ? ivory : gold)
  p.hull(-.74,.12,.63,black)
  p.hull(.65,.1,.61,seam)
  if (tank) {
    p.hull(-1.45,.78,.59,paint)
    p.hull(-1.52,.14,.58,orange)
  } else if (kind === 'relay') {
    p.hull(.75,.35,.12,steel)
    p.hull(1.1,.22,.15,ivory,.86)
    p.hull(1.32,.03,.86,seam)
    p.pipe([0,1.3,0],[0,1.69,0],.04,gold)
  } else {
    p.hull(-1.05,.32,.38,dark)
    p.hull(-1.12,.08,.29,0x447fbb)
  }
  solarWings(p, 0, .85, 2)
  return p.finish()
}

type Component = Rig['parts'][number]

// Body coordinates are right-handed with the nose on +Z. Models use +Y up.
const modelPoint = ([x,y,z]: Vec): Vec => [x,z,-y]

function motor(p: Parts, r: number, h: number, failed: boolean) {
  p.hull(-h/2,h*.73,r,failed ? 0x53241b : dark,r*.36,0,0,24)
  p.hull(-h*.48,h*.06,r*1.01,seam,r*.97,0,0,24)
  p.hull(-h*.505,h*.005,r*.88,0x070c16,r*.88,0,0,24)
  p.hull(h*.14,h*.12,r*.54,copper,r*.54,0,0,20)
  p.hull(h*.26,h*.24,r*.5,steel,r*.71,0,0,20)
  for (let j=0;j<6;j++) p.pipe(polar(r*.51,h*.15,j*tau/6),polar(r*.72,h*.47,j*tau/6),.035,seam)
}

function fuelTank(p: Parts, r: number, h: number, stage: number, failed: boolean) {
  const accent = failed ? 0xa53221 : [orange,0x277db0,gold,0x30ad96][stage%4]
  const y = -h/2
  p.hull(y,h,r,failed ? steel : ivory,r,0,0,28)
  p.hull(y,.055*h,r+.017,black)
  p.hull(y+.055*h,.049*h,r+.023,accent)
  p.hull(.43*h,h*.07,r+.016,dark)
  for (let j=0;j<8;j++) p.patch(.27*h,.17*h,r,tau*j/8,.37,black)
  for (let j=0;j<4;j++) {
    const a=tau*j/4+.39
    p.patch(-.27*h,.23*h,r,a,.5,accent)
    for (let i=0;i<2;i++) p.patch((-.22+i*.064)*h,.031*h,r+.014,a,.3,ivory)
    p.box(...polar(r+.016,0,a-.42),.09,h*.86,.09,seam,a-.42)
    for (const k of [-1,1]) p.box(...polar(r+.04,k*h*.24,a-.42),.14,.06,.1,steel,a-.42)
  }
}

function bogies(p: Parts) {
  p.box(0,.28,0,3.5,.27,2.42,steel)
  for (const sign of [-1,1]) {
    const x = sign*2.12
    p.box(sign*1.64,.32,0,.32,.24,3.74,orange)
    for (const z of [-1.64,0,1.64]) {
      p.pipe([sign*1.2,.35,z],[x,0,z],.105,seam)
      p.pipe([x-.24,0,z],[x+.24,0,z],.58,black,18)
      for (const side of [-1,1]) {
        const axle=x+side*.24
        for (let j=0;j<18;j++) {
          const a=tau*j/18,b=tau*(j+1)/18
          const rim=(angle:number,r:number):Vec=>[axle,Math.cos(angle)*r,z+Math.sin(angle)*r]
          p.quad(rim(a,.58),rim(b,.58),rim(b,.27),rim(a,.27),dark)
          p.quad(rim(a,.58),rim(a,.27),rim(b,.27),rim(b,.58),dark)
        }
        p.box(axle,0,z,.045,.47,.47,orange)
        p.box(axle+.034*side,0,z,.06,.22,.22,steel)
      }
    }
  }
}

function equipmentPart(p: Parts, part: Component) {
  const {radius:r,height:h,kind}=part, paintwork=part.failed ? 0x90412e : paint
  switch (kind) {
    case 'wheels': bogies(p); break
    case 'port':
      p.hull(-h/2,h,r,steel)
      p.hull(-h*.24,h*.46,r+.042,orange)
      p.hull(h*.5,.04,r*.77,black)
      for (let j=0;j<6;j++) p.box(...polar(.85*r,h*.55,j*tau/6),r*.27,.08,r*.23,ivory,j*tau/6)
      break
    case 'cabin':
      p.hull(-h/2,h,r,paintwork)
      for (let j=0;j<8;j++) p.patch(-h*.1,h*.29,r,j*tau/8,.52,0x244870)
      for (const s of [-1,1]) p.hull(s*.4*h,.08*h,r+.025,steel)
      break
    case 'wing':
      for (const s of [-1,1]) {
        const tip: Vec = [s*3.7,-h*.39,0], top: Vec = [s*.96,h*.94,0]
        for (const d of [-.07,.07]) {
          const a: Vec=[s*.8,-.6*h,d], b: Vec=[tip[0],-.6*h,d]
          p.quad(a,b,tip,top,paintwork);p.quad(top,tip,b,a,paintwork)
        }
        p.pipe(tip,top,.082,orange)
      }
      break
    case 'relay':
      p.hull(-h/2,h*.42,.085,steel)
      p.hull(-h*.08,h*.4,r*.25,paintwork,r*1.35)
      p.hull(h*.32,.025,r*1.35,seam)
      p.pipe([0,h*.32,0],[0,h*.8,0],.038,gold)
      break
    case 'drill':
      p.hull(-h*.83,h*.85,.06,steel,r*.58)
      p.hull(-h*.18,h*.68,r,gold)
      for (let j=0;j<4;j++) p.hull(h*(-.22-j*.13),.05,r*.2,dark,r*(.84-j*.15))
      break
    case 'brace':
      for (let j=0;j<4;j++) {
        const a=tau*j/4
        p.pipe(polar(r,-h/2,a),polar(r,h/2,a),.072,steel)
        p.pipe(polar(r,-h/2,a),polar(r,h/2,a+tau/4),.04,paintwork)
      }
      break
    case 'rcs':
      p.box(0,0,0,r*1.35,h,r*1.35,steel)
      for (const s of [-1,1]) {
        p.pipe([0,0,0],[s*r*1.22,0,0],r*.4,black)
        p.pipe([0,0,0],[0,0,s*r*1.22],r*.4,black)
      }
      break
    case 'wheel':
      p.hull(-h/2,h,r,black)
      p.hull(-h*.19,h*.38,r+.03,copper)
      break
    case 'refinery':
    case 'hopper':
      p.hull(-h*.5,h*.24,r*.61,steel,r)
      p.hull(-h*.26,h*.76,r,kind==='hopper'?gold:paintwork)
      for (let n=0;n<3;n++) p.hull(h*(.15*n-.12),.04,r+.027,steel)
      break
    case 'battery':
    case 'radiator':
    case 'workshop':
    case 'lab':
      p.box(0,0,0,2*r,h,2*r,kind==='workshop'?orange:paintwork)
      for (const s of [-1,1]) for (let j=0;j<5;j++) {
        const color=kind==='lab'?0x20589e:kind==='battery'?0x284650:steel
        p.box(0,h*(j-2)*.166,s*r,r*1.7,.099*h,.06,color)
        p.box(s*r,h*(j-2)*.166,0,.06,.099*h,r*1.7,color)
      }
      break
  }
}

type Configuration = Pick<NonNullable<Track['hull']>, 'arrays' | 'gear' | 'brake'>

function rigidHull(p: Parts, f: Flight, origin: Vec, {arrays,gear,brake}: Configuration, nozzles?: T.Vector3[]) {
  p.offset = origin
  p.hull(-1.5,.21,1.46,f.design.shield?0x583c34:dark,1.5)
  p.hull(-1.29,.7,1.5,paint)
  p.hull(-1.16,.18,1.52,orange)
  p.hull(-.59,1.91,1.5,ivory,.62)
  p.hull(1.32,.18,.62,orange,.52)
  for (let i=0;i<5;i++) {
    const a=i*tau/5
    p.patch(.08,.72,1.21,a,.85,black,.88)
    p.patch(.16,.54,1.19,a,.72,0x275c88,.94)
    p.patch(.55,.08,1.02,a,.7,0x93cce8,.985)
  }
  if (arrays) solarWings(p,-.87,2.15,4)
  if (brake) for (let j=0;j<8;j++) p.box(...polar(1.8,-1.2,j*tau/8),.95,.14,.9,j%2?orange:steel,j*tau/8)
  if (f.chute==='open') canopy(p,1.5)
  const current=f.design.stages.length-f.stages.length
  let base=-1.5
  for (const part of f.rig!.parts) {
    const {kind,at,radius:r,height:h}=part
    const stage=part.stage
    if (stage!==undefined && stage<current) continue
    const location=modelPoint(at)
    p.offset=add(origin,location)
    base=Math.min(base,at[2]-h/2)
    if (kind==='engine') {
      motor(p,r,h,part.failed)
      if (nozzles && !part.failed && stage===current) nozzles.push(new T.Vector3(location[0],location[1]-h/2,location[2]))
    } else if (kind==='tank') fuelTank(p,r,h,stage!,part.failed)
    else equipmentPart(p,part)
    // Struts are cosmetic; the rig retains the exact commanded mount point.
    if (Math.hypot(location[0],location[2])>r || location[1]>1.5) {
      p.offset=origin
      p.pipe([0,Math.min(0,location[1]),0],location,.073,steel)
    }
  }
  p.offset=origin
  if (gear && f.design.legs) for (let i=0;i<4;i++) {
    const a=tau*i/4+.56, foot=polar(3,base-.3,a)
    p.pipe(polar(1.15,Math.min(-.45,base+2.6),a),foot,.097,ivory)
    p.pipe(polar(.87,base+1.15,a),foot,.06,steel)
    p.hull(base-.36,.16,.38,black,.25,foot[0],foot[2],10)
  }
}

function reconstruct(ship: Track) {
  const f = createFlight(ship.design!)
  f.stages.splice(0,f.stages.length-ship.remainingStages)
  f.chute=ship.hull!.chute
  for (const part of f.rig!.parts) part.failed=ship.hull!.failed.includes(part.id)
  return f
}

// Program links store connectivity, not a relative attitude. Lay the actual
// remaining assemblies around the active one on a radial docking frame.
function rigidVehicle(f: Flight, config: Configuration, program?: ProgramView) {
  const p=new Parts(), nozzles:T.Vector3[]=[]
  rigidHull(p,f,[0,0,0],config,nozzles)
  const linked=program?.ships.filter(s=>s.linked && s.hull) ?? []
  for (const [i,ship] of linked.entries()) {
    const other=reconstruct(ship)
    const angle=tau*i/linked.length+1.22
    const origin=polar(Math.max((config.arrays?7:2.75)+(ship.hull!.arrays?7:2.75),linked.length*1.12),0,angle)
    p.offset=[0,0,0]
    p.pipe([0,0,0],origin,.28,steel,10)
    p.pipe(scale(origin,.4),scale(origin,.6),.36,orange,10)
    rigidHull(p,other,origin,ship.hull!)
  }
  const geometry=p.finish()
  geometry.computeBoundingBox()
  const box=geometry.boundingBox!, span=box.getSize(new T.Vector3()), center=box.getCenter(new T.Vector3())
  return {geometry,height:span.y,width:Math.max(span.x,span.z),center,nozzles}
}

export function trackedVehicle(ship: Track) {
  const {geometry} = rigidVehicle(reconstruct(ship),ship.hull!)
  return geometry.center()
}

export function vehicle(f: Flight, catalog: Catalog, arrays = false, program?: ProgramView) {
  if (f.rig) return rigidVehicle(f, {arrays,gear:!!f.env?.gear,brake:!!f.env?.brake}, program)
  const p = new Parts(), capsule = 1.25
  let y = 0
  for (const [i, s] of f.stages.entries()) {
    const next = f.stages[i+1]
    y = stage(p, y, s, catalog, f.stages.length > 1 && i===0, next ? dimensions(next,catalog).radius : capsule, i===0 && (f.env?.gear ?? f.design.legs) && f.stages.length===1)
  }
  if (f.design.shield) {
    p.hull(y,.26,.95,0x4b312b,1.32); y += .26
  }
  const payload = f.design.payload - (f.env?.released ?? 0)
  if (payload && f.stages.length) {
    const h = .65+Math.cbrt(payload)/11
    p.hull(y,h,capsule,seam)
    for (let j=0; j<12; j++) p.patch(y+.06,h-.12,capsule,tau*j/12,.46,gold)
    y += h
  }
  p.hull(y,.26,1.29,black); y += .26
  p.hull(y,.18,1.27,orange); y += .18
  p.hull(y,.49,1.25,paint); y += .49
  if (arrays) solarWings(p, y-.26, 1.62, 4)
  if (f.env?.brake) {
    for (let i=0; i<8; i++) {
      const angle = tau*i/8
      p.box(...polar(1.5, y-.5, angle), .81, .13, .86, i%2 ? orange : steel, angle)
    }
  }
  p.hull(y,2.04,1.25,ivory,.54)
  for (let k=0; k<5; k++) {
    const a = .29+k*tau/5
    p.patch(y+.66,.71,1.03,a,.87,black,.784)
    p.patch(y+.75,.52,1.016,a,.72,0x366289,.835)
    p.patch(y+1.14,.1,.892,a,.68,0x89c9e9,.858)
  }
  y += 2.04
  p.hull(y,.12,.55,black); y += .12
  p.hull(y,.59,.54,orange,.24); y += .59
  p.hull(y,.13,.24,paint,.14); y += .13
  if (f.chute === 'open') canopy(p,y)
  return {geometry:p.finish(),height:y,width:0,center:new T.Vector3(0,y/2,0),nozzles:[] as T.Vector3[]}
}

export function launchSite(h: number) {
  const p = new Parts(), r = Math.max(6.4,h*.33)
  p.hull(-1.92,1.62,r*1.28,dark,r,0,0,16)
  p.hull(-.49,.11,r*1.039,orange,r*1.039,0,0,16)
  p.hull(-.33,.26,r*1.03,steel,r*1.03,0,0,16)
  p.hull(-.07,.08,r,seam,r,0,0,16)
  p.hull(.015,.01,r*.81,ivory); p.hull(.025,.01,r*.79,steel)
  p.hull(.04,.01,2.4,black)
  for (let j=0; j<16; j++) {
    const a = tau*(j+.5)/16
    p.box(...polar(r*.992,-.91,a),r*.125,1.78,.21,dark,a)
    p.box(...polar(r*1.007,-.18,a),r*.118,.28,.22,orange,a)
    if (j%2) {
      for (const k of [-.11,.11]) p.box(...polar(r*.92,.36,a+k),.045,.74,.045,gold)
      p.pipe(polar(r*.92,.73,a-.11),polar(r*.92,.73,a+.11),.036,gold)
    }
    if (j%4===0) {
      p.box(...polar(1.95,.51,a),.68,1.02,.87,dark,a)
      p.box(...polar(1.78,1.06,a),.74,.18,1.08,orange,a)
      p.pipe(polar(2.03,.76,a),polar(2.76,0,a),.105,seam)
    }
  }
  const x = -h*.426, z = -h*.21, width = Math.max(2.2,h*.136), half = width/2, height = h*.796
  const corner = (j: number, y: number): Vec => [x + (j%4<2?-half:half),y,z + (j%4===0 || j%4===3?-half:half)]
  p.box(x,-1,z,width*1.72,2,width*1.7,steel)
  p.box(x, height/2,z,width*.38,height,width*.82,dark)
  const levels = Math.max(5,Math.round(height/width))
  for (let j=0; j<4; j++) {
    p.pipe(corner(j,0),corner(j,height+.23),.136,paint,8)
    p.pipe(corner(j,0),corner(j,height*.18),.17,copper,8)
    for (let n=0; n<levels; n++) {
      const lo = n*height/levels, hi = (n+1)*height/levels
      p.pipe(corner(j,lo),corner(j+1,hi),.086,steel)
      p.pipe(corner(j,hi),corner(j+1,lo),.075,seam)
      p.pipe(corner(j,hi),corner(j+1,hi),.09,paint)
      if (j===0) {
        p.box(x,hi-.16,z,width*1.17,.27,width*1.17,n%3===0 ? copper : steel)
        p.box(x,hi+.016,z,width*1.17,.072,width*1.17,paint)
        for (let k=0;k<6;k++) p.box(x-half-.14+k*(width+.28)/5,hi+.32,z+half+.18,.042,.65,.042,gold)
        p.box(x,hi+.64,z+half+.18,width+.32,.04,.045,gold)
      }
    }
  }
  // Elevator and service pipes along the outside of the gantry.
  p.box(x-half-.17,height*.48,z,.52,height,.94,steel)
  for (let j=0;j<3;j++) p.pipe([x-half-.5,0,z+(j-1)*.42],[x-half-.5,height,z+(j-1)*.42],.102,j===1?orange:paint,8)
  p.box(x,height+.65,z,width,1.19,width,paint)
  p.box(x,height+.84,z+half,width*.88,.4,.06,black)
  p.box(x,height+1.27,z,width+.24,.18,width+.24,copper)
  p.pipe([x,height+1,z],[x,h*1.08,z],.067,paint)
  p.pipe([x,h*.95,z],[x,h*1.012,z],.086,orange)
  p.hull(h*1.08,.24,.127,0xff3a1a,.127,x,z,8)
  for (const n of [Math.ceil(levels*.36),levels]) {
    const y = height*n/levels, dest: Vec = [-1.22,y,-.8]
    for (const s of [-1,1]) {
      const base: Vec = [x+half,y,z+s*.57], end: Vec = [dest[0],y,dest[2]+s*.57]
      p.pipe(base,end,.117,steel)
      p.pipe(add(base,up),add(end,up),.077,copper)
      const at = (k:number) => add(base,scale(sub(end,base),k/8))
      for (let k=0;k<8;k++) p.pipe(add(at(k),scale(up,k%2)),add(at(k+1),scale(up,1-k%2)),.059,seam)
      p.pipe([x+half,y-width,z+s*.57],at(5),.114,steel)
    }
    p.box(...dest,.66,1.16,1.25,orange)
  }
  // Lightning masts, storage tanks, access galleries and the vehicle assembly hall.
  for (const [mx,mz] of [[-41,-29],[38,-38],[53,25],[-42,16]]) {
    p.hull(-2,17,.42,steel,.14,mx,mz,8)
    p.hull(15,3,.14,paint,.095,mx,mz,8)
    p.hull(18,.24,.14,orange,.14,mx,mz,8)
    for (const s of [-1,1]) p.pipe([mx+s*6,-2,mz],[mx,14,mz],.038,steel,4)
    p.box(mx,12.31,mz,2,.19,.43,dark)
    for (let k=-1; k<=1;k++) p.box(mx+k*.6,12.7,mz,.54,.43,.14,ivory)
  }
  for (const [tx,tz] of [[-27,-27],[-35,-23],[27,-46],[37,-49]]) {
    p.hull(-2,5,3,paint,3,tx,tz,18); p.hull(3,1.24,3,ivory,1,tx,tz,18)
    p.hull(1,.45,3.015,copper,3.015,tx,tz,18)
    p.hull(-1.81,.7,3.24,steel,3.24,tx,tz,18)
    p.pipe([tx,-1.26,tz],[tx*.2,-1.26,tz*.2],.21,steel)
  }
  p.box(-94,7,-63,27,18,22,seam)
  for (let k=0;k<9;k++) p.box(-106+k*3,7,-52,.44,18,.52,paint)
  p.box(-94,7,-51.74,12,17,.34,steel)
  p.box(-94,15,-51.47,26,1,.57,copper)
  return p.finish()
}

export function orbitalStation() {
  const p = new Parts()
  p.hull(-4,8,1.46,paint)
  for (let j=-2;j<=2;j++) p.hull(j*1.87,.35,1.55,dark)
  p.box(0,0,0,23,.43,.43,seam)
  for (const s of [-1,1]) {
    p.box(s*2.68,0,0,2.04,2.1,2.1,gold)
    for (let i=0;i<3;i++) for (const side of [-1,1]) {
      const x = s*(5.32+2.54*i)
      p.box(x,side*3.65,0,2.18,6.55,.13,0x273e77)
      for (let j=0;j<6;j++) p.box(x,side*(.5+j*1.26),0,2.23,.063,.19,paint)
    }
  }
  return p.finish()
}
