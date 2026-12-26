import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { z } from 'zod'
import { Ledger } from '../../ledger.ts'
import { Rejection } from '../model.ts'
import { name, roles, type Role, type World } from './core.ts'
import { operatorProjection, projection, readTool } from './engine.ts'
import { CampaignStore } from './store.ts'
import { truthReleased } from './study.ts'
import { defaultAccess } from './world.ts'

const perspective = z.enum([...roles, 'operator'])
const index = z.string().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative())
const seconds = z.string().regex(/^\d+(?:\.\d+)?$/).transform(Number).pipe(z.number().nonnegative())
const plan = z.strictObject({ revision: index, plan: name, version: index })
const boundary = z.union([z.strictObject({ revision: index.optional() }), z.strictObject({ at: seconds }), plan])
const journal = z.strictObject({
  revision: index, cursor: z.string().max(4096).optional(), asset: name.optional(),
  actor: z.string().min(1).max(128).optional(), tag: z.string().min(1).max(128).optional(),
  from: seconds.optional(), to: seconds.optional(), receipt: index.optional(),
})
const shipment = z.strictObject({ revision: index, shipment: name, offset: index.optional() })

// The clock only selects committed evidence. Never run the simulator to interpolate
// a date; ties belong to the last decision made at that instant.
function select(store: CampaignStore, id: string, role: Role | 'operator', query: z.output<typeof boundary>): World {
  if ('plan' in query) {
    // A version link relocates the ENTIRE view to the first commit carrying
    // that intent, including when several revisions have the same clock time.
    const { revision, ...version } = query
    const lookup = (w: World) => readTool(w, defaultAccess(w, role === 'operator' ? w.options.roles?.[0] : role), 'query_dependencies', version)
    lookup(store.get(id, revision))
    let low = 0, high = revision
    while (low < high) {
      const mid = Math.floor((low + high) / 2)
      try {
        lookup(store.get(id, mid))
        high = mid
      } catch (err) {
        if (!(err instanceof Rejection) || err.code !== 'PLAN') throw err
        low = mid + 1
      }
    }
    return store.get(id, high)
  }
  if (!('at' in query)) return store.get(id, query.revision)
  const head = store.get(id)
  if (head.now <= query.at) return head
  let low = 0, high = head.revision
  while (low + 1 < high) {
    const mid = Math.floor((low + high) / 2)
    if (store.get(id, mid).now <= query.at) low = mid
    else high = mid
  }
  return store.get(id, low)
}

function review(store: CampaignStore, id: string, role: Role | 'operator', route: string, params: URLSearchParams) {
  const query = Object.fromEntries(params)
  if (Object.keys(query).length !== params.size) throw new Error('Duplicate parameter')
  if (route === 'view') {
    const w = select(store, id, role, boundary.parse(query))
    if (role === 'operator') return { ...operatorProjection(w), perspective: role }
    const who = defaultAccess(w, role)
    return { ...projection(w, who), perspective: role, actor: who.actor }
  }
  if (route === 'journal') {
    const { receipt, ...opts } = journal.parse(query)
    const w = store.get(id, opts.revision)
    const who = role === 'operator' ? null : defaultAccess(w, role)
    if (receipt === undefined) return store.history(id, who, { ...opts, reverse: true, limit: 60 })
    // Operator history interleaves two independent sequences. A citation always
    // means a ground receipt, never the private event with the same number.
    if (opts.cursor || receipt < 1) throw new Error('Invalid receipt')
    let cursor: string | undefined
    do {
      const page = store.history(id, who, { ...opts, after: receipt - 1, cursor, limit: who ? 1 : 60 })
      const e = page.events.find(event => !event.private)
      cursor = page.next
      if (e || !cursor) return { revision: w.revision, time: w.now, events: e?.seq === receipt ? [e] : [], more: false }
    } while (cursor)
  }
  // The two drill-downs are ground records, even during truth review. As with
  // the main projection, never dispatch an arbitrary browser-supplied tool.
  const { revision, ...args } = (route === 'shipment' ? shipment : plan).parse(query)
  const w = store.get(id, revision)
  const who = defaultAccess(w, role === 'operator' ? w.options.roles?.[0] : role)
  const record = route === 'shipment' ? readTool(w, who, 'query_transport', args)
    : readTool(w, who, 'query_dependencies', { ...args, limit: 32 })
  return { revision, time: w.now, record }
}

/** Fixed entry points only. Never serve the source tree, a manifest or source maps. */
export async function reviewServer(profile: 'endurance' | 'expedition', privateURL: boolean,
    allowed: () => boolean, respond: (route: string, params: URLSearchParams) => unknown, operatorUI = false) {
  const web = resolve(import.meta.dirname, '../../web')
  const [bundle, html, css, extra] = await Promise.all([
    build({ entryPoints: [resolve(web, `${profile}.ts`)], bundle: true, minify: true, format: 'esm', target: 'es2022', write: false,
      define: { OPERATOR_UI: String(operatorUI) } }),
    readFile(resolve(web, `${profile}.html`)), readFile(resolve(web, 'endurance.css')),
    profile === 'expedition' ? readFile(resolve(web, 'expedition.css')) : undefined,
  ])
  const files = new Map<string, [string, Uint8Array]>([
    ['', ['text/html', html]], [`${profile}.css`, ['text/css', extra ? Buffer.concat([css, extra]) : css]],
    [`${profile}.js`, ['text/javascript', bundle.outputFiles[0].contents]],
  ])
  const base = privateURL ? `/${randomBytes(24).toString('base64url')}/` : '/'
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    const deny = (code: number) => { res.writeHead(code, { 'Content-Type': 'text/plain' }); res.end('Review unavailable') }
    const { host, origin } = req.headers, site = req.headers['sec-fetch-site']
    const port = req.socket.localPort
    if ((host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) ||
        (origin && origin !== `http://${host}`) || (site && site !== 'none' && site !== 'same-origin')) return deny(403)
    if (req.method !== 'GET') return deny(405)
    if (!req.url?.startsWith(base) || req.url.startsWith('//')) return deny(403)
    try {
      const url = new URL(req.url, `http://${host}`)
      if (url.host !== host || !url.pathname.startsWith(base)) return deny(403)
      if (!allowed()) return deny(403)
      const route = url.pathname.slice(base.length), file = files.get(route)
      if (file && !url.search) {
        res.writeHead(200, { 'Content-Type': `${file[0]}; charset=utf-8` })
        res.end(file[1]); return
      }
      const data = JSON.stringify(respond(route, url.searchParams))
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(data)
    } catch {
      // Bad scope, cursor, revision or sealed record: no world details on the wire.
      deny(403)
    }
  })
  return { server, base }
}

/** One immutable assignment per listener. Operator links are private to that launch. */
export async function observer(store: CampaignStore, id: string, role: Role | 'operator') {
  perspective.parse(role)
  return reviewServer('endurance', role === 'operator', () => role !== 'operator' || truthReleased(store.db, id), (route, params) => {
    if (!['view', 'journal', 'shipment', 'plan'].includes(route)) throw new Error('Unknown route')
    return review(store, id, role, route, params)
  })
}

if (import.meta.main) {
  const [id, value, port = '4190', ...rest] = process.argv.slice(2)
  const role = perspective.safeParse(value), listen = index.safeParse(port)
  if (!id || !role.success || !listen.success || !listen.data || listen.data > 65535 || rest.length) {
    console.error('Usage: node ops/endurance/observer.ts ID ROLE [port]'); process.exit(1)
  }
  const store = new CampaignStore(new Ledger())
  store.db.exec('PRAGMA query_only=ON')
  const { server, base } = await observer(store, id, role.data)
  server.listen(listen.data, '127.0.0.1', () => {
    console.log(`Farpoint · ${role.data} · read only: http://127.0.0.1:${listen.data}${base}`)
  })
}
