import { addDays, addMonths, endOfMonth, type IsoDate } from '../dates.ts'
import type { ChildReport, EmployeeRecord } from './record.ts'
import type { RequestKind } from './requestKinds.ts'
import { pvMerkmale, type PvMerkmale } from './sv.ts'

/** Number of children for the care insurance, from the own proofs and from the Bundeszentralamt für Steuern (§ 55 Abs. 3 and § 55a SGB XI; Gemeinsame Grundsätze DaBPV 01.00.00). */
export type { ChildReport } from './record.ts'

/** The procedure and the duty to use it (§ 55a Abs. 1 SGB XI). */
export const childQueriesSince = '2025-07-01'
/** First month for which children lower the contribution. */
const countedSince = '2023-07-01'

type Family = Pick<EmployeeRecord, 'birthDate' | 'parent' | 'children' | 'childCount'>
/** Surcharge and discounts of a month: as the Bundeszentralamt has reported it, otherwise after the own proofs. */
export function careFeatures(e: Family, month: string, unknownBirth = '1980-01-01'): PvMerkmale {
  const born = e.birthDate ?? unknownBirth
  const [first, last] = [`${month}-01`, endOfMonth(`${month}-01`)]
  const report = e.childCount?.findLast((r) => r.from <= last && (!r.to || r.to >= first))
  if (!report) return pvMerkmale(month, born, e.parent, e.children.map((c) => c.birthDate))
  const count = report.counts.filter((c) => c.from <= last).sort((a, b) => a.from.localeCompare(b.from)).at(-1)?.count ?? 0
  return { kinderlos: pvMerkmale(month, born, count > 0 || (report.parentFrom !== null && report.parentFrom <= last)).kinderlos, kinder: Math.min(5, count) }
}
/** An answer always names the whole period: it replaces an earlier one about the same. */
export const withReport = (list: ChildReport[] | undefined, r: ChildReport): ChildReport[] => [...(list ?? []).filter((x) => x.from !== r.from || x.to !== r.to), r].slice(-20)

/** The first month in which a report says something else than the program. */
export function childDifference(e: Family, r: ChildReport): { month: string; here: PvMerkmale; there: PvMerkmale } | null {
  /** The month of the birthday and the one after it, the day before it may lie a month earlier. */
  const grown = (birth: IsoDate, years: number) => [addDays(addMonths(birth, years * 12), -1), addMonths(birth, years * 12)].flatMap((d) => [d, addDays(endOfMonth(d), 1)])
  const days = [r.from, r.parentFrom, ...r.counts.map((c) => c.from), ...e.children.flatMap((c) => [c.birthDate, ...grown(c.birthDate, 25)]), ...(e.birthDate ? grown(e.birthDate, 23) : []), ...(e.childCount ?? []).flatMap((x) => [x.from, x.to && addDays(endOfMonth(x.to), 1), ...x.counts.map((c) => c.from)])]
  const months = [...new Set(days.filter((d) => d !== null && d >= r.from && (!r.to || d <= r.to)).map((d) => d!.slice(0, 7)))].sort()
  for (const month of months) {
    const [here, there] = [careFeatures(e, month), careFeatures({ ...e, childCount: [r] }, month)]
    if (here.kinder !== there.kinder || here.kinderlos !== there.kinderlos) return { month, here, there }
  }
  return null
}

/** Contributions to the care insurance are due here, at least in principle. */
export function careDuty(e: EmployeeRecord, day: IsoDate): boolean {
  if (e.start > day || (e.end && e.end < day)) return false
  if (e.kind === 'companyPension') return Boolean(e.pension?.list.some((p) => p.start <= day && (!p.end || p.end >= day) && ['both', 'aid'].includes(p.answer?.duty ?? '')))
  return e.personGroup !== '' && e.contributionGroup[3] !== '0'
}

/** Four calendar years back, none in the future (Grundsätze 2.2 and 2.6). */
export const childHistoryRange = (today: IsoDate): { from: IsoDate; to: IsoDate } => ({ from: [countedSince, `${Number(today.slice(0, 4)) - 4}-01-01`].sort()[1]!, to: today })
export const childHistoryKind: RequestKind = {
  code: 'DaBPV', title: 'Kinderzahl für einen Zeitraum', to: 'Bundeszentralamt für Steuern', period: 'range', label: 'Zeitraum', about: 'Kinder für den Beitrag zur Pflegeversicherung in vergangenen Monaten. Laufend kommt die Kinderzahl von selbst (§ 55a SGB XI)', questions: [],
}
