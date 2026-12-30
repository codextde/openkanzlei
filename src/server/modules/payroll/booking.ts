import { endOfMonth } from '../../../core/dates.ts'
import { municipalAccount } from '../../../core/payroll/municipal.ts'
import { collect, payrollAccounts, type PostingItem } from '../../../core/payroll/posting.ts'
import { fullName } from '../../../core/payroll/record.ts'
import { keptTax, sumLines } from '../../../core/payroll/slip.ts'
import { standardWageTypes } from '../../../core/payroll/wagetypes.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'
import { entryPostings, type EntryRow, post } from '../ledger/service.ts'
import { profileOf } from '../public/base.ts'
import { change, type Result, type RunRow, storedRun } from './run.ts'
import { payrollSettings } from './settings.ts'

const standard = (chart: 'skr03' | 'skr04') => new Set<string>([...Object.values(payrollAccounts[chart]), ...standardWageTypes.map((w) => w.accounts[chart])])
const known = { skr03: standard('skr03'), skr04: standard('skr04') }
/** Account as the client keeps it. The numbers of our wage types mean SKR03 or SKR04, all others were typed for this chart. */
export function payAccount(db: Db, client: Client, nr: string, official = false): string {
  const chart = getChart(db, client)
  const municipal = profileOf(db, client)
  if (municipal) return municipalAccount(municipal, client.chart, nr, official) ?? chart.pad(nr)
  return known[client.chart].has(nr) ? chart.std(nr) : chart.pad(nr)
}
/** The same the other way round, for a wage type with an account of the client. */
export function typedPayAccount(db: Db, client: Client, nr: string): string {
  const chart = getChart(db, client)
  const account = chart.get(nr)
  if (!account) throw new AppError(`Das Konto ${nr} gibt es im Kontenplan nicht.`, 'account')
  if (payAccount(db, client, nr) === account.nr) return nr
  if (account.like && known[client.chart].has(account.like) && chart.std(account.like) === account.nr) return account.like
  throw new AppError(`Mit Konto ${nr} geht das nicht: Die Nummer steht hier auch für ${payAccount(db, client, nr)}.`, 'account')
}

/** Postings of a run with the accounts of the client. Where two accounts are one here, as in a municipal chart, nothing is left between them. */
export const runPostings = (db: Db, client: Client, results: Result[]): PostingItem[] =>
  collect(results, client.chart).map((i) => ({ ...i, debit: payAccount(db, client, i.debit, i.official), credit: payAccount(db, client, i.credit, i.official) })).filter((i) => i.debit !== i.credit)

/** Income and expense of a municipality belong to a product, which is the cost centre of the person. */
function requireProducts(db: Db, client: Client, results: Result[]): void {
  if (!profileOf(db, client)) return
  const without = [...new Set(results.filter((r) => !r.slip.person.costs.length).map((r) => fullName(r.slip.person)))]
  if (without.length) throw new AppError(`Ohne Produkt lässt sich nicht buchen: ${without.slice(0, 5).join(', ')}${without.length > 5 ? ` und ${without.length - 5} weitere` : ''}. Bitte tragen Sie es beim Mitarbeiter als Kostenstelle ein.`)
}

/** Posts a locked run on the last day of its month. */
export function bookRun(db: Db, client: Client, run: RunRow, userId: number | null): number[] {
  if (!payrollSettings(client).booking) return []
  const results = storedRun(db, run)
  requireProducts(db, client, results)
  const items = runPostings(db, client, results)
  const ids = post(
    db, client.id,
    items.map((i) => ({
      date: endOfMonth(`${run.month}-01`), amount: Math.abs(i.amount), side: 'S' as const, account: i.debit, contra: i.credit, reversal: i.amount < 0,
      doc1: `LOHN${run.month.replace('-', '')}${run.no > 1 ? `-${run.no}` : ''}`, text: i.text.slice(0, 60), cost1: i.cost, origin: `payroll:${run.id}`,
    })),
    { origin: 'payroll', userId },
  )
  db.update('payRuns', run.id, { bookedAt: new Date().toISOString() })
  return ids
}

export interface Check {
  label: string
  run: number
  ledger: number
}
/** Do the figures of the run, the ledger and the payments agree? */
export function reconcile(db: Db, client: Client, run: RunRow): { entries: EntryRow[]; checks: Check[] } {
  const entries = db.all<EntryRow>('SELECT * FROM entries WHERE clientId = ? AND origin = ? ORDER BY account, contra', [client.id, `payroll:${run.id}`])
  const a = payrollAccounts[client.chart]
  const results = storedRun(db, run)
  const sum = (pick: (r: Result) => number) => results.reduce((n, r) => n + pick(r), 0)
  const both = (r: Result, pick: (s: Result['slip']) => number) => pick(r.slip) - (r.before ? pick(r.before) : 0)
  const flat = (s: Result['slip']) => s.tax.flat.reduce((n, f) => n + f.wage + f.soli + f.church, 0)
  const positive = (r: Result) => both(r, (s) => Math.max(0, s.payout))
  const rows: { label: string; nr: string; run: number }[] = [
    { label: 'Nettolöhne', nr: a.wages, run: sum(positive) },
    { label: 'Lohn- und Kirchensteuer', nr: a.tax, run: sum((r) => change(r).tax + both(r, flat) - both(r, (s) => keptTax(s).support + keptTax(s).ship)) },
    { label: 'Sozialversicherung', nr: a.social, run: sum((r) => both(r, (s) => s.sv.employee + s.sv.employer + s.sv.levies + s.sv.flatTax)) },
    ...(results.some((r) => r.slip.construction || r.before?.construction) ? [{ label: 'Sozialkasse und Winterumlage', nr: a.fund, run: sum((r) => both(r, (s) => sumLines(s.lines, (l) => /^52[0-4]/.test(l.nr) && l.nr !== '5230'))) }] : []),
    ...(profileOf(db, client) ? [{ label: 'Zusatzversorgung und Einbehalte', nr: a.claims, run: sum((r) => both(r, (s) => sumLines(s.lines, (l) => l.payee !== undefined))) }] : [{ label: 'Verrechnungskonto', nr: a.clearing, run: 0 }]),
  ]
  const balance = (account: string) => entries.reduce((n, e) => n + entryPostings(db, e.id).filter((p) => p.account === account).reduce((m, p) => m + p.credit - p.debit, 0), 0)
  // A municipal chart keeps several debts on one account.
  const checks = [...Map.groupBy(rows, (r) => payAccount(db, client, r.nr))].map(([account, list]) => ({ label: list.map((r) => r.label).join(', '), run: list.reduce((n, r) => n + r.run, 0), ledger: balance(account) }))
  return { entries, checks }
}
