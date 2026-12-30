import data from '../../../data/steuer/erbschaft-bewertung.json'
import { type IsoDate, year } from '../../dates.ts'
import { type Cents, formatEuro, round, sum } from '../../money.ts'
import { consumerIndex, down, german, multiplier, positive, priceIndex, type Step, up } from './params.ts'
import { type Building, buildingTypes, type LandKind, type LandMethod, type Property } from './property.ts'

/** `less`: value at the end of a leasehold, that many years later. `high`: a deduction, so rounded up. */
export interface Mode {
  less: number
  high: boolean
}
export interface Plain {
  value: Cents | null
  land: Cents
  method: 'land' | Exclude<LandMethod, 'auto'>
  steps: Step[]
  notes: string[]
  missing: string[]
  /** Remaining life of the main building, years. */
  life: number
}
const years = (n: number) => `${german(n)} Jahre`

/** § 179 BewG, with the share of a flat. */
export function landValue(p: Property): { value: Cents; steps: Step[] } {
  const share = p.shareNum / (p.shareDen || 1)
  const value = down(p.area * p.landValue * (p.landFactor || 1) * share)
  const text = `${german(p.area)} m² × ${formatEuro(p.landValue)}${p.landFactor !== 1 ? ` × ${german(p.landFactor)}` : ''}${share !== 1 ? ` × ${german(p.shareNum)}/${german(p.shareDen)}` : ''}`
  return { value, steps: [{ label: 'Bodenwert', law: '§ 179 BewG', amount: value, text }] }
}

/** § 185 Abs. 3, § 190 Abs. 6 BewG and Rz. 21 of the decrees: whole life and what is left. */
export function lifeOf(b: Building, date: IsoDate, kind?: LandKind): { whole: number; left: number; why: string } {
  const whole = kind === 'rental' ? 80 : (buildingTypes.get(b.code)?.life ?? 80)
  const age = positive(year(date) - b.year)
  const floor = (whole * data.minimumLifePercent) / 100
  let left = Math.max(whole - age, floor)
  let why = whole - age < floor ? `mindestens ${data.minimumLifePercent} % von ${whole}` : `${whole} abzüglich Alter ${age}`
  const [from, full] = data.modernisation.from as [number, number]
  if (b.points >= from) {
    const row = (data.modernisation.life as Record<string, number[][]>)[String(whole)]?.findLast(([a]) => a! <= age)
    const longer = row?.[b.points >= full ? 2 : 1] ?? 0
    if (longer > left) ((left = longer), (why = `${b.points} Punkte Modernisierung, Alter ${age}`))
  }
  if (b.removalYear !== null) {
    const limit = positive(b.removalYear - b.year - age)
    if (limit < left) ((left = limit), (why = `Abbruch ${b.removalYear}`))
  }
  return { whole, left, why }
}

/** § 188 Abs. 2, § 193 Abs. 4 BewG: which statutory interest rate belongs to the property. */
export function useOf(p: Property): keyof typeof data.leaseInterest {
  if (p.kind === 'mixed') {
    const all = sum(p.rents.map((r) => r.area))
    const business = all ? (sum(p.rents.filter((r) => r.use === 'business').map((r) => r.area)) / all) * 100 : p.commercialPercent
    return business > 50 ? 'mixedCommercial' : 'mixed'
  }
  if (p.kind === 'condo') return Number(p.buildings[0]?.code ?? 4) < 4 ? 'condoHouse' : 'condo'
  return p.kind === 'undeveloped' ? 'house' : p.kind
}

function income(p: Property, date: IsoDate, land: Cents, mode: Mode): Omit<Plain, 'method' | 'land'> {
  const plus = mode.high ? up : down
  const minus = mode.high ? down : up
  const missing: string[] = []
  const notes: string[] = []
  const steps: Step[] = []
  if (!p.rents.some((r) => r.usual || r.monthly)) missing.push('Miete und übliche Miete für das Ertragswertverfahren')
  if (!p.buildings.length) missing.push('Gebäude mit Baujahr')
  // § 186 BewG
  const yearly = p.rents.map((r) => {
    const own = r.let && r.monthly > 0 && !(r.usual > 0 && Math.abs(r.monthly - r.usual) * 100 > r.usual * data.rentDeviationPercent)
    if (r.let && r.monthly > 0 && !own) notes.push(`${r.label || 'Miete'}: weicht um mehr als ${data.rentDeviationPercent} % von der üblichen Miete ab, angesetzt ist die übliche Miete.`)
    return plus((own ? r.monthly : r.usual) * 12)
  })
  const gross = sum(yearly)
  steps.push({ label: 'Rohertrag im Jahr', law: '§ 186 BewG', amount: gross })
  // § 187 BewG with Anlage 23
  const cpi = consumerIndex(date)
  const c = data.costs
  const indexed = (basis: number, digits = 0) => round((basis * cpi.value[0]) / cpi.value[1], digits)
  if (cpi.from) notes.push(`Der Verbraucherpreisindex für ${year(date)} ist noch nicht bekannt, gerechnet ist mit dem Wert für ${cpi.from}.`)
  const upkeep = indexed(c.upkeep, 1)
  const parts = p.rents.flatMap((r, n) => {
    const business = r.use === 'business'
    const share = business ? ((c.upkeepShares as Record<string, number>)[r.code.split('.')[0]!] ?? 100) : 100
    return [
      business || r.use === 'homeRooms' ? { label: `Verwaltung ${c.adminOther} %`, amount: (yearly[n]! * c.adminOther) / 100 } : { label: `Verwaltung ${r.flats} × ${indexed(c.flat)} €`, amount: r.flats * indexed(c.flat) * 100 },
      ...(!business && r.garages ? [{ label: `Verwaltung ${r.garages} Stellplätze × ${indexed(c.garage)} €`, amount: r.garages * indexed(c.garage) * 100 }] : []),
      { label: `Instandhaltung ${german(r.area)} m² × ${german(upkeep, 2)} €${share < 100 ? ` × ${share} %` : ''}`, amount: r.area * upkeep * share },
      ...(r.garages ? [{ label: `Instandhaltung ${r.garages} Stellplätze × ${indexed(c.garageUpkeep)} €`, amount: r.garages * indexed(c.garageUpkeep) * 100 }] : []),
      { label: `Mietausfall ${business ? c.lossOther : c.lossHome} %`, amount: (yearly[n]! * (business ? c.lossOther : c.lossHome)) / 100 },
    ].map((x) => ({ ...x, amount: minus(x.amount) }))
  })
  for (const x of parts) if (x.amount) steps.push({ label: x.label, law: 'Anlage 23 BewG', text: formatEuro(x.amount) })
  const costs = sum(parts.map((x) => x.amount))
  steps.push({ label: 'Bewirtschaftungskosten', law: '§ 187 BewG', amount: -costs }, { label: 'Reinertrag des Grundstücks', law: '§ 185 Abs. 1 BewG', amount: gross - costs })
  // § 188 BewG
  const use = useOf(p)
  const statutory = (data.interest as Record<string, number>)[use] ?? data.leaseInterest[use]
  const rate = p.interest ?? statutory
  const extra = p.area > 0 ? down((land * Math.min(p.extraArea, p.area)) / p.area) : 0
  const interest = minus(((land - extra) * rate) / 100)
  steps.push({ label: `Bodenwertverzinsung ${german(rate)} %${extra ? ' ohne die selbständig nutzbare Teilfläche' : ''}`, law: p.interest === null ? '§ 185 Abs. 2, § 188 Abs. 2 Satz 2 BewG' : '§ 185 Abs. 2, § 188 Abs. 2 Satz 1 BewG', amount: -interest })
  const net = gross - costs - interest
  steps.push({ label: 'Gebäudereinertrag', law: '§ 185 Abs. 2 BewG', amount: net })
  // Remaining life, weighted by rent when several buildings carry rent of their own (H B 185.4)
  const lives = new Map(p.buildings.map((b) => [b.id, lifeOf(b, date, p.kind)]))
  const by = new Map<string, number>()
  p.rents.forEach((r, n) => lives.has(r.building) && by.set(r.building, (by.get(r.building) ?? 0) + yearly[n]!))
  const first = lives.get(p.buildings[0]?.id ?? '')
  let left = first?.left ?? 0
  const allRents = p.rents.every((r) => lives.has(r.building))
  if (allRents && by.size > 1) {
    left = round(sum([...by].map(([id, r]) => r * lives.get(id)!.left)) / (gross || 1))
    steps.push({ label: 'Gewogene Restnutzungsdauer', law: '§ 185 Abs. 3 BewG, R B 185.4 ErbStR', text: years(left) })
  } else if (first) steps.push({ label: `Restnutzungsdauer: ${first.why}`, law: '§ 185 Abs. 3 BewG', text: years(left) })
  left = positive(left - mode.less)
  const factor = multiplier(rate, left, date)
  steps.push({ label: `Vervielfältiger für ${years(left)}, ${german(rate)} %`, law: 'Anlage 21 BewG', text: german(factor, 2) })
  const building = net > 0 ? plus(net * factor) : 0
  steps.push({ label: 'Gebäudeertragswert', law: '§ 185 Abs. 3 BewG', amount: building })
  if (net <= 0) notes.push('Der Gebäudereinertrag ist nicht positiv, angesetzt ist mindestens der Bodenwert (§ 184 Abs. 3 BewG).')
  return { value: missing.length ? null : land + building, steps, notes, missing, life: left }
}

/** Anlage 25 BewG: cross interpolation, each step on three decimals. */
export function valueFactor(kind: LandKind, preliminary: Cents, landPrice: Cents): number {
  const table = kind === 'house' || kind === 'condo' ? data.factorsHome : data.factorsOther
  const between = (x: number, x0: number, x1: number, y0: number, y1: number) => (x1 === x0 ? y0 : round(y0 + ((x - x0) * (y1 - y0)) / (x1 - x0), 3))
  const clamp = (x: number, list: number[]) => Math.min(list.at(-1)!, Math.max(list[0]!, x))
  const values = table.rows.map((r) => r[0]!)
  const v = clamp(preliminary / 100, values)
  const l = clamp(landPrice / 100, table.land)
  const row = Math.max(0, values.findLastIndex((x) => x <= v))
  const next = Math.min(row + 1, values.length - 1)
  const col = Math.max(0, table.land.findLastIndex((x) => x <= l))
  const right = Math.min(col + 1, table.land.length - 1)
  const at = (c: number) => between(v, values[row]!, values[next]!, table.rows[row]![c + 1]!, table.rows[next]![c + 1]!)
  return between(l, table.land[col]!, table.land[right]!, at(col), at(right))
}

function cost(p: Property, date: IsoDate, land: Cents, mode: Mode): Omit<Plain, 'method' | 'land'> {
  const plus = mode.high ? up : down
  const steps: Step[] = []
  const notes: string[] = []
  const missing: string[] = []
  if (!p.buildings.some((b) => b.area > 0)) missing.push('Gebäude mit Fläche und Baujahr für das Sachwertverfahren')
  const index = priceIndex(date)
  if (index.from) notes.push(`Der Baupreisindex für ${year(date)} ist noch nicht bekannt, gerechnet ist mit dem Wert für ${index.from}. Bitte nach der Veröffentlichung im Januar noch einmal rechnen.`)
  /** Three decimals, in favour of the taxpayer. */
  const ageFactor = (left: number, whole: number) => (mode.high ? Math.ceil((left / whole) * 1000 - 1e-9) : Math.floor((left / whole) * 1000 + 1e-9)) / 1000
  let life = 0
  const buildings = p.buildings.map((b, n) => {
    const type = buildingTypes.get(b.code)!
    const weights = data.weights as [string, string, number][]
    const price = Object.values(b.stages).some(Boolean) ? round(sum(weights.map(([key, , w]) => type.costs[(b.stages[key] || b.stage) - 1]! * w)) / 100, 2) : type.costs[b.stage - 1]!
    const area = b.living ? b.area * data.condoAreaFactor : b.area
    const homes = Number(b.code) <= 5.1
    const factor = index.value[homes ? 0 : 1]
    const made = plus(price * area * factor)
    const name = b.label || type.name
    steps.push(
      { label: `Regelherstellungskosten ${b.code}, ${name}`, law: 'Anlage 24 BewG', text: `${german(price, Number.isInteger(price) ? 0 : 2)} €/m²` },
      { label: `Herstellungskosten: ${b.living ? `${german(b.area)} m² × ${german(data.condoAreaFactor)}` : `${german(area)} m²`}, Baupreisindex ${german(factor, 1)}`, law: '§ 190 Abs. 3, 4 BewG', amount: made },
    )
    const region = p.regionFactor ?? 1
    const regional = region === 1 ? made : plus(made * region)
    if (region !== 1) steps.push({ label: `Regionalfaktor ${german(region)}`, law: '§ 190 Abs. 5 BewG', amount: regional })
    const { whole, left, why } = lifeOf(b, date)
    const rest = positive(left - mode.less)
    if (n === 0) life = left
    const age = ageFactor(rest, whole)
    const value = plus(regional * age)
    steps.push(
      { label: `Restnutzungsdauer: ${why}${mode.less ? `, nach ${mode.less} Jahren` : ''}`, law: '§ 190 Abs. 6 BewG', text: years(rest) }, { label: `Alterswertminderungsfaktor ${german(rest)} : ${whole}`, law: '§ 190 Abs. 6 BewG', text: german(age, 3) },
      { label: `Gebäudesachwert ${name}`, law: '§ 190 BewG', amount: value },
    )
    return value
  })
  const structure = sum(buildings)
  // Rz. 60, 61: no minimum life here; the usual facilities are covered.
  const outside = p.outside.map((o) => {
    const left = positive(o.life - positive(year(date) - o.year) - mode.less)
    return { o, value: plus(plus((o.price * o.amount * index.value[0]) / 100) * ageFactor(left, o.life)) }
  })
  const outsideSum = sum(outside.map((x) => x.value))
  const counts = outsideSum * 10 > structure
  if (outsideSum && counts) steps.push({ label: `Außenanlagen: ${outside.map((x) => `${x.o.label} ${formatEuro(x.value)}`).join(', ')}`, law: '§ 189 Abs. 4 BewG', amount: outsideSum })
  if (outsideSum && !counts) notes.push('Die Außenanlagen erreichen nicht mehr als 10 % des Gebäudesachwerts und sind damit abgegolten (§ 189 Abs. 4 BewG).')
  const preliminary = structure + (counts ? outsideSum : 0) + land
  steps.push({ label: 'Vorläufiger Sachwert mit Bodenwert', law: '§ 189 Abs. 3 BewG', amount: preliminary })
  const factor = p.costFactor ?? valueFactor(p.kind, preliminary, p.landValue)
  steps.push({ label: p.costFactor === null ? 'Wertzahl nach dem Gesetz' : 'Sachwertfaktor des Gutachterausschusses', law: p.costFactor === null ? '§ 191 Satz 2, Anlage 25 BewG' : '§ 191 Satz 1 BewG', text: german(factor, 3) })
  return { value: missing.length ? null : plus(preliminary * factor), steps, notes, missing, life }
}

/** Value without a leasehold or another right to use the land (§§ 179, 182 to 191, 196 BewG). */
export function plainValue(p: Property, date: IsoDate, mode: Mode = { less: 0, high: false }): Plain {
  const l = landValue(p)
  const missing: string[] = []
  if (!(p.area > 0)) missing.push('Grundstücksfläche')
  if (!(p.landValue > 0)) missing.push('Bodenrichtwert')
  const compared = p.comparison.price > 0 && p.comparison.area > 0
  const rented = p.rents.some((r) => r.usual > 0 || r.monthly > 0)
  const legal: Plain['method'] =
    p.kind === 'undeveloped' ? 'land' : p.kind === 'house' || p.kind === 'condo' || p.kind === 'partOwnership' ? (compared ? 'comparison' : 'cost') : p.kind === 'rental' ? 'income' : p.kind === 'other' ? 'cost' : rented ? 'income' : 'cost'
  const method = p.kind === 'undeveloped' || p.method === 'auto' ? legal : p.method
  const notes: string[] = []
  if (method !== legal) notes.push(`Für diese Grundstücksart sieht § 182 BewG ein anderes Verfahren vor (${legal === 'comparison' ? 'Vergleichswert' : legal === 'income' ? 'Ertragswert' : 'Sachwert'}).`)
  let part: Omit<Plain, 'method' | 'land'>
  if (method === 'land') part = { value: l.value, steps: [], notes: [], missing: [], life: 0 }
  else if (method === 'comparison') {
    const c = p.comparison
    const building = down(c.price * c.area * (1 + c.adjust / 100))
    const life = p.buildings[0] ? lifeOf(p.buildings[0], date).left : 0
    part = {
      value: compared ? building + (c.withLand ? 0 : l.value) : null, notes: [], missing: compared ? [] : ['Vergleichspreis oder Vergleichsfaktor je m² und Fläche'], life,
      steps: [{ label: c.withLand ? 'Vergleichspreis mit Boden' : 'Vergleichsfaktor für das Gebäude', law: c.withLand ? '§ 183 Abs. 1 BewG' : '§ 183 Abs. 2 BewG', amount: building, text: `${german(c.area)} m² × ${formatEuro(c.price)}${c.adjust ? `, Anpassung ${german(c.adjust)} %` : ''}` }],
    }
  } else part = (method === 'income' ? income : cost)(p, date, l.value, mode)
  const value = part.value === null || missing.length ? null : part.value + p.construction
  const steps = method === 'comparison' && p.comparison.withLand ? part.steps : [...l.steps, ...part.steps]
  if (p.construction) steps.push({ label: 'Herstellungskosten im Bau', law: '§ 196 Abs. 2 BewG', amount: p.construction })
  return { value, land: l.value, method, steps, notes: [...notes, ...part.notes], missing: [...missing, ...part.missing], life: part.life }
}
