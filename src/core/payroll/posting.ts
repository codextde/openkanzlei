import type { ChartName } from '../ledger/types.ts'
import { allocate, type Cents } from '../money.ts'
import { PAID_ABROAD } from './inbound.ts'
import { keptTax, type PayLine, type Slip, slipTax, type SvLineYear } from './slip.ts'

/** Collective accounts of the wage posting. */
export const payrollAccounts = {
  skr03: { clearing: '1755', wages: '1740', tax: '1741', taxKept: '8603', social: '1742', fund: '1743', agency: '1544', authority: '1500', claims: '1748', people: '1530', socialCost: '4130', miniCost: '4144', miniTax: '4194', flatTax: '4149', flatTaxShort: '4199', pensionCost: '4165', car: '8611', inKind: '8613', food: '8591', benefits: '8614' },
  skr04: { clearing: '3790', wages: '3720', tax: '3730', taxKept: '4830', social: '3740', fund: '3741', agency: '1457', authority: '1300', claims: '3725', people: '1340', socialCost: '6110', miniCost: '6171', miniTax: '6036', flatTax: '6069', flatTaxShort: '6040', pensionCost: '6140', car: '4947', inKind: '4948', food: '4941', benefits: '4949' },
} as const satisfies Record<ChartName, Record<string, string>>

export interface PostingItem {
  debit: string
  credit: string
  cost: string | null
  text: string
  /** Negative for corrections. */
  amount: Cents
  /** Pay of a civil servant: municipal charts keep it apart. */
  official?: true
}

const employerPlans = new Set(['1460', '5120', '5130', '5131', '5140', '5142', '5160', '5170', '5180'])
/** Classes 5 and 6 are free in SKR03; municipal charts keep their personnel costs there. */
const profitAndLoss = (nr: string, chart: ChartName) => (chart === 'skr03' ? /^[24568]/ : /^[4-7]/).test(nr)

type Add = (debit: string, credit: string, amount: Cents, text: string, cost?: string | null) => void
/** Collects the postings of a slip; what costs the firm something is divided among the cost centres of the person. */
const into = (items: PostingItem[], s: Slip, chart: ChartName): Add =>
  (debit, credit, amount, text, cost = null) => {
    if (amount === 0) return
    const official = s.person.kind === 'official' && (profitAndLoss(debit, chart) || profitAndLoss(credit, chart)) ? { official: true as const } : {}
    const shares = !cost && s.person.costs.length && (profitAndLoss(debit, chart) || profitAndLoss(credit, chart)) ? s.person.costs : null
    if (!shares) return void items.push({ ...official, debit, credit, amount, text, cost: cost && (profitAndLoss(debit, chart) || profitAndLoss(credit, chart)) ? cost : null })
    allocate(amount, shares.map((c) => c.percent)).forEach((part, i) => part && items.push({ ...official, debit, credit, amount: part, text, cost: shares[i]!.nr }))
  }

/** What is owed to the insurers: kept back from the pay, borne by the firm, and the 2 percent of a Minijob. `lines`: those of one insurer. */
export function socialPostings(s: Slip, chart: ChartName, lines: SvLineYear[] = s.sv.lines): PostingItem[] {
  const a = payrollAccounts[chart]
  const items: PostingItem[] = []
  const add = into(items, s, chart)
  const mini = (l: SvLineYear) => (l.part === undefined ? s.person : s.sv.parts![l.part]!).personGroup === '109'
  const sum = (pick: (l: SvLineYear) => Cents) => lines.reduce((n, l) => n + pick(l), 0)
  const firm = (l: SvLineYear) => (l.branch === 'pauschsteuer' ? 0 : l.arbeitgeber)
  add(a.clearing, a.social, sum((l) => l.arbeitnehmer), 'Sozialversicherung Arbeitnehmeranteil')
  add(a.miniCost, a.social, sum((l) => (mini(l) ? firm(l) : 0)), 'Pauschale Beiträge und Umlagen Minijob')
  add(a.socialCost, a.social, sum((l) => (mini(l) ? 0 : firm(l))), 'Sozialversicherung Arbeitgeberanteil und Umlagen')
  add(a.miniTax, a.social, sum((l) => (l.branch === 'pauschsteuer' ? l.gesamt : 0)), 'Pauschsteuer Minijob')
  return items
}

/** Wage posting of one pay slip: everything runs over the clearing account, which must come out at zero. */
export function slipPostings(s: Slip, chart: ChartName): PostingItem[] {
  const a = payrollAccounts[chart]
  const items: PostingItem[] = []
  const add = into(items, s, chart)
  const own = (l: PayLine) => l.accounts[chart]
  /** Benefits with VAT: the revenue accounts take it out of the amount. */
  const taxed = (debit: string, l: PayLine) => {
    add(debit, a.food, l.vat7 ?? 0, l.name, l.cost)
    add(debit, l.nr.startsWith('300') ? a.car : a.inKind, l.vatValue! - (l.vat7 ?? 0), l.name, l.cost)
  }
  // The subsidy of a voluntary member is part of the contributions, unless the member pays the insurer himself.
  const firmPays = s.lines.some((l) => l.nr === '8020')
  for (const l of s.lines) {
    // Pay of an employer abroad is in his books; here only its tax is booked.
    if (l.nr === '8140' || l.nr === '8020' || (l.nr === '9020' && firmPays && !l.selfPays) || PAID_ABROAD.includes(l.nr)) continue
    if (l.kind === 'benefit') {
      if (l.vatValue === undefined) add(own(l), a.benefits, l.amount, l.name, l.cost)
      else {
        taxed(own(l), l)
        add(a.benefits, own(l), l.vatValue - l.amount, l.nr === '3007' ? l.name : `${l.name}, Unterschied zur Umsatzsteuer`, l.cost)
      }
      if (l.owed) add(a.people, a.benefits, l.owed, l.name)
    } else if (l.kind === 'earning' || l.kind === 'net') add(own(l), a.clearing, l.amount, l.name, l.cost)
    else if (l.kind === 'deduction') l.vatValue === undefined ? add(a.clearing, own(l), l.amount, l.name) : taxed(a.clearing, l)
    else if (employerPlans.has(l.nr)) add(own(l), a.claims, l.amount, l.name, l.cost)
    else if (l.nr.startsWith('52')) {
      // Contributions are owed to the fund; refunds lower the debt, or are claimed from the Agentur für Arbeit or the health authority.
      const other = l.nr === '5230' ? a.agency : l.nr === '5250' ? a.authority : a.fund
      l.amount < 0 ? add(other, own(l), -l.amount, l.name, l.cost) : add(own(l), other, l.amount, l.name, l.cost)
    }
  }
  add(a.clearing, a.tax, slipTax(s), 'Lohnsteuer, Solidaritätszuschlag, Kirchensteuer')
  for (const f of s.tax.flat) add(f.nr === '1060' || f.nr === '1052' ? a.flatTaxShort : a.flatTax, a.tax, f.wage + f.soli + f.church, 'Pauschale Lohnsteuer')
  const kept = keptTax(s)
  add(a.tax, a.taxKept, kept.support, 'BAV-Förderbetrag (§ 100 EStG)')
  add(a.tax, a.taxKept, kept.ship, 'Einbehaltene Lohnsteuer der Besatzung (§ 41a Abs. 4 EStG)')
  items.push(...socialPostings(s, chart))
  if (s.payout >= 0) add(a.clearing, a.wages, s.payout, 'Auszahlung Nettolöhne')
  else add(a.people, a.clearing, -s.payout, 'Überzahlung, Forderung an Mitarbeiter')

  const rest = items.reduce((n, i) => n + (i.credit === a.clearing ? i.amount : 0) - (i.debit === a.clearing ? i.amount : 0), 0)
  if (rest !== 0) throw new Error(`Wage posting of ${s.person.lastName} ${s.month} does not balance: ${rest}`)
  return items
}

/** Sums postings by accounts, cost centre and text; differences count with their sign. */
export function collect(slips: { slip: Slip; before: Slip | null }[], chart: ChartName): PostingItem[] {
  const sums = new Map<string, PostingItem>()
  const put = (items: PostingItem[], sign: 1 | -1) => {
    for (const i of items) {
      const key = [i.debit, i.credit, i.cost, i.text, i.official].join('|')
      const known = sums.get(key)
      if (known) known.amount += sign * i.amount
      else sums.set(key, { ...i, amount: sign * i.amount })
    }
  }
  for (const { slip, before } of slips) {
    put(slipPostings(slip, chart), 1)
    if (before) put(slipPostings(before, chart), -1)
  }
  return [...sums.values()].filter((i) => i.amount !== 0).sort((x, y) => x.debit.localeCompare(y.debit) || x.credit.localeCompare(y.credit) || (x.cost ?? '').localeCompare(y.cost ?? ''))
}
