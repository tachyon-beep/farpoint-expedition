import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { z } from 'zod'
import { execute, type flySchema, type newSchema } from './sim/commands.ts'
import { start, view, type Run } from './sim/missions.ts'
import type { Action, View } from './sim/types.ts'

export class Conflict extends Error {}

interface Entry {
  revision: number; t: number; actor: string; actions: string; altitude: number; speed: number
}

export class Ledger {
  db: DatabaseSync
  constructor(file = process.env.FARPOINT_DB ?? resolve(import.meta.dirname, '.farpoint/flights.db')) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    this.db = new DatabaseSync(file)
    this.db.exec(`
      PRAGMA busy_timeout=5000;
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS flights (
        id TEXT NOT NULL, revision INTEGER NOT NULL, state TEXT NOT NULL,
        actor TEXT NOT NULL, actions TEXT NOT NULL, t REAL NOT NULL, altitude REAL NOT NULL,
        speed REAL NOT NULL, name TEXT NOT NULL, outcome TEXT NOT NULL, score INTEGER NOT NULL,
        parent TEXT, parent_revision INTEGER, PRIMARY KEY(id, revision)
      );
      CREATE TABLE IF NOT EXISTS requests (
        id TEXT, revision INTEGER, actor TEXT NOT NULL, tool TEXT NOT NULL, detail TEXT,
        ms REAL NOT NULL, bytes INTEGER NOT NULL, error TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS requests_by_run ON requests(id);
      CREATE TABLE IF NOT EXISTS handoffs (
        seq INTEGER PRIMARY KEY, id TEXT NOT NULL, revision INTEGER NOT NULL,
        actor TEXT NOT NULL, message TEXT NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS handoffs_by_run ON handoffs(id, seq);
      CREATE TABLE IF NOT EXISTS trials (
        id TEXT PRIMARY KEY, attempts INTEGER NOT NULL, previews INTEGER NOT NULL,
        attemptsLeft INTEGER NOT NULL, previewsLeft INTEGER NOT NULL
      );
    `)
  }

  get(id: string, revision?: number): Run {
    const row = this.db.prepare(`SELECT state FROM flights WHERE id=? AND (? IS NULL OR revision=?) ORDER BY revision DESC LIMIT 1`)
      .get(id, revision ?? null, revision ?? null)
    if (!row) throw new Error('Unknown flight or revision')
    return JSON.parse(row.state as string)
  }

  list(limit = 200) {
    return this.db.prepare(`SELECT f.id,f.name,f.revision,f.outcome,f.score,f.t,f.actor,initial.parent,initial.parent_revision
      FROM flights f JOIN flights initial ON initial.id=f.id AND initial.revision=0
      WHERE f.revision=(SELECT max(revision) FROM flights WHERE id=f.id) ORDER BY f.rowid DESC LIMIT ?`).all(limit)
  }

  log(id: string, limit = 200, before = Number.MAX_SAFE_INTEGER) {
    const rows = this.db.prepare(`SELECT revision,t,actor,actions,altitude,speed FROM flights WHERE id=? AND revision<? ORDER BY revision DESC LIMIT ?`)
      .all(id, before, limit) as unknown as Entry[]
    return rows.reverse().map(row => ({ ...row, actions: JSON.parse(row.actions) as Action[] }))
  }

  private save(run: Run, actor: string, actions: Action[], parent?: Run) {
    const v = view(run)
    const state = JSON.stringify(run, (key, value) => {
      if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(`Invalid simulation value: ${key}`)
      return value
    })
    // Unique (flight, revision) is a cross-process compare-and-swap, with no lock during propagation.
    const result = this.db.prepare(`INSERT INTO flights
      (id, revision, state, actor, actions, t, altitude, speed, name, outcome, score, parent, parent_revision)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id,revision) DO NOTHING`)
      .run(run.id, run.revision, state, actor, JSON.stringify(actions), run.flight.t, v.telemetry.altitude,
        v.telemetry.speed, v.mission.name, v.outcome, v.score, parent?.id ?? null, parent?.revision ?? null)
    if (!result.changes) throw new Conflict('Revision conflict. Read telemetry and replan.')
    return v
  }

  create(args: z.infer<typeof newSchema>, actor: string) {
    const run = start(randomBytes(8).toString('hex'), args.scenario, args.design, args.assists, args.seed, args.frontier, args.payloads)
    return this.save(run, actor, [])
  }

  trial(id: string) {
    return this.db.prepare('SELECT * FROM trials WHERE id=?').get(id)
  }

  reserve(scenario: string, seed: number, attempts: number, previews: number, frontier = false) {
    if (scenario === 'darkstar' && previews) throw new Error('Blind trials require zero previews')
    // A single reservation may also belong to a larger benchmark publication.
    this.db.exec('SAVEPOINT reserve_trial')
    try {
      const { id } = this.create({ scenario, seed, assists: false, frontier }, 'evaluator')
      this.db.prepare('INSERT INTO trials VALUES (?,?,?,?,?)').run(id, attempts, previews, attempts, previews)
      this.db.exec('RELEASE reserve_trial')
      return id
    } catch (error) {
      this.db.exec('ROLLBACK TO reserve_trial; RELEASE reserve_trial')
      throw error
    }
  }

  fork(id: string, revision: number, actor: string) {
    if (this.trial(id)) throw new Error('Evaluation trials cannot be forked')
    const parent = this.get(id, revision)
    return this.save({ ...parent, id: randomBytes(8).toString('hex'), revision: 0 }, actor, [], parent)
  }

  fly(args: z.infer<typeof flySchema>, actor: string, trialId?: string): View {
    const run = this.get(args.id)
    if (args.revision !== run.revision) throw new Conflict(`Revision conflict. Current revision ${run.revision}; read telemetry and replan.`)
    if (this.trial(args.id)) {
      if (trialId !== args.id) throw new Error('Read-only trial. Use the assigned MCP process to fly.')
      if (run.radio && !run.milestones.includes(false)) throw new Error('Evaluation complete')
      const previews = args.preview ? 1 : 0
      const reserved = this.db.prepare(`UPDATE trials SET attemptsLeft=attemptsLeft-1, previewsLeft=previewsLeft-?
        WHERE id=? AND attemptsLeft>0 AND previewsLeft>=?`).run(previews, args.id, previews)
      if (!reserved.changes) throw new Error('Trial flight or preview budget exhausted. Check evaluate.')
    }
    const count = execute(run, args.actions)
    if (args.preview) return view(run)
    run.revision++
    // Never attribute unexecuted suffixes to a pilot after a guard or crash.
    return this.save(run, actor, count === args.actions.length ? args.actions : args.actions.slice(0, count))
  }

  handoff(id: string, revision: number, actor: string, message: string, trialId?: string) {
    if (trialId !== id && this.trial(id)) throw new Error('Read-only trial. Use the assigned MCP process to leave a handoff.')
    const result = this.db.prepare(`INSERT INTO handoffs(id,revision,actor,message)
      SELECT ?,?,?,? WHERE (SELECT max(revision) FROM flights WHERE id=?)=?`).run(id, revision, actor, message, id, revision)
    if (!result.changes) throw new Conflict('Handoff requires the current revision. Observe and review your plan.')
    return { seq: Number(result.lastInsertRowid), revision, actor }
  }

  notes(id: string, limit = 10) {
    const rows = this.db.prepare(`SELECT seq,revision,actor,message,created FROM handoffs WHERE id=? ORDER BY seq DESC LIMIT ?`).all(id, limit)
    return rows.reverse()
  }

  record(actor: string, tool: string, request: { id?: string; revision?: number }, ms: number, bytes: number, error?: string) {
    this.db.prepare('INSERT INTO requests(id,revision,actor,tool,detail,ms,bytes,error) VALUES(?,?,?,?,?,?,?,?)')
      .run(request.id ?? null, request.revision ?? null, actor, tool, JSON.stringify(request), ms, bytes, error ?? null)
  }

  report(id: string) {
    const run = this.get(id)
    const v = view(run)
    const initial = this.db.prepare('SELECT parent,parent_revision,actor FROM flights WHERE id=? AND revision=0').get(id)
    const participants = this.db.prepare(`SELECT actor,count(*) AS batches,sum(json_array_length(actions)) AS actions,
      sum((SELECT count(*) FROM json_each(actions) WHERE json_extract(value,'$.op') IN ('ascent','land','circularize'))) AS guided
      FROM flights WHERE id=? AND revision>0 GROUP BY actor`).all(id)
    const milestones = this.db.prepare(`SELECT f.revision, f.actor, f.t AS bySecond, m.key AS goal
      FROM flights f, json_each(f.state, '$.milestones') m WHERE f.id=? AND m.value=1
      AND NOT EXISTS (SELECT 1 FROM flights before WHERE before.id=f.id AND before.revision=f.revision-1
        AND json_extract(before.state, '$.milestones['||m.key||']')=1)
      ORDER BY f.revision, m.key`).all(id)
    const x = v.frontier
    const tools = this.db.prepare(`SELECT actor,tool,count(*) AS requests,count(error) AS errors,
      round(sum(ms),2) AS elapsedMs,sum(bytes) AS responseBytes FROM requests WHERE id=? GROUP BY actor,tool`).all(id)
    return {
      id, revision: run.revision, initial, trial: this.trial(id), seed: run.seed, assists: run.assists, vehicle: run.flight.design,
      mission: v.mission, outcome: v.outcome, score: v.score, status: run.flight.status, body: run.flight.body,
      seconds: run.flight.t, deltaVSpent: run.flight.expended + (run.universe?.others.reduce((spent,s)=>spent+s.flight.expended,0) ?? 0), deltaVRemaining: v.telemetry.deltaV,
      universe: v.universe, radio: run.radio,
      peakG: run.flight.peakG, peakHeat: run.flight.peakHeat, peakQ: run.flight.peakQ, participants, tools, milestones,
      handoffs: this.db.prepare('SELECT actor, count(*) AS notes FROM handoffs WHERE id=? GROUP BY actor').all(id),
      frontier: x && { cost: x.cost, budget: x.budget, deadline: x.deadline, failure: x.failure, damaged: run.flight.env!.damaged,
        peakMach: run.flight.env!.maxMach, eclipseSeconds: x.power.eclipseSeconds, brownouts: x.power.brownouts, charge: x.power.charge,
        science: x.power.science, surveys: x.power.records.length, downlinked: x.power.downlinked.length, arrays: x.power.arrays,
        deployed: x.fleet.deployed, transferred: x.fleet.transferred, recovered: x.fleet.probes.filter(p => p.status === 'recovered').length,
        lost: x.fleet.probes.filter(p => p.status === 'lost').length },
    }
  }
}
