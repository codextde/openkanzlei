import { emptyBusiness } from '../../advisory/businessRelief.ts'
import rules from '../../../data/beratung/erbst.json'
import { type Cents, formatEuro, sum } from '../../money.ts'
import { type FarmResult, valueFarm } from './farm.ts'
import { down, german, positive, rightValue, type Step, up } from './params.ts'
import { type BusinessShare, shareOf } from './relief.ts'
import { type PropertyResult, valueProperty } from './rights.ts'
import { type Asset, type AssetKind, assetKinds, type Acquirer, type Debt, debtKinds, type Estate, type Part } from './types.ts'

/** Part of an asset with rules of its own; a farm has several. */
interface Unit {
  name: string
  value: Cents
  kind: 'business' | 'land' | 'household' | 'movables' | 'other'
  home: boolean
  rented: number
}
export interface AssetValue {
  asset: Asset
  name: string
  /** What belongs to the estate or to the gift. */
  value: Cents
  units: Unit[]
}
/** What one person gets of an asset, before debts. */
export interface Piece {
  asset: string
  name: string
  kind: AssetKind | 'legacy' | 'compulsory'
  value: Cents
  /** Exempt as land, family home or heritage. */
  exempt: Cents
  exemptions: Step[]
  /** Share of the asset that is exempt. */
  rate: number
  unit: Unit['kind']
  business: BusinessShare | null
}
export interface Values {
  assets: AssetValue[]
  properties: Record<string, PropertyResult>
  farms: Record<string, FarmResult>
  missing: string[]
}
/** Own name, else that of the valuation, else the kind. */
export const nameOf = (e: Estate, a: Asset): string => a.name || e.properties.find((p) => p.id === a.property)?.name || e.farms.find((f) => f.id === a.farm)?.name || assetKinds[a.kind]
export const debtName = (d: Debt): string => d.name || debtKinds[d.kind]

export function valueAssets(e: Estate): Values {
  const missing: string[] = []
  const properties = Object.fromEntries(e.properties.map((p) => [p.id, valueProperty(p, e.date)]))
  const farms = Object.fromEntries(e.farms.map((f) => [f.id, valueFarm(f, e.date, e.properties)]))
  const assets = e.assets.map((a): AssetValue => {
    const name = nameOf(e, a)
    const part = (value: number) => down((value * a.num) / (a.den || 1))
    const own = (kind: Unit['kind'], value: number): AssetValue => ({ asset: a, name, value: part(value), units: [{ name, value: part(value), kind, home: a.home.area > 0, rented: a.total > 0 ? Math.min(1, a.rented / a.total) : 0 }] })
    if ((a.home.area > 0 || a.rented > 0) && a.total <= 0) missing.push(`${name}: Wohn- und Nutzfläche insgesamt`)
    if (a.kind === 'farm') {
      const f = farms[a.farm]
      if (!f) return own('business', a.value)
      if (f.value === null) missing.push(`${name}: Bewertung ist unvollständig`)
      const units: Unit[] = [
        { name: f.homes.length ? `${name}, Wirtschaftsteil` : name, value: part(f.business ?? 0), kind: 'business', home: false, rented: 0 },
        ...f.homes.map((h): Unit => ({ name: `${name}, ${h.use === 'owner' ? 'Wohnteil' : 'Betriebswohnung'}`, value: part(h.value ?? 0), kind: 'land', home: h.use === 'owner' && a.home.area > 0, rented: h.use === 'staff' ? 1 : 0 })),
      ]
      return { asset: a, name, value: sum(units.map((u) => u.value)), units }
    }
    if (a.kind === 'land' && a.property) {
      const p = properties[a.property]
      if (!p || p.value === null) missing.push(`${name}: Bewertung ist unvollständig`)
      return own('land', p?.value ?? 0)
    }
    return own(a.kind === 'land' ? 'land' : a.kind === 'business' || a.kind === 'shares' ? 'business' : a.kind === 'household' ? 'household' : a.kind === 'movables' ? 'movables' : 'other', a.value)
  })
  for (const v of assets) if (v.value > 0 && v.asset.to.length && Math.abs(sum(v.asset.to.map((p) => p.num / (p.den || 1))) - 1) > 1e-6) missing.push(`${v.name}: Die Anteile der Erwerber ergeben zusammen nicht 1`)
  return { assets, properties, farms, missing }
}

export const heirParts = (e: Estate): Part[] => e.acquirers.filter((a) => a.num > 0).map((a) => ({ who: a.id, num: a.num, den: a.den }))

/** Exempt share of a home or of let homes for one person, § 13 Abs. 1 Nr. 4a to 4c, § 13d ErbStG. */
function landRate(e: Estate, a: Asset, unit: Unit, who: Acquirer): { rate: number; steps: { law: string; label: string; rate: number }[] } {
  const steps: { law: string; label: string; rate: number }[] = []
  const total = a.total || 1
  if (unit.home && a.place !== 'third') {
    const area = Math.min(a.home.area, total)
    if (who.relation === 'spouse' && (e.kind === 'gift' || a.home.by.includes(who.id))) steps.push({ law: e.kind === 'gift' ? '§ 13 Abs. 1 Nr. 4a ErbStG' : '§ 13 Abs. 1 Nr. 4b ErbStG', label: 'Familienheim', rate: area / total })
    else if (e.kind === 'death' && a.home.by.includes(who.id) && (who.relation === 'child' || who.relation === 'grandchildOfDeceased')) {
      const most = rules.home.childMaxArea
      steps.push({ law: '§ 13 Abs. 1 Nr. 4c ErbStG', label: area > most ? `Familienheim, ${most} von ${german(area)} m²` : 'Familienheim', rate: Math.min(area, most) / total })
    }
  }
  if (unit.rented > 0 && (a.place !== 'third' || e.date >= '2025-01-01')) steps.push({ law: '§ 13d ErbStG', label: `Zu Wohnzwecken vermietet, ${100 - rules.rented.percent} %`, rate: ((100 - rules.rented.percent) / 100) * unit.rented })
  if (a.heritage) steps.push({ law: '§ 13 Abs. 1 Nr. 2 ErbStG', label: `Kulturgut, ${a.heritage} %`, rate: a.heritage / 100 })
  const all = sum(steps.map((s) => s.rate))
  return { rate: Math.min(1, all), steps: all > 1 ? steps.map((s) => ({ ...s, rate: s.rate / all })) : steps }
}

/** All that one person gets, asset by asset. `linked` says what an asset owes in the share of a person. */
export function piecesOf(e: Estate, who: Acquirer, values: Values, linked: (asset: string, who: string) => Cents): Piece[] {
  const heirs = heirParts(e)
  const pieces: Piece[] = []
  for (const v of values.assets) {
    const a = v.asset
    const part = shareOf(a.to.length ? a.to : heirs, who.id)
    if (part <= 0) continue
    // Division of the estate: the exemption goes with the asset to the one who takes it (§ 13 Abs. 1 Nr. 4b, 4c, § 13a Abs. 5, § 13d Abs. 2 ErbStG).
    const divided = e.kind === 'death' && !a.to.length && e.acquirers.some((x) => x.id === a.takenBy && x.num > 0)
    const takes = divided && a.takenBy === who.id
    for (const u of v.units) {
      const value = down(u.value * part)
      const others = takes ? u.value - value : 0
      const debts = takes && v.value > 0 ? (sum(e.acquirers.filter((x) => x.id !== who.id).map((x) => linked(a.id, x.id))) * u.value) / v.value : 0
      const base = divided && !takes ? 0 : value + Math.min(others, positive(u.value - value - debts))
      const { rate, steps } = u.kind === 'land' || (a.heritage && u.kind !== 'business') ? landRate(e, a, u, who) : { rate: 0, steps: [] }
      const exemptions = base > 0 ? steps.map((s): Step => ({ label: s.label, law: s.law, amount: -up(base * s.rate) })) : []
      if (takes && base > value && steps.length) exemptions[0]!.label += `, Übernahme bei der Teilung, begünstigt ${formatEuro(base)}`
      const business = u.kind === 'business' && !(divided && !takes) ? { name: u.name, whole: u.value, value, base, input: a.business ?? { ...emptyBusiness, option: 'none' as const } } : null
      pieces.push({ asset: a.id, name: u.name, kind: a.kind, value, exempt: -sum(exemptions.map((s) => s.amount!)), exemptions, rate: divided && !takes ? 0 : rate, unit: u.kind === 'business' && !business ? 'other' : u.kind, business })
    }
  }
  for (const d of e.debts) {
    if (d.receiver !== who.id || (d.kind !== 'legacy' && d.kind !== 'compulsory')) continue
    const value = down(debtValue(e, d, values))
    if (value > 0) pieces.push({ asset: '', name: d.kind === 'legacy' ? `Vermächtnis${d.name ? `: ${d.name}` : ''}` : 'Geltend gemachter Pflichtteil', kind: d.kind, value, exempt: 0, exemptions: [], rate: 0, unit: 'other', business: null })
  }
  return pieces
}

/** Whole debt; a right at its capital value, the use of an asset at most by the 18.6th of it (§ 16 BewG). */
export function debtValue(e: Estate, d: Debt, values: Values): Cents {
  if (!d.right) return d.value
  const asset = values.assets.find((v) => v.asset.id === d.asset)
  return rightValue(d.right, e.date, d.kind === 'annuity' ? undefined : asset?.value).value
}
