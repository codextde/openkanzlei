import { createHash } from 'node:crypto'
import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { type HearingKind, hearingKinds } from '../../../core/legal/labels.ts'
import { periodRule } from '../../../core/legal/periods.ts'
import type { ReceivedRecord } from '../../../core/legal/xjustizRead.ts'
import { visibleClients } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type RouteCtx, zDate, zId } from '../../module.ts'
import { jsonAt, readRow } from '../../rows.ts'
import { readMessages } from '../documents/read/extract.ts'
import type { ReceivedMessage } from '../documents/read/message.ts'
import { inOffice, mustBeStaff } from '../practice/rights.ts'
import { addTask } from '../practice/tasks.ts'
import { desk, type MatterRow, matterOf, mustBeOn, partOf } from './base.ts'
import { bookPeriod, periodsFor } from './dates.ts'
import { fileInto, mayFile } from './files.ts'
import { addNote } from './matters.ts'
import { readable } from './papers.ts'
import type { ReceivedHearing, ReceivedPaper, ReceivedRow } from './receivedData.ts'

const plain = (ref: string) => ref.toLowerCase().replace(/[^a-z0-9äöüß]+/g, ' ').trim()
const holds = (ref: string, number: string | null) => Boolean(number && plain(number)) && ` ${plain(ref)} `.includes(` ${plain(number!)} `)
/** The matter a message belongs to: by our own file number, by the one of the court, or as the answer to a message of ours. */
function matterFor(db: Db, matters: MatterRow[], r: ReceivedRecord | null): MatterRow | null {
  if (!r) return null
  const sent = r.answers && db.value<number>(`SELECT matterId FROM legalMessages WHERE ${jsonAt('record', '$.id')} = ?`, [r.answers])
  const hits = [matters.filter((m) => m.id === sent), matters.filter((m) => holds(r.ourRef, m.number)), matters.filter((m) => r.theirRef && holds(r.theirRef, m.courtRef))].find((list) => list.length > 0)
  return hits?.length === 1 ? hits[0]! : null
}
const nameOf = (m: ReceivedMessage) => m.record?.title || m.files[0]?.title || 'Nachricht ohne Betreff'
/** The sender chooses the id of a message, so only the content says whether it is the same one. */
const shaOf = (m: ReceivedMessage) => createHash('sha256').update(m.zip).digest('hex')

export function fileMessage(db: Db, matter: MatterRow, m: ReceivedMessage, userId: number): number | null {
  const r = m.record
  const sha = shaOf(m)
  if (db.value('SELECT id FROM legalReceived WHERE matterId = ? AND sha = ?', [matter.id, sha])) return null
  const sender = r?.sender || 'Unbekannter Absender'
  const day = r?.at ?? today()
  const papers = m.files.filter((f) => mayFile(f.name)).map((f): ReceivedPaper => ({ documentId: fileInto(db, matter, { name: f.name, bytes: f.bytes, title: f.title.slice(0, 160), date: f.date ?? day, userId }), title: f.title, kind: f.kind }))
  const documentId = fileInto(db, matter, { name: `beA ${day} ${sender}.zip`.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 100), bytes: m.zip, mime: 'application/zip', title: `Nachricht im Original, ${sender}`.slice(0, 160), date: day, userId })
  const receipt = Boolean(r?.documents.some((d) => d.receipt))
  const id = db.insert('legalReceived', { matterId: matter.id, messageId: r?.id ?? '', sha, sender, reference: r?.theirRef || null, title: nameOf(m), area: r?.area ?? '', at: r?.at ?? null, urgent: r?.urgent ? 1 : 0, receipt: receipt ? 1 : 0, papers: JSON.stringify(papers), hearings: JSON.stringify(r?.hearings ?? []), documentId, createdAt: new Date().toISOString(), createdBy: userId })
  const answer = r?.receipt
  addNote(db, matter.id, 'received', answer ? `Empfangsbekenntnis von ${sender}: ${answer.day ? `zugestellt am ${formatDate(answer.day)}` : `abgelehnt, ${answer.refused || 'ohne Angabe von Gründen'}`}` : `Über beA von ${sender}: ${[r?.theirRef, papers.map((p) => p.title).join(', ')].filter(Boolean).join(', ')}`.slice(0, 1000), userId)
  if (receipt) addTask(db, { clientId: matter.clientId, title: `Empfangsbekenntnis an ${sender} abgeben (${matter.number})`.slice(0, 200), due: today(), userId: matter.userId ?? userId, link: `/akten/${matter.id}`, ref: `legal:${matter.id}:receipt:${id}`, createdBy: userId })
  return id
}

export const receivedApi = {
  /** The day of service, with the periods and hearings somebody chose from the proposals. */
  serve: desk('write', { id: zId, day: zDate.refine((d) => d <= today(), 'Der Tag der Zustellung liegt noch vor Ihnen'), rules: z.array(z.string()).max(10), hearings: z.array(z.number().int().min(0).max(50)).max(50), userId: zId.nullable() }, (c, i) => {
    const row = partOf<ReceivedRow>(c, 'legalReceived', i.id, 'Diese Nachricht')
    const matter = matterOf(c, row.matterId)
    mustBeStaff(c, i.userId)
    const rules = i.rules.map((key) => periodRule(key) ?? unknownRule())
    const hearings = readRow('Eingegangene Nachricht', row, (r) => JSON.parse(r.hearings) as ReceivedHearing[])
    return c.db.tx(() => {
      // An appeal brings its grounds along; nobody books them twice.
      const periods = new Map(rules.flatMap((r) => periodsFor(r, i.day, matter.state)).map((p) => [p.rule.key, p]))
      for (const p of periods.values()) bookPeriod(c.db, matter, p, i.userId, c.user.id)
      for (const h of i.hearings.flatMap((n) => hearings[n] ?? [])) {
        if (c.db.value("SELECT id FROM legalHearings WHERE matterId = ? AND at = ? AND state = 'planned'", [matter.id, h.at])) continue
        c.db.insert('legalHearings', { matterId: matter.id, at: h.at, kind: h.kind, place: h.place || row.sender, userId: i.userId, note: h.label === hearingKinds[h.kind as HearingKind] ? null : h.label, state: 'planned' })
      }
      c.db.update('legalReceived', row.id, { servedOn: i.day })
      c.db.run("UPDATE firmTasks SET status = 'done', doneAt = ?, doneBy = ? WHERE ref = ? AND status <> 'done'", [new Date().toISOString(), c.user.id, `legal:${matter.id}:receipt:${row.id}`])
      addNote(c.db, matter.id, 'note', `${row.sender}, ${row.title}: zugestellt am ${formatDate(i.day)}`, c.user.id)
      c.audit('serve', 'legalMatter', matter.id, { message: row.id, day: i.day, due: [...periods.values()].map((p) => p.due) })
      return { periods: periods.size }
    })
  }),
}
const unknownRule = (): never => {
  throw new AppError('Diese Frist gibt es nicht.', 'rules')
}
const closed = (): never => {
  throw new AppError('Diese Akte gibt es nicht, oder sie ist abgelegt.')
}

/** Message and matter, as JSON in a form field. */
function planOf(text: string): [string, number][] {
  try {
    return Object.entries(z.record(z.string().max(80), zId).parse(JSON.parse(text)))
  } catch {
    throw new AppError('Bitte zu jeder Nachricht eine Akte wählen.')
  }
}

export const receivedRoutes = {
  /** Reads messages exported from the beA. With `matters`, a list of message and matter, it files them; without it only says what is inside. */
  'POST /legal/messages': async (c: RouteCtx) => {
    inOffice(c, 'write')
    mustBeOn(c.db)
    const form = await c.req.formData()
    const files = form.getAll('file').filter((f): f is File => f instanceof File)
    if (!files.length) throw new AppError('Bitte eine Datei wählen.')
    const messages = new Map<string, ReceivedMessage>()
    for (const f of files) for (const m of await readable(f.name.slice(0, 200), readMessages(new Uint8Array(await f.arrayBuffer())))) messages.set(shaOf(m), m)
    const clients = JSON.stringify(visibleClients(c.db, c.user, 'kanzlei:write'))
    const open = c.db.all<MatterRow>("SELECT * FROM legalMatters WHERE status <> 'closed' AND clientId IN (SELECT value FROM json_each(?))", [clients])
    const chosen = form.get('matters')
    if (typeof chosen !== 'string') {
      return Response.json({
        messages: [...messages].map(([key, m]) => {
          const matter = matterFor(c.db, open, m.record)
          const r = m.record
          // Another message under the same id, in this upload or in a file: a second export, or somebody who took the id.
          const twin = !r?.id ? null : [...messages].some(([other, x]) => other !== key && x.record?.id === r.id) ? '' : (c.db.value<string>('SELECT m.number FROM legalReceived r JOIN legalMatters m ON m.id = r.matterId WHERE r.messageId = ? AND r.sha <> ? AND m.clientId IN (SELECT value FROM json_each(?)) LIMIT 1', [r.id, key, clients]) ?? null)
          return { key, twin, sender: r?.sender ?? null, theirRef: r?.theirRef || null, ourRef: r?.ourRef || null, title: nameOf(m), at: r?.at ?? null, urgent: r?.urgent ?? false, receipt: r?.documents.some((d) => d.receipt) ?? false, files: m.files.map((f) => f.title), matterId: matter?.id ?? null, known: Boolean(matter && c.db.value('SELECT id FROM legalReceived WHERE matterId = ? AND sha = ?', [matter.id, key])) }
        }),
      })
    }
    const plan = planOf(chosen).map(([key, matterId]) => ({ message: messages.get(key), matter: open.find((m) => m.id === matterId) ?? closed() }))
    const filed = c.db.tx(() => plan.flatMap(({ message, matter }) => {
      const id = message ? fileMessage(c.db, matter, message, c.user.id) : null
      return id ? [{ id, matterId: matter.id, matterNumber: matter.number }] : []
    }))
    c.audit('file', 'legalReceived', null, { ids: filed.map((f) => f.id) })
    return Response.json({ filed, known: plan.length - filed.length })
  },
}
