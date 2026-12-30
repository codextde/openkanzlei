import data from '../../data/lohn/seeleute.json' with { type: 'json' }
import { type Cents, formatEuro, percentOf, round } from '../money.ts'
import type { Finding } from './checks.ts'
import type { MonthDays } from './month.ts'
import type { EmployeeRecord } from './record.ts'
import { inGross, type PayLine, type SeaPay, sumLines } from './slip.ts'
import { anteiligeBbg, svParams, type SvYear } from './sv.ts'

/** Seafarers: contributions follow average pay fixed by the BG Verkehr (§ 92 SGB VII, § 233 SGB V, § 163 Abs. 2 SGB VI, § 344 Abs. 1 SGB III). */
export const { jobs: seaJobs, insurances: seaInsurances, ships: seaShips, licences: seaLicences, sources: seaSources } = data
export const seaFunds = { both: 'Beide je zur Hälfte', employer: 'Nur der Arbeitgeber', none: 'Nicht versichert' } as const
export const boards = { full: 'Volle Verpflegung', breakfast: 'Nur Frühstück', lunch: 'Nur Mittagessen', dinner: 'Nur Abendessen', none: 'Keine Verpflegung' } as const
const averages = data.averages as unknown as Record<string, [name: string, y2025: Cents | null, y2026: Cents | null]>
/** Crews of ferries, yachts, offshore and research ships and others: the average follows what they earn (Abschnitt G). */
export const byPay: Record<string, string> = { 6400: 'Kapitän, nach dem Verdienst (Abschnitt G)', 6410: 'Schiffsoffizier, nach dem Verdienst (Abschnitt G)', 6420: 'Übrige Besatzung, nach dem Verdienst (Abschnitt G)' }
/** Foreign crews with home wages on ships of the ISR (No. 5.2): the real pay. */
const homeWage = (e: EmployeeRecord) => e.sea!.insurance === '30'

/** Groups of persons at sea instead of those on land (DEÜV, Anlage 2). */
const groups: Record<string, string> = { 101: '140', 102: '141', 103: '142', 121: '144', 119: '149', 120: '150' }
export const seaGroup = (e: Pick<EmployeeRecord, 'sea' | 'personGroup'>): string => (e.sea ? (groups[e.personGroup] ?? e.personGroup) : e.personGroup)

export const seaName = (key: string): string | null => byPay[key] ?? averages[key]?.[0] ?? null
/** Average of the table; 2027 is not published yet, so the last one known counts. */
export function seaAverage(key: string, year: number): { amount: Cents; year: number } | null {
  const [, ...years] = averages[key] ?? ['']
  for (let y = Math.min(year, 2026); y >= 2025; y--) {
    const amount = years[y - 2025]
    if (amount) return { amount, year: y }
  }
  return null
}
export const seaPositions = (year: number): Record<string, { name: string; amount: Cents | null }> =>
  Object.fromEntries([...Object.keys(averages).map((k) => [k, { name: averages[k]![0], amount: seaAverage(k, year)?.amount ?? null }]), ...Object.entries(byPay).map(([k, name]) => [k, { name, amount: null }])])
/** Middle of a step of 25 euro, as a multiple of three euro; the first step reaches to 200 euro. */
export function averageOf(pay: Cents): Cents {
  if (pay <= 200_00) return 189_00
  const upper = Math.ceil(pay / 25_00) * 25
  return Math.floor((upper - 12.5) / 3 + 0.5) * 300
}
/** Shipping companies keep the wage tax of their crews for 72 months from June 2021 on (§ 41a Abs. 4, § 52 Abs. 40a EStG, read on 30.12.2026). */
export const KEPT_UNTIL = '2027-05'
const latest = <T>(table: Record<string, T>, year: number): T => table[String(year)] ?? table[Object.keys(table).sort().at(-1)!]!

export interface SeaMonth {
  month: string
  pay: Cents
  days: number
}
/** Base of the contributions, and what the Seemannskasse gets (§ 137b SGB VI). */
export function seaPay(e: EmployeeRecord, i: { month: string; days: Pick<MonthDays, 'svDays'>; lines: PayLine[]; before: SeaMonth[] }): { sea: SeaPay; how: string[]; warnings: string[] } | null {
  const s = e.sea
  if (!s) return null
  const year = Number(i.month.slice(0, 4))
  const { svDays } = i.days
  const how: string[] = []
  const warnings: string[] = []
  const part = (monthly: Cents) => (svDays === 30 ? monthly : round((monthly * svDays) / 30))
  const board = s.board === 'none' ? 0 : part(latest(data.board, year)[s.board])
  // Extra pay free of tax and one-time pay count as well (2.2.3.3 and 5.3 of the overview).
  const earned = sumLines(i.lines, (l) => inGross(l) && l.nr !== '3030')
  const pay = earned ? earned + board : 0
  let monthly: Cents
  if (!pay || !svDays) return { sea: { key: s.key, average: 0, base: 0, pay, days: svDays, fund: 0, own: 0, firm: 0 }, how, warnings }
  if (s.average) {
    monthly = s.average
    how.push(`Durchschnittsheuer laut Eintrag ${formatEuro(monthly)} im Monat (§ 92 SGB VII)`)
  } else if (homeWage(e)) {
    monthly = round((pay * 30) / svDays)
    how.push(`Heimatheuer auf einem Schiff des ISR: Es zählt der Verdienst mit Verpflegung, ${formatEuro(pay)}`)
  } else if (s.key in byPay) {
    const list = [...i.before.slice(-2), { pay, days: svDays }]
    const mean = round(list.reduce((n, m) => n + m.pay, 0) / list.reduce((n, m) => n + m.days, 0), 1) * 30
    monthly = averageOf(mean)
    how.push(`Durchschnitt aus ${list.length === 1 ? 'diesem Monat' : `${list.length} Monaten`}: ${formatEuro(round(mean))}, Durchschnittsheuer nach Abschnitt G ${formatEuro(monthly)}`)
  } else {
    const found = seaAverage(s.key, year)
    if (!found) warnings.push('Für die Seefahrt fehlt die Kennzahl der Dienststellung. Gerechnet ist mit dem Verdienst.')
    monthly = found?.amount ?? round((pay * 30) / svDays)
    if (found) how.push(`Durchschnittsheuer ${s.key} ${seaName(s.key)}: ${formatEuro(monthly)} im Monat (BG Verkehr ${found.year}, § 92 SGB VII)`)
    if (found && found.year !== year) warnings.push(`Die Durchschnittsheuern für ${year} liegen dem Programm noch nicht vor. Gerechnet ist mit ${found.year}. Den neuen Wert tragen Sie beim Mitarbeiter ein.`)
  }
  const base = part(monthly)
  if (svDays < 30) how.push(`Für ${svDays} Tage: ${formatEuro(base)}`)
  const ceiling = anteiligeBbg(svParams(year as SvYear).bbgRvAlvJahr, svDays)
  const fund = s.fund === 'none' ? 0 : Math.min(base, ceiling)
  const [ownRate, firmRate] = latest(data.fund, year) as [number, number]
  return { sea: { key: s.key, average: monthly, base, pay, days: svDays, fund, own: s.fund === 'both' ? percentOf(fund, ownRate) : 0, firm: percentOf(fund, firmRate) }, how, warnings }
}

export function seaFindings(e: EmployeeRecord): Finding[] {
  const s = e.sea
  if (!s) return []
  const list: Finding[] = []
  const say = (level: Finding['level'], text: string) => void list.push({ level, field: 'sea', text: `Seefahrt: ${text}` })
  if (!s.average && !homeWage(e) && !seaName(s.key)) say('stop', 'Die Kennzahl der Dienststellung steht in der Beitragsübersicht der BG Verkehr. Ohne sie fehlt die Durchschnittsheuer.')
  if (e.kind === 'minijob' && s.fund !== 'none') say('hint', 'Minijobs sind nicht in der Seemannskasse versichert (§ 137b Abs. 2 SGB VI).')
  if (s.job === '71' && s.ship !== '00') say('hint', 'Kanalsteurer melden Sie mit Fahrzeuggruppe 00.')
  return list
}
