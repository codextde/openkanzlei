import data from '../../../data/steuer/erbschaft.json'
import rules from '../../../data/beratung/erbst.json'
import { taxClass } from '../../advisory/giftTax.ts'
import { formatDate, type IsoDate } from '../../dates.ts'
import { type Cents, formatEuro, round, sum } from '../../money.ts'
import { addedLater, breachOf, withoutExemptions } from './breach.ts'
import { debtName, debtValue, heirParts, type Piece, piecesOf, type Values, valueAssets } from './pieces.ts'
import { down, estateCostsLumpSum, firstDate, german, noLifeTable, positive, type Step, up } from './params.ts'
import { type BusinessOutcome, relieve, shareOf, splitDebts } from './relief.ts'
import { percentUp, periodicTax, recent, relationOf, taxOf, type TaxOutput } from './tax.ts'
import type { Acquirer, Asset, Debt, Estate, Later } from './types.ts'

export interface AcquirerResult extends Pick<TaxOutput, 'cls' | 'prior' | 'taxable' | 'rate' | 'hardship' | 'relief19a' | 'relief27' | 'tax'> {
  id: string
  pieces: Piece[]
  relief: BusinessOutcome
  /** Vermögensanfall after exemptions. */
  assets: Cents
  /** Debts that can be deducted, funeral costs included. */
  debts: Cents
  funeral: Cents
  gains: Cents
  enrichment: Cents
  /** Tax that can be deferred, § 28 ErbStG. */
  deferral: { business: Cents; housing: Cents }
  /** § 28a ErbStG: tax on the favoured property, what the acquirer can pay it from, and what is remitted. */
  remission: { onBusiness: Cents; available: Cents; amount: Cents } | null
  /** § 24 ErbStG: yearly amount when the tax of a foundation is paid over 30 years. */
  annuity: Cents
  /** What is left to pay after a remission. */
  due: Cents
  steps: Step[]
  notes: string[]
}
export interface EstateResult extends Values {
  acquirers: AcquirerResult[]
  /** Value of all assets and of the debts on them. */
  gross: Cents
  owed: Cents
  /** After a remission. */
  tax: Cents
}
const funeralKinds = ['funeral', 'grave', 'graveCare', 'settlement', 'reimbursed']
const giftCosts = ['costs', 'advice']
const isGeneral = (d: Debt) => !funeralKinds.includes(d.kind) && !giftCosts.includes(d.kind)
const actual = (d: Debt): Cents => (d.kind === 'graveCare' ? up(d.value * data.graveCareFactor) : d.kind === 'reimbursed' ? -d.value : d.value)

/** § 10 Abs. 5 Nr. 3 ErbStG: one lump sum for the estate; who pays himself has his own costs, the heirs the rest (H E 10.9). */
function funeralOf(e: Estate, who: Acquirer, taxed: number): { amount: Cents; lump: boolean } {
  if (e.kind === 'gift') return { amount: 0, lump: false }
  const costs = e.debts.filter((d) => funeralKinds.includes(d.kind))
  const named = (id?: string) => sum(costs.filter((d) => d.to.length).map((d) => actual(d) * (id ? shareOf(d.to, id) : 1)))
  const lump = estateCostsLumpSum(e.date)
  // Limited liability cuts proven costs like general debts, never the lump sum (§ 10 Abs. 6 Satz 5, 6 ErbStG).
  const all = sum(costs.map(actual)) * taxed
  const heirs = positive(Math.max(lump, all) - named() * taxed)
  return { amount: up(positive(named(who.id)) * taxed + heirs * shareOf(heirParts(e), who.id)), lump: all <= lump }
}

/** § 121 BewG: land, farms, businesses and holdings from a tenth in Germany; everything else only when it is marked. */
export const isDomestic = (a: Asset): boolean => a.inland || (a.place === 'domestic' && (['land', 'farm', 'business'].includes(a.kind) || (a.kind === 'shares' && (a.business?.sharePercent ?? 0) >= data.domesticShare.percent)))

/** `from`: plans of the advisory page also hold gifts before that day, which are marked there. */
export function assessEstate(saved: Estate, from: IsoDate = firstDate, later: Later[] = []): EstateResult {
  const e = withoutExemptions(saved, later)
  const empty: Values = { assets: [], properties: {}, farms: {}, missing: [] }
  if (e.date < from) return { ...empty, missing: [`Stichtag ab dem ${formatDate(from)}`], acquirers: [], gross: 0, owed: 0, tax: 0 }
  const values = valueAssets(e)
  const missing = values.missing
  const heirs = heirParts(e)
  const shares = sum(heirs.map((h) => h.num / (h.den || 1)))
  if (!e.acquirers.length) missing.push('Erwerber')
  else if (Math.abs(shares - 1) > 1e-6 && (e.kind === 'death' || e.assets.some((a) => !a.to.length))) missing.push(e.kind === 'death' ? 'Erbteile, die zusammen 1 ergeben' : 'Anteile der Beschenkten, die zusammen 1 ergeben')
  if (e.periodic && e.acquirers.length > 1) missing.push('nur die Stiftung als Erwerber')
  for (const d of e.debts) if (d.right && d.right.until === 'life' && (!d.right.birthDate || noLifeTable(e.date))) missing.push(noLifeTable(e.date) ? `${debtName(d)}: Kapitalwert nach der Sterbetafel des Jahres ${e.date.slice(0, 4)}, bitte als Betrag eintragen` : `${debtName(d)}: Geburtsdatum des Berechtigten`)

  const burdened = (d: Debt) => {
    const p = e.properties.find((x) => x.id === e.assets.find((a) => a.id === d.asset)?.property)
    return !!d.right && !!p?.lower.burdened && p.lower.proof !== 'none'
  }
  const open = e.debts.filter((d) => isGeneral(d) && !burdened(d))
  const amounts = new Map(open.map((d) => [d.id, debtValue(e, d, values)]))
  const partsOf = (d: Debt) => {
    const to = e.assets.find((a) => a.id === d.asset)?.to
    return d.to.length ? d.to : to?.length ? to : heirs
  }
  const share = (d: Debt, id: string): Cents => amounts.get(d.id)! * shareOf(partsOf(d), id)
  const known = new Set(e.assets.map((a) => a.id))
  const linked = (asset: string, id: string): Cents => sum(open.filter((d) => d.asset === asset).map((d) => share(d, id)))
  const lost = e.debts.filter(burdened).map((d) => `${debtName(d)}: nicht abziehbar, weil das Gutachten oder der Kaufpreis das Recht schon berücksichtigt (§ 10 Abs. 6b ErbStG).`)

  const limited = e.liability === 'limited' && !e.periodic
  const inside = new Set(e.assets.filter((a) => !limited || isDomestic(a)).map((a) => a.id))
  const acquirers = e.acquirers.map((who): AcquirerResult => {
    const all = piecesOf(e, who, values, linked)
    const pieces = limited ? all.filter((p) => inside.has(p.asset)) : all
    const general = sum(open.filter((d) => !d.asset || !known.has(d.asset)).map((d) => share(d, who.id)))
    const net = (assets: string[]) => sum(all.filter((p) => assets.includes(p.asset)).map((p) => p.value)) - sum(assets.map((a) => linked(a, who.id)))
    const whole = net([...known])
    // General debts count in proportion since 2025 and not at all before (§ 10 Abs. 6, § 37 Abs. 21 ErbStG).
    const taxed = !limited ? 1 : e.date < data.generalDebtsFrom || whole <= 0 ? 0 : Math.min(1, positive(net([...inside])) / whole)
    const outside = sum(all.map((p) => p.value)) - sum(pieces.map((p) => p.value))
    return assessOne(e, values, who, pieces, { linked: (a) => (inside.has(a) ? linked(a, who.id) : 0), general: general * taxed, taxed, outside, left: general * (1 - taxed) }, later, lost)
  })
  const owed = sum(open.map((d) => amounts.get(d.id)!))
  return { ...values, acquirers, gross: sum(values.assets.map((v) => v.value)), owed, tax: sum(acquirers.map((a) => a.due)) }
}

function household(pieces: Piece[], first: boolean): Step[] {
  const of = (unit: Piece['unit']) => sum(pieces.filter((p) => p.unit === unit).map((p) => p.value - p.exempt))
  const H = rules.household
  const [goods, movables] = [of('household'), of('movables')]
  const lines: Step[] = first
    ? [{ label: 'Freibetrag für Hausrat', law: '§ 13 Abs. 1 Nr. 1 Buchst. a ErbStG', amount: -Math.min(goods, H.class1 * 100) }, { label: 'Freibetrag für andere bewegliche Sachen', law: '§ 13 Abs. 1 Nr. 1 Buchst. b ErbStG', amount: -Math.min(movables, H.class1Movables * 100) }]
    : [{ label: 'Freibetrag für Hausrat und andere bewegliche Sachen', law: '§ 13 Abs. 1 Nr. 1 Buchst. c ErbStG', amount: -Math.min(goods + movables, H.otherAll * 100) }]
  return lines.filter((l) => l.amount)
}

interface Owed {
  linked: (asset: string) => Cents
  general: Cents
  /** Limited liability: share of the general debts that counts, assets that do not count, debts that do not count. */
  taxed: number
  outside: Cents
  left: Cents
}
function assessOne(e: Estate, values: Values, who: Acquirer, pieces: Piece[], debts: Owed, later: Later[], notes: string[]): AcquirerResult {
  const steps: Step[] = []
  const relation = relationOf(who)
  for (const p of pieces) steps.push({ label: p.name, amount: p.value }, ...p.exemptions.map((x) => ({ ...x, label: `davon frei: ${x.label}` })))
  if (debts.outside) steps.push({ label: 'Nicht steuerpflichtig, kein Inlandsvermögen', law: '§ 2 Abs. 1 Nr. 3 ErbStG, § 121 BewG', text: formatEuro(debts.outside) })
  const free = household(pieces, taxClass(relation, e.kind) === 1)
  const relief = relieve(pieces.flatMap((p) => (p.business ? { ...p.business, breach: breachOf(e, who.id, p.asset, later) } : [])), who.deductionUsed, sum(recent(who, e.date).map((p) => p.favoured)) + addedLater(e, who.id, 'limit', later), who.need.on)
  steps.push(...relief.steps, ...free)
  const gross = sum(pieces.map((p) => p.value))
  const assets = positive(gross - sum(pieces.map((p) => p.exempt)) - relief.exempt + sum(free.map((f) => f.amount!)))
  steps.push({ label: 'Vermögensanfall nach Steuerwerten', law: '§ 10 Abs. 1 ErbStG', amount: assets, strong: true })

  // Debts of an asset with several parts follow the value of the parts.
  const whole = (asset: string) => sum(pieces.filter((p) => p.asset === asset).map((p) => p.value))
  const owedBy = (p: Piece): Cents => (p.asset && whole(p.asset) > 0 ? (debts.linked(p.asset) * p.value) / whole(p.asset) : 0)
  const exempt = pieces.filter((p) => p.rate > 0)
  const units = pieces.filter((p) => p.business)
  const rest = pieces.filter((p) => p.rate <= 0 && !p.business)
  const favouredDebts = units.map((p, n) => (p.value > 0 ? down((owedBy(p) * relief.favoured[n]!) / p.value) : 0))
  // A debt whose asset is worth nothing or belongs to somebody else is still a debt.
  const adrift = sum([...new Set(e.assets.map((a) => a.id))].filter((id) => !whole(id)).map((id) => debts.linked(id)))
  const split = splitDebts({
    assets: exempt.map((p) => ({ value: p.value, linked: owedBy(p), rate: p.rate, generalRate: p.value > 0 ? Math.min(1, p.exempt / p.value) : 0 })),
    business: { favoured: sum(relief.favoured), linked: sum(favouredDebts), left: relief.left },
    other: { value: sum(rest.map((p) => p.value)) + sum(units.map((p, n) => p.value - relief.favoured[n]!)), linked: sum(rest.map(owedBy)) + sum(units.map(owedBy)) - sum(favouredDebts) + adrift },
    general: debts.general,
  })
  const all = sum(units.map(owedBy)) + sum(exempt.map(owedBy)) + sum(rest.map(owedBy)) + adrift + debts.general
  const deductible = up(split.deductible)
  if (all) steps.push({ label: 'Schulden und Lasten', law: '§ 10 Abs. 5 Nr. 1, 2 ErbStG', amount: -up(all) })
  if (up(all) > deductible) steps.push({ label: 'davon nicht abziehbar, weil Vermögen befreit ist', law: '§ 10 Abs. 6, 6a ErbStG', amount: up(all) - deductible })
  if (debts.left >= 100) steps.push({ label: 'Allgemeine Schulden, die auf nicht steuerpflichtiges Vermögen entfallen', law: '§ 10 Abs. 6 Satz 3, 4 ErbStG', text: formatEuro(down(debts.left)) })
  const funeral = funeralOf(e, who, debts.taxed)
  if (funeral.amount) steps.push({ label: funeral.lump ? 'Erbfallkosten, Anteil am Pauschbetrag' : 'Erbfallkosten', law: '§ 10 Abs. 5 Nr. 3 ErbStG', amount: -funeral.amount })
  const costs = up(sum(e.debts.filter((d) => giftCosts.includes(d.kind)).map((d) => d.value * shareOf(d.to.length ? d.to : heirParts(e), who.id))))
  if (costs && e.kind === 'gift') steps.push({ label: 'Kosten der Schenkung', law: 'H E 7.4 ErbStH', amount: -costs })
  const debtsAll = deductible + funeral.amount + (e.kind === 'gift' ? costs : 0)

  const care = Math.min(who.care, data.care * 100)
  if (care) steps.push({ label: 'Pflege oder Unterhalt', law: '§ 13 Abs. 1 Nr. 9 ErbStG', amount: -care })
  if (who.otherExempt) steps.push({ label: who.otherReason || 'Weitere Befreiung', law: '§ 13 ErbStG', amount: -who.otherExempt })
  const enrichment = positive(assets - debtsAll - care - who.otherExempt)
  steps.push({ label: 'Bereicherung', law: '§ 10 Abs. 1 Satz 2 ErbStG', amount: enrichment, strong: true })

  const g = gainsOf(e, values, who, positive(sum(pieces.map((p) => p.exempt)) + relief.exempt - sum(free.map((f) => f.amount!)) - split.linkedLost))
  const gains = Math.min(g.amount, enrichment)
  if (gains) steps.push(...g.steps, { label: 'Steuerfreier Zugewinnausgleich', law: '§ 5 Abs. 1 ErbStG', amount: -gains })

  const base = assets - deductible - (e.kind === 'gift' ? costs : 0)
  const business = positive(relief.left - relief.forfeited - split.business)
  const current = enrichment - gains
  const outside = debts.outside + sum(recent(who, e.date).map((p) => p.outside ?? 0))
  const cut = e.liability === 'limited' ? { outside, all: gross + outside + sum(recent(who, e.date).map((p) => p.value)) } : null
  const tax = e.periodic ? periodicTax(current) : taxOf({ kind: e.kind, date: e.date, who, current, base, business, bound: boundOf(e, who, pieces, relief, owedBy, current), cut, limited: e.liability === 'full' ? 'no' : e.assistance ? 'assisted' : 'yes' })
  const housing = positive(sum(pieces.map((p) => {
    const a = e.assets.find((x) => x.id === p.asset)
    if (!a || a.housing <= 0 || p.unit !== 'land') return 0
    const at = exempt.indexOf(p)
    return ((p.value - p.exempt - (at >= 0 ? split.assets[at]! : owedBy(p))) * Math.min(100, a.housing)) / 100
  })))
  const after: Step[] = []
  let remission: AcquirerResult['remission'] = null
  if (relief.need) {
    const { holds } = relief.need
    const part = percentUp(relief.left - split.business, base)
    const onBusiness = up((tax.tax * part) / 100)
    // Common values, debts in full, exemptions do not count (R E 28a.2).
    const acquired = positive(gross - sum(relief.favoured) - (all - split.businessAll) - funeral.amount - (e.kind === 'gift' ? costs : 0))
    const available = up((acquired + who.need.own + addedLater(e, who.id, 'acquired', later)) / 2)
    remission = { onBusiness, available, amount: Math.min(tax.tax, up(positive(onBusiness - available) * holds)) }
    after.push({ label: `Steuer auf das begünstigte Vermögen, ${german(part, 2, 2)} %`, law: '§ 28a Abs. 1 ErbStG', text: formatEuro(onBusiness) }, { label: 'Verfügbares Vermögen: die Hälfte des übrigen erworbenen und des eigenen Vermögens', law: '§ 28a Abs. 2 ErbStG', text: formatEuro(available) })
    if (holds < 1) after.push({ label: 'Vom Erlass bleibt nach dem Verstoß gegen Behaltensfrist oder Lohnsumme', law: '§ 28a Abs. 4 ErbStG', text: `${german(holds * 100, 2, 2)} %` })
    after.push({ label: 'Erlass auf Antrag', law: '§ 28a Abs. 1 ErbStG', amount: -remission.amount }, { label: 'Verbleibende Steuer', amount: tax.tax - remission.amount, strong: true })
  }
  const due = tax.tax - (remission?.amount ?? 0)
  const part = (value: Cents) => (due > 0 ? Math.min(due, up((tax.tax * percentUp(value, base)) / 100)) : 0)
  const annuity = e.periodic ? round((tax.tax * data.annuity.interest) / 100 / (1 - (1 + data.annuity.interest / 100) ** -data.annuity.years)) : 0
  return {
    remission, annuity, due,
    ...tax, id: who.id, pieces, relief, assets, debts: debtsAll, funeral: funeral.amount, gains, enrichment: tax.current + gains, steps: [...steps, ...tax.steps, ...after],
    deferral: { business: e.kind === 'death' ? part(business) : 0, housing: part(housing) }, notes: [...notes, ...relief.notes, ...tax.notes],
  }
}

/** What of the enrichment comes from the first deceased: by the net value of the assets, so that general debts and the funeral follow in proportion (R E 15.3). */
function boundOf(e: Estate, who: Acquirer, pieces: Piece[], relief: BusinessOutcome, owedBy: (p: Piece) => Cents, current: Cents): Cents {
  if (!who.after.on) return 0
  const units = pieces.filter((p) => p.business)
  const net = (list: Piece[]) => sum(list.map((p) => positive(p.value - p.exempt - (p.business ? relief.free[units.indexOf(p)]! : 0) - owedBy(p) * (1 - p.rate))))
  const all = net(pieces)
  return all > 0 ? Math.round((current * net(pieces.filter((p) => e.assets.some((a) => a.id === p.asset && a.bound)))) / all / 100) * 100 : 0
}

/** § 5 Abs. 1 ErbStG with the rules of the decree of 13.09.2021 for exempt assets. */
function gainsOf(e: Estate, values: Values, who: Acquirer, free: Cents): { amount: Cents; steps: Step[] } {
  const { claim, market, taxValue } = who.gains
  if (e.kind !== 'death' || who.relation !== 'spouse' || claim <= 0) return { amount: 0, steps: [] }
  const steps: Step[] = [{ label: 'Ausgleichsforderung', law: '§ 1371 Abs. 2 BGB', text: formatEuro(claim) }]
  const heirs = heirParts(e)
  const fromList = sum(values.assets.map((v) => (v.asset.via === 'contract' ? v.value * shareOf(v.asset.to.length ? v.asset.to : heirs, who.id) : v.value))) - sum(e.debts.filter((d) => ['loan', 'tax', 'other'].includes(d.kind)).map((d) => debtValue(e, d, values)))
  const final = taxValue || positive(fromList)
  let amount = claim
  if (market > 0 && final > 0 && final < market) {
    amount = (claim * final) / market
    steps.push({ label: `Endvermögen: Steuerwert ${formatEuro(final)}, Verkehrswert ${formatEuro(market)}`, law: '§ 5 Abs. 1 Satz 5 ErbStG', text: formatEuro(up(amount)) })
  }
  if (free > 0 && final > 0) {
    const left = positive(final - free)
    amount = (amount * left) / final
    steps.push({ label: `Ohne steuerbefreites Vermögen: ${german((left / final) * 100, 2, 2)} %`, law: '§ 5 Abs. 1 Satz 6 ErbStG', text: formatEuro(up(amount)) })
  }
  return { amount: up(amount), steps }
}
