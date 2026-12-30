import { formatDate } from '../../dates.ts'
import type { State } from '../est.ts'
import { type Reason, REASONS } from './procedure.ts'
import { animals, buildingType, euro, farmUses, forests, metres, number } from './tables.ts'
import { type Facts, isHousing, isShared, type Kind, KINDS, type Model, modelOf } from './types.ts'

export interface Parcel { district: string; sheet: string; field: string; parcel: string; area: number; numerator: number; denominator: number }
export interface Owner { name: string; street: string; city: string; taxNumber: string; taxId: string; numerator: number; denominator: number }
export interface Place { street: string; zip: string; place: string; taxOffice: string; fileNumber: string; ownership: number; parcels: Parcel[]; owners: Owner[] }
export interface Declaration { reason: Reason; date: string; changedOn: string | null; changes: string[]; text: string }

export const NO_SEND = 'Senden ist hier nicht möglich, weil dem Programm die Freigabe der Finanzverwaltung für diese Datensätze fehlt. Bitte übertragen Sie die Werte in Mein ELSTER.'

/** Codes of the main form, "Eigentumsverhältnisse" */
export const OWNERSHIP = ['Alleineigentum einer natürlichen Person', 'Alleineigentum einer Körperschaft des öffentlichen Rechts', 'Alleineigentum eines Unternehmens (juristische Person)', 'Alleineigentum einer nicht unternehmerisch tätigen juristischen Person', 'Ehegatten oder Lebenspartner', 'Erbengemeinschaft', 'Bruchteilsgemeinschaft', 'Gemeinschaft nur aus natürlichen Personen', 'Gemeinschaft nur aus juristischen Personen', 'Andere Gemeinschaft']
/** Kinds of change by their line in the official notice of change (GW-5, January 2025), shortened. */
export const CHANGES: Record<string, string> = {
  24: 'Grundstück geteilt', 25: 'Steuerbefreiung weggefallen, erstmals Grundsteuer', 26: 'Wohnungs- oder Teileigentum gebildet',
  27: 'Land- und Forstwirtschaft wird Bauerwartungs- oder Rohbauland', 28: 'Jetzt land- und forstwirtschaftliches Vermögen', 29: 'Jetzt Grundvermögen',
  30: 'Grundstücksgröße geändert', 31: 'Entwicklungszustand geändert', 32: 'Neubau, Anbau, Umbau, Ausbau, Kernsanierung oder Abriss', 33: 'Andere Nutzung', 34: 'Gebäude zerstört oder verfallen',
  35: 'Zahl der Garagenstellplätze geändert', 36: 'Wohn- oder Nutzfläche geändert', 37: 'Bruttogrundfläche geändert', 38: 'Abbruchverpflichtung neu', 39: 'Zivilschutz geändert',
  40: 'Land- und Forstwirtschaft: Flächen, Nutzung oder Ertragsmesszahl geändert', 41: 'Tierbestand oder Flächengrundlage geändert', 42: 'Eigentum am Gebäude auf fremdem Grund übergegangen',
  43: 'Jetzt ganz oder teilweise steuerbefreit', 44: 'Steuerbefreiung entfallen', 45: 'Steuerbefreit und Eigentümer gewechselt', 46: 'Antrag auf ermäßigte Messzahl', 47: 'Ermäßigung der Messzahl entfallen', 48: 'Sonstige Änderung',
}

export interface FormRow { line: string | null; label: string; value: string }
export interface FormPart { title: string; rows: FormRow[] }

const KIND_CODE: Partial<Record<Kind, string>> = { vacant: '1', single: '2', double: '3', rental: '4', flat: '5', unit: '6', business: '7', mixed: '8', other: '9' }
const FORMS: Record<Model, string> = { bund: 'Hauptvordruck GW-1', bw: 'Erklärung zum Grundsteuerwert GW1', by: 'Grundsteuererklärung', hh: 'Grundsteuererklärung', he: 'Erklärung zum Grundsteuermessbetrag', ni: 'Grundsteuererklärung' }

class Part {
  rows: FormRow[] = []
  constructor(readonly title: string, private readonly numbered: boolean) {}
  /** Empty values stay visible, so that one sees what is missing. */
  add(line: string | number | null, label: string, value: string | number | null | undefined): this {
    this.rows.push({ line: this.numbered && line !== null ? String(line) : null, label, value: value === null || value === undefined || value === '' ? '–' : String(value) })
    return this
  }
}
const share = (n: number, d: number): string => `${number(n)}/${number(d)}`

function parcelsPart(place: Place, numbered: boolean, title: string): Part {
  const part = new Part(title, numbered)
  place.parcels.forEach((p, i) => {
    const line = i < 4 ? 9 + i * 3 : 21
    part.add(line, `Gemarkung ${i + 1}`, p.district)
    part.add(line === 21 ? 21 : line + 1, 'Grundbuchblatt, Flur, Flurstück, Fläche', [p.sheet || '–', p.field || '–', p.parcel || '–', metres(p.area)].join(', '))
    if (p.denominator !== 1 || p.numerator !== 1) part.add(line === 21 ? 21 : line + 2, 'Anteil', share(p.numerator, p.denominator))
  })
  if (!place.parcels.length) part.add(9, 'Gemarkung und Flurstück', null)
  return part
}

function ownersPart(place: Place, numbered: boolean): Part {
  const part = new Part('Eigentümer', numbered).add(32, 'Eigentumsverhältnisse', `${place.ownership} = ${OWNERSHIP[place.ownership]}`)
  place.owners.forEach((o, i) => {
    const at = (line: number) => (i < 2 ? line + i * 19 : null)
    part.add(at(43), `Name ${i + 1}`, o.name).add(at(45), 'Anschrift', [o.street, o.city].filter(Boolean).join(', ')).add(at(50), 'Steuernummer, Identifikationsnummer', [o.taxNumber, o.taxId].filter(Boolean).join(', ')).add(at(52), 'Anteil', share(o.numerator, o.denominator))
  })
  return part
}

const reasons = (f: Facts): string => [f.social ? `Wohnraumförderung ${number(f.social)} %` : '', f.company ? `Wohnungsgesellschaft ${number(f.company)} %` : '', f.monument ? `Baudenkmal ${number(f.monument)} %` : ''].filter(Boolean).join(', ')

function federalParts(f: Facts): Part[] {
  const land = new Part('Anlage Grundstück GW-2', true).add(3, 'Art des Grundstücks', `${KIND_CODE[f.kind]} = ${KINDS[f.kind]}`)
  f.zones.slice(0, 2).forEach((z, i) => land.add(4 + i, i ? 'Zweite Fläche, Bodenrichtwert' : 'Fläche, Bodenrichtwert', `${metres(z.area)}, ${euro(z.price)}`))
  f.zones.slice(2).forEach((z) => land.add(null, 'Weitere Fläche, Bodenrichtwert', `${metres(z.area)}, ${euro(z.price)}`))
  const stage = f.zones.find((z) => z.stage !== 'ready')?.stage
  if (f.kind === 'vacant' && stage) land.add(6, 'Entwicklungszustand', stage === 'planned' ? '1 = Bauerwartungsland' : '2 = Rohbauland')
  const parts = [land]
  f.buildings.forEach((b, n) => {
    if (isHousing(f.kind)) {
      const p = new Part(`${b.name}, Ertragswert`, true).add(7, 'Laufende Nummer', n + 1)
      if ((b.year ?? 0) < 1949) p.add(8, 'Vor 1949 bezugsfertig', '1 = Ja')
      else p.add(8, 'Baujahr', b.year)
      if (b.renewed) p.add(9, 'Kernsanierung abgeschlossen', b.renewed)
      if (b.demolition) p.add(9, 'Abbruchverpflichtung im Jahr', b.demolition)
      p.add(10, 'Garagenstellplätze', b.garages)
      const total = f.kind === 'rental' ? 0 : b.useful
      const labels = ['Wohnungen unter 60 m²', 'Wohnungen von 60 bis unter 100 m²', 'Wohnungen ab 100 m²']
      const first = b.homes.findIndex((h) => h.count > 0)
      b.homes.forEach((h, i) => h.count > 0 && p.add(11 + i, labels[i]!, `${h.count}, zusammen ${metres(h.area + (i === first ? total : 0))}`))
      if (f.kind === 'rental') p.add(19, 'Summe der Nutzflächen', metres(b.useful))
      parts.push(p)
    } else if (f.kind !== 'vacant') {
      const at = 20 + n * 3
      const line = (offset: number) => (n < 5 ? at + offset : 35)
      const p = new Part(`${b.name}, Sachwert`, true).add(line(0), 'Laufende Nummer', n + 1).add(line(1), 'Gebäudeart', b.type ? `${b.type} = ${buildingType(b.type)?.name ?? ''}` : null).add(line(1), 'Baujahr', b.year)
      if (b.renewed) p.add(line(1), 'Kernsanierung abgeschlossen', b.renewed)
      if (b.demolition) p.add(line(1), 'Abbruchverpflichtung im Jahr', b.demolition)
      parts.push(p.add(line(2), 'Bruttogrundfläche', metres(b.gross)))
    }
  })
  if (reasons(f)) parts.push(new Part('Anlage Vergünstigung GW-4', true).add(13, 'Ermäßigung der Messzahl, Anteil der Fläche', reasons(f)))
  return parts
}

function farmParts(f: Facts, numbered: boolean): Part[] {
  const farm = f.farm!
  const p = new Part(numbered ? 'Anlage Land- und Forstwirtschaft GW-3' : 'Land- und Forstwirtschaft', false)
  for (const r of farm.rows) p.add(null, farmUses.find((u) => u.key === r.use)?.name ?? r.use, [metres(r.area), r.yield ? `Ertragsmesszahl ${number(r.yield)}` : '', r.use === 'wood' ? (forests[r.forest ?? -1]?.name ?? '') : ''].filter(Boolean).join(', '))
  if (farm.buildings) p.add(null, 'Bruttogrundfläche der Wirtschaftsgebäude', metres(farm.buildings))
  if (farm.flow) p.add(null, 'Durchfluss der Fischzucht am Fließgewässer', `${number(farm.flow)} Liter je Sekunde`)
  if (farm.wind) p.add(null, 'Standortfläche Windenergieanlage', metres(farm.wind))
  if (!farm.animals.length) return [p]
  const stock = new Part(numbered ? 'Anlage Tierbestand GW-3A' : 'Tierbestand', false)
  for (const a of farm.animals) stock.add(null, animals[a.index]?.name ?? '', number(a.count))
  return [p, stock.add(null, 'Verpachtete Fläche', metres(farm.leasedOut)).add(null, 'Zugepachtete Fläche', metres(farm.leasedIn))]
}

function stateParts(model: Model, f: Facts): Part[] {
  const p = new Part(model === 'bw' ? 'Anlage Grundstück GW2' : 'Grundstück', model === 'bw')
  // Hesse and Lower Saxony take the Bodenrichtwerte from their own data, Bavaria and Hamburg do not use them.
  f.zones.forEach((z) => p.add(null, 'Fläche des Grund und Bodens', model === 'bw' ? `${metres(z.area)}, Bodenrichtwert ${euro(z.price)}` : metres(z.area)))
  if (f.denominator !== 1 || f.numerator !== 1) p.add(null, 'Miteigentumsanteil', share(f.numerator, f.denominator))
  if (model === 'bw') {
    if (f.kind !== 'vacant') p.add(6, 'Überwiegend zu Wohnzwecken', f.living ? 'Ja' : 'Nein')
    if (reasons(f)) p.add(null, 'Ermäßigung der Messzahl, Anteil der Fläche', reasons(f))
    return [p]
  }
  if (f.zones.reduce((n, z) => n + z.area, 0) > 10_000 && model !== 'he') p.add(null, model === 'hh' ? 'Zu mindestens 90 % nicht bebaut' : 'Zu mindestens 90 % weder bebaut noch befestigt', f.open ? 'Ja' : 'Nein')
  if (model === 'hh') p.add(null, 'Wohnlage', f.normal ? 'Normal' : 'Gut')
  if (f.garageArea && model !== 'he') p.add(null, 'Garagen zur Wohnnutzung über dem Freibetrag von 50 m²', metres(Math.max(0, f.garageArea - 50)))
  if (f.shedArea) p.add(null, model === 'he' ? 'Nebengebäude ab 30 m²' : 'Nebengebäude zur Wohnnutzung über dem Freibetrag von 30 m²', metres(model === 'he' ? (f.shedArea >= 30 ? f.shedArea : 0) : Math.max(0, f.shedArea - 30)))
  return [p, ...f.buildings.map((b) => {
    const q = new Part(b.name, false).add(null, 'Wohnfläche', metres(b.living)).add(null, 'Nutzfläche', metres(b.useful))
    const less = [b.monument && 'Baudenkmal', b.subsidised && 'Wohnraumförderung', b.farmer && (model === 'by' || model === 'ni') && 'Wohnung am Betrieb'].filter(Boolean).join(', ')
    return less ? q.add(null, 'Ermäßigung der Messzahl', less) : q
  })]
}

/** Figures in the order of the official form. Line numbers exist for the federal forms GW-1 and GW-2 (2022/2025) and GW-5; of the state forms only the line named in the ELSTER help is known. */
export function entryAid(state: State, place: Place, facts: Facts, d: Declaration): FormPart[] {
  const model = modelOf(state)
  const federal = model === 'bund'
  const farm = facts.kind === 'farm'
  const change = d.reason === 'end' || d.reason === 'owner'
  const head = new Part(federal && change ? 'Grundsteuer-Änderungsanzeige GW-5' : FORMS[model], federal)
    .add(1, 'Auf den 1. Januar', d.date.slice(0, 4)).add(2, model === 'hh' || state === 'BE' || state === 'HB' ? 'Steuernummer' : 'Aktenzeichen', place.fileNumber).add(3, 'Finanzamt', place.taxOffice)
  // Baden-Württemberg values the land alone and does not ask whether it is built on.
  const unit = model === 'bw' ? (farm ? KINDS.farm : 'Grundstück') : farm ? `3 = ${KINDS.farm}` : facts.kind === 'vacant' ? '1 = Unbebautes Grundstück' : '2 = Bebautes Grundstück'
  if (!change) head.add(4, 'Grund der Feststellung', `${REASONS[d.reason].code} = ${REASONS[d.reason].label}`).add(4, 'Art der wirtschaftlichen Einheit', unit)
  head.add(change ? 13 : 5, 'Straße und Hausnummer', place.street).add(change ? 15 : 7, 'Postleitzahl und Ort', [place.zip, place.place].filter(Boolean).join(' '))
  if (facts.split < 100 || (facts.shares?.length ?? 0) > 1) head.add(change ? null : 8, 'Mehrere hebeberechtigte Gemeinden', '1 = Ja')
  const parts: Part[] = [head]
  if (d.changedOn) {
    const p = new Part('Änderung', federal && change)
    for (const key of d.changes) if (CHANGES[key]) p.add(key, 'Art der Änderung', CHANGES[key])
    parts.push(p.add(49, 'Eingetreten am', formatDate(d.changedOn)).add(49, 'Beschreibung', d.text))
  }
  if (!change) {
    parts.push(parcelsPart(place, federal && !farm, 'Flurstücke'), ownersPart(place, federal))
    if (farm) parts.push(...farmParts(facts, federal))
    else if (federal) parts.push(...federalParts(facts))
    else parts.push(...stateParts(model, facts))
  } else parts.push(ownersPart(place, false))
  return parts.map(({ title, rows }) => ({ title, rows }))
}

/** What has to be filled in before the figures can be used. */
export function missing(state: State, place: Place, facts: Facts): string[] {
  const model = modelOf(state)
  const list: string[] = []
  if (!place.fileNumber) list.push('Aktenzeichen')
  if (!place.place) list.push('Ort')
  if (!place.parcels.length) list.push('Flurstücke')
  if (!place.owners.length) list.push('Eigentümer')
  if (place.owners.length && Math.abs(place.owners.reduce((n, o) => n + o.numerator / o.denominator, 0) - 1) > 1e-6) list.push('Anteile der Eigentümer ergeben nicht 1/1')
  if (facts.kind === 'farm') return facts.farm?.rows.length ? list : [...list, 'Flächen des Betriebs']
  if (!facts.zones.some((z) => z.area > 0)) list.push('Fläche')
  const parcels = place.parcels.reduce((n, p) => n + p.area * (isShared(facts.kind) ? 1 : p.numerator / p.denominator), 0)
  const zones = facts.zones.reduce((n, z) => n + z.area, 0)
  if (place.parcels.length && zones > 0 && Math.abs(parcels - zones) >= 1) list.push(`Flurstücke haben ${metres(Math.round(parcels))}, die Berechnung ${metres(zones)}`)
  if ((model === 'bund' || model === 'bw') && facts.zones.some((z) => !z.price)) list.push('Bodenrichtwert')
  if ((model === 'he' || model === 'ni') && !facts.average) list.push('Durchschnittlicher Bodenrichtwert der Gemeinde')
  if (facts.kind !== 'vacant' && model === 'bund') for (const b of facts.buildings) {
    if (!b.year) list.push(`Baujahr, ${b.name}`)
    if (isHousing(facts.kind) ? !b.homes.some((h) => h.area > 0) : !b.gross) list.push(`${isHousing(facts.kind) ? 'Wohnfläche' : 'Bruttogrundfläche'}, ${b.name}`)
    if (!isHousing(facts.kind) && !b.type) list.push(`Gebäudeart, ${b.name}`)
  }
  return list
}
