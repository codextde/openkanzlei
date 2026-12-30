import { addMonths, diffDays, formatDate } from '../../../core/dates.ts'
import { contracts } from '../../../core/payroll/exceptionKind.ts'
import { a1Countries, type Answers, asked, requestKind } from '../../../core/payroll/requestKinds.ts'
import { covered } from './requestA1.ts'
import type { Part, SheetInput } from './requestParts.ts'

/** Application for an exception agreement (Art. 16 of the Regulation (EC) 883/2004), with what the DVKA usually asks for (Verfahrensbeschreibung A1, 5.7). */
export function exceptionSheet(i: SheetInput): Part {
  const e = i.person.record(i.start.slice(0, 7))
  const a = i.answers
  const country = String(a.country ?? '')
  const long = addMonths(i.start, 24) <= i.end
  const words = (key: string, v: Answers[string]): string | null => {
    const q = requestKind('exception').questions.find((x) => x.key === key)!
    if (q.type === 'yes') return v ? 'Ja' : 'Nein'
    if (v === null || v === undefined || v === '') return null
    return q.type === 'choice' ? (key === 'contract' ? `${v} ${contracts[v as '1']}` : (q.options![String(v)] ?? null)) : q.type === 'date' ? formatDate(String(v)) : String(v)
  }
  return {
    until: 'Vor Beginn des Einsatzes, die Prüfung dauert mehrere Wochen',
    fields: [
      ['Zuständige Stelle', 'GKV-Spitzenverband, DVKA in Bonn'], ['Anschrift', [e.street, [e.zip, e.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')], ['Staatsangehörigkeit', new Intl.DisplayNames('de', { type: 'region' }).of(e.nationality)],
      ['Beantragter Zeitraum', `${formatDate(i.start)} bis ${formatDate(i.end)}`], ['Tätigkeit in Deutschland', e.activityKey?.slice(0, 5)], ...asked('exception', a).map((q): [string, string | null] => [q.label, words(q.key, a[q.key] ?? null)]),
    ],
    gaps: [!(e.street && e.zip && e.city) && 'Anschrift', !e.activityKey && 'Tätigkeitsschlüssel', !e.birthDate && 'Geburtsdatum', !e.birthPlace && 'Geburtsort'].filter((x) => typeof x === 'string'),
    warnings: [
      a.contract === '1' && !long && a.replaces !== true && a.earlier !== true ? 'Für bis zu 24 Monate reicht meist die Entsendung. Bitte prüfen Sie zuerst die einfache A1-Bescheinigung.' : '',
      a.contract === '5' ? 'Ohne Arbeitsvertrag mit dem deutschen Betrieb kommt eine Ausnahmevereinbarung nicht zustande.' : '',
      a.turnover !== true && a.staff !== true ? 'Die DVKA unterstützt den Antrag in der Regel nur, wenn mindestens 25 % des Umsatzes oder der Beschäftigten in Deutschland sind.' : '',
      a.insuredBefore !== true ? 'Vor dem Einsatz sollte mindestens zwei Monate deutsches Recht gegolten haben.' : '', a.consent !== true ? 'Es fehlt die Zustimmung des Mitarbeiters.' : '',
      diffDays(i.start, i.end) + 1 > 5 * 366 && a.total !== true ? 'Der Zeitraum ist länger als fünf Jahre. Das braucht eine Begründung.' : '',
      country && !covered(e.nationality, country) ? `Mit dieser Staatsangehörigkeit gilt das Recht der EU in ${a1Countries[country]} nicht.` : '',
      e.personGroup === '109' || e.personGroup === '110' ? 'Eine geringfügige Beschäftigung reicht in der Regel nicht aus.' : '',
    ].filter(Boolean),
  }
}
