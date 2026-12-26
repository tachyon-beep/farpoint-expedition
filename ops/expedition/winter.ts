import { DAY, type World } from '../endurance/core.ts'
import { free } from '../endurance/custody.ts'
import { service } from '../endurance/industry.ts'
import { addAsset, connect } from '../endurance/world.ts'
import { breach, x, type Challenge } from './core.ts'
import { supported } from './labor.ts'
import { waterFactor } from './research.ts'

function reserveDays(w:World){
  const a=w.assets.polar,n=Math.max(2,a.ship.crew.length),p=a.flight.plant!
  // The final 14 kPa must still be in the tanks after the provision interval.
  const oxygenFloor=14000*.032*3/(8.314*Math.min(294,p.cabinK))
  return Math.min(free(w,a,'food')/n,(free(w,a,'oxygen')/n-oxygenFloor)/(p.recycle?.19:.84),
    free(w,a,'water')/n/(p.recycle?.24*waterFactor(w,a.id):3))
}
export const winterColony:Challenge={
  title:'The Winter Colony',days:180,
  brief:'Haven North at winter solstice. The polar cabin runs on tracking arrays and one pack. The adjacent fission station is commissioned, but its tie is open. Protect the residents and the spring reserve.',
  objectives:['Keep at least two people aboard polar for 180 days through ≥60 consecutive days of darkness.',
    'Maintain continuous cabin power, thermal control, safe air, food and water.',
    'Finish with operating heat and power and 30 days of free provisions for at least two.'],
  rules:{site:'polar',backup:'fission',latitude:89,longitude:0,minimumResidents:2,darkDays:60,reserveDays:30,
    support:'No habitat or controller outage, unsafe air or temperature, empty water or food, or irreversible injury.',
    reserve:'Free cabin stock at actual occupancy (minimum two); leave 14 kPa O2. Metered solar and heating state held for 900 s.',
    assistance:'Ground desks, direct port link; 1200 Wh pack (90% discharge), 450 W dark load at two with radio, 8 kW backup burns 0.01 kg uranium/day.'},
  setup(w){
    const polar=addAsset(w,{id:'polar',name:'Haven North',kind:'site',lat:89,crew:['Ira','Jay'],
      modules:['solar','battery','radiator','habitat','warehouse','radio','port'],inventory:{food:430,water:105,oxygen:85}})
    const plant=addAsset(w,{id:'fission',name:'North Power',kind:'site',lat:89,
      modules:['reactor','radiator','radio','battery','port'],inventory:{uranium:1.12}})
    connect(w,plant.id,polar.id)
  },
  monitor(w){
    const a=w.assets.polar,m=w.industry.sites.polar.meter
    if(a.ship.crew.length<2)breach(w,'continuous occupation')
    if(m.deficit||a.power.brownouts||!supported(w,a.id))breach(w,'continuous essentials')
  },
  evaluate(w){
    const a=w.assets.polar,m=w.industry.sites.polar.meter,misses=x(w).failed
    return {'continuous occupation':misses['continuous occupation']===undefined&&a.ship.crew.length>=2,
      'continuous essentials':misses['continuous essentials']===undefined&&!m.deficit&&!a.power.brownouts,
      'physical polar night':(m.longestDark??0)>=60*DAY,
      'accessible spring reserve':reserveDays(w)>=30-1e-8,
      'operable heat and power':supported(w,a.id)&&service(w,a,'habitat')&&a.flight.plant!.powered}
  },
  plan(d,kind){
    // The delayed control sizes the tie only to run the cabin. After the
    // cutout the pack therefore remains empty until actual sunlight returns.
    if(kind==='adverse')d.wait(1200*.9*3600/450+90)
    d.issue('configure_feeder',{asset:'fission',peer:'polar',watts:450,cooling:0})
  },
}
