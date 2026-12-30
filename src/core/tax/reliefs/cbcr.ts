import { year, type IsoDate } from '../../dates.ts'
import type { Cents } from '../../money.ts'
import { el, xml, type XmlNode } from '../../xml.ts'
import { badText, isBzNumber, wholeEuro } from './xmlRules.ts'

/** Codes of the OECD schema CbcXML 2.0. */
export const activities = {
  CBC501: 'Forschung und Entwicklung', CBC502: 'Besitz oder Verwaltung geistigen Eigentums', CBC503: 'Einkauf oder Beschaffung', CBC504: 'Herstellung oder Produktion', CBC505: 'Verkauf, Marketing oder Vertrieb', CBC506: 'Verwaltung, Leitung oder Unterstützung',
  CBC507: 'Dienstleistungen für fremde Dritte', CBC508: 'Interne Konzernfinanzierung', CBC509: 'Regulierte Finanzdienstleistungen', CBC510: 'Versicherung', CBC511: 'Besitz von Anteilen', CBC512: 'Ruhende Tätigkeit', CBC513: 'Sonstige',
} as const
export type Activity = keyof typeof activities
export const reportingRoles = { CBC701: 'Oberste Muttergesellschaft', CBC702: 'Beauftragte Gesellschaft', CBC703: 'Inländische Gesellschaft, Bericht wird ausgetauscht', CBC704: 'Inländische Gesellschaft mit unvollständigen Angaben' } as const
export const entityRoles = { none: 'keine von beiden', parent: 'Oberste Muttergesellschaft', reporting: 'Berichtende Gesellschaft', both: 'Beides' } as const
const roleCodes = { none: null, parent: 'CBC801', reporting: 'CBC802', both: 'CBC803' } as const

export interface CbcrEntity {
  id: string
  name: string
  /** Empty: NOTIN. */
  tin: string
  street: string
  zip: string
  city: string
  /** Founded under the law of another state, empty: the state it is reported in. */
  incorporated: string
  role: keyof typeof entityRoles
  activities: Activity[]
  other: string
}
export interface CbcrCountry {
  id: string
  country: string
  unrelated: Cents
  related: Cents
  profit: Cents
  taxPaid: Cents
  taxAccrued: Cents
  capital: Cents
  earnings: Cents
  employees: number
  assets: Cents
  entities: CbcrEntity[]
}
export interface Cbcr {
  start: IsoDate
  end: IsoDate
  /** Number of the account at the BZSt. */
  bzNumber: string
  group: string
  /** Who uploads the file. */
  sender: string
  entity: { name: string; taxNumber: string; street: string; zip: string; city: string }
  role: keyof typeof reportingRoles
  countries: CbcrCountry[]
  /** Explanations, for example of the data used. */
  info: string
}
export const emptyEntity = (id: string): CbcrEntity => ({ id, name: '', tin: '', street: '', zip: '', city: '', incorporated: '', role: 'none', activities: [], other: '' })
export const emptyCountry = (id: string, country: string): CbcrCountry => ({ id, country, unrelated: 0, related: 0, profit: 0, taxPaid: 0, taxAccrued: 0, capital: 0, earnings: 0, employees: 0, assets: 0, entities: [] })
export const emptyCbcr = (start: IsoDate, end: IsoDate): Cbcr => ({ start, end, bzNumber: '', group: '', sender: '', entity: { name: '', taxNumber: '', street: '', zip: '', city: '' }, role: 'CBC701', countries: [], info: '' })

export function cbcrProblems(r: Cbcr): string[] {
  const out: string[] = []
  if (!isBzNumber(r.bzNumber)) out.push('BZSt-Nummer der übermittelnden Stelle: zwei Buchstaben und neun Ziffern')
  if (!r.group) out.push('Name des Konzerns')
  if (!r.sender) out.push('Name der übermittelnden Stelle')
  if (!r.entity.name) out.push('Name der berichtenden Gesellschaft')
  if (!/^\d{12}$/.test(r.entity.taxNumber)) out.push('Steuernummer der berichtenden Gesellschaft im Bundesschema mit 12 Ziffern')
  if (!r.entity.city) out.push('Ort der berichtenden Gesellschaft')
  if (!r.countries.length) out.push('Es ist noch kein Land eingetragen')
  const codes = r.countries.map((c) => c.country)
  if (new Set(codes).size < codes.length) out.push('Ein Land kommt zweimal vor')
  for (const c of r.countries) {
    if (!/^[A-Z][A-Z0-9]$/.test(c.country)) out.push('Ein Land hat kein Kürzel')
    if (!c.entities.length) out.push(`${c.country}: mindestens eine Gesellschaft`)
    for (const e of c.entities) {
      if (!e.name) out.push(`${c.country}: Name einer Gesellschaft`)
      if (!e.activities.length) out.push(`${e.name || c.country}: wichtigste Tätigkeit`)
      if (e.activities.includes('CBC513') && !e.other) out.push(`${e.name || c.country}: Erläuterung zur sonstigen Tätigkeit`)
    }
  }
  return [...out, ...badText([r.group, r.sender, r.info, r.entity.name, r.entity.street, r.entity.city, ...r.countries.flatMap((c) => c.entities.flatMap((e) => [e.name, e.street, e.city, e.other, e.tin]))])]
}

/** What was sent last: the report and the numbers of its parts by country id, `entity` and `info`. */
export interface CbcrSent {
  report: Cbcr
  refs: Record<string, string>
}
const NS = 'http://itzbund.de/ozg/bzst/post/dip/v2/cbcr/v2'
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const party = (r: Cbcr) => ({ entity: r.entity, group: r.group, role: r.role, start: r.start, end: r.end })

/** File for the upload of the BZSt portal: header and CbC-XML 2.0 (handbook 1.7 no. 2.3.2). `seq` counts the files of a year; `before` makes it a correction of what changed (no. 2.2.5). */
export function cbcrFile(r: Cbcr, seq: number, now: string, before: CbcrSent | null): { xml: string; sent: CbcrSent } {
  const message = `DE${year(r.end)}-${r.bzNumber}-${seq}`
  const refs: Record<string, string> = {}
  let count = 0
  const spec = (key: string, indic: 'OECD0' | 'OECD1' | 'OECD2' | 'OECD3') => {
    const old = before?.refs[key]
    const ref = indic === 'OECD0' ? old! : `${message}.${++count}`
    if (indic !== 'OECD3') refs[key] = ref
    return el('DocSpec', null, el('stf:DocTypeIndic', null, indic), el('stf:DocRefId', null, ref), (indic === 'OECD2' || indic === 'OECD3') && el('stf:CorrDocRefId', null, old))
  }
  const address = (country: string, a: { street: string; zip: string; city: string }) => (a.city ? el('Address', { legalAddressType: 'OECD303' }, el('CountryCode', null, country), el('AddressFix', null, a.street && el('Street', null, a.street), a.zip && el('PostCode', null, a.zip), el('City', null, a.city))) : null)
  const money = (tag: string, cents: Cents) => el(tag, { currCode: 'EUR' }, String(wholeEuro(cents)))
  const country = (c: CbcrCountry, indic: 'OECD1' | 'OECD2' | 'OECD3') => el('CbcReports', null, spec(c.id, indic), el('ResCountryCode', null, c.country),
    el('Summary', null, el('Revenues', null, money('Unrelated', c.unrelated), money('Related', c.related), money('Total', c.unrelated + c.related)), money('ProfitOrLoss', c.profit), money('TaxPaid', c.taxPaid), money('TaxAccrued', c.taxAccrued), money('Capital', c.capital), money('Earnings', c.earnings),
      el('NbEmployees', null, String(Math.round(c.employees))), money('Assets', c.assets)),
    ...c.entities.map((e) => el('ConstEntities', null,
      el('ConstEntity', null, el('ResCountryCode', null, c.country), e.tin ? el('TIN', { issuedBy: c.country }, e.tin) : el('TIN', null, 'NOTIN'), el('Name', null, e.name), address(c.country, e)),
      roleCodes[e.role] && el('Role', null, roleCodes[e.role]), el('IncorpCountryCode', null, e.incorporated || c.country), ...e.activities.map((a) => el('BizActivities', null, a)), e.other && el('OtherEntityInfo', null, e.other))))

  const head = spec('entity', !before ? 'OECD1' : same(party(before.report), party(r)) ? 'OECD0' : 'OECD2')
  const reports: XmlNode[] = []
  for (const c of r.countries) {
    const old = before?.report.countries.find((x) => x.id === c.id)
    if (old && same(old, c)) refs[c.id] = before!.refs[c.id]!
    else reports.push(country(c, old ? 'OECD2' : 'OECD1'))
  }
  for (const old of before?.report.countries ?? []) if (!r.countries.some((c) => c.id === old.id)) reports.push(country(old, 'OECD3'))
  const info = (text: string, indic: 'OECD1' | 'OECD2' | 'OECD3') => el('AdditionalInfo', null, spec('info', indic), el('OtherInfo', { language: 'DE' }, text))
  const was = before?.report.info ?? ''
  const more = r.info === was ? null : !was ? info(r.info, 'OECD1') : r.info ? info(r.info, 'OECD2') : info(was, 'OECD3')
  if (before && r.info && r.info === was) refs.info = before.refs.info!
  if (before && !reports.length && !more && same(party(before.report), party(r))) throw new Error('Seit der letzten Datei hat sich nichts geändert.')

  const body = el('CBC_OECD', { xmlns: 'urn:oecd:ties:cbc:v2', 'xmlns:stf': 'urn:oecd:ties:cbcstf:v5', version: '2.0' },
    el('MessageSpec', null, el('SendingEntityIN', null, r.entity.taxNumber), el('TransmittingCountry', null, 'DE'), el('ReceivingCountry', null, 'DE'), el('MessageType', null, 'CBC'), el('Language', null, 'DE'),
      el('MessageRefId', null, message), el('MessageTypeIndic', null, before ? 'CBC402' : 'CBC401'), el('ReportingPeriod', null, r.end), el('Timestamp', null, now)),
    el('CbcBody', null,
      el('ReportingEntity', null, el('Entity', null, el('ResCountryCode', null, 'DE'), el('TIN', { issuedBy: 'DE' }, r.entity.taxNumber), el('Name', null, r.entity.name), address('DE', r.entity)),
        el('NameMNEGroup', null, r.group), el('ReportingRole', null, r.role), el('ReportingPeriod', null, el('StartDate', null, r.start), el('EndDate', null, r.end)), head),
      ...reports, more))
  const root = el('dip_cbc:Cbc_Dip_Type', { 'xmlns:dip_cbc': NS }, el('CbcHeader', null, el('BZNummer', null, r.bzNumber), el('NameMNU', null, r.entity.name), el('NamePostNutzer', null, r.sender)), el('CbcData', null, body))
  return { xml: xml(root), sent: { report: r, refs } }
}
