import type { Cents } from '../../money.ts'
import { mulDiv, type State } from '../est.ts'
import { buildingType, decimals, discount, euro, KEY_YEAR, landSizeFactor, metres, multiplier, number, rents, sizeClass, T, yearClass } from './tables.ts'
import { type Building, type Facts, type Group, isHousing, type Kind, type Line, type Zone } from './types.ts'

export const to100 = (value: Cents): Cents => Math.floor(value / 10_000) * 10_000
/** Undeveloped land below building land counts with 25 or 50 % when it has no value of its own (A 247.3 AEBewGrSt). */
const STAGE = { ready: 100, raw: 50, planned: 25 }
const STAGES = { ready: '', raw: ', Rohbauland 50 %', planned: ', Bauerwartungsland 25 %' }

/** § 247 BewG: area times standard land value; a flat takes its share. Anlage 36 in 1/100. */
function landValue(zone: Zone, facts: Facts, coefficient = 100): Cents {
  const share = Math.round(facts.numerator * 10_000)
  const whole = Math.round(facts.denominator * 10_000)
  return mulDiv(zone.area * zone.price, STAGE[zone.stage] * coefficient * share, 10_000 * whole)
}
const landLine = (zone: Zone, facts: Facts): string =>
  `${metres(zone.area)}${facts.denominator === 1 ? '' : ` × ${number(facts.numerator)}/${number(facts.denominator)}`} × ${euro(zone.price)}${STAGES[zone.stage]}`

/** Year that counts for age and rent after a Kernsanierung: year of the works less 10 % of the service life (A 253.1 Abs. 3). */
export const effectiveYear = (b: Pick<Building, 'year' | 'renewed'>, span: number): number => Math.max(b.year ?? KEY_YEAR, b.renewed ? b.renewed - span / 10 : 0)

/** § 253 Abs. 2 BewG */
export function remainingLife(b: Pick<Building, 'year' | 'renewed' | 'demolition'>, span = 80): number {
  const rest = Math.max(span - Math.max(0, KEY_YEAR - effectiveYear(b, span)), Math.round(span * 0.3))
  return b.demolition ? Math.min(rest, Math.max(0, b.demolition - KEY_YEAR)) : rest
}

/** § 256 BewG, in 1/10 percent; falls with each full 100 euro of land value above a limit. */
export function interest(kind: Kind, price: Cents, homes: number): number {
  const steps = (from: number, base: number, least: number) => Math.max(least, base - Math.max(0, Math.floor((price - from * 100) / 10_000)))
  if (kind === 'rental') return homes > 6 ? 45 : 40
  return kind === 'flat' ? steps(2000, 30, 20) : steps(500, 25, 15)
}

const costRow = (kind: Kind) => (kind === 'flat' ? T.costs.flat : kind === 'rental' ? T.costs.rental : T.costs.house)
/** Anlage 40 BewG in percent */
export const costRate = (kind: Kind, rest: number): number => costRow(kind)[rest >= 60 ? 0 : rest >= 40 ? 1 : rest >= 20 ? 2 : 3]!

const SIZES = ['unter 60 m²', '60 bis unter 100 m²', 'ab 100 m²']
/** § 254 BewG, Anlage 39: yearly gross rent of a building. */
export function grossRent(state: State, kind: Kind, building: Building, level: number): { yearly: Cents; lines: Line[] } {
  const table = rents(state)[kind === 'single' ? 'single' : kind === 'double' ? 'double' : 'rental']
  const column = yearClass(effectiveYear(building, 80))
  const adjusted = (base: number) => base + mulDiv(base, T.levels[level - 1]!, 100)
  const homes = building.homes.map((h) => ({ ...h }))
  let extra = 0
  if (building.useful > 0) {
    // A 254 Abs. 3: like small flats in a let house, part of the flat elsewhere.
    if (kind === 'rental') extra = building.useful
    else if (kind === 'double') {
      const used = homes.map((h, i) => ({ i, rent: h.count ? table[i]![column]! : Infinity })).sort((a, b) => a.rent - b.rent)[0]!
      homes[used.i]!.area += building.useful
    } else homes[0]!.area += building.useful
  }
  if (kind === 'single' || kind === 'flat') {
    const area = homes.reduce((n, h) => n + h.area, 0)
    homes.forEach((h, i) => Object.assign(h, i === sizeClass(area) && area > 0 ? { count: 1, area } : { count: 0, area: 0 }))
  }
  const lines: Line[] = []
  let monthly = 0
  const add = (label: string, area: number, rate: number) => {
    monthly += area * rate
    lines.push({ label: `${label}: ${metres(area)} × ${euro(rate)}`, value: euro(area * rate) })
  }
  homes.forEach((h, i) => h.area > 0 && add(`${h.count === 1 ? '1 Wohnung' : `${h.count} Wohnungen`} ${SIZES[i]}`, h.area, adjusted(table[i]![column]!)))
  if (extra) add('Andere Räume', extra, adjusted(table[0]![column]!))
  if (building.garages) {
    const rate = adjusted(T.garageRent)
    monthly += building.garages * rate
    lines.push({ label: `Garagenstellplätze: ${building.garages} × ${euro(rate)}`, value: euro(building.garages * rate) })
  }
  return { yearly: monthly * 12, lines }
}

const landGroup = (facts: Facts, coefficient: number): { group: Group; main: Cents; separate: Cents } => {
  const lines: Line[] = []
  let main = 0
  let separate = 0
  for (const zone of facts.zones) {
    const value = landValue(zone, facts, zone.separate ? 100 : coefficient)
    if (zone.separate) separate += value
    else main += value
    lines.push({ label: `${landLine(zone, facts)}${coefficient !== 100 && !zone.separate ? ` × ${decimals(coefficient / 100, 2)}` : ''}${zone.separate ? ', selbständig nutzbar' : ''}`, value: euro(value) })
  }
  return { group: { title: 'Bodenwert', law: coefficient === 100 ? '§ 247 BewG' : '§§ 247, 257 BewG, Anlage 36', lines }, main, separate }
}

/** §§ 252 to 257 BewG */
function incomeValue(state: State, facts: Facts): { value: Cents; groups: Group[]; land: Cents } {
  const house = facts.kind === 'single' || facts.kind === 'double'
  const size = facts.zones.filter((z) => !z.separate).reduce((n, z) => n + z.area, 0)
  const { group, main, separate } = landGroup(facts, house ? landSizeFactor(size) : 100)
  const rows = facts.buildings.map((b) => ({ b, rest: remainingLife(b), ...grossRent(state, facts.kind, b, facts.level) }))
  const gross = rows.reduce((n, r) => n + r.yearly, 0)
  const rest = rows.length === 1 || gross === 0 ? (rows[0]?.rest ?? 0) : Math.round(rows.reduce((n, r) => n + r.rest * r.yearly, 0) / gross)
  const rate = interest(facts.kind, facts.zones[0]?.price ?? 0, facts.buildings.reduce((n, b) => n + b.homes.reduce((m, h) => m + h.count, 0), 0))
  const costs = mulDiv(gross, costRate(facts.kind, rest), 100)
  const factor = multiplier(rest, rate)
  const capital = mulDiv(gross - costs, factor, 100)
  const off = discount(rest, rate)
  const land = mulDiv(main, off, 10_000)
  const value = capital + land + separate
  const groups: Group[] = [
    ...rows.map((r): Group => ({
      title: `Rohertrag ${r.b.name}`, law: '§ 254 BewG, Anlage 39',
      lines: [...r.lines, { label: 'Rohertrag im Jahr', value: euro(r.yearly), strong: true }, { label: `Baujahr ${r.b.year ?? '–'}${r.b.renewed ? `, Kernsanierung ${r.b.renewed}` : ''}${r.b.demolition ? `, Abbruch ${r.b.demolition}` : ''}`, value: `Restnutzung ${r.rest} Jahre` }],
    })),
    {
      title: 'Kapitalisierter Reinertrag', law: '§§ 253, 255, 256 BewG, Anlagen 37 und 40',
      lines: [
        { label: 'Rohertrag', value: euro(gross) },
        { label: `Bewirtschaftungskosten ${costRate(facts.kind, rest)} %`, value: euro(-costs) },
        { label: `Vervielfältiger bei ${decimals(rate / 10, 1)} % und ${rest} Jahren`, value: decimals(factor / 100, 2) },
        { label: 'Kapitalisierter Reinertrag', value: euro(capital), strong: true },
      ],
    },
    { ...group, lines: [...group.lines, { label: `Abzinsungsfaktor bei ${decimals(rate / 10, 1)} % und ${rest} Jahren`, value: decimals(off / 10_000, 4) }, { label: 'Abgezinster Bodenwert', value: euro(land + separate), strong: true }], law: `${group.law}, Anlage 41` },
  ]
  return { value, groups, land: main + separate }
}

/** § 259 BewG for one building */
export function buildingValue(b: Building): { value: Cents; lines: Line[] } {
  const type = buildingType(b.type ?? '')
  if (!type) return { value: 0, lines: [{ label: 'Gebäudeart fehlt', value: '–' }] }
  const year = effectiveYear(b, type.span)
  const base = type.cost[type.cost.length === 1 ? 0 : year < 1995 ? 0 : year < 2005 ? 1 : 2]!
  const unit = mulDiv(base, T.constructionIndex['2022'], 10)
  const cost = unit * b.gross
  const age = Math.max(0, KEY_YEAR - (b.demolition ? (b.year ?? KEY_YEAR) : year))
  const span = b.demolition ? Math.max(1, b.demolition - (b.year ?? KEY_YEAR)) : type.span
  const wear = mulDiv(cost, Math.min(age, span), span)
  const least = b.demolition ? 0 : mulDiv(cost, 30, 100)
  const value = Math.max(cost - wear, least)
  return {
    value,
    lines: [
      { label: `${type.name}: ${euro(base * 100)} × 148,6 %`, value: euro(unit) },
      { label: `Herstellungswert bei ${metres(b.gross)}`, value: euro(cost) },
      { label: `Alter ${age} von ${span} Jahren`, value: euro(-wear) },
      { label: value === least && least > cost - wear ? 'Gebäudesachwert, mindestens 30 %' : 'Gebäudesachwert', value: euro(value), strong: true },
    ],
  }
}

/** Anlage 43 BewG in 1/100 */
export function valueFactor(preliminary: Cents, price: Cents): number {
  const row = T.valueFactors.rows.find(([limit]) => limit === null || preliminary <= limit! * 100)!
  return row[price <= 10_000 ? 1 : price <= 30_000 ? 2 : 3]!
}

/** §§ 258 to 260 BewG */
function costValue(facts: Facts): { value: Cents; groups: Group[]; land: Cents } {
  const { group, main, separate } = landGroup(facts, 100)
  const land = main + separate
  const rows = facts.buildings.map((b) => ({ b, ...buildingValue(b) }))
  const preliminary = land + rows.reduce((n, r) => n + r.value, 0)
  const factor = valueFactor(preliminary, facts.zones[0]?.price ?? 0)
  const value = mulDiv(preliminary, factor, 100)
  return {
    value, land,
    groups: [
      { ...group, lines: [...group.lines, { label: 'Bodenwert', value: euro(land), strong: true }] },
      ...rows.map((r): Group => ({ title: r.b.name, law: '§ 259 BewG, Anlagen 38 und 42', lines: r.lines })),
      { title: 'Sachwert', law: '§§ 258, 260 BewG, Anlage 43', lines: [{ label: 'Vorläufiger Sachwert', value: euro(preliminary) }, { label: 'Wertzahl', value: decimals(factor / 100, 2) }, { label: 'Sachwert', value: euro(value), strong: true }] },
    ],
  }
}

/** Grundsteuerwert under §§ 243 to 262 BewG */
export function federalValue(state: State, facts: Facts): { value: Cents; groups: Group[]; notes: string[] } {
  const notes: string[] = []
  let result: Cents
  let groups: Group[]
  if (facts.kind === 'vacant') {
    const land = landGroup(facts, 100)
    result = land.main + land.separate
    groups = [land.group]
  } else {
    const parts = isHousing(facts.kind) ? incomeValue(state, facts) : costValue(facts)
    const least = mulDiv(parts.land, 75, 100)
    result = Math.max(parts.value, least)
    groups = parts.groups
    groups.push({ title: 'Mindestwert', law: '§ 251 BewG', lines: [{ label: `75 % von ${euro(parts.land)}`, value: euro(least) }, { label: 'Angesetzt', value: euro(result), strong: true }] })
    if (result > parts.value) notes.push('Der Mindestwert von 75 % des Bodenwerts greift (§ 251 BewG).')
  }
  let value = to100(result)
  if (facts.proven !== null) {
    if (value * 10 >= facts.proven * 14) {
      value = to100(facts.proven)
      notes.push('Der nachgewiesene niedrigere Wert gilt, weil der Grundsteuerwert ihn um mindestens 40 % übersteigt (§ 220 Abs. 2 BewG).')
    } else notes.push('Der nachgewiesene Wert bleibt ohne Wirkung: Der Grundsteuerwert übersteigt ihn um weniger als 40 % (§ 220 Abs. 2 BewG).')
  }
  groups.push({ title: 'Grundsteuerwert', law: '§ 230 BewG', lines: [{ label: 'Abgerundet auf volle 100 €', value: euro(value), strong: true }] })
  return { value, groups, notes }
}
