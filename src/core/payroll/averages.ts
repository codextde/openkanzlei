import { addMonths } from '../dates.ts'
import type { MonthDays } from './month.ts'

/** Pay by results, surcharges and shift pay: part of the average for leave (§ 11 BUrlG) and sickness (§ 4 Abs. 1 and 1a EFZG), overtime is not. */
const variable = new Set('1070 1200 1201 1210 1220 1221 1250 1260 1320 1330 1340 1400'.split(' '))

/** The fixed pay goes on during leave and sickness. What came on top of it in the three months before has to be entered. */
export function averageHints(days: MonthDays, month: string, entries: { month: string; nr: string }[]): string[] {
  const since = addMonths(`${month}-01`, -3).slice(0, 7)
  if (!entries.some((m) => m.month >= since && m.month < month && variable.has(m.nr))) return []
  const entered = (nr: string) => entries.some((m) => m.month === month && m.nr === nr)
  const hint = (away: number | undefined, nr: string, name: string, law: string) =>
    away && !entered(nr) ? [`${name}: In den drei Monaten davor gab es Provision, Akkord oder Zuschläge. Ihr Durchschnitt gehört auch zum Entgelt für diese Tage (${law}). Bitte mit Lohnart ${nr} erfassen.`] : []
  return [...hint(days.states.vacation?.workdays, '1082', 'Urlaub', '§ 11 BUrlG'), ...hint(days.states.sick?.workdays, '1080', 'Krankheit', '§ 4 EFZG')]
}
