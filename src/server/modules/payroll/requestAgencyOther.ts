import { formatDate, type IsoDate, today } from '../../../core/dates.ts'
import { isLong, monthsBack } from '../../../core/payroll/agencyPay.ts'
import { isoCountry } from '../../../core/payroll/agencyRecord.ts'
import type { EmployeeRecord } from '../../../core/payroll/record.ts'
import type { XmlFields } from '../../../core/payroll/xmlSchema.ts'
import { absencesOf, changesOf, gapTable, hoursOn, table, workplace } from './agencyParts.ts'
import { decimals, hundredths } from './requestAmounts.ts'
import type { Part, SheetInput } from './requestParts.ts'

/** Certificates that say how long and how somebody was insured, without pay (Verfahrensbeschreibung BEA, section 4). */

/** Absences of more than a month and the insurance, both `months` back from the day. `over`: the job ended with it; otherwise what goes on beyond the day has no end yet. */
function insured(i: SheetInput, e: EmployeeRecord, day: IsoDate, months: number, over: boolean): { absences: XmlFields[]; keys: XmlFields; part: Pick<Part, 'tables' | 'gaps' | 'fields'> } {
  const from = monthsBack(day, months)
  const gaps = absencesOf(i, e, null, over ? day : null).filter((g) => g.start <= day && isLong(g) && (g.end ?? day) >= from).map((g) => (g.end && g.end > day ? { ...g, end: null } : g))
  const [first, ...rest] = changesOf(i, e.start, day, (r) => ({ Beitragsgruppenschluessel: r.contributionGroup, Personengruppenschluessel: r.personGroup }))
  // An older change counts too when it held at the beginning of this time.
  const later = rest.filter((x, n) => x.from >= from || (rest[n + 1]?.from ?? '9999-12-31') > from)
  const address = Boolean(e.street && e.city && (e.zip || e.country !== 'DE'))
  return {
    absences: gaps.map((g) => ({ Beginn_Fehlzeit: g.start, Art_der_Fehlzeit: g.kind, Ende_Fehlzeit: g.end })),
    keys: { Sozialversicherungsschluessel: first!.value, Sozialversicherungsschluessel_Aenderung: later.map((x) => ({ Aenderung_Beginn: x.from, ...x.value })) },
    part: {
      fields: [['Personengruppe und Beitragsgruppe zu Beginn', `${first!.value.Personengruppenschluessel}, ${first!.value.Beitragsgruppenschluessel}`]],
      tables: [...gapTable(gaps, 'Fehlzeiten von mehr als einem Monat'), ...table('Geänderte Personengruppe oder Beitragsgruppe', ['Ab', 'Personengruppe', 'Beitragsgruppe'], later.map((x) => [formatDate(x.from), x.value.Personengruppenschluessel, x.value.Beitragsgruppenschluessel]))],
      gaps: [...(e.svNumber ? [] : ['Versicherungsnummer']), ...(address ? [] : ['Anschrift'])],
    },
  }
}

export function partialBenefit(i: SheetInput): Part {
  const day = i.start
  const e = i.person.recordOn(day)
  const end = i.answers.endKnown ? String(i.answers.endKnown) : e.end
  const goesOn = !end || end >= day
  const { absences, keys, part } = insured(i, e, day, 24, false)
  const place = workplace(i, e)
  const hours = hoursOn(e, day).hours
  return {
    until: 'Sobald der Mitarbeiter oder die Agentur für Arbeit sie verlangt',
    fields: [
      ['Beginn des Arbeitsverhältnisses', formatDate(e.start)], ['Das Arbeitsverhältnis besteht weiter', goesOn ? 'Ja' : 'Nein'], ['Wochenstunden', goesOn && decimals(hours)], ['Ende steht fest', end ? formatDate(end) : 'Nein'],
      ['Geschäftsführer oder am Unternehmen beteiligt', i.answers.manager === true ? 'Ja' : 'Nein'], place.field, ...part.fields,
    ],
    tables: part.tables ?? [], gaps: [...(part.gaps ?? []), ...place.gaps],
    xml: { Teilarbeitslosengeld: {
      Arbeitsverhaeltnis_Beginn: e.start,
      Beschaeftigungsangaben: {
        Fortdauerndes_Beschaeftigungsverhaeltnis: {
          Weiterbeschaeftigung: goesOn, Woechentliche_Stundenzahl: goesOn ? hundredths(hours) / 100 : null, Vorhersehbares_Beschaeftigungsende: Boolean(end), Datum_Vorhersehbares_Beschaeftigungsende: end, Teil_der_Geschaeftsfuehrung: i.answers.manager === true,
        },
        Abweichender_Beschaeftigungsort: place.at && { Laenderkennzeichen: isoCountry(place.at.country), PLZ: place.at.zip, Ort: place.at.city },
        Fehlzeiten: absences,
      },
      Sozialversicherungsdaten: keys,
    } },
  }
}

export function voluntaryInsurance(i: SheetInput): Part {
  const end = i.start
  const e = i.person.recordOn(end)
  const { absences, keys, part } = insured(i, e, end, 30, true)
  return {
    until: 'Sobald sie nach dem Ende der Beschäftigung verlangt wird',
    fields: [['Beginn des Arbeitsverhältnisses', formatDate(e.start)], ['Ende des Arbeitsverhältnisses', formatDate(end)], ...part.fields],
    tables: part.tables ?? [], gaps: [...(part.gaps ?? []), ...(end < today() ? [] : [`Erst nach dem ${formatDate(end)}: Die Beschäftigung muss beendet sein`])],
    xml: { Versicherungspflichtverhaeltnis_auf_Antrag: { Arbeitsverhaeltnis_Beginn: e.start, Arbeitsverhaeltnis_Ende: end, Beschaeftigungsangaben: { Fehlzeiten: absences }, Sozialversicherungsdaten: keys } },
  }
}
