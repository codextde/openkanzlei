import rules from '../../../data/beratung/erbst.json'
import { type BusinessInput, favouredPart, payrollRule, reliefPercent, slidingDeduction } from '../../advisory/businessRelief.ts'
import { type Cents, sum } from '../../money.ts'
import type { Breach } from './breach.ts'
import { down, positive, type Step, up } from './params.ts'
import type { Part } from './types.ts'

export interface BusinessShare {
  name: string
  /** Value of the whole unit and the share one person gets. */
  whole: Cents
  value: Cents
  /** More than the own share when an heir takes the unit in the division of the estate (§ 13a Abs. 5 Satz 3 ErbStG). */
  base: Cents
  input: BusinessInput
  breach?: Breach
}
export interface BusinessOutcome {
  /** Favoured property (§ 13b Abs. 2 ErbStG) of each unit in the share of this person. */
  favoured: Cents[]
  /** What of it is exempt, by unit. */
  free: Cents[]
  /** What stays taxable of the favoured property. */
  left: Cents
  exempt: Cents
  /** § 13a Abs. 2 ErbStG, part of `exempt`. */
  deduction: Cents
  /** Part of `left` without the relief of § 19a ErbStG: units sold and withdrawals too high (R E 19a.3). */
  forfeited: Cents
  /** Years the business has to be kept, by unit; 0: nothing exempt. */
  keep: number[]
  /** § 28a ErbStG takes the place of the discount; the part of the remission that is left after breaches. */
  need: { holds: number } | null
  steps: Step[]
  notes: string[]
}
const { limit, fullMaxAdmin, familyMax } = rules.business
const LIMIT = limit * 100

interface Kept {
  /** Relief at the given percent when units are sold, emptied or the payroll is missed, and the same without the payroll. */
  relief: Cents
  bySale: Cents
  /** What is still kept, sold with the part that stays exempt for the years kept, and withdrawn. */
  kept: number
  sold: number
  withdrawn: Cents
}
/** §§ 13a Abs. 3, 6 ErbStG, R E 13a.19: the higher loss of the two counts. */
function keptOf(rest: Cents, p: number, years: number, minimum: Cents, b: Breach | undefined): Kept {
  if (!b) return { relief: up((rest * p) / 100), bySale: up((rest * p) / 100), kept: rest, sold: 0, withdrawn: 0 }
  const withdrawn = Math.min(rest, sum(b.withdrawals.filter((w) => w.years < years).map((w) => w.amount)))
  const all = rest - withdrawn
  let open = 100
  let sold = 0
  let time = 0
  for (const x of b.sales) {
    if (x.years >= years) continue
    const part = (all * Math.min(open, x.percent)) / 100
    open = positive(open - x.percent)
    sold += part
    time += (part * x.years) / years
  }
  const bySale = up(((all - sold + time) * p) / 100)
  const reached = b.payroll !== null && minimum > 0 ? Math.min(1, b.payroll / minimum) : 1
  return { relief: Math.min(bySale, up((all * p * reached) / 100)), bySale, kept: all - sold, sold, withdrawn }
}

/** §§ 13a to 13c ErbStG for all units one person gets; each unit has its own option (BFH 26.07.2022 II R 25/20, decree of 22.12.2023), the deduction is given once. `earlier`: favoured property of ten years from the same person. `need`: application under § 28a ErbStG instead of the discount. */
export function relieve(units: BusinessShare[], deductionUsed: boolean, earlier: Cents = 0, need = false): BusinessOutcome {
  const steps: Step[] = []
  const notes: string[] = []
  const items = units.map((u) => {
    const full = u.input.option === 'full'
    const r = favouredPart(u.whole, u.input)
    if (r.note) notes.push(`${u.name}: ${r.note}`)
    const failed = full && r.adminRatio > fullMaxAdmin
    const favoured = u.whole > 0 ? down((r.value * u.value) / u.whole) : 0
    const base = u.whole > 0 ? down((r.value * u.base) / u.whole) : 0
    const family = u.breach?.familyEnded ? 0 : up((base * Math.min(u.input.familyPercent, familyMax)) / 100)
    const trial: Breach | undefined = u.input.soldAfter === null ? undefined : { sales: [{ percent: 100, years: u.input.soldAfter }], withdrawals: [], payroll: null, familyEnded: false }
    return { u, full, failed, admin: r.adminRatio, favoured, base, family, rest: base - family, any: r.value > 0, breach: u.breach ?? trial }
  })
  const threshold = sum(items.map((x) => x.rest)) + earlier
  const asked = need && threshold > LIMIT
  if (need && !asked) notes.push('Ein Erlass nach einer Bedarfsprüfung ist erst über 26 Mio. € begünstigtem Vermögen möglich (§ 28a Abs. 1 ErbStG).')
  const percent = { regular: reliefPercent(threshold, false), full: reliefPercent(threshold, true) }
  const free = items.map(() => 0)
  let regular = 0
  let after = 0
  let forfeited = 0
  let holds = 0
  const kept = items.map(() => 0)
  items.forEach((x, n) => {
    if (!x.any) return
    steps.push({ label: `${x.u.name}: begünstigtes Vermögen`, law: '§ 13b Abs. 2 ErbStG', text: `${(x.base / 100).toLocaleString('de-DE')} €` })
    if (asked) {
      const { years, minimum } = payrollRule({ ...x.u.input, option: 'full' })
      if (x.family) steps.push({ label: `Vorwegabschlag ${x.u.input.familyPercent} %`, law: '§ 13a Abs. 9 ErbStG', amount: -x.family })
      const k = keptOf(x.rest, 100, years, minimum, x.breach)
      holds += k.relief
      free[n] = x.family
      return
    }
    if (x.failed) {
      notes.push(`${x.u.name}: Für die volle Verschonung sind höchstens ${fullMaxAdmin} % Verwaltungsvermögen erlaubt, hier ${x.admin.toLocaleString('de-DE', { maximumFractionDigits: 2 })} %. Dann entfällt auch die Regelverschonung (BFH 26.07.2022 II R 25/20).`)
      return
    }
    const p = percent[x.full ? 'full' : 'regular']
    const { years, minimum } = payrollRule(x.u.input)
    const k = keptOf(x.rest, p, years, minimum, x.breach)
    if (x.family) steps.push({ label: `Vorwegabschlag ${x.u.input.familyPercent} %`, law: '§ 13a Abs. 9 ErbStG', amount: -x.family })
    const relief = up((x.rest * p) / 100)
    if (relief) steps.push({ label: `Verschonungsabschlag ${p} %`, law: threshold > LIMIT ? '§ 13c ErbStG' : x.full ? '§ 13a Abs. 10 ErbStG' : '§ 13a Abs. 1 ErbStG', amount: -relief })
    if (relief > k.relief) steps.push({ label: k.relief < k.bySale ? 'Weggefallen, weil die Lohnsumme nicht erreicht ist' : 'Weggefallen, weil der Betrieb nicht lange genug gehalten wurde', law: k.relief < k.bySale ? '§ 13a Abs. 3 ErbStG' : '§ 13a Abs. 6 ErbStG', amount: relief - k.relief })
    free[n] = x.family + k.relief
    if (!x.full) {
      kept[n] = k.kept - up((k.kept * p) / 100)
      regular += k.kept
      after += kept[n]!
    }
    if (k.sold || k.withdrawn) forfeited += positive(x.rest - k.bySale - (k.kept - (k.kept * p) / 100))
  })
  const deduction = regular > 0 && threshold <= LIMIT && !deductionUsed ? Math.min(after, up(slidingDeduction((regular * (100 - rules.business.regular)) / 100))) : 0
  if (deduction) {
    steps.push({ label: 'Abzugsbetrag', law: '§ 13a Abs. 2 ErbStG', amount: -deduction })
    let open = deduction
    const last = kept.findLastIndex((k) => k > 0)
    kept.forEach((k, n) => { const part = n === last ? open : Math.min(open, up((deduction * k) / after)); free[n]! += part; open -= part })
  }
  if (threshold > LIMIT && !asked) notes.push('Über 26 Mio. € schmilzt der Verschonungsabschlag ab (§ 13c ErbStG). Statt dessen kann ein Erlass nach einer Bedarfsprüfung beantragt werden (§ 28a ErbStG).')
  const exempt = sum(free)
  const total = sum(items.map((x) => x.favoured))
  const rest = sum(items.map((x) => x.rest))
  const keep = items.map((x) => (!x.any ? 0 : asked ? 7 : !x.failed && x.u.input.option !== 'none' ? (x.full ? 7 : 5) : 0))
  return { favoured: items.map((x) => x.favoured), free, exempt, deduction, forfeited, left: positive(total - exempt), keep, need: asked ? { holds: rest ? holds / rest : 0 } : null, steps, notes }
}

export interface DebtSplit {
  deductible: Cents
  /** Part that belongs to the favoured business property. */
  business: Cents
  /** All debts that belong to it, before they are cut. */
  businessAll: Cents
  /** Part of each exempt asset, in the order given. */
  assets: Cents[]
  /** Linked debts that cannot be deducted. */
  linkedLost: Cents
}
/**
 * § 10 Abs. 6, 6a ErbStG and part 3 of the decrees of 13.09.2021. Debts of an exempt asset are cut like the asset;
 * general debts are spread over all assets by their value less their own debts and then cut the same way.
 */
export function splitDebts(input: {
  /** Assets with an exemption: value, own debts, share that is exempt for own and for general debts. */
  assets: { value: Cents; linked: Cents; rate: number; generalRate: number }[]
  business: { favoured: Cents; linked: Cents; left: Cents }
  /** Everything else: gross value and own debts, with the parts of businesses that are not favoured. */
  other: { value: Cents; linked: Cents }
  general: Cents
}): DebtSplit {
  const { assets, business, other, general } = input
  const net = [...assets.map((a) => positive(a.value - a.linked)), positive(business.favoured - business.linked), positive(other.value - other.linked)]
  const total = sum(net)
  // The euro that rounding leaves over goes where less of it is lost.
  const spread = assets.map((_, n) => (total ? up((general * net[n]!) / total) : 0))
  const onBusiness = total ? down((general * net[assets.length]!) / total) : 0
  const onOther = general - sum(spread) - onBusiness
  const share = business.favoured ? business.left / business.favoured : 1
  const cut = assets.map((a, n) => up(a.linked * (1 - a.rate) + spread[n]! * (1 - a.generalRate)))
  const favoured = up((business.linked + onBusiness) * share)
  const lost = sum(assets.map((a) => a.linked * a.rate)) + business.linked * (1 - share)
  return { deductible: sum(cut) + favoured + other.linked + onOther, business: favoured, businessAll: business.linked + onBusiness, assets: cut, linkedLost: down(lost) }
}

export const shareOf = (parts: Part[], who: string): number => sum(parts.filter((p) => p.who === who).map((p) => p.num / (p.den || 1)))
