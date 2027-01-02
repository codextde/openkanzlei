import { compactNumber, isVatId } from '../../../core/checks.ts'
import { addMonths, localDay, today } from '../../../core/dates.ts'
import { ossCountries } from '../../../core/vat/oss.ts'
import { getClient } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { Failures } from '../../jobs.ts'
import { AppError, type Client } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { notify } from '../portal/service.ts'
import { getSetting, setSetting } from '../system/settings.ts'
import { type CheckRhythm, vatSettings } from './service.ts'
import { askedLately, checkVatId, NoAnswer, ownMissing, ownVatId, refuseInDemo, statesAway, validity, type VatIdCheck } from './vatids.ts'
import { zmCodes } from './zm.ts'

/**
 * How we use the service of the BZSt (src/data/zm.json, evatr.use): one question after the other, no quick repetition but another
 * time of day, and not in the hours of its maintenance. It names no highest number; ten a minute is our own limit.
 */
export const pace = { perMinute: 10, pause: 3_000, from: 5, to: 23, retryHours: 3, tries: 5, offlineMinutes: 30 }

export type VatIdState = 'valid' | 'simple' | 'differs' | 'invalid' | 'form' | 'none'
export interface VatIdRow {
  vatId: string
  name: string | null
  city: string | null
  account: string | null
  /** Last booking of the last twelve months with this customer. */
  lastAt: string | null
  state: VatIdState
  check: VatIdCheck | null
  /** Waits for its turn. */
  waiting: boolean
  error: string | null
}
interface Known extends VatIdRow {
  createdAt: string
}

const stateOf = (vatId: string, check: VatIdCheck | null): VatIdState => {
  if (!isVatId(vatId)) return 'form'
  if (!check) return 'none'
  if (check.result === 'invalid') return 'invalid'
  if (Object.values(check.matches).includes('B')) return 'differs'
  return check.matches.name && check.matches.city ? 'valid' : 'simple'
}

/** Numbers of the customers with what is known about each; German ones are only counted, the BZSt does not confirm them. */
export function customerNumbers(db: Db, client: Client): { rows: Known[]; german: number } {
  const since = addMonths(today(), -12)
  const last = new Map(
    db
      .all<{ account: string; date: string }>('SELECT account, MAX(date) AS date FROM postings WHERE clientId = $id AND fiscalYearId IN (SELECT id FROM fiscalYears WHERE clientId = $id AND "end" >= $since) AND date >= $since AND account IN (SELECT account FROM partners WHERE clientId = $id AND kind = \'customer\' AND vatId <> \'\') GROUP BY account', { id: client.id, since })
      .map((r) => [r.account, r.date]),
  )
  const checks = new Map(
    // The confirmation of the BZSt counts more than a later look at VIES.
    readRows('Prüfung einer USt-IdNr.', db.all<Omit<VatIdCheck, 'matches'> & { matches: string }>(`SELECT id, vatId, service, at, result, code, message, requestId, name, city, matches, ${validity} FROM vatIdChecks WHERE clientId = ? ORDER BY service DESC, id`, [client.id]), (r) => [r.vatId, { ...r, matches: json<Record<string, string>>(r.matches, {}) }]),
  )
  const queue = new Map(db.all<{ vatId: string; nextAt: string | null; error: string | null }>('SELECT vatId, nextAt, error FROM vatIdQueue WHERE clientId = ?', [client.id]).map((q) => [q.vatId, q]))
  const rows = new Map<string, Known>()
  let german = 0
  const add = (text: string, more: Pick<Known, 'name' | 'city' | 'account' | 'lastAt' | 'createdAt'>) => {
    const vatId = compactNumber(text)
    if (vatId.startsWith('DE')) return void german++
    const known = rows.get(vatId)
    if (known) return void (more.lastAt && (known.lastAt ?? '') < more.lastAt && (known.lastAt = more.lastAt))
    const check = checks.get(vatId) ?? null
    rows.set(vatId, { vatId, ...more, check, state: stateOf(vatId, check), waiting: Boolean(queue.get(vatId)?.nextAt), error: queue.get(vatId)?.error ?? null })
  }
  for (const p of db.all<{ vatId: string; name: string; city: string | null; account: string; createdAt: string }>("SELECT vatId, name, city, account, createdAt FROM partners WHERE clientId = ? AND kind = 'customer' AND vatId <> '' ORDER BY name", [client.id])) add(p.vatId, { ...p, lastAt: last.get(p.account) ?? null })
  // Numbers typed into the entry itself, e.g. for a collective account.
  const typed = db.all<{ vatId: string; date: string }>(
    `SELECT e.vatId, MAX(p.date) AS date FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND p.date >= ? AND p.vatCode IN (${zmCodes.map(([code]) => `'${code}'`).join(',')}) AND e.vatId <> '' GROUP BY e.vatId ORDER BY e.vatId`,
    [client.id, since],
  )
  for (const t of typed) if (!compactNumber(t.vatId).startsWith('DE')) add(t.vatId, { name: null, city: null, account: null, lastAt: t.date, createdAt: t.date })
  return { rows: [...rows.values()], german }
}

/** Never asked, not in order, or without an answer so far. */
const isOpen = (r: VatIdRow): boolean => r.state !== 'form' && (r.state === 'none' || r.state === 'invalid' || r.state === 'differs' || (r.state === 'simple' && Boolean(r.name && r.city)) || r.error !== null)
const isProblem = (r: VatIdRow): boolean => r.state === 'invalid' || r.state === 'form' || r.state === 'differs' || (r.error !== null && !r.waiting)

export const firmRhythm = (db: Db): CheckRhythm => getSetting<CheckRhythm>(db, 'vat.idCheck', 'off')

export function vatIdView(db: Db, client: Client) {
  const { rows, german } = customerNumbers(db, client)
  return { items: rows.map(({ createdAt: _, ...r }) => r), german, own: ownVatId(client), waiting: rows.filter((r) => r.waiting).length, every: vatSettings(client).idCheck, firmEvery: firmRhythm(db), night: !serviceHours() }
}

function put(db: Db, clientId: number, numbers: string[], planned: boolean, userId: number | null): void {
  const now = new Date().toISOString()
  for (const vatId of numbers) {
    db.run(
      `INSERT INTO vatIdQueue (clientId, vatId, planned, nextAt, createdAt, userId) VALUES ($clientId, $vatId, $planned, $now, $now, $userId)
       ON CONFLICT DO UPDATE SET planned = MIN(planned, excluded.planned), nextAt = excluded.nextAt, tries = 0, error = NULL, createdAt = excluded.createdAt, userId = excluded.userId`,
      { clientId, vatId, planned, now, userId },
    )
  }
}

/** Puts numbers of a client on the list; the answers come one after the other. */
export function queueVatIds(db: Db, client: Client, which: 'open' | 'all', userId: number | null): number {
  refuseInDemo(db)
  if (!ownVatId(client)) throw new AppError(ownMissing)
  const numbers = customerNumbers(db, client).rows.filter((r) => r.state !== 'form' && (which === 'all' || isOpen(r))).map((r) => r.vatId)
  if (numbers.length === 0) throw new AppError('Es gibt gerade nichts zu prüfen.')
  put(db, client.id, numbers, false, userId)
  return numbers.length
}
export const stopVatIds = (db: Db, clientIds: number[]): void => void (clientIds.length && db.run(`DELETE FROM vatIdQueue WHERE nextAt IS NOT NULL AND clientId IN (${clientIds.map(Number).join(',')})`))

const months = { month: 1, quarter: 3, year: 12 } as const
/** Once a day: numbers whose confirmation is too old, of customers with a booking in the last twelve months or new ones. */
function plan(db: Db): void {
  if (getSetting<string>(db, 'vat.idPlanned', '') === today()) return
  setSetting(db, 'vat.idPlanned', today())
  const firm = firmRhythm(db)
  const active = addMonths(today(), -12)
  const stuck = new Date(Date.now() - 7 * 86_400_000).toISOString()
  const failed = new Failures('Prüfung der USt-IdNr. der Kunden')
  for (const { id } of db.all<{ id: number }>("SELECT id FROM clients WHERE archived = 0 AND vatId <> '' ORDER BY number")) {
    try {
      const client = getClient(db, id)
      const wanted = vatSettings(client).idCheck
      const every = wanted === 'firm' ? firm : wanted
      if (every === 'off' || !ownVatId(client)) continue
      const old = addMonths(today(), -months[every])
      const rows = customerNumbers(db, client).rows.filter((r) => r.state !== 'form' && !r.waiting && (r.lastAt !== null || r.createdAt >= active) && (!r.check || r.check.service !== 'evatr' || localDay(r.check.at) <= old))
      // What got no answer five times rests for a week.
      const resting = new Set(db.all<{ vatId: string }>('SELECT vatId FROM vatIdQueue WHERE clientId = ? AND createdAt > ?', [id, stuck]).map((q) => q.vatId))
      db.tx(() => put(db, id, rows.filter((r) => !resting.has(r.vatId)).map((r) => r.vatId), true, null))
    } catch (error) {
      failed.add(id, error)
    }
  }
  failed.report(db)
}
/** The next run looks again at once, not tomorrow. */
export const replan = (db: Db): void => setSetting(db, 'vat.idPlanned', '')

const berlin = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: 'numeric', hourCycle: 'h23' })
const serviceHours = (): boolean => {
  const hour = Number.parseInt(berlin.format(new Date()), 10)
  return hour >= pace.from && hour < pace.to
}
const inMs = (ms: number) => new Date(Date.now() + ms).toISOString()

interface Waiting {
  id: number
  clientId: number
  vatId: string
  planned: number
  tries: number
  userId: number | null
}

async function work(db: Db): Promise<void> {
  if (!serviceHours()) return
  const due = () => db.one<Waiting>('SELECT id, clientId, vatId, planned, tries, userId FROM vatIdQueue WHERE nextAt <= ? ORDER BY planned, nextAt, id LIMIT 1', [new Date().toISOString()])
  if (!due()) return
  const away = await statesAway()
  const asked = new Set<number>()
  for (let next = due(); next && askedLately() < pace.perMinute; next = due()) {
    const country = next.vatId.slice(0, 2)
    if (away.has(country)) {
      db.run('UPDATE vatIdQueue SET nextAt = ?, error = ? WHERE substr(vatId, 1, 2) = ? AND nextAt IS NOT NULL', [inMs(pace.retryHours * 3_600_000), `Die Behörde von ${ossCountries.find((c) => c.code === country)?.name ?? country} antwortet gerade nicht. Es geht später von selbst weiter.`, country])
      continue
    }
    if (asked.size && pace.pause) await Bun.sleep(pace.pause)
    asked.add(next.id)
    // Put back before asking: whatever goes wrong, the same question does not go out every minute.
    db.run('UPDATE vatIdQueue SET nextAt = ? WHERE id = ?', [inMs(pace.offlineMinutes * 60_000), next.id])
    try {
      const client = getClient(db, next.clientId)
      const before = db.value<string>("SELECT result FROM vatIdChecks WHERE clientId = ? AND vatId = ? AND service = 'evatr' ORDER BY id DESC LIMIT 1", [next.clientId, next.vatId])
      const { result, message } = await checkVatId(db, client, { vatId: next.vatId, service: 'evatr' }, next.userId)
      db.remove('vatIdQueue', next.id)
      if (next.planned && result === 'invalid' && before !== 'invalid') notify(db, { clientId: next.clientId, to: 'firm', permission: 'steuern:read', title: `USt-IdNr. ${next.vatId} ist ${before ? 'nicht mehr' : 'nicht'} gültig`, text: `${client.name}: ${message ?? ''}`, href: `/m/${next.clientId}/zm?tab=nummern` })
    } catch (error) {
      if (!(error instanceof AppError)) throw error
      const reason = error instanceof NoAnswer ? error.reason : 'own'
      if (reason === 'limit') return void db.run('UPDATE vatIdQueue SET nextAt = ? WHERE id = ?', [inMs(0), next.id])
      if (reason === 'offline') return void db.run('UPDATE vatIdQueue SET nextAt = MAX(nextAt, ?), error = ? WHERE nextAt IS NOT NULL', [inMs(pace.offlineMinutes * 60_000), error.message])
      // With a wrong number of its own every question of this client gets the same answer.
      if (reason === 'own') db.run('UPDATE vatIdQueue SET nextAt = NULL, error = ? WHERE clientId = ?', [error.message, next.clientId])
      else db.run('UPDATE vatIdQueue SET tries = tries + 1, nextAt = ?, error = ? WHERE id = ?', [next.tries + 1 >= pace.tries ? null : inMs(pace.retryHours * 3_600_000), error.message, next.id])
    }
  }
}

const working = new WeakMap<Db, Promise<void>>()
/** Asks for the numbers whose turn it is. Runs once at a time; a second call waits for the first. */
export function workVatIds(db: Db): Promise<void> {
  const running = working.get(db)
  if (running) return running
  const mine = work(db).finally(() => working.delete(db))
  working.set(db, mine)
  return mine
}
/** Every minute: what the schedule wants, and what is waiting. */
export async function runVatIds(db: Db): Promise<void> {
  if (getSetting<boolean>(db, 'demo', false)) return
  plan(db)
  await workVatIds(db)
}

export interface FirmVatIds {
  clientId: number
  clientName: string
  clientNumber: number
  own: boolean
  total: number
  bad: number
  differs: number
  open: number
  waiting: number
  lastAt: string | null
}
/** All clients with customers in other member states, and every number that is not in order. */
export function firmVatIds(db: Db, clients: Client[]) {
  const problems: (VatIdRow & { clientId: number; clientName: string; clientNumber: number })[] = []
  const list = clients.flatMap((client): FirmVatIds[] => {
    const { rows } = customerNumbers(db, client)
    if (rows.length === 0) return []
    const base = { clientId: client.id, clientName: client.name, clientNumber: client.number }
    problems.push(...rows.filter(isProblem).map(({ createdAt: _, ...r }) => ({ ...r, ...base })))
    const count = (test: (r: VatIdRow) => boolean) => rows.filter(test).length
    const lastAt = rows.reduce<string | null>((max, r) => (r.check && r.check.at > (max ?? '') ? r.check.at : max), null)
    return [{ ...base, own: ownVatId(client) !== null, total: rows.length, bad: count((r) => r.state === 'invalid' || r.state === 'form'), differs: count((r) => r.state === 'differs'), open: count((r) => r.state === 'none'), waiting: count((r) => r.waiting), lastAt }]
  })
  return { clients: list, problems, every: firmRhythm(db), night: !serviceHours() }
}

/** Puts the numbers of many clients on the list. */
export function queueFirm(db: Db, clients: Client[], which: 'open' | 'all', userId: number | null): { queued: number; clients: number; without: number } {
  refuseInDemo(db)
  const result = { queued: 0, clients: 0, without: 0 }
  for (const client of clients) {
    const numbers = customerNumbers(db, client).rows.filter((r) => r.state !== 'form' && (which === 'all' || isOpen(r))).map((r) => r.vatId)
    if (numbers.length === 0) continue
    if (!ownVatId(client)) {
      result.without++
      continue
    }
    put(db, client.id, numbers, false, userId)
    result.queued += numbers.length
    result.clients++
  }
  if (result.queued === 0) throw new AppError(result.without ? 'Den Mandanten mit offenen Nummern fehlt die eigene USt-IdNr. in den Stammdaten.' : 'Es gibt gerade nichts zu prüfen.')
  return result
}
