import assert from 'node:assert/strict'
import test from 'node:test'
import { paired, sizing } from '../ops/endurance/statistics.ts'
import { choose } from '../ops/expedition/baseline.ts'
import { caps, meter, strategy, type Round } from '../ops/expedition/meter.ts'

const limits=caps.parse({attempts:5,rounds:5,wallMs:100,tokens:100,usdMicros:23})
const team=strategy.parse({name:'unit',roles:['logistics','director'],model:'pilot',policy:'a',prompt:'agency',inference:'balanced',
  memory:'scoped',kind:'hierarchy',turnover:'mandatory',organization:'logistics, director'})
function charged(round:number,overrides:Record<string,unknown>={}):Round{
  return {round,role:round===1?'logistics':'director',actor:round===1?'logistics':'director',lease:'lease'+round,
    kind:'hierarchy',start:round*10,end:round*10+5,state:'continue',reply:JSON.stringify({model:'pilot',inference:'balanced',output:'{}',
      usage:{provider:'operator',receipt:`r-${round}`,input:40,output:10,cachedInput:20,reasoning:5,total:50,usdMicros:11},
      assistance:'none',forks:0,retry:false,...overrides})}
}

test('one budget across agents and replacements; neither cache nor hidden output is double-billed',()=>{
  const faults=new Set<string>()
  const bill=meter([charged(1),charged(2,{retry:true})],limits,team,faults)
  assert.deepEqual(bill.totals,{input:80,output:20,tokens:100,usdMicros:22})
  assert.equal(bill.wallMs,15);assert.equal(bill.retries,1);assert.equal(faults.size,0)
  const extra={...charged(3,{model:'different',assistance:'human',forks:1}),actor:'relief',end:111}
  const over=meter([charged(1),charged(2),extra],limits,team,faults)
  assert.equal(over.totals?.tokens,150)
  for(const key of ['identityMismatch','assisted','tokens','wallMs','forks','usdMicros','substitutions'])assert.ok(faults.has(key),key)
})

test('partial provider charges retained but visible-only and interrupted rounds cannot imply a metered result',()=>{
  const faults=new Set<string>()
  const partial=charged(2,{usage:{provider:'operator',receipt:'r-2',usdMicros:4},visibleEstimate:{input:100,output:20,tokenizer:'A'}})
  const bill=meter([charged(1),partial,{...charged(3),end:null,reply:null}],limits,team,faults,50)
  assert.equal(bill.measured.usdMicros,15);assert.equal(bill.measured.tokens,50);assert.equal(bill.totals,null)
  assert.equal(bill.usage[1].visibleEstimate?.input,100)
  assert.ok(faults.has('missingMeter')&&faults.has('interrupted'))
})

test('missing provider totals do not erase known charges from the shared token cap',()=>{
  const faults=new Set<string>()
  const bill=meter([charged(1,{usage:{provider:'operator',receipt:'partial',input:60,cachedInput:20,output:30}}),
    charged(2,{usage:{provider:'operator',receipt:'subsets',cachedInput:10,reasoning:5}})],limits,team,faults)
  assert.deepEqual(bill.measured,{input:70,output:35,tokens:105,usdMicros:0})
  assert.equal(bill.totals,null)
  assert.ok(faults.has('tokens')&&faults.has('missingMeter'))
})

test('threshold agency uses only receipts: upper bound includes all timely loads and changes only on delivered variation',()=>{
  const sources=[{id:'fast',evidence:'manifest1',capacity:2,stock:3,loads:2,earliest:30,price:10},
    {id:'slow',evidence:'manifest2',capacity:8,stock:8,loads:1,earliest:61,price:10}]
  const crisis={asset:'site',shelter:'base',deadline:60,required:4,budget:20,justified:false,contracted:false,sources}
  const o={time:0,assets:[],inspections:[],supply:{duties:[],corridors:[],journeys:[],availableCredits:20,crisis}}
  const a=choose({...o}),b=choose(structuredClone(o))
  assert.deepEqual(a,b);assert.equal(a?.tool,'justify_retreat')
  assert.deepEqual(a?.args.sources,[{id:'fast',evidence:'manifest1',upperKg:3},{id:'slow',evidence:'manifest2',upperKg:0}])
  crisis.justified=true
  assert.equal(choose(o)?.tool,'contract_site')
  crisis.justified=false;sources[1].earliest=60
  assert.equal(choose(o),null)
})

test('paired contrast weights fixed families, not decisions, repeated branches or the number of agents',()=>{
  const pairs=[[1,0],[0,0],[1,0],[0,1],[0,1]]
  const rows=pairs.flatMap(([a,b],i)=>[a,b,0,1].map((outcome,j)=>({world:`root-${i}`,family:i<2?'f':'g',strategy:['a','b','idle','rules'][j],success:!!outcome})))
  const p=paired(rows,['a','b'])
  assert.equal(p.n,5);assert.equal(p.wins,2);assert.equal(p.losses,2);assert.equal(p.ties,1)
  assert.ok(Math.abs(p.difference-1/12)<1e-12)
  assert.ok(p.small&&p.bootstrap95&&p.bootstrap95[0]<0&&p.bootstrap95[1]>0)
  assert.throws(()=>paired([...rows,...rows.slice(0,4)],['a','b']),/Duplicate/)
  const tied=paired(rows.map(r=>({...r,success:false})),['a','b'])
  assert.ok(tied.degenerate);assert.equal(tied.bootstrap95,null)
  assert.deepEqual(tied.bounded95,[-1,1])
  const power=sizing(tied,.1,5)
  assert.ok(power.upper80>0&&power.suggestedWorlds>5&&power.belowTarget)
})
