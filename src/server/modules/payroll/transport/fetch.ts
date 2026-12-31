import { createHash } from 'node:crypto'
import { localTime } from '../../../../core/dates.ts'
import { readAnswers, type SvAnswer, withoutAnswers } from '../../../../core/payroll/svAnswers.ts'
import { type AnswerPackage, askMessage, ExtraError, type Flag, isError, receiptMessage, receiptSize } from '../../../../core/payroll/transport/extra.ts'
import { type Server, servers } from '../../../../core/payroll/transport/procedures.ts'
import { getClient, writeAudit } from '../../../access.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client } from '../../../module.ts'
import { notify } from '../../portal/service.ts'
import { getSetting, setSetting } from '../../system/settings.ts'
import { type Imported, importAnswers } from '../answers.ts'
import { employerNumbers, reportNumbers } from '../reportNumbers.ts'
import { employees } from '../service.ts'
import { clientOfAnswer, refuseSending, type Sending, sendingBy } from './assign.ts'
import { NotSent, talk } from './post.ts'
import type { SealedAnswer } from './sealed.ts'
import { head, words } from './send.ts'
import { addressOf, identity, missingFor, openAnswer, type Owner, ownerOf, transportSettings } from './setup.ts'

/** Sick notes wait in a box of their own; the pension insurance has its own server. */
const boxes: { server: Server; procedure: string | null }[] = [{ server: 'gkv', procedure: null }, { server: 'gkv', procedure: 'EAS' }, { server: 'dsrv', procedure: null }]
/** Between two questions, in minutes (Anlage 13, section 2.2.1). */
const pause = { live: 15, test: 1 }
const rounds = 50
/** What nobody could be found for is kept this long, in days. */
export const keptFor = 90

interface Sum {
  added: number
  others: number
  unread: number
  tests: number
  refused: string[]
  problems: string[]
  /** What the servers say beside the files. */
  notes: string[]
}

const tell = (db: Db, clientId: number, title: string) => notify(db, { clientId, to: 'firm', permission: 'lohn:read', title, href: `/m/${clientId}/lohn-meldungen?ansicht=dateien` })

/** Our own file came back: the office could not read it. The sending is found by its number, or by its name when the answer to it was lost. */
function refusedFile(db: Db, owner: Owner, p: AnswerPackage, userId: number): string | null {
  const text = words(p.flags)
  const s = sendingBy(db, owner.number, p.trackingId) ?? db.one<Sending>(
    `SELECT s.id, s.clientId, f.procedure, s.name, s.state, s.trackingId FROM svSendings s JOIN payFiles f ON f.id = s.fileId
     WHERE f.sender = ? AND f.receiver = ? AND s.name = ? AND s.trackingId IS NULL ORDER BY s.state = 'refused', s.id DESC`, [owner.number, p.receiver, p.name])
  if (!s) return `${p.name}: ${text}`
  if (refuseSending(db, s, { text, trackingId: p.trackingId, userId })) tell(db, s.clientId, `Die Annahmestelle konnte die Datei ${s.name} nicht lesen`)
  return null
}

/** Takes in what a file says, each answer for its own client. `left`: how many nobody could be found for; `taken`: those that lie with a client now. */
export function shareOut(db: Db, client: Client, owner: Owner, { file }: SealedAnswer, trackingId: string, userId: number): { own: Imported | null; others: number; left: number; taken: SvAnswer[] } {
  if (!file) return { own: null, others: 0, left: 1, taken: [] }
  if (owner.clientId !== null) {
    const own = importAnswers(db, client, file, userId, { trackingId })
    return { own, others: 0, left: own.others, taken: [] }
  }
  const of = clientOfAnswer(db, owner, file, trackingId)
  const groups = Map.groupBy(file.answers, of)
  const result = { own: null as Imported | null, others: 0, left: groups.get(null)?.length ?? 0, taken: [...groups].flatMap(([id, answers]) => (id === null ? [] : answers)) }
  for (const [id, answers] of groups) {
    if (id === null) continue
    const r = importAnswers(db, id === client.id ? client : getClient(db, id), { ...file, answers }, userId, { trackingId, certain: true })
    if (id === client.id) result.own = r
    else result.others += r.added
    if (id !== client.id && r.added) tell(db, id, `${r.added === 1 ? 'Neue Rückmeldung' : `${r.added} neue Rückmeldungen`} zu Meldungen der Sozialversicherung`)
  }
  return result
}

/** Stores one package and takes in what it says, in one step; only then may it be acknowledged. One that does not open is kept as it came. */
async function keep(db: Db, owner: Owner, p: AnswerPackage, o: { client: Client; test: boolean; userId: number; sum: Sum }): Promise<void> {
  const { sum, userId } = o
  const test = p.name ? p.name.startsWith('T') : o.test
  let opened: SealedAnswer | null = null
  let problem: string | null = null
  if (p.data) {
    try {
      opened = await openAnswer(db, owner, p.data)
    } catch (error) {
      if (!(error instanceof AppError)) throw error
      problem = error.message
    }
  }
  const hash = opened?.hash ?? createHash('sha256').update(p.data ?? words(p.flags)).digest('hex')
  db.tx(() => {
    if (db.value('SELECT 1 FROM svInbox WHERE number = ? AND trackingId = ? AND name = ? AND hash = ?', [owner.number, p.responseId, p.name, hash])) return
    let left = problem !== null
    let rest = opened?.data ?? p.data
    if (!p.data) {
      const stranger = refusedFile(db, owner, p, userId)
      if (stranger) sum.refused.push(stranger)
    } else if (problem) sum.problems.push(`${p.name || p.trackingId}: ${problem}`)
    else if (test) sum.tests += 1
    else {
      const r = shareOut(db, o.client, owner, opened!, p.trackingId, userId)
      sum.added += r.own?.added ?? 0
      sum.others += r.others
      left = r.left > 0
      if (left) rest = withoutAnswers(opened!.data, r.taken)
    }
    const unread = left && !test
    if (unread) sum.unread += 1
    // What is assigned lies with its client now; here only the trace stays.
    db.insert('svInbox', { clientId: owner.clientId, number: owner.number, trackingId: p.responseId, name: p.name, hash, receiver: p.receiver, test, code: p.flags[0]?.code ?? null, text: problem ?? (p.data ? null : words(p.flags)), data: unread ? rest : null, unread, fetchedAt: new Date().toISOString(), fetchedBy: userId })
  })
}
/** Files nobody has taken care of do not stay for ever. */
export const forgetUnread = (db: Db): void => void db.run('UPDATE svInbox SET data = NULL, unread = 0 WHERE data IS NOT NULL AND fetchedAt < ?', [new Date(Date.now() - keptFor * 86_400_000).toISOString()])

/** Files of the firm that name a client which is deleted: by its numbers, or by the insurance number of somebody who works there. The answers of others stay, as long as they can be told apart. */
export function forgetInbox(db: Db, client: Client): void {
  const names = [...new Set([...employerNumbers(client), ...reportNumbers(client).account, ...employees(db, client.id, { who: 'all', date: '9999-12-31' }).flatMap((e) => e.svNumber ?? [])])]
  for (const row of db.all<{ id: number; data: Uint8Array }>('SELECT id, data FROM svInbox WHERE data IS NOT NULL')) {
    if (!named(row.data, names)) continue
    const rest = ofOthers(row.data, names)
    db.update('svInbox', row.id, { data: rest, unread: rest !== null })
  }
}
const named = (data: Uint8Array | string, names: string[]): boolean => names.some((n) => (typeof data === 'string' ? data.includes(n) : Buffer.from(data).includes(n)))
function ofOthers(data: Uint8Array, names: string[]): Uint8Array | null {
  try {
    const { answers } = readAnswers(data)
    const own = answers.filter((a) => named(JSON.stringify(a), names))
    const rest = withoutAnswers(data, own)
    return own.length < answers.length && !named(rest, names) ? rest : null
  } catch {
    // Not to be read, so not to be told apart.
    return null
  }
}

const busy = new Set<string>()
const asked = 'payroll.svAsked'
/** Worth no word: done, nothing there, more to come. */
const usual = new Set(['I000', 'I001', 'I003'])
export interface Fetched extends Sum {
  /** Servers that want a pause first, with the time of day from which on they answer again. */
  later: string | null
}
/** Asks every box, stores what is there and then acknowledges it. What is not acknowledged comes again and is recognised. A box or a file that fails stops none of the others. */
export async function fetchAnswers(db: Db, client: Client, userId: number): Promise<Fetched> {
  const owner = ownerOf(db, client)
  const missing = missingFor(db, client)
  if (missing.length) throw new AppError(`Abholen geht noch nicht. Es fehlt: ${missing.join(', ')}.`)
  if (busy.has(owner.number)) throw new AppError('Für diesen Absender läuft gerade eine Abholung.')
  busy.add(owner.number)
  const sum: Sum = { added: 0, others: 0, unread: 0, tests: 0, refused: [], problems: [], notes: [] }
  const s = transportSettings(db)
  const by = identity(db, owner)!
  const say = (server: Server, message: Parameters<typeof talk>[1]) => talk(addressOf(s, server), message, by)
  const remark = (server: Server, flags: Flag[]) => {
    const list = flags.filter((f) => !f.code.startsWith('E') && !usual.has(f.code))
    if (list.length) sum.notes.push(`${servers[server].name}: ${words(list)}`)
  }
  const askBox = async (server: Server, procedure: string | null, note: (at: string | undefined) => void) => {
    note(new Date().toISOString())
    for (let round = 0; round < rounds; round++) {
      const answer = await say(server, askMessage(head(server, owner.number, s.test), procedure)).catch((error) => {
        if (error instanceof NotSent) note(undefined)
        throw error
      })
      if (isError(answer.flags)) throw new AppError(words(answer.flags))
      remark(server, answer.flags)
      const got: string[] = []
      for (const p of answer.packages) {
        try {
          await keep(db, owner, p, { client, test: s.test, userId, sum })
          got.push(p.responseId)
        } catch (error) {
          console.error('payroll.fetch', error)
          sum.problems.push(`${p.name || p.trackingId}: Die Datei ließ sich nicht speichern und kommt beim nächsten Abholen wieder.`)
        }
      }
      for (let at = 0; at < got.length; at += receiptSize) {
        const ids = got.slice(at, at + receiptSize)
        const receipt = await say(server, receiptMessage(head(server, owner.number, s.test), ids))
        if (isError(receipt.flags)) throw new AppError(words(receipt.flags))
        const now = new Date().toISOString()
        db.tx(() => ids.forEach((id) => db.run('UPDATE svInbox SET acknowledgedAt = ? WHERE number = ? AND trackingId = ? AND acknowledgedAt IS NULL', [now, owner.number, id])))
      }
      // The pension insurance hands out ten files at a time until none is left (Anlage 17, section 1.4.1).
      if (!got.length || !(answer.flags.some((x) => x.code === 'I003') || server === 'dsrv')) break
    }
  }
  let later: string | null = null
  try {
    const failed: string[] = []
    let reached = 0
    for (const { server, procedure } of boxes) {
      const key = [owner.number, server, procedure ?? '*', s.test ? 'T' : 'E'].join(' ')
      const times = getSetting<Record<string, string>>(db, asked, {})
      const next = times[key] ? Date.parse(times[key]) + pause[s.test ? 'test' : 'live'] * 60_000 : 0
      if (next > Date.now()) {
        later = localTime(new Date(next)).slice(11, 16)
        reached++
        continue
      }
      try {
        await askBox(server, procedure, (at) => db.tx(() => setSetting(db, asked, { ...getSetting<Record<string, string>>(db, asked, {}), [key]: at })))
        reached++
      } catch (error) {
        if (!(error instanceof AppError || error instanceof ExtraError)) throw error
        failed.push(`${servers[server].name}: ${error.message}`)
      }
    }
    if (!reached) throw new AppError(failed[0]!)
    sum.problems.push(...new Set(failed))
    return { ...sum, notes: [...new Set(sum.notes)], later }
  } finally {
    busy.delete(owner.number)
    writeAudit(db, userId, client.id, 'fetch', 'svInbox', owner.number, { ...sum })
  }
}
