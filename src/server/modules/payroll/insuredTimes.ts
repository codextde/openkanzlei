import { addDays, formatDate, formatMonth, type IsoDate } from '../../../core/dates.ts'
import { insurerName, insurerRates } from '../../../core/payroll/params.ts'
import { type Slip, svParts } from '../../../core/payroll/slip.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { levyRates, payrollSettings, settingsAt } from './settings.ts'

/** A time with the same features of the social insurance, for the Lohnkonto (§ 8 Abs. 1 Nr. 9 to 17 BVV). */
export interface InsuredTime {
  from: IsoDate
  to: IsoDate
  personGroup: string
  contributionGroup: string
  insurer: string
  supplement: number | null
  u1: number | null
  u2: number | null
  children: string
  marks: string
}
export function insuredTimes(client: Client, slips: Slip[]): InsuredTime[] {
  const settings = payrollSettings(client)
  const list: InsuredTime[] = []
  for (const s of [...slips].sort((a, b) => a.month.localeCompare(b.month))) {
    for (const p of svParts(s)) {
      if (!p.personGroup) continue
      const rates = p.insurer ? insurerRates(p.insurer, `${s.month}-01`) : null
      const has = (branch: string) => p.lines.some((l) => l.branch === branch && l.gesamt)
      const time: InsuredTime = {
        from: p.from, to: p.to, personGroup: p.personGroup, contributionGroup: p.contributionGroup, insurer: insurerName(p.insurer),
        supplement: has('kvZusatz') ? (rates?.supplement ?? null) : null, u1: has('u1') && rates ? (levyRates(settingsAt(settings, s.month), rates)?.satz ?? null) : null, u2: has('u2') ? (rates?.u2 ?? null) : null,
        children: has('pv') ? (s.sv.childless ? 'Zuschlag für Kinderlose' : s.sv.children > 1 ? `Abschlag für ${s.sv.children} Kinder` : 'Elterneigenschaft') : '',
        marks: [p.midijob && 'Übergangsbereich', p.lowPay && 'Geringverdiener', p.marchRule && `Einmalzahlung zum Dezember ${Number(s.month.slice(0, 4)) - 1}`, s.replacement?.charged && 'Zahlungen neben einer Leistung beitragspflichtig (§ 23c SGB IV)', s.partialRetirement && 'Altersteilzeit', p.lines.some((l) => l.borne) && 'Beiträge für das Land (§ 57 IfSG)', !p.days && 'keine SV-Tage'].filter(Boolean).join(', '),
      }
      const last = list.at(-1)
      const { from: _, to: __, ...features } = time
      if (last && addDays(last.to, 1) === time.from && Object.entries(features).every(([k, v]) => last[k as keyof InsuredTime] === v)) last.to = time.to
      else list.push(time)
    }
  }
  return list
}
/** Months that were calculated again, with the month of the pay run. */
export function corrections(db: Db, clientId: number, employeeId: number, year: number): string[] {
  return db.all<{ month: string; payMonth: string }>(
    "SELECT s.month, s.payMonth FROM payslips s JOIN payRuns r ON r.id = s.runId WHERE s.clientId = ? AND s.employeeId = ? AND r.status = 'locked' AND s.month BETWEEN ? AND ? AND s.payMonth > s.month AND s.replaces IS NOT NULL ORDER BY s.id",
    [clientId, employeeId, `${year}-01`, `${year}-12`],
  ).map((r) => `${formatMonth(r.month)} nachberechnet mit ${formatMonth(r.payMonth)}`)
}
export const timeText = (t: Pick<InsuredTime, 'from' | 'to'>): string => `${formatDate(t.from)} bis ${formatDate(t.to)}`
