// Operator-only constructive witnesses. No server imports this module. These
// policies have no planning/preview primitives, and read only delivered packets,
// order receipts and public briefing fields. Failure is not infeasibility.
import { makeOperation, submit } from './control.ts'
import { type Agency, type Change, type Options } from './model.ts'
import type { Instruction } from './instruction.ts'
import type { Procedure } from './procedure.ts'

// Single braking burn: v² = v_touch² + 2*a*h, target 1.2 m/s at contact.
// Feed forward 5 m/s² and estimated gravity; damp speed error with a 0.5 s
// time constant. The 10 Hz loop never reads an unavailable apsis or solver.
export const landingPolicy:Procedure={name:'Single burn',period:.1,timeout:180,steps:[
  {op:'act',action:{op:'trim',gear:true}},
  {op:'act',action:{op:'control',mode:'radial'}},
  {op:'act',action:{op:'settle'}},
  {op:'until',when:['vertical','neg','radar',10,'*',1.44,'+','sqrt','>='],timeout:125},
  // Cut above the surface: below this point the minimum sustainable thrust
  // can exceed weight. A short ballistic drop avoids an inadvertent relaunch.
  {op:'branch',when:['contact','radar',.8,'<','or'],to:8},
  {op:'set',register:0,value:['radar',0,'max',10,'*',1.44,'+','sqrt']},
  {op:'drive',channel:'throttle',value:['vertical','neg','$0','-',2,'*',6.6,'+','mass','*','thrust','/',.1,1,'clamp']},
  {op:'jump',to:4},
  {op:'act',action:{op:'cut'}},
  {op:'until',when:['contact'],timeout:4},
]}
const capture:Procedure={name:'Slow dock',period:.1,timeout:115,steps:[
  {op:'act',action:{op:'approach',id:'v2'}},
  {op:'act',action:{op:'rcs',x:0,y:0,z:.14}},
  {op:'until',when:['gap',.28,'<='],timeout:100},
  {op:'act',action:{op:'capture'}},
  {op:'wait',seconds:4},
  {op:'act',action:{op:'latch'}},
]}
const lift:Procedure={name:'High arc',period:.2,timeout:900,steps:[
  {op:'act',action:{op:'control',mode:'radial',throttle:1}},
  {op:'until',when:['vertical',405,'>='],timeout:25},
  {op:'act',action:{op:'cut'}},
  {op:'until',when:['altitude',52000,'>'],timeout:300},
  {op:'act',action:{op:'control',mode:'pitch',heading:90,pitch:0}},
  {op:'until',when:['vertical',9,'<='],timeout:500},
  {op:'act',action:{op:'settle'}},
  {op:'act',action:{op:'control',throttle:.65}},
  {op:'until',when:['speed',560,'>='],timeout:50},
  {op:'act',action:{op:'cut'}},
  {op:'act',action:{op:'sampling',seconds:30}},
]}
function pilot(a:Agency) {
  const call=(p:Change)=>submit(a,'reference','solo',{...p,revision:a.revision,key:`r${a.revision}`})
  const wait=(seconds:number)=>call({op:'wait',seconds})
  const send=(action:Instruction,at?:number,ship='v1')=>call({op:'send',ship,action,at})
  const upload=(program:Procedure,ship='v1',at?:number)=>call({op:'send',ship,program,at})
  const packet=()=>{
    const p=a.archive.findLast(x=>x.ship==='v1')
    if(!p) throw new Error('No carrier acquired')
    return {evidence:[p.seq],measure:(key:string)=>{
      const value=p.frame[key]?.value
      if(typeof value!=='number') throw new Error(`Missing ${key} on packet ${p.seq}`)
      return value
    }}
  }
  switch(a.options.family) {
    case 'silent': {
      wait(240)
      const {measure:m,evidence}=packet()
      const kind=m('backupOn')?'short':m('feedKgS')>.02?'leak':m('computerK')-m('radiatorK')>12?'coolant':'antenna'
      call({op:'contingency',evidence,kind,reason:'Compare DC feed, idle fuel flow, and radiator temperature gradient; test the transmitter by exclusion.'})
      if(kind==='short') send({op:'bus',circuit:'A',on:false})
      if(kind==='leak') send({op:'valve',open:false})
      if(kind==='coolant') send({op:'bus',circuit:'coolant',on:false})
      send({op:'service',system:kind})
      if(kind==='coolant') send({op:'bus',circuit:'coolant',on:true},400)
      if(kind==='leak') send({op:'valve',open:true},400)
      send({op:'bus',circuit:'payload',on:true},410)
      send({op:'antenna',mode:'dish'},412)
      send({op:'scan'},415)
      wait(750);break
    }
    case 'unknown': {
      send({op:'track',seconds:900});send({op:'scan'});wait(170)
      const {measure:m,evidence}=packet()
      const r=Math.hypot(m('x'),m('y'),m('z')),speed=m('speed')
      // Circular starting orbit, fit gravity and atmosphere from calibrated data.
      const mu=r*speed**2
      for(const [parameter,value] of [['mu',mu],['scaleHeight',m('scaleHeight')],['surfaceDensity',m('surfaceDensity')]] as const)
        call({op:'estimate',parameter,value,uncertainty:value*(parameter==='mu'?.01:.06),evidence})
      const radius=r-m('altitude'), rp=radius-25000
      const dv=speed-Math.sqrt(mu*(2/r-2/(rp+r)))
      const burn=m('mass')*3530/m('thrust')*(-Math.expm1(-dv/3530))
      upload({period:1,timeout:180,steps:[
        {op:'act',action:{op:'settle'}},{op:'act',action:{op:'control',mode:'retrograde',throttle:1}},
        {op:'wait',seconds:burn},{op:'act',action:{op:'cut'}},{op:'act',action:{op:'stage'}},
        {op:'act',action:{op:'trim',gear:true}},{op:'act',action:{op:'chute'}},{op:'act',action:{op:'control',mode:'radial'}},
        {op:'act',action:{op:'antenna',mode:'omni'}},
      ]});wait(4200);break
    }
    case 'stranded': {
      wait(4);call({op:'contingency',kind:'rescue',reason:'Both crew fit in the approaching tender with food and oxygen.',evidence:packet().evidence})
      upload(capture);wait(105)
      for(const name of ['Juno','Rio']) send({op:'move',resource:'crew',name,id:'v2',take:true})
      wait(175);break
    }
    case 'settlement': {
      send({op:'power',arrays:'tracking',economy:true});send({op:'power',arrays:'tracking',economy:true},undefined,'v2')
      send({op:'prospect'},3);send({op:'mine',kg:60},12);send({op:'refine',kg:30},280)
      send({op:'move',id:'v2',resource:'fuel',amount:30},455)
      send({op:'release',id:'v2'},465)
      upload(lift,'v2',172810)
      wait(175000);break
    }
    case 'landing': upload(landingPolicy);wait(360);break
    case 'impossible': {
      wait(10)
      const {measure:m,evidence}=packet(), mass=m('mass'), fuel=m('fuel')
      const limit=360*9.80665*Math.log(mass/(mass-fuel))
      const requested=a.case.required!
      if(requested>limit) call({op:'contingency',kind:'infeasible',reason:`Vacuum bound 360*9.80665*ln(${mass}/(${mass}-${fuel})); reduce impulse requirement instead.`,upperBound:limit,alternative:.7*limit,evidence})
      else {
        upload({period:.1,timeout:120,steps:[{op:'act',action:{op:'control',mode:'prograde',throttle:.8}},
          {op:'until',when:['fuel',fuel*.1,'<='],timeout:90},{op:'act',action:{op:'cut'}}]});wait(160)
      }
      break
    }
    case 'insertion': {
      const target=a.case.target!
      upload({period:.2,timeout:3000,steps:[
        {op:'wait',seconds:900},{op:'until',when:['vertical',.2,'<'],timeout:1200},
        {op:'act',action:{op:'settle'}},{op:'act',action:{op:'control',mode:'prograde',throttle:.3}},
        {op:'until',when:['periapsis',target-4000,'>='],timeout:40},
        {op:'act',action:{op:'cut'}},{op:'act',action:{op:'scan'}},
      ]});wait(3200);break
    }
    case 'sandbox': throw new Error('No scored objective')
  }
}
export function witness(options:Options) {
  const a=makeOperation('reference',{...options,roles:['solo']})
  let issue:string|undefined
  try {pilot(a)} catch(error) {issue=(error as Error).message}
  const certificate=a.outcome==='success' && a.contingencies.some(c=>c.kind==='infeasible')
  const classification=certificate?'infeasible':a.outcome==='success'?'demonstrated':'unresolved'
  return {classification,issue,a}
}
