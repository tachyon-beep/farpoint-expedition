import assert from 'node:assert/strict'
import test from 'node:test'
import { DAY } from '../ops/endurance/core.ts'
import { fingerprint, generate, GenerationFailure, screen, withSystem } from '../ops/expedition/system.ts'
import { elevation, groundVelocity, spin, terrainHeight, weather } from '../sim/environment.ts'
import { createFlight, designs, drift, mass, step, telemetry } from '../sim/flight.ts'
import { add, DEG, norm, scale, sub, unit } from '../sim/math.ts'
import { siteFix } from '../sim/navigation.ts'
import { advancePower, home, initialPower, panelPower, sunlight } from '../sim/operations.ts'
import { bodies, bodyList, elements, ephemeris, patch, propagate, railSystem } from '../sim/orbit.ts'
import { makePlant } from '../sim/plant.ts'
import { environmentReadings, exposure, irradiance, makePrecision, perturbations, radiationRate } from '../sim/precision.ts'
import { manifest } from '../sim/program.ts'
import { composition, currentSystem, deposit, type System } from '../sim/system.ts'
import type { Flight, Vec } from '../sim/types.ts'

function parked(id: string, lat: number, lon: number, t: number) {
  const f = createFlight(designs.skiff), b = bodies[id]
  const theta = lon*DEG+spin(b)*t, c = Math.cos(lat*DEG)
  f.t=t; f.body=id; f.status='landed'
  f.r = scale([c*Math.cos(theta),c*Math.sin(theta),Math.sin(lat*DEG)],b.radius+elevation(id,lat,lon))
  f.v = groundVelocity(b,f.r)
  makePrecision(f,900)
  return f
}

test('versioned geometry, stable asteroid identities, canonical replay and rejected candidates', () => {
  for (const seed of [0,1,42,43,1234,0xffffffff]) {
    const s = generate(seed,{asteroids:6})
    assert.deepEqual(screen(s),[])
    assert.ok(s.fields.kiln.eccentricity>.1 && s.bodies.kiln.inclination>0)
    assert.ok(s.bodies.vesper.rho>0 && s.bodies.vesper.scaleHeight>0)
    assert.ok(!s.fields.brume.solid && s.fields.calyx.solid && s.bodies.calyx.parent==='brume')
    assert.equal(s.bodies.lune.atmosphere,0)
    const reopened: System = JSON.parse(JSON.stringify(s))
    reopened.bodies=Object.fromEntries(Object.entries(reopened.bodies).reverse())
    assert.equal(fingerprint(reopened),s.fingerprint)
    assert.deepEqual(generate(seed,s.bounds),s)
    const rocks = () => bodyList().filter(b => currentSystem()!.fields[b.id].kind==='asteroid').map(b => [b.id,ephemeris(b.id,1e7)])
    const targets = withSystem(s,rocks)
    assert.equal(targets.length,6)
    assert.deepEqual(withSystem(reopened,rocks),targets)
    assert.ok(Object.isFrozen(reopened.bodies.lune) && Object.isFrozen(reopened.fields.vesper.gases))
  }
  // The first belt has overlapping radial envelopes; the accepted realization
  // must carry its privately reproducible rejection history.
  const screened=generate(11)
  assert.ok(screened.rejected.some(attempt => attempt.some(reason => reason.endsWith(':overlap'))))
  assert.deepEqual(generate(11,screened.bounds),screened)
  assert.throws(() => generate(11,{maxAttempts:1}),GenerationFailure)
  const invalid = structuredClone(generate(42))
  invalid.bodies.kiln.mu *= 10
  invalid.bodies.brume.rotation = 60
  invalid.bodies.vesper.atmosphere = 12
  invalid.bodies.lune.distance = 1e4
  invalid.bodies.cinder.distance = 1e10
  invalid.bodies.rock1.distance = invalid.bodies.rock2.distance
  const rejected = screen(invalid)
  for (const violation of ['kiln:radius/density','brume:spin','vesper:atmosphere','lune:periapsis','cinder:satellite stability'])
    assert.ok(rejected.includes(violation),violation)
  assert.ok(rejected.some(r => r.endsWith(':overlap')))
  assert.notEqual(fingerprint(invalid),invalid.fingerprint)
  assert.throws(() => generate(9,{maxAttempts:3,binarySeparation:1e6}), (e: unknown) => {
    assert.ok(e instanceof GenerationFailure)
    assert.equal(e.diagnostics.rejected.length,3)
    assert.ok(e.diagnostics.rejected.every(row => row.includes('echo:periapsis')))
    return true
  })
  assert.throws(() => generate(42,{maxAttempts:65}))
  assert.throws(() => generate(42,{...{mode:'unconstrained'},asteroids:4}))
})

test('nested and asynchronous equal-epoch worlds retain independent rails, sites, weather and radiation', async () => {
  const a=generate(42), b=generate(43,{havenDistance:16e9}), t=81351
  function observe() {
    const v = parked('vesper',32,-120,t), m = parked('lune',33,170,t)
    return {moon:ephemeris('lune',t),field:perturbations('lune',m.r,t,1000),sky:environmentReadings(m),
      atmosphere:composition('vesper'),weather:weather(v),radio:home(m,t),ice:deposit('lune',33,170)}
  }
  const legacy=ephemeris('lune',t,{mode:'perturbed'}), first=withSystem(a,observe), second=withSystem(b,observe)
  assert.notDeepEqual(first.moon,second.moon)
  assert.notEqual(first.weather.elevation,second.weather.elevation)
  assert.notEqual(first.sky.radiationRate,second.sky.radiationRate)
  await Promise.all([a,b].map((s,i) => withSystem(JSON.parse(JSON.stringify(s)),async () => {
    const expected=i?second:first
    const order=Object.keys(bodies)
    for(const id of i?order:order.reverse()) { ephemeris(id,t); deposit(id,-4,80); elevation(id,27,-20) }
    await Promise.resolve()
    assert.deepEqual(observe(),expected)
    assert.deepEqual(withSystem(i?a:b,observe),i?first:second)
    assert.deepEqual(observe(),expected)
  })))
  assert.equal(currentSystem(),undefined)
  assert.equal(createFlight(designs.skiff).r[0],800000)
  assert.deepEqual(ephemeris('lune',t,{mode:'perturbed'}),legacy)
})

test('a rotating claim agrees with terrain, instruments, navigation and near-side radio', () => withSystem(generate(42),() => {
  for (const t of [0,1.25*DAY,1400*DAY]) {
    const f=parked('lune',24,-170,t), b=bodies.lune
    const height=elevation('lune',24,-170)
    assert.ok(Math.abs(terrainHeight(b,f.r,t,norm(f.r))-height)<1e-7)
    assert.ok(Math.abs(telemetry(f).altitude-height)<1e-7)
    assert.ok(siteFix(f,{body:'lune',name:'pad',radius:10,lat:24,lon:-170})!.distance<1e-6)
    assert.ok(Number.isFinite(home(f,t).distance))
    assert.equal(home(parked('lune',0,0,t),t).distance,Infinity)
  }
  assert.deepEqual(deposit('lune',0,-180),deposit('lune',0,180))
  assert.deepEqual(deposit('lune',90,3),deposit('lune',90,139))
  assert.ok(deposit('lune',0,-165).grade>.5 && deposit('lune',0,120).grade<.15)
  assert.equal(deposit('brume',12,30).kg,0)
}))

test('actual stellar range drives flux, thermal forcing, dose and battery; eclipses do not disconnect a radio', () => {
  function noon() {
    const f = parked('haven',0,-90,0), p = initialPower()
    p.charge=80; p.arrays='tracking'
    makePlant({flight:f,ship:manifest('probe',f),power:p,sent:[],samples:[]},10)
    const flux = irradiance('haven',f.r,0), panel=panelPower(f,p)
    assert.ok(Math.abs(panel.sun*1361-flux)<1e-9)
    assert.equal(environmentReadings(f).solarFlux,flux)
    advancePower(f,p,30)
    return {flux,watts:panel.watts,charge:p.charge,heat:f.plant!.heatW,dose:radiationRate(f)}
  }
  const local=generate(17), hot=withSystem(local,noon), cool=withSystem(generate(17,{havenDistance:18e9}),noon)
  assert.ok(hot.flux>cool.flux*1.45 && hot.watts>cool.watts && hot.charge>cool.charge && hot.heat>cool.heat && hot.dose>cool.dose)
  withSystem(local,() => {
    const polar=(day:number)=>{const f=parked('haven',89,0,day*DAY);return irradiance(f.body,f.r,f.t)}
    for(let i=0;i<80;i++)assert.equal(polar(i),0)
    assert.ok(polar(150)>1200)
    const f=parked('haven',0,120,0), p=initialPower()
    assert.ok(!sunlight(f.body,f.r,0,f.precision) && Number.isFinite(home(f,0).distance))
    assert.equal(panelPower(f,p).watts,0)
    advancePower(f,p,60)
    assert.ok(p.charge<300 && p.eclipseSeconds===60)
    const dose=parked('haven',89,0,2*DAY)
    exposure(dose,2*DAY)
    assert.ok(dose.precision!.radiationDose>2000) // two-day integration includes a full storm
  })
})

test('finite eclipse ingress and battery verdict agree under partition and reload', t => withSystem(generate(42),() => {
  function ingress(h:number) {
    let f=parked('haven',0,-90,7000),p=initialPower()
    p.charge=2
    while(f.t<7400) {
      const dt=Math.min(h,7400-f.t)
      step(f,dt)
      advancePower(f,p,dt)
      if(f.t===7000+h) {
        f=JSON.parse(JSON.stringify(f)); p=JSON.parse(JSON.stringify(p))
      }
    }
    return p
  }
  const coarse=ingress(400), split=ingress(53), fine=ingress(1)
  const error=Math.max(Math.abs(coarse.eclipseSeconds-fine.eclipseSeconds),Math.abs(split.eclipseSeconds-fine.eclipseSeconds))
  t.diagnostic(`eclipse ingress residual ${error} s`)
  assert.ok(fine.eclipseSeconds>180 && fine.eclipseSeconds<210 && error<.1)
  assert.ok(fine.outage && split.outage && coarse.outage)
}))

test('binary reflex closes on a single barycentric ellipse, including velocity and acceleration', t => withSystem(generate(42),() => {
  const p=bodies.rime, m=bodies.echo, fraction=m.mu/(p.mu+m.mu), mu=bodies.sol.mu+p.mu+m.mu
  function center(time:number) {
    const {rime,echo}=railSystem(time)
    return {r:add(rime.r,scale(echo.r,fraction)),v:add(rime.v,scale(echo.v,fraction)),a:add(rime.a,scale(echo.a,fraction))}
  }
  const start=center(0)
  let dr=0,dv=0
  for(const time of [1e5,1e7,3e7]) {
    const ref=propagate(start,mu,time), actual=center(time)
    dr=Math.max(dr,norm(sub(actual.r,ref.r))); dv=Math.max(dv,norm(sub(actual.v,ref.v)))
    assert.ok(norm(add(actual.a,scale(actual.r,mu/norm(actual.r)**3)))<1e-16)
  }
  // Independently sum just the physical monopoles in heliocentric axes.
  // Account for acceleration of both the stellar and local frame origins.
  const time=8123, rails=railSystem(time), r:Vec=[1.3e6,2e5,-10000]
  const probe=add(rails.rime.r,add(rails.echo.r,r))
  let expected=scale(add(rails.rime.a,rails.echo.a),-1)
  for(const b of bodyList()) {
    const origin=b.parent && b.parent!=='sol' ? add(rails[b.parent].r,rails[b.id].r) : rails[b.id].r
    if (b.parent) expected=sub(expected,scale(origin,b.mu/norm(origin)**3))
    const relative=sub(origin,probe)
    expected=add(expected,scale(relative,b.mu/norm(relative)**3))
  }
  const actual=add(perturbations('echo',r,time,2000).tide,scale(r,-m.mu/norm(r)**3))
  assert.ok(norm(sub(actual,expected))<1e-12)
  t.diagnostic(`pair closure ${dr} m, ${dv} m/s`)
  assert.ok(dr<.001 && dv<1e-7)
}))

test('a companion flyby transforms twice without a burn, duplicate gravity or a partition-dependent jump', t => withSystem(generate(42),() => {
  function force(f:Flight) {
    const {tide,j2,photon}=perturbations(f.body,f.r,f.t,mass(f))
    return add(add(tide,j2),add(photon,scale(f.r,-bodies[f.body].mu/norm(f.r)**3)))
  }
  function fly(h:number) {
    let f=createFlight(designs.skiff)
    f.t=7000; f.body='rime'; f.status='flying'; f.controls.mode='hold'
    makePrecision(f,42)
    const moon=ephemeris('echo',f.t), offset:Vec=[-bodies.echo.soi-7000,1.4e6,0]
    f.r=add(moon.r,offset); f.v=add(moon.v,[5000,0,0])
    const crossings:number[]=[]
    while(f.t<9100) {
      drift(f,Math.min(h,9100-f.t))
      const before=force(f), r=f.r,v=f.v
      if(!patch(f)) continue
      crossings.push(f.t)
      const ref=railSystem(f.t).echo, sign=f.body==='echo'?-1:1
      assert.ok(norm(sub(force(f),add(before,scale(ref.a,sign))))<1e-12)
      assert.ok(norm(sub(r,sub(f.r,scale(ref.r,sign))))<1e-6)
      assert.ok(norm(sub(v,sub(f.v,scale(ref.v,sign))))<1e-9)
      f=JSON.parse(JSON.stringify(f))
    }
    assert.equal(f.expended,0);assert.equal(f.body,'rime');assert.equal(crossings.length,2)
    return f
  }
  const coarse=fly(15),fine=fly(2)
  const dr=norm(sub(coarse.r,fine.r)),dv=norm(sub(coarse.v,fine.v))
  t.diagnostic(`binary frame crossing residual ${dr} m, ${dv} m/s`)
  assert.ok(dr<1 && dv<.001)
}))

test('patched century of revolutions and 24 h perturbed orbit survive partition and restart', t => withSystem(generate(13),() => {
  const b=bodies.haven, initial=createFlight(designs.skiff)
  initial.r=[240000,0,0]; initial.v=[0,Math.sqrt(b.mu/240000),0]; initial.status='flying'; initial.controls.mode='hold'
  initial.t=12345.678
  const period=elements(initial,b).period!
  function coast(precise:boolean,h:number) {
    let f=structuredClone(initial)
    makePrecision(f,13).mode=precise?'perturbed':'patched'
    const end=f.t+(precise?DAY:100*period)
    while(f.t<end) {
      drift(f,Math.min(h,end-f.t))
      if(f.t===initial.t+h) f=JSON.parse(JSON.stringify(f))
    }
    return f
  }
  const classic=coast(false,period*.71), coarse=coast(true,15),fine=coast(true,5)
  for(const [a,b] of [[classic,initial],[coarse,fine]]) {
    const dr=norm(sub(a.r,b.r)), dv=norm(sub(a.v,b.v)), precise=a===coarse
    t.diagnostic(`${precise?'24h vs 5s':'100 revolutions'} ${dr} m, ${dv} m/s`)
    assert.ok(dr<=(precise?100:1) && dv<=(precise?.1:.001))
  }
  assert.ok(norm(sub(unit(coarse.r),unit(propagate(initial,b.mu,DAY).r)))>1e-4)
}))
