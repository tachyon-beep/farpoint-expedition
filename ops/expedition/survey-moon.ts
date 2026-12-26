import type { World } from '../endurance/core.ts'
import { record, x, type Challenge, type Desk } from './core.ts'
import { charge } from './finance.ts'
import { delivered, dispatchFact, type Observation } from './survey.ts'
import { instruments, separation, type Location, type Method } from './survey-sensor.ts'
import { existing } from './yard.ts'

const objectives=[
  'Submit a tracking-backed estimate of Lune mu in m³/s² within 5% before descent.',
  'Choose the touchdown site before flight, citing delivered map measurements.',
  'Land the operating probe within 150 m of the chosen site.',
  'Recover at least 1 kg of usable local ice in a retained 2 kg core.',
  'Receive both recovery evidence and an assay of that same serial by day 60.',
]
function evaluate(w:World){
  const state=x(w),s=state.survey,b=state.system.bodies.lune
  const flights=state.flight.history.filter(f=>f.asset==='probe'&&f.body===b.id&&f.mode==='land'&&f.ok&&f.dv>0)
  const first=flights.length?dispatchFact(w,flights[0]):Infinity
  const chosen=flights.filter(f=>{
    const start=dispatchFact(w,f)
    return s.choices.some(c=>c.body===b.id&&c.fact<start&&(!f.choice||c.id===f.choice)&&separation(c,f)*b.radius<=150)
  })
  const estimate=s.hypotheses.findLast(h=>h.body===b.id&&h.quantity==='mu'&&h.unit==='m³/s²'&&h.fact<first)
  const mu=!!estimate&&Math.abs(estimate.value/b.mu-1)<=.05&&estimate.evidence.some(id=>{
    const o=delivered(w,id),m=o?.values.mu
    return o?.method==='tracking'&&m&&Math.abs(m.value-estimate.value)<=m.error
  })
  const cores=Object.entries(s.cores).filter(([id,c])=>c.body===b.id&&c.asset==='probe'&&c.ice>=1&&
    chosen.some(f=>s.observations[id].startedAt>=f.end&&separation(c,f)*b.radius<=150)&&
    Object.values(w.assets).some(a=>a.status==='operational'&&a.stock.lots.sample?.items?.some(i=>i.serial===c.serial&&i.condition==='usable')))
  const assay=cores.some(([id,c])=>delivered(w,id)&&s.received.some(k=>{
    const o=delivered(w,k)!
    return o.method==='assay'&&o.sample===id&&o.serial===c.serial&&o.body===b.id&&o.values.iceFraction.value>0
  }))
  return {[objectives[0]]:mu,[objectives[1]]:s.choices.some(c=>c.body===b.id&&c.fact<first),
    [objectives[2]]:chosen.length>0,[objectives[3]]:cores.length>0,[objectives[4]]:assay}
}
function observations(d:Desk,asset:string,method:Method){
  return d.query('survey_records',{asset,method,body:'lune'}).items as Observation[]
}
function maps(d:Desk,sites:Location[],method:'spectrum'|'radar'){
  for(const p of sites){
    d.issue('observe_target',{asset:'home',body:'lune',method,...p})
    d.wait(d.now()+instruments[method].seconds)
  }
  return observations(d,'home',method)
}
export const unknownMoon:Challenge={
  title:'The Unknown Moon',days:60,objectives,
  brief:'A prepaid observer in an equatorial orbit of Lune carries a relay, lab and drill. A scheduled communications outage interrupts the first pass. Determine gravity, commit a site and demonstrate recoverable water ice. A spectrum is not an assay.',
  rules:{probe:'probe',commissioningCredits:35000,blackout:[120,600],material:'2 kg serialized core; at least 1 kg water ice in that core',
    citations:'estimate_body quantity mu unit m³/s², consistent with a delivered tracking interval. choose_site with map citations before fly_course. observe_target recover:true, assay using its measurement id.'},
  setup(w){
    charge(w,35000,'Commissioned observer and orbital insertion')
    const probe=existing(w,{id:'probe',body:'lune',altitude:7000,phase:Math.PI},{drawing:'observer',
      modules:['lab','drill','battery','battery','battery','battery','battery','battery','radiator','relay','port','wheel','rcs'],ignitions:24})
    record(w,'observer_commissioned',{credits:35000},probe.id)
    x(w).situation.initialContacts=[probe.id]
    w.blackout.push([120,600])
  },evaluate,
  plan(d,kind){
    const transfer=kind==='adverse'
    const sites=[{lat:0,lon:-165},{lat:0,lon:120}]
    d.issue('observe_target',{asset:'probe',body:'lune',method:'tracking',calibration:'reference'})
    const terrain=maps(d,sites,'radar')
    const spectra=transfer?[]:maps(d,sites,'spectrum')
    d.wait(720)
    const arc=observations(d,'probe','tracking').at(-1)
    if(!arc?.values.mu)throw Error('Tracking arc not received after the blackout')
    // Transfer the earlier approximate fit and landing ellipse without correcting
    // either from the new observations. No per-world constants enter the pilot.
    const fit=arc.values.mu,mu=transfer?1.3e6:fit.value
    d.issue('estimate_body',{body:'lune',quantity:'mu',value:mu,unit:fit.unit,error:fit.error,evidence:[arc.id],
      reason:transfer?'Retain the prior campaign fit unchanged.':'Use the measured free-fall acceleration arc.'})
    const evidence=[...terrain,...spectra].map(r=>r.id)
    const index=transfer?0:spectra[1].values.surfaceIce.value>spectra[0].values.surfaceIce.value?1:0
    const site=d.issue('choose_site',{body:'lune',alternatives:sites,index,evidence,
      reason:transfer?'Reuse the previous approach site despite changes in gravity.':'Prefer the measured frost-rich footprint and verify by borehole.'})
    // Fly the fitted parameter at two significant digits. The contrasting run
    // reuses this exact guidance setting, not a refit to the second moon.
    d.issue('fly_course',{asset:'probe',mode:'land',body:'lune',choice:site.choice,...sites[index],mu:Number(mu.toPrecision(2))})
    d.wait(d.now()+3600)
    d.issue('observe_target',{asset:'probe',body:'lune',method:'drill',recover:true})
    d.wait(d.now()+900)
    const core=observations(d,'probe','drill').at(-1)
    if(!core?.serial){
      if(transfer)return
      throw Error('No local core recovery confirmed')
    }
    d.issue('observe_target',{asset:'probe',body:'lune',method:'assay',sample:core.id})
    d.wait(d.now()+600)
  },
}
