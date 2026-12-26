import { createRequire } from 'node:module'
import { fail, type Data, type Grant, type World } from '../endurance/core.ts'

// Loading the opt-in profile is not a prerequisite for opening old records.
// This caches code only. A system is always supplied by the actual world.
const load=createRequire(import.meta.url)
let loaded:typeof import('./profile.ts')|undefined
export function profile():typeof import('./profile.ts'){return loaded??=load('./profile.ts')}
export function within<T>(w:World,fn:()=>T):T {
  return w.x?profile().withSystem(w.x.system,fn):fn()
}
const addresses=new Set(['asset','yard','from','to','target','peer','vehicle','carrier','pod','source','destination','bay','pad','site','facility','donor','receiver','ship','beneficiary','station','lab','supplier','settlement','workshop','base','recipient'])
const lists=new Set(['recipients','via','assets','targets','peers','carriers'])
const journals=new Set(['record_knowledge','create_plan','revise_plan','set_watch','team_note','handover','delegate','authorize','advance_to_decision'])
/** Traverse terms, including embedded controller actions. Do not accept a
 * nested write under a narrower grant than the original proposal. */
export function endpoints(w:World,tool:string,p:Data,check:(id:string)=>void){
  if(journals.has(tool)||tool==='release_drawing'||tool==='check_drawing')return
  function walk(value:unknown,k=''){
    if(typeof value==='string'){
      if(addresses.has(k)||lists.has(k)||k==='route'&&tool==='authorize_route'||k==='id'&&Object.hasOwn(w.seen,value)) check(value)
    }else if(Array.isArray(value))for(const n of value)walk(n,k)
    else if(value&&typeof value==='object')for(const [key,v] of Object.entries(value))walk(v,key)
  }
  walk(p)
  if(tool==='cancel_transmission'){
    const o=w.orders.find(o=>o.id===p.order)
    if(o)check(o.asset)
  }
}
export function scope(w:World,g:Grant,tool:string,p:Data){
  if(!g.assets)return
  endpoints(w,tool,p,id=>{if(!g.assets!.includes(id))fail('FORBIDDEN','Outside assigned asset scope')})
}
export function interlock(w:World,tool:string,p:Data){
  if(tool==='create_work_order'&&p.recipe==='assemble')fail('DESIGN','Release a drawing and use a serialized yard order')
  if(tool!=='lift_cancel')endpoints(w,tool,p,id=>{
    if(profile().locked(w,id))fail('CUSTODY','Asset under provider custody')
  })
  if(tool==='maintain_equipment')profile().maintenance(w,p)
}
