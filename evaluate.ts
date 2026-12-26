import { isDeepStrictEqual } from 'node:util'
import { resolve } from 'node:path'
import { Ledger } from './ledger.ts'
import { execute, idSchema } from './sim/commands.ts'
import { catalog, start } from './sim/missions.ts'

const db = new Ledger()
const id = process.argv[2]
if (id === '--help') {
  console.log(`Farpoint mission evaluation · Node 24+
  npm start                                      Open the browser URL printed by the server
  node evaluate.ts config                        Print sandbox MCP client configuration
  node evaluate.ts new SCENARIO [SEED] [ATTEMPTS] [PREVIEWS] [--frontier]
                                                 Reserve a stock unassisted trial (defaults: 0, 40, 5)
                                                 Frontier adds terrain, weather, power, radio, science and fleet operations
  node evaluate.ts compare ID ID [...]           Compare independent trials or flights as JSON
  node evaluate.ts config TRIAL_ID [ACTOR]       Print a restricted client entry per team member
  node evaluate.ts                               List recent flights
  node evaluate.ts ID                            Replay and compare every revision, then report score
  node benchmark.ts --help                       Run matched blind trials across pilots and teams

Share one FARPOINT_DB file for cockpit, MCP and CLI (default .farpoint/flights.db).
For trials give the model only the restricted MCP connection. Each fly batch costs one
attempt, even if rejected by the simulator. Previews also spend one preview credit.
Read the handbook via mission_catalog section manual. Watch live at /?watch=ID.

${catalog.scenarios.map(c => c.id.padEnd(14) + (c.program ? '[Program] ' : c.frontier ? '[Frontier] ' : '') + c.brief).join('\n')}`)
} else if (id === 'config') {
  const [, , , trial, actor = 'pilot'] = process.argv
  if (trial && !db.trial(trial)) throw new Error('Expected a trial id from evaluate.ts new')
  const env = { FARPOINT_ACTOR: actor, FARPOINT_TRIAL: trial,
    FARPOINT_DB: process.env.FARPOINT_DB ? resolve(process.env.FARPOINT_DB) : undefined }
  console.log(JSON.stringify({ mcpServers: { farpoint: {
    command: process.execPath, args: [resolve(import.meta.dirname, 'mcp.ts')], env,
  } } }, null, 2))
} else if (id === 'new') {
  const flags = process.argv.slice(3)
  const [scenario = 'academy', seed = '0', attempts = '40', previews = scenario === 'darkstar' ? '0' : '5'] = flags.filter(x => x !== '--frontier')
  const valid = (arg: string, min: number, max: number) => Number.isInteger(+arg) && +arg >= min && +arg <= max
  if (!valid(seed, 0, 0xffffffff) || !valid(attempts, 1, 10_000) || !valid(previews, 0, +attempts)) {
    throw new Error('Usage: node evaluate.ts new SCENARIO [SEED] [ATTEMPTS 1-10000] [PREVIEWS 0-ATTEMPTS]')
  }
  const flight = db.reserve(scenario, +seed, +attempts, +previews, flags.includes('--frontier'))
  console.log(JSON.stringify(db.report(flight), null, 2))
} else if (id === 'compare') {
  const ids = [...new Set(process.argv.slice(3))]
  if (ids.length < 2) throw new Error('Supply at least two distinct flight ids')
  const runs = ids.map(key => {
    const r = db.report(idSchema.parse(key))
    const sum = (metric: string) => r.tools.reduce((total, t) => total + Number(t[metric]), 0)
    return { id: key, scenario: r.mission.id, seed: r.seed, assists: r.assists, trial: r.trial, parent: r.initial?.parent,
      score: r.score, outcome: r.outcome, seconds: r.seconds, deltaVSpent: r.deltaVSpent, batches: r.revision,
      frontier: r.frontier, actors: r.participants.length, requests: sum('requests'), errors: sum('errors'), responseBytes: sum('responseBytes') }
  })
  console.log(JSON.stringify({ runs }, null, 2))
} else if (!id) {
  console.log(JSON.stringify(db.list(), null, 2))
} else {
  idSchema.parse(id)
  const report = db.report(id)
  const parent = report.initial?.parent
  const original = db.get(id,0)
  const replay = typeof parent === 'string'
    ? { ...db.get(parent, Number(report.initial!.parent_revision)), id, revision: 0 }
    : start(id, report.mission.id, original.flight.design, report.assists, report.seed, !!report.frontier,
      original.universe?.others.map(s=>s.flight.design))
  // JSON normalization treats -0 like 0, exactly as persistence does between commands.
  let state = JSON.parse(JSON.stringify(replay)) as typeof replay
  for (const row of db.db.prepare('SELECT revision,actions,state FROM flights WHERE id=? AND revision<=? ORDER BY revision').iterate(id, report.revision)) {
    if (row.revision !== 0) {
      execute(state, JSON.parse(row.actions as string))
      state.revision++
      state = JSON.parse(JSON.stringify(state))
    }
    if (!isDeepStrictEqual(state, JSON.parse(row.state as string))) throw new Error(`Replay diverged at revision ${row.revision}`)
  }
  console.log(JSON.stringify({ ...report, replay: 'matched' }, null, 2))
}
db.db.close()
