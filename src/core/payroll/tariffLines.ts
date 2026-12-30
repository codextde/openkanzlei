import { formatEuro, percentOf, round, type Cents } from '../money.ts'
import type { LineInput, Plan } from './lines.ts'
import { type OfficialMonth, officialLines } from './officialLines.ts'
import { yearParams } from './params.ts'
import { line, type Payee, type PayLine, sumLines } from './slip.ts'
import type { FundRates } from './tariffData.ts'
import { type LimitKind, limitRule, payLimit, pensionable, splitLevy } from './tariffFund.ts'
import { countsForYearly, yearlyAmount } from './tariffYearly.ts'
import { standardWageType, type WageType } from './wagetypes.ts'

/** What a pay table adds to a month: allowances, Jahressonderzahlung, pension fund, savings. */
export interface TariffMonth {
  /** Table, group, step and hours in words. */
  label: string
  /** Group and step for the payslip. */
  grade?: string
  /** Parts of a month are counted in calendar days (§ 24 Abs. 3 TVöD). */
  calendar: boolean
  allowances: { nr: string; name: string; segments: LineInput['segments'] }[]
  /** `base` is null when the average comes from this month itself. */
  yearly: { percent: number; base: { amount: Cents; how: string } | null; missing: number; parental: number; /** Part for a training in the same year, before the job. */ training?: { percent: number; base: Cents; months: number } } | null
  /** Expected Jahressonderzahlung of a normal year. */
  yearlyUsual: Cents
  fund: { rates: FundRates; restructuring: number; payee: Payee; first: boolean; above: LimitKind | null } | null
  /** Employer's share of a savings contract. */
  vwl: Cents
  /** Pay of a civil servant. */
  official?: OfficialMonth
  warnings: string[]
}

const numberText = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 3 })

/** Allowances cut like the basic pay: by `pay` for a month, by the paid hours otherwise. */
export function allowanceLines(i: LineInput, base: PayLine[], pay: (segments: LineInput['segments'], w: WageType) => PayLine | null): PayLine[] {
  return (i.tariff?.allowances ?? []).flatMap((a) => {
    if (i.entries.some((m) => m.nr === a.nr && m.text === a.name)) return []
    const w = { ...(i.wageType(a.nr) ?? standardWageType(a.nr)), name: a.name }
    if (i.employee.payKind !== 'hourly') {
      const l = pay(a.segments, w)
      return l ? [{ ...l, how: l.how.map((h) => h.replace(/^(Monatsgehalt laut Vertrag|Grundgehalt|Anwärtergrundbetrag)/, i.employee.kind === 'official' ? 'Monatsbetrag' : 'Monatsbetrag nach Tarif')) }] : []
    }
    const quantity = base.reduce((n, l) => (l.nr === '1010' ? n + (l.quantity ?? 0) : n), 0)
    const rate = a.segments.at(-1)!.salary
    const amount = round(quantity * rate)
    return amount ? [line(w, amount, [`${numberText(quantity)} Stunden × ${formatEuro(rate)}`], { quantity, rate, unit: 'hour' })] : []
  })
}

function yearlyLine(i: LineInput, lines: PayLine[]): PayLine | null {
  const y = i.tariff?.yearly
  // A typed amount replaces the calculated one.
  if (!y || i.entries.some((m) => m.nr === '1450')) return null
  const now = sumLines(lines, countsForYearly)
  const base = y.base ?? { amount: now, how: `Entgelt dieses Monats ${formatEuro(now)}` }
  const { training: t } = y
  const training = t ? yearlyAmount(t.base, t.percent, 12 - t.months) : 0
  const amount = yearlyAmount(base.amount, y.percent, y.missing) + training
  if (!amount) return null
  return line(standardWageType('1450'), amount, [`${base.how} = ${formatEuro(base.amount)}`, `${numberText(y.percent)} % davon${y.missing ? `, für ${y.missing} Monate ohne Entgelt je ein Zwölftel weniger` : ''}`, ...(t ? [`Aus der Ausbildung: ${numberText(t.percent)} % von ${formatEuro(t.base)}, ${t.months} von 12 Monaten = ${formatEuro(training)}`] : [])], y.parental ? { unfunded: round((amount * y.parental) / (12 - y.missing)) } : {})
}

/** Savings: the employer's share of the agreement comes out of the agreed total. */
const withSavings = (plans: Plan[], share: Cents): Plan[] => plans.map((p) => (p.kind === 'vwl' && !p.employer && share ? { ...p, employer: Math.min(share, p.employee), employee: Math.max(0, p.employee - share) } : p))

function levyLines(i: LineInput, lines: PayLine[], yearly: PayLine | null): { lines: PayLine[]; plans: Plan[] } {
  const fund = i.tariff?.fund
  if (!fund) return { lines: [], plans: [] }
  const p = yearParams(Number(i.month.slice(0, 4)))
  const base = pensionable([...lines, ...(yearly ? [yearly] : [])], i.month)
  if (!base) return { lines: [], plans: [] }
  const { rates, payee, first } = fund
  const of = (rate: number) => round((base * rate) / 100)
  const limit = fund.above && payLimit(fund.above, i.month, yearly !== null || lines.some((l) => l.nr === '1450'))
  const excess = limit === null ? 0 : Math.max(0, base - limit)
  const rule = fund.above && limitRule(fund.above)
  const more = rule ? percentOf(excess, rule.percent) : 0
  const moreHow = rule && limit !== null ? `${rule.percent} % von ${formatEuro(excess)} über dem Grenzbetrag von ${formatEuro(limit)} (${rule.law})` : ''
  const plans: Plan[] = rates.capital || rates.capitalOwn ? [{ id: 0, kind: 'fund', provider: payee.name, contract: payee.reference, employee: of(rates.capitalOwn), employer: of(rates.capital), iban: payee.iban, bic: payee.bic, pooled: true }] : []
  if (fund.above === 'voluntary' && more) plans.push({ id: 0, kind: 'fund', provider: payee.name, contract: 'Freiwillige Versicherung, § 82 Abs. 1 VBLS', employee: 0, employer: more, iban: payee.iban, bic: payee.bic })
  const extra = fund.above === 'levy' ? more : 0
  // § 3 Nr. 56 Satz 3 EStG: contributions free by Nr. 63 use up the limit of the levy.
  const funded = Math.min(Math.max(0, p.steuerfrei.bavSteuerfreiJahr - i.year.pensionTaxFree), [...plans, ...i.plans].reduce((n, x) => (['insurance', 'fund', 'pension'].includes(x.kind) ? n + x.employee + x.employer : n), 0))
  const before = i.year.levy ?? { months: 0, free: 0, funded: 0 }
  const freeRoom = round((p.steuerfrei.umlagefinanzierteBavJahr * (before.months + 1)) / 12) - before.free - before.funded - funded
  const s = splitLevy({ base, rates, freeRoom, first, extra })
  const what = `Zusatzversorgungspflichtiges Entgelt ${formatEuro(base)}`
  const result: PayLine[] = []
  const push = (nr: string, amount: Cents, text: string | null, how: string[], change: Partial<PayLine> = {}) => void (amount > 0 && result.push(line(standardWageType(nr), amount, [...how, what], { payee, text, ...change })))
  const levy = `Umlage ${numberText(rates.levy)} % = ${formatEuro(s.levy - extra)}`
  const social = `Hinzurechnung zur Sozialversicherung ${formatEuro(s.social)} (§ 1 Abs. 1 Satz 3 und 4 SvEV)`
  // The usual levy takes the tax-free and the flat-taxed room first.
  const usual = { free: Math.min(s.free, s.levy - extra), flat: 0 }
  usual.flat = Math.min(s.flat, s.levy - extra - usual.free)
  // Social security takes the flat-taxed part first, then the free one, so that each keeps a single line where possible.
  let left = s.socialUntaxed
  const parts = [
    { nr: '5140', amount: usual.flat, flat: true }, { nr: '5142', amount: s.flat - usual.flat, flat: true },
    { nr: '5140', amount: usual.free, flat: false }, { nr: '5142', amount: s.free - usual.free, flat: false },
  ]
  for (const p of parts) {
    const counted = Math.min(p.amount, left)
    left -= counted
    const how = [p.nr === '5140' ? levy : `Zusätzliche Umlage: ${moreHow}`, p.flat ? 'Pauschal mit 20 % versteuert vom Arbeitgeber (§ 40b EStG)' : 'Steuerfrei nach § 3 Nr. 56 EStG']
    const text = p.flat ? 'pauschal versteuert' : 'steuerfrei'
    const tax: Partial<PayLine> = p.flat ? { tax: 'pauschal20' } : {}
    push(p.nr, counted, `${text}, beitragspflichtig`, [...how, social], { ...tax, sv: 'laufend' })
    push(p.nr, p.amount - counted, text, how, tax)
  }
  const above = first ? 'Über den Grenzen: der Mitarbeiter versteuert diesen Teil' : 'Nebenbeschäftigung: ganz steuer- und beitragspflichtig'
  const usualTaxed = s.levy - extra - usual.free - usual.flat
  push('5140', usualTaxed, 'mit dem Lohn versteuert', [levy, above], { tax: 'laufend', sv: 'laufend' })
  push('5142', s.taxed - usualTaxed, 'mit dem Lohn versteuert', [`Zusätzliche Umlage: ${moreHow}`, above], { tax: 'laufend', sv: 'laufend' })
  push('1460', of(fund.restructuring), null, [`${numberText(fund.restructuring)} %, kein Arbeitslohn (§ 19 Abs. 1 Satz 1 Nr. 3 Satz 2 Buchst. d EStG)`])
  push('5141', s.own, 'Umlage', [`Eigener Anteil ${numberText(rates.levyOwn)} % aus dem Netto`])
  return { lines: result, plans }
}

/** Jahressonderzahlung and pension fund; `plans` are the contracts with what the agreement adds to them. */
export function tariffLines(i: LineInput, lines: PayLine[], warnings: string[]): { lines: PayLine[]; plans: Plan[] } {
  if (!i.tariff) return { lines: [], plans: i.plans }
  warnings.push(...i.tariff.warnings)
  const yearly = yearlyLine(i, lines)
  const plans = withSavings(i.plans, i.tariff.vwl)
  const fund = levyLines(i, lines, yearly)
  const official = i.tariff.official ? officialLines(i, i.tariff.official, lines) : []
  return { lines: [...(yearly ? [yearly] : []), ...fund.lines, ...official], plans: [...fund.plans, ...plans] }
}
