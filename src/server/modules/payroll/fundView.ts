import { formatDate, formatMonth } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { roleOf } from '../../../core/payroll/construction.ts'
import { newConstruction } from '../../../core/payroll/constructionRates.ts'
import { carryOf, fundFields } from '../../../core/payroll/fundAnswers.ts'
import { isFundNumber } from '../../../core/payroll/fundRecord.ts'
import { type AnswerContext, type Of, stays, type View, view } from './answerParts.ts'
import { saveHolidayCarry } from './construction.ts'
import { changeEmployee } from './service.ts'

const amount = (a: { days: number; pay: number }) => `${a.days.toLocaleString('de-DE')} Tage, ${formatEuro(a.pay)}`

/** SOKA-BAU on one person: the number it has given, values it counts with, or the holiday account from the job before. */
export function fundView({ db, client, employee: e, userId }: AnswerContext, d: Of<'fund'>): View {
  if (d.result === 'refused') return view('Sozialkasse kann eine Meldung nicht verwenden', d.errors.map((f): [string, string] => [f.code ?? 'Fehler', f.text]), 'Bitte die Angaben berichtigen. Die Meldung geht danach mit der nächsten Datei noch einmal hinaus.')
  const number = d.number && isFundNumber(d.number) && e && d.number !== e.construction?.number ? d.number : null
  const take = number !== null && { key: 'number', label: 'Nummer übernehmen', run: () => changeEmployee(db, client.id, e!.id, { construction: { ...(e!.construction ?? newConstruction()), number } }, { validFrom: e!.start > d.created ? e!.start : d.created, userId, note: 'Arbeitnehmernummer von der Sozialkasse' }) }
  if (d.result === 'changed') {
    const values = d.changes.filter((c) => c.field !== 'ARBEITNEHMERNUMMER')
    return view(values.length ? 'Sozialkasse rechnet mit anderen Werten' : 'Arbeitnehmernummer von der Sozialkasse', d.changes.map((c): [string, string] => [fundFields[c.field] ?? c.field, c.value]),
      values.length ? 'Stimmen die Werte der Kasse nicht, berichtigen Sie den Monat hier. Die Berichtigung geht mit der nächsten Datei hinaus.' : e && !number ? stays : null, [take])
  }
  const { account: a } = d
  const carry = carryOf(a)
  // Months reported from here are counted here.
  const before = e !== null && roleOf(e) === 'worker' && a.month <= e.start.slice(0, 7)
  return view('Urlaubskonto bei der Sozialkasse', [
    ['Arbeitnehmernummer', d.number], ['Stand', formatMonth(a.month)], ['Beschäftigungstage', String(a.days)], ['Bruttolohn', formatEuro(a.gross)], ['Erworben', amount(a.earned)], ['Darin für Ausfallzeiten', a.minimum ? formatEuro(a.minimum) : null], ['Genommen', amount(a.taken)],
    ['Offen', amount(a.open)], ['Aus dem Vorjahr', amount(a.last)], ['Aus dem Jahr davor', a.older.days || a.older.pay ? amount(a.older) : null], ['Austritt dort', a.left && formatDate(a.left)],
  ], !e ? null : carry && before ? 'Als Vortrag gilt es für die Monate vor dem Eintritt hier.' : 'Bitte mit dem Vortrag unter „Sozialkasse“, „Urlaubskonten“ vergleichen und dort eintragen.', [
    carry !== null && before && { key: 'carry', label: 'Als Vortrag übernehmen', run: () => (saveHolidayCarry(db, client, e.id, Number(a.month.slice(0, 4)), carry), take && take.run()) }, take,
  ])
}
