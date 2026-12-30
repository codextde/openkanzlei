import boundaries from '../../../data/pruefgrenzen.json' with { type: 'json' }
import richtsatz from '../../../data/richtsatz.json' with { type: 'json' }
import { bankMatches, belowLimits, type Book, cashCounts, type CashCount, type CheckKey, duplicates, type Entry, type Finding, largeCash, lateEntries, type Limit, missingDocuments, mixedKeys, negativeCash, numberGaps, oddHours, rareUsers, roundAmounts, splitInvoices, sundayInvoices, unusualPairs, vatCheck, type VatLine, yearEndEntries } from '../../../core/audit/checks.ts'
import { type DigitTest, digitTest, enoughAmounts, fitNames } from '../../../core/audit/benford.ts'
import { compareTrade, monthSeries, structure, type TradeClass, tradeFigures } from '../../../core/audit/series.ts'
import { diffDays, formatDate, formatMonth, monthsBetween } from '../../../core/dates.ts'
import { isVatCode, vatRules } from '../../../core/vat/codes.ts'
import type { Db } from '../../db.ts'
import { type Client, corporations } from '../../module.ts'
import { clientSetting, type FiscalYear } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { monthly } from '../ledger/service.ts'
import { employees } from '../payroll/service.ts'
import { balancesAt, monthsOf, previousYear } from '../reports/data.ts'
import { tillChecks } from './till.ts'

export interface AnalysisSettings {
  /** Single entries below this are not worth a question. */
  floor: number
  limits: Limit[]
  /** Class of the Richtsatzsammlung; null: suggested from the industry. */
  trade: string | null
  /** Part of the wages that goes into the product, in percent; only for trades that make something. */
  production: number
}
export const defaultSettings: AnalysisSettings = {
  floor: 25_000,
  limits: boundaries.limits.map(({ amount, label }) => ({ amount, label })),
  trade: null,
  production: 70,
}
export const settingsOf = (c: Client): AnalysisSettings => clientSetting(c, 'audit', defaultSettings)

const entriesOf = (db: Db, fy: FiscalYear) => {
  const rows = db.all<Omit<Entry, 'reversal'> & { reversal: number; reversalOf: number | null }>(
    `SELECT e.id, e.date, e.amount, e.side, e.account, e.contra, e.taxKey, e.doc1, e.text, e.documentId, b.origin, e.phase, e.reversal, e.reversalOf, e.createdAt, e.createdBy
     FROM entries e JOIN batches b ON b.id = e.batchId WHERE e.clientId = ? AND e.fiscalYearId = ? AND e.book IN ('all','hgb') ORDER BY e.date, e.id`, [fy.clientId, fy.id])
  // A booking and its reversal cancel each other: neither is worth a question.
  const undone = new Set(rows.flatMap((r) => (r.reversalOf ? [r.id, r.reversalOf] : [])))
  return rows.filter((r) => !undone.has(r.id)).map((r): Entry => ({ ...r, reversal: Boolean(r.reversal) }))
}

export function bookOf(db: Db, client: Client, fy: FiscalYear): { book: Book; chart: Chart; inactive: Set<number> } {
  const chart = getChart(db, client)
  const users = new Map(db.all<{ id: number; name: string; active: number }>('SELECT id, name, active FROM users').map((u) => [u.id, u]))
  return {
    chart,
    inactive: new Set([...users.values()].filter((u) => !u.active).map((u) => u.id)),
    book: {
      entries: entriesOf(db, fy), kind: (nr) => chart.get(nr)?.kind, name: (nr) => chart.get(nr)?.name ?? nr, isCash: (nr) => chart.get(nr)?.cash === true,
      isMoney: (nr) => chart.get(nr)?.cash === true || chart.get(nr)?.bank === true,
      userName: (id) => (id === null ? 'Automatik' : (users.get(id)?.name ?? 'Unbekannt')), yearEnd: fy.end, floor: settingsOf(client).floor,
    },
  }
}

type AccountLine = { entryId: number; account: string; amount: number }
function vatFindings(db: Db, client: Client, fy: FiscalYear, book: Book, chart: Chart): { found: Finding[]; looked: number } {
  if (client.vatMethod === 'none') return { found: [], looked: 0 }
  const known = new Set(book.entries.map((e) => e.id))
  const sums = db.all<{ entryId: number; account: string; code: string; base: number; input: number; output: number }>(
    `SELECT entryId, MAX(CASE WHEN vatRole = 'base' THEN account END) AS account, vatCode AS code, SUM(CASE WHEN vatRole = 'base' THEN debit - credit ELSE 0 END) AS base,
       SUM(CASE WHEN vatRole = 'in' THEN debit - credit ELSE 0 END) AS input, SUM(CASE WHEN vatRole IN ('out','pending') THEN debit - credit ELSE 0 END) AS output
     FROM postings WHERE clientId = ? AND fiscalYearId = ? AND vatCode IS NOT NULL AND book IN ('all','hgb') GROUP BY entryId, vatCode HAVING account IS NOT NULL`, [client.id, fy.id])
  const lines = sums.flatMap((s): VatLine[] => (known.has(s.entryId) && isVatCode(s.code) ? [{ entryId: s.entryId, account: s.account, code: s.code, rate: vatRules[s.code].rate, base: s.base, tax: s.input || s.output }] : []))
  const taxAccounts = new Set(Object.values(vatRules).flatMap((r) => [r.taxIn, r.taxOut, r.taxPending].flatMap((t) => (t ? [chart.std(t[client.chart])] : []))))
  const typed = book.entries.filter((e) => e.origin === 'manual' && e.phase === 'run' && !e.taxKey).flatMap((e): AccountLine[] => {
    const nr = [e.account, e.contra].find((x) => taxAccounts.has(x))
    // Between two tax accounts nothing is lost: that is the transfer at the end of the period.
    return nr && !['tax_in', 'tax_out'].includes(book.kind(nr === e.account ? e.contra : e.account) ?? '') ? [{ entryId: e.id, account: nr, amount: e.amount }] : []
  })
  const untaxed = db.all<AccountLine>("SELECT entryId, account, SUM(debit - credit) AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? AND vatCode IS NULL AND phase = 'run' AND book IN ('all','hgb') GROUP BY entryId, account HAVING amount <> 0", [client.id, fy.id])
    .filter((l) => known.has(l.entryId) && chart.get(l.account)?.bwa === 'umsatz' && !/im anderen EU-Land|nicht steuerbar/i.test(book.name(l.account)))
  return { found: vatCheck(book, lines, typed, untaxed), looked: lines.length }
}

function cashFindings(db: Db, client: Client, fy: FiscalYear, book: Book, chart: Chart): { negative: Finding[]; counts: Finding[]; days: number; counted: number } {
  const opening = balancesAt(db, client, fy, fy.start).opening
  const negative: Finding[] = []
  let days = 0
  const moves = db.all<{ account: string; date: string; entryId: number; amount: number }>("SELECT account, date, entryId, debit - credit AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? AND account IN (SELECT value FROM json_each(?)) AND phase <> 'open' AND book IN ('all','hgb') ORDER BY date, id", [client.id, fy.id, JSON.stringify(chart.all().filter((a) => a.cash).map((a) => a.nr))])
  for (const account of new Set(moves.map((m) => m.account))) {
    let balance = opening.get(account) ?? 0
    const byDay = new Map<string, { date: string; balance: number; entryIds: number[] }>()
    for (const m of moves) {
      if (m.account !== account) continue
      balance += m.amount
      const day = byDay.get(m.date) ?? { date: m.date, balance, entryIds: [] }
      day.balance = balance
      day.entryIds.push(m.entryId)
      byDay.set(m.date, day)
    }
    days += byDay.size
    negative.push(...negativeCash(book, account, [...byDay.values()]))
  }
  const last = moves.at(-1)?.date ?? fy.start
  const counts: Finding[] = []
  let counted = 0
  for (const b of db.all<{ id: number; name: string; account: string; start: string }>('SELECT id, name, account, start FROM cashBooks WHERE clientId = ? AND active = 1', [client.id])) {
    const list = db.all<CashCount>('SELECT date, total, expected, countedBy AS "by" FROM cashCounts WHERE bookId = ? AND date BETWEEN ? AND ? ORDER BY date', [b.id, fy.start, fy.end])
    counted += list.length
    counts.push(...cashCounts(b, list, monthsBetween(b.start > fy.start ? b.start : fy.start, last)))
  }
  return { negative, counts, days, counted }
}

export interface CheckResult {
  key: CheckKey
  /** How much was looked at. */
  looked: number
  unit: string
}
/** Runs every check on the books of a year. `payroll`: may compare with the bank accounts of the staff. */
export function runChecks(db: Db, client: Client, fy: FiscalYear, payroll: boolean): { findings: Finding[]; checks: CheckResult[]; entries: number } {
  const { book, chart, inactive } = bookOf(db, client, fy)
  const { limits } = settingsOf(client)
  const findings: Finding[] = []
  const checks: CheckResult[] = []
  const all = book.entries.length
  const note = (keys: CheckKey[], found: Finding[], looked = all, unit = 'Buchungen') => {
    findings.push(...found)
    if (looked) checks.push(...keys.map((key) => ({ key, looked, unit })))
  }
  const cash = cashFindings(db, client, fy, book, chart)
  note(['negativeCash'], cash.negative, cash.days, 'Kassentage')
  note(['cashCount'], cash.counts, cash.counted || cash.counts.length, 'Zählungen')
  const till = tillChecks(db, fy, settingsOf(client).floor)
  if (till) note(till.keys, till.findings, till.looked, 'Kassenbelege')
  note(['cashLarge'], largeCash(book, boundaries.cashIdentification.amount), cash.days, 'Kassentage')
  note(['duplicate'], duplicates(book))
  note(['gap', 'reused'], numberGaps(book))

  const spending = new Map<string, { amount: number; entryIds: number[] }>()
  for (const e of book.entries) for (const nr of [e.account, e.contra]) {
    if (book.kind(nr) !== 'supplier' || (nr === e.account) !== (e.side === 'H')) continue
    const s = spending.get(nr) ?? { amount: 0, entryIds: [] }
    s.amount += e.amount
    s.entryIds.push(e.id)
    spending.set(nr, s)
  }
  const suppliers = db.all<{ account: string; name: string; iban: string | null }>("SELECT account, name, iban FROM partners WHERE clientId = ? AND kind = 'supplier' AND iban IS NOT NULL", [client.id])
  const staff = payroll ? employees(db, client.id, { who: 'all' }).map((e) => ({ name: `${e.firstName} ${e.lastName}`, iban: e.iban ?? null })) : []
  note(payroll ? ['employeeBank', 'sharedBank'] : ['sharedBank'], bankMatches(suppliers, staff, (nr) => spending.get(nr) ?? { amount: 0, entryIds: [] }), suppliers.length, 'Bankverbindungen')

  note(['split'], splitInvoices(book, limits))
  note(['limit'], belowLimits(book, limits))
  const vat = vatFindings(db, client, fy, book, chart)
  note(['vat'], vat.found, vat.looked, 'Steuerzeilen')
  note(['vatMix'], mixedKeys(book))
  note(['pair'], unusualPairs(book))
  note(['yearEnd'], yearEndEntries(book))
  note(['late'], lateEntries(book))
  note(['night'], oddHours(book))
  note(['sunday'], sundayInvoices(book))
  note(['user'], rareUsers(book, inactive))
  note(['noDocument', 'noText'], missingDocuments(book, (nr) => ['abschreibung', 'personal'].includes(chart.get(nr)?.bwa ?? '')))
  note(['round'], roundAmounts(book))

  const course = courseOf(db, client, fy)
  note(['markup'], course.points.filter((p) => p.odd).map((p) => ({ check: 'markup', key: p.month, severity: 'medium', title: `${formatMonth(p.month)}: Aufschlag ${p.markup!.toLocaleString('de-DE')} %`, reason: `Üblich sind in diesem Jahr etwa ${course.middle!.toLocaleString('de-DE')} %. Ein Sprung entsteht durch fehlende Erlöse, Einkauf auf Vorrat oder Rechnungen im falschen Monat.`, entryIds: [], amount: Math.abs(p.sales - p.goods) })), course.middle === null ? 0 : course.points.length, 'Monate')
  let digits = 0
  for (const set of ['purchases', 'sales'] as const) {
    const rows = amountsOf(db, client, fy, set)
    const test = digitTest(rows.map((r) => r.amount), 1)
    if (test.n < enoughAmounts) continue
    digits += test.n
    findings.push(...digitFinding(amountSets[set], set, test, rows))
  }
  if (digits) checks.push({ key: 'benford', looked: digits, unit: 'Beträge' })
  return { findings, checks, entries: all }
}

export function digitFinding(name: string, key: string, test: DigitTest, rows: AmountRow[]): Finding[] {
  const peaks = test.rows.filter((r) => r.z > 2.576 && r.actual > r.expected)
  if (test.fit !== 'none' || !peaks.length) return []
  return [{ check: 'benford', key, severity: 'low', title: `${name}: zu viele Beträge beginnen mit ${peaks.map((p) => p.digit).join(', ')}`, reason: `${fitNames[test.fit]} mit der Benford-Verteilung bei ${test.n.toLocaleString('de-DE')} Beträgen. Feste Preise und Abos erklären das oft; sonst lohnt eine Stichprobe aus diesen Beträgen.`, entryIds: rows.filter((r) => peaks.some((p) => String(r.amount)[0] === String(p.digit))).map((r) => r.id), amount: 0 }]
}

export const amountSets = { purchases: 'Eingangsrechnungen und Aufwand', sales: 'Erlöse', cash: 'Kasse', all: 'Alle Buchungen' } as const
export type AmountSet = keyof typeof amountSets
export interface AmountRow {
  id: number
  date: string
  account: string
  contra: string
  doc1: string | null
  text: string | null
  amount: number
}
/** Amounts for the digit test: opening balances, depreciation and pay are left out, because they are calculated. */
export const amountsOf = (db: Db, client: Client, fy: FiscalYear, set: AmountSet): AmountRow[] => pickAmounts(bookOf(db, client, fy).book, set)
export function pickAmounts(book: Book, set: AmountSet): AmountRow[] {
  const kinds = { purchases: ['expense', 'supplier'], sales: ['revenue', 'customer'] } as const
  return book.entries.filter((e) => {
    if (e.phase !== 'run' || e.reversal || ['payroll', 'assets', 'vat', 'opening', 'recurring'].includes(e.origin)) return false
    if (set === 'all') return true
    if (set === 'cash') return book.isCash(e.account) || book.isCash(e.contra)
    // Payments repeat the amounts of the invoices, so only the invoice counts.
    if ((book.isMoney(e.account) || book.isMoney(e.contra)) && [e.account, e.contra].some((nr) => ['customer', 'supplier'].includes(book.kind(nr) ?? ''))) return false
    return [e.account, e.contra].some((nr) => (kinds[set] as readonly string[]).includes(book.kind(nr) ?? ''))
  }).map(({ id, date, account, contra, doc1, text, amount }) => ({ id, date, account, contra, doc1, text, amount }))
}

const lastBooked = (db: Db, fy: FiscalYear) => db.value<string>("SELECT MAX(date) FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase = 'run'", [fy.clientId, fy.id])

/** Sales, goods and markup per month. */
export function courseOf(db: Db, client: Client, fy: FiscalYear) {
  const chart = getChart(db, client)
  const last = lastBooked(db, fy)?.slice(0, 7) ?? ''
  const sums = new Map(monthsOf(fy).filter((m) => m <= last).map((month) => [month, { month, sales: 0, goods: 0 }]))
  for (const m of monthly(db, client.id, fy, { withoutClosing: true })) {
    const row = sums.get(m.month)
    const bwa = chart.get(m.account)?.bwa
    if (!row) continue
    if (bwa === 'umsatz') row.sales -= m.amount
    if (bwa === 'material') row.goods += m.amount
  }
  return monthSeries([...sums.values()])
}

export const trades = richtsatz.classes as unknown as TradeClass[]
export const tradeSource = richtsatz.$source
/** Class whose name shares the longest word with the industry of the client; shops only for those who buy goods. */
export function suggestTrade(industry: string | null, goods: boolean): string | null {
  const words = (text: string) => text.toLowerCase().split(/[^a-zäöüßé]+/).filter((w) => w.length >= 4 && !['einzelhandel', 'gewerbe', 'auch', 'verschiedener', 'sonstige'].includes(w))
  const own = words(industry ?? '')
  const score = (name: string) => Math.max(0, ...words(name).flatMap((w) => own.map((o) => (o.includes(w) || w.includes(o) ? Math.min(w.length, o.length) : 0))))
  const best = trades.filter((t) => goods || !t.name.includes('Einzelhandel')).map((t) => ({ name: t.name, points: score(t.name) })).sort((a, b) => b.points - a.points)[0]!
  return best.points >= 4 ? best.name : null
}

/** Costs as shares of turnover against last year, and against the trade. */
export function structureOf(db: Db, client: Client, fy: FiscalYear) {
  const settings = settingsOf(client)
  const chart = getChart(db, client)
  const last = lastBooked(db, fy) ?? fy.end
  const list = balancesAt(db, client, fy, fy.end).list
  const before = previousYear(db, fy)
  const old = before ? balancesAt(db, client, before, before.end).list : []
  const costs = (rows: typeof list) => new Map(rows.filter((r) => r.account.kind === 'expense').map((r) => [r.account.nr, r.amount]))
  const sales = (rows: typeof list) => -rows.filter((r) => r.account.bwa === 'umsatz').reduce((n, r) => n + r.amount, 0)

  const name = settings.trade ?? suggestTrade(client.industry, list.some((r) => r.account.bwa === 'material' && r.amount > 0))
  const trade = trades.find((t) => t.name === name) ?? null
  const makes = Boolean(trade?.rates.some((r) => r.gross2))
  // The rates stand for sole traders; what a company pays its own managers has to come back out (number 6 of the preface).
  const bosses = corporations.includes(client.legalForm) ? list.filter((r) => /geschäftsführer/i.test(r.account.name) && r.account.bwa === 'personal') : []
  const figures = tradeFigures(list.filter((r) => !bosses.includes(r)), makes ? settings.production / 100 : 0)
  const share = Math.min(1, (diffDays(fy.start, last) + 1) / (diffDays(fy.start, fy.end) + 1))
  const running = share < 0.97
  return {
    sales: sales(list), salesBefore: sales(old), before: before?.name ?? null, running: running ? formatDate(last) : null,
    rows: structure(costs(list), costs(old), sales(list), sales(old), (nr) => chart.get(nr)?.name ?? nr),
    trade: trade && figures.sales > 0 ? { name: trade.name, suggested: settings.trade === null, makes, figures, bosses: bosses.reduce((n, r) => n + r.amount, 0), ...compareTrade(trade, figures, figures.sales / (running ? share : 1)) } : null,
    production: settings.production,
  }
}
