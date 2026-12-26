import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage } from 'node:http'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { z } from 'zod'
import { Conflict, Ledger } from './ledger.ts'
import { flySchema, forkSchema, idSchema, newSchema, revisionSchema } from './sim/commands.ts'
import { catalog, view } from './sim/missions.ts'
import { bodyPlan } from './sim/planning.ts'
import { rendezvousPlan } from './sim/prediction.ts'
import { intercept } from './sim/intercept.ts'

const web = resolve(import.meta.dirname, 'web')
const [bundle, html, css, program, yard] = await Promise.all([
  build({ entryPoints: [resolve(web, 'app.ts')], bundle: true, minify: true, format: 'esm', target: 'es2022', write: false }),
  readFile(resolve(web, 'index.html')), readFile(resolve(web, 'style.css')),
  readFile(resolve(web, 'program.css')), readFile(resolve(web, 'yard.css')),
])
const files: Record<string, [string, Uint8Array]> = {
  '/': ['text/html', html],
  '/style.css': ['text/css', css],
  '/program.css': ['text/css', program],
  '/yard.css': ['text/css', yard],
  '/app.js': ['text/javascript', bundle.outputFiles[0].contents],
}
const db = new Ledger()
const port = Number(process.env.PORT ?? 4173)

async function payload(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new Error('Send JSON')
  let data = ''
  req.setEncoding('utf8')
  for await (const chunk of req) {
    data += chunk
    if (data.length > 64 * 1024) throw new Error('Command payload too large')
  }
  return JSON.parse(data)
}

async function api(req: IncomingMessage, url: URL) {
  const params = url.searchParams
  switch (`${req.method} ${url.pathname}`) {
    case 'GET /api/catalog': return catalog
    case 'GET /api/runs': return { runs: db.list() }
    case 'GET /api/view': {
      const id = idSchema.parse(params.get('id'))
      const run = db.get(id, params.has('revision') ? revisionSchema.parse(Number(params.get('revision'))) : undefined)
      return { ...view(run), trial: db.trial(id) }
    }
    case 'GET /api/log': {
      const id = idSchema.parse(params.get('id'))
      return { entries: db.log(id), notes: db.notes(id, 50) }
    }
    case 'GET /api/report': return db.report(idSchema.parse(params.get('id')))
    case 'POST /api/new': return db.create(newSchema.parse(await payload(req)), 'cockpit')
    case 'POST /api/fly': return db.fly(flySchema.parse(await payload(req)), 'cockpit')
    case 'POST /api/rendezvous': {
      const args = forkSchema.extend({ seconds: z.number().min(20).max(350).optional() }).parse(await payload(req))
      if (db.trial(args.id)) throw new Error('Planning disabled during evaluation')
      const run = db.get(args.id)
      if (run.revision !== args.revision) throw new Conflict('Flight changed; reload before planning.')
      return run.universe?.target && !args.seconds ? intercept(run) : rendezvousPlan(run, args.seconds)
    }
    case 'POST /api/transfer': {
      const args = forkSchema.extend({ target: z.string().max(40), periapsis: z.number().min(0) }).parse(await payload(req))
      if (db.trial(args.id)) throw new Error('Planning disabled during evaluation')
      const run = db.get(args.id)
      if (run.revision !== args.revision) throw new Conflict('Flight changed; reload before planning.')
      const plan = bodyPlan(run, args.target, args.periapsis)
      if (!plan.suggestion) throw new Error(plan.lead === null ? 'Not enough active stage delta-v' : 'No encounter found. Adjust the parking orbit or target.')
      return plan.suggestion
    }
    case 'POST /api/fork': {
      const args = forkSchema.parse(await payload(req))
      return db.fork(args.id, args.revision, 'cockpit')
    }
  }
}

createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  const host = req.headers.host
  if (!host || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) || (req.headers.origin && req.headers.origin !== `http://${host}`)) {
    res.writeHead(403).end()
    return
  }
  try {
    const url = new URL(req.url!, `http://${host}`)
    const file = files[url.pathname]
    if (req.method === 'GET' && file) {
      res.writeHead(200, { 'Content-Type': file[0] + '; charset=utf-8' }).end(file[1])
      return
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    const result = await api(req, url)
    if (!result) res.writeHead(404).end(JSON.stringify({ error: 'Unknown endpoint' }))
    else res.end(JSON.stringify(result))
  } catch (err) {
    res.writeHead(err instanceof Conflict ? 409 : 400).end(JSON.stringify({
      error: err instanceof z.ZodError ? z.prettifyError(err) : (err as Error).message,
    }))
  }
}).listen(port, '127.0.0.1', () => console.log(`Farpoint listening on http://127.0.0.1:${port}`))
