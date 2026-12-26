import { designs, engines, tanks } from './flight.ts'
import { equipment } from './program.ts'
import { dot, unit } from './math.ts'
import { bodies, elements } from './orbit.ts'
import type { Run } from './missions.ts'
import type { Design, Orbit, Scenario } from './types.ts'

export type Rule = [string, (run: Run, orbit: Orbit) => boolean]
export type Contract = Scenario & { rules: Rule[] }
export const parkingOrbit = '120 km Haven orbit'
export const vehicles: Record<string, Design> = {
  ...designs,
  tender: { ...designs.skiff, name: 'Tender', payload: 1800 },
  pathfinder: { ...designs.pioneer, name: 'Pathfinder', payload: 600 },
}

// Acquisition cost in credits. Mass and price reward different vehicle designs.
export function vehicleCost(d: Design) {
  let cost = 5000 + d.payload*5 + 950*Number(d.shield) + 650*Number(d.legs) + d.chutes*180
  if (d.build) {
    for (const m of d.build.modules ?? []) cost += equipment[m.kind].price
    cost += (d.build.supplies ?? 0)*3 + (d.build.spares ?? 0)*500 + (d.build.crew?.length ?? 0)*1000
  }
  for (const s of d.stages) {
    const engine = engines[s.engine], tank = tanks[s.tank]
    cost += s.engines * (engine.mass * 2 + engine.isp * 8 + engine.thrust * .003)
    cost += s.tanks * (tank.dry * 2 + tank.capacity * .12)
  }
  return Math.ceil(cost)
}

function separatedRelays(r: Run) {
  const satellites = r.frontier!.fleet.probes.filter(p => {
    if (p.kind !== 'relay' || p.status !== 'orbiting' || p.body !== 'haven') return false
    const o = elements(p, bodies.haven)
    return o.periapsis > 80_000 && (o.apoapsis ?? Infinity) < bodies.haven.soi - bodies.haven.radius
  })
  const axes = satellites.map(p => unit(p.r))
  for (let i = 0; i < axes.length; i++) for (let j = i+1; j < axes.length; j++) {
    if (dot(axes[i], axes[j]) > 0) continue
    for (let k = j+1; k < axes.length; k++) {
      if (dot(axes[i], axes[k]) <= 0 && dot(axes[j], axes[k]) <= 0) return true
    }
  }
  return false
}

const orbit = { frontier: true, start: parkingOrbit, design: 'skiff' }
export const frontierContracts: Contract[] = [
  { ...orbit, id: 'sunrise', name: 'First sunrise', deadline: 4800,
    brief: 'Starting at just 16 Wh, endure 250 seconds of eclipse, recover to 95% charge with tracking arrays and return science in sunlight. No brownouts.',
    rules: [
      ['Log 250 s in shadow', r => r.frontier!.power.eclipseSeconds >= 250],
      ['Track the sun and reach 95% charge', r => {
        const p = r.frontier!.power
        return p.arrays === 'tracking' && p.charge >= .95*p.capacity
      }],
      ['Downlink science in sunlight', r => r.frontier!.sunlitDownlink],
    ],
  },
  { ...orbit, id: 'mapper', name: 'Island survey', start: '120 km inclined Haven orbit', deadline: 8500,
    brief: 'Image the Pelican Islands within 85 km of the site, record another biome and downlink the data to a ground station.',
    site: { name: 'Pelican Islands', body: 'haven', lat: 2, lon: 80, radius: 85_000 },
    rules: [
      ['Scan over Pelican Islands', r => r.frontier!.imaged],
      ['Collect two distinct records', r => r.frontier!.power.records.length >= 2],
      ['Downlink all records', r => r.frontier!.power.downlinked.length === r.frontier!.power.records.length],
    ],
  },
  { ...orbit, id: 'depot', name: 'Last reserves', deadline: 5800,
    brief: 'Only 25 kg of propellant remains. Dock with Waystation, take on 1.5 t and raise periapsis above 180 km before the deadline.',
    rules: [
      ['Dock with the depot', r => r.docked], ['Transfer 1,500 kg', r => r.frontier!.fleet.transferred >= 1500],
      ['Depart into a bound orbit above 180 km', (r, o) => !r.docked && r.flight.body === 'haven' && o.periapsis > 180_000 && o.apoapsis !== null && o.apoapsis < 1e6],
    ],
  },
  { ...orbit, id: 'salvage', name: 'Dead reckoning', deadline: 4800,
    brief: 'Intercept the unpowered surveyor relic. Recover it within 10 m at ≤1 m/s. Return the extra 210 kg safely through the atmosphere.',
    rules: [
      ['Retrieve relic', r => r.frontier!.fleet.probes[0].status === 'recovered'],
      ['Land intact on Haven', r => r.flight.body === 'haven' && r.flight.status === 'landed'],
    ],
  },
  { ...orbit, id: 'constellation', name: 'Three beacons', design: 'tender', deadline: 140_000,
    brief: 'Deploy three relays into stable Haven orbits. Phase them until every pair is separated by at least 90° as seen from the planet. Use different periods.',
    rules: [
      ['Deploy three active relay probes', r => r.frontier!.fleet.probes.filter(p => p.kind === 'relay' && p.status === 'orbiting').length >= 3],
      ['Three bound relays ≥90° apart', separatedRelays],
    ],
  },
  { ...orbit, id: 'farside', name: 'Beyond the limb', design: 'tender', start: '90 km Lune orbit', deadline: 36_000,
    brief: 'Transmit a scan from the hidden side of Lune. Deploy a relay and adjust its orbit to bridge the occultation.',
    rules: [
      ['Place a relay in Lune orbit', r => r.frontier!.fleet.probes.some(p => p.kind === 'relay' && p.status === 'orbiting' && p.body === 'lune')],
      ['Downlink via relay with Haven below the horizon', r => r.frontier!.relayed],
    ],
  },
  { ...orbit, id: 'highlands', name: 'Ridge camp', start: '12 km above Lune', deadline: 2400,
    brief: 'Land near Ridge Camp. Use terrain-relative altitude and account for slope and surface rotation, then take a surface scan and downlink it.',
    site: { name: 'Ridge Camp', body: 'lune', lat: 0, lon: -105, radius: 3500 },
    rules: [
      ['Land within 3.5 km of Ridge Camp', r => r.frontier!.landedOnSite],
      ['Send surface science', r => r.frontier!.power.downlinked.some(tag => tag.startsWith('lune:surface:'))],
    ],
  },
  { ...orbit, id: 'aeronaut', name: 'Return corridor', deadline: 6500,
    brief: 'Return to Haven with undamaged control surfaces. Use atmospheric lift to shape the entry. Slow to parachute speed and recover intact.',
    rules: [
      ['Use lift above Mach 2 in the atmosphere', r => r.frontier!.lifted],
      ['Land intact on Haven', r => r.flight.status === 'landed' && r.flight.body === 'haven'],
    ],
  },
  { ...orbit, id: 'procurement', name: 'Small launch tender', start: 'Haven launchpad', design: 'pathfinder', budget: 38_000, deadline: 2400,
    brief: 'Build within 38,000 credits. Deliver a surveyor to a stable 100–300 km orbit with at least 80° inclination. Stay below the vehicle cost ceiling.',
    rules: [
      ['Reach space', r => r.flight.maxAltitude > 80_000],
      ['Release surveyor into polar orbit', r => r.frontier!.fleet.probes.some(p => {
        if (p.kind !== 'surveyor' || p.status !== 'orbiting' || p.body !== 'haven') return false
        const o = elements(p, bodies.haven)
        return o.periapsis >= 100_000 && (o.apoapsis ?? Infinity) <= 300_000 && Math.abs(o.inclination - 90) <= 10
      })],
    ],
  },
]
