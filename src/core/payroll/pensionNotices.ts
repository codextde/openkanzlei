import law from '../../data/lohn/versorgung.json' with { type: 'json' }
import { addDays, addMonths, endOfMonth, type IsoDate } from '../dates.ts'
import type { Cents } from '../money.ts'
import type { PensionPart } from './pensionKinds.ts'
import type { EmployeeRecord } from './record.ts'

/** Notices of the payer of a pension to the health insurer (§ 202 SGB V); the numbers are the official reasons (Abgabegründe). */
export const pensionReasons = { '1': 'Beginn des Versorgungsbezugs', '2': 'Änderung des Versorgungsbezugs', '3': 'Ende des Versorgungsbezugs' } as const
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
  /** Full monthly amount; null at the end and for a lump sum. */
  amount: Cents | null
  /** Lump sum instead of a pension: counted with 1/120 a month for ten years (§ 229 Abs. 1 Satz 3 SGB V). */
  capital: { amount: Cents; paid: IsoDate; from: IsoDate; to: IsoDate } | null
  aid: PensionPart['aid']
  ownPart: boolean
}

export interface PensionNoticeInput {
  /** Record on a day. */
  record: (day: IsoDate) => EmployeeRecord
  /** Days on which master data changed. */
  changes: IsoDate[]
  /** One-time pay (1620) and lump sums (1640); the text may name the pension. */
  movements: { month: string; nr: string; amount: Cents | null; text: string | null }[]
  /** Day a month is paid. */
  payDate: (month: string) => IsoDate
  /** Events before this month were reported by somebody else. */
  since: string
  today: IsoDate
}

interface Reported {
  insurer: string
  start: IsoDate
  amount: Cents
  aid: PensionPart['aid']
}
const firstOf = (month: string) => `${month}-01`
const after = (month: string) => `${addMonths(firstOf(month), 1).slice(0, 7)}-01`

/** Every notice that is due for one recipient, from the data and the one-time pay. */
export function pensionNotices(i: PensionNoticeInput): PensionNotice[] {
  const last = i.record('9999-12-31')
  if (last.kind !== 'companyPension') return []
  const refs = [...new Set(i.changes.flatMap((day) => i.record(day).pension?.list.map((p) => p.ref) ?? []))]
  const list: PensionNotice[] = []
  const at = (day: IsoDate, ref: string) => {
    const e = i.record(day)
    return { part: e.pension?.list.find((p) => p.ref === ref), insurer: e.pension?.cover === 'private' ? null : e.insurer }
  }
  const mine = (text: string | null, ref: string) => refs.length === 1 || Boolean(text?.includes(ref)) || (ref === refs[0] && !refs.some((r) => text?.includes(r)))

  for (const ref of refs) {
    const final = at('9999-12-31', ref).part ?? i.changes.map((d) => at(d, ref).part).findLast(Boolean)!
    const own = i.movements.filter((m) => mine(m.text, ref))
    const extra = (month: string) => own.filter((m) => m.nr === '1620' && m.month === month).reduce((n, m) => n + (m.amount ?? 0), 0)
    const ends = [final.end, last.end].filter((d): d is IsoDate => d !== null).sort()[0] ?? null
    const running = (day: IsoDate) => day >= final.start && (!ends || day <= ends)
    const add = (reason: PensionReason, day: IsoDate, p: PensionPart, own: Pick<PensionNotice, 'insurer' | 'start' | 'amount'>, capital: PensionNotice['capital'] = null) => {
      if (day.slice(0, 7) >= i.since && day <= endOfMonth(addMonths(i.today, 3))) list.push({ reason, ref, day, ...own, capital, aid: p.aid, ownPart: p.ownPart })
    }

    let known = null as Reported | null
    const days = [final.start, ...i.changes, ...own.filter((m) => m.nr === '1620').flatMap((m) => [firstOf(m.month), after(m.month)])]
    for (const day of [...new Set(days)].filter(running).sort()) {
      const { part, insurer } = at(day, ref)
      if (!part) continue
      const amount = part.amount + extra(day.slice(0, 7))
      if (!amount) continue
      const same = known?.insurer === insurer
      // The insurer changed: the end goes to the old one, the beginning to the new one.
      if (known && !same) add('3', addDays(day, -1), part, { insurer: known.insurer, start: known.start, amount: null })
      const now: Reported | null = insurer ? { insurer, start: same ? known!.start : day, amount, aid: part.aid } : null
      if (now && !same) add('1', day, part, { insurer: now.insurer, start: day, amount })
      else if (now && (amount !== known!.amount || part.aid !== known!.aid) && part.answer?.changes !== false) add('2', day, part, { insurer: now.insurer, start: now.start, amount })
      known = now
    }
    if (ends && known) add('3', ends, final, { insurer: known.insurer, start: known.start, amount: null })

    for (const m of own.filter((x) => x.nr === '1640' && x.amount)) {
      const { part = final, insurer } = at(endOfMonth(firstOf(m.month)), ref)
      const from = after(m.month)
      if (insurer) add('1', i.payDate(m.month), part, { insurer, start: from, amount: null }, { amount: m.amount!, paid: i.payDate(m.month), from, to: addDays(addMonths(from, law.kapitalMonate), -1) })
    }
  }
  return list.sort((a, b) => a.day.localeCompare(b.day) || b.reason.localeCompare(a.reason))
}
