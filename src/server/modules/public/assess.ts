import { addMonths, formatDate, makeDate } from '../../../core/dates.ts'
import { formatCents, formatEuro } from '../../../core/money.ts'
import { byMultiplier, changes, consumptionCharge, type Due, landTaxDues, quarterDays, rateOn, split, tradeTaxPrepayments, yearlyCharge } from '../../../core/public/levies.ts'
import { type SalesVat, taxed } from '../../../core/public/vat.ts'
import { assessmentInterest } from '../../../core/tax/deadlines.ts'
import { AppError } from '../../module.ts'
import { type Books, effectiveDay, products } from './base.ts'
import type { Item } from './items.ts'
import { type Basis, bases, chargeLevies, landLevy, type LevyObject, multipliers, objects, type Rate, rates, type Tariff, tariffRate, tariffs } from './levies.ts'

export interface NoticeLine {
  objectId: number
  /** Kind of levy and tariff; the same line of the next notice finds it again. */
  levy: string
  kind: 'main' | 'interest'
  label: string
  /** How the amount comes about. */
  detail: string
  account: string
  product: string
  /** Assessed before and now, for the whole year. */
  before: number
  amount: number
  /** What changes on which day; new claims and credits. */
  dues: Due[]
  law: string | null
  /** The charge contains this VAT. */
  vat?: SalesVat
}
export interface Draft {
  reference: string
  partnerId: number
  kind: 'annual' | 'change' | 'final'
  lines: NoticeLine[]
  /** Sum of all changes. */
  total: number
}
interface Assessed {
  levy: string
  label: string
  detail: string
  account: string
  product: string
  amount: number
  dues: Due[]
  law: string | null
  vat?: SalesVat
}

const number = (n: number, digits = 2) => n.toLocaleString('de-DE', { maximumFractionDigits: digits })
/** Whole cents as euros, charges per m³ with their fractions. */
const price = (n: number) => (Number.isInteger(n) ? formatCents(n) : (n / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 4 }))

/** What § 14 Abs. 4 UStG wants on an invoice: rate and tax. */
const taxText = (vat: SalesVat, amount: number) => (vat === 'SF' ? 'keine Umsatzsteuer, steuerfrei nach § 4 UStG' : `${vat === 'UST7' ? 7 : 19} % Umsatzsteuer ${formatEuro(taxed(vat, amount).tax)}`)

class Assessor {
  readonly rates: Rate[]
  readonly tariffs: Map<string, Tariff>
  readonly bases = new Map<number, Basis[]>()
  readonly taxProduct: string | undefined
  constructor(readonly b: Books, readonly year: number) {
    this.rates = rates(b)
    this.tariffs = new Map(tariffs(b).map((t) => [t.key, t]))
    for (const x of bases(b)) this.bases.set(x.objectId, [...(this.bases.get(x.objectId) ?? []), x])
    // Taxes are the first group of the general finances in every state.
    const taxes = b.profile.areas.find((a) => a.name.startsWith('Allgemeine Finanzwirtschaft'))!.groups[0]!.nr
    this.taxProduct = products(b).find((p) => p.group === taxes)?.nr
  }

  /** Everything an object owes for the year. */
  assess(o: LevyObject): Assessed[] {
    if (o.kind === 'land') return this.land(o)
    if (o.kind === 'trade') return this.trade(o)
    return (o.data.items ?? []).flatMap((i) => this.charge(o, i))
  }
  basis(o: LevyObject, kind: Basis['kind'], exact = false): Basis | undefined {
    return (this.bases.get(o.id) ?? []).filter((x) => x.kind === kind && (exact ? x.year === this.year : x.year <= this.year)).at(-1)
  }
  multiplier(levy: string): number {
    const rate = rateOn(this.rates.filter((r) => r.key === levy), makeDate(this.year, 1, 1))
    if (rate === null) throw new AppError(`Für ${multipliers[levy]} ${this.year} fehlt der Hebesatz. Bitte tragen Sie ihn unter Hebesätze und Gebühren ein.`)
    return rate
  }
  tax(levy: string, basis: number, dues: (amount: number) => Due[], label: string): Assessed {
    if (!this.taxProduct) throw new AppError('Bitte legen Sie zuerst ein Produkt der Gruppe 611 (Steuern) an.')
    const rate = this.multiplier(levy)
    const amount = byMultiplier(basis, rate)
    const list = dues(amount)
    return { levy, label, detail: `Messbetrag ${formatEuro(basis)} × Hebesatz ${number(rate)} %`, account: this.b.profile.levies[levy]!, product: this.taxProduct, amount: list.reduce((n, d) => n + d.amount, 0), dues: list, law: null }
  }

  land(o: LevyObject): Assessed[] {
    const levy = landLevy[o.data.type!]
    const basis = this.basis(o, 'basis')
    // The land tax goes by the owner on 1 January (§ 9 GrStG).
    const owned = o.start <= makeDate(this.year, 1, 1) && (!o.end || o.end >= makeDate(this.year, 1, 1))
    if (!basis || !owned) return []
    return [this.tax(levy, basis.amount, (amount) => landTaxDues(amount, this.year, { yearly: o.data.yearly }), `${multipliers[levy]}, ${o.name}`)]
  }
  trade(o: LevyObject): Assessed[] {
    const final = this.basis(o, 'final', true)
    const label = `Gewerbesteuer ${this.year}`
    if (final) return [this.tax('gewerbesteuer', final.amount, (amount) => [{ date: makeDate(this.year, 12, 31), amount }], label)]
    const advance = this.basis(o, 'advance')
    if (!advance || o.start > makeDate(this.year, 12, 31) || (o.end && o.end < makeDate(this.year, 1, 1))) return []
    const line = this.tax('gewerbesteuer', advance.amount, () => tradeTaxPrepayments(advance.amount, this.multiplier('gewerbesteuer'), this.year), `Vorauszahlungen ${label}`)
    return line.amount ? [{ ...line, detail: `${line.detail}, je Quartal auf volle Euro abgerundet` }] : []
  }
  charge(o: LevyObject, item: { tariff: string; quantity: number }): Assessed[] {
    const t = this.tariffs.get(item.tariff)
    if (!t) return []
    const own = this.rates.filter((r) => r.key === tariffRate(t.key))
    let result: { amount: number; months: number; parts: { from: number; to: number; rate: number }[] }
    let quantity = item.quantity
    let note = ''
    try {
      if (t.mode === 'use') {
        const use = this.basis(o, 'use')
        if (!use) return []
        quantity = use.amount
        if (use.year < this.year) note = `, vorläufig nach dem Verbrauch ${use.year}`
        result = consumptionCharge(quantity, own, this.year, o.start, o.end)
      } else result = yearlyCharge(quantity, own, this.year, o.start, o.end)
    } catch (error) {
      if (error instanceof RangeError) throw new AppError(`${t.name}: ${error.message}`)
      throw error
    }
    if (!result.months) return []
    const parts = result.parts.map((p) => `${price(p.rate)} €${result.parts.length > 1 || result.months < 12 ? ` (Monate ${p.from} bis ${p.to})` : ''}`).join(', ')
    const dues = t.due === 'quarter' ? split(result.amount, quarterDays(this.year)) : [{ date: `${this.year}-${t.due}`, amount: result.amount }]
    const first = this.b.profile.levies[t.levy]!
    return [{ levy: `${t.levy}:${t.key}`, label: o.kind === 'dog' ? `${t.name}, ${o.name}` : t.name, detail: `${number(quantity, 3)} ${t.unit} × ${parts}${note}${t.vat ? `, darin ${taxText(t.vat, result.amount)}` : ''}`.replace('  ', ' '), account: first, product: t.product, amount: result.amount, dues: dues.filter((d) => d.amount), law: t.law ?? own.find((r) => r.law)?.law ?? null, ...(t.vat ? { vat: t.vat } : {}) }]
  }
}

/** Item of an earlier notice with the day that one took effect. */
type Assigned = Item & { effective: string }

const levyName = (levy: string) => multipliers[levy] ?? chargeLevies[levy.split(':')[0] as keyof typeof chargeLevies] ?? levy

/** Compares what is owed for the year with what earlier notices say and drafts a notice for each reference with a difference. */
export function draftNotices(b: Books, i: { year: number; date: string; references?: string[] }): Draft[] {
  const assessor = new Assessor(b, i.year)
  const effective = effectiveDay(b, i.date)
  const payBy = addMonths(effective, 1)
  const set = b.db.all<Assigned>("SELECT i.*, n.effective FROM publicItems i JOIN publicNotices n ON n.id = i.noticeId WHERE i.clientId = ? AND i.year = ? AND i.objectId IS NOT NULL AND i.kind = 'main' AND i.cancelled = 0 ORDER BY i.id", [b.clientId, i.year])
  // A sum an earlier change put on its own day belongs to the past days it settled.
  const settled = (e: Assigned, schedule: Due[]): Due => ({ date: !schedule.some((d) => d.date === e.originalDue) && (e.originalDue === e.effective || e.originalDue === addMonths(e.effective, 1)) ? effective : e.originalDue, amount: e.amount })
  const byObject = new Map<number, Assigned[]>()
  for (const s of set) byObject.set(s.objectId!, [...(byObject.get(s.objectId!) ?? []), s])
  const drafts = new Map<string, Draft>()
  const wanted = i.references && new Set(i.references)
  for (const o of objects(b)) {
    if (wanted && !wanted.has(o.reference)) continue
    const now = assessor.assess(o)
    const earlier = byObject.get(o.id) ?? []
    const lines: NoticeLine[] = now.map((n) => {
      const mine = earlier.filter((e) => e.levy === n.levy)
      return { objectId: o.id, kind: 'main', levy: n.levy, label: n.label, detail: n.detail, account: n.account, product: n.product, law: n.law, ...(n.vat ? { vat: n.vat } : {}), before: mine.reduce((t, e) => t + e.amount, 0), amount: n.amount, dues: changes(mine.map((e) => settled(e, n.dues)), n.dues, effective, payBy) }
    })
    // What was assessed and is gone: another tariff, an end, a lost object.
    for (const levy of new Set(earlier.map((e) => e.levy!).filter((l) => !now.some((n) => n.levy === l)))) {
      const mine = earlier.filter((e) => e.levy === levy)
      const before = mine.reduce((t, e) => t + e.amount, 0)
      if (before) lines.push({ objectId: o.id, kind: 'main', levy, label: `${levyName(levy)}, ${o.name}`, detail: 'entfällt', account: mine[0]!.account, product: mine[0]!.product, law: null, ...(mine[0]!.vat ? { vat: mine[0]!.vat as SalesVat } : {}), before, amount: 0, dues: changes(mine.map((e) => settled(e, [])), [], effective, payBy) })
    }
    if (o.kind === 'trade' && assessor.basis(o, 'final', true)) lines.push(...interest(b, o, i.year, lines[0]!, earlier, effective, payBy))
    if (!lines.some((l) => l.dues.length)) continue
    const key = `${o.reference}|${o.partnerId}`
    const draft = drafts.get(key) ?? { reference: o.reference, partnerId: o.partnerId, kind: 'annual', lines: [], total: 0 }
    draft.lines.push(...lines)
    if (o.kind === 'trade' && assessor.basis(o, 'final', true)) draft.kind = 'final'
    else if (earlier.length && draft.kind === 'annual') draft.kind = 'change'
    draft.total = draft.lines.reduce((n, l) => n + l.dues.reduce((t, d) => t + d.amount, 0), 0)
    drafts.set(key, draft)
  }
  return [...drafts.values()]
}

/** § 233a AO: interest on what the final assessment adds or gives back. */
function interest(b: Books, o: LevyObject, year: number, tax: NoticeLine, earlier: Item[], effective: string, payBy: string): NoticeLine[] {
  const difference = tax.amount - tax.before
  if (!difference) return []
  const paidOn = difference < 0 && earlier.length ? (b.db.value<string>("SELECT MAX(date) FROM publicSettlements WHERE reversed = 0 AND kind = 'payment' AND itemId IN (SELECT value FROM json_each(?))", [JSON.stringify(earlier.map((e) => e.id))]) ?? undefined) : undefined
  const i = assessmentInterest({ taxYear: year, difference, effective, paidOn })
  if (!i.interest) return []
  const base = Math.floor(Math.abs(difference) / 5000) * 5000
  return [{ objectId: o.id, kind: 'interest', levy: 'zinsen', label: `${i.interest > 0 ? 'Nachzahlungszinsen' : 'Erstattungszinsen'} Gewerbesteuer ${year}`, detail: `${formatEuro(base)}, ${i.months} volle Monate: ${i.parts.map((p) => `${formatDate(p.from)} bis ${formatDate(p.to)} zu ${number(p.rate / 100)} % im Monat`).join(', ')}`, account: b.profile.levies.zinsen!, product: tax.product, before: 0, amount: i.interest, dues: [{ date: i.interest > 0 ? payBy : effective, amount: i.interest }], law: '§§ 233a, 238 Abs. 1a der Abgabenordnung' }]
}
