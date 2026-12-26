import { createHmac, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { z } from 'zod'
import { DAY, fail, type Access, type Event, type World } from './core.ts'
import { catalog } from './custody-ledger.ts'
import { visibleEvent } from './engine.ts'

const index=z.int().nonnegative(), label=z.string().min(1).max(128)
const filters=z.strictObject({after:index.optional(),tag:label.optional(),asset:label.optional(),actor:label.optional(),
  from:z.number().nonnegative().optional(),to:z.number().nonnegative().optional(),reverse:z.boolean().optional()})
export const historySchema=filters.extend({revision:index.optional(),limit:z.int().min(1).max(100).optional(),cursor:z.string().max(4096).optional()})
export type HistoryOptions=z.infer<typeof historySchema>
interface Page {id:string;revision:number;time:number;events:Event[];more:boolean;next?:string}

export const historyTables=`
  CREATE TABLE IF NOT EXISTS endurance_events(
    id TEXT NOT NULL, ordinal INTEGER NOT NULL, revision INTEGER NOT NULL, private INTEGER NOT NULL,
    seq INTEGER NOT NULL, time REAL NOT NULL, tag TEXT NOT NULL, asset TEXT, actor TEXT,
    hour INTEGER, cadence REAL, previous REAL, event TEXT NOT NULL,
    PRIMARY KEY(id,ordinal), UNIQUE(id,private,seq));
  CREATE INDEX IF NOT EXISTS endurance_boundary ON endurance_events(id,revision,ordinal);
  CREATE INDEX IF NOT EXISTS endurance_asset ON endurance_events(id,asset,time,seq);
  CREATE INDEX IF NOT EXISTS endurance_actor ON endurance_events(id,actor,seq);
  CREATE INDEX IF NOT EXISTS endurance_kind ON endurance_events(id,tag,seq);
  CREATE INDEX IF NOT EXISTS endurance_samples ON endurance_events(id,asset,hour,seq) WHERE hour IS NOT NULL;
  CREATE INDEX IF NOT EXISTS endurance_previous ON endurance_events(id,asset,seq) WHERE hour IS NOT NULL;
  CREATE TABLE IF NOT EXISTS endurance_pins(id TEXT NOT NULL,seq INTEGER NOT NULL,revision INTEGER NOT NULL,PRIMARY KEY(id,seq));`

// Only SQL templates pass through here, never values from a request or a record.
// Endurance's existing schema (including every index name) stays byte-for-byte.
export function campaignSQL(versions:World['versions'],sql:string) {
  return versions.world==='endurance/1'?sql:sql.replaceAll('endurance_','expedition_')
}
function prepare(db:DatabaseSync,w:World,sql:string) {
  return db.prepare(campaignSQL(w.versions,sql))
}

// Archive evidence once, independently of the rolling participant projection. A late
// packet belongs to its measurement hour but only exists from its receipt revision.
export function appendEvents(db:DatabaseSync,w:World,encoded:string[],pinCount:number) {
  if(w.events.length) {
    const insert=prepare(db,w,'INSERT INTO endurance_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
    const previous=prepare(db,w,'SELECT event FROM endurance_events WHERE id=? AND asset=? AND hour IS NOT NULL ORDER BY seq DESC LIMIT 1')
    const last=new Map<string,number>()
    let ordinal=w.seq+w.privateSeq-w.events.length
    for(const [i,e] of w.events.entries()) {
      let hour:number|null=null,cadence:number|null=null,prev:number|null=null
      if(routine(e)) {
        hour=Math.floor(e.measuredAt/3600);cadence=w.assets[e.asset].cadence
        if(!last.has(e.asset)) {
          const r=previous.get(w.id,e.asset)
          if(r) last.set(e.asset,JSON.parse(String(r.event)).measuredAt)
        }
        prev=last.get(e.asset)??null;last.set(e.asset,e.measuredAt)
      }
      const key=e.tag==='intent'?e.data.id:e.data.order
      const order=typeof key==='string'&&/^o\d+$/.test(key)?w.orders[Number(key.slice(1))-1]:undefined
      const author=e.data.author??e.data.actor??order?.auth.actor??e.actor
      const asset=e.asset??order?.asset??e.data.asset
      insert.run(w.id,++ordinal,w.revision,+!!e.private,e.seq,e.time,e.tag,typeof asset==='string'?asset:null,typeof author==='string'?author:null,hour,cadence,prev,encoded[i])
    }
  }
  if(w.pinned.length>pinCount) {
    const pin=prepare(db,w,'INSERT OR IGNORE INTO endurance_pins VALUES(?,?,?)')
    for(let i=pinCount;i<w.pinned.length;i++) pin.run(w.id,w.pinned[i],w.revision)
  }
}

function routine(e:Event):e is Event & {asset:string;measuredAt:number} {
  return !e.private&&!e.actor&&!e.role&&e.tag==='telemetry'&&e.asset!==undefined&&e.measuredAt!==undefined
}
const expired=(w:World)=>w.now-(w.options.retention??7*DAY)

// Validate supplied references even when some other actor already pinned them.
// Sensor facts generated in this transition may be pinned before the outbox drains.
export function checkEvidence(db:DatabaseSync,w:World,refs:unknown,automatic=false) {
  if(!Array.isArray(refs)||!refs.length) return
  const lookup=prepare(db,w,'SELECT event FROM endurance_events WHERE id=? AND private=0 AND seq=? AND revision<=?')
  for(const seq of refs) {
    if(!Number.isSafeInteger(seq)) fail('EVIDENCE','Unknown or unavailable team evidence')
    const row=lookup.get(w.id,seq,w.revision)
    const e:Event|undefined=row?JSON.parse(String(row.event)):w.events.find(e=>!e.private&&e.seq===seq)
    if(!e||e.actor||e.role) fail('EVIDENCE','Unknown or unavailable team evidence')
    if(!automatic&&routine(e)&&e.time<expired(w)&&!prepare(db,w,'SELECT 1 FROM endurance_pins WHERE id=? AND seq=? AND revision<=?').get(w.id,seq,w.revision))
      fail('EVIDENCE_EXPIRED','Raw telemetry expired; cite a retained measurement, not an aggregate')
  }
}

interface Channel {unit:string;count:number;first:number;last:number;min:number;minAt:number;max:number;maxAt:number}
const units:Record<string,string>={charge:'Wh',capacity:'Wh',fuel:'kg',mass:'kg',altitude:'m',speed:'m/s',r:'m',v:'m/s',
  condition:'fraction',inventory:'kg',free:'kg',floors:'kg',reserved:'kg',rates:'kg/day',dropped:'packets',thermal:'K'}
function aggregate(db:DatabaseSync,w:World,e:Event,hour:number,filter:HistoryOptions):Event {
  const rows=prepare(db,w,`SELECT event,previous,cadence FROM endurance_events e WHERE id=? AND asset=? AND hour=?
    AND revision<=? AND time<? AND time>=? AND seq>? AND seq<=?
    AND NOT EXISTS (SELECT 1 FROM endurance_pins p WHERE p.id=e.id AND p.seq=e.seq AND p.revision<=?)
    ORDER BY seq`).iterate(w.id,e.asset!,hour,w.revision,expired(w),filter.from??0,filter.after??0,e.seq,w.revision)
  const channels:Record<string,Channel>={}
  let count=0,first=Infinity,last=-Infinity,received=Infinity,gaps=0,firstGap:number|undefined,lastGap:number|undefined
  for(const row of rows) {
    const sample:Event=JSON.parse(String(row.event)),t=sample.measuredAt!
    first=Math.min(first,t);last=Math.max(last,t);received=Math.min(received,sample.time);count++
    if(row.previous!==null&&t-Number(row.previous)>Number(row.cadence)*1.5) {
      gaps++;firstGap??=Number(row.previous);lastGap=t
    }
    function include(key:string,value:unknown,unit:string) {
      if(typeof value!=='number') return
      const c=channels[key]??={unit,count:0,first:value,last:value,min:value,minAt:t,max:value,maxAt:t}
      c.count++;if(t===first) c.first=value;if(t===last) c.last=value
      if(value<c.min){c.min=value;c.minAt=t}
      if(value>c.max){c.max=value;c.maxAt=t}
    }
    for(const [key,unit] of Object.entries(units)) {
      const v=sample.data[key]
      if(v&&typeof v==='object') {
        for(const [field,value] of Object.entries(v)) {
          const resource=unit==='kg'||key==='rates'?catalog[field]?.unit:undefined
          include(`${key}.${field}`,value,resource?resource+(key==='rates'?'/day':''):unit)
        }
      } else include(key,v,unit)
    }
  }
  return {seq:e.seq,tag:'telemetry_summary',asset:e.asset,time:e.time,data:{kind:'aggregate',instrument:'telemetry',
    interval:[hour*3600,(hour+1)*3600],measurements:[first,last],receipts:[received,e.time],count,channels,
    quality:gaps||channels.dropped?.max?'incomplete':'observed',gaps,firstGap,lastGap}}
}

interface Boundary {revision:number;position:number;filter:z.infer<typeof filters>}
function signature(secret:string,id:string,who:Access|null,body:string) {
  return createHmac('sha256',secret).update(JSON.stringify([id,who?.actor,who?.role,who?.grant,body])).digest()
}
function unpack(secret:string,id:string,who:Access|null,token:string):Boundary {
  const [body,mac,...rest]=token.split('.'),actual=Buffer.from(mac??'','base64url'),expected=signature(secret,id,who,body)
  if(rest.length||actual.length!==expected.length||!timingSafeEqual(actual,expected)) fail('CURSOR','Invalid history cursor for this assignment')
  return JSON.parse(Buffer.from(body,'base64url').toString())
}

export function page(db:DatabaseSync,id:string,secret:string,who:Access|null,opts:HistoryOptions,load:(revision?:number)=>World):Page {
  const {cursor,revision,limit=20,...requested}=historySchema.parse(opts)
  const bound=cursor===undefined?undefined:unpack(secret,id,who,cursor)
  if(bound&&(revision!==undefined&&bound.revision!==revision||Object.entries(requested).some(([key,v])=>bound.filter[key as keyof Boundary['filter']]!==v)))
    fail('CURSOR','History cursor is bound to the original filters and revision')
  const filter=bound?.filter??requested,w=load(bound?.revision??revision)
  const pos=who?'seq':'ordinal',terms=['id=?','revision<=?'],args:SQLInputValue[]=[id,w.revision]
  if(who) terms.push('private=0')
  if(bound){terms.push(`${pos}${filter.reverse?'<':'>'}?`);args.push(bound.position)}
  if(filter.after!==undefined){terms.push('seq>?');args.push(filter.after)}
  if(filter.from!==undefined){terms.push('time>=?');args.push(filter.from)}
  if(filter.to!==undefined){terms.push('time<=?');args.push(filter.to)}
  if(filter.asset!==undefined){terms.push('asset=?');args.push(filter.asset)}
  if(filter.actor!==undefined) {
    // Review authors live in the immutable terms, not the archive's actor
    // column. Match before pagination, including on already written saves.
    terms.push(`(actor=? OR (tag='proposal' AND event ->> '$.data.proposer.actor'=?)
      OR (tag='review' AND event ->> '$.data.reviewer'=?))`)
    args.push(filter.actor,filter.actor,filter.actor)
  }
  if(filter.tag!==undefined){terms.push('tag=?');args.push(who&&filter.tag==='telemetry_summary'?'telemetry':filter.tag)}
  // Expired, unpinned packets are represented once per measurement hour. Keep
  // immutable originals for exact operator replay, not as pilot measurements.
  if(who) {
    const old=`e.hour IS NOT NULL AND e.time<? AND NOT EXISTS
      (SELECT 1 FROM endurance_pins p WHERE p.id=e.id AND p.seq=e.seq AND p.revision<=?)`
    if(filter.tag==='telemetry_summary'){terms.push(old);args.push(expired(w),w.revision)}
    terms.push(`(NOT (${old}) OR NOT EXISTS (SELECT 1 FROM endurance_events n
      WHERE n.id=e.id AND n.asset=e.asset AND n.hour=e.hour AND n.seq>e.seq AND n.revision<=? AND n.time<? AND n.time<=?
      AND NOT EXISTS (SELECT 1 FROM endurance_pins p WHERE p.id=n.id AND p.seq=n.seq AND p.revision<=?)))`)
    args.push(expired(w),w.revision,w.revision,expired(w),filter.to??w.now,w.revision)
  }
  const rows=prepare(db,w,`SELECT ${pos} AS position,event,hour FROM endurance_events e WHERE ${terms.join(' AND ')}
    ORDER BY ${pos} ${filter.reverse?'DESC':'ASC'}`).iterate(...args)
  const result:Page={id,revision:w.revision,time:w.now,events:[],more:false}
  let position=0
  for(const row of rows) {
    let e:Event=JSON.parse(String(row.event))
    if(who&&!visibleEvent(e,who.role,who.actor)) continue
    if(result.events.length===limit) {
      const body=Buffer.from(JSON.stringify({revision:w.revision,position,filter})).toString('base64url')
      result.more=true;result.next=`${body}.${signature(secret,id,who,body).toString('base64url')}`;break
    }
    if(who&&row.hour!==null&&e.time<expired(w)&&!w.pinned.includes(e.seq)) e=aggregate(db,w,e,Number(row.hour),filter)
    position=Number(row.position);result.events.push(e)
  }
  return result
}
