import { createHash } from 'node:crypto'
import { z } from 'zod'
import { connectScopes } from '../../../../core/exchange/connect.ts'
import type { Db } from '../../../db.ts'
import { AppError } from '../../../module.ts'
import { readSoon } from '../../documents/reader.ts'
import { callerOf, overLimit, perMinute, requireScope } from './connections.ts'
import { type Endpoint, endpoints, type SentFile } from './endpoints.ts'

type Call = { db: Db; params: Record<string, string>; url: URL; req: Request }
const answer = (text: string, status = 200, headers: Record<string, string> = {}) => new Response(text, { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } })

/** "taxes", 0, "tax" -> "taxes[0].tax" */
const placeOf = (path: PropertyKey[]): string => path.map((p, n) => (typeof p === 'number' ? `[${p}]` : `${n ? '.' : ''}${String(p)}`)).join('')

async function bodyOf(req: Request): Promise<{ body: unknown; file: SentFile | null }> {
  const type = req.headers.get('content-type') ?? ''
  if (type.startsWith('multipart/form-data')) {
    const form = await req.formData().catch(() => null)
    const sent = form?.getAll('file').filter((f): f is File => f instanceof File) ?? []
    if (sent.length !== 1) throw new AppError('Bitte genau eine Datei im Feld „file“ schicken.', 'file')
    const text = form!.get('data')
    const fields = typeof text === 'string' ? jsonOf(text) : Object.fromEntries([...form!].filter(([, v]) => typeof v === 'string'))
    return { body: { ...(fields as object), file: { name: sent[0]!.name, content: '' } }, file: { name: sent[0]!.name, bytes: new Uint8Array(await sent[0]!.arrayBuffer()) } }
  }
  if (!type.startsWith('application/json')) throw new AppError('Bitte JSON oder ein Formular mit Datei schicken.', undefined, 415)
  const body = jsonOf(await req.text())
  const sent = (body as { file?: { name?: unknown; content?: unknown } } | null)?.file
  if (typeof sent?.content !== 'string' || typeof sent.name !== 'string') return { body, file: null }
  const plain = sent.content.replace(/\s/g, '')
  if (!plain || plain.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(plain)) throw new AppError('Der Inhalt der Datei ist kein Base64.', 'file.content')
  return { body: { ...(body as object), file: { name: sent.name, content: '' } }, file: { name: sent.name, bytes: new Uint8Array(Buffer.from(plain, 'base64')) } }
}
function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new AppError('Das ist kein gültiges JSON.')
  }
}

const keyPattern = /^[\x21-\x7e]{1,100}$/
interface Stored {
  hash: string
  response: string
}

async function serve(e: Endpoint, { db, params, url, req }: Call): Promise<Response> {
  const c = callerOf(db, req)
  const wait = overLimit(db, c.connection.id)
  if (wait) return answer(JSON.stringify({ error: `Mehr als ${perMinute} Aufrufe in einer Minute. Bitte in ${wait} Sekunden noch einmal.` }), 429, { 'retry-after': String(wait) })
  if (e.scope) requireScope(c, e.scope)
  const { body, file } = e.method === 'GET' ? { body: { ...Object.fromEntries(url.searchParams), ...params }, file: null } : await bodyOf(req)
  const parsed = e.input.safeParse(body)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!
    const place = placeOf(issue.path)
    throw new AppError(`Eingabe prüfen: ${place || 'Daten'} (${issue.message})`, place || undefined)
  }
  const input = parsed.data as never
  if (e.method === 'GET') return answer(JSON.stringify(await e.run(c, input, null, undefined as never)))

  const key = req.headers.get('idempotency-key')
  if (key !== null && !keyPattern.test(key)) throw new AppError('Der Kopf „Idempotency-Key“ darf 1 bis 100 Zeichen ohne Leerzeichen haben.')
  const hash = createHash('sha256').update(`${e.path}\n${JSON.stringify(parsed.data)}\n`).update(file?.bytes ?? '').digest('hex')
  const known = (): Response | null => {
    const before = key && db.one<Stored>('SELECT hash, response FROM exchangeCalls WHERE connectionId = ? AND key = ?', [c.connection.id, key])
    if (!before) return null
    if (before.hash !== hash) throw new AppError('Dieser „Idempotency-Key“ gehört schon zu einem anderen Aufruf.', undefined, 409)
    return answer(before.response, 200, { 'idempotency-replayed': 'true' })
  }
  const early = known()
  if (early) return early
  const prepared = await e.prepare?.(c, input, file)
  const response = db.tx(() => {
    // The same call may have come in while this one was being prepared.
    const meanwhile = known()
    if (meanwhile) return meanwhile
    const text = JSON.stringify(e.run(c, input, file, prepared as never))
    if (key) db.insert('exchangeCalls', { connectionId: c.connection.id, key, hash, response: text, at: new Date().toISOString() })
    return answer(text)
  })
  if (e.path === '/documents' || e.path === '/invoices') readSoon(db)
  return response
}

/** The same list as OpenAPI 3.1, for programmers and their tools. */
export function connectSpec(origin: string) {
  const schema = (type: z.ZodType, io: 'input' | 'output') => {
    const { $schema: _, ...rest } = z.toJSONSchema(type, { unrepresentable: 'any', io }) as Record<string, unknown>
    return rest
  }
  const failure = (description: string) => ({ description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } })
  const paths: Record<string, Record<string, unknown>> = {}
  for (const e of endpoints) {
    const input = schema(e.input, 'input') as { properties?: Record<string, { description?: string }>; required?: string[] }
    const own = [...e.path.matchAll(/:(\w+)/g)].map((m) => m[1]!)
    const parameters = e.method === 'GET' ? Object.entries(input.properties ?? {}).map(([name, { description, ...s }]) => ({ name, in: own.includes(name) ? 'path' : 'query', required: own.includes(name), description, schema: s })) : [{ name: 'Idempotency-Key', in: 'header', required: false, description: 'Eigener Wert je Vorgang. Mit demselben Wert wirkt ein wiederholter Aufruf nur einmal; die Antwort bleibt 30 Tage dieselbe.', schema: { type: 'string', maxLength: 100 } }]
    ;(paths[e.path.replace(/:(\w+)/g, '{$1}')] ??= {})[e.method.toLowerCase()] = {
      summary: e.title, description: e.text, operationId: `${e.method.toLowerCase()}${e.path.replace(/[/:-]+(\w)/g, (_, x: string) => x.toUpperCase())}`, tags: [e.scope ? connectScopes[e.scope].label : 'Verbindung'], 'x-scope': e.scope, security: [{ key: [] }], parameters,
      ...(e.method === 'POST' ? { requestBody: { required: true, content: { 'application/json': { schema: input, ...(e.example ? { example: e.example } : {}) } } } } : {}),
      responses: { 200: { description: 'Ergebnis', content: { 'application/json': { schema: schema(e.output, 'output') } } }, 400: failure('Eingabe stimmt nicht; „field“ nennt die Stelle'), 401: failure('Schlüssel fehlt oder gilt nicht'), 403: failure('Schlüssel gilt nicht dafür'), 429: failure(`Mehr als ${perMinute} Aufrufe in einer Minute; „Retry-After“ nennt die Wartezeit`) },
    }
  }
  return {
    openapi: '3.1.0', info: { title: 'OpenKanzlei: Anbindung von Shops, Kassen und Warenwirtschaft', version: '1.0.0', description: 'Beträge sind ganze Cent, Tage stehen als JJJJ-MM-TT. Ein Schlüssel gilt für einen Mandanten.' },
    servers: [{ url: `${origin}/api/v1` }], paths,
    components: { securitySchemes: { key: { type: 'http', scheme: 'bearer', bearerFormat: 'okc_…' } }, schemas: { Error: { type: 'object', required: ['error'], properties: { error: { type: 'string' }, field: { type: 'string' } } } } },
  }
}

export const connectRoutes: Record<string, (c: Call) => Response | Promise<Response>> = {
  'GET /v1/openapi.json': ({ req, url }) => answer(JSON.stringify(connectSpec(`${req.headers.get('x-forwarded-proto') ?? url.protocol.slice(0, -1)}://${req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? url.host}`))),
  ...Object.fromEntries(endpoints.map((e) => [`${e.method} /v1${e.path}`, (c: Call) => serve(e, c)])),
}
