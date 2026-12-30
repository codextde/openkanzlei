import { addDays, formatDate, weekday } from '../../../core/dates.ts'
import { formatEuro as euro } from '../../../core/money.ts'
import { payers } from '../../../core/payroll/requestKinds.ts'
import { monthOf } from './requestAmounts.ts'
import { noInsurer, real } from './requestBenefits.ts'
import type { Part, SheetInput } from './requestParts.ts'

/** Short messages of the EEL procedure around a benefit: 42, 51, 73 and 99 (Verfahrensbeschreibung EEL 3.7, 3.9, 3.14 and 3.1.18). */
const payerOf = (i: SheetInput) => payers[i.answers.payer as keyof typeof payers] ?? null
const unpaid = (i: SheetInput) => i.absences.find((x) => x.start <= i.start && x.end >= i.start)
const nobody = (i: SheetInput) => (i.answers.payer === 'insurer' ? noInsurer(i.person.record(monthOf(i.start)), false) : '')

export const benefitEnd = (i: SheetInput): Part => ({
  until: 'Wenn die Kasse das Ende nicht gemeldet hat', fields: [['Empfänger', payerOf(i)], ['Beginn der Leistung', formatDate(i.start)]], record: { DBEE: [{ 'eel-abag': i.start }], rueckmeldung: 'N' },
  gaps: real([nobody(i), !unpaid(i) && 'Fehlzeit an diesem Tag']), warnings: ['Die Kassen melden das Ende von selbst, sobald die letzte Zahlung hinaus ist. Bitte nur fragen, wenn nichts gekommen ist.'],
})

export const changeover = (i: SheetInput): Part => ({
  until: 'Nach der Übernahme in dieses Programm', fields: [['Empfänger', payerOf(i)], ['Leistung seit', formatDate(i.start)]], record: { rueckmeldung: 'N' },
  gaps: real([nobody(i), !unpaid(i) && 'Fehlzeit an diesem Tag, die noch läuft']), warnings: ['Nur für Leistungen, die das frühere Programm gemeldet hat und die noch laufen. Offene Anfragen zu Vorerkrankungen (41) und zum Ende (42) bitte neu stellen.'],
})

/** Contributable pay beside the benefit for a month that is full of it. */
export function contributable(i: SheetInput): Part {
  const month = monthOf(i.start)
  const slip = i.person.known.get(month)?.slip
  const found = slip?.replacement
  const typed = (key: string) => (i.answers[key] === null || i.answers[key] === undefined ? null : Number(i.answers[key]))
  const gross = typed('gross') ?? (found?.days ? Math.round((found.charged * 30) / Math.min(30, found.days)) : 0)
  // The last month with full pay says which part the contributions take.
  const usual = [...i.person.known.values()].map((k) => k.slip).filter((s) => s.month < month && s.sv.regular > 0).at(-1)
  const net = typed('net') ?? (usual ? Math.round(gross * (1 - usual.sv.employee / Math.max(usual.sv.regular + usual.sv.once.total, 1))) : gross)
  return {
    until: 'Sobald die Kasse die Höhe der Leistung genannt hat', fields: [['Empfänger', payerOf(i)], ['Beginn der Zahlung', formatDate(i.start)], ['Beitragspflichtiges Brutto im Monat', euro(gross)], ['Netto daraus', euro(net)]],
    record: { DBBE: [{ 'zahl-beginn': i.start, 'beitrpfl-brutto': gross, 'beitrpfl-netto': net }], rueckmeldung: 'N' },
    gaps: real([nobody(i), i.answers.payer === 'pension' && 'Krankenkasse oder Unfallversicherung: Die Rentenversicherung nimmt diese Meldung nicht an', net > gross && 'Netto, das nicht über dem Brutto liegt', typed('gross') === null && !slip && `Festgeschriebene Abrechnung ${month.slice(5)}/${month.slice(0, 4)}`]),
    warnings: real([
      typed('gross') === null && found?.benefit === null && 'Die Höhe der Leistung steht noch nicht im Lohn (Lohnart 6032). Ohne sie ist die Grenze nach § 23c SGB IV nicht geprüft.',
      gross > 0 && typed('net') === null && 'Beim Netto sind nur die Sozialbeiträge abgezogen. Bitte prüfen, wenn auch Steuer anfällt.',
    ]),
  }
}

export function childDays(i: SheetInput): Part {
  const e = i.person.record(monthOf(i.end))
  const own = i.absences.filter((x) => x.kind === 'childSick' && x.start <= i.end && x.end >= i.start)
  let days = 0
  for (let d = i.start; d <= i.end; d = addDays(d, 1)) if (e.week[weekday(d) - 1]! && own.some((x) => x.start <= d && x.end >= d)) days++
  const told = i.answers.days === null || i.answers.days === undefined ? days : Number(i.answers.days)
  return {
    until: 'Nach der Anfrage der Krankenkasse', fields: [['Freigestellt vom', formatDate(i.start)], ['Freigestellt bis', formatDate(i.end)], ['Freigestellte Arbeitstage', told]],
    record: { DBFR: [{ 'freist-vom': i.start, 'freist-bis': i.end, tage: told, keinefreist: 5 }], rueckmeldung: 'N' }, gaps: real([noInsurer(e), !told && 'Freigestellte Arbeitstage']),
  }
}
