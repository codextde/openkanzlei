import { type IsoDate } from '../dates.ts'
import { type Cents, formatEuro, sum } from '../money.ts'
import { type AcquirerResult, assessEstate } from '../tax/estate/assess.ts'
import { firstDate, rightValue } from '../tax/estate/params.ts'
import { recent } from '../tax/estate/tax.ts'
import { type Asset, type Debt, emptyAcquirer, emptyAsset, emptyDebt, emptyEstate, type Prior } from '../tax/estate/types.ts'
import { emptyBusiness } from './businessRelief.ts'
import { allowance, type Item, itemKinds, pensionAllowance, type Transfer } from './giftTax.ts'

/** The relief for businesses has had its present form since then (§ 37 Abs. 12 ErbStG). */
const oldest: IsoDate = '2016-07-01'

export interface TransferResult extends Pick<AcquirerResult, 'cls' | 'steps' | 'taxable' | 'rate' | 'tax' | 'notes'> {
  transfer: Transfer
  /** Enrichment before the personal allowance (§ 10 ErbStG). */
  acquisition: Cents
  /** §§ 16, 17 ErbStG */
  allowance: Cents
}
export interface ScenarioResult {
  transfers: TransferResult[]
  tax: Cents
  /** Value given away before burdens. */
  value: Cents
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
const person = (t: Transfer) => t.receiver.trim().toLowerCase()

/** One item of the page as asset and debts of the return. */
function toAsset(t: Transfer, x: Item): { asset: Asset; debts: Debt[] } {
  const kind = { money: 'bank', home: 'land', rented: 'land', property: 'land', business: x.business?.sharePercent == null ? 'business' : 'shares', household: 'household', movables: 'movables' } as const
  const area = x.home?.area || 1
  const asset: Asset = {
    ...emptyAsset(`${t.id}:${x.id}`, kind[x.kind]), name: x.label || itemKinds[x.kind], value: x.value, to: [{ who: t.id, num: 1, den: 1 }],
    ...(x.kind === 'home' && { total: area, home: { area, by: x.home?.selfUse ? [t.id] : [] } }), ...(x.kind === 'rented' && { total: 1, rented: 1, housing: 100 }), ...(x.kind === 'business' && { business: x.business ?? emptyBusiness }),
  }
  const death = t.kind === 'death'
  const debts = [
    ...(x.debts ? [{ ...emptyDebt(`${asset.id}:debt`, death ? 'loan' : 'assumed'), value: x.debts, asset: asset.id }] : []),
    ...(x.reserved ? [{ ...emptyDebt(`${asset.id}:right`, death ? 'legacy' : 'usufruct'), name: `Last auf ${asset.name}`, right: x.reserved, asset: asset.id }] : []),
  ]
  return { asset, debts }
}

/** Transfers of the same death are one estate, so that the lump sum is given once; every gift stands alone. */
function events(transfers: Transfer[]): Transfer[][] {
  const list: Transfer[][] = []
  for (const t of [...transfers].sort((a, b) => a.date.localeCompare(b.date))) {
    const estate = t.kind === 'death' && list.find((g) => g[0]!.kind === 'death' && g[0]!.date === t.date && same(g[0]!.giver, t.giver) && !g.some((x) => person(x) === person(t)))
    if (estate) estate.push(t)
    else list.push([t])
  }
  return list
}

/** All transfers of a scenario in the order of their dates, by the calculation of the tax return; the same two persons share allowance, deduction and ten years. */
export function assessScenario(transfers: Transfer[]): ScenarioResult {
  const history = new Map<string, (Prior & { deduction: boolean })[]>()
  const results = events(transfers).flatMap((group): TransferResult[] => {
    const { kind, date, giver } = group[0]!
    const e = emptyEstate(kind, date)
    for (const t of group) {
      const before = history.get(`${giver.trim().toLowerCase()}>${person(t)}`) ?? []
      const who = {
        ...emptyAcquirer(t.id), name: t.receiver, relation: t.relation, den: group.length, birthDate: t.receiverBirthDate ?? null, pensionValue: t.pensionValue, taxPaidByGiver: t.taxPaidByGiver,
        gains: { claim: t.accruedGains, market: 0, taxValue: t.finalAssets ?? 0 }, prior: before,
      }
      who.deductionUsed = t.items.some((x) => x.business?.deductionUsed) || recent(who, date).some((p) => before.find((b) => b.id === p.id)!.deduction)
      e.acquirers.push(who)
      for (const { asset, debts } of t.items.map((x) => toAsset(t, x))) (e.assets.push(asset), e.debts.push(...debts))
      const mine = [{ who: t.id, num: 1, den: 1 }]
      if (t.estateDebts) e.debts.push({ ...emptyDebt(`${t.id}:debts`, 'other'), value: t.estateDebts, to: mine })
      if (t.estateCosts) e.debts.push({ ...emptyDebt(`${t.id}:costs`, 'funeral'), value: t.estateCosts, to: mine })
    }
    const { acquirers, missing } = assessEstate(e, oldest)
    return group.map((t): TransferResult => {
      const r = acquirers.find((a) => a.id === t.id)
      const own = allowance(t.relation, kind)
      if (!r) return { transfer: t, cls: 1, steps: [], acquisition: 0, allowance: own, taxable: 0, rate: 0, tax: 0, notes: missing }
      const value = r.enrichment - r.gains
      const key = `${giver.trim().toLowerCase()}>${person(t)}`
      history.set(key, [...(history.get(key) ?? []), { id: t.id, date, label: '', value, allowance: Math.min(own, value), tax: r.tax + r.relief19a, favoured: sum(r.relief.favoured), office: '', deduction: r.relief.deduction > 0 }])
      return { transfer: t, cls: r.cls, steps: r.steps, acquisition: value, allowance: own + pensionAllowance(t), taxable: r.taxable, rate: r.rate, tax: r.tax, notes: [...new Set([...notesOf(t), ...missing, ...r.notes])] }
    })
  })
  return { transfers: results, tax: sum(results.map((r) => r.tax)), value: sum(transfers.flatMap((t) => t.items.map((i) => i.value))) }
}

function notesOf(t: Transfer): string[] {
  const rights = t.items.flatMap((x) => {
    const r = x.reserved && rightValue(x.reserved, t.date, x.value)
    return r ? [`${x.label || itemKinds[x.kind]}: Kapitalwert der Last ${formatEuro(r.value)} = ${formatEuro(r.yearly)} × ${r.factor.toLocaleString('de-DE', { minimumFractionDigits: 3 })}${r.capped ? '. Der Jahreswert ist auf den 18,6. Teil des Werts begrenzt (§ 16 BewG).' : '.'}`] : []
  })
  const has = (kind: Item['kind']) => t.items.some((x) => x.kind === kind)
  return [
    ...rights, t.date < firstDate && 'Vor 2023 galten für Bewertung und Abzug von Schulden zum Teil andere Regeln. Gerechnet ist nach heutigem Recht; bitte die Werte aus dem Bescheid von damals eintragen.',
    has('home') && t.kind === 'gift' && t.relation !== 'spouse' && 'Das Familienheim ist nur unter Ehegatten schon zu Lebzeiten steuerfrei.',
    t.kind === 'death' && t.items.some((x) => x.home?.selfUse) && 'Das Familienheim muss zehn Jahre selbst bewohnt werden, sonst fällt die Befreiung rückwirkend weg.',
    has('business') && 'Die Begünstigung für Betriebsvermögen liegt beim Bundesverfassungsgericht (1 BvR 804/22). Verhandelt wurde im Oktober 2026, entschieden ist noch nicht.',
  ].filter((n): n is string => Boolean(n))
}
