import { diffDays, type IsoDate, localDay } from '../dates.ts'

export const driveKinds = { business: 'Dienstlich', commute: 'Wohnung und Arbeit', private: 'Privat' } as const
export type DriveKind = keyof typeof driveKinds

export interface Drive {
  id: number
  date: IsoDate
  startKm: number
  endKm: number
  kind: DriveKind
  createdAt: string
}

export interface LogbookYear {
  km: number
  business: number
  commute: number
  private: number
  /** Share of private kilometres, 0 to 1. */
  privateShare: number
}
export function logbookSum(drives: Pick<Drive, 'startKm' | 'endKm' | 'kind'>[]): LogbookYear {
  const of = (kind: DriveKind) => drives.filter((d) => d.kind === kind).reduce((n, d) => n + d.endKm - d.startKm, 0)
  const [business, commute, own] = [of('business'), of('commute'), of('private')]
  const km = business + commute + own
  return { km, business, commute, private: own, privateShare: km ? own / km : 0 }
}

export interface LogbookGap {
  /** Drive before which kilometres are missing or counted twice. */
  before: number
  date: IsoDate
  from: number
  to: number
}
/** A closed logbook has no kilometre without a drive. */
export function logbookGaps(startKm: number, drives: Drive[]): LogbookGap[] {
  const out: LogbookGap[] = []
  let at = startKm
  for (const d of [...drives].sort((a, b) => a.startKm - b.startKm || a.endKm - b.endKm)) {
    if (d.startKm !== at) out.push({ before: d.id, date: d.date, from: at, to: d.startKm })
    at = Math.max(at, d.endKm)
  }
  return out
}
/** Tax offices accept entries made soon after the drive; a week is the usual limit. */
export const enteredLate = (d: Pick<Drive, 'date' | 'createdAt'>): boolean => diffDays(d.date, localDay(d.createdAt)) > 7
