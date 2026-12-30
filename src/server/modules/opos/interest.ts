import { addDays, formatDate, today, year } from '../../../core/dates.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { allocate, sum } from '../../../core/money.ts'
import { defaultAccounts } from '../../../core/opos/accounts.ts'
import { claimableSince, defaultInterest, defaultPoints, defaultStart, flatFee, type InterestStep } from '../../../core/opos/interest.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { saveDocument } from '../files/service.ts'
import { getChart } from '../ledger/chart.ts'
import { deleteEntry, type Partner, post, reverseEntry } from '../ledger/service.ts'
import { termsOf } from './accounts.ts'
import { interestOrigin, type MatchRow, matchesOf, settingsOf } from './engine.ts'
import { interestPdf } from './interestLetter.ts'
import { type Item, items } from './service.ts'

/** Open amount of an item from each day on. */
function openSteps(db: Db, item: Pick<Item, 'id' | 'amount' | 'posted'>): { from: string; amount: number }[] {
  const changes = new Map<string, number>([[item.posted, Math.abs(item.amount)]])
  const add = (day: string, by: number) => changes.set(day, (changes.get(day) ?? 0) + by)
  for (const m of matchesOf(db, item.id) as MatchRow[]) {
    if (m.until !== null && m.until <= m.date) continue
    add(m.date, -m.amount)
    if (m.until) add(m.until, m.amount)
  }
  let amount = 0
  return [...changes].sort(([a], [b]) => a.localeCompare(b)).map(([from, by]) => ({ from, amount: (amount += by) }))
}

/** First and last dunning letter of each item. */
export const letterDates = (db: Db, clientId: number, until: string) =>
  new Map(
    db.all<{ itemId: number; first: string; last: string }>(
      `SELECT l.itemId, MIN(r.date) AS first, MAX(CASE WHEN l.level > l.levelBefore THEN r.date END) AS last FROM opDunningLines l JOIN opDunningLetters t ON t.id = l.letterId JOIN opDunningRuns r ON r.id = t.runId
       WHERE r.clientId = ? AND r.cancelledAt IS NULL AND l.itemId IS NOT NULL AND r.date <= ? GROUP BY l.itemId`,
      [clientId, until],
    ).map((r) => [r.itemId, r]),
  )
export const firstReminders = (db: Db, clientId: number, until = today()): Map<number, string> => new Map([...letterDates(db, clientId, until)].map(([id, r]) => [id, r.first]))

// A statement lives as long as one of its entries does. So it also ends when somebody deletes or reverses the entry in the journal.
const live = `EXISTS (SELECT 1 FROM entries e WHERE e.clientId = s.clientId AND e.origin = '${interestOrigin}' || s.id AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.clientId = e.clientId AND r.origin = 'reversal:' || e.id))`

/** What interest statements already charged for an item. */
export function charged(db: Db, itemId: number): { until: string | null; flatFee: boolean } {
  const row = db.one<{ until: string | null; flatFee: number | null }>(`SELECT MAX(l.until) AS until, MAX(l.flatFee) AS flatFee FROM opInterestLines l JOIN opInterest s ON s.id = l.statementId WHERE l.itemId = ? AND ${live}`, [itemId])
  return { until: row?.until ?? null, flatFee: Boolean(row?.flatFee) }
}
export const isInterest = (db: Db, item: Pick<Item, 'entryId'>): boolean => db.value('SELECT 1 FROM entries WHERE id = ? AND origin LIKE ?', [item.entryId, `${interestOrigin}%`]) !== null

/** Default interest of one item up to a day, without what is already charged. */
export function itemInterest(db: Db, client: Client, item: Item, consumer: boolean, firstReminder: string | null, until: string): { total: number; from: string | null; steps: InterestStep[] } {
  // § 289 BGB: no interest on default interest.
  const start = isInterest(db, item) ? null : defaultStart(item.dueDate, settingsOf(client).interestFrom, consumer, firstReminder)
  if (!start) return { total: 0, from: null, steps: [] }
  const before = charged(db, item.id).until
  const from = [start, claimableSince(until), before ? addDays(before, 1) : ''].sort().at(-1)!
  return { from, ...defaultInterest(openSteps(db, item), from, until, defaultPoints(consumer)) }
}

export interface InterestLine {
  itemId: number
  doc1: string | null
  date: string
  dueDate: string
  /** First and last day with interest. */
  from: string
  to: string
  days: number
  open: number
  interest: number
  flatFee: number
  steps: InterestStep[]
}
export interface InterestClaim {
  account: string
  partnerId: number
  name: string
  consumer: boolean
  points: number
  lines: InterestLine[]
  interest: number
  flatFee: number
  total: number
  /** No letters to this customer. */
  blocked: boolean
  /** Below the smallest sum we write a letter for. */
  small: boolean
}

/** Default interest nobody has charged yet, also on invoices that were paid late (§ 288 BGB). */
export function interestClaims(db: Db, client: Client, until: string, withFlatFee: boolean, account?: string): InterestClaim[] {
  const reminders = firstReminders(db, client.id, until)
  const settledOn = new Map(db.all<{ id: number; day: string }>('SELECT debitId AS id, MAX(date) AS day FROM opMatches WHERE clientId = ? AND until IS NULL GROUP BY debitId', [client.id]).map((r) => [r.id, r.day]))
  const late = items(db, client.id, { kind: 'customer', account, asOf: until, settled: true }).filter(
    (i) => i.amount > 0 && i.type !== 'payment' && i.collectionAt === null && i.dueDate < until && (i.open > 0 || (settledOn.get(i.id) ?? '') > i.dueDate),
  )
  return [...Map.groupBy(late, (i) => i.account)].flatMap(([nr, list]) => {
    const partner = db.one<Partner>('SELECT * FROM partners WHERE clientId = ? AND account = ?', [client.id, nr])!
    const { consumer } = termsOf(db, partner)
    const lines = list.flatMap((item): InterestLine[] => {
      const { total, steps } = itemInterest(db, client, item, consumer, reminders.get(item.id) ?? null, until)
      if (total === 0) return []
      const shares = allocate(total, steps.map((s) => s.interest))
      return [{
        itemId: item.id, doc1: item.doc1 ?? item.text, date: item.date, dueDate: item.dueDate, from: steps[0]!.from, to: steps.at(-1)!.to, days: sum(steps.map((s) => s.days)), open: item.open, interest: total,
        flatFee: withFlatFee && !consumer && !charged(db, item.id).flatFee ? flatFee : 0, steps: steps.map((s, n) => ({ ...s, interest: shares[n]! })),
      }]
    })
    if (lines.length === 0) return []
    const [interest, fees] = [sum(lines.map((l) => l.interest)), sum(lines.map((l) => l.flatFee))]
    return [{ account: nr, partnerId: partner.id, name: partner.name, consumer, points: defaultPoints(consumer), lines, interest, flatFee: fees, total: interest + fees, blocked: Boolean(partner.dunningBlocked), small: interest + fees < settingsOf(client).minAmount }]
  })
}

export interface InterestInput {
  /** Day of the letter and of the booking. */
  date: string
  until: string
  payUntil: string
  flatFee: boolean
}
function checkDates(i: InterestInput): void {
  if (i.until > i.date) throw new AppError('Zinsen lassen sich höchstens bis zum Tag des Schreibens berechnen.', 'until')
  if (i.payUntil < i.date) throw new AppError('Die Zahlungsfrist liegt vor dem Schreiben.', 'payUntil')
}

export function interestPreview(db: Db, client: Client, account: string, i: InterestInput): Promise<Uint8Array> {
  checkDates(i)
  const [claim] = interestClaims(db, client, i.until, i.flatFee, account)
  if (!claim) throw new AppError('Für dieses Konto sind keine Zinsen zu berechnen.')
  return interestPdf(db, client, claim, i, 'Entwurf')
}

/** One statement per customer: letter, filing and booking. */
export async function createInterest(db: Db, client: Client, i: InterestInput & { accounts: string[] }, userId: number | null): Promise<number[]> {
  checkDates(i)
  const read = () => interestClaims(db, client, i.until, i.flatFee).filter((c) => i.accounts.includes(c.account))
  const claims = read()
  if (claims.length === 0) throw new AppError('Für diese Auswahl sind keine Zinsen zu berechnen.')
  const nextNumber = () => 1 + db.value<number>("SELECT COUNT(*) FROM opInterest WHERE clientId = ? AND number LIKE 'Z' || ? || '-%'", [client.id, year(i.date)])!
  const first = nextNumber()
  const numbers = claims.map((_, n) => `Z${year(i.date)}-${first + n}`)
  const files = await Promise.all(claims.map((claim, n) => interestPdf(db, client, claim, i, numbers[n]!)))
  return db.tx(() => {
    if (nextNumber() !== first || JSON.stringify(read()) !== JSON.stringify(claims)) throw new AppError('Die Buchungen haben sich gerade geändert. Bitte noch einmal erstellen.')
    const chart = getChart(db, client)
    return claims.map((claim, n) => {
      const number = numbers[n]!
      const documentId = saveDocument(db, { clientId: client.id, name: `Zinsabrechnung ${number}.pdf`, mime: 'application/pdf', bytes: files[n]!, kind: 'letter', status: 'filed', folder: 'Mahnungen', title: `Zinsabrechnung ${claim.name}`, number, date: i.date, partnerId: claim.partnerId, partnerName: claim.name, amount: claim.total, source: 'opos', userId })
      const id = db.insert('opInterest', { clientId: client.id, number, date: i.date, until: i.until, payUntil: i.payUntil, account: claim.account, name: claim.name, interest: claim.interest, flatFee: claim.flatFee, documentId, createdAt: new Date().toISOString(), createdBy: userId })
      for (const l of claim.lines) db.insert('opInterestLines', { statementId: id, itemId: l.itemId, doc1: l.doc1, since: l.from, until: i.until, interest: l.interest, flatFee: l.flatFee })
      const base = { date: i.date, side: 'S', account: claim.account, doc1: number, dueDate: i.payUntil, documentId, origin: `${interestOrigin}${id}` } as const
      const accounts = defaultAccounts[client.chart]
      const entries: EntryInput[] = [{ ...base, amount: claim.interest, contra: chart.std(accounts.interest), text: `Verzugszinsen bis ${formatDate(i.until)}` }]
      if (claim.flatFee) entries.push({ ...base, amount: claim.flatFee, contra: chart.std(accounts.flatFee), text: 'Pauschale § 288 Abs. 5 BGB' })
      post(db, client.id, entries, { userId })
      return id
    })
  })
}

export interface InterestStatement {
  id: number
  number: string
  date: string
  until: string
  payUntil: string
  account: string
  name: string
  interest: number
  flatFee: number
  documentId: number | null
  open: number
  state: 'open' | 'paid' | 'cancelled'
}
export function interestStatements(db: Db, clientId: number): InterestStatement[] {
  return db
    .all<Omit<InterestStatement, 'state'> & { live: number }>(
      `SELECT s.id, s.number, s.date, s.until, s.payUntil, s.account, s.name, s.interest, s.flatFee, s.documentId, ${live} AS live,
         (SELECT COALESCE(SUM(i.rest), 0) FROM entries e JOIN opItems i ON i.entryId = e.id WHERE e.clientId = s.clientId AND e.origin = '${interestOrigin}' || s.id) AS open
       FROM opInterest s WHERE s.clientId = ? ORDER BY s.date DESC, s.id DESC`,
      [clientId],
    )
    .map(({ live: lives, ...s }) => ({ ...s, state: !lives ? 'cancelled' : s.open === 0 ? 'paid' : 'open' }))
}

/** Takes a statement back: deletes its entries, or reverses them in locked books. The letter stays filed. */
export function cancelInterest(db: Db, client: Client, id: number, userId: number | null): void {
  db.tx(() => {
    const statement = interestStatements(db, client.id).find((s) => s.id === id)
    if (!statement) throw new AppError('Diese Zinsabrechnung gibt es nicht.', undefined, 404)
    if (statement.state === 'cancelled') throw new AppError('Diese Zinsabrechnung ist schon storniert.')
    if (statement.open !== statement.interest + statement.flatFee) throw new AppError('Auf diese Abrechnung ist schon Geld verbucht. Bitte zuerst den Ausgleich in den offenen Posten lösen.')
    const later = db.value<string>(`SELECT s.number FROM opInterest s JOIN opInterestLines l ON l.statementId = s.id WHERE s.id > $id AND l.itemId IN (SELECT itemId FROM opInterestLines WHERE statementId = $id) AND ${live} LIMIT 1`, { id })
    if (later) throw new AppError(`Die Abrechnung ${later} baut darauf auf. Bitte erst diese stornieren.`)
    for (const entry of db.all<{ id: number; journalNo: number | null }>('SELECT id, journalNo FROM entries WHERE clientId = ? AND origin = ?', [client.id, `${interestOrigin}${id}`])) {
      if (entry.journalNo === null) deleteEntry(db, client.id, entry.id, userId)
      else if (db.value('SELECT 1 FROM entries WHERE reversalOf = ?', [entry.id]) === null) reverseEntry(db, client.id, entry.id, { userId })
    }
  })
}
