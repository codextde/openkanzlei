import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createApp } from './app.ts'
import { Db } from './db.ts'
import { startJobs } from './jobs.ts'
import { modules } from './modules/index.ts'

const dir = process.env.DATA_DIR ?? './data'
const port = Number(process.env.PORT ?? 4100)
const webDir = process.env.WEB_DIR ?? join(import.meta.dir, '../../dist')

process.umask(0o077)
const db = new Db(dir)
const trustProxy = process.env.TRUST_PROXY === '1'
const secure = (req: Request) => process.env.HTTPS === '1' || (trustProxy && req.headers.get('x-forwarded-proto')?.split(',').at(-1)?.trim() === 'https')
const app = createApp({ db, modules, webDir: existsSync(webDir) ? webDir : undefined, secure })
startJobs(db, modules)

const server = Bun.serve({
  port,
  hostname: process.env.HOST ?? '127.0.0.1',
  maxRequestBodySize: 64 * 1024 * 1024,
  idleTimeout: 120,
  fetch: (req, srv) => app(req, (trustProxy && req.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim()) || srv.requestIP(req)?.address || ''),
})
console.log(`OpenKanzlei läuft auf ${server.url} (Daten: ${dir})`)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void server.stop().then(() => {
      db.close()
      process.exit(0)
    })
  })
}
