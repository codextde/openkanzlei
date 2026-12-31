import { z } from 'zod'
import { type ForeignValue, valueForeign } from '../../../../core/closing/currency.ts'
import { addMonths, formatDate } from '../../../../core/dates.ts'
import { type Cents, sum } from '../../../../core/money.ts'
import type { Account } from '../../../../core/ledger/types.ts'
import { withOlderDays, zCents, zDate } from '../../../module.ts'
import { bankAccounts } from '../../bank/accounts.ts'
import { foreignPositions, rateOn } from '../../bank/rates.ts'
import { previousYear } from '../../reports/data.ts'
import { type AccountKey, closingAccount } from './accounts.ts'
import { balanceWithout, bookedDrafts, type Draft, type Helper, type HelperScope } from './frame.ts'

const zCurrency = z.string().regex(/^[A-Z]{3}$/, 'Die Währung hat drei Buchstaben, zum Beispiel USD')
const zInput = z.object({
  /** Units of the currency for one euro; without an entry the rate of the ECB counts. */
  rates: z.record(zCurrency, z.number().positive()).default({}),
  /** Balances as the bank states them, instead of those worked out from the entries; null: the account is kept in euro. */
  accounts: z.array(z.object({ account: z.string().regex(/^\d{4,8}$/, 'Konto fehlt'), currency: zCurrency, foreign: zCents.nullable(), due: zDate.nullable().default(null) })).max(50).default([]),
  /** Lines where the loss counts for tax or not, if other than usual. */
  lasting: z.record(z.string().max(40), z.boolean()).default({}),
})
export type CurrencyInput = z.output<typeof zInput>

export interface CurrencyLine {
  key: string
  account: string
  name: string
  doc1: string | null
  currency: string
  foreign: number
  cost: Cents
  due: string | null
  long: boolean
  lasting: boolean
  /** The foreign balance was typed in. */
  own: boolean
  value: ForeignValue | null
  /** Where the difference is booked. */
  target: string
}
export interface CurrencyRate {
  currency: string
  rate: number | null
  date: string
  source: 'own' | 'ecb' | 'none'
}

/** Money, claims and debts; fixed assets and stock keep the rate of the day they were bought. */
const isMoney = (a: Account): boolean => Boolean(a.bank || a.cash) || /^(aktiva\.(B\.II|B\.IV|A\.III)|passiva\.C)/.test(a.hgb ?? '')

/** Foreign balance of accounts that are kept in another currency: every entry on them names it, over all years. */
function postedAccounts(s: HelperScope): { account: string; currency: string; foreign: number }[] {
  return s.db
    .all<{ account: string; currency: string; foreign: number }>(
      `SELECT p.account, MIN(e.currency) AS currency, CAST(ROUND(SUM(1.0 * ABS(e.fxAmount) * (p.debit - p.credit) / e.amount)) AS INTEGER) AS "foreign"
       FROM postings p JOIN entries e ON e.id = p.entryId
       WHERE p.clientId = $id AND p.account IN (SELECT p.account FROM entries e JOIN postings p ON p.entryId = e.id WHERE e.clientId = $id AND e.fxAmount IS NOT NULL)
         AND e.date <= $end AND p.phase <> 'open' AND p.phase <> 'close' AND p.book = 'all' AND e.amount <> 0 GROUP BY p.account HAVING COUNT(*) = COUNT(e.fxAmount) AND MIN(e.currency) = MAX(e.currency) AND MIN(e.currency) <> 'EUR'`,
      { id: s.client.id, end: s.fy.end },
    )
    .filter((r) => {
      const account = s.chart.get(r.account)
      return account !== undefined && account.kind !== 'customer' && account.kind !== 'supplier' && isMoney(account) && r.foreign !== 0
    })
}

/** What the valuation of last year left on the accounts; it goes out again on the first day of this one. */
function lastYear(s: HelperScope) {
  const before = previousYear(s.db, s.fy)
  return before ? bookedDrafts(s.db, before, 'currency').filter((b) => b.amount !== 0 && !b.key.startsWith('back:')) : []
}

export function currencyLines(s: HelperScope, own: Partial<CurrencyInput>): { lines: CurrencyLine[]; rates: CurrencyRate[] } {
  const input = withOlderDays(() => zInput.parse(own))
  const target = (key: AccountKey) => closingAccount(s.client, s.chart, key)
  const nextYear = addMonths(s.fy.end, 12)
  type Raw = Omit<CurrencyLine, 'long' | 'lasting' | 'value'>
  const raw: Raw[] = []
  const positions = foreignPositions(s.db, s.client.id, s.fy.end)
  for (const p of positions) {
    if (p.kind === 'bank') continue
    raw.push({ key: `item:${p.account}:${p.entryId}`, account: p.account, name: p.name, doc1: p.doc1, currency: p.currency, foreign: p.fxAmount, cost: p.euro, due: p.dueDate, own: false, target: target(p.kind === 'customer' ? 'currencyReceivables' : 'currencyPayables') })
  }
  const before = lastYear(s)
  const typed = input.accounts.flatMap(({ foreign, ...a }) => (foreign === null ? [] : [{ ...a, foreign, own: true }]))
  const banks = bankAccounts(s.db, s.client.id)
  const kept = positions.filter((p) => p.kind === 'bank').map((p) => ({ account: p.account, currency: p.currency, foreign: p.fxAmount }))
  const found = [...kept, ...postedAccounts(s).filter((p) => !banks.some((b) => b.account === p.account))].filter((p) => !input.accounts.some((t) => t.account === p.account && t.currency === p.currency)).map((p) => ({ ...p, due: null, own: false }))
  for (const a of [...typed, ...found]) {
    const old = sum(before.filter((b) => b.book !== 'tax').map((b) => (b.debit === a.account ? b.amount : b.credit === a.account ? -b.amount : 0)))
    raw.push({ key: `account:${a.account}:${a.currency}`, account: a.account, name: s.chart.get(a.account)?.name ?? a.account, doc1: null, currency: a.currency, foreign: a.foreign, cost: balanceWithout(s, 'currency', a.account) - old, due: a.due, own: a.own, target: a.account })
  }
  const rates = [...new Set(raw.map((r) => r.currency))].sort().map((currency): CurrencyRate => {
    if (input.rates[currency]) return { currency, rate: input.rates[currency], date: s.fy.end, source: 'own' }
    const known = rateOn(s.db, currency, s.fy.end)
    return known ? { currency, ...known, source: 'ecb' } : { currency, rate: null, date: s.fy.end, source: 'none' }
  })
  const lines = raw.map((r): CurrencyLine => {
    const rate = rates.find((x) => x.currency === r.currency)!.rate
    const long = r.due !== null && r.due > nextYear
    const lasting = input.lasting[r.key] ?? !long
    return { ...r, long, lasting, value: rate === null ? null : valueForeign({ foreign: r.foreign, cost: r.cost, rate, long, lasting }) }
  })
  return { lines, rates }
}

/** Claims and debts in a foreign currency at the rate of the closing day; the difference goes back when the new year starts. */
export const currency: Helper<CurrencyInput> = {
  title: 'Fremdwährung', law: '§ 256a HGB', applies: (c) => c.profitMethod === 'bilanz', input: zInput,
  plan(s, input) {
    const { lines, rates } = currencyLines(s, input)
    const [gain, loss] = [closingAccount(s.client, s.chart, 'currencyGain'), closingAccount(s.client, s.chart, 'currencyLoss')]
    const drafts = new Map<string, Draft>()
    const add = (line: CurrencyLine, change: Cents, book: Draft['book']) => {
      if (!change) return
      const way = change > 0 ? 'gain' : 'loss'
      const id = [line.target, line.currency, way, book ?? 'all'].join(':')
      const draft = drafts.get(id) ?? { key: `${line.target}:${line.currency}:${way}`, debit: change > 0 ? line.target : loss, credit: change > 0 ? gain : line.target, amount: 0, book, text: `Währungsumrechnung ${line.currency} zum ${formatDate(s.fy.end)}` }
      drafts.set(id, { ...draft, amount: draft.amount + Math.abs(change) })
    }
    for (const line of lines) {
      if (!line.value) continue
      const [hgb, tax] = [line.value.hgb - line.cost, line.value.tax - line.cost]
      if (hgb === tax) add(line, hgb, undefined)
      else (add(line, hgb, 'hgb'), add(line, tax, 'tax'))
    }
    const back = lastYear(s).map((b): Draft => ({ key: `back:${b.key}`, debit: b.debit, credit: b.credit, amount: -b.amount, book: b.book === 'all' ? undefined : (b.book as Draft['book']), date: s.fy.start, text: 'Rücknahme Währungsumrechnung Vorjahr' }))
    const missing = rates.filter((r) => r.rate === null).map((r) => r.currency)
    return {
      steps: [], notes: [], drafts: [...back, ...drafts.values()], missing: missing.length ? `Kurs für ${missing.join(', ')} fehlt` : undefined,
    }
  },
}
