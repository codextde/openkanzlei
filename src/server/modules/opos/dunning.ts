import { addDays, formatDate } from '../../../core/dates.ts'
import { formatEuro, sum } from '../../../core/money.ts'
import { overdueDays } from '../../../core/opos/aging.ts'
import { dunningLines, type Skip } from '../../../core/opos/dunning.ts'
import { defaultPoints, flatFee } from '../../../core/opos/interest.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import type { Partner } from '../ledger/service.ts'
import { termsOf } from './accounts.ts'
import { settingsOf } from './engine.ts'
import { charged, isInterest, itemInterest, letterDates } from './interest.ts'
import { items } from './service.ts'

export interface LetterLine {
  itemId: number
  doc1: string | null
  text: string | null
  date: string
  dueDate: string
  days: number
  amount: number
  open: number
  level: number
  levelBefore: number
  interest: number
  interestFrom: string | null
  flatFee: number
}
export interface Letter {
  account: string
  partnerId: number | null
  name: string
  email: string | null
  consumer: boolean
  level: number
  lines: LetterLine[]
  open: number
  interest: number
  points: number
  fee: number
  flatFee: number
  total: number
  payUntil: string
  /** Everything open on the account, also what is not due yet. */
  balance: number
  creditLimit: number | null
}
export interface Skipped {
  account: string
  name: string
  open: number
  days: number
  reason: Skip
}

/** What a dunning run on that day would send, and who is left out and why. */
export function preview(db: Db, client: Client, date: string, without: number[] = []): { letters: Letter[]; skipped: Skipped[] } {
  const settings = settingsOf(client)
  const sent = letterDates(db, client.id, date)
  const groups = Map.groupBy(items(db, client.id, { kind: 'customer', asOf: date }), (i) => i.account)
  const letters: Letter[] = []
  const skipped: Skipped[] = []
  for (const [account, list] of groups) {
    const late = list.filter((i) => i.open > 0 && i.dueDate < date)
    if (late.length === 0) continue
    const partner = db.one<Partner>('SELECT * FROM partners WHERE clientId = ? AND account = ?', [client.id, account])!
    const skip = (reason: Skip) => skipped.push({ account, name: partner.name, open: sum(late.map((i) => i.open)), days: Math.max(...late.map((i) => overdueDays(i.dueDate, date))), reason })
    if (partner.dunningBlocked) {
      skip('partner')
      continue
    }
    const plan = dunningLines(
      late.map((i) => ({ id: i.id, dueDate: i.dueDate, open: i.open, level: i.dunningLevel, lastLetter: sent.get(i.id)?.last ?? null, blocked: i.dunningBlocked || i.collectionAt !== null || without.includes(i.id) })),
      settings.levels, date,
    )
    if (!plan.some((p) => p.raised)) {
      const rest = late.filter((i) => i.collectionAt === null)
      const free = rest.filter((i) => !i.dunningBlocked && !without.includes(i.id))
      skip(rest.length === 0 ? 'collection' : free.length === 0 ? 'item' : free.every((i) => i.dunningLevel >= 3) ? 'done' : free.some((i) => i.dunningLevel > 0) ? 'waiting' : 'early')
      continue
    }
    const { consumer, creditLimit } = termsOf(db, partner)
    const level = Math.max(...plan.map((p) => p.level))
    const rule = settings.levels[level - 1]!
    const lines = plan.map((p): LetterLine => {
      const item = late.find((i) => i.id === p.id)!
      const interest = rule.interest ? itemInterest(db, client, item, consumer, sent.get(item.id)?.first ?? null, date) : null
      const flat = settings.flatFeeLevel > 0 && level >= settings.flatFeeLevel && !consumer && item.type !== 'payment' && !isInterest(db, item) && !charged(db, item.id).flatFee ? flatFee : 0
      return { itemId: item.id, doc1: item.doc1, text: item.text, date: item.date, dueDate: item.dueDate, days: overdueDays(item.dueDate, date), amount: item.amount, open: item.open, level: p.level, levelBefore: item.dunningLevel, interest: interest?.total ?? 0, interestFrom: interest?.total ? interest.from : null, flatFee: flat }
    })
    // Credits are taken off, so that nobody is reminded of money they already paid.
    const credits = list.filter((i) => i.open < 0).map((i): LetterLine => ({ itemId: i.id, doc1: i.doc1, text: i.text, date: i.date, dueDate: i.dueDate, days: 0, amount: i.amount, open: i.open, level: 0, levelBefore: 0, interest: 0, interestFrom: null, flatFee: 0 }))
    const open = sum([...lines, ...credits].map((l) => l.open))
    if (open < settings.minAmount) {
      skip(open <= 0 ? 'credit' : 'small')
      continue
    }
    const flat = sum(lines.map((l) => l.flatFee))
    // § 288 Abs. 5 Satz 3 BGB: the flat fee counts towards the cost of the letter.
    const fee = flat > 0 ? 0 : rule.fee
    const interest = sum(lines.map((l) => l.interest))
    letters.push({ account, partnerId: partner.id, name: partner.name, email: partner.email, consumer, level, lines: [...lines, ...credits], open, interest, points: defaultPoints(consumer), fee, flatFee: flat, total: open + interest + fee + flat, payUntil: addDays(date, rule.payWithin), balance: sum(list.map((i) => i.open)), creditLimit })
  }
  return { letters, skipped }
}

export const fill = (text: string, letter: Pick<Letter, 'payUntil' | 'total'>): string => text.replaceAll('{frist}', formatDate(letter.payUntil)).replaceAll('{summe}', formatEuro(letter.total))

/** Writes the run into the books of the dunning: letters, lines, and the new level of each item. */
export function saveRun(db: Db, client: Client, date: string, letters: { letter: Letter; documentId: number }[], userId: number | null): number {
  const runId = db.insert('opDunningRuns', { clientId: client.id, date, createdAt: new Date().toISOString(), createdBy: userId })
  for (const { letter, documentId } of letters) {
    const letterId = db.insert('opDunningLetters', { runId, account: letter.account, partnerId: letter.partnerId, name: letter.name, email: letter.email, level: letter.level, open: letter.open, interest: letter.interest, fee: letter.fee, flatFee: letter.flatFee, payUntil: letter.payUntil, documentId })
    for (const l of letter.lines) {
      db.insert('opDunningLines', { letterId, itemId: l.itemId, doc1: l.doc1, date: l.date, dueDate: l.dueDate, open: l.open, interest: l.interest, flatFee: l.flatFee, level: l.level, levelBefore: l.levelBefore })
      if (l.level > l.levelBefore) db.update('opItems', l.itemId, { dunningLevel: l.level })
    }
  }
  return runId
}

export interface RunRow {
  id: number
  date: string
  createdAt: string
  createdBy: string | null
  cancelledAt: string | null
  letters: number
  sent: number
  open: number
  extra: number
}
export const runs = (db: Db, clientId: number) =>
  db.all<RunRow>(
    `SELECT r.id, r.date, r.createdAt, u.name AS createdBy, r.cancelledAt, COUNT(l.id) AS letters, COUNT(l.sentAt) AS sent, COALESCE(SUM(l.open), 0) AS open, COALESCE(SUM(l.interest + l.fee + l.flatFee), 0) AS extra
     FROM opDunningRuns r LEFT JOIN opDunningLetters l ON l.runId = r.id LEFT JOIN users u ON u.id = r.createdBy WHERE r.clientId = ? GROUP BY r.id ORDER BY r.date DESC, r.id DESC`,
    [clientId],
  )

export interface LetterRow {
  id: number
  account: string
  name: string
  email: string | null
  level: number
  open: number
  interest: number
  fee: number
  flatFee: number
  payUntil: string
  documentId: number | null
  sentAt: string | null
  sentTo: string | null
}
export function run(db: Db, clientId: number, id: number) {
  const row = runs(db, clientId).find((r) => r.id === id)
  if (!row) throw new AppError('Diesen Mahnlauf gibt es nicht.', undefined, 404)
  return { ...row, list: db.all<LetterRow>('SELECT * FROM opDunningLetters WHERE runId = ? ORDER BY level DESC, name', [id]) }
}

/** Takes a run back: the items return to the level they had. */
export function cancelRun(db: Db, clientId: number, id: number, userId: number | null): void {
  const row = run(db, clientId, id)
  if (row.cancelledAt) throw new AppError('Dieser Mahnlauf ist schon zurückgenommen.')
  const later = db.value<string>(
    `SELECT r.date FROM opDunningRuns r JOIN opDunningLetters t ON t.runId = r.id JOIN opDunningLines l ON l.letterId = t.id
     WHERE r.clientId = $clientId AND r.cancelledAt IS NULL AND r.id > $id AND l.level > l.levelBefore AND l.itemId IN (SELECT x.itemId FROM opDunningLines x JOIN opDunningLetters y ON y.id = x.letterId WHERE y.runId = $id) LIMIT 1`,
    { clientId, id },
  )
  if (later) throw new AppError(`Der Mahnlauf vom ${formatDate(later)} baut darauf auf. Bitte erst diesen zurücknehmen.`)
  for (const l of db.all<{ itemId: number; levelBefore: number }>('SELECT l.itemId, l.levelBefore FROM opDunningLines l JOIN opDunningLetters t ON t.id = l.letterId WHERE t.runId = ? AND l.itemId IS NOT NULL AND l.level > l.levelBefore', [id])) db.update('opItems', l.itemId, { dunningLevel: l.levelBefore })
  db.update('opDunningRuns', id, { cancelledAt: new Date().toISOString(), cancelledBy: userId })
}
