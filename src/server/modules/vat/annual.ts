import { today } from '../../../core/dates.ts'
import { annualVatPayload } from '../../../core/elster/annual.ts'
import { formatEuro, percentOf, sum } from '../../../core/money.ts'
import type { State } from '../../../core/tax/est.ts'
import { annualReturn } from '../../../core/tax/deadlines.ts'
import { isOssCode, type VatCode, vatRules } from '../../../core/vat/codes.ts'
import { type AnnualField, annualForm, computeAnnual, computedFields } from '../../../core/vat/annual.ts'
import { computeVat, fieldTax, vatForm } from '../../../core/vat/form.ts'
import { ossSplit } from '../../../core/vat/oss.ts'
import { periodRange } from '../../../core/vat/periods.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { prepareFiling, returnHead } from '../elster/service.ts'
import { getChart } from '../ledger/chart.ts'
import { bookedForeignTax } from './oss.ts'
import { ossPostings } from './ossSales.ts'
import { type PeriodState, saveReturn, vatYear } from './returns.ts'
import { badDebtsOf, filedReturn, isTwice, joinedVat, requireOwnReturn, returnsOf, returnTitle, type Sees, specialPrepaid, unseen, vatRows } from './service.ts'

export interface AnnualView {
  year: number
  due: string
  state: PeriodState
  filingId: number | null
  filed: { at: string | null; reference: string | null; tax: number } | null
  rows: (AnnualField & { value: number; computed: boolean; overridden: boolean })[]
  tax: number
  prepaid: number
  balance: number
  /** Declared in the advance returns beside the books of the whole year. */
  compare: { kz: string; label: string; line: number; declared: number; books: number; difference: number; tax: number; /** Kz 45: part of it that version 0.4.0 left out. */ old: number }[]
  /** Periods without a filed return. */
  open: string[]
  overrides: Record<string, number>
  accounts: AccountCheck[]
}

export interface AccountCheck {
  account: string
  name: string
  /** Tax code of the bookings; null: revenue without any. */
  code: string | null
  label: string
  kz: string | null
  balance: number
  base: number
  difference: number
  expected: number
  booked: number
}

/** Sales that carry no VAT by their nature; the farm module takes the tax of § 24 UStG out of the sales by itself, and the margin of §§ 25, 25a UStG has an account of its own. */
export const withoutVat = /\(§ 24\)|ohne USt|nicht steuerbar|Umsatzsteuervergütungen|Sonderbetriebseinnahmen|verbundene Steuern/i

/** Revenue accounts beside what they contribute to the returns (Umsatzsteuerverprobung), for a calendar year or the days given. */
export function accountCheck(db: Db, client: Client, year: number, sees: Sees, days = { from: `${year}-01-01`, to: `${year}-12-31` }): AccountCheck[] {
  const joined = joinedVat(db, client)
  const closed = joined.filter((b) => !sees(b.client.id))
  const sums = Map.groupBy(closed.flatMap((b) => checkBooks(db, b.client, days, b.repeats)), (a) => a.code)
  const total = (list: AccountCheck[], key: 'balance' | 'base' | 'difference' | 'expected' | 'booked') => sum(list.map((a) => a[key]))
  return [
    ...checkBooks(db, client, days),
    ...joined.filter((b) => sees(b.client.id)).flatMap((b) => checkBooks(db, b.client, days, b.repeats).map((a) => ({ ...a, name: `${a.name} (${b.client.name})` }))),
    ...[...sums.values()].map((list) => ({ ...list[0]!, account: '', name: `Summe, ${unseen(closed.length)}`, balance: total(list, 'balance'), base: total(list, 'base'), difference: total(list, 'difference'), expected: total(list, 'expected'), booked: total(list, 'booked') })),
  ]
}
function checkBooks(db: Db, client: Client, days: { from: string; to: string }, repeats: string | null = null): AccountCheck[] {
  const chart = getChart(db, client)
  const params = { clientId: client.id, ...days }
  const rows = db.all<{ account: string; code: VatCode | null; balance: number; base: number }>(
    `SELECT p.account, p.vatCode AS code, SUM(p.credit - p.debit) AS balance, SUM(p.vatBase) AS base FROM postings p JOIN entries e ON e.id = p.entryId
     WHERE p.clientId = $clientId AND p.date BETWEEN $from AND $to AND p.phase <> 'open' AND p.book IN ('all','hgb') AND (p.vatRole IS NULL OR p.vatRole = 'base')
       AND ($repeats IS NULL OR e.origin IS NULL OR e.origin NOT LIKE $repeats) GROUP BY p.account, p.vatCode`,
    { ...params, repeats },
  )
  // The foreign tax of One-Stop-Shop sales is part of the price until it is booked out; the return takes the net amount.
  const abroad = rows.filter((r) => isOssCode(r.code)).sort((a, b) => Number(a.code === 'OSS') - Number(b.code === 'OSS'))
  const sales = abroad.length ? ossPostings(db, client, params.from, params.to) : []
  for (const r of abroad) {
    r.base = sum(sales.filter((p) => p.account === r.account && p.code === r.code).map((p) => ossSplit(p.gross, p.rate ?? 0).net))
    const rest = rows.findIndex((x) => x.account === r.account && x.code === null)
    if (rest < 0) continue
    // Schemes on one account: what the import and the non-EU scheme moved says so, the rest belongs to the EU scheme.
    const moved = r.code === 'OSS' ? rows[rest]!.balance : -bookedForeignTax(db, client, r.code === 'IOSS' ? 'import' : 'nonEu', r.account, days)
    r.balance += moved
    rows[rest]!.balance -= moved
    if (rows[rest]!.balance === 0) rows.splice(rest, 1)
  }
  // Under Ist-Versteuerung the base moves with the payment and sits on the tax account.
  const tax = new Map(
    db
      .all<{ code: VatCode; base: number; tax: number }>(
        `SELECT p.vatCode AS code, SUM(p.vatBase) AS base, SUM(CASE WHEN p.vatRole = 'out' THEN p.credit - p.debit ELSE 0 END) AS tax FROM postings p JOIN entries e ON e.id = p.entryId
         WHERE p.clientId = $clientId AND p.date BETWEEN $from AND $to AND p.phase <> 'open' AND p.book IN ('all','hgb') AND p.vatCode IS NOT NULL AND p.vatRole IN ('out','base')
           AND ($repeats IS NULL OR e.origin IS NULL OR e.origin NOT LIKE $repeats) GROUP BY p.vatCode`,
        { ...params, repeats },
      )
      .map((r) => [r.code, r]),
  )
  const revenue = rows.filter((r) => {
    const account = chart.get(r.account)
    const direction = r.code ? vatRules[r.code].direction : null
    return account && r.balance !== 0 && (r.code ? direction === 'out' || direction === 'none' : account.kind === 'revenue')
  })
  const codes = new Set(revenue.map((r) => r.code))
  const list = revenue.map((r): AccountCheck => {
    const rule = r.code ? vatRules[r.code] : null
    const name = chart.get(r.account)?.name ?? ''
    return { account: r.account, name, code: r.code, label: rule?.label ?? 'ohne Steuerschlüssel', kz: rule?.kzBase ?? null, balance: r.balance, base: r.base, difference: !r.code && withoutVat.test(name) ? 0 : r.balance - r.base, expected: percentOf(r.base, rule?.rate ?? 0), booked: 0 }
  })
  for (const code of codes) {
    if (!code) continue
    const total = tax.get(code)
    const own = list.filter((l) => l.code === code)
    const rest = (total?.base ?? 0) - sum(own.map((l) => l.base))
    if (rest !== 0 && client.vatMethod === 'ist') {
      const first = own[0]!
      first.base += rest
      first.difference -= rest
      first.expected = percentOf(first.base, vatRules[code].rate)
    }
    own[0]!.booked = total?.tax ?? 0
  }
  return list.sort((a, b) => a.account.localeCompare(b.account) || Number(!a.code) - Number(!b.code))
}

export function annualView(db: Db, client: Client, year: number, sees: Sees, overrides?: Record<string, number>): AnnualView {
  const rows = vatRows(db, client, `${year}-01-01`, `${year}-12-31`, true)
  const periods = vatYear(db, client, year)
  const drafts = returnsOf(db, client.id, 'ust', String(year))
  const filed = drafts.findLast((r) => r.status === 'filed')
  const draft = drafts.find((r) => r.status === 'prepared')
  const chosen = overrides ?? ((draft ?? filed)?.options.overrides as Record<string, number> | undefined) ?? {}
  const special = specialPrepaid(db, client, year)
  const deducted = periods.some((p) => p.period === `${year}-12` && p.state !== 'open') ? special : 0
  const prepaid = sum(periods.filter((p) => p.state !== 'open').map((p) => p.filed?.payable ?? p.payable)) + deducted
  const figures = computeAnnual(year, rows, { prepaid, badDebts: badDebtsOf(rows), overrides: chosen })
  const computed = computedFields(year)

  const form = vatForm(year)
  const books = computeVat(year, rows, { badDebts: badDebtsOf(rows) }).values
  const declared: Record<string, number> = {}
  for (const p of periods) for (const [kz, value] of Object.entries(filedReturn(db, client.id, 'ustva', p.period)?.figures ?? {})) declared[kz] = (declared[kz] ?? 0) + value
  const old = sum(periods.filter((p) => p.filed && isTwice(db, client, p.period)).map(({ period }) => {
    const { from, to } = periodRange(period)
    const own = rows.filter((r) => r.month >= from.slice(0, 7) && r.month <= to.slice(0, 7))
    return (computeVat(year, own, { badDebts: 0 }).values['45'] ?? 0) - (filedReturn(db, client.id, 'ustva', period)?.figures['45'] ?? 0)
  }))
  const compare = form.fields
    .filter((f) => f.type !== 'flag' && f.kz !== '39' && f.kz !== '83' && (declared[f.kz] || books[f.kz]))
    .map((f) => {
      const difference = (books[f.kz] ?? 0) - (declared[f.kz] ?? 0)
      return { old: f.kz === '45' ? old : 0, kz: f.kz, label: f.label, line: f.line, declared: declared[f.kz] ?? 0, books: books[f.kz] ?? 0, difference, tax: f.sign * fieldTax(f, difference) }
    })
  const state: PeriodState = draft ? 'prepared' : filed ? (filed.payable + prepaidOf(filed.figures) === figures.tax ? (filed.corrected ? 'corrected' : 'filed') : 'changed') : `${year}-12-31` < today() ? (rows.length ? 'ready' : 'none') : 'open'
  return {
    year, due: annualReturn(year, { advised: true }, client.state as State).due, state, filingId: draft?.filingId ?? filed?.filingId ?? null,
    filed: filed ? { at: filed.filedAt, reference: filed.reference, tax: filed.payable + prepaidOf(filed.figures) } : null,
    rows: annualForm(year)
      .filter((f) => ['base', 'tax'].includes(f.type) && (figures.values[f.id] !== undefined || chosen[f.id] !== undefined))
      .map((f) => ({ ...f, value: figures.values[f.id] ?? 0, computed: computed.has(f.id) || f.id === 'E3011301', overridden: chosen[f.id] !== undefined })),
    tax: figures.tax, prepaid, balance: figures.balance, compare, open: periods.filter((p) => !p.filed && p.state !== 'none').map((p) => p.period), overrides: chosen, accounts: accountCheck(db, client, year, sees),
  }
}
const prepaidOf = (figures: Record<string, number>) => figures.E3011301 ?? 0

/** Fields that may be typed in, for the list "Betrag ergänzen". */
export const annualFields = (year: number) => {
  const computed = computedFields(year)
  return annualForm(year).filter((f) => ['base', 'tax'].includes(f.type) && !computed.has(f.id) && !(f.rate && f.type === 'tax'))
}

export function prepareAnnual(db: Db, client: Client, year: number, options: { overrides: Record<string, number>; withDeduction?: string; without?: string }, userId: number | null): number {
  requireOwnReturn(db, client)
  if (year < 2025) throw new AppError(`Für ${year} ist kein amtlicher Vordruck hinterlegt.`)
  if (`${year}-12-31` >= today()) throw new AppError(`Das Jahr ${year} ist noch nicht vorbei.`)
  const allowed = new Set(annualFields(year).map((f) => f.id))
  if (Object.keys(options.overrides).some((id) => !allowed.has(id))) throw new AppError('Dieses Feld rechnet der Vordruck selbst.')
  const rows = vatRows(db, client, `${year}-01-01`, `${year}-12-31`, true)
  const view = annualView(db, client, year, () => false, options.overrides)
  const { values, tax, balance } = computeAnnual(year, rows, { prepaid: view.prepaid, badDebts: badDebtsOf(rows), overrides: options.overrides })
  const head = returnHead(db, client, String(year))
  const filingId = prepareFiling(db, {
    clientId: client.id, type: 'USt', period: String(year), version: String(year), title: returnTitle('ust', String(year)), corrected: view.filed !== null, userId, amount: balance,
    payload: annualVatPayload({ year, taxNumber: head.taxNumber, sender: head.sender, created: head.created, cashBasis: client.vatMethod === 'ist', corrected: view.filed !== null, advised: true, business: { name: client.name, street: client.street ?? '', zip: client.zip ?? '', city: client.city ?? '', kind: client.industry }, texts: { withDeduction: options.withDeduction, without: options.without } }, values),
    summary: [['Umsatzsteuer des Jahres', formatEuro(tax)], ['Vorauszahlungen', formatEuro(view.prepaid)], [balance < 0 ? 'Erstattung' : 'Abschlusszahlung', formatEuro(Math.abs(balance))]],
  })
  saveReturn(db, client, 'ust', String(year), { figures: values, options, payable: balance, corrected: view.filed !== null, filingId }, userId)
  return filingId
}
