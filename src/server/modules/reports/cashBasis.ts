import { addDays, year } from '../../../core/dates.ts'
import { formatEuro, round } from '../../../core/money.ts'
import { buildEur, type CashPosting, type Eur } from '../../../core/reports/eur.ts'
import type { Db } from '../../db.ts'
import { type FiscalYear, fiscalYearAt } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { openItems } from '../opos/service.ts'
import { accountOf, clientOf, previousYear } from './data.ts'

export interface TenDayEntry {
  entryId: number
  date: string
  text: string | null
  account: string
  accountName: string
  amount: number
  /** Year of payment, and the neighbouring year it could belong to. */
  paidIn: { id: number; name: string }
  other: { id: number; name: string }
  /** Year it counts for now. */
  countsFor: number
}
export interface EurReport extends Eur {
  previous: Eur | null
  /** Invoices of the year that are not paid at its end and therefore left out. */
  unpaid: { count: number; amount: number }
  /** Payments on invoices of earlier years, counted now. */
  paidFromBefore: { count: number; amount: number }
  /** Payments around New Year that may belong to the other year (§ 11 Abs. 1 Satz 2, Abs. 2 Satz 2 EStG). */
  tenDays: TenDayEntry[]
  notes: string[]
}

interface Row {
  entryId: number
  date: string
  account: string
  amount: number
}
const vatLines = new Set(['ein.140', 'ein.141', 'aus.185', 'aus.186'])
/** Income and expenses that come back regularly: wages, rent, interest, insurance, phone, leasing, VAT prepayments. */
const regular = new Set(['aus.120', 'aus.150', 'aus.151', 'aus.186', 'ein.141', 'aus.223', 'aus.232', 'aus.234', 'aus.280', 'aus.222', 'aus.144', 'aus.145'])

const read = (db: Db, fy: FiscalYear): Row[] =>
  db.all<Row>("SELECT entryId, date, account, debit - credit AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase <> 'open' AND book IN ('all', 'tax') ORDER BY entryId, id", [fy.clientId, fy.id])

function group(rows: Row[]): Map<number, Row[]> {
  const entries = new Map<number, Row[]>()
  for (const row of rows) {
    const list = entries.get(row.entryId)
    if (list) list.push(row)
    else entries.set(row.entryId, [row])
  }
  return entries
}

function compute(db: Db, clientId: number, fy: FiscalYear): Eur & Pick<EurReport, 'unpaid' | 'paidFromBefore' | 'notes'> & { counted: { entryId: number; share: number }[] } {
  const client = clientOf(db, clientId)
  const chart = getChart(db, client)
  const open = new Map(openItems(db, clientId, { asOf: fy.end }).map((i) => [i.entryId, i]))
  const postings: CashPosting[] = []
  const counted: { entryId: number; share: number }[] = []
  const take = (entry: Row[], share: number) => {
    if (entry[0]) counted.push({ entryId: entry[0].entryId, share })
    const accounts = entry.map((r) => accountOf(chart, r.account))
    // Closing the VAT accounts against each other moves no money.
    if (accounts.every((a) => vatLines.has(a.eur ?? ''))) return
    const personal = accounts.some((a) => a.kind === 'customer' || a.kind === 'supplier')
    entry.forEach((row, i) => {
      const account = accounts[i]!
      // A bad debt settles the invoice without money: the income counted for it goes out again.
      const writtenOff = personal && account.eur === 'none' && account.kind === 'expense'
      postings.push({ account: writtenOff ? { ...account, eur: 'ein.112' } : account, amount: share === 1 ? row.amount : round(row.amount * share) })
    })
  }

  const shifts = db.all<{ entryId: number; fiscalYearId: number }>('SELECT entryId, fiscalYearId FROM reportShifts WHERE clientId = ?', [clientId])
  const away = new Set(shifts.filter((s) => s.fiscalYearId !== fy.id).map((s) => s.entryId))
  const unpaid = { count: 0, amount: 0 }
  let unmatched = 0
  for (const [entryId, entry] of group(read(db, fy))) {
    if (away.has(entryId)) continue
    const item = open.get(entryId)
    if (item && item.open !== 0) {
      if (entry.some((r) => accountOf(chart, r.account).eur)) (unpaid.count++, (unpaid.amount += item.open))
      else unmatched += Math.abs(item.open)
    }
    take(entry, item && item.amount !== 0 ? 1 - item.open / item.amount : 1)
  }
  const other = (entryId: number) => db.all<Row & { phase: string; fiscalYearId: number }>("SELECT entryId, date, account, debit - credit AS amount, phase, fiscalYearId FROM postings WHERE clientId = ? AND entryId = ? AND book IN ('all', 'tax') ORDER BY id", [clientId, entryId])
  for (const shift of shifts.filter((s) => s.fiscalYearId === fy.id)) {
    const entry = other(shift.entryId)
    if (entry[0] && entry[0].fiscalYearId !== fy.id) take(entry, 1)
  }

  const paidFromBefore = { count: 0, amount: 0 }
  let unknown = 0
  for (const item of openItems(db, clientId, { asOf: addDays(fy.start, -1) })) {
    const paid = item.open - (open.get(item.entryId)?.open ?? 0)
    if (paid === 0 || item.amount === 0) continue
    const entry = other(item.entryId)
    if (entry[0]?.phase === 'open') (unknown += paid)
    else (paidFromBefore.count++, (paidFromBefore.amount += paid), take(entry, paid / item.amount))
  }
  const result = buildEur(postings, String(year(fy.end)), { smallBusiness: client.vatMethod === 'none' })
  const notes: string[] = []
  if (unknown) notes.push('Es wurden Rechnungen aus der Eröffnungsbilanz bezahlt. Zu ihnen fehlt das Erlös- oder Aufwandskonto, deshalb sind sie hier nicht enthalten.')
  if (unmatched) notes.push(`Zahlungen über ${formatEuro(unmatched)} sind keiner Rechnung zugeordnet. Sie zählen erst mit, wenn sie in den offenen Posten zugeordnet sind.`)
  if (result.formYear !== result.year) notes.push(`Das Formular für ${result.year} ist noch nicht hinterlegt. Die Zeilen sind die von ${result.formYear}.`)
  return { ...result, unpaid, paidFromBefore, notes, counted }
}

/** Payments of the ten days before and after both ends of the year on accounts that come back regularly. */
function tenDays(db: Db, clientId: number, fy: FiscalYear): TenDayEntry[] {
  const client = clientOf(db, clientId)
  const chart = getChart(db, client)
  const neighbours = [previousYear(db, fy), fiscalYearAt(db, clientId, addDays(fy.end, 1))]
  const shifts = new Map(db.all<{ entryId: number; fiscalYearId: number }>('SELECT entryId, fiscalYearId FROM reportShifts WHERE clientId = ?', [clientId]).map((s) => [s.entryId, s.fiscalYearId]))
  const result: TenDayEntry[] = []
  const scan = (from: string, to: string, paidIn: FiscalYear, other: FiscalYear) => {
    const rows = db.all<{ id: number; date: string; text: string | null; amount: number; account: string; contra: string }>(
      "SELECT id, date, text, amount, account, contra FROM entries WHERE clientId = ? AND date BETWEEN ? AND ? AND phase <> 'open' AND reversalOf IS NULL ORDER BY date, id", [clientId, from, to])
    for (const row of rows) {
      const [a, b] = [accountOf(chart, row.account), accountOf(chart, row.contra)]
      const cost = [a, b].find((x) => regular.has(x.eur ?? ''))
      const money = [a, b].find((x) => x.bank || x.cash)
      if (!cost || !money) continue
      result.push({ entryId: row.id, date: row.date, text: row.text, account: cost.nr, accountName: cost.name, amount: row.amount, paidIn: { id: paidIn.id, name: paidIn.name }, other: { id: other.id, name: other.name }, countsFor: shifts.get(row.id) ?? paidIn.id })
    }
  }
  for (const [index, other] of neighbours.entries()) {
    if (!other) continue
    const [older, newer] = index === 0 ? [other, fy] : [fy, other]
    scan(addDays(older.end, -9), older.end, older, newer)
    scan(newer.start, addDays(newer.start, 9), newer, older)
  }
  return result
}

/** Einnahmenüberschussrechnung (§ 4 Abs. 3 EStG): what was received and paid, on the lines of the Anlage EÜR. */
export function eur(db: Db, clientId: number, fy: FiscalYear): EurReport {
  const before = previousYear(db, fy)
  const { unpaid, paidFromBefore, notes, counted: _, ...now } = compute(db, clientId, fy)
  const { counted: __, ...previous } = before ? compute(db, clientId, before) : { counted: [] }
  return { ...now, previous: before ? (previous as Eur) : null, unpaid, paidFromBefore, tenDays: tenDays(db, clientId, fy), notes }
}

/** The entries that count in a year on the cash basis, each with the part that was paid in it. For figures the Anlage EÜR does not have. */
export const cashEntries = (db: Db, clientId: number, fy: FiscalYear): { entryId: number; share: number }[] => compute(db, clientId, fy).counted
