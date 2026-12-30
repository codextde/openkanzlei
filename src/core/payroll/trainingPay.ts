import table from '../../data/lohn/mindestausbildung.json' with { type: 'json' }
import { formatEuro, round } from '../money.ts'
import type { Finding } from './checks.ts'
import { weekHours } from './kinds.ts'
import type { EmployeeRecord } from './record.ts'

const amounts = table.beginn as Record<string, number[]>

/** Lowest pay of a training under the BBiG or the HwO (§ 17 Abs. 2 BBiG), by the year it began and the year of training reached. */
export function minimumTraining(from: string, month: string): { cents: number; year: number; began: string } | null {
  const months = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - Number(from.slice(0, 4)) * 12 - Number(from.slice(5, 7)) - (from.slice(8) > '01' ? 1 : 0)
  const year = Math.min(4, Math.floor(Math.max(0, months) / 12) + 1)
  const cents = amounts[from.slice(0, 4)]?.[year - 1]
  return cents === undefined ? null : { cents, year, began: from.slice(0, 4) }
}

/** `fullWeek`: weekly hours of a full-time job in this firm. */
export function trainingFindings(e: EmployeeRecord, month: string, fullWeek: number): Finding[] {
  // A pay table of the public service is a collective agreement of its own.
  if (e.kind !== 'trainee' || e.tariff || e.payKind !== 'salary' || !e.salary) return []
  const least = minimumTraining(e.trainingFrom ?? e.construction?.trainingFrom ?? e.start, month)
  if (!least) return []
  const hours = round(weekHours(e), 2)
  const part = hours > 0 && hours < fullWeek
  const cents = part ? round((least.cents * hours) / fullWeek) : least.cents
  if (e.salary >= cents) return []
  return [{ level: 'hint', field: 'salary', text: `Die Ausbildungsvergütung liegt unter der Mindestvergütung von ${formatEuro(cents)} im ${least.year}. Ausbildungsjahr bei Beginn ${least.began}${part ? `, gekürzt für Teilzeit mit ${hours.toLocaleString('de-DE')} von ${fullWeek.toLocaleString('de-DE')} Stunden` : ''} (§ 17 BBiG). Weniger geht nur mit einem Tarifvertrag, an den der Betrieb gebunden ist.${part && least.year > 2 ? ' Für die wegen Teilzeit verlängerte Dauer muss die Vergütung nicht weiter steigen.' : ''}` }]
}
