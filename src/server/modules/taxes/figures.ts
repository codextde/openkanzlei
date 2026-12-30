import { type Cents, sum } from '../../../core/money.ts'
import type { TaxStep } from '../../../core/tax/est.ts'
import type { InterestResult } from '../../../core/tax/interestLimit.ts'
import { type Db, json } from '../../db.ts'
import type { Client } from '../../module.ts'
import { gewstFigures, kstFigures } from './corporate.ts'
import type { ContributionResult } from './contribution.ts'
import { estFigures, type EstOutcome, estReader, isEstYear, lossAfter } from './est.ts'
import { festFigures } from './fest.ts'
import { formOf } from './forms/index.ts'
import { Reader } from './forms/types.ts'
import type { Allocation, PartnerShare } from './partners.ts'
import { requestFigures } from './requests.ts'
import { dataOf, isDone, type ReturnRow } from './store.ts'

/** What a return comes to, in one shape for every tax. */
export interface Outcome {
  steps: TaxStep[]
  warnings: string[]
  /** The tax itself, and what is left to pay (negative: refund). null for returns without a tax of their own. */
  total: Cents | null
  payable: Cents | null
  headline: { label: string; amount: Cents }[]
  /** Surcharge and church tax inside what was paid already. */
  paidBeside?: Cents
  /** Loss that goes into next year. */
  lossForward: Cents
  partners?: PartnerShare[]
  incomes?: Allocation['incomes']
  contribution?: ContributionResult
  /** Interest barrier, when there is enough interest. */
  interest?: InterestResult
  municipalities?: { name: string; multiplier: number; base: Cents; tax: Cents }[]
  est?: Pick<EstOutcome, 'joint' | 'riester'> & { taxableIncome: Cents; totalIncome: Cents; averageRate: number; marginalRate: number; capitalMode: 'flat' | 'tariff'; childAllowance: boolean }
}
export interface Figures {
  reader: Reader
  outcome: Outcome | null
}

function estView(o: EstOutcome, forward: Cents): Outcome {
  const [a] = o.results
  const all = (pick: (r: EstOutcome['results'][number]) => Cents) => sum(o.results.map(pick))
  const best = [...o.results].sort((x, y) => y.taxableIncome - x.taxableIncome)[0]!
  return {
    steps: o.steps,
    warnings: o.warnings,
    total: o.total,
    payable: o.payable,
    headline: [
      { label: 'Zu versteuerndes Einkommen', amount: all((r) => r.taxableIncome) },
      { label: 'Einkommensteuer', amount: all((r) => r.incomeTax) },
      ...[all((r) => r.childBenefitAdded)].filter(Boolean).map((amount) => ({ label: 'Darin Kindergeld, das verrechnet wird', amount })),
      { label: 'Solidaritätszuschlag', amount: all((r) => r.soli) },
      { label: 'Kirchensteuer', amount: all((r) => r.churchTax) },
      { label: 'Schon gezahlt', amount: all((r) => r.withheld.incomeTax + r.withheld.soli + r.withheld.churchTax) },
    ],
    paidBeside: all((r) => r.withheld.soli + r.withheld.churchTax),
    lossForward: lossAfter(o, forward),
    est: { joint: o.joint, riester: o.riester, taxableIncome: all((r) => r.taxableIncome), totalIncome: all((r) => r.totalIncome), averageRate: best.averageRate, marginalRate: best.marginalRate, capitalMode: a!.capitalMode, childAllowance: o.results.some((r) => r.childAllowanceFor.length > 0) },
  }
}

/** Current figures of a return. A filed one keeps the figures it went out with. */
export function figuresOf(db: Db, client: Client, row: ReturnRow): Figures {
  const filed = isDone(row) ? json<Outcome | null>(row.filedResult, null) : null
  if (row.kind === 'est') {
    if (filed || !isEstYear(row.year)) return { reader: estReader(db, client, row.year, row), outcome: filed }
    const { reader, outcome } = estFigures(db, client, row.year, row)
    return { reader, outcome: estView(outcome, reader.one('loss').money('forward')) }
  }
  if (row.kind === 'kst') {
    const { reader, result, contribution, interest } = kstFigures(db, client, row.year, row)
    const tax = result.corporateTax + result.soli
    return {
      reader,
      outcome: filed ?? {
        steps: result.steps, warnings: result.warnings, total: tax, payable: result.provision.corporateTax + result.provision.soli, lossForward: result.lossForward, contribution, interest: interest.result ?? undefined, paidBeside: result.soli - result.provision.soli,
        headline: [{ label: 'Zu versteuerndes Einkommen', amount: result.taxableIncome }, { label: 'Körperschaftsteuer', amount: result.corporateTax }, { label: 'Solidaritätszuschlag', amount: result.soli }, { label: 'Schon gezahlt', amount: tax - result.provision.corporateTax - result.provision.soli }],
      },
    }
  }
  if (row.kind === 'gewst') {
    const { reader, result } = gewstFigures(db, client, row.year, row)
    return {
      reader,
      outcome: filed ?? {
        steps: result.steps, warnings: result.warnings, total: result.tax, payable: result.provision, lossForward: result.lossForward, municipalities: result.shares,
        headline: [{ label: 'Gewerbeertrag', amount: result.tradeIncome }, { label: 'Steuermessbetrag', amount: result.base }, { label: 'Gewerbesteuer', amount: result.tax }, { label: 'Schon gezahlt', amount: result.tax - result.provision }],
      },
    }
  }
  if (row.kind === 'fest') {
    const { reader, result } = festFigures(db, client, row.year, row)
    return {
      reader,
      outcome: filed ?? { steps: result.steps, warnings: result.warnings, total: null, payable: null, lossForward: 0, partners: result.partners, incomes: result.incomes, headline: reader.form.sheet === 'sole' ? [{ label: 'Laufender Gewinn', amount: result.profit }, { label: 'Gesondert festzustellen', amount: sum(result.incomes.map((x) => x.amount)) }] : [{ label: 'Gewinn der Gesellschaft', amount: result.profit }, { label: 'Einkünfte aller Beteiligten', amount: sum(result.incomes.map((x) => x.amount)) }] },
    }
  }
  if (row.form) {
    const { reader, outcome } = requestFigures(db, client, row)
    return { reader, outcome: isDone(row) ? filed : outcome }
  }
  return { reader: new Reader(formOf(row), dataOf(row)), outcome: null }
}
