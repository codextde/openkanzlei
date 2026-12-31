import { farmFund } from './params.ts'
import type { EmployeeRecord } from './record.ts'

/** Person groups of the DEÜV the program does not settle, with what they are for. */
const others: Record<string, string> = {
  '104': 'Hausgewerbetreibende', '108': 'Bezieher von Vorruhestandsgeld',
  '116': 'Bezieher von Ausgleichsgeld',
  '124': 'Heimarbeiter ohne Lohnfortzahlung', '209': 'Minijobs im Privathaushalt', '210': 'kurzfristig Beschäftigte im Privathaushalt',
}
const known = new Set(['101', '102', '103', '105', '106', '107', '109', '110', '111', '112', '113', '114', '117', '118', '119', '120', '121', '122', '123', '127', '190', '140', '141', '142', '144', '149', '150'])

/** One job with two collecting offices: the flat rate of the health insurance goes to the Minijob-Zentrale, the pension contributions to the insurer. */
export const twoOffices = (e: Pick<EmployeeRecord, 'personGroup' | 'contributionGroup'>): boolean => e.personGroup === '101' && e.contributionGroup === '6100'

/** Why the contributions of these keys cannot be worked out; null when they can. */
export function keyProblem({ personGroup, contributionGroup, insurer }: Pick<EmployeeRecord, 'personGroup' | 'contributionGroup'> & Partial<Pick<EmployeeRecord, 'insurer'>>): { field: 'personGroup' | 'contributionGroup'; text: string } | null {
  if (personGroup === '') return null
  const group = (text: string) => ({ field: 'contributionGroup' as const, text: `Beitragsgruppe ${contributionGroup}: ${text}` })
  if (!known.has(personGroup)) return { field: 'personGroup', text: others[personGroup] ? `Personengruppe ${personGroup} (${others[personGroup]}) rechnet das Programm nicht ab.` : `Die Personengruppe ${personGroup} gibt es nicht.` }
  const [kv = '', rv = '', alv = '', pv = ''] = contributionGroup
  if (!/^[0134569][0135][012][012]$/.test(contributionGroup)) return group('Diesen Schlüssel gibt es nicht. Die Stellen stehen für Kranken-, Renten-, Arbeitslosen- und Pflegeversicherung.')
  // KVLG 1989: family members on a farm, and farmers with a job of at most 26 weeks. The insurer is unknown in lists of keys alone.
  if ((personGroup === '112') !== (kv === '4') && !(kv === '4' && personGroup === '102')) return group(kv === '4' ? 'Die 4 gibt es nur für mitarbeitende Familienangehörige in der Landwirtschaft (Personengruppe 112, in der Ausbildung 102).' : 'Zu Personengruppe 112 gehört an erster Stelle die 4.')
  if (kv === '4' && pv !== '1') return group('Zur 4 in der Krankenversicherung gehört die 1 in der Pflegeversicherung.')
  if ((personGroup === '114') !== (kv === '5')) return group(kv === '5' ? 'Die 5 gibt es nur für Landwirte mit einer Beschäftigung bis 26 Wochen (Personengruppe 114).' : 'Zu Personengruppe 114 gehört an erster Stelle die 5.')
  if (kv === '5' && pv !== '0') return group('Zur 5 in der Krankenversicherung gehört die 0 in der Pflegeversicherung.')
  if ((kv === '4' || kv === '5') && insurer && !farmFund(insurer)) return group('Dazu gehört die landwirtschaftliche Krankenkasse.')
  if (personGroup === '109') return ['0', '6'].includes(kv) && ['0', '1', '5'].includes(rv) && alv + pv === '00' ? null : group('Für einen Minijob gehen nur 6100, 6500, 0100 und 0500.')
  // A second Minijob added to the main job in the pension insurance, but not in the health insurance of a voluntary member (§ 249b SGB V).
  if (twoOffices({ personGroup, contributionGroup })) return null
  if (kv === '6' || rv === '5') return group('Die Pauschalen 6 und 5 gibt es nur für Minijobs mit Personengruppe 109. Ein zweiter Minijob neben einer Hauptbeschäftigung mit freiwilliger Krankenversicherung bekommt Personengruppe 101 und 6100.')
  if (personGroup === '107' && alv !== '0') return group('In einer Werkstatt für Menschen mit Behinderungen besteht keine Arbeitslosenversicherung. An dritter Stelle steht die 0.')
  if (personGroup === '118' && alv !== '0') return group('Berufsmäßig unständig Beschäftigte sind in der Arbeitslosenversicherung frei (§ 27 Abs. 3 Nr. 1 SGB III). An dritter Stelle steht die 0.')
  if (/^11[78]$/.test(personGroup) && kv === '9') return group('Freiwillige Mitglieder zahlen den Beitrag bei unständiger Beschäftigung selbst. Bitte an erster Stelle 0 eintragen und bei „Krankenversichert“ „Freiwillig gesetzlich, zahlt selbst“ wählen: Der Zuschuss kommt dann mit dem Lohn.')
  if (personGroup === '110' && contributionGroup !== '0000') return group('Kurzfristige Beschäftigung ist beitragsfrei, bitte 0000 eintragen.')
  return null
}
