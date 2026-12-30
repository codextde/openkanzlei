import { formatDate, formatMonth } from '../../../core/dates.ts'
import { careFeatures, childDifference, type ChildReport, withReport } from '../../../core/payroll/childCount.ts'
import { childProblem } from '../../../core/payroll/childRecord.ts'
import type { PvMerkmale } from '../../../core/payroll/sv.ts'
import { type AnswerContext, type Of, span, stays, type View, view } from './answerParts.ts'
import { reportOf } from './childItems.ts'
import { changeEmployee } from './service.ts'

const children = (n: number) => (n === 0 ? 'kein Kind unter 25' : n === 1 ? '1 Kind unter 25' : `${n} Kinder unter 25`)
const words = (f: PvMerkmale) => (f.kinderlos ? 'kinderlos, mit Zuschlag' : f.kinder ? children(f.kinder) : 'ohne Zuschlag und Abschlag')
/** From when on how many, one line each. */
const lines = (r: ChildReport): [string, string][] => r.counts.map((c) => [`Ab ${formatDate(c.from)}`, children(c.count)])

/** The Bundeszentralamt on the children of one person. Own proofs come first, without any its answer binds (Grundsätze 3.2.1 and 3.2.2). */
export function childrenView({ db, client, employee: e, sent, userId }: AnswerContext, d: Of<'children'>): View {
  if (d.codes.some((c) => c.endsWith('F'))) {
    const there = d.codes.some((c) => c.startsWith('PUEG-1008'))
    return view('Kinderzahl, Hinweis des Bundeszentralamts', d.codes.map((c): [string, string] => [c, childProblem(c)]), there ? 'Änderungen kommen ab jetzt hierher. Den Stand von heute holt unter „Bescheinigungen“ die Abfrage für einen Zeitraum.' : 'Es ist nichts zu tun.')
  }
  if (d.ended) {
    return sent?.about?.key === 'cancel' ? view('Abfrage der Kinderzahl beendet', [])
      : view('Bundeszentralamt beendet die Abfrage der Kinderzahl', [], 'Das geschieht nach einem Todesfall oder wenn die Steuer-Identifikationsnummer nicht mehr gilt. Bitte beim Mitarbeiter prüfen. Mit einer neuen Nummer beginnt die Abfrage von selbst wieder.')
  }
  const report = reportOf(db, d, sent)
  const title = 'Kinder laut Bundeszentralamt'
  const list: [string, string][] = [['Zeitraum', report.to ? span(report.from, report.to) : `ab ${formatDate(report.from)}`], ['Eltern', d.parentFrom ? `ja, ab ${formatDate(d.parentFrom)}` : 'nicht bekannt'], ...lines(report)]
  if (!e) return view(title, list)
  const other = childDifference(e, report)
  if (!other) return view(title, list, stays)
  const more = other.here.kinder > other.there.kinder || (other.there.kinderlos && !other.here.kinderlos)
  // What stands here already may come from an earlier answer.
  const proven = e.childCount?.length ? JSON.stringify(careFeatures({ ...e, childCount: [] }, other.month)) === JSON.stringify(other.here) : true
  return view(title, [...list, [`Hier ab ${formatMonth(other.month)}`, words(other.here)], [`Danach ab ${formatMonth(other.month)}`, words(other.there)]],
    more && proven ? 'Gibt es für die Angaben hier Nachweise, gelten sie weiter, dann genügt „Erledigt“ (Grundsätze DaBPV, 3.2.2). Das Bundeszentralamt kennt zum Beispiel keine Stiefkinder und keine Kinder im Ausland.' : 'Ohne andere Nachweise gilt die Auskunft des Bundeszentralamts. Abgerechnete Monate rechnet der nächste Lauf nach.',
    [{ key: 'children', label: 'Übernehmen', run: () => changeEmployee(db, client.id, e.id, { childCount: withReport(e.childCount, report) }, { validFrom: d.created, userId, note: 'Kinderzahl vom Bundeszentralamt' }) }])
}
