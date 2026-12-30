import form from '../../data/eur.json' with { type: 'json' }
import { standardNr } from '../ledger/types.ts'
import { type Cents, round, sum } from '../money.ts'
import type { ReportAccount } from './statements.ts'

/** Part of a posting that counts for the year: everything paid, or the paid share of an invoice. */
export interface CashPosting {
  account: ReportAccount
  /** Debit minus credit. */
  amount: Cents
}
export interface EurAccount {
  nr: string
  name: string
  amount: Cents
}
export interface EurLine {
  id: string
  kz: string | null
  /** Line of the form of that year; null when the form does not have it yet. */
  line: number | null
  label: string
  type: 'income' | 'expense' | 'info'
  section: string
  /** false: shown on the form, but not part of the expenses. */
  deductible: boolean
  /** -1: a reduction inside the expenses. */
  sign: 1 | -1
  amount: Cents
  accounts: EurAccount[]
}
export interface Eur {
  year: string
  /** The form of this year is known; otherwise the lines of the latest known form are shown. */
  formYear: string
  lines: EurLine[]
  income: Cents
  expenses: Cents
  profit: Cents
  notDeductible: Cents
  /** Booked on accounts that never touch money, so they are not in the form. */
  withoutLine: EurAccount[]
}

interface Raw {
  id: string
  kz: string | null
  line: Record<string, number | null>
  label: string
  type: string
  section: string | null
  deductible?: boolean
  sign?: number
}
const raw = form as unknown as Raw[]
export const eurFormYears = Object.keys(raw[0]!.line).sort()
/** Where the part that is not deductible is shown on the form. */
const refused: Record<string, string> = { 'aus.174': 'aus.164', 'aus.175': 'aus.165', 'aus.172': 'aus.162', 'aus.177': 'aus.168' }

/** Anlage EÜR (§ 4 Abs. 3 EStG) from postings that were already reduced to what was paid. */
export function buildEur(postings: CashPosting[], year: string, options: { smallBusiness?: boolean } = {}): Eur {
  const formYear = eurFormYears.includes(year) ? year : year < eurFormYears[0]! ? eurFormYears[0]! : eurFormYears.at(-1)!
  const lines = new Map(raw.filter((r) => r.type !== 'none').map((r) => [r.id, new Map<string, EurAccount>()]))
  const withoutLine = new Map<string, EurAccount>()
  const typeOf = new Map(raw.map((r) => [r.id, r]))
  const add = (id: string, account: ReportAccount, amount: Cents) => {
    const target = lines.get(id)
    const into = target ?? withoutLine
    const credit = target ? typeOf.get(id)!.type === 'income' || id === 'priv.123' : false
    const entry = into.get(account.nr) ?? { nr: account.nr, name: account.name, amount: 0 }
    entry.amount += (credit ? -amount : amount) || 0
    into.set(account.nr, entry)
  }
  for (const { account, amount } of postings) {
    if (!account.eur || amount === 0) continue
    // VAT paid and VAT refunded stand in two lines, whichever account was used.
    const usual = account.eur === 'aus.186' ? amount >= 0 : amount <= 0
    let id = account.eurAlt && !usual ? account.eurAlt : account.eur
    if (id === 'ein.112' && options.smallBusiness) id = 'ein.111'
    if (id === 'none' && account.kind !== 'revenue' && account.kind !== 'expense') continue
    add(id, account, amount)
  }

  // Entertainment: 30 % are not deductible, unless they were already booked on the account for it.
  const accounts = new Map(postings.map((p) => [p.account.nr, p.account]))
  for (const account of accounts.values()) {
    const share = account.nonDeductible
    const to = refused[account.eur ?? '']
    if (!share || share >= 1 || !to) continue
    const own = lines.get(account.eur!)!.get(account.nr)
    if (!own) continue
    const booked = [...lines.get(to)!.values()].filter((a) => standardNr(accounts.get(a.nr)!) === account.nonDeductibleTo)
    const already = sum(booked.map((a) => a.amount))
    const missing = round((own.amount + already) * share) - already
    if (missing <= 0) continue
    own.amount -= missing
    lines.get(to)!.set(account.nr, { nr: account.nr, name: account.name, amount: missing })
  }

  const result: EurLine[] = raw.flatMap((r) => {
    const list = [...(lines.get(r.id)?.values() ?? [])].filter((a) => a.amount !== 0).sort((a, b) => a.nr.localeCompare(b.nr))
    if (list.length === 0) return []
    return [{ id: r.id, kz: r.kz, line: r.line[formYear] ?? null, label: r.label, type: r.type as EurLine['type'], section: r.section ?? '', deductible: r.deductible !== false, sign: r.sign === -1 ? -1 : 1, amount: sum(list.map((a) => a.amount)), accounts: list }]
  })
  const income = sum(result.filter((l) => l.type === 'income').map((l) => l.amount))
  const expenses = sum(result.filter((l) => l.type === 'expense' && l.deductible).map((l) => l.sign * l.amount))
  return {
    year, formYear, lines: result, income, expenses, profit: income - expenses,
    notDeductible: sum(result.filter((l) => !l.deductible).map((l) => l.amount)),
    withoutLine: [...withoutLine.values()].filter((a) => a.amount !== 0),
  }
}
