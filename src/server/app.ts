import { join, normalize } from 'node:path'
import { z } from 'zod'
import pkg from '../../package.json'
import { LedgerError } from '../core/ledger/types.ts'
import { allowed, getClient, loadUser, makeCtx } from './access.ts'
import type { Db } from './db.ts'
import { AppError, type Module, type Proc, type RouteCtx, type User } from './module.ts'
import { findSession, tokenUser } from './modules/system/auth.ts'
import { noteFile, noteScreen } from './modules/system/views.ts'
import { unreadable } from './rows.ts'

const cookieName = 'ok_session'
const maxBody = 60 * 1024 * 1024

export function migrate(db: Db, modules: Record<string, Module>): void {
  db.raw.run('CREATE TABLE IF NOT EXISTS migrations (module TEXT NOT NULL, step INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (module, step))')
  for (const [name, module] of Object.entries(modules)) {
    const done = db.value<number>('SELECT COUNT(*) FROM migrations WHERE module = ?', [name]) ?? 0
    for (const [step, sql] of (module.migrations ?? []).entries()) {
      if (step < done) continue
      db.tx(() => {
        db.raw.run(sql)
        db.run('INSERT INTO migrations VALUES (?, ?, ?)', [name, step, new Date().toISOString()])
      })
    }
  }
}

const reply = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data ?? null), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } })

/** A broken row is left out and named; what is worked out without it is still never saved, see refuseHalf(). */
const readsOnly = (proc: Proc) => proc.reads ?? proc.permission?.endsWith(':read') ?? false

function compile(pattern: string) {
  const [method, path] = pattern.split(' ') as [string, string]
  const names: string[] = []
  const regex = new RegExp(`^${path.replace(/:(\w+)/g, (_, n) => (names.push(n), '([^/]+)'))}$`)
  return { method, match: (pathname: string) => regex.exec(pathname)?.slice(1).reduce<Record<string, string>>((all, v, i) => ({ ...all, [names[i]!]: decodeURIComponent(v) }), {}) ?? null }
}

export interface AppOptions {
  db: Db
  modules: Record<string, Module>
  /** Folder of the built web app; without it only the API answers. */
  webDir?: string
  /** Whether the browser came over HTTPS; the proxy in front knows. */
  secure?: (req: Request) => boolean
}

export function createApp({ db, modules, webDir, secure = () => false }: AppOptions) {
  migrate(db, modules)
  for (const m of Object.values(modules)) m.ready?.(db)
  const routes = Object.values(modules).flatMap((m) => Object.entries(m.routes ?? {}).map(([pattern, run]) => ({ ...compile(pattern), pattern, run })))
  const publicRoutes = Object.values(modules).flatMap((m) => Object.entries(m.publicRoutes ?? {}).map(([pattern, run]) => ({ ...compile(pattern), run })))

  const heads = Object.values(modules).flatMap((m) => Object.entries(m.heads ?? {}).map(([path, run]) => ({ ...compile(`GET ${path}`), run })))

  const whoIs = (req: Request): { user: User | null; viaToken: boolean } => {
    const bearer = req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1]
    if (bearer) return { user: withLoad(tokenUser(db, bearer)), viaToken: true }
    const cookie = req.headers.get('cookie')?.match(new RegExp(`(?:^|; )${cookieName}=([^;]+)`))?.[1]
    const session = cookie ? findSession(db, cookie) : null
    const user = session && loadUser(db, session.userId)
    return { user: user && { ...user, sessionId: session.id }, viaToken: false }
  }
  const withLoad = (id: number | null) => (id === null ? null : loadUser(db, id))

  async function rpc(req: Request, moduleName: string, procName: string, ip: string): Promise<Response> {
    const module = Object.hasOwn(modules, moduleName) ? modules[moduleName] : undefined
    const proc = module && Object.hasOwn(module.api, procName) ? (module.api[procName] as Proc) : undefined
    if (!proc) return reply({ error: 'Diese Funktion gibt es nicht.' }, 404)
    if (!req.headers.get('content-type')?.startsWith('application/json')) return reply({ error: 'JSON erwartet.' }, 415)
    const body = await req.json().catch(() => ({}))
    const parsed = proc.input.safeParse(body)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!
      return reply({ error: issue.path[0] === 'clientId' ? 'Diese Adresse gibt es nicht.' : issue.message, field: issue.path[0] }, 400)
    }
    const input = parsed.data as { clientId?: number }
    const run = proc.run as (c: unknown, i: unknown) => unknown
    const origin = ownOrigin(req)

    if (proc.access === 'public') {
      const headers: Record<string, string> = {}
      const setCookie = (token: string | null) => {
        headers['set-cookie'] = `${cookieName}=${token ?? ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? 60 * 60 * 24 * 30 : 0}${secure(req) ? '; Secure' : ''}`
      }
      const result = await db.tx(() => run({ db, ip, agent: req.headers.get('user-agent') ?? '', setCookie, origin }, input))
      return reply(result, 200, headers)
    }

    const { user } = whoIs(req)
    if (!user) return reply({ error: 'Bitte anmelden.' }, 401)
    if ((proc.access === 'admin' && user.role !== 'admin') || (proc.access === 'siteAdmin' && user.role !== 'admin' && !user.siteAdmin)) return reply({ error: 'Das darf nur die Administration.' }, 403)
    if (proc.access === 'firm' && (user.kind !== 'staff' || !allowed(db, user, proc.permission!))) return reply({ error: 'Dafür fehlt das Recht.' }, 403)
    const broken = new Set<string>()
    const inTx = (fn: () => unknown) => (readsOnly(proc) ? unreadable.run(broken, () => db.tx(fn)) : db.tx(fn))
    // At most 20 names, a header has its limits; the last line says how many more there are.
    const answer = (result: unknown) => reply(result, 200, broken.size ? { 'x-openkanzlei-unreadable': encodeURIComponent(JSON.stringify([...[...broken].slice(0, 20), ...(broken.size > 20 ? [`${broken.size - 20} weitere`] : [])])) } : {})
    if (proc.access === 'client') {
      if (!allowed(db, user, proc.permission!, input.clientId)) return reply({ error: 'Dafür fehlt das Recht.' }, 403)
      const { clientId, ...rest } = input
      const ctx = { ...makeCtx(db, user, clientId), client: getClient(db, clientId!), clientId }
      const result = await inTx(() => run(ctx, rest))
      noteScreen(db, user, `${moduleName}.${procName}`, clientId, rest)
      return answer(result)
    }
    return answer(await inTx(() => run({ ...makeCtx(db, user), origin }, input)))
  }

  async function raw(req: Request, url: URL): Promise<Response> {
    const path = url.pathname.slice('/api'.length)
    for (const route of publicRoutes) {
      const params = route.method === req.method ? route.match(path) : null
      if (params) return route.run({ db, params, url, req })
    }
    for (const route of routes) {
      const params = route.method === req.method ? route.match(path) : null
      if (!params) continue
      const { user } = whoIs(req)
      if (!user) return reply({ error: 'Bitte anmelden.' }, 401)
      // A file that waited on a phone says whose it is; meanwhile somebody else may have signed in there.
      const owner = req.headers.get('x-openkanzlei-user')
      if (owner !== null && owner !== String(user.id)) return reply({ error: 'Hier ist jemand anderes angemeldet.' }, 412)
      const base = makeCtx(db, user)
      const ctx: RouteCtx = {
        ...base,
        params,
        url,
        req,
        requireClient(id, permission) {
          if (!Number.isInteger(id) || !allowed(db, user, permission, id)) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
          return getClient(db, id)
        },
      }
      const response = await route.run(ctx)
      if (req.method === 'GET' && response.ok) noteFile(db, user, route.pattern, params, response)
      return response
    }
    return reply({ error: 'Nicht gefunden.' }, 404)
  }

  const hostOf = (req: Request) => req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? new URL(req.url).host
  function ownOrigin(req: Request): string | null {
    const origin = req.headers.get('origin')
    return origin && URL.canParse(origin) && new URL(origin).host === hostOf(req) ? origin : null
  }

  /** A page of another origin must not write with the visitor's cookie. */
  const foreign = (req: Request) => {
    const site = req.headers.get('sec-fetch-site')
    if (site) return site !== 'same-origin' && site !== 'none'
    const origin = req.headers.get('origin')
    return origin !== null && new URL(origin).host !== hostOf(req)
  }

  async function web(url: URL): Promise<Response> {
    if (!webDir) return new Response('Die Oberfläche fehlt noch. Bitte einmal „bun run build“ ausführen und den Server neu starten.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } })
    const path = normalize(url.pathname)
    const file = Bun.file(join(webDir, path))
    if (path !== '/' && !path.includes('..') && (await file.exists())) {
      return new Response(file, { headers: { 'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' } })
    }
    // A part of an older version: a page in its place would be kept as a script for a year.
    if (path.startsWith('/assets/')) return new Response(null, { status: 404 })
    const index = Bun.file(join(webDir, 'index.html'))
    const head = /^[\w/-]+$/.test(url.pathname) ? heads.map((h) => ({ params: h.match(url.pathname), run: h.run })).find((h) => h.params) : undefined
    const extra = head?.run({ db, params: head.params! })
    return new Response(extra ? (await index.text()).replace('</head>', () => `${extra}</head>`) : index, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-cache',
        'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        'referrer-policy': 'same-origin',
        'x-content-type-options': 'nosniff',
      },
    })
  }

  return async function fetch(req: Request, ip = ''): Promise<Response> {
    const url = new URL(req.url)
    try {
      if (!url.pathname.startsWith('/api/')) return await web(url)
      if (Number(req.headers.get('content-length') ?? 0) > maxBody) return reply({ error: 'Die Datei ist zu groß (höchstens 60 MB).' }, 413)
      if (req.method !== 'GET' && !req.headers.get('authorization') && foreign(req)) return reply({ error: 'Anfrage von einer fremden Seite.' }, 403)
      if (url.pathname === '/api/openapi.json') return whoIs(req).user ? reply(openapi(modules)) : reply({ error: 'Bitte anmelden.' }, 401)
      const call = req.method === 'POST' ? url.pathname.match(/^\/api\/([a-zA-Z]+)\.([a-zA-Z]+)$/) : null
      return call ? await rpc(req, call[1]!, call[2]!, ip) : await raw(req, url)
    } catch (error) {
      if (error instanceof AppError) return reply({ error: error.message, field: error.field }, error.status)
      if (error instanceof LedgerError) return reply({ error: error.message, field: error.field }, 400)
      if (error instanceof Error && /festgeschrieben/.test(error.message)) return reply({ error: error.message }, 409)
      console.error(url.pathname, error)
      // A broken row that no reading place has named.
      if (error instanceof Error && error.message === 'malformed JSON') return reply({ error: 'Nicht lesbar: ein gespeicherter Eintrag, ohne den es hier nicht weitergeht. Welcher es ist, steht im Protokoll des Servers. Eine ältere Datensicherung kann ihn noch enthalten.' }, 409)
      return reply({ error: 'Da ist auf dem Server etwas schiefgegangen. Der Fehler steht im Protokoll.' }, 500)
    }
  }
}

function openapi(modules: Record<string, Module>) {
  const paths: Record<string, unknown> = {}
  for (const [moduleName, module] of Object.entries(modules)) {
    for (const [name, proc] of Object.entries(module.api) as [string, Proc][]) {
      paths[`/api/${moduleName}.${name}`] = {
        post: {
          tags: [moduleName],
          operationId: `${moduleName}.${name}`,
          description: proc.permission ? `Recht: ${proc.permission}` : `Zugriff: ${proc.access}`,
          security: proc.access === 'public' ? [] : [{ token: [] }],
          requestBody: { content: { 'application/json': { schema: z.toJSONSchema(proc.input, { unrepresentable: 'any', io: 'input' }) } } },
          responses: {
            200: {
              description: 'Ergebnis', content: { 'application/json': {} },
              ...(readsOnly(proc) && { headers: { 'x-openkanzlei-unreadable': { description: 'Nur wenn Einträge nicht lesbar sind und im Ergebnis fehlen: ihre Namen als JSON-Liste, mit encodeURIComponent geschrieben.', schema: { type: 'string' } } } }),
            },
          },
        },
      }
    }
  }
  return {
    openapi: '3.1.0',
    info: { title: 'OpenKanzlei', version: pkg.version, license: { name: 'AGPL-3.0-only' } },
    components: { securitySchemes: { token: { type: 'http', scheme: 'bearer' } } },
    paths,
  }
}
