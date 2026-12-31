import raw from '../../../data/steuer/forms.json' with { type: 'json' }
import { annexLine } from './annexLines.ts'
import { festRow, soleRow } from './officialFest.ts'
import { fieldLine, isSheetKind } from './officialLines.ts'
import { allGroups, annexOf, groupKey, type Person, pathOf, type Reader, type Values } from './forms/types.ts'

interface OfficialField {
  id: string
  label: string
  line: string | null
  kz?: string[] | null
}
const forms = new Map((raw as unknown as { forms: { form: string; year: number; fields: OfficialField[] }[] }).forms.map((f) => [`${f.form}:${f.year}`, new Map(f.fields.map((x) => [x.id, x]))]))

interface Place {
  person: Person
  values: Values
  /** Position of the entry among those on the same annex. */
  index: number
}
type Target = string | ((p: Place) => string | null)
const who = (id: string): Target => (p) => `${id}-person-${p.person === 'A' ? 'a' : 'b'}`
const nth = (first: string, second: string, rest: string): Target => (p) => [first, second][p.index] ?? rest
const sale = (property: string, other: string): Target => (p) => (p.values.kind === 'property' ? property : other)
const care = (medical: string, nursing: string, funeral: string, other: string): Target => (p) => ({ medical, care: nursing, funeral })[String(p.values.kind ?? 'medical')] ?? other
const pension = (statutory: string, own: string): Target => (p) => (p.index > 1 || p.values.kind === 'full' ? null : `${p.values.kind === 'private' ? own : statutory}-${p.index + 1}-rente`)
const trade = (p: Place) => (p.values.kind ?? 'trade') === 'trade'
/** Assessed by the tax office of the business: lines of their own. */
const assessed = (id: string): Target => (p) => (trade(p) && p.values.assessed && p.index === 0 ? id : null)

/** Our field -> "annex:id" in forms.json. What has no counterpart there, or is asked in another unit, has no line. */
const targets: Record<string, [form: string, target: Target]> = {
  'person.firstName': ['Hauptvordruck', who('vorname')], 'person.lastName': ['Hauptvordruck', who('name')], 'person.birthDate': ['Hauptvordruck', who('geburtsdatum')], 'person.taxId': ['Hauptvordruck', who('identifikationsnummer')],
  'person.occupation': ['Hauptvordruck', who('ausgeuebter-beruf')], 'person.religion': ['Hauptvordruck', who('religion-am-31-12')], 'couple.married': ['Hauptvordruck', 'verheiratet-oder-verpartnert-seit'], 'couple.widow': ['Hauptvordruck', 'verwitwet-seit'],
  'couple.assessment': ['Hauptvordruck', (p) => (p.values.assessment === 'single' ? 'einzelveranlagung-von-ehegatten' : 'zusammenveranlagung')],
  'replacement.parental': ['Hauptvordruck', 'einkommensersatzleistungen-mit-progressionsvorbehalt'], 'replacement.unemployment': ['Hauptvordruck', 'einkommensersatzleistungen-mit-progressionsvorbehalt'], 'replacement.sick': ['Hauptvordruck', 'einkommensersatzleistungen-mit-progressionsvorbehalt'], 'replacement.other': ['Hauptvordruck', 'einkommensersatzleistungen-mit-progressionsvorbehalt'],
  'child.firstName': ['Kind', 'vorname-des-kindes'], 'child.birthDate': ['Kind', 'geburtsdatum-des-kindes'], 'child.taxId': ['Kind', 'identifikationsnummer-des-kindes'], 'child.state': ['Kind', (p) => (p.values.state && p.values.state !== 'DE' ? 'wohnsitz-im-ausland-von' : null)], 'child.childcare': ['Kind', 'kinderbetreuungskosten-der-eltern'], 'child.schoolFees': ['Kind', 'schulgeld-der-eltern'], 'child.training': ['Kind', 'auswaertige-unterbringung'],
  'child.alone': ['Kind', 'gemeinsame-wohnung-mit-dem-kind'], 'child.degree': ['Kind', 'grad-der-behinderung'], 'child.helpless': ['Kind', 'merkzeichen-bl-tbl-h-oder-pflegegrad-4-5'],

  'job.gross': ['N', nth('bruttoarbeitslohn-steuerklasse-1-bis-5', 'bruttoarbeitslohn-steuerklasse-6', 'bruttoarbeitslohn-steuerklasse-6')], 'job.wageTax': ['N', nth('lohnsteuer-steuerklasse-1-bis-5', 'lohnsteuer-steuerklasse-6', 'lohnsteuer-steuerklasse-6')],
  'job.soli': ['N', nth('solidaritaetszuschlag-steuerklasse-1-bis-5', 'solidaritaetszuschlag-steuerklasse-6', 'solidaritaetszuschlag-steuerklasse-6')], 'job.church': ['N', nth('kirchensteuer-des-arbeitnehmers-steuerklasse-1-bis-5', 'kirchensteuer-des-arbeitnehmers-steuerklasse-6', 'kirchensteuer-des-arbeitnehmers-steuerklasse-6')],
  'job.extraordinary': ['N', 'arbeitslohn-fuer-mehrere-jahre-und-entschaedigungen'], 'job.benefits': ['N', 'kurzarbeitergeld-mutterschaftsgeldzuschuss-und-aehnliche-leistungen'], 'job.travelFree': ['N', 'steuerfreie-arbeitgeberleistungen-fuer-fahrten'],
  'job.pensionEmployer': ['Vorsorge', 'arbeitgeberanteil-rentenversicherung'], 'job.pensionOwn': ['Vorsorge', 'arbeitnehmeranteil-rentenversicherung'], 'job.health': ['Vorsorge', 'krankenversicherung-laut-lohnsteuerbescheinigung'], 'job.care': ['Vorsorge', 'pflegeversicherung-laut-lohnsteuerbescheinigung'], 'job.unemployment': ['Vorsorge', 'arbeitslosenversicherung-laut-lohnsteuerbescheinigung'],
  'commute.place': ['N', 'anschrift-der-taetigkeitsstaette'], 'commute.days': ['N', 'aufgesucht-an-tagen'], 'commute.km': ['N', 'einfache-entfernung-in-kilometern'], 'commute.car': ['N', 'davon-mit-eigenem-oder-ueberlassenem-pkw'], 'commute.tickets': ['N', 'aufwendungen-fuer-oeffentliche-verkehrsmittel'],
  'costs.homeOffice': ['N', 'tage-mit-tagespauschale-anderer-arbeitsplatz-vorhanden'], 'costs.room': ['N', 'haeusliches-arbeitszimmer'], 'costs.tools': ['N', 'arbeitsmittel'], 'costs.training': ['N', 'fortbildungskosten'], 'costs.travel': ['N', 'summe-der-reisekosten'], 'costs.union': ['N', 'beitraege-zu-berufsverbaenden'], 'costs.other': ['N', 'summe-der-weiteren-werbungskosten'], 'costs.refunded': ['N', 'vom-arbeitgeber-steuerfrei-ersetzte-reisekosten'],
  'civil.amount': ['N', 'steuerbeguenstigte-versorgungsbezuege'], 'civil.startYear': ['N', 'kalenderjahr-des-versorgungsbeginns'], 'civil.base': ['N', 'bemessungsgrundlage-fuer-den-versorgungsfreibetrag'],

  'pension.amount': ['R', pension('rentenbetrag', 'private-rente-betrag')], 'pension.start': ['R', pension('beginn', 'private-rente-beginn')], 'pension.adjusted': ['R', pension('rentenanpassungsbetrag', 'private-rente-betrag')], 'pensionCosts.costs': ['R', 'werbungskosten-zu-laufenden-renten'],
  'insurance.fund': ['Vorsorge', 'landwirtschaftliche-alterskasse-und-versorgungswerke'], 'insurance.basic': ['Vorsorge', 'zertifizierte-basisrentenvertraege'], 'insurance.health': ['Vorsorge', (p) => (p.values.sickPay ? 'krankenversicherung-ohne-zeile-11' : 'private-krankenversicherung-basisabsicherung')], 'insurance.sickPay': ['Vorsorge', 'davon-mit-anspruch-auf-krankengeld'],
  'insurance.care': ['Vorsorge', (p) => (p.values.sickPay ? 'pflegeversicherung-ohne-zeile-13' : 'pflege-pflichtversicherung')], 'insurance.extra': ['Vorsorge', 'private-beitraege-ueber-die-basisabsicherung-hinaus'], 'insurance.liability': ['Vorsorge', 'unfall-haftpflicht-und-risikoversicherungen'],

  'business.office': ['G', assessed('finanzamt-der-gesonderten-feststellung')], 'business.taxNumber': ['G', assessed('steuernummer-der-gesonderten-feststellung')],
  'business.name': ['G', (p) => (p.values.assessed ? (assessed('gewerbe-laut-gesonderter-feststellung') as (p: Place) => string | null)(p) : trade(p) ? (['bezeichnung-des-gewerbes-1-betrieb', 'bezeichnung-des-gewerbes-2-betrieb'][p.index] ?? 'weitere-betriebe') : null)], 'business.profit': ['G', (p) => (p.values.assessed ? (assessed('gewinn-laut-gesonderter-feststellung') as (p: Place) => string | null)(p) : trade(p) ? (['gewinn-1-betrieb', 'gewinn-2-betrieb'][p.index] ?? 'gewinn-weitere-betriebe') : null)],
  'business.base': ['G', nth('gewerbesteuer-messbetrag-1-betrieb-oder-anteil', 'gewerbesteuer-messbetrag-2-betrieb-oder-anteil', 'gewerbesteuer-messbetraege-weitere')], 'business.paid': ['G', nth('tatsaechlich-zu-zahlende-gewerbesteuer-1-betrieb-oder-anteil', 'tatsaechlich-zu-zahlende-gewerbesteuer-2-betrieb-oder-anteil', 'tatsaechlich-zu-zahlende-gewerbesteuer-weitere')],
  'business.saleGain': ['G', (p) => (p.values.saleAllowance ? 'veraeusserungsgewinn-vor-freibetrag-nach-16-abs-4-estg' : 'veraeusserungsgewinn-ohne-freibetrag')],
  'partnership.name': ['G', (p) => (trade(p) ? (['gesellschaft-1-beteiligung', 'gesellschaft-2-beteiligung', 'gesellschaft-3-beteiligung'][p.index] ?? null) : null)], 'partnership.taxNumber': ['G', (p) => (trade(p) ? (['steuernummer-1-beteiligung', 'steuernummer-2-beteiligung'][p.index] ?? null) : null)],
  'partnership.profit': ['G', (p) => (trade(p) ? (p.index < 5 ? `gewinn-${p.index + 1}-beteiligung` : 'gewinn-weitere-beteiligungen') : null)], 'partnership.base': ['G', nth('gewerbesteuer-messbetrag-1-betrieb-oder-anteil', 'gewerbesteuer-messbetrag-2-betrieb-oder-anteil', 'gewerbesteuer-messbetraege-weitere')],
  'partnership.paid': ['G', nth('tatsaechlich-zu-zahlende-gewerbesteuer-1-betrieb-oder-anteil', 'tatsaechlich-zu-zahlende-gewerbesteuer-2-betrieb-oder-anteil', 'tatsaechlich-zu-zahlende-gewerbesteuer-weitere')],
  'shares17.company': ['G', 'kapitalgesellschaft'], 'shares17.gain': ['G', 'gewinn-oder-verlust-vor-teileinkuenfteverfahren'], 'shares17.share': ['G', 'veraeusserter-anteil-am-kapital'],

  'rental.address': ['V', 'strasse-und-hausnummer'], 'rental.owner': ['V', (p) => (p.values.owner === 'B' ? 'zurechnung-person-b' : 'zurechnung-person-a')], 'rental.area': ['V', 'gesamtwohnflaeche-in-m2'], 'rental.rent': ['V', 'mieteinnahmen-fuer-wohnungen'], 'rental.side': ['V', 'umgelegte-nebenkosten-zu-wohnungen-und-anderen-raeumen'],
  'rental.otherIncome': ['V', 'garagen-werbeflaechen-und-grund-und-boden'], 'rental.bought': ['V', 'kaufvertrag-vom'], 'rental.built': ['V', 'fertig-gestellt-am'], 'rental.method': ['V', 'art-der-gebaeude-afa'], 'rental.rate': ['V', 'afa-satz-gebaeude'], 'rental.depreciation': ['V', 'afa-fuer-gebaeude'],
  'rental.interest': ['V', 'schuldzinsen'], 'rental.repairs': ['V', 'sofort-abzuziehende-erhaltungsaufwendungen-direkt-zugeordnet'], 'rental.repairsBefore': ['V', 'anteil-aus-dem-vorjahr'], 'rental.propertyTax': ['V', 'umgelegte-kosten'], 'rental.insurance': ['V', 'umgelegte-kosten'], 'rental.management': ['V', 'nicht-umgelegte-kosten'], 'rental.otherCosts': ['V', 'sonstige-kosten'],

  'bank.income': ['KAP', 'kapitalertraege-laut-steuerbescheinigung'], 'bank.stocks': ['KAP', 'gewinne-aus-aktienveraeusserungen'], 'bank.lossOther': ['KAP', 'nicht-ausgeglichene-verluste-ohne-aktien'], 'bank.lossStocks': ['KAP', 'nicht-ausgeglichene-verluste-aus-aktien'], 'bank.allowance': ['KAP', 'sparer-pauschbetrag-fuer-erklaerte-ertraege'],
  'bank.tax': ['KAP', 'kapitalertragsteuer'], 'bank.soli': ['KAP', 'solidaritaetszuschlag'], 'bank.church': ['KAP', 'kirchensteuer-zur-kapitalertragsteuer'], 'bank.foreign': ['KAP', 'noch-nicht-angerechnete-auslaendische-steuern'],
  'capital.foreign': ['KAP', 'auslaendische-kapitalertraege'], 'capital.refundInterest': ['KAP', 'erstattungszinsen-des-finanzamts'], 'capital.related': ['KAP', 'laufende-einkuenfte-aus-kapitalforderungen-und-stiller-gesellschaft'],

  'sale.object': ['SO', sale('grundstueck-oder-recht', 'art-des-wirtschaftsguts')], 'sale.bought': ['SO', sale('anschaffung-des-grundstuecks', 'anschaffung-des-wirtschaftsguts')], 'sale.sold': ['SO', sale('veraeusserung-des-grundstuecks', 'veraeusserung-des-wirtschaftsguts')], 'sale.price': ['SO', sale('veraeusserungspreis-des-grundstuecks', 'veraeusserungspreis-des-wirtschaftsguts')],
  'sale.cost': ['SO', sale('anschaffungs-oder-herstellungskosten-des-grundstuecks', 'anschaffungskosten-des-wirtschaftsguts')], 'sale.expenses': ['SO', sale('werbungskosten-der-grundstuecksveraeusserung', 'werbungskosten-der-veraeusserung')],
  'other.maintenance': ['SO', 'unterhaltsleistungen-laut-anlage-u'], 'other.services': ['SO', 'summe-der-einnahmen-aus-leistungen'], 'other.servicesCosts': ['SO', 'werbungskosten-zu-leistungen'],

  'special.churchPaid': ['Sonderausgaben', 'gezahlte-kirchensteuer'], 'special.churchRefund': ['Sonderausgaben', 'erstattete-kirchensteuer'], 'special.party': ['Sonderausgaben', 'politische-parteien-laut-bestaetigungen'], 'special.exSpouse': ['Sonderausgaben', 'unterhalt-laut-anlage-u'], 'special.exSpouseInsurance': ['Sonderausgaben', 'darin-basis-kranken-und-pflegeversicherung'], 'special.other': ['Sonderausgaben', 'ausgleichszahlungen'],
  'donation.amount': ['Sonderausgaben', 'spenden-im-inland-laut-bestaetigungen'], 'education.amount': ['Sonderausgaben', who('aufwendungen-fuer-die-berufsausbildung')],
  'burden.what': ['AgB', care('art-der-krankheitskosten', 'art-der-pflegekosten', 'art-der-bestattungskosten', 'art-der-sonstigen-belastungen')], 'burden.amount': ['AgB', care('krankheitskosten', 'pflegekosten', 'bestattungskosten', 'sonstige-aussergewoehnliche-belastungen')], 'burden.refunded': ['AgB', care('erstattungen-zu-krankheitskosten', 'haushaltsersparnis-und-erstattungen-zu-pflegekosten', 'erstattungen-zu-bestattungskosten', 'erstattungen-zu-sonstigen-belastungen')],
  'disability.degree': ['AgB', who('grad-der-behinderung')], 'disability.helpless': ['AgB', who('merkzeichen-bl-tbl-h-oder-pflegegrad-4-5')], 'disability.travel': ['AgB', (p) => (p.values.travel === '2' ? 'merkzeichen-ag-bl-tbl-h-oder-pflegegrad-4-5' : 'grad-80-oder-70-mit-merkzeichen-g')], 'disability.survivor': ['AgB', 'hinterbliebenen-pauschbetrag'], 'careFor.name': ['AgB', 'pflegebeduerftige-person'], 'careFor.level': ['AgB', 'pflegegrad'],
  'household.what': ['Haushaltsnah', (p) => ({ minijob: 'art-der-taetigkeit-im-minijob', services: 'art-der-haushaltsnahen-dienstleistung' })[String(p.values.kind)] ?? `art-der-handwerkerleistung-${Math.min(3, p.index + 1)}-rechnung`], 'household.labour': ['Haushaltsnah', (p) => ({ minijob: 'aufwendungen-fuer-minijobs-im-haushalt', services: 'aufwendungen-fuer-haushaltsnahe-dienstleistungen' })[String(p.values.kind)] ?? 'summe-der-lohnanteile-maschinen-und-fahrtkosten'],
  'household.total': ['Haushaltsnah', (p) => (p.values.kind === 'minijob' || p.values.kind === 'services' ? null : `rechnungsbetrag-${Math.min(3, p.index + 1)}-rechnung`)], 'energy.cost': ['Energetisch', 'summe-der-energetischen-massnahmen'], 'energy.consultant': ['Energetisch', 'energieberater'],
}
/** Fields that moved to another line in 2026: union dues have their own, disability is reported electronically. */
const changed: Record<string, Record<number, Target>> = { 'costs.union': { 2026: 'gewerkschaftsbeitraege' } }

export interface LineRef {
  line: string
  kz: string | null
  /** Annex, where it depends on the year or the kind of income. */
  form?: string
}
/** Line and Kennzahl of the official form for every field of a return, by path. Only for years whose form is known. */
export function linesOf(reader: Reader, year: number): Record<string, LineRef> {
  const refs: Record<string, LineRef> = {}
  for (const group of allGroups(reader.form)) {
    for (const person of group.perPerson ? (['A', 'B'] as const) : ([null] as const)) {
      const seen = new Map<string, number>()
      const entries = reader.list(group.id, person ?? undefined)
      for (const entry of entries) {
        // What counts here is the value in use, typed in or from the books.
        const values = Object.fromEntries(group.fields.flatMap((f) => (entry.has(f.id) ? [[f.id, entry.value(f.id)] as const] : [])))
        // Entries of one kind are counted among themselves: the second freelance job is not the second trade.
        const kind = `${String(values.kind ?? '')}${values.assessed ? ' assessed' : ''}`
        const index = seen.get(kind) ?? 0
        seen.set(kind, index + 1)
        for (const field of group.fields) {
          if (field.line) {
            const line = typeof field.line === 'function' ? field.line(values) : typeof field.line === 'string' ? field.line : field.line[person === 'B' ? 1 : 0]
            refs[pathOf(groupKey(group, person), entry.id, field.id)] = { line, kz: null }
            continue
          }
          const sheet = reader.form.sheet ?? reader.form.kind
          if (isSheetKind(sheet)) {
            const own = fieldLine(sheet, year, `${group.id}.${field.id}`, sheet === 'fest' ? festRow(reader, group.id, field.id, values) : sheet === 'sole' ? soleRow(reader, group.id, field.id) : undefined)
            if (own) refs[pathOf(groupKey(group, person), entry.id, field.id)] = own
            continue
          }
          // Applications borrow groups of the income tax return, not its lines.
          if (reader.form.kind === 'other') continue
          const name = `${group.id}.${field.id}`
          const own = annexLine(name, { person: person ?? 'A', values, index, year }, 'ESt1C' in reader.form.forms)
          if (own !== undefined) {
            if (own) refs[pathOf(groupKey(group, person), entry.id, field.id)] = own
            continue
          }
          const [form, target] = targets[name] ?? []
          if (!form || !target) continue
          const use = changed[name]?.[year] ?? target
          const id = typeof use === 'string' ? use : use({ person: person ?? 'A', values, index })
          // Freelancers and rental partnerships stand on their own annexes.
          const place = id === null && group.formOf ? freelance(group.id, field.id, annexOf(group, field, values), index, Boolean(values.assessed)) : id ? ([form, id] as const) : null
          const official = place && forms.get(`${place[0]}:${year}`)?.get(place[1])
          if (official?.line) refs[pathOf(groupKey(group, person), entry.id, field.id)] = { line: official.line, kz: official.kz?.[person === 'B' ? 1 : 0] ?? official.kz?.[0] ?? null }
        }
      }
    }
  }
  return refs
}

const assessedFree: Record<string, string> = { name: 'taetigkeit-laut-gesonderter-feststellung', profit: 'gewinn-laut-gesonderter-feststellung', office: 'finanzamt-der-gesonderten-feststellung', taxNumber: 'steuernummer-der-gesonderten-feststellung' }
function freelance(group: string, field: string, annex: string, index: number, alone: boolean): readonly [string, string] | null {
  if (annex !== 'S') return null
  if (group === 'business' && alone) return assessedFree[field] && !index ? ['S', assessedFree[field]] : null
  if (group === 'business') return field === 'profit' ? ['S', index ? 'gewinn-aus-weiterer-freiberuflicher-taetigkeit' : 'gewinn-aus-freiberuflicher-taetigkeit'] : field === 'name' ? ['S', index ? 'weitere-taetigkeit' : 'berufsbezeichnung'] : null
  return field === 'profit' ? ['S', index ? 'gewinn-aus-weiteren-beteiligungen' : 'gewinn-aus-beteiligung'] : field === 'name' ? ['S', 'bezeichnung-der-gesellschaft'] : field === 'taxNumber' ? ['S', 'steuernummer-der-gesellschaft'] : null
}
/** For the test: every target exists in the official list of at least one year. */
export const officialTargets = () => ({ targets, forms })
