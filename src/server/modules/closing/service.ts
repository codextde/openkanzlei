import { splitByShare, shareResult } from '../../../core/closing/capital.ts'
import { openingBalances } from '../../../core/closing/carry.ts'
import { addDays } from '../../../core/dates.ts'
import type { Account, EntryInput } from '../../../core/ledger/types.ts'
import { getClient, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { addFiscalYear, clientSetting, type FiscalYear, fiscalYear, fiscalYearAt } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { deleteEntry, type EntryRow, post, updateEntry } from '../ledger/service.ts'
import { legalGroup } from '../reports/data.ts'
import { shareholders, terms } from './shareholders.ts'

export { type Shareholder, fullName, shareholders } from './shareholders.ts'

export interface ClosingSettings {
  /** Refresh the opening balances of the next year whenever something changes in the old one. */
  autoCarry: boolean
  /** Bring every VAT account forward on its own instead of on "Umsatzsteuer Vorjahr". */
  keepVatAccounts: boolean
}
export const closingSettings = (client: Pick<Client, 'settings'>): ClosingSettings => clientSetting(client as Client, 'closing', { autoCarry: false, keepVatAccounts: false })

type CarryBook = 'all' | 'hgb' | 'tax'
const books: CarryBook[] = ['all', 'hgb', 'tax']
const originOf = (yearId: number, nr: string) => `carry:${yearId}:${nr}`

const numbers = {
  skr03: { profit: '0860', loss: '0868', capital: '0880', vatPrior: '1790', vatOlder: '1791', vat: ['1770', '1779', '1780', '1781', '1789', '1798'] },
  skr04: { profit: '2970', loss: '2978', capital: '2010', vatPrior: '3841', vatOlder: '3845', vat: ['3800', '3809', '3820', '3830', '3831', '3840'] },
}

const nextYear = (db: Db, fy: FiscalYear) => fiscalYearAt(db, fy.clientId, addDays(fy.end, 1))
/** An account that is missing in the chart keeps its number; it is still part of the books. */
const accountOf = (chart: Chart, nr: string): Account => chart.get(nr) ?? { nr, name: nr, kind: 'liability' }

/** What the next year has to start with, per book. */
export function openingTargets(db: Db, client: Client, fy: FiscalYear): Map<CarryBook, Map<string, number>> {
  const chart = getChart(db, client)
  const n = numbers[client.chart]
  const std = chart.std
  const settings = closingSettings(client)
  const settledVat = new Set(settings.keepVatAccounts ? [] : [...chart.all().filter((a) => (a.kind === 'tax_in' || a.kind === 'tax_out') && a.ustva).map((a) => a.nr), ...n.vat.map(std)])
  const accounts = { profit: std(n.profit), loss: std(n.loss), capital: std(n.capital), vatPrior: std(n.vatPrior), vatOlder: std(settings.keepVatAccounts ? n.vatPrior : n.vatOlder) }
  const legal = legalGroup(client)
  const people = legal === 'persges' ? shareholders(db, client.id, fy.end) : []
  const rows = db.all<{ account: string; book: CarryBook; amount: number; opening: number }>(
    `SELECT account, book, SUM(debit - credit) AS amount, SUM(CASE WHEN phase = 'open' THEN debit - credit ELSE 0 END) AS opening
     FROM postings WHERE clientId = ? AND fiscalYearId = ? AND book IN ('all','hgb','tax') GROUP BY account, book`,
    [client.id, fy.id],
  )
  const capitalOf = (nr: string) => -(rows.find((r) => r.account === nr && r.book === 'all')?.opening ?? 0)
  const partners = people.map((p) => ({ capital: p.capitalAccount ?? accounts.capital, privateAccounts: p.privateAccounts, terms: terms(p, p.capitalAccount ? capitalOf(p.capitalAccount) : 0) }))
  return new Map(
    books.map((book) => {
      const closing = rows.filter((r) => r.book === book).map((r) => ({ account: accountOf(chart, r.account), amount: r.amount }))
      const split = (result: number) => (book === 'all' ? shareResult(result, partners.map((p) => p.terms)).map((s) => s.total) : splitByShare(result, partners.map((p) => p.terms)))
      return [book, openingBalances(closing, { legal, accounts, settledVat, partners, split })]
    }),
  )
}

export interface CarryDifference {
  account: string
  name: string
  book: CarryBook
  /** Closing balance as it has to start the new year. */
  target: number
  opening: number
}

function openingRows(db: Db, next: FiscalYear) {
  return db.all<EntryRow & { posted: number }>("SELECT e.*, p.debit - p.credit AS posted FROM entries e JOIN postings p ON p.entryId = e.id AND p.account = e.account WHERE e.clientId = ? AND e.fiscalYearId = ? AND e.phase = 'open' ORDER BY e.id", [next.clientId, next.id])
}

/** Accounts whose opening balance does not match the year before; empty when both years agree (§ 252 Abs. 1 Nr. 1 HGB). */
export function carryDifferences(db: Db, clientId: number, fromYearId: number): CarryDifference[] {
  const client = getClient(db, clientId)
  const fy = fiscalYear(db, clientId, fromYearId)
  const next = nextYear(db, fy)
  const chart = getChart(db, client)
  const targets = openingTargets(db, client, fy)
  const booked = new Map<string, number>()
  if (next) {
    for (const r of db.all<{ account: string; book: string; amount: number }>("SELECT account, book, SUM(debit - credit) AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase = 'open' GROUP BY account, book", [clientId, next.id])) {
      if (chart.get(r.account)?.kind !== 'carry') booked.set(`${r.book}|${r.account}`, r.amount)
    }
  }
  const result: CarryDifference[] = []
  for (const [book, wanted] of targets) {
    for (const account of new Set([...wanted.keys(), ...[...booked.keys()].filter((k) => k.startsWith(`${book}|`)).map((k) => k.slice(book.length + 1))])) {
      const [target, opening] = [wanted.get(account) ?? 0, booked.get(`${book}|${account}`) ?? 0]
      if (target !== opening) result.push({ account, name: accountOf(chart, account).name, book, target, opening })
    }
  }
  return result.sort((a, b) => a.account.localeCompare(b.account))
}

/**
 * Books the closing balances of a year as opening balances of the next one, against 9000, 9008 (customers) and
 * 9009 (suppliers). Running it again changes open entries and corrects locked ones with the difference.
 * Creates the next year when it is missing. Returns how many entries were booked, changed or taken out.
 */
export function carryForward(db: Db, clientId: number, fromYearId: number, userId: number | null = null): number {
  return db.tx(() => {
    const client = getClient(db, clientId)
    const fy = fiscalYear(db, clientId, fromYearId)
    const next = nextYear(db, fy) ?? fiscalYear(db, clientId, addFiscalYear(db, clientId, addDays(fy.end, 1)))
    if (next.status === 'closed') throw new AppError(`Das Wirtschaftsjahr ${next.name} ist abgeschlossen. Salden lassen sich dorthin nicht mehr vortragen.`)
    const chart = getChart(db, client)
    const carryAccount = (a: Account) => chart.std(a.kind === 'customer' ? '9008' : a.kind === 'supplier' ? '9009' : '9000')
    const replaceable = new Map<string, EntryRow[]>()
    const fixed = new Map<string, number>()
    for (const row of openingRows(db, next)) {
      const key = `${row.book}|${row.account}`
      if (row.journalNo === null && row.origin?.startsWith('carry:')) replaceable.set(key, [...(replaceable.get(key) ?? []), row])
      else {
        fixed.set(key, (fixed.get(key) ?? 0) + row.posted)
        if (chart.get(row.contra)?.kind !== 'carry') fixed.set(`${row.book}|${row.contra}`, (fixed.get(`${row.book}|${row.contra}`) ?? 0) - row.posted)
      }
    }
    const fresh: EntryInput[] = []
    let changes = 0
    const targets = openingTargets(db, client, fy)
    const keys = new Set([...[...targets].flatMap(([book, wanted]) => [...wanted.keys()].map((nr) => `${book}|${nr}`)), ...replaceable.keys(), ...fixed.keys()])
    for (const key of [...keys].sort()) {
      const [book, nr] = key.split('|') as [CarryBook, string]
      const account = accountOf(chart, nr)
      if (account.kind === 'carry') continue
      const amount = (targets.get(book)?.get(nr) ?? 0) - (fixed.get(key) ?? 0)
      const [old, ...surplus] = replaceable.get(key) ?? []
      for (const row of surplus) (deleteEntry(db, clientId, row.id, userId), changes++)
      if (amount === 0) {
        if (old) (deleteEntry(db, clientId, old.id, userId), changes++)
        continue
      }
      const entry: EntryInput = {
        date: next.start, amount: Math.abs(amount), side: amount > 0 ? 'S' : 'H', account: nr, contra: carryAccount(account), book, phase: 'open', origin: originOf(fy.id, nr),
        text: fixed.get(key) ? 'Saldenvortrag, Korrektur' : 'Saldenvortrag', taxKey: account.auto ? '40' : null,
      }
      if (!old) fresh.push(entry)
      else if (old.amount !== entry.amount || old.side !== entry.side || old.contra !== entry.contra) (updateEntry(db, clientId, old.id, entry, userId), changes++)
    }
    post(db, clientId, fresh, { userId, origin: 'opening', batchName: `Eröffnungsbilanz ${next.name}` })
    changes += fresh.length
    db.run('DELETE FROM carryQueue WHERE fiscalYearId = ?', [fy.id])
    if (changes) writeAudit(db, userId, clientId, 'carryForward', 'fiscalYear', fy.id, { to: next.id, changes })
    return changes
  })
}

export const hasCarried = (db: Db, next: Pick<FiscalYear, 'id' | 'clientId'>): boolean =>
  db.value("SELECT 1 FROM entries WHERE clientId = ? AND fiscalYearId = ? AND phase = 'open' AND origin LIKE 'carry:%' LIMIT 1", [next.clientId, next.id]) !== null

export { type LiabilityRow, liabilitySchedule } from './schedules.ts'
export { employeeAverage, sizeInput } from './size.ts'
export { partnerIncome } from './partnerBooks.ts'
export { overdrawnInterest } from './eur/interest.ts'
