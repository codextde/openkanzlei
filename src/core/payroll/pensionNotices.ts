import law from '../../data/lohn/versorgung.json' with { type: 'json' }
import { addDays, addMonths, endOfMonth, type IsoDate } from '../dates.ts'
import type { Cents } from '../money.ts'
import { payrollYears } from './params.ts'
import type { PensionPart } from './pensionKinds.ts'
import { monthlyCeiling } from './pension.ts'
import type { EmployeeRecord } from './record.ts'

/** Notices of the payer of a pension to the health insurer (§ 202 SGB V); the numbers are the official reasons (Abgabegründe). */
export const pensionReasons = { '1': 'Beginn des Versorgungsbezugs', '2': 'Änderung des Versorgungsbezugs', '3': 'Ende des Versorgungsbezugs', '5': 'Vorabbescheinigung' } as const
export type PensionReason = keyof typeof pensionReasons

export interface PensionNotice {
  reason: PensionReason
  /** File number of the pension. */
  ref: string
  /** Day it begins, changes or ends. */
  day: IsoDate
  insurer: string
  /** First day with this insurer. */
  start: IsoDate
  /** Full monthly amount; null at the end, for a lump sum and in advance. */
  amount: Cents | null
  /** Lump sum instead of a pension: counted with 1/120 a month for ten years (§ 229 Abs. 1 Satz 3 SGB V). */
  capital: { amount: Cents; paid: IsoDate; from: IsoDate; to: IsoDate } | null
  aid: PensionPart['aid']
  ownPart: boolean
  /** The pension a lump sum with a file number of its own belongs to. */
  of?: string
  /** Pensions by law (§ 229 Abs. 1 Satz 1 Nr. 1 to 4 SGB V), and the number of the law for an orphan. */
  byLaw?: true
  orphan?: 1 | 3 | 4
}

export interface PensionNoticeInput {
  /** Record on a day. */
  record: (day: IsoDate) => EmployeeRecord
  /** Days on which master data changed. */
  changes: IsoDate[]
  /** One-time pay (1620) and lump sums (1640); the text may name the pension. */
  movements: { month: string; nr: string; amount: Cents | null; text: string | null; paidOn?: IsoDate | null }[]
  /** Day a month is paid. */
  payDate: (month: string) => IsoDate
  /** Events before this month were reported by somebody else. */
  since: string
  today: IsoDate
  /** Days from which another number of the payer holds: every pension ends under the old one and begins under the new one. */
  payerChanges?: IsoDate[]
  /** The insurer that has taken over another one: no event to report. */
  successor?: (insurer: string) => string
}

interface Reported {
  insurer: string
  start: IsoDate
  amount: Cents
  part: PensionPart
}
const firstOf = (month: string) => `${month}-01`
const after = (month: string) => `${addMonths(firstOf(month), 1).slice(0, 7)}-01`
const lawNumbers = { official: 1, profession: 3, farmer: 4 } as const

/** Every notice that is due for one recipient, from the data and the one-time pay. */
export function pensionNotices(i: PensionNoticeInput): PensionNotice[] {
  const last = i.record('9999-12-31')
  if (last.kind !== 'companyPension') return []
  const refs = [...new Set(i.changes.flatMap((day) => i.record(day).pension?.list.map((p) => p.ref) ?? []))]
  const list: PensionNotice[] = []
  const at = (day: IsoDate, ref: string) => {
    const e = i.record(day)
    return { part: e.pension?.list.find((p) => p.ref === ref), insurer: e.pension?.cover === 'private' || !e.insurer ? null : (i.successor?.(e.insurer) ?? e.insurer) }
  }
  const mine = (text: string | null, ref: string) => refs.length === 1 || Boolean(text?.includes(ref)) || (ref === refs[0] && !refs.some((r) => text?.includes(r)))
  const restarts = i.payerChanges ?? []

  for (const ref of refs) {
    const parts = i.changes.map((d) => at(d, ref).part)
    const final = at('9999-12-31', ref).part ?? parts.findLast(Boolean)!
    const own = i.movements.filter((m) => mine(m.text, ref))
    const extra = (month: string) => own.filter((m) => m.nr === '1620' && m.month === month).reduce((n, m) => n + (m.amount ?? 0), 0)
    const ends = [final.end, last.end].filter((d): d is IsoDate => d !== null).sort()[0] ?? null
    const running = (day: IsoDate) => day >= final.start && (!ends || day <= ends)
    const byLaw = final.origin && final.origin !== 'company' ? final.origin : null
    const kind = byLaw ? { byLaw: true as const, ...(final.kind === 'orphan' ? { orphan: lawNumbers[byLaw] } : {}) } : {}
    const add = (reason: PensionReason, day: IsoDate, p: PensionPart, own: Pick<PensionNotice, 'insurer' | 'start' | 'amount'>, capital: PensionNotice['capital'] = null, number = ref) => {
      if (day.slice(0, 7) >= i.since && day <= endOfMonth(addMonths(i.today, 3))) list.push({ reason, ref: number, day, ...own, capital, aid: p.aid, ownPart: p.ownPart, ...(number === ref ? {} : { of: ref }), ...kind })
    }

    let known = null as Reported | null
    const years = byLaw ? payrollYears.map((y) => `${y}-01-01`) : []
    const days = [final.start, ...i.changes, ...restarts, ...years, ...own.filter((m) => m.nr === '1620').flatMap((m) => [firstOf(m.month), after(m.month)])]
    for (const day of [...new Set(days)].filter(running).sort()) {
      const { part, insurer } = at(day, ref)
      const full = part ? part.amount + extra(day.slice(0, 7)) : 0
      // Pensions by law are reported up to the ceiling only, the ones from the firm in full.
      const amount = byLaw ? Math.min(full, monthlyCeiling(Number(day.slice(0, 4)))) : full
      const runs = part && insurer && amount
      // Another insurer, file number or number of the payer, or a pension that rests in full: the old one ends.
      if (known && (!runs || known.insurer !== insurer || restarts.includes(day))) {
        add('3', addDays(day, -1), known.part, { insurer: known.insurer, start: known.start, amount: null })
        known = null
      }
      if (!runs) continue
      if (!known) add('1', day, part, { insurer, start: day, amount })
      else if (amount !== known.amount || part.aid !== known.part.aid) add('2', day, part, { insurer, start: known.start, amount })
      known = { insurer, start: known?.start ?? day, amount, part }
    }
    // The insurer that reports a death itself gets no notice about it.
    if (ends && known && !((last.pension?.deathReported || i.record(ends).pension?.deathReported) && last.endReason === 'death' && ends === last.end)) add('3', ends, final, { insurer: known.insurer, start: known.start, amount: null })

    const beside = parts.some((p) => p?.amount)
    own.filter((x) => x.nr === '1640' && x.amount).sort((a, b) => a.month.localeCompare(b.month)).forEach((m, n) => {
      const { part = final, insurer } = at(endOfMonth(firstOf(m.month)), ref)
      const paid = m.paidOn ?? i.payDate(m.month)
      const from = after(m.paidOn?.slice(0, 7) ?? m.month)
      // Beside a running pension, and from the second on, a lump sum has a file number of its own.
      const number = beside || n ? `${ref.slice(0, 16)}-K${n + 1}` : ref
      if (insurer) add('1', paid, part, { insurer, start: from, amount: null }, { amount: m.amount!, paid, from, to: addDays(addMonths(from, law.kapitalMonate), -1) }, number)
    })
  }
  return list.sort((a, b) => a.day.localeCompare(b.day) || b.reason.localeCompare(a.reason))
}
