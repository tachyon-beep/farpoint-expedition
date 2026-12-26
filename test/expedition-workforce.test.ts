import assert from 'node:assert/strict'
import test from 'node:test'
import { DAY, type Data, type World } from '../ops/endurance/core.ts'
import { put, quantity, take } from '../ops/endurance/custody.ts'
import { apply, elapse, readTool } from '../ops/endurance/engine.ts'
import { due as dispatch } from '../ops/endurance/industry.ts'
import { transmit } from '../ops/endurance/radio.ts'
import { addAsset, connect, defaultAccess, disconnect } from '../ops/endurance/world.ts'
import { x } from '../ops/expedition/core.ts'
import { available, pledge, release } from '../ops/expedition/finance.ts'
import { create, withSystem } from '../ops/expedition/profile.ts'
import { due, employed, move, onWatch, payroll, qualified, staffed, winterColony } from '../ops/expedition/workforce.ts'

const hour=3600
const world=()=>create('shift',{family:'sandbox',seed:42,horizon:7*DAY})
const near=(n:number,expected:number,error=1e-6)=>assert.ok(Math.abs(n-expected)<error,`${n} vs ${expected}`)
function command(w:World,tool:string,args:Data){
  return apply(w,defaultAccess(w),{revision:w.revision,key:'do'+w.revision,tool,args})
}
function annex(w:World,crew:string[],robots=0){
  const a=addAsset(w,{id:'annex',kind:'site',crew,modules:['reactor','battery','port','habitat','radio','radiator','warehouse','workshop',...Array<string>(robots).fill('robot')],
    inventory:{metal:600,parts:10,food:40,water:40,oxygen:30,uranium:2}})
  connect(w,'home',a.id);dispatch(w);due(w)
  a.reportAt=w.now;transmit(w)
  return a
}

test('partial evacuation occupies two actual berths, consumes only aboard, and reconciles injuries and fatalities left behind',()=>{
  const w=world(),s=x(w).workforce
  withSystem(x(w).system,()=>{
    const a=addAsset(w,{id:'ring',kind:'station',altitude:30000,crew:['P','Q','R','S'],inventory:{food:40,water:20,oxygen:20,uranium:1}})
    const b=addAsset(w,{id:'pod',altitude:30000,inventory:{food:10,water:12,oxygen:7}})
    connect(w,a.id,b.id);dispatch(w);due(w)
    a.flight.plant!.bus.life=false;dispatch(w)
    assert.throws(()=>move(w,'ring','pod',['P','Q','R']),/berths/)
    assert.deepEqual(a.ship.crew,['P','Q','R','S']);assert.deepEqual(b.ship.crew,[])
    move(w,'ring','pod',['P','Q']);disconnect(w,'ring','pod')
    assert.equal(w.roster.P,b.id);assert.deepEqual(a.ship.crew,['R','S'])
    take(w,a,'oxygen',19.5,'vent')
    elapse(w,120)
    assert.equal(s.people.R.injuries,1);assert.equal(s.people.P.injuries,0)
    assert.equal(qualified(w,'ring','pilot'),0)
    elapse(w,480)
    assert.equal(w.metrics.crewLost,2);assert.equal(Object.keys(w.roster).length,10)
    assert.equal(s.people.R.status,'dead');assert.equal(w.roster.S,undefined)
    assert.deepEqual(b.ship.crew,['P','Q']);assert.equal(b.flight.status,'flying')
    near(quantity(b,'food'),10-2*600/DAY);near(quantity(a,'food'),40-2*600/DAY)
    near(s.personSeconds,12*600);near(s.shortSeconds,2*600)
    assert.deepEqual(s.interruptions[0].people,['R','S'])
  })
})

test('an interrupted course pays for both participants; an unflown recruit and a resigning passenger retain their obligations',()=>{
  const w=world(),s=x(w).workforce
  withSystem(x(w).system,()=>{
    const a=annex(w,['Tutor'])
    command(w,'recruit_people',{asset:'home',crew:['Trainee','Standby'],skill:'resident'})
    command(w,'move_people',{asset:'home',to:a.id,crew:['Trainee']})
    const course={asset:a.id,instructor:'Tutor',learner:'Trainee',skill:'engineer'}
    const first=command(w,'train_worker',course)
    assert.equal(qualified(w,a.id,'engineer'),0)
    assert.throws(()=>command(w,'inspect_equipment',{asset:a.id,part:'reactor'}),/busy/)
    assert.throws(()=>command(w,'staff_shift',{asset:a.id,person:'Trainee',skill:'resident',hours:1}),/available/)
    elapse(w,3*hour);command(w,'end_shift',{asset:a.id,job:first.job})
    assert.equal(s.people.Tutor.worked,3*hour);assert.equal(s.people.Trainee.credit.engineer,3*hour)
    const repair=command(w,'inspect_equipment',{asset:a.id,part:'reactor'})
    assert.ok(staffed(w,String(repair.job)));assert.equal(s.people.Tutor.job,repair.job)
    assert.throws(()=>command(w,'staff_shift',{asset:a.id,person:'Trainee',skill:'engineer',hours:1}),/qualified/)
    elapse(w,900);elapse(w,1800)
    command(w,'train_worker',course);elapse(w,5*hour-1)
    assert.deepEqual(s.people.Trainee.skills,[])
    elapse(w,1);assert.deepEqual(s.people.Trainee.skills,['engineer'])
    assert.equal(s.people.Trainee.worked,8*hour);assert.equal(s.people.Tutor.worked,8*hour+900)
    command(w,'employment',{asset:a.id,person:'Trainee',action:'resign'})
    assert.equal(employed(w,'Trainee'),false);assert.equal(w.roster.Standby,'home')
    assert.equal(payroll(w),110)
    const before=a.ship.supplies;elapse(w,3600);near(before-a.ship.supplies,2/24)
    command(w,'move_people',{asset:a.id,to:'home',crew:['Trainee']})
    command(w,'employment',{asset:'home',person:'Trainee',action:'discharge'})
    assert.equal(w.roster.Trainee,undefined);assert.equal(a.ship.crew.length,1)
  })
})

test('a timed or automatic hold one second before graduation interrupts both participants until the course resumes',()=>{
  for(const automatic of [false,true]){
    const w=world(),s=x(w).workforce,at=8*hour-1
    command(w,'recruit_people',{asset:'home',crew:['Trainee'],skill:'resident'})
    const course={asset:'home',instructor:'Ada',learner:'Trainee',skill:'engineer'}
    command(w,'train_worker',course)
    if(automatic)command(w,'install_controller',{asset:'home',controller:'stop',version:1,recipients:[],action:{op:'isolate',reason:'Work stop'},
      sensor:{channel:'free',resource:'pump'},comparison:'at_least',threshold:1,minimum:0,at,until:DAY,
      sampleEvery:30,maxAge:0,interval:30,reset:'resume',failure:'halt',cycles:1,dispatches:1,budget:1,trials:1})
    else command(w,'suspend',{asset:'home',reason:'Work stop',when:{at}})
    elapse(w,8*hour)
    assert.deepEqual(s.people.Trainee.skills,[])
    assert.equal(s.people.Trainee.credit.engineer,at)
    assert.equal(s.people.Ada.worked,at)
    command(w,'suspend',{asset:'home',release:true,reason:'Clear to resume'})
    command(w,'train_worker',course)
    elapse(w,1)
    assert.deepEqual(s.people.Trainee.skills,['engineer'])
  }
})

test('workshop automation holds real machine time and cannot take a named engineering watch',()=>{
  const w=world()
  withSystem(x(w).system,()=>{
    const a=annex(w,[],1)
    assert.throws(()=>command(w,'set_watchbill',{asset:a.id,skill:'engineer',enabled:true}),/qualified/)
    command(w,'create_work_order',{asset:a.id,recipe:'parts'})
    assert.throws(()=>command(w,'inspect_equipment',{asset:a.id,part:'reactor'}),/busy/)
    elapse(w,1800)
    assert.equal(quantity(a,'parts'),12)
    const j=command(w,'inspect_equipment',{asset:a.id,part:'reactor'})
    assert.equal(x(w).workforce.jobs[String(j.job)].robot,true)
    command(w,'create_work_order',{asset:a.id,recipe:'parts'})
    elapse(w,899);assert.equal(w.industry.jobs.at(-1)!.progress,0)
    elapse(w,901);near(w.industry.jobs.at(-1)!.progress,900)
  })
})

test('overtime changes real output and later readiness, not just display; split waits and reassignment cannot clear fatigue',()=>{
  function run(extra:boolean,split:boolean){
    const w=world()
    return withSystem(x(w).system,()=>{
      const a=annex(w,['Operator'])
      if(extra)command(w,'employment',{asset:a.id,person:'Operator',action:'overtime'})
      command(w,'create_work_order',{asset:a.id,recipe:'structural',count:10})
      if(split){elapse(w,7*hour+17);elapse(w,3*hour-17)}else elapse(w,10*hour)
      move(w,a.id,'home',['Operator'])
      command(w,'employment',{asset:'home',person:'Operator',action:'standard'})
      elapse(w,13*hour)
      const p=x(w).workforce.people.Operator
      return {kg:quantity(a,'structural'),worked:p.worked,extra:p.extra,resting:p.resting,fatigue:p.fatigue}
    })
  }
  const rested=run(false,false),long=run(true,false)
  assert.deepEqual(run(true,true),long)
  assert.equal(rested.kg,384);assert.equal(long.kg,480);assert.equal(long.extra,2*hour)
  assert.ok(long.fatigue>rested.fatigue);assert.equal(long.resting,true)
})

test('arrival advances the oxygen deadline; a staged rescue preserves the interruption and treatment takes scarce local time',()=>{
  const w=world(),s=x(w).workforce
  withSystem(x(w).system,()=>{
    const a=annex(w,['Resident'])
    take(w,a,'oxygen',28.2,'transfer')
    move(w,'home',a.id,['Ada','Ben'])
    const crossing=(1.8-14000*.032*9/(8.314*294))/(.19*3)*DAY
    elapse(w,crossing+130)
    assert.equal(s.people.Resident.injuries,1);assert.ok(s.shortSeconds>0)
    put(w,a,'oxygen',10,'relief');elapse(w,10)
    const first=s.interruptions[0]
    assert.deepEqual(first.people,['Resident','Ada','Ben']);assert.equal(first.reason,'exposure')
    near(first.from,crossing,.1)
    const duration=first.until-first.from
    move(w,'home',a.id,['Cy'])
    command(w,'treat_worker',{asset:a.id,patient:'Resident',medic:'Cy'})
    const recovery=s.people.Resident.injury
    elapse(w,hour);assert.equal(recovery-s.people.Resident.injury,3*hour)
    assert.equal(s.people.Cy.worked,hour);assert.equal(s.people.Ben.worked,0)
    assert.equal(first.until-first.from,duration);assert.equal(s.people.Resident.injuries,1)
  })
})

test('role report reconstructs each free hour and salary debit; a staffed rota actually hands off',()=>{
  const w=world(),who=defaultAccess(w)
  const query=()=>readTool(w,who,'query_workforce',{asset:'home'})
  const before=readTool(w,who,'finance_report',{})
  assert.equal(query().availableHours,64)
  command(w,'set_watchbill',{asset:'home',skill:'engineer',enabled:true})
  elapse(w,DAY/4)
  const q=query(),rows=q.items as Data[]
  assert.equal(q.measuredAt,DAY/4);assert.equal(q.availableHours,56)
  assert.equal(rows.reduce((sum,row)=>sum+Number(row.freeHours),0),56)
  elapse(w,DAY*3/4)
  assert.ok(onWatch(w,'home'));assert.equal(x(w).workforce.people.Ben.worked,8*hour)
  const after=readTool(w,who,'finance_report',{})
  assert.equal((after.costs as Data).payroll,80)
  assert.equal(after.available,Number(before.cash)-Number(before.pledged)-Number(before.nextPayroll)-Number(before.nextUpkeep))
})

test('held cash cannot fund wages; morale cuts hours before resignation and settlement does not rehire a resident',()=>{
  const w=world(),s=x(w).workforce
  pledge(w,'agency','bond',available(w),'full exposure')
  elapse(w,2*DAY)
  const q=readTool(w,defaultAccess(w),'query_workforce',{asset:'home'})
  assert.equal(q.availableHours,48)
  const food=w.assets.home.ship.supplies
  elapse(w,DAY)
  assert.equal(qualified(w,'home','industrial'),0);assert.equal(s.people.Ada.status,'resigned')
  release(w,'bond');elapse(w,DAY)
  assert.equal(qualified(w,'home','engineer'),0);assert.equal(x(w).finance.firstInsolvency,DAY)
  near(food-w.assets.home.ship.supplies,16)
  command(w,'employment',{asset:'home',person:'Ada',action:'retain'})
  assert.equal(qualified(w,'home','engineer'),1)
})

test('polar night changes dispatch; a live tie prevents the early outage while a late tie does not erase it',()=>{
  function run(late:boolean){
    const w=create('polar',{family:'winter-colony',seed:42})
    const station=w.industry.sites.polar
    assert.equal(station.dispatch.solarW,0);assert.equal(station.dispatch.load,450)
    if(late)elapse(w,8730)
    command(w,'configure_feeder',{asset:'fission',peer:'polar',watts:450,cooling:0})
    elapse(w,9000-w.now)
    assert.equal(station.dispatch.incoming,450)
    assert.ok(station.meter.longestDark!>=9000)
    if(late){
      // Force the control through spring: terminal energy must look healthy
      // despite a real, irreversible interruption earlier in this very run.
      elapse(w,w.horizon-w.now)
      const a=w.assets.polar
      assert.ok(station.meter.longestDark!>=60*DAY)
      near(a.power.charge,a.power.capacity,.01)
      assert.equal(winterColony.evaluate(w)['accessible spring reserve'],true)
      assert.equal(winterColony.evaluate(w)['operable heat and power'],true)
      assert.equal(w.outcome,'failed')
    }
    return {essentials:winterColony.evaluate(w)['continuous essentials'],loss:w.metrics.crewLost,seconds:station.meter.deficit}
  }
  const protectedSite=run(false),late=run(true)
  assert.equal(protectedSite.essentials,true);assert.equal(late.essentials,false)
  assert.equal(late.loss,0);near(late.seconds,90)
})
