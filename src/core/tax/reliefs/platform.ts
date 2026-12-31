import type { IsoDate } from '../../dates.ts'
import { euCountries } from '../../einvoice/ids.ts'
import { readAnyDate, readMoney } from '../../exchange/csvTable.ts'
import { isTaxId } from '../../hr/numbers.ts'
import { type Cents, sum } from '../../money.ts'
import { el, xml, type XmlNode } from '../../xml.ts'
import names from '../deductions/states.json'
import { badText, wholeEuro } from './xmlRules.ts'

/** § 5 Abs. 1 PStTG, in the order of the schema. */
export const platformActivities = { property: 'Überlassung von Immobilien', services: 'Persönliche Dienstleistungen', goods: 'Verkauf von Waren', transport: 'Überlassung von Verkehrsmitteln' } as const
export type PlatformActivity = keyof typeof platformActivities
const tags = { services: 'PersonalServices', goods: 'SaleOfGoods', transport: 'TransportationRental' } as const
/** Codes of the schema DPIXML 1.0. */
export const propertyKinds = { DPI901: 'Büroräume', DPI902: 'Hotelzimmer', DPI903: 'Bed-and-Breakfast-Zimmer', DPI904: 'Haus', DPI905: 'Appartement', DPI906: 'Mobiles Haus', DPI907: 'Campingplatz', DPI908: 'Boot', DPI909: 'Parkplatz', DPI910: 'Sonstige' } as const
export const nexusReasons = { RPONEX1: 'Sitz in Deutschland', RPONEX2: 'Nach deutschem Recht eingetragen', RPONEX3: 'Geschäftsleitung in Deutschland', RPONEX4: 'Betriebsstätte in Deutschland' } as const
export const exemptions = { '': 'Nein', state: 'Staatlicher Rechtsträger', listed: 'Börsennotiert oder mit einem börsennotierten Unternehmen verbunden' } as const

interface Address {
  street: string
  zip: string
  city: string
}
export interface PlatformQuarter {
  /** Paid out, after fees and taxes were kept back (§ 5 Abs. 2 PStTG). */
  pay: Cents
  deals: number
  fees: Cents
  taxes: Cents
}
export interface PlatformProperty extends Address {
  country: string
  register: string
  kind: '' | keyof typeof propertyKinds
  other: string
  days: number | null
}
export interface PlatformDeal {
  activity: PlatformActivity
  quarters: PlatformQuarter[]
  property: PlatformProperty | null
}
export interface PlatformSeller extends Address {
  /** Number of the seller on the platform. */
  id: string
  kind: 'person' | 'entity'
  first: string
  name: string
  birthDate: IsoDate | null
  birthPlace: string
  birthState: string
  tin: string
  tinState: string
  vatId: string
  register: string
  country: string
  /** States with a permanent establishment. */
  branches: string[]
  exempt: keyof typeof exemptions
  deals: PlatformDeal[]
}
export interface PlatformOperator extends Address {
  name: string
  taxNumber: string
  /** Names of the platform. */
  names: string[]
  nexus: keyof typeof nexusReasons
}
export interface Platform {
  operator: PlatformOperator
  sellers: PlatformSeller[]
  /** § 1 Abs. 1 Nr. 2 PStTG: states outside the EU that count since 2027, and the day of the notice that names them. */
  agreement: { date: IsoDate | null; states: string[] }
}
/** First period with sellers in such states (§ 29 PStTG). */
export const agreementFrom = 2027
const noQuarters = (): PlatformQuarter[] => Array.from({ length: 4 }, () => ({ pay: 0, deals: 0, fees: 0, taxes: 0 }))
export const emptyDeal = (activity: PlatformActivity): PlatformDeal => ({ activity, quarters: noQuarters(), property: activity === 'property' ? { street: '', zip: '', city: '', country: 'DE', register: '', kind: '', other: '', days: null } : null })
export const emptySeller = (id: string): PlatformSeller => ({ id, kind: 'person', first: '', name: '', birthDate: null, birthPlace: '', birthState: '', tin: '', tinState: 'DE', vatId: '', register: '', street: '', zip: '', city: '', country: 'DE', branches: [], exempt: '', deals: [] })
export const emptyPlatform = (): Platform => ({ operator: { name: '', taxNumber: '', street: '', zip: '', city: '', names: [], nexus: 'RPONEX1' }, sellers: [], agreement: { date: null, states: [] } })

export const payOf = (deals: PlatformDeal[]): Cents => sum(deals.flatMap((d) => d.quarters.map((q) => q.pay)))
export const dealsOf = (deals: PlatformDeal[]): number => deals.flatMap((d) => d.quarters).reduce((n, q) => n + q.deals, 0)
export const sellerName = (s: PlatformSeller): string => [s.first, s.name].filter(Boolean).join(' ') || `Anbieter ${s.id}`
export const inEu = (code: string): boolean => code === 'DE' || euCountries.includes(code)
/** States a seller counts as resident in: address, tax number, permanent establishments (§ 4 Abs. 6 PStTG). */
const homes = (s: PlatformSeller) => [...new Set([s.country, s.tin ? s.tinState : '', ...s.branches].filter(Boolean))].sort()

/** What of a seller goes into the report, or why nothing does (§ 4 Abs. 4 to 6 PStTG). `agreed`: states with an agreement. */
export function reportable(s: PlatformSeller, agreed: string[] = []): { deals: PlatformDeal[]; reason: string | null } {
  if (s.kind === 'entity' && s.exempt) return { deals: [], reason: exemptions[s.exempt] }
  const active = s.deals.filter((d) => d.quarters.some((q) => q.pay || q.deals))
  if (!active.length) return { deals: [], reason: 'Keine Tätigkeit im Jahr' }
  const goods = active.filter((d) => d.activity === 'goods')
  const small = dealsOf(goods) < 30 && payOf(goods) < 200_000
  const deals = active.filter((d) => (d.activity === 'goods' ? !small : d.activity !== 'property' || s.kind === 'person' || dealsOf([d]) <= 2_000))
  if (!deals.length) return { deals: [], reason: goods.length ? 'Weniger als 30 Verkäufe und unter 2.000 €' : 'Mehr als 2.000 Vermietungen je Unterkunft' }
  if (![...homes(s), ...deals.map((d) => d.property?.country ?? '')].some((code) => inEu(code) || agreed.includes(code))) return { deals: [], reason: agreed.length ? 'Weder in der EU noch in einem Staat mit Abkommen ansässig, und keine Immobilie dort' : 'Nicht in der EU ansässig und keine Immobilie dort' }
  return { deals, reason: null }
}
/** Permanent establishments are named only in the EU and in states with an agreement (§ 14 Abs. 3 Nr. 6 PStTG). */
const named = (s: PlatformSeller, p: Platform): PlatformSeller => ({ ...s, branches: s.branches.filter((code) => inEu(code) || p.agreement.states.includes(code)) })
const reportedOf = (p: Platform): PlatformSeller[] => p.sellers.flatMap((x) => { const s = named(x, p); const { deals } = reportable(s, p.agreement.states); return deals.length ? [{ ...s, deals }] : [] })

function tinProblem(s: PlatformSeller): string | null {
  if (!s.tin) return s.kind === 'entity' ? 'Steuernummer' : s.birthPlace && s.birthState ? null : 'Steuer-ID oder, wenn es keine gibt, Geburtsort und Geburtsstaat'
  if (s.tinState !== 'DE') return s.tinState ? null : 'Staat der Steuernummer'
  if (/^DE\d{9}(-?\d{5})?$/.test(s.tin) || /^\d{13}$/.test(s.tin)) return null
  return isTaxId(s.tin) ? null : s.kind === 'person' ? 'Steuer-ID mit elf Ziffern, die Prüfziffer stimmt nicht' : 'Steuernummer im Bundesschema mit 13 Ziffern'
}
/** Missing data of one seller, checked only when he is reported. */
export function sellerProblems(s: PlatformSeller, agreed: string[] = []): string[] {
  const { deals } = reportable(s, agreed)
  if (!deals.length) return []
  const out: (string | false | null)[] = [
    !s.name && 'Name', s.kind === 'person' && !s.first && 'Vorname', !s.city && 'Ort', !s.country && 'Land', tinProblem(s),
    // The authority refuses 1900-01-01 as a placeholder.
    s.kind === 'person' && (!s.birthDate || s.birthDate <= '1900-01-01') && 'Geburtsdatum',
    ...deals.map((d) => d.property && ((!d.property.city || !d.property.country) ? 'Ort der Unterkunft' : d.property.kind === 'DPI910' && !d.property.other && 'Art der Unterkunft')),
  ]
  return [...new Set(out.filter((x): x is string => Boolean(x)))]
}
export function platformProblems(p: Platform): string[] {
  const { operator: o } = p
  const out: string[] = []
  if (!o.name) out.push('Name des Plattformbetreibers')
  if (!/^\d{13}$/.test(o.taxNumber)) out.push('Steuernummer des Plattformbetreibers im Bundesschema mit 13 Ziffern')
  if (!o.city) out.push('Ort des Plattformbetreibers')
  if (!o.names.length) out.push('Name der Plattform')
  if (p.agreement.states.length && !p.agreement.date) out.push('Tag der Bekanntmachung der Drittstaaten')
  for (const s of p.sellers) { const missing = sellerProblems(s, p.agreement.states); if (missing.length) out.push(`${sellerName(s)} (${s.id}): ${missing.join(', ')}`) }
  return [...out, ...badText([o.name, o.street, o.city, ...o.names, ...reportedOf(p).flatMap((s) => [s.name, s.first, s.street, s.city, s.birthPlace, s.register, ...s.deals.flatMap((d) => [d.property?.street, d.property?.city, d.property?.other, d.property?.register])])])]
}

/** What the authority knows after the last file: the data of its parts and their numbers, `operator` and `s:` with the seller. */
export interface PlatformSent {
  operator: PlatformOperator
  sellers: PlatformSeller[]
  refs: Record<string, string>
}
export type PlatformFileKind = 'first' | 'more' | 'correction' | 'delete'
type Indic = 'OECD0' | 'OECD1' | 'OECD2' | 'OECD3'
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** What the next file would hold. New data and corrections must not stand in one file (handbook 1.8 no. 3.5.1), corrections go first. */
function plan(p: Platform, before: PlatformSent | null, year: number) {
  const now = reportedOf(p)
  if (!before?.refs.operator) return now.length ? { kind: 'first' as const, operator: 'OECD1' as Indic, sellers: now.map((s) => ({ s, indic: 'OECD1' as Indic })) } : null
  // Files from before 2027 may name permanent establishments that nobody has to report; that needs no correction.
  const known = year >= agreementFrom ? before.sellers : before.sellers.map((s) => named(s, p))
  // A change of residence cannot be corrected: the seller is deleted and reported anew.
  const changes = known.flatMap((old): { s: PlatformSeller; indic: Indic }[] => {
    const s = now.find((x) => x.id === old.id)
    if (!s || !same(homes(s), homes(old)) || s.kind !== old.kind || !same(states(s), states(old))) return [{ s: old, indic: 'OECD3' }]
    return same(s, old) ? [] : [{ s, indic: 'OECD2' }]
  })
  const head = same(p.operator, before.operator)
  // The last seller goes only together with the platform (rule 20040).
  if (changes.filter((c) => c.indic === 'OECD3').length === before.sellers.length) return { kind: 'delete' as const, operator: 'OECD3' as Indic, sellers: changes }
  if (changes.length || !head) return { kind: 'correction' as const, operator: (head ? 'OECD0' : 'OECD2') as Indic, sellers: changes }
  const fresh = now.filter((s) => !before.sellers.some((x) => x.id === s.id))
  return fresh.length ? { kind: 'more' as const, operator: 'OECD0' as Indic, sellers: fresh.map((s) => ({ s, indic: 'OECD1' as Indic })) } : null
}
const states = (s: PlatformSeller) => [...new Set(s.deals.flatMap((d) => (d.property ? [d.property.country] : [])))].sort()
export const nextPlatformFile = (p: Platform, before: PlatformSent | null, year: number): PlatformFileKind | null => plan(p, before, year)?.kind ?? null

/** File for the upload in the portal of the BZSt: DPI-XML 1.0 without the header of the bulk interface. */
export function platformFile(p: Platform, year: number, before: PlatformSent | null, now: string, uuid: () => string): { xml: string; kind: PlatformFileKind; sent: PlatformSent } | null {
  const next = plan(p, before, year)
  if (!next) return null
  const refs: Record<string, string> = { ...before?.refs }
  const spec = (key: string, indic: Indic) => {
    const old = before?.refs[key]
    const ref = indic === 'OECD0' ? old! : `DE${year}-${uuid()}`
    if (indic === 'OECD3') delete refs[key]
    else refs[key] = ref
    return el('dpi:DocSpec', null, el('stf:DocTypeIndic', null, indic), el('stf:DocRefId', null, ref), (indic === 'OECD2' || indic === 'OECD3') && el('stf:CorrDocRefId', null, old))
  }
  const address = (country: string, a: Address, type?: string) => el('dpi:Address', { legalAddressType: type }, el('dpi:CountryCode', null, country), el('dpi:AddressFix', null, a.street && el('dpi:Street', null, a.street), a.zip && el('dpi:PostCode', null, a.zip), el('dpi:City', null, a.city)))
  const four = (group: string, tag: string, d: PlatformDeal, of: (q: PlatformQuarter) => number, money = true) => el(`dpi:${group}`, null, ...d.quarters.map((q, n) => el(`dpi:${tag}Q${n + 1}`, money ? { currCode: 'EUR' } : null, String(money ? wholeEuro(of(q)) : of(q)))))
  const figures = (d: PlatformDeal) => [four('Consideration', 'Cons', d, (q) => q.pay), four('NumberOfActivities', 'Numb', d, (q) => q.deals, false), four('Fees', 'Fees', d, (q) => q.fees), four('Taxes', 'Tax', d, (q) => q.taxes)]
  const listing = (d: PlatformDeal, o: PlatformProperty) => el('dpi:PropertyListing', null, address(o.country, o), o.register && el('dpi:LandRegistrationNumber', null, o.register), ...figures(d), o.kind && el('dpi:PropertyType', null, o.kind), o.kind === 'DPI910' && el('dpi:OtherPropertyType', null, o.other), o.days && el('dpi:RentedDays', null, String(o.days)))
  const tin = (s: PlatformSeller) => (s.tin ? el('dpi:TIN', { issuedBy: s.tinState }, s.tin) : el('dpi:TIN', { unknown: 'true' }))
  const residence = (s: PlatformSeller) => [...new Set([s.country, ...(s.tin ? [s.tinState] : [])])].map((code) => el('dpi:ResCountryCode', null, code))
  const identity = (s: PlatformSeller): XmlNode => s.kind === 'person'
    ? el('dpi:IndividualSeller', null, el('dpi:Standard', null, el('dpi:IndSellerID', null, ...residence(s), tin(s), s.vatId && el('dpi:VAT', null, s.vatId), el('dpi:Name', null, el('dpi:FirstName', null, s.first), el('dpi:LastName', null, s.name)), address(s.country, s, 'OECD302'),
        el('dpi:BirthInfo', null, el('dpi:BirthDate', null, s.birthDate), s.birthPlace && s.birthState && el('dpi:BirthPlace', null, el('dpi:City', null, s.birthPlace), el('dpi:CountryInfo', null, el('dpi:CountryCode', null, s.birthState)))))))
    : el('dpi:EntitySeller', null, el('dpi:Standard', null, el('dpi:EntSellerID', null, ...residence(s), tin(s), s.register && el('dpi:IN', { INType: 'BRN', issuedBy: s.country }, s.register), s.vatId && el('dpi:VAT', null, s.vatId), el('dpi:Name', null, s.name), address(s.country, s, 'OECD304')),
        s.branches.length > 0 && el('dpi:PermanentEstablishments', null, ...s.branches.map((code) => el('dpi:PermanentEstablishment', null, code)))))
  const seller = (s: PlatformSeller, indic: Indic) => {
    const listings = s.deals.filter((d) => d.property)
    const others = (['services', 'goods', 'transport'] as const).flatMap((activity) => {
      const found = s.deals.filter((d) => d.activity === activity)
      const total = found.reduce<PlatformDeal>((all, d) => ({ ...all, quarters: all.quarters.map((q, n) => ({ pay: q.pay + d.quarters[n]!.pay, deals: q.deals + d.quarters[n]!.deals, fees: q.fees + d.quarters[n]!.fees, taxes: q.taxes + d.quarters[n]!.taxes })) }), emptyDeal(activity))
      return found.length ? [el(`dpi:${tags[activity]}`, null, ...figures(total))] : []
    })
    return el('dpi:ReportableSeller', null, el('dpi:Identity', null, identity(s)), el('dpi:RelevantActivities', null, listings.length > 0 && el('dpi:ImmovableProperty', null, ...listings.map((d) => listing(d, d.property!))), ...others), spec(`s:${s.id}`, indic))
  }
  const o = next.operator === 'OECD3' ? before!.operator : p.operator
  const root = el('dpi:DPI_OECD', { version: '1.0', 'xmlns:dpi': 'urn:oecd:ties:dpi:v1', 'xmlns:iso': 'urn:oecd:ties:isodpitypes:v1', 'xmlns:stf': 'urn:oecd:ties:dpistf:v1' },
    el('dpi:MessageSpec', null, el('dpi:SendingEntityIN', null, o.taxNumber), el('dpi:TransmittingCountry', null, 'DE'), el('dpi:ReceivingCountry', null, 'DE'), el('dpi:MessageType', null, 'DPI'), el('dpi:MessageRefId', null, `DE${year}DE-${uuid()}`),
      el('dpi:MessageTypeIndic', null, next.kind === 'first' || next.kind === 'more' ? 'DPI401' : 'DPI402'), el('dpi:ReportingPeriod', null, `${year}-12-31`), el('dpi:Timestamp', null, now)),
    el('dpi:DPIBody', null,
      el('dpi:PlatformOperator', null, el('dpi:ResCountryCode', null, 'DE'), el('dpi:TIN', { issuedBy: 'DE' }, o.taxNumber), el('dpi:Name', null, o.name), ...o.names.map((name) => el('dpi:PlatformBusinessName', null, name)), address('DE', o, 'OECD304'), el('dpi:Nexus', null, o.nexus), el('dpi:AssumedReporting', null, 'false'), spec('operator', next.operator)),
      ...next.sellers.map(({ s, indic }) => seller(s, indic))))
  const gone = new Set(next.sellers.filter((x) => x.indic === 'OECD3').map((x) => x.s.id))
  const sent = new Map((before?.refs.operator ? before.sellers : []).filter((s) => !gone.has(s.id)).map((s) => [s.id, s]))
  for (const { s, indic } of next.sellers) if (indic !== 'OECD3') sent.set(s.id, s)
  return { xml: xml(root), kind: next.kind, sent: { operator: o, sellers: [...sent.values()], refs } }
}

const quarterHead = [1, 2, 3, 4].flatMap((q) => ['Vergütung', 'Geschäfte', 'Gebühren', 'Steuern'].map((t) => `${t} ${q}. Quartal`))
/** Columns of the list a platform hands over, one line for each activity and each property. */
export const sellerHead = [
  'Anbieternummer', 'Art', 'Vorname', 'Name', 'Geburtsdatum', 'Geburtsort', 'Geburtsstaat', 'Steuer-ID oder Steuernummer', 'Staat der Steuernummer', 'USt-IdNr.', 'Registernummer', 'Straße', 'PLZ', 'Ort', 'Land', 'Betriebsstätten', 'Freigestellt',
  'Tätigkeit', 'Objekt Straße', 'Objekt PLZ', 'Objekt Ort', 'Objekt Land', 'Grundbuchnummer', 'Art des Objekts', 'Vermietete Tage', ...quarterHead,
]
const words: Record<PlatformActivity, RegExp> = { property: /immobil|unterkunft|vermiet/i, services: /dienst/i, goods: /ware|verk(a|ä)uf/i, transport: /verkehr|fahrzeug/i }
const clean = (text: string) => text.toLowerCase().replace(/[^\p{L}\d]/gu, '')

/** Reads that list; lines with the same number belong to one seller. */
export function readSellers(rows: string[][]): PlatformSeller[] {
  const first = rows.findIndex((r) => r.some((c) => clean(c) === 'anbieternummer'))
  if (first < 0) throw new Error('In der Datei fehlt die Spalte „Anbieternummer“. Eine leere Liste mit allen Spalten gibt es unter „Vorlage“.')
  const head = rows[first]!.map(clean)
  const missing = ['Name', 'Tätigkeit'].filter((n) => !head.includes(clean(n)))
  if (missing.length) throw new Error(`In der Datei fehlt die Spalte „${missing[0]}“.`)
  const places = new Map(sellerHead.map((name) => [name, head.indexOf(clean(name))]))
  const out = new Map<string, PlatformSeller>()
  rows.slice(first + 1).forEach((r, i) => {
    const cell = (name: string) => (r[places.get(name) ?? -1] ?? '').trim()
    const stop = (text: string): never => { throw new Error(`Zeile ${first + i + 2}: ${text}`) }
    const land = (name: string, or: string) => { const v = cell(name).toUpperCase(); return !v ? or : /^[A-Z]{2}$/.test(v) ? v : stop(`„${cell(name)}“ ist kein Länderkürzel mit zwei Buchstaben.`) }
    const id = cell('Anbieternummer').slice(0, 40)
    if (!id) return r.some((c) => c.trim()) ? stop('Die Anbieternummer fehlt.') : undefined
    const money = (name: string) => { const v = cell(name); return v ? (readMoney(v) ?? stop(`„${v}“ ist kein Betrag.`)) : 0 }
    const count = (name: string) => { const v = cell(name).replace(/\.(?=\d{3})/g, ''); return !v ? 0 : /^\d{1,9}$/.test(v) ? Number(v) : stop(`„${v}“ ist keine Zahl.`) }
    const born = cell('Geburtsdatum')
    const country = land('Land', 'DE')
    const taxId = cell('Steuer-ID oder Steuernummer')
    const state = land('Staat der Steuernummer', country)
    const s = out.get(id) ?? out.set(id, {
      ...emptySeller(id), kind: /firma|entity|gesellschaft|rechtstr|gmbh/i.test(cell('Art')) ? 'entity' : 'person', first: cell('Vorname'), name: cell('Name'), birthDate: born ? (readAnyDate(born) ?? stop(`„${born}“ ist kein Datum.`)) : null, birthPlace: cell('Geburtsort'), birthState: land('Geburtsstaat', ''),
      tin: state === 'DE' ? taxId.replace(/[\s/.]/g, '') : taxId, tinState: state, vatId: cell('USt-IdNr.').replace(/\s/g, ''), register: cell('Registernummer'), street: cell('Straße'), zip: cell('PLZ'), city: cell('Ort'), country,
      branches: cell('Betriebsstätten').toUpperCase().split(/[\s,;/]+/).filter((c) => c in names), exempt: /staat/i.test(cell('Freigestellt')) ? 'state' : /b(ö|oe)rse/i.test(cell('Freigestellt')) ? 'listed' : '',
    }).get(id)!
    const what = cell('Tätigkeit')
    if (!what) return
    const activity = (Object.keys(words) as PlatformActivity[]).find((a) => words[a].test(what)) ?? stop(`Die Tätigkeit „${what}“ ist unbekannt. Möglich sind Waren, Dienstleistung, Verkehrsmittel und Immobilie.`)
    const kind = cell('Art des Objekts')
    const known = kind && ((Object.keys(propertyKinds) as (keyof typeof propertyKinds)[]).find((k) => clean(propertyKinds[k]) === clean(kind)) ?? 'DPI910')
    s.deals.push({
      activity, quarters: [1, 2, 3, 4].map((q) => ({ pay: money(`Vergütung ${q}. Quartal`), deals: count(`Geschäfte ${q}. Quartal`), fees: money(`Gebühren ${q}. Quartal`), taxes: money(`Steuern ${q}. Quartal`) })),
      property: activity === 'property' ? { street: cell('Objekt Straße'), zip: cell('Objekt PLZ'), city: cell('Objekt Ort'), country: land('Objekt Land', 'DE'), register: cell('Grundbuchnummer'), kind: known as PlatformProperty['kind'], other: known === 'DPI910' ? kind : '', days: Math.min(count('Vermietete Tage'), 9_999) || null } : null,
    })
  })
  if (!out.size) throw new Error('In der Datei steht kein Anbieter.')
  return [...out.values()]
}
