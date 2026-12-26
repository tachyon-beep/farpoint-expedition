import type { DatabaseSync } from 'node:sqlite'
import type { Data } from '../endurance/core.ts'

// Read-only guards must also work against older databases, without adding tables.
function exists(db:DatabaseSync,name:string){
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name)
}
export function truthReleased(db:DatabaseSync,id:string){
  return !exists(db,'expedition_assignments')||!db.prepare(`SELECT 1 FROM expedition_assignments a
    LEFT JOIN expedition_studies s USING(study,split) WHERE a.id=? AND a.split='holdout' AND s.final IS NULL`).get(id)
}
export function matched(db:DatabaseSync,id:string){
  if(!exists(db,'expedition_assignments'))return []
  // Only the immutable released snapshot contains verdicts; don't infer them
  // from the current clock or silently drop a draw with no physical record.
  return db.prepare(`SELECT r.value ->> 'id' AS id, r.value ->> 'strategy' AS arm, r.value ->> 'status' AS status,
    r.value -> 'violations' AS violations, json_type(r.value,'$.report')='object' AS available
    FROM expedition_assignments a JOIN expedition_studies s USING(study,split), json_each(s.final,'$.runs') r
    WHERE a.id=? AND s.final IS NOT NULL AND (r.value ->> 'index')=a.unit ORDER BY arm`).all(id).map(row=>({
      id:String(row.id),arm:String(row.arm),status:String(row.status),available:!!row.available,
      violations:JSON.parse(String(row.violations)) as string[],
    }))
}
export interface Diagnostic {
  label:string;revision:number;time:number;role:string;actor:string;verdict:'admissible'|'rejected'|'inconclusive'
  decisions:Data[];effects:Data;charges:number
}
export function diagnostics(db:DatabaseSync,id:string):Diagnostic[]{
  if(!exists(db,'expedition_diagnostics')||!truthReleased(db,id))return []
  return db.prepare('SELECT body FROM expedition_diagnostics WHERE id=? ORDER BY rowid').all(id).map(row=>JSON.parse(String(row.body)))
}
