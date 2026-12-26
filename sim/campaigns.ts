import { elevation, groundVelocity } from './environment.ts'
import { event } from './flight.ts'
import { add, norm, scale, sub, unit } from './math.ts'
import { bodies, elements, ephemeris } from './orbit.ts'
import { count, type ModuleKind } from './program.ts'
import { commission } from './universe.ts'
import type { Design, Flight, StageSpec, Vec } from './types.ts'
import type { Contract } from './contracts.ts'
import type { Run } from './missions.ts'

const booster: StageSpec = { engine: 'torrent', engines: 2, tank: 'heavy', tanks: 4 }
const upper: StageSpec = { engine: 'spire', engines: 1, tank: 'core', tanks: 2 }
const descent: StageSpec = { engine: 'wisp', engines: 1, tank: 'slim', tanks: 1 }
const rover: StageSpec = { ...descent, tank: 'pod' }
const modules = (...kinds: ModuleKind[]) => kinds.map((kind,i) => ({ kind, at: [0,0,1.5+i*.55] as Vec }))
const lab = [...modules('port','lab','battery','drill','hopper','refinery','radiator'), { kind:'wheels' as const, at:[0,0,-2.6] as Vec }]
const ship = { shield:true, legs:false, chutes:3, payload:0 }
export const programDesigns: Record<string, Design> = {
  tug: { ...ship, name:'Kestrel', stages:[booster,upper], build:{ modules:modules('port','port','battery','rcs','wheel'), spares:1 } },
  ferry: { ...ship, name:'Swift rescue', stages:[booster,upper], build:{ modules:modules('port','battery','workshop','rcs'), supplies:40, spares:2 } },
  habitat: { ...ship, name:'Harbor core', stages:[booster,upper], build:{ modules:modules('port','port','port','battery','lab','cabin','relay'), crew:['Aki'], supplies:5 } },
  wayfarer: { ...ship, name:'Wayfarer', stages:[upper], build:{ modules:modules('port','battery'), crew:['Juno','Rio'], supplies:1 } },
  carrier: { ...ship, name:'Meridian', stages:[{ engine:'forge', engines:2, tank:'heavy', tanks:7 },{ engine:'spire', engines:3, tank:'heavy', tanks:2 }],
    build:{ modules:modules('port','port','rcs','wheel','battery','brace'), crew:['Amal'], supplies:30, spares:1 } },
  lander: { ...ship, name:'Plover', shield:false, legs:true, chutes:0, stages:[descent],
    build:{ modules:modules('port','rcs','battery'), crew:['Tess'], supplies:20 } },
  courier: { ...ship, name:'Far lantern', payload:500, stages:[{engine:'spire',engines:3,tank:'heavy',tanks:2}],
    build:{ modules:modules('port','lab','relay','battery','battery','wheel') } },
  crawler: { ...ship, name:'Quarry', chutes:6, legs:true, stages:[rover], build:{ modules:lab } },
  tractor: { ...ship, name:'Quarry II', legs:true, stages:[rover], build:{ modules:lab, crew:['Mara'], supplies:30 } },
  instrument: { ...ship, name:'Argus', stages:[descent], build:{ modules:modules('lab','battery','rcs') } },
}
const pad = { program:true, frontier:true, start:'Haven launchpad' }
const parking = { ...pad, start:'120 km Haven orbit' }
function stable(f: Flight, floor: number) {
  if (f.status !== 'flying') return false
  const b = bodies[f.body], o = elements(f,b)
  return o.apoapsis !== null && o.apoapsis < b.soi-b.radius && o.periapsis > floor
}
export const darkGoal = (seed: number) => 70_000 + (Math.imul(seed, 2246822519) >>> 0) % 41 * 1000
const surveyOrbit = (r: Run) => {
  const goal = darkGoal(r.seed), o = elements(r.flight, bodies[r.flight.body])
  return r.flight.status === 'flying' && o.periapsis >= goal-4500 && o.apoapsis !== null && o.apoapsis <= goal+4500
}
export const campaigns: Contract[] = [
  { ...pad, id:'program', name:'Open skies', design:'tug',
    brief:'An open space program. Design spacecraft in the shipyard, launch more from Fleet, and operate them on one clock. Recovery milestones are optional; continue after success or a vehicle loss.',
    rules:[['Reach a stable orbit', r=>stable(r.flight,80000)],['Link two independently flown ships', r=>!!r.universe!.captures],
      ['Recover a craft on Haven', r=>r.flight.body==='haven' && r.flight.status==='landed']] },
  { ...pad, id:'pilgrimage', name:'Two by moonlight', design:'carrier', payloads:['lander'], budget:350000,
    brief:'Rehearse separation and capture in Haven orbit. Take the assembly to Lune, leave the command ship in orbit and land a crewed module. Rejoin in orbit, transfer the sample and crew to v1, then recover them on Haven.',
    rules:[['Launch a mated assembly into Haven orbit', r=>r.flight.body==='haven' && r.universe!.links.length>0 && stable(r.flight,80000)],
      ['Release and recapture in Haven orbit', r=>r.flight.body==='haven' && !!r.universe!.captures && stable(r.flight,80000)],
      ['Capture the assembly around Lune', r=>r.flight.body==='lune' && !!r.universe!.links.length && stable(r.flight,5100)],
      ['Land a crewed module; keep v1 in orbit', r=>r.flight.body==='lune' && r.flight.status==='landed' && !!r.universe!.active.crew.length &&
        r.universe!.others.some(s=>s.ship.id==='v1' && s.flight.body==='lune' && stable(s.flight,5100))],
      ['Rendezvous at Lune with a surface sample', r=>r.universe!.rejoined],
      ['Move the sample and crew aboard v1', r=>r.universe!.active.id==='v1' && r.samples.includes('lune') && r.universe!.orbitalSamples.includes('lune') && r.universe!.active.crew.some(n=>r.universe!.crewMoved.includes(n))],
      ['Recover v1 with both crew and sample', r=>r.flight.status==='landed' && r.flight.body==='haven' && r.universe!.active.id==='v1' && r.universe!.active.crew.length>=2 && r.samples.includes('lune')]] },
  { ...parking, id:'lifeline', name:'Lifeline', design:'wayfarer', deadline:120000, budget:180000,
    brief:'v1 reports no thrust, with two aboard and 12 h of food. Inspect, launch a recovery craft from Fleet, rendezvous and transfer both survivors. Bring them down before the emergency reserve expires.',
    rules:[['Diagnose the stranded ship', r=>r.universe!.active.id==='v1' && !!r.universe!.active.examined],
      ['Launch another craft and dock with v1', r=>r.universe!.launchesJoined.length>=2 && r.universe!.links.some(link=>link.includes('v1'))],
      ['Evacuate the entire crew', r=>r.universe!.active.id!=='v1' && ['Rio','Juno'].every(n=>r.universe!.active.crew.includes(n) && r.universe!.crewMoved.includes(n))],
      ['Recover the survivors on Haven', r=>r.flight.body==='haven' && r.flight.status==='landed' && ['Rio','Juno'].every(n=>r.universe!.active.crew.includes(n))]] },
  { ...pad, id:'outpost', name:'Port of call', design:'habitat', budget:290000,
    brief:'Build an occupied station in low Haven orbit. Launch and dock a second ship, deliver supplies and fuel, and operate the core on tracking arrays for an hour. The station stays in orbit for future missions.',
    rules:[['Orbit v1 with a crew and habitat', r=>r.universe!.active.id==='v1' && count(r.flight,'cabin')>0 && !!r.universe!.active.crew.length && stable(r.flight,80000)],
      ['Join craft from separate launches', r=>r.universe!.launchesJoined.length>=2 && r.universe!.links.some(link=>link.includes('v1'))],
      ['Deliver 20 kg supplies and 100 kg fuel to v1', r=>r.universe!.supplyDelivered>=20 && r.universe!.fuelDelivered>=100],
      ['Operate the joined station for 1 h on arrays', r=>r.universe!.stationSeconds>=3600 && r.universe!.links.some(link=>link.includes('v1'))]] },
  { ...pad, start:'Lune · equator', id:'field', name:'Field geology', design:'tractor',
    brief:'Explore the local terrain with a crewed rover. In Fleet, drive, prospect, drill ore and refine propellant into the active tank. Take a sample on foot.',
    rules:[['Drive 200 m', r=>r.universe!.active.driven>=200], ['Survey and mine 100 kg', r=>r.universe!.active.mined>=100],
      ['Produce 50 kg propellant', r=>r.universe!.active.made>=50], ['Return an EVA sample', r=>r.samples.includes('lune') && r.universe!.active.walked>0]] },
  { ...parking, id:'foundry', name:'Foreign soil', design:'courier', payloads:['crawler'], budget:225000,
    brief:'Depart for Vesper with tracking arrays. Capture, prospect from orbit, deploy a relay, and deliver the rover. Traverse 200 m, locate ore and make 50 kg of propellant. Send the surface science home.',
    rules:[['Capture in Vesper orbit', r=>r.flight.body==='vesper' && stable(r.flight,120000)],
      ['Survey from space and deploy a relay', r=>r.flight.body==='vesper' && r.flight.status==='flying' && r.universe!.active.surveyed.some(x=>x.body==='vesper') && r.frontier!.fleet.probes.some(p=>p.body==='vesper' && p.status==='orbiting' && p.kind==='relay')],
      ['Set a rover down on Vesper', r=>r.flight.body==='vesper' && r.flight.status==='landed' && count(r.flight,'wheels')>0],
      ['Drive 200 m and manufacture 50 kg fuel', r=>r.flight.body==='vesper' && r.universe!.active.driven>=200 && r.universe!.active.made>=50],
      ['Return surface science', r=>r.universe!.data.some(record=>record.startsWith('vesper:surface:'))]] },
  { ...parking, start:'Unidentified moon · survey orbit', id:'darkstar', name:'Dark star', design:'instrument', deadline:60000,
    brief:'Instrument-only evaluation: raise a survey orbit at an unidentified world. Fit the target altitude band, then scan from that orbit and downlink the data. Communication delays apply to each command batch. Wait for contact after a blackout.',
    rules:[['Place both apsides in the assigned band', surveyOrbit], ['Scan in the assigned orbit', r=>!!r.universe!.inBand],
      ['Downlink the qualifying survey', r=>r.frontier!.power.downlinked.includes(r.universe!.inBand!) && surveyOrbit(r)]] },
]

export function initializeProgram(r: Run, payloads: Design[]) {
  const f = r.flight
  f.env!.gear = false
  if (r.scenario === 'lifeline') {
    if (f.design.build!.crew?.length !== 2 || !['Juno','Rio'].every(n=>f.design.build!.crew?.includes(n))) throw new Error('Lifeline begins with Juno and Rio aboard')
    f.rig!.efficiency = 0
    event(f,'Engine cutoff · chamber pressure below ignition threshold')
  } else if (r.scenario === 'field') {
    f.status = 'landed'; f.body = 'lune'
    f.r = [bodies.lune.radius + elevation('lune',0,0),0,0]; f.v = groundVelocity(bodies.lune,f.r)
    f.stages[0].fuel *= .5; f.env!.gear = f.design.legs
  } else if (r.scenario === 'darkstar') {
    // Choose a family of distant airless worlds. Face Haven at acquisition;
    // the bulk of the one-way light time is interplanetary, not local range.
    const body = bodies[['cinder','calyx','talus','kiln'][r.seed % 4]]
    const home = ephemeris('haven',0).r, local = ephemeris(body.id,0).r
    const location = body.parent === 'sol' ? local : add(ephemeris(body.parent!,0).r,local)
    const toBase = sub(home,location); toBase[2] = 0
    const radius = body.radius + 25_000 + (Math.imul(r.seed,2654435761)>>>0)%15000
    f.status = 'flying'; f.body = body.id; f.r = scale(unit(toBase),radius)
    f.v = scale([-f.r[1],f.r[0],0],Math.sqrt(body.mu/radius**3)); f.axis = unit(f.v)
    r.assists = false
  }
  f.maxAltitude = norm(f.r)-bodies[f.body].radius
  commission(r,payloads)
  if (r.scenario === 'lifeline') r.universe!.anomalies++
}

export function markSurvey(r: Run) {
  if (r.scenario !== 'darkstar' || !surveyOrbit(r)) return
  const record = r.frontier!.power.records.at(-1)!
  r.universe!.inBand = record
}
