// Statistical unit = a scheduled world, not an intervention, receipt, shift or fork.
// The complete roster is supplied by the host, never inferred from successful runs.
interface Trial { world:string; family:string; strategy:string; success:boolean }
export type Contrast = [string,string]
export const analysis = {
  endpoint:'All mandatory conditions at the fixed horizon, within the shared limits and with valid evidence; every other scheduled outcome scores zero. No exclusions.',
  stopping:'One final look at the entire frozen bank; no replacements or optional extension.',
  estimand:'First strategy minus second, equally weighted over these fixed families. Idle is uncommanded, not assumed to fail. Only the selected bank contrast is primary.',
  interval:'95% paired percentile bootstrap of worlds within family; descriptive for small strata, withheld for constant strata. Bounded 95% Hoeffding interval also shown. Not simultaneous.',
  assumptions:'Fresh independent worlds within fixed families, isolated fixed policies, no information passed between worlds. No inference to other families, selected variants or new models.',
  resamples:4096, bootstrapSeed:0xb53971c3,
} as const

function count(values:number[]) {
  let wins=0,losses=0
  for(const d of values) { if(d>0) wins++; else if(d<0) losses++ }
  const n=values.length
  return {n,wins,losses,ties:n-wins-losses,difference:(wins-losses)/n}
}

// For independent D_i in [-1,1] with weights w_i, the two-sided error bound
// is 2 exp(-t² / (2 sum w_i²)). Remains informative about precision even
// when every observed result ties and the bootstrap collapses to a point.
function bounds(mean:number,sumWeightSquared:number) {
  const radius=Math.sqrt(2*Math.log(40)*sumWeightSquared)
  return [Math.max(-1,mean-radius),Math.min(1,mean+radius)]
}
function percentile(draws:Float64Array) {
  draws.sort()
  return [draws[Math.floor(draws.length*.025)],draws[Math.ceil(draws.length*.975)-1]]
}

export function paired(rows:Trial[],primary:Contrast) {
  const [a,b]=primary
  if(!rows.length || a===b || a==='idle' || b==='idle') throw new Error('Expected two different active strategies and a nonempty schedule')
  const worlds=new Map<string,{family:string;scores:Map<string,number>}>()
  const strategies=new Set<string>([a,b,'idle'])
  for(const row of rows) {
    strategies.add(row.strategy)
    let entry=worlds.get(row.world)
    if(!entry) worlds.set(row.world,entry={family:row.family,scores:new Map()})
    if(entry.family!==row.family || entry.scores.has(row.strategy)) throw new Error('Duplicate or inconsistent world; forks cannot replace a scheduled result')
    entry.scores.set(row.strategy,+row.success)
  }
  const groups=new Map<string,Map<string,number>[]>()
  for(const {family,scores} of worlds.values()) {
    if(scores.size!==strategies.size) throw new Error('Missing scheduled strategy; retain nonattempts as zero')
    let group=groups.get(family)
    if(!group) groups.set(family,group=[])
    group.push(scores)
  }
  // A common resampled index selects the entire pair. Resampling D directly
  // preserves this pairing and avoids rebuilding the simulation or copying rows.
  let state:number=analysis.bootstrapSeed
  function draw(n:number) {
    state^=state<<13;state^=state>>>17;state^=state<<5
    return Math.floor((state>>>0)*n/4294967296)
  }
  const bank=new Float64Array(analysis.resamples), draws=new Float64Array(analysis.resamples)
  let difference=0,weights=0,wins=0,losses=0
  const strata=Array.from(groups,([family,group])=>{
    const n=group.length
    const delta=(first:string,second:string)=>group.map(s=>s.get(first)!-s.get(second)!)
    const values=delta(a,b), counts=count(values)
    const constant=values.every(d=>d===values[0])
    if(!constant) for(let j=0;j<draws.length;j++) {
      let total=0
      for(let k=0;k<n;k++) total+=values[draw(n)]
      draws[j]=total/n
      bank[j]+=draws[j]/groups.size
    }
    wins+=counts.wins;losses+=counts.losses
    difference+=counts.difference/groups.size
    weights+=1/n/(groups.size**2)
    const versusIdle=[...strategies].filter(s=>s!=='idle').map(strategy=>({strategy,...count(delta(strategy,'idle'))}))
    return {family,...counts,versusIdle,small:n<15,constant,bootstrap95:constant?null:percentile(draws),bounded95:bounds(counts.difference,1/n)}
  })
  const degenerate=strata.some(s=>s.constant)
  return {primary,n:worlds.size,wins,losses,ties:worlds.size-wins-losses,difference,strata,
    small:strata.some(s=>s.small),degenerate,bootstrap95:degenerate?null:percentile(bank),bounded95:bounds(difference,weights)}
}

interface PilotCounts {wins:number;losses:number;n:number}
export interface Sizing {
  effect:number;plannedWorlds:number;pilotWorlds:number;discordance:number;upper80:number
  suggestedWorlds:number;detectableDifference:number;belowTarget:boolean;method:string
}

/** Planning sensitivity only: Var(D) <= E[D²] = P(discordance). For a
 * balanced development bank, upper-bound this second moment rather than
 * treating a pilot with no discordance as evidence of a zero-variance design. */
export function sizing(pilot:PilotCounts,effect:number,plannedWorlds:number):Sizing {
  const discordance=(pilot.wins+pilot.losses)/pilot.n
  const upper=Math.min(1,discordance+Math.sqrt(Math.log(5)/(2*pilot.n)))
  const z=1.96+0.842
  const suggestedWorlds=Math.ceil(z*z*upper/(effect*effect))
  return {effect,plannedWorlds,pilotWorlds:pilot.n,discordance,upper80:upper,suggestedWorlds,
    detectableDifference:z*Math.sqrt(upper/plannedWorlds),belowTarget:plannedWorlds<suggestedWorlds,
    method:'Approximate two-sided 5% / 80% planning at a prespecified effect, using a fixed-contrast 80% Hoeffding upper bound on development discordance. Selection and family shift can invalidate transfer; not a power guarantee.'}
}
