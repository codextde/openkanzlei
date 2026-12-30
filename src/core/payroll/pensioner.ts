import { addDays, addMonths, endOfMonth, formatDate, type IsoDate } from '../dates.ts'
import { type OldAgeKind, oldAgeKinds } from './kinds.ts'
import { pensionStart } from './partialRetirementKinds.ts'
import type { EmployeeRecord } from './record.ts'

/** People who work beside an old-age pension are free from pension insurance after the Regelaltersgrenze, unless they give that up (§ 5 Abs. 4 SGB VI). Only these kinds make free. */
export const freeing = (kind: OldAgeKind): boolean => kind === 'full' || kind === 'provision'

/** First day after the month of the Regelaltersgrenze; with 65 after Anpassungsgeld of the mining industry. */
export const regularAge = (e: Pick<EmployeeRecord, 'birthDate' | 'oldAge'>): IsoDate | null => (e.birthDate ? (e.oldAge?.miner ? addDays(endOfMonth(addDays(addMonths(e.birthDate, 65 * 12), -1)), 1) : pensionStart(e.birthDate)) : null)

type Problem = { field: 'oldAge' | 'personGroup' | 'contributionGroup'; text: string }
/** What does not fit together on a day: the pension, what was declared, person group and contribution group. */
export function pensionerProblems(e: Pick<EmployeeRecord, 'birthDate' | 'oldAge' | 'personGroup' | 'contributionGroup'>, day: IsoDate): Problem[] {
  const list: Problem[] = []
  const say = (field: Problem['field'], text: string) => void list.push({ field, text })
  const { personGroup: group, oldAge: p } = e
  const [kv, rv, alv] = e.contributionGroup
  const regular = regularAge(e)
  const reached = regular !== null && regular <= day
  const retired = group === '119' || group === '120'
  if (!group) return list
  if (group === '119' && rv === '1') say('contributionGroup', 'Personengruppe 119 ist frei in der Rentenversicherung: an zweiter Stelle der Beitragsgruppen gehört die 3. Wer auf die Freiheit verzichtet hat, bekommt Personengruppe 120.')
  if (group === '120' && rv === '3') say('contributionGroup', 'Personengruppe 120 zahlt in die Rentenversicherung ein: an zweiter Stelle der Beitragsgruppen gehört die 1.')
  if (!p) {
    if (retired) say('oldAge', `Personengruppe ${group} braucht die Angabe, welche Rente bezogen wird (Mitarbeiter, Sozialversicherung).`)
    return list
  }
  if (p.start && p.start > day) return list
  const declared = p.waiver === true && p.from !== null && p.from <= day
  if (freeing(p.kind)) {
    if (!p.start) say('oldAge', 'Der Beginn der Rente fehlt, er steht im Rentenbescheid.')
    if (p.waiver === null) say('oldAge', 'Hat der Mitarbeiter auf die Freiheit in der Rentenversicherung verzichtet? Bitte Ja oder Nein angeben (§ 5 Abs. 4 SGB VI).')
    if (p.waiver && (!p.received || !p.from)) say('oldAge', 'Zum Verzicht auf die Rentenversicherungsfreiheit fehlt, wann er eingegangen ist und ab wann er gilt.')
    else if (p.waiver && p.from! <= p.received!) say('oldAge', `Der Verzicht gilt frühestens am Tag nach dem Eingang, also ab dem ${formatDate(addDays(p.received!, 1))}.`)
    else if (p.waiver && p.kind === 'full' && regular && p.from! < regular) say('oldAge', `Bis zur Regelaltersgrenze besteht die Versicherungspflicht ohnehin. Der Verzicht gilt frühestens ab dem ${formatDate(regular)}.`)
    else if (p.waiver && p.start && (p.kind === 'provision' ? p.from! <= p.start : p.from! < p.start)) say('oldAge', `Der Verzicht kann nicht vor der Rente gelten, sie beginnt am ${formatDate(p.start)}.`)
    if (p.waiver !== null && (p.kind === 'provision' || reached)) {
      if (group === '119' && declared) say('personGroup', `Seit dem ${formatDate(p.from!)} gilt der Verzicht auf die Rentenversicherungsfreiheit: Personengruppe 120 und an zweiter Stelle der Beitragsgruppen die 1.`)
      if (group === '120' && !declared) say('personGroup', 'Ohne Verzicht auf die Rentenversicherungsfreiheit gehört Personengruppe 119 hierher, an zweiter Stelle der Beitragsgruppen die 3.')
      if (!retired && rv === '1' && !declared && ['101', '103', '109'].includes(group)) say('contributionGroup', `Neben der vollen Rente ist die Beschäftigung frei in der Rentenversicherung: ${group === '109' ? 'an zweiter Stelle der Beitragsgruppen gehört die 5' : 'Personengruppe 119, an zweiter Stelle der Beitragsgruppen die 3'}, solange niemand darauf verzichtet hat.`)
    } else if (p.kind === 'full' && !reached && group === '119') say('personGroup', `Vor der Regelaltersgrenze${regular ? ` (${formatDate(regular)})` : ''} bleibt die Rentenversicherungspflicht: Personengruppe 120, an zweiter Stelle der Beitragsgruppen die 1.`)
  } else {
    if (p.waiver !== null) say('oldAge', 'Neben dieser Rente gibt es keine Rentenversicherungsfreiheit, auf die jemand verzichten kann.')
    if (retired) say('personGroup', `Neben „${oldAgeKinds[p.kind]}“ gilt Personengruppe ${group} nicht, üblich ist 101.`)
  }
  // No claim to sick pay beside these (§ 50 Abs. 1 SGB V).
  if (kv === '1' && (freeing(p.kind) || p.kind === 'abroad' || p.kind === 'disability')) say('contributionGroup', 'Neben dieser Rente gibt es kein Krankengeld: an erster Stelle der Beitragsgruppen gehört die 3.')
  if (p.kind === 'disability' && (alv === '1' || alv === '2')) say('contributionGroup', 'Neben einer Rente wegen voller Erwerbsminderung besteht keine Pflicht in der Arbeitslosenversicherung: an dritter Stelle gehört die 0 (§ 28 Abs. 1 Nr. 2 SGB III).')
  return list
}
