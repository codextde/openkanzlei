import { endOfMonth } from '../dates.ts'
import { type Cents, formatEuro, percentOf } from '../money.ts'
import type { CalcInput } from './calculate.ts'
import type { Finding } from './checks.ts'
import { creditPayout, employerRate, type SecurityInput } from './partialRetirement.ts'
import type { EmployeeRecord, TimeCredit } from './record.ts'
import { line, type PayLine, type RetirementPay, sumLines, type SvLineYear, type TimeCreditPay } from './slip.ts'
import { anteiligeBbg } from './sv.ts'
import { standardWageType } from './wagetypes.ts'

/** Wertguthaben (§§ 7b to 7f, 23b SGB IV): pay is saved for a paid leave. Rules: circular of 31.03.2009 of the insurers, numbers as there. */
type Room = RetirementPay['room']
const branches = ['health', 'unemployment', 'pension'] as const
const none: Room = { health: 0, unemployment: 0, pension: 0 }

/** Leave is agreed for whole months; other withdrawals are entered as movements. */
export function creditPhase(e: Pick<EmployeeRecord, 'timeCredit'>, month: string): 'work' | 'leave' | null {
  const c = e.timeCredit
  if (!c || c.start > endOfMonth(`${month}-01`)) return null
  return c.leave && c.leave <= `${month}-01` && (!c.end || c.end >= `${month}-01`) ? 'leave' : 'work'
}
export const isCredit = (nr: string): boolean => /^606[0-3]$/.test(nr)

/** Basic pay and the monthly part of the agreement. */
export function creditLines(e: EmployeeRecord, month: string, base: PayLine | null): { base: PayLine | null; lines: PayLine[] } {
  const phase = creditPhase(e, month)
  const c = e.timeCredit
  if (!c || !phase) return { base, lines: [] }
  if (phase === 'leave') return { base: c.pay ? line(standardWageType('6062'), c.pay, ['Freistellung laut Vereinbarung, bezahlt aus dem Wertguthaben (§ 7c SGB IV)']) : null, lines: [] }
  const saved = Math.min(c.saving, base?.amount ?? 0)
  return { base, lines: saved ? [line(standardWageType('6060'), -saved, [`Laut Vereinbarung ${formatEuro(c.saving)} im Monat`, 'Steuer und Beiträge fallen erst bei der Auszahlung an (§ 23b Abs. 1 SGB IV, BMF 17.06.2009)'])] : [] }
}

export interface CreditMonth {
  month: string
  pay: TimeCreditPay
}
/** What the lines of a month do to the credit. */
function moved(lines: PayLine[]) {
  const of = (nr: RegExp) => sumLines(lines, (l) => nr.test(l.nr))
  return { saved: -of(/^606[01]$/), used: of(/^6062$/), paidOut: of(/^6063$/) }
}
export const hasCredit = (i: CalcInput): boolean => creditPhase(i.employee, i.month) !== null || i.lines.some((l) => isCredit(l.nr))

/** Credit and room for contributions. A withdrawal takes from the room what the remaining credit no longer covers (4.6.2.5.11). */
export function timeCreditState(list: CreditMonth[], carried: TimeCredit['carried'] = null): { credit: Cents } & Room {
  let credit = carried?.credit ?? 0
  const room: Room = carried ? { health: carried.health, unemployment: carried.unemployment, pension: carried.pension } : { ...none }
  let year = { ...none }
  let at = ''
  const settle = () => {
    for (const k of branches) room[k] += Math.max(0, year[k])
    year = { ...none }
  }
  for (const { month, pay } of [...list].sort((a, b) => a.month.localeCompare(b.month))) {
    if (month.slice(0, 4) !== at) settle()
    at = month.slice(0, 4)
    for (const k of branches) year[k] += pay.room[k]
    credit += pay.saved - pay.used - pay.paidOut
    const less = Math.max(0, pay.used - pay.saved) + pay.paidOut
    if (less) {
      settle()
      for (const k of branches) if (room[k] > credit) room[k] = Math.max(credit, room[k] - less)
    }
  }
  settle()
  return { credit, ...room }
}

/** Room of the month, and the contributions on a credit that is not used for leave. */
export function creditSecurity(i: CalcInput, lines: SvLineYear[], x: SecurityInput): { lines: SvLineYear[]; room: Room; how: Record<string, string[]> } {
  const { saved, used, paidOut } = moved(i.lines)
  const ceiling = (yearly: Cents) => anteiligeBbg(yearly, i.days.svDays)
  // A month that takes out more than it puts in belongs to the leave (4.6.2.5.4).
  const room = used > saved ? none : { health: ceiling(x.params.bbgKvJahr) - x.counted.kv, unemployment: ceiling(x.params.bbgRvAlvJahr) - x.counted.rvAlv, pension: ceiling(x.params.bbgRvAlvJahr) - x.counted.rvAlv }
  if (!paidOut) return { lines, room, how: {} }
  const state = timeCreditState([...(i.creditBefore ?? []), { month: i.month, pay: { saved, used, paidOut: 0, room, share: 0 } }], i.employee.timeCredit?.carried)
  const paid = creditPayout(paidOut, state, x, Number(i.month.slice(0, 4)))
  return { lines: [...lines, ...paid.lines], room, how: { sv: paid.how } }
}

export function creditOf(i: CalcInput, room: Room, params: SecurityInput['params']): TimeCreditPay {
  return { ...moved(i.lines), room, share: employerRate(i, params) }
}

/** The leave needs a credit that lasts, and pay within 70 to 130 percent of the twelve months before (3.4.1.2). */
export function creditWarnings(i: CalcInput): string[] {
  const { used, saved, paidOut } = moved(i.lines)
  const before = i.creditBefore ?? []
  const { credit } = timeCreditState(before, i.employee.timeCredit?.carried)
  const result: string[] = []
  if (used + paidOut > credit + saved) result.push(`Das Wertguthaben reicht nicht: Es stehen ${formatEuro(credit + saved)} darin, gebraucht werden ${formatEuro(used + paidOut)}.`)
  const worked = before.filter((m) => m.pay.used <= m.pay.saved && m.pay.pay !== undefined).slice(-12)
  if (creditPhase(i.employee, i.month) === 'leave' && worked.length) {
    const average = worked.reduce((n, m) => n + m.pay.pay!, 0) / worked.length
    if (used < percentOf(average, 70) || used > percentOf(average, 130)) result.push(`Entgelt in der Freistellung: ${formatEuro(used)} liegen nicht zwischen 70 und 130 % der ${formatEuro(Math.round(average))} im Durchschnitt davor. Der Versicherungsschutz ist dann in Gefahr (§ 7 Abs. 1a SGB IV).`)
  }
  return result
}

export interface CreditRow extends TimeCreditPay {
  month: string
  balance: Cents
  /** Employer's share on the balance (§ 7d Abs. 1 SGB IV). */
  employer: Cents
}
export function creditRows(list: CreditMonth[], carried: TimeCredit['carried']): CreditRow[] {
  let balance = carried?.credit ?? 0
  return [...list].sort((a, b) => a.month.localeCompare(b.month)).map(({ month, pay }) => {
    balance += pay.saved - pay.used - pay.paidOut
    return { ...pay, month, balance, employer: percentOf(balance, pay.share) }
  })
}

export function creditFindings(e: EmployeeRecord, month: string, miniLimit: Cents): Finding[] {
  const c = e.timeCredit
  if (!c) return []
  const result: Finding[] = []
  const say = (level: 'stop' | 'hint', text: string) => void result.push({ level, field: 'timeCredit', text: `Wertguthaben: ${text}` })
  if (c.leave && (!c.leave.endsWith('-01') || (c.end && c.end !== endOfMonth(c.end)))) say('stop', 'Die Freistellung läuft in ganzen Monaten. Einzelne Tage zahlen Sie über die Lohnart 6062 aus.')
  if (c.leave && c.end && c.end < c.leave) say('stop', 'Das Ende der Freistellung liegt vor ihrem Beginn.')
  if (e.partialRetirement?.model === 'block') say('stop', 'Zusammen mit der Altersteilzeit im Blockmodell rechnet das Programm es nicht.')
  if (e.netPay) say('stop', 'Zusammen mit einer Nettolohnvereinbarung rechnet das Programm es nicht.')
  if (e.payKind === 'salary' && e.kind !== 'minijob' && e.salary - c.saving <= miniLimit && creditPhase(e, month) === 'work') say('stop', `Es müssen mehr als ${formatEuro(miniLimit)} im Monat fällig bleiben (§ 7b Nr. 5 SGB IV).`)
  // Who does not come back to work has no claim to Krankengeld in the leave (§ 243 SGB V, meeting of the insurers of 24./25.11.2009, no. 14).
  if (creditPhase(e, month) === 'leave' && (!c.end || (e.end && c.end >= e.end))) {
    if (e.contributionGroup[0] === '1') result.push({ level: 'hint', field: 'contributionGroup', text: 'Wertguthaben: Folgt auf die Freistellung keine Arbeit mehr, gilt der ermäßigte Beitragssatz zur Krankenversicherung. Bitte an erster Stelle der Beitragsgruppen 3 eintragen (§ 243 SGB V).' })
    else if (e.privateSickPay && (e.contributionGroup[0] === '9' || (e.contributionGroup[0] === '0' && (e.privateHealth || e.voluntary?.selfPays)))) result.push({ level: 'hint', field: 'privateSickPay', text: 'Wertguthaben: Folgt auf die Freistellung keine Arbeit mehr, folgt der Zuschuss zur Krankenversicherung dem ermäßigten Beitragssatz. Bitte „Mit Anspruch auf Krankengeld“ ausschalten.' })
  }
  if (e.kind === 'director' || e.kind === 'owner') say('hint', 'Bei beherrschenden Gesellschaftern erkennt die Finanzverwaltung Zeitwertkonten nicht an, der Lohn fließt sofort zu (BMF 08.08.2019).')
  return result
}
