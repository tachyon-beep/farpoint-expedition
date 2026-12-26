import type { Design } from '../../sim/types.ts'
import type { Amounts } from './core.ts'
import { kg } from './custody.ts'

export const modules=['habitat','battery','reactor','robot','warehouse','workshop','drill','refinery','assembler','radiator','radio','port','solar','pump','lab','tracking'] as const
export type Module=typeof modules[number]

export interface Recipe {
  machine:Module; input:Amounts; output:Amounts; seconds:number; watts:number; heat:number; surge:number
  deposit?:'ice'|'ore'
}
// The initial 120 seconds are included in the batch time. Heat is the
// rejected share of input power, not an additional electrical load.
function batch(machine:Module,input:Amounts,output:Amounts,seconds:number,watts:number,heat:number,surge=400):Recipe {
  return {machine,input,output,seconds,watts,heat,surge}
}
export const recipes={
  survey:batch('drill',{},{},1800,300,200,100),
  mine_ice:{...batch('drill',{},{ice:100},3600,1000,700),deposit:'ice'},
  mine_ore:{...batch('drill',{},{ore:100},3600,1200,800),deposit:'ore'},
  separate_ice:batch('refinery',{ice:100},{brine:90,waste:10},3600,1100,800),
  separate_ore:batch('refinery',{ore:100},{concentrate:70,waste:30},3600,1400,900),
  water:batch('refinery',{brine:90},{water:80,waste:10},3600,900,650),
  gas:batch('refinery',{water:18},{oxygen:16,fuel:2},7200,2400,1500),
  propellant:batch('refinery',{water:80},{fuel:72,waste:8},10800,2800,1800,800),
  metal:batch('refinery',{concentrate:70},{metal:50,waste:20},7200,2200,1600),
  structural:batch('workshop',{metal:50},{structural:48,scrap:2},3600,900,600),
  electronics:batch('workshop',{metal:4,concentrate:2},{electronics:4,waste:2},3600,500,300),
  parts:batch('workshop',{metal:12},{parts:2,scrap:2},1800,650,400),
  filter:batch('workshop',{metal:3},{filter:1,scrap:1},1200,400,300),
  pump:batch('workshop',{metal:10,electronics:1},{pump:1,scrap:1},2400,800,500),
  seal:batch('workshop',{metal:3},{seal:2,scrap:1},1200,400,300),
  equipment:batch('workshop',{structural:24,electronics:2},{equipment:1,scrap:1},3600,800,600),
  module:batch('workshop',{structural:96,electronics:4},{module:1},7200,1200,800),
  salvage:batch('refinery',{scrap:20},{metal:16,waste:4},2700,1000,750),
  install:batch('workshop',{module:1,structural:20,parts:1},{},3600,350,240,100),
  remove:batch('workshop',{},{},1800,250,180,100),
  assemble:batch('assembler',{module:10,structural:1000,equipment:4,parts:8,electronics:5},{},21600,2700,2000,800),
  transfer_battery:batch('port',{},{},600,80,60,40),
} satisfies Record<string,Recipe>
export type RecipeId=keyof typeof recipes
export const batteryKit={equipment:1,parts:4}
export function massOf(goods:Amounts){
  let mass=0
  for(const resource in goods)mass+=goods[resource]*kg(resource)
  return mass
}
// A dry Wisp utility hull: 1250 bus + 310 engine + 510 tank + 75 port.
export const craft:Design={name:'Yard tender',payload:0,shield:false,legs:false,chutes:0,
  stages:[{engine:'wisp',engines:1,tank:'core',tanks:1}],build:{modules:[{kind:'port',at:[0,0,2.2]}]}}
// Tests run at the prospective rated demand, *before* a module contributes
// any capacity. The starter bus can bring up a replacement heat exchanger.
export function acceptance(module:Module){
  switch(module){
    case 'assembler':case 'reactor':case 'refinery':return {watts:3500,heat:2700}
    case 'drill':case 'workshop':case 'lab':return {watts:1700,heat:1100}
    case 'radiator':return {watts:180,heat:120}
    default:return {watts:500,heat:350}
  }
}
