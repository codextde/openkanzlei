import { today } from '../../../core/dates.ts'
import { keyForCode } from '../../../core/ledger/taxkeys.ts'
import { round, splitGross, sum } from '../../../core/money.ts'
import { type VatCode, vatRules } from '../../../core/vat/codes.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { fiscalYearAt } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { deleteEntry, getEntry, post } from '../ledger/service.ts'
import type { ItemRow, MatchRow } from './engine.ts'

/** Ist-Versteuerung: with every payment the matching share of the tax moves from "nicht fällig" to due (§ 13 Abs. 1 Nr. 1 Buchst. b UStG). */
interface Share {
  code: VatCode
  net: number
  tax: number
}
interface VatRow extends Share {
  id: number
  matchId: number
  itemId: number
  entryId: number | null
  back: number
}

/** Tax that waits on an item, positive when we will owe it. */
function pendingOf(db: Db, client: Client, item: ItemRow): Share[] {
  if (item.vatCode) {
    const { net, tax } = splitGross(item.amount, vatRules[item.vatCode as VatCode].rate)
    return [{ code: item.vatCode as VatCode, net, tax }]
  }
  const rows = db.all<Share & { waits: number; account: string }>(
    `SELECT vatCode AS code, SUM(CASE WHEN vatRole = 'base' THEN credit - debit ELSE 0 END) AS net, SUM(CASE WHEN vatRole = 'pending' THEN credit - debit ELSE 0 END) AS tax
     FROM postings WHERE entryId = ? AND vatCode IS NOT NULL GROUP BY vatCode HAVING SUM(vatRole = 'pending') > 0`,
    [item.entryId],
  )
  if (rows.length === 0 || getChart(db, client).isPersonal(item.account)) return rows
  // Between a customer and an account in transit the tax waits on the customer.
  return db.value('SELECT 1 FROM opItems WHERE entryId = ? AND account <> ?', [item.entryId, item.account]) ? [] : rows
}

/** The share of one item in a match; the last match of an item takes the rest, so that no cent stays behind. */
function shareOf(db: Db, client: Client, item: ItemRow, amount: number): (Share & { itemId: number })[] {
  return pendingOf(db, client, item).map(({ code, net, tax }) => {
    const settled = db.value<number>('SELECT rest FROM opItems WHERE id = ?', [item.id]) === 0
    const done = db.one<{ net: number; tax: number }>('SELECT COALESCE(SUM(v.net), 0) AS net, COALESCE(SUM(v.tax), 0) AS tax FROM opVat v JOIN opMatches m ON m.id = v.matchId WHERE v.itemId = ? AND v.code = ? AND v.back = 0 AND m.until IS NULL', [item.id, code])!
    const part = amount / Math.abs(item.amount)
    return { itemId: item.id, code, net: settled ? net - done.net : round(net * part), tax: settled ? tax - done.tax : round(tax * part) }
  })
}

/** First of the days whose fiscal year still takes bookings. */
function openDay(db: Db, client: Client, days: string[]): string {
  return days.find((d) => fiscalYearAt(db, client.id, d)?.status === 'open') ?? days[0]!
}

/** The day the money came counts, also when it came before the invoice. */
export function moneyDay(db: Db, client: Client, m: Pick<MatchRow, 'date'>, debit: ItemRow, credit: ItemRow): string {
  const paid = [debit, credit].filter((i) => i.type === 'payment')
  return openDay(db, client, [...(paid.length === 1 ? [paid[0]!.date] : []), m.date, today()])
}

function transfer(db: Db, client: Client, day: string, { code, net, tax }: Share, source: { doc1: string | null; text: string; origin: string }, userId: number | null): number {
  const rule = vatRules[code]
  const chart = getChart(db, client)
  const [id] = post(
    db,
    client.id,
    [{ date: day, amount: Math.abs(tax), side: tax > 0 ? 'S' : 'H', account: chart.std(rule.taxPending![client.chart]), contra: chart.std(rule.taxOut![client.chart]), taxKey: keyForCode(code), vatBase: Math.abs(net), doc1: source.doc1, text: source.text.slice(0, 60), origin: source.origin }],
    { userId, origin: 'vat' },
  )
  return id!
}

const byCode = (rows: Share[]): Share[] =>
  [...new Set(rows.map((r) => r.code))].map((code) => {
    const own = rows.filter((r) => r.code === code)
    return { code, net: sum(own.map((r) => r.net)), tax: sum(own.map((r) => r.tax)) }
  })

const describe = (db: Db, client: Client, item: ItemRow) => {
  const doc1 = db.value<string>('SELECT doc1 FROM entries WHERE id = ?', [item.entryId])
  return { doc1, name: getChart(db, client).get(item.account)?.name ?? item.account }
}

export function moveVat(db: Db, client: Client, m: MatchRow, debit: ItemRow, credit: ItemRow, userId: number | null): void {
  const rows = [...shareOf(db, client, debit, m.amount), ...shareOf(db, client, credit, m.amount)]
  if (rows.length === 0) return
  const day = moneyDay(db, client, m, debit, credit)
  const { doc1, name } = describe(db, client, rows.some((r) => r.itemId === debit.id) ? debit : credit)
  for (const total of byCode(rows)) {
    const entryId = total.tax === 0 ? null : transfer(db, client, day, total, { doc1, text: `${total.tax > 0 ? 'USt fällig' : 'USt zurück'} ${name}`, origin: `opos:vat:${m.id}` }, userId)
    for (const row of rows) if (row.code === total.code) db.insert('opVat', { matchId: m.id, ...row, entryId })
  }
}

/** The payment went back: the tax waits again from that day. */
export function moveVatBack(db: Db, client: Client, matchId: number, day: string, userId: number | null): void {
  const rows = db.all<VatRow>('SELECT * FROM opVat WHERE matchId = ? AND back = 0', [matchId])
  for (const total of byCode(rows)) {
    const own = rows.filter((r) => r.code === total.code)
    const entry = own[0]!.entryId === null ? null : getEntry(db, client.id, own[0]!.entryId)
    const entryId = entry && transfer(db, client, openDay(db, client, [day > entry.date ? day : entry.date, today()]), { ...total, net: -total.net, tax: -total.tax }, { doc1: entry.doc1, text: (entry.text ?? '').replace('USt fällig', 'USt zurück'), origin: `opos:vat:${matchId}` }, userId)
    for (const row of own) db.insert('opVat', { matchId, itemId: row.itemId, code: row.code, net: -row.net, tax: -row.tax, entryId, back: 1 })
  }
}

function takeBack(db: Db, client: Client, rows: VatRow[], userId: number | null): void {
  for (const row of rows) db.remove('opVat', row.id)
  for (const id of new Set(rows.map((r) => r.entryId))) {
    if (id === null) continue
    const entry = getEntry(db, client.id, id)
    if (entry.journalNo === null) deleteEntry(db, client.id, id, userId)
    else {
      const [total] = byCode(rows.filter((r) => r.entryId === id))
      transfer(db, client, openDay(db, client, [entry.date, today()]), { ...total!, net: -total!.net, tax: -total!.tax }, { doc1: entry.doc1, text: `Storno ${entry.text ?? ''}`, origin: `opos:vat:undo:${id}` }, userId)
    }
  }
}
export const undoVat = (db: Db, client: Client, matchId: number, userId: number | null) => takeBack(db, client, db.all<VatRow>('SELECT * FROM opVat WHERE matchId = ?', [matchId]), userId)
export const restoreVat = (db: Db, client: Client, matchId: number, userId: number | null) => takeBack(db, client, db.all<VatRow>('SELECT * FROM opVat WHERE matchId = ? AND back = 1', [matchId]), userId)
