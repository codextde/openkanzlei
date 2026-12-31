import { addDays, addMonths, startOfMonth, today } from '../../../core/dates.ts'
import { cashLimit } from '../../../core/cash/limit.ts'
import { coins, notes, type Pieces } from '../../../core/cash/lines.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoEnd, foodRate } from '../../demo.ts'
import { post } from '../ledger/service.ts'
import { settleCards } from './cards.ts'
import { type Book, balanceAt, getBook, saveBook } from './books.ts'
import { demoArchive, demoUnit } from './demoArchive.ts'
import { checkPending } from './devices.ts'
import { closeDays, saveCount, transfer } from './closing.ts'
import { insertEntry, saveEntry } from './entries.ts'
import { saveReport } from './reports.ts'
import { saveTill } from './tills.ts'

/** Notes and coins that add up to an amount. */
function piecesFor(amount: number): Pieces {
  const pieces: Pieces = {}
  let rest = amount
  for (const value of [...notes.slice(1), ...coins]) {
    const n = Math.floor(rest / value)
    if (n) (pieces[value] = n, (rest -= n * value))
  }
  return pieces
}

/** Hofladen Petersen: a conversion paid in cash in two parts. Only once the limit holds, from 10 July 2027. */
function overLimit(db: Db, userId: number | null): void {
  const day = addDays(demoEnd(), -20)
  if (addDays(day, -6) < cashLimit.from) return
  const part = (date: string, amount: number, text: string) => ({ date, amount, side: 'S' as const, account: '4809', contra: '1000', taxKey: '9', doc1: '2027-118', text })
  post(db, demoClient(db, 'petersen').id, [
    { date: addDays(day, -6), amount: 12_000_00, side: 'S', account: '1000', contra: '1890', text: 'Bareinlage für den Umbau' },
    part(addDays(day, -6), 6_500_00, 'Umbau Verkaufsraum, Anzahlung'), part(day, 5_400_00, 'Umbau Verkaufsraum, Rest'),
  ], { userId, origin: 'manual' })
}

/** Café Linde: the weekly takings already booked become cash lines, small purchases and card sales of the last weeks come on top. */
export async function demo(db: Db): Promise<void> {
  const client = demoClient(db, 'linde')
  const end = demoEnd()
  const start = startOfMonth(addMonths(end, -1))
  const userId = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")
  overLimit(db, userId)
  const opening = db.value<number>("SELECT SUM(debit - credit) FROM postings WHERE clientId = ? AND account = '1600' AND date < ? AND (phase <> 'open' OR fiscalYearId = (SELECT id FROM fiscalYears WHERE clientId = ? ORDER BY start LIMIT 1))", [client.id, start, client.id]) ?? 0
  const id = saveBook(db, client, { name: 'Ladenkasse', account: '1600', start, opening, kind: 'till', transfer: 'day', cardAccount: null, costCenter: null, active: true })
  const book: Book = getBook(db, client.id, id)
  const enter = (date: string, amount: number, text: string, account: string | null, taxKey: string | null = null, receipt: string | null = null) => saveEntry(db, client, book, { date, amount, text, receipt, splits: [{ account, taxKey, amount }], costCenter: null, documentId: null }, userId)

  // What the weeks before left in the drawer goes to the bank first.
  enter(start, -(opening - 650_00), 'Bestand der letzten Monate zur Bank gebracht', '1460')

  const booked = db.all<{ id: number; date: string; amount: number; account: string; contra: string; text: string }>("SELECT id, date, amount, account, contra, text FROM entries WHERE clientId = ? AND date >= ? AND (account = '1600' OR contra = '1600') AND phase = 'run' ORDER BY date, id", [client.id, start])
  const linked: { line: number; entry: number }[] = []
  const days = [...new Set(booked.map((e) => e.date))]
  let z = 412
  for (const date of days) {
    for (const e of booked.filter((x) => x.date === date)) {
      const amount = e.account === '1600' ? e.amount : -e.amount
      linked.push({ line: insertEntry(db, book, { date, amount, text: e.text, splits: [{ account: e.account === '1600' ? e.contra : e.account, taxKey: null, amount }] }, userId), entry: e.id })
    }
  }
  const small: [day: number, euro: number, text: string, account: string | null, key?: string, receipt?: string][] = [
    [3, 23.8, 'Blumen für die Tische', '6850', '9'], [5, 9.5, 'Briefmarken', '6800'], [9, 31.2, 'Milch und Sahne nachgekauft', '5300', undefined, '4471'], [12, 17.85, 'Quittungsblöcke und Stifte', '6815', '9', '88120'],
    [16, 12.4, 'Hefe und Zucker', '5300', undefined, '4502'], [19, 45, 'Trinkgeld vom Vormonat an das Personal ausgezahlt', '1370'], [24, 14.99, 'Spülmittel', '6850', '9', '1093'], [26, 60, 'Barvorschuss, Zweck noch zu klären', null],
  ]
  for (const month of [start, addMonths(start, 1)]) for (const [day, euro, text, account, key, receipt] of small) if (addDays(month, day - 1) <= end) enter(addDays(month, day - 1), -Math.round(euro * 100), text, account, key ?? null, receipt ?? null)

  // Two busy Saturdays with the new till and card payments.
  const cards: [date: string, food: number, drinks: number, tips: number, card: number][] = [[addDays(addMonths(start, 1), 11), 412_60, 268_40, 31_50, 355_90], [addDays(addMonths(start, 1), 18), 455_10, 301_20, 38_00, 421_30]]
  for (const [date, food, drinks, tips, card] of cards) {
    if (date > end) continue
    const gross = food + drinks + tips
    saveReport(db, client, book, { register: 'Kasse 1', number: String(++z), date, cases: [{ type: 'Umsatz', rate: foodRate(date), gross: food }, { type: 'Umsatz', rate: 19, gross: drinks }, { type: 'TrinkgeldAN', rate: 0, gross: tips }].map((c) => ({ ...c, type: c.type as 'Umsatz' })), payments: [{ type: 'Bar', name: 'Bar', amount: gross - card }, { type: 'ECKarte', name: 'girocard', amount: card }] }, null, userId)
  }

  db.run("UPDATE cashEntries SET createdAt = date || 'T17:10:00.000Z' WHERE bookId = ?", [id])
  for (const date of days) {
    const expected = balanceAt(db, book, date)
    const wrong = date === days[8] ? -2_50 : 0
    saveCount(db, client, book, { date, pieces: piecesFor(expected + wrong), note: null, countedBy: 'Marta Linde', difference: 'book', takings: [] }, userId)
    closeDays(db, book, date, userId, `${date}T17:40:00.000Z`)
  }
  db.run("UPDATE cashCounts SET createdAt = date || 'T17:30:00.000Z' WHERE bookId = ?", [id])
  for (const { line, entry } of linked) db.run('UPDATE cashEntries SET entryIds = ?, transferredAt = ? WHERE id = ?', [JSON.stringify([entry]), new Date().toISOString(), line])
  transfer(db, client, book, end, userId)
  if (addDays(end, 1) === today()) {
    enter(today(), 50_00, 'Wechselgeld von der Bank geholt', '1460')
    enter(today(), -8_40, 'Brötchen nachgekauft', '5300', null, '2217')
  }
  // The card company pays three days later; until the drawer is counted after that Saturday, its sales are not in the books.
  if (addDays(cards[0]![0], 3) <= end && days.some((date) => date >= cards[0]![0])) settleCards(db, client, book, { date: addDays(cards[0]![0], 3), gross: cards[0]![4], payout: cards[0]![4] - 3_38, taxed: false, text: 'Gebühr Kartenzahlungen' }, userId)

  saveTill(db, client, { kind: 'tablet', serial: 'KS-2204-0117', maker: 'Beispielkasse', model: 'T5', software: 'Theke', version: '5.2', started: addDays(addMonths(start, -7), 2), tseStarted: addDays(addMonths(start, -7), 2), reason: null, note: null, tseKind: 'cloud', tseSerial: demoUnit.serial, tseCertificate: '0000-2024', place: null, acquired: addMonths(start, -7), retired: null, reportedAt: addDays(addMonths(start, -7), 9), retiredReportedAt: null })
  saveTill(db, client, { kind: 'electronic', serial: 'RK-88-20931', maker: 'Beispielkasse', model: null, software: null, version: null, started: addDays(end, -18), tseStarted: null, reason: null, note: null, tseKind: 'usb', tseSerial: null, tseCertificate: null, place: null, acquired: addDays(end, -20), retired: null, reportedAt: null, retiredReportedAt: null })

  // Single receipts of the two weeks around those Saturdays: a week's takings are one line in the cash book and seven closings of the till.
  const takings = days.map((date) => ({ end: date, food: 0, drinks: 0, lines: booked.filter((e) => e.date === date && e.account === '1600') })).filter((d) => d.lines.length === 2)
  const first = takings.findIndex((t) => t.end > cards[0]![0])
  const weeks = (first < 0 ? takings.slice(-2) : takings.slice(first, first + 2)).map((t) => ({ end: t.end, food: t.lines[0]!.amount, drinks: t.lines[1]!.amount }))
  if (weeks.length) db.tx(() => demoArchive(db, client, weeks, cards.filter(([date]) => date <= end).map(([date, food, drinks, tips, card], i) => ({ date, number: 413 + i, food, drinks, tips, card })), foodRate, userId))
  await checkPending(db)
}
