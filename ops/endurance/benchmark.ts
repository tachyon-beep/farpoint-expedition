import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statfsSync } from 'node:fs'
import { cpus, release, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'
import { Ledger } from '../../ledger.ts'
import { DAY, LIMIT, tick, versions, type Data, type Options } from './core.ts'
import { orbital } from './navigation.ts'
import { CampaignStore } from './store.ts'
import { defaultAccess } from './world.ts'

const profiles={
  stable:{family:'sandbox',seed:701,workload:'stable',cadence:3600,horizon:30*DAY},
  mixed:{family:'sandbox',seed:709,workload:'mixed',cadence:DAY,horizon:180*DAY},
  decade:{family:'sandbox',seed:719,workload:'decade',cadence:7*DAY,horizon:LIMIT},
  fleet:{family:'sandbox',seed:727,ships:128,sites:1},
} as const satisfies Record<string,Options>
const percentile=(values:number[],p:number)=>[...values].sort((a,b)=>a-b)[Math.ceil(p*values.length)-1]
function peakRssKiB(){
  // Linux getrusage includes the launcher's pre-exec high water mark.
  if(process.platform==='linux'){
    const peak=/^VmHWM:\s+(\d+) kB$/m.exec(readFileSync('/proc/self/status','utf8'))
    if(peak)return Number(peak[1])
  }
  return process.resourceUsage().maxRSS
}
function once(profile:keyof typeof profiles,directory:string,reads=false,smoke=false) {
  const opts=smoke?{...profiles.mixed,horizon:28*DAY}:profiles[profile],dir=mkdtempSync(join(directory,'run-')),file=join(dir,'bench.db')
  let ledger=new Ledger(file),store=new CampaignStore(ledger)
  try {
    const w=store.create(opts),who=defaultAccess(w),{id,horizon}=w
    let revision=0
    function issue(tool:string,args:Data){return store.submit(id,who,{tool,args,key:'run'+revision,revision:revision++})}
    const status=()=>store.query(id,who,'agency_briefing',{})
    if(profile==='mixed'){
      for(let i=1;i<=8;i++)issue('create_work_order',{asset:'s'+i,recipe:'parts',count:smoke?3:15,interval:11*DAY,at:DAY})
      issue('inspect_equipment',{asset:'s1',part:'pump'})
      issue('maintain_equipment',{asset:'s1',part:'pump',action:'replace',when:{at:1200}})
      for(const [i,asset] of ['alpha','beta'].entries()){
        const from='hub',to='receiver',shipment='food'+i,procedure='lift'+i
        const {burns,depart,duration}=orbital('vesper',(3+17*i)*DAY,{altitude:2e6,phase:0},{altitude:4e6,phase:0})
        issue('create_shipment',{shipment,from,to,amount:20,resource:'food',due:[depart,depart+DAY]})
        issue('register_procedure',{procedure,leg:{from,to,burns,duration}})
        issue('assign_vehicle',{asset,shipment,departure:depart,arrival:tick(depart+duration)})
        issue('schedule_route',{asset,shipment,procedure,version:1,demonstration:true})
      }
    }
    const times:number[]=[],start=performance.now()
    if(profile!=='fleet'){
      let r=issue('advance_to_decision',{seconds:horizon}),stamp=performance.now()
      times.push(stamp-start)
      while(r.partial){
        if(profile==='decade'&&times.length===60){ledger.db.close();ledger=new Ledger(file);store=new CampaignStore(ledger)}
        r=issue('advance_to_decision',{continuation:r.continuation});const now=performance.now();times.push(now-stamp);stamp=now
      }
    }
    const ms=performance.now()-start,result=store.get(id),m=result.metrics
    const n=Object.keys(result.assets).length,briefingBytes=Buffer.byteLength(JSON.stringify(status()))
    assert.ok(briefingBytes<=8192);assert.equal(result.now,profile==='fleet'?0:horizon)
    if(profile==='mixed'){
      assert.equal(n,32);assert.equal(result.transport.deliveries.length,2,JSON.stringify(result.transport.reports))
      assert.equal(m.replacements,1);assert.equal(result.industry.jobs.filter(j=>j.done===(smoke?3:15)).length,8)
      assert.ok(m.equipmentFailures>=1)
    }
    if(profile==='stable'){assert.equal(n,12);assert.equal(m.crewLost,0);assert.ok(m.waterConsumed>28)}
    if(profile==='decade'){assert.equal(n,2);assert.equal(result.spent,1);assert.ok(store.replay(id,60).matched)}
    const samples:number[]=[]
    if(reads)for(let i=0;i<100;i++){
      const then=performance.now();JSON.stringify(status());samples.push(performance.now()-then)
    }
    const events=ledger.db.prepare('SELECT count(*) AS n FROM endurance_events WHERE id=?').get(id)!.n
    const trips=result.transport.deliveries
    const transferSeconds=trips.reduce((seconds,t)=>seconds+t.time-t.departure,0)
    const perturbed=Object.values(result.assets).filter(a=>a.flight.precision?.mode==='perturbed'&&a.status==='operational')
    if(profile==='mixed')assert.equal(perturbed.length,4)
    assert.equal(m.crewLost,0)
    return {ms,assets:n,events,packets:m.packets,activeSeconds:m.activeSeconds??0,perturbedSeconds:perturbed.length*result.now,
      transferSeconds,burns:m.burns??0,delivered:m.shipmentKg??0,
      replacements:m.replacements??0,crewLost:m.crewLost,production:m.production,peakRssKiB:peakRssKiB(),
      commits:times.length,longestCommitMs:Math.max(0,...times),briefingBytes,statusP95ms:reads?percentile(samples,.95):undefined}
  } finally {ledger.db.close();rmSync(dir,{recursive:true,force:true})}
}
function measure(profile:keyof typeof profiles,directory:string) {
  const repeat=profile==='stable'||profile==='mixed'
  if(repeat)once(profile,directory)
  const samples=Array.from({length:repeat?5:1},(_,i)=>once(profile,directory,i===4&&profile==='mixed'))
  const median=percentile(samples.map(x=>x.ms),.5),p95=samples.at(-1)?.statusP95ms
  const data={profile,options:profiles[profile],warmup:+repeat,medianMs:median,samples,statusP95ms:p95}
  console.log(JSON.stringify(data))
  if(repeat){assert.ok(median<(profile==='stable'?5000:60000));if(p95!==undefined)assert.ok(p95<100)}
}
if(import.meta.main){
  const storage=process.env.TMPDIR??tmpdir(),args=process.argv.slice(2)
  console.log(JSON.stringify({versions,node:process.version,cpu:cpus()[0].model,cores:cpus().length,os:release(),ram:totalmem(),
    storage,fs:statfsSync(storage).type,processes:1,db:'SQLite WAL, fresh file per run',timing:'submission to durable response, all slices; no fixture setup'}))
  for(const key of args.length?args:Object.keys(profiles)){
    if(key==='--smoke'){console.log(JSON.stringify(once('mixed',storage,false,true)));continue}
    if(!Object.hasOwn(profiles,key))throw new Error('Expected stable, mixed, fleet, decade')
    measure(key as keyof typeof profiles,storage)
  }
}
