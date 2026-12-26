import type { Ledger } from '../../ledger.ts'
import { fail, type Data } from '../endurance/core.ts'
import { CampaignStore, ProfileStore } from '../endurance/store.ts'
import { optionsSchemaX, versions, type Options } from './core.ts'
import { sealSystem } from '../../sim/system.ts'
import { profile } from './bridge.ts'
import { truthReleased } from './release.ts'
import { fingerprint } from './system.ts'

export class ExpeditionStore extends ProfileStore<Options> {
  readonly ledger:Ledger
  /** Only trusted assignment hosts and the study runner may inspect sealed state. */
  constructor(ledger:Ledger,internal=false) {
    super(ledger,{versions,options:optionsSchemaX,released:internal?undefined:truthReleased,
      create:(id,options)=>profile().create(id,options),
      restore(w){
        const s=w.x?.system
        if(s?.version!==versions.generator) fail('VERSION','Unsupported Expedition system revision')
        if(s.seed!==w.options.seed||s.fingerprint!==fingerprint(s)) fail('VERSION','Expedition system fingerprint mismatch')
        sealSystem(s)
      }})
    this.ledger=ledger
  }
  override create(options:Options) {
    if(process.env.FARPOINT_DISABLE_EXPEDITION==='1') fail('DISABLED','New Expedition assignments are disabled')
    return super.create(options)
  }
  // A failed draw has no world or checkpoint. Keep it in the denominator with
  // its original inputs and screening evidence, not as a replacement seed.
  recordFailure(options:Options,kind:'generation'|'unresolved',detail:Data):number {
    const input=JSON.stringify(optionsSchemaX.parse(options)),diagnostics=JSON.stringify(detail)
    this.db.exec(`CREATE TABLE IF NOT EXISTS expedition_failures(
      entry INTEGER PRIMARY KEY, versions TEXT NOT NULL, options TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL)`)
    return Number(this.db.prepare('INSERT INTO expedition_failures(versions,options,kind,detail) VALUES(?,?,?,?)')
      .run(JSON.stringify(versions),input,kind,diagnostics).lastInsertRowid)
  }
}

/** Resolve before discovery, without allocating a schema or inspecting physical state. */
export function resolveStore(ledger:Ledger,id:string,internal=false):CampaignStore|ExpeditionStore {
  const {db}=ledger
  const exists=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?")
  let store:CampaignStore|ExpeditionStore|undefined
  for(const table of ['endurance_worlds','expedition_worlds'] as const) {
    if(!exists.get(table)||!db.prepare(`SELECT 1 FROM ${table} WHERE id=?`).get(id)) continue
    if(store) fail('AMBIGUOUS_CAMPAIGN','Ambiguous campaign assignment')
    store=table==='endurance_worlds'?new CampaignStore(ledger):new ExpeditionStore(ledger,internal)
  }
  if(!store) fail('UNKNOWN_CAMPAIGN','Unknown campaign')
  // These namespaces share the request meter but are not campaign profiles.
  for(const table of ['flights','operations'] as const)
    if(exists.get(table)&&db.prepare(`SELECT 1 FROM ${table} WHERE id=?`).get(id)) fail('AMBIGUOUS_CAMPAIGN','Ambiguous campaign assignment')
  store.assertCompatible(id)
  return store
}
