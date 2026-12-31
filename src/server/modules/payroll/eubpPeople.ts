import { endOfMonth } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import { type EubpRecord, eubpStamp, type EubpValues } from '../../../core/payroll/eubpFormat.ts'
import { isBuildingWorker, personValues, type SlipContext, slipValues } from '../../../core/payroll/eubpWages.ts'
import { monthDays } from '../../../core/payroll/month.ts'
import { creditState, creditSteps } from '../../../core/payroll/partialRetirement.ts'
import { type CreditMonth, creditRows, timeCreditState } from '../../../core/payroll/timeCredit.ts'
import { MINIJOB_CENTER } from '../../../core/payroll/params.ts'
import type { Slip } from '../../../core/payroll/slip.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { holidayBefore } from './construction.ts'
import type { Levies } from './eubpFirm.ts'
import { nextMonth } from './run.ts'
import { absences, type Change, changes, type Employee, recordAt } from './service.ts'
import { accidentAccounts, levyRates, payrollSettings, ratesFor, settingsAt } from './settings.ts'
import { fundFor, fundTitle, ratesIn } from './pensionFunds.ts'

/** The people in the wage file (euBP): master data as every pay slip knew them, and all pay slips of the period. */

interface Paid {
  id: number
  runId: number
  month: string
  payMonth: string
  replaces: number | null
  approvedAt: string
  lockedAt: string
  slip: Slip
}
/** All locked pay slips of a person up to a month, in the order they were made. */
const paidUntil = (db: Db, employeeId: number, to: string): Paid[] =>
  db.all<Omit<Paid, 'slip'> & { data: string }>("SELECT s.id, s.runId, s.month, s.payMonth, s.replaces, s.data, r.approvedAt, r.lockedAt FROM payslips s JOIN payRuns r ON r.id = s.runId WHERE s.employeeId = ? AND r.status = 'locked' AND s.payMonth <= ? ORDER BY s.id", [employeeId, to])
    .map(({ data, ...r }) => ({ ...r, slip: JSON.parse(data) as Slip }))
const latest = (list: Paid[]) => new Map(list.map((p) => [p.month, p.slip]))

/** The master data as the pay slips used them: an entry for the first day and each change, and one more with the same day when it was corrected later (Anlage 5, 4.7.4.1 and 4.7.4.2). */
function history(client: Client, e: Employee, list: Change[], first: string, paid: Paid[]): EubpValues[] {
  const s = payrollSettings(client)
  const accident = { accounts: accidentAccounts(client), member: s.bg.member }
  const start = e.start > first ? e.start : first
  const fundOn = (day: string, list: Change[]) => {
    const fund = fundFor(s.publicPay, recordAt(list, day).tariff)
    return fund && ratesIn(fund, day.slice(0, 7)) ? fundTitle(fund) : null
  }
  const created = Math.min(...list.filter((c) => !c.derived).map((c) => c.id))
  const entries: { day: string; values: EubpValues }[] = []
  const shown = new Map<string, { content: string; at: string }>()
  const content = ({ gltab: _, aenddat: __, ...rest }: EubpValues) => JSON.stringify(rest)
  let done = ''
  for (const [, run] of Map.groupBy(paid, (p) => p.runId)) {
    const { approvedAt, payMonth } = run[0]!
    const known = list.filter((c) => c.id === created || c.derived || c.createdAt <= approvedAt)
    const until = endOfMonth(`${payMonth}-01`)
    const days = [...new Set([start, ...known.map((c) => c.validFrom).filter((d) => d > start && d <= until)])].sort()
    const state = `${known.length} ${days.length}`
    if (state === done && run.every((p) => p.replaces === null)) continue
    done = state
    const slips = [...latest(paid.filter((p) => p.approvedAt <= approvedAt))].sort(([a], [b]) => a.localeCompare(b))
    let before = ''
    for (const day of days) {
      const own = known.filter((c, i) => i === 0 || c.validFrom <= day)
      const near = slips.find(([m]) => m >= day.slice(0, 7))?.[1]
      const values = personValues(recordAt(known, day), {
        from: day, changedAt: '', state: client.state, midijob: near?.sv.midijob ?? false, lowPay: near?.sv.lowPay ?? false, fund: fundOn(day, known), building: s.construction.fund, accident, average: near?.sea?.average ?? null,
      })
      const text = content(values)
      const last = shown.get(day)
      if (last ? last.content !== text : before !== text) {
        const changed = eubpStamp(own.reduce((a, b) => (b.createdAt > a.createdAt ? b : a)).createdAt)
        const at = last && last.at >= changed ? eubpStamp(approvedAt) : changed
        entries.push({ day, values: { ...values, aenddat: at } })
        shown.set(day, { content: text, at })
      }
      before = text
    }
  }
  return entries.sort((a, b) => a.day.localeCompare(b.day)).map((x) => x.values)
}

/** Freibetrag of the year behind the monthly one: what the months before had, and this one for the rest of the year (Anlage 5, 4.8.4.27). */
function yearlyAllowance(list: Change[], month: string): Cents {
  const [year, no] = [month.slice(0, 4), Number(month.slice(5))]
  const now = recordAt(list, `${month}-01`).allowance
  if (!now) return 0
  return Array.from({ length: no - 1 }, (_, i) => recordAt(list, `${year}-${String(i + 1).padStart(2, '0')}-01`).allowance).reduce((n, a) => n + a, 0) + now * (13 - no)
}

export interface PersonOptions {
  from: string
  to: string
  mandant: string
  levies: Levies
}
export function personRecords(db: Db, client: Client, e: Employee, { from, to, mandant, levies }: PersonOptions): { records: EubpRecord[]; slips: number; older: string; noCarrier: boolean } {
  const s = payrollSettings(client)
  const list = changes(db, e.id)
  const all = paidUntil(db, e.id, to)
  // A correction for a month before the period brings its whole calendar year along (Grundsätze 4.3.5).
  const older = [...new Set(all.filter((p) => p.payMonth >= from && p.month < from).map((p) => p.month.slice(0, 4)))].sort()
  const paid = all.filter((p) => p.payMonth >= from || older.includes(p.month.slice(0, 4)))
  const away = absences(db, client.id, { employeeId: e.id })
  const building = isBuildingWorker(e, s.construction.fund)

  const credits = new Map<string, Cents>()
  const savings = new Map<string, NonNullable<SlipContext['saved']>>()
  const carried: NonNullable<SlipContext['carried']> = { retirement: null, timeCredit: null }
  const now = [...latest(all)].sort(([a], [b]) => a.localeCompare(b))
  for (const slip of latest(paid).values()) levies.add(slip)
  if (e.partialRetirement?.model === 'block') {
    const months = now.flatMap(([month, slip]) => (slip.partialRetirement ? [{ month, pay: slip.partialRetirement }] : []))
    for (const step of creditSteps(months, e.partialRetirement)) credits.set(step.month, step.balance)
    if (e.partialRetirement.start < `${from}-01`) carried.retirement = creditState(months.filter((m) => m.month < from), e.partialRetirement.carried)
  }
  if (e.timeCredit) {
    const months: CreditMonth[] = []
    for (const [month, slip] of now) {
      if (!slip.timeCredit) continue
      months.push({ month, pay: slip.timeCredit })
      savings.set(month, { ...timeCreditState(months, e.timeCredit.carried), employer: creditRows(months, e.timeCredit.carried).at(-1)!.employer })
    }
    if (e.timeCredit.start < `${from}-01`) carried.timeCredit = timeCreditState(months.filter((m) => m.month < from), e.timeCredit.carried)
  }
  const firstPaid = paid.findIndex((p) => p.month >= from)

  const leaveBefore = (p: Paid): SlipContext['leave'] => {
    const known = [...latest(all.filter((x) => x.id < p.id))].filter(([m]) => m < p.month && m.slice(0, 4) === p.month.slice(0, 4))
    const taken = known.reduce((n, [, slip]) => n + slip.days.vacation, 0)
    if (!building) return { taken, unpaid: null, rest: null, last: null }
    const account = holidayBefore(db, client, e, p.month, all.filter((x) => x.id < p.id).map((x) => [x.month, x.slip]))
    let unpaid = 0
    for (let m = `${p.month.slice(0, 4)}-01`; m < p.month; m = nextMonth(m)) unpaid += monthDays(recordAt(list, endOfMonth(`${m}-01`)), m, away).states.unpaid?.workdays ?? 0
    return { taken: account ? account.taken.days + account.lastTaken.days : taken, unpaid, rest: account?.open.days ?? null, last: account?.lastOpen.days ?? null }
  }
  const key = { mandant, azvu: String(e.number), vsnr: e.svNumber }
  const hours = (days: number, state: { workdays: number; hours: number } | undefined, slip: Slip) => (state?.workdays === days ? state.hours : slip.days.paidWorkdays ? (days * slip.days.paidHours) / slip.days.paidWorkdays : 0)
  const anstan = history(client, e, list, older.length ? `${older[0]}-01-01` : `${from}-01`, paid)
  return {
    slips: paid.length, older: older.join(' und '), noCarrier: anstan.some((v) => (v.angtst as EubpValues[]).some((h) => !h.bbnruv)),
    records: [
      { name: 'DSAN', values: { ...key, anstan } },
      {
        name: 'DSLA',
        values: {
          ...key,
          anabrech: paid.flatMap((p, i) => {
            const { slip, month } = p
            const record = recordAt(list, endOfMonth(`${month}-01`))
            const days = monthDays(record, month, away)
            return slipValues(slip, {
              payMonth: p.payMonth, correction: p.replaces !== null, calculatedAt: eubpStamp(p.lockedAt), saxony: (record.workState ?? client.state) === 'SN',
              rates: ({ insurer, personGroup, contributionGroup }) => {
                const rates = ratesFor({ personGroup: insurer === MINIJOB_CENTER ? '109' : personGroup, insurer }, month)
                return { insurer: contributionGroup === '0000' && personGroup !== '110' ? null : insurer, extra: rates?.supplement ?? null, u1: levyRates(settingsAt(s, month), rates)?.satz ?? null }
              },
              absences: away, unpaidDays: days.unpaidDays, away: { sick: hours(slip.days.sick, days.states.sick, slip), leave: hours(slip.days.vacation, days.states.vacation, slip) }, leave: leaveBefore(p), allowance: slip.person.allowance ? yearlyAllowance(list, month) : 0,
              credit: credits.get(month) ?? 0, saved: savings.get(month) ?? null, ...(i === firstPaid ? { carried } : {}),
            })
          }),
        },
      },
    ],
  }
}
