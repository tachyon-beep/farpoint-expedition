import { createHash } from 'node:crypto'
import { z } from 'zod'
import { sealSystem, type Bounds, type Field, type System } from '../../sim/system.ts'
import type { Body } from '../../sim/types.ts'
import { DAY, random, type World } from '../endurance/core.ts'
export { withSystem } from '../../sim/system.ts'

const TAU = 2*Math.PI, G = 6.6743e-11
const options = z.strictObject({
  maxAttempts: z.int().min(1).max(64).default(24), asteroids: z.int().min(2).max(8).default(4),
  binarySeparation: z.number().positive().max(1e8).default(12e6),
  havenDistance: z.number().positive().max(3e10).default(14.8e9),
})
type Architecture = Pick<System, 'bodies' | 'fields'>

// Physical screens apply over the whole anomaly range, not just at epoch zero.
// The ellipse of a planet with moons belongs to its barycentre; inflate the
// planet's swept shell by the largest possible displacement of its centre.
export function screen({bodies, fields}: Architecture): string[] {
  const reasons: string[] = [], list = Object.values(bodies)
  const children = (id: string) => list.filter(b => b.parent === id)
  for (const b of list) {
    const id = b.id, f = fields[id], r = b.radius
    const reject = (why: string) => reasons.push(`${id}:${why}`)
    const density = b.mu/(G*4*Math.PI/3*r**3)
    if (!(r >= 3000 && r <= 100e6 && density >= 600 && density <= 8000)) reject('radius/density')
    if (!(b.rotation <= 100*DAY && b.rotation >= 1.5*TAU*Math.sqrt(r**3/b.mu))) reject('spin')
    if (!(f.relief >= 0 && f.relief <= Math.min(4800,r*.02))) reject('terrain')
    const gases = Object.values(f.gases)
    if (b.atmosphere || b.scaleHeight || b.rho || gases.length) {
      if (!(b.rho > 0 && b.rho <= 20 && b.scaleHeight > 0 && b.atmosphere >= 8*b.scaleHeight &&
          b.atmosphere <= r*.2 && b.atmosphere > f.relief && gases.every(x => x > 0) &&
          Math.abs(gases.reduce((a,x) => a+x,0)-1) < 1e-10)) reject('atmosphere')
    }
    if (!(f.eccentricity >= 0 && f.eccentricity <= .25 && b.inclination >= 0 && b.inclination <= 35 &&
        [f.peri, f.node, b.phase].every(x => x >= 0 && x < 360))) reject('rail')
    if (!(b.soi > 1.5*(r+Math.max(f.relief,b.atmosphere+24*b.scaleHeight)))) reject('domain')
    if (!b.parent) {
      if (id !== 'sol') reject('root')
      continue
    }
    const parent = bodies[b.parent], near = b.distance*(1-f.eccentricity), far = b.distance*(1+f.eccentricity)
    if (!parent || parent.parent && bodies[parent.parent]?.parent !== null) { reject('hierarchy'); continue }
    const envelope = parent.radius+Math.max(fields[parent.id].relief,parent.atmosphere+24*parent.scaleHeight)
    if (!(near-b.soi > envelope && near > 3*(r+parent.radius))) reject('periapsis')
    if (parent.parent) {
      const hill = parent.distance*(1-fields[parent.id].eccentricity)*(parent.mu/(3*bodies[parent.parent].mu))**(1/3)
      if (!(far+b.soi < Math.min(.5*hill,.8*parent.soi))) reject('satellite stability')
      const ratio = b.mu/parent.mu
      if (f.kind === 'companion' ? !(ratio >= .1 && ratio <= .5 && b.soi <= .45*near) : !(ratio < .01)) reject('mass ratio')
    }
  }
  for (const p of list) {
    const shells = children(p.id).map(b => {
      const satellites = children(b.id)
      const mu = b.mu+satellites.reduce((n,m) => n+m.mu,0)
      const shift = satellites.reduce((n,m) => n+m.mu/mu*m.distance*(1+fields[m.id].eccentricity),0)
      const width = b.distance*fields[b.id].eccentricity+b.soi+shift
      return {id:b.id,lo:b.distance-width,hi:b.distance+width}
    }).sort((a,b) => a.lo-b.lo)
    for (let i=1;i<shells.length;i++) if (shells[i-1].hi >= shells[i].lo) reasons.push(`${shells[i-1].id}/${shells[i].id}:overlap`)
  }
  return reasons
}

function candidate(seed: number, bounds: Bounds, attempt: number): Architecture {
  const bodies: System['bodies'] = {}, fields: System['fields'] = {}
  const draw = (id: string, channel: string) => random(seed,'system:1',id,channel)
  const angle = (id: string, channel: string) => 360*draw(id,channel)
  const varied = (id: string, nominal: number) => nominal*(.85+.3*draw(id,'mu'))
  const add = (id: string, kind: Field['kind'], color: string, parent: Body | null, radius: number, mu: number,
      distance: number, inclination: number, eccentricity: number, spin: number,
      atmosphere = 0, rho = 0, scaleHeight = 0, gases: Record<string,number> = {}) => {
    const solid = kind !== 'star' && kind !== 'giant', anchor = id === 'haven' || id === 'lune'
    const rotation = spin || TAU/Math.sqrt((parent!.mu+mu)/distance**3)
    const soi = !parent ? 1e15 : distance*Math.min((mu/parent.mu)**.4,.4*(1-eccentricity))
    const phase = id === 'haven' ? 90 : id === 'lune' || !parent ? 0 : angle(id,'phase')
    const name = id[0].toUpperCase()+id.slice(1)
    bodies[id] = {id,name,color,mu,radius,rotation,soi,atmosphere,rho,scaleHeight,parent:parent?.id??null,distance,phase,inclination}
    fields[id] = {kind,solid,eccentricity,node:anchor?0:angle(id,'node'),peri:anchor?0:angle(id,'peri'),
      relief:!solid?0:anchor?100:Math.min(4000,radius*.012),terrain:TAU*draw(id,'terrain'),
      weather:Math.floor(2**32*draw(id,'weather')),geology:TAU*draw(id,'geology'),gases,
      j2:kind === 'star'?2e-7:kind === 'giant'?.0147:.0001+.0008*draw(id,'j2')}
    return bodies[id]
  }
  const star = add('sol','star','#ffce84',null,60e6,(TAU/(360*DAY))**2*14.8e9**3,0,0,0,510000)
  add('kiln','rock','#de7950',star,370000,varied('kiln',5e10),7.5e9,4+9*draw('kiln','i'),.12+.1*draw('kiln','e'),114000)
  const haven = add('haven','rock','#57bce7',star,100000,1e9,bounds.havenDistance,24,0,28800)
  add('lune','moon','#c7c6bb',haven,12000,varied('lune',1.2e6),800000,0,0,0)
  const co2 = .55+.34*draw('vesper','co2'), scale = 6400+3000*draw('vesper','scale')
  const vesper = add('vesper','rock','#c38bda',star,710000,varied('vesper',4e11),22e9,13,.05+.05*draw('vesper','e'),58600,
    11*scale,.7+1.8*draw('vesper','rho'),scale,{CO2:co2,N2:1-co2})
  add('cinder','moon','#c46a59',vesper,110000,varied('cinder',1.2e9),12e6,6,.07,0)
  // Resolve a small number of individual targets from a stratified belt. Only
  // this draw changes on a belt rejection; other fields are place-addressed.
  const stride = 12e9/bounds.asteroids
  for (let i=0;i<bounds.asteroids;i++) {
    const id = `rock${i+1}`, radius = 5000+12000*draw(id,'radius')
    const mu = 4*Math.PI/3*G*radius**3*(1400+2400*draw(id,'density'))
    add(id,'asteroid','#ac9682',star,radius,mu,27e9+stride*(i+.25+.5*draw(id,`slot:${attempt}`)),
      2+25*draw(id,'i'),stride/40e9*(.05+.55*draw(id,`e:${attempt}`)),18000+64000*draw(id,'spin'))
  }
  const brume = add('brume','giant','#6c92d8',star,3e6,varied('brume',1.5e13),48e9,3.2,.04,21600,
    420000,12,36000,{H2:.87,He:.13})
  add('calyx','moon','#9adce0',brume,300000,varied('calyx',2e10),100e6,4,.025,0)
  add('talus','moon','#e0ba65',brume,220000,varied('talus',9e9),240e6,8,.08,0)
  const primary = add('rime','rock','#d4e8f1',star,300000,varied('rime',2e10),78e9,14,.17,44000)
  add('echo','companion','#e5cdb8',primary,190000,varied('echo',5e9),bounds.binarySeparation,18,.06,60000)
  return {bodies,fields}
}

export class GenerationFailure extends Error {
  readonly diagnostics: {version: 1; seed: number; bounds: Bounds; rejected: string[][]}
  constructor(seed: number, bounds: Bounds, rejected: string[][]) {
    super('Planetary geometry generation exhausted the declared attempt limit')
    this.diagnostics = {version:1,seed,bounds,rejected}
  }
}

// Checkpoints need not preserve object insertion order. Array order (including
// attempts and the reasons in each attempt) is part of the realization.
export function fingerprint(system: Omit<System,'fingerprint'>): string {
  const json = JSON.stringify(system, (_key, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    const ordered: Record<string,unknown> = Object.create(null)
    for (const key of Object.keys(value).sort()) if (value !== system || key !== 'fingerprint') ordered[key] = value[key]
    return ordered
  })
  return createHash('sha256').update(json).digest('hex')
}

export function generate(seed: number, configured: Partial<Bounds> = {}): System {
  z.int().min(0).max(0xffffffff).parse(seed)
  const bounds = options.parse(configured), rejected: string[][] = []
  for (let i=0;i<bounds.maxAttempts;i++) {
    const {bodies,fields} = candidate(seed,bounds,i), reasons = screen({bodies,fields})
    if (reasons.length) { rejected.push(reasons); continue }
    const realization = {version:1 as const,seed,bounds,bodies,fields,activity:random(seed,'system:1','stellar'),rejected}
    return sealSystem({...realization,fingerprint:fingerprint(realization)})
  }
  throw new GenerationFailure(seed,bounds,rejected)
}

export function report(w: World) {
  const {version,seed,bounds,fingerprint,rejected} = w.x!.system
  return {version,seed,bounds,fingerprint,rejected,screen:'geometry only; mission feasibility not assessed'}
}
