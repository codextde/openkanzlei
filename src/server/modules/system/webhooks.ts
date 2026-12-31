import { createHmac } from 'node:crypto'
import { z } from 'zod'
import { type Db, json } from '../../db.ts'
import { admin, AppError, type Job } from '../../module.ts'
import { jsonText } from '../../rows.ts'
import { seal, unseal } from '../../secrets.ts'
import { newToken } from './auth.ts'
import { checkTarget, postOutside } from './outside.ts'

export const webhookEvents = {
  'entry.posted': 'Buchung erfasst',
  'filing.sent': 'Steueranmeldung oder Erklärung übermittelt',
  'approval.answered': 'Freigabe erteilt oder abgelehnt',
  'message.received': 'Nachricht eines Mandanten',
  'request.answered': 'Anfrage beantwortet oder Unterlage erhalten',
  'client.created': 'Mandant angelegt',
} as const
export type WebhookEvent = keyof typeof webhookEvents

const maxAttempts = 8
/** Minutes until the next try: 1, 2, 4 … about two hours. */
const pause = (attempts: number) => 2 ** (attempts - 1) * 60_000

/** Notes an event for all webhooks that listen. Called inside the transaction of the change, sent afterwards. */
export function emit(db: Db, event: WebhookEvent, clientId: number | null, data: Record<string, unknown>): void {
  for (const hook of db.all<{ id: number }>(`SELECT id FROM webhooks WHERE active = 1 AND EXISTS (SELECT 1 FROM json_each(${jsonText('events', '[]')}) WHERE value = ?)`, [event])) {
    db.insert('webhookDeliveries', { webhookId: hook.id, clientId, event, data: JSON.stringify(data), at: new Date().toISOString() })
  }
}

/** Entries come in hundreds; they are collected into one message per client until it is sent. */
export function emitEntry(db: Db, clientId: number, entryId: number): void {
  for (const hook of db.all<{ id: number }>(`SELECT id FROM webhooks WHERE active = 1 AND EXISTS (SELECT 1 FROM json_each(${jsonText('events', '[]')}) WHERE value = 'entry.posted')`)) {
    const open = db.one<{ id: number; count: number }>("SELECT id, json_array_length(data, '$.entryIds') AS count FROM webhookDeliveries WHERE webhookId = ? AND json_valid(data) AND clientId = ? AND event = 'entry.posted' AND status = 'waiting' AND attempts = 0 ORDER BY id DESC LIMIT 1", [hook.id, clientId])
    if (open && open.count < 500) db.run("UPDATE webhookDeliveries SET data = json_insert(data, '$.entryIds[#]', ?) WHERE id = ?", [entryId, open.id])
    else db.insert('webhookDeliveries', { webhookId: hook.id, clientId, event: 'entry.posted', data: JSON.stringify({ entryIds: [entryId] }), at: new Date().toISOString() })
  }
}

/** Receivers check the header: HMAC-SHA256 over "time.body" with the secret of the webhook. */
export const signature = (secret: string, time: number, body: string): string => `t=${time},v1=${createHmac('sha256', secret).update(`${time}.${body}`).digest('hex')}`

type Send = (url: URL, body: string, headers: Record<string, string>) => Promise<number>
interface Waiting {
  event: WebhookEvent
  clientId: number | null
  number: number | null
  data: string
  at: string
  attempts: number
  url: string
  secret: string
}

/** Counts the try before sending, so that later entries start a new message and a crash does not repeat forever. */
async function deliver(db: Db, id: number, send: Send): Promise<boolean> {
  const d = db.tx(() => {
    db.run('UPDATE webhookDeliveries SET attempts = attempts + 1, nextAt = ? WHERE id = ?', [Date.now() + pause((db.value<number>('SELECT attempts FROM webhookDeliveries WHERE id = ?', [id]) ?? 0) + 1), id])
    return db.one<Waiting>(
      `SELECT d.event, d.clientId, c.number, d.data, d.at, d.attempts, w.url, w.secret FROM webhookDeliveries d
       JOIN webhooks w ON w.id = d.webhookId LEFT JOIN clients c ON c.id = d.clientId WHERE d.id = ?`, [id])!
  })
  const body = JSON.stringify({ id, event: d.event, at: d.at, clientId: d.clientId, clientNumber: d.number, data: json(d.data, {}) })
  let answer: string
  let ok = false
  try {
    const status = await send(checkTarget(d.url), body, { 'X-OpenKanzlei-Event': d.event, 'X-OpenKanzlei-Signature': signature(unseal(db, d.secret), Math.floor(Date.now() / 1000), body) })
    ok = status >= 200 && status < 300
    answer = `Antwort ${status}`
  } catch (error) {
    answer = error instanceof Error ? error.message : String(error)
  }
  db.update('webhookDeliveries', id, { answer: answer.slice(0, 300), status: ok ? 'sent' : d.attempts >= maxAttempts ? 'failed' : 'waiting' })
  return ok
}

export async function sendWebhooks(db: Db, send: Send = postOutside): Promise<number> {
  const waiting = db.all<{ id: number }>("SELECT d.id FROM webhookDeliveries d JOIN webhooks w ON w.id = d.webhookId WHERE d.status = 'waiting' AND d.nextAt <= ? AND w.active = 1 ORDER BY d.id LIMIT 200", [Date.now()])
  let sent = 0
  for (const { id } of waiting) if (await deliver(db, id, send)) sent++
  return sent
}

export const webhookJobs: Job[] = [
  { name: 'webhooks', every: 1, run: async (db) => void (await sendWebhooks(db)) },
  { name: 'forgetDeliveries', every: 1440, run: (db) => void db.run("DELETE FROM webhookDeliveries WHERE status <> 'waiting' AND at < ?", [new Date(Date.now() - 30 * 86_400_000).toISOString()]) },
]

const zHook = { name: z.string().trim().min(1).max(80), url: z.string().trim().max(500), events: z.array(z.enum(Object.keys(webhookEvents) as [WebhookEvent])).min(1, 'mindestens ein Ereignis'), active: z.boolean().default(true) }

export const webhookApi = {
  webhooks: admin({}, (c) => ({
    events: webhookEvents,
    hooks: c.db
      .all<{ id: number; name: string; url: string; events: string; active: number; waiting: number; failed: number; lastAt: string | null; lastAnswer: string | null; lastStatus: string | null }>(
        `SELECT w.id, w.name, w.url, w.events, w.active, (SELECT COUNT(*) FROM webhookDeliveries d WHERE d.webhookId = w.id AND d.status = 'waiting') AS waiting,
           (SELECT COUNT(*) FROM webhookDeliveries d WHERE d.webhookId = w.id AND d.status = 'failed') AS failed, l.at AS lastAt, l.answer AS lastAnswer, l.status AS lastStatus
         FROM webhooks w LEFT JOIN webhookDeliveries l ON l.id = (SELECT MAX(id) FROM webhookDeliveries d WHERE d.webhookId = w.id AND d.attempts > 0) ORDER BY w.name`,
      )
      .map((w) => ({ ...w, active: Boolean(w.active), events: json<WebhookEvent[]>(w.events, []) })),
  })),
  /** Returns the secret once, when the webhook is new. */
  saveWebhook: admin({ id: z.number().optional(), ...zHook }, (c, i) => {
    checkTarget(i.url)
    const row = { name: i.name, url: i.url, events: JSON.stringify(i.events), active: i.active }
    if (i.id) {
      if (!c.db.update('webhooks', i.id, row)) throw new AppError('Diesen Webhook gibt es nicht.', undefined, 404)
      c.audit('update', 'webhook', i.id, row)
      return { id: i.id, secret: null }
    }
    const secret = `whsec_${newToken()}`
    const id = c.db.insert('webhooks', { ...row, secret: seal(c.db, secret), createdAt: new Date().toISOString(), createdBy: c.user.id })
    c.audit('create', 'webhook', id, row)
    return { id, secret }
  }),
  deleteWebhook: admin({ id: z.number() }, (c, i) => {
    c.audit('delete', 'webhook', i.id)
    return c.db.remove('webhooks', i.id) > 0
  }),
  /** Sends a sample right away and says what came back. */
  testWebhook: admin({ id: z.number() }, async (c, i) => {
    const hook = c.db.one<{ events: string }>('SELECT events FROM webhooks WHERE id = ?', [i.id])
    if (!hook) throw new AppError('Diesen Webhook gibt es nicht.', undefined, 404)
    const id = c.db.insert('webhookDeliveries', { webhookId: i.id, event: json<WebhookEvent[]>(hook.events, [])[0]!, data: JSON.stringify({ test: true }), at: new Date().toISOString(), attempts: maxAttempts - 1 })
    const ok = await deliver(c.db, id, postOutside)
    return { ok, answer: c.db.value<string>('SELECT answer FROM webhookDeliveries WHERE id = ?', [id])! }
  }),
  deliveries: admin({ id: z.number() }, (c, i) => c.db.all<{ id: number; event: WebhookEvent; at: string; status: 'waiting' | 'sent' | 'failed'; attempts: number; answer: string | null; data: string }>('SELECT id, event, at, status, attempts, answer, data FROM webhookDeliveries WHERE webhookId = ? ORDER BY id DESC LIMIT 100', [i.id])),
  retryDelivery: admin({ id: z.number() }, (c, i) => c.db.run("UPDATE webhookDeliveries SET status = 'waiting', attempts = 0, nextAt = 0 WHERE id = ? AND status = 'failed'", [i.id]).changes > 0),
}
