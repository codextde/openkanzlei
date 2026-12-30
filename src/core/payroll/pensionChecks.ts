import { endOfMonth, formatDate } from '../dates.ts'
import type { Finding } from './checks.ts'
import { insurerName, successorOf } from './params.ts'
import { ageReached, pensionDuty } from './pension.ts'
import { pensionKinds } from './pensionKinds.ts'
import type { EmployeeRecord } from './record.ts'

/** Missing or implausible data of a recipient of a company pension. */
export function pensionFindings(e: EmployeeRecord, month: string): Finding[] {
  if (e.kind !== 'companyPension') return []
  const list: Finding[] = []
  const add = (level: Finding['level'], field: Finding['field'], text: string) => void list.push({ level, field, text })
  if (!e.pension) return [{ level: 'stop', field: 'pension', text: 'Die Angaben zur Betriebsrente fehlen.' }]
  const { cover, list: parts } = e.pension
  if (new Set(parts.map((p) => p.ref)).size < parts.length) add('stop', 'pension', 'Mehrere Renten einer Person brauchen verschiedene Aktenzeichen.')
  if (cover !== 'private') {
    if (!e.insurer) add('stop', 'insurer', 'Die Krankenkasse fehlt. Ohne sie lassen sich weder Beiträge noch Meldungen zuordnen.')
    const now = e.insurer && successorOf(e.insurer, `${month}-01`)
    if (now && now !== e.insurer) add('hint', 'insurer', `${insurerName(e.insurer)} gehört jetzt zu ${insurerName(now)}. Bitte die neue Krankenkasse eintragen. Meldungen entstehen dadurch nicht.`)
    if (!e.svNumber) add('hint', 'svNumber', 'Die Versicherungsnummer fehlt. Bitte vor der ersten Meldung bei der Rentenversicherung abfragen: Die Abfrage steht unter „Meldungen“, Reiter „Dateien“.')
  }
  const last = endOfMonth(`${month}-01`)
  const age = ageReached(e)
  for (const p of parts) {
    const name = `${pensionKinds[p.kind]} ${p.ref}`
    if (p.end && p.end < `${month}-01`) continue
    if (!p.amount) add('hint', 'pension', `${name}: Es ist kein Monatsbetrag eingetragen. Gezahlt wird dann nur, was als Bewegung erfasst ist. Für Renten, die im Vierteljahr, Halbjahr oder Jahr einmal gezahlt werden, bitte den Betrag im Monat eintragen und die Zahlweise wählen.`)
    else if (!p.firstMonth) add('hint', 'pension', `${name}: Der Betrag des ersten vollen Monats fehlt. Er bestimmt den Versorgungsfreibetrag für die ganze Laufzeit.`)
    if (p.kind === 'survivor' && !p.taxYear) add('hint', 'pension', `${name}: Bitte das Jahr eintragen, in dem die Rente des Verstorbenen begann. Ohne Angabe zählt das Jahr der Hinterbliebenenrente.`)
    if (p.kind === 'old' && age && p.start < age && age >= `${month}-01` && age <= last) add('hint', 'pension', `${name} ist ab ${formatDate(age)} ein Versorgungsbezug. Bitte den Betrag des ersten vollen Monats ab dann neu eintragen.`)
    if (!p.answer && pensionDuty(cover, null) !== 'none') add('hint', 'pension', `${name}: Die Antwort der Krankenkasse fehlt. Bis dahin sind die Beiträge vorläufig${parts.length > 1 ? ' und ohne Freibetrag gerechnet, weil mehrere Renten gezahlt werden' : ''}.`)
  }
  return list
}
