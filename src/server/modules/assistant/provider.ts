import type { Db, Value } from '../../db.ts'
import { AppError } from '../../module.ts'
import { askAnthropic } from './anthropic.ts'
import { askOpenAi } from './openai.ts'
import { maskerFor } from './mask.ts'
import type { Access } from './settings.ts'
import type { Masker } from '../../../core/assistant/mask.ts'

export interface Attachment {
  mime: string
  bytes: Uint8Array
}
export interface ToolCall {
  id: string
  name: string
  input: unknown
}
export interface ToolResult {
  id: string
  text: string
  error?: boolean
}
/** The conversation in our own words; each provider translates it. `raw` goes back exactly as it came. */
export type Turn = { role: 'user'; text: string; files?: Attachment[] } | { role: 'assistant'; text: string; raw?: unknown } | { role: 'tools'; results: ToolResult[] }
export interface ToolSpec {
  name: string
  description: string
  /** JSON schema of an object, all properties required. */
  schema: Record<string, unknown>
}
export interface Ask {
  system: string
  turns: Turn[]
  tools?: ToolSpec[]
  /** The answer has to be JSON of this shape. */
  schema?: Record<string, unknown>
  maxTokens: number
  effort: 'low' | 'medium' | 'high'
  signal?: AbortSignal
}
export interface Answer {
  text: string
  calls: ToolCall[]
  raw: unknown
  input: number
  output: number
}

export interface Purpose {
  purpose: 'read' | 'chat' | 'recipe' | 'letter' | 'help' | 'matter' | 'test'
  clientId: number | null
  userId: number | null
  documentId?: number | null
}

const aboutMasks = 'Namen, Anschriften und Nummern sind durch Platzhalter wie NAME_3 oder IBAN_1 ersetzt. Übernimm sie unverändert, auch als Eingabe für Werkzeuge. NAME_3 und NAME_3B sind zwei Schreibweisen desselben Namens. Rate nicht, wer gemeint ist, und erwähne die Platzhalter nicht.'

/** Files cannot be masked, so they stay here; what was read from them goes along as text. */
const hidden = (r: Ask, m: Masker): Ask => ({
  ...r,
  system: `${m.hide(r.system)}\n\n${aboutMasks}`,
  turns: r.turns.map((t): Turn => (t.role === 'user' ? { role: 'user', text: m.hide(t.text) } : t.role === 'assistant' ? { ...t, text: m.hide(t.text) } : { ...t, results: t.results.map((x) => ({ ...x, text: m.hide(x.text) })) })),
})
function shown(a: Answer, m: Masker, structured: boolean): Answer {
  // A name with a quotation mark would break the JSON around it.
  const parsed = structured ? parse(a.text) : null
  return { ...a, text: parsed ? JSON.stringify(m.showIn(parsed)) : m.show(a.text), calls: a.calls.map((c) => ({ ...c, input: m.showIn(c.input) })) }
}

/**
 * The only way out of the house. What was sent where is written down, without its content.
 * A conversation brings its own masker, so that the placeholders keep their meaning.
 */
export async function ask(db: Db, access: Access, request: Ask, why: Purpose, masker?: Masker): Promise<Answer> {
  const mask = access.mask ? (masker ?? maskerFor(db, why.clientId)) : null
  const log = (rest: Record<string, Value>) => db.insert('assistantCalls', { at: new Date().toISOString(), clientId: why.clientId, userId: why.userId, purpose: why.purpose, documentId: why.documentId ?? null, host: new URL(access.url).host, model: access.model, masked: mask !== null, ...rest })
  try {
    const answer = await (access.provider === 'anthropic' ? askAnthropic : askOpenAi)(access, mask ? hidden(request, mask) : request)
    log({ input: answer.input, output: answer.output })
    return mask ? shown(answer, mask, Boolean(request.schema)) : answer
  } catch (error) {
    const message = error instanceof AppError ? error.message : 'Die Antwort des KI-Anbieters war nicht lesbar.'
    log({ error: message })
    if (error instanceof AppError) throw error
    console.error('assistant', error instanceof Error ? error.message : error)
    throw new AppError(message, undefined, 502)
  }
}

/** Sends JSON and turns everything that can go wrong into a sentence. */
export async function send(url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal): Promise<any> {
  const limit = AbortSignal.timeout(240_000)
  let response: Response
  try {
    response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, limit]) : limit, redirect: 'error' })
  } catch {
    if (signal?.aborted) throw new AppError('Abgebrochen.')
    throw new AppError(limit.aborted ? 'Der KI-Anbieter hat nicht rechtzeitig geantwortet.' : `${new URL(url).host} ist nicht erreichbar.`, undefined, 502)
  }
  const text = await response.text()
  const parsed = parse(text)
  if (response.ok && parsed) return parsed
  const detail = String(parsed?.error?.message ?? parsed?.message ?? '').slice(0, 300)
  const reason =
    response.status === 401 || response.status === 403 ? 'Der Schlüssel des KI-Anbieters wird nicht angenommen.'
    : response.status === 404 ? 'Adresse oder Modell gibt es beim KI-Anbieter nicht.'
    : response.status === 429 ? 'Der KI-Anbieter nimmt gerade keine weiteren Anfragen an. Bitte später noch einmal.'
    : response.status >= 500 ? 'Der KI-Anbieter ist gerade gestört.'
    : response.ok ? 'Unter dieser Adresse antwortet kein KI-Anbieter.'
    : 'Der KI-Anbieter hat die Anfrage abgelehnt.'
  throw new AppError(detail ? `${reason} (${detail})` : reason, undefined, 502)
}
function parse(text: string): any {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
export const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')
