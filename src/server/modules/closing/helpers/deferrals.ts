import { z } from 'zod'
import { type Deferral as Terms, deferralChange, smallDeferral } from '../../../../core/closing/accruals.ts'
import { formatDate, year } from '../../../../core/dates.ts'
import type { Cents } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, zCents, zDate, zId } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { closingAccount } from './accounts.ts'
import type { Helper, HelperScope } from './frame.ts'

export const zDeferral = z.object({
  side: z.enum(['active', 'passive']), title: z.string().trim().min(2, 'Bezeichnung fehlt').max(120), amount: zCents.positive(), start: zDate, end: zDate, byDay: z.boolean().default(false),
  account: z.string().regex(/^\d{4,8}$/, 'Konto fehlt'), booked: zDate, entryId: zId.nullable().default(null),
})
export type DeferralInput = z.output<typeof zDeferral>
export interface Deferral extends DeferralInput {
  id: number
  opening: Cents
  closing: Cents
  change: Cents
}

const terms = (d: DeferralInput): Terms => ({ amount: d.amount, start: d.start, end: d.end, byDay: d.byDay, booked: d.booked })

/** Items that still matter in a year: deferred before or during it. */
export function deferrals(db: Db, fy: FiscalYear): Deferral[] {
  return db
    .all<Omit<DeferralInput, 'byDay'> & { id: number; byDay: number }>('SELECT * FROM closingDeferrals WHERE clientId = ? AND booked <= ? AND "end" >= ? ORDER BY side, start, id', [fy.clientId, fy.end, fy.start])
    .map((r) => {
      const d = { ...r, byDay: Boolean(r.byDay) }
      return { ...d, ...deferralChange(terms(d), fy) }
    })
}

export function saveDeferral(db: Db, clientId: number, input: DeferralInput, id?: number): number {
  if (input.end < input.start) throw new AppError('Das Ende liegt vor dem Beginn.', 'end')
  if (!id) return db.insert('closingDeferrals', { ...input, clientId })
  if (!db.value('SELECT id FROM closingDeferrals WHERE id = ? AND clientId = ?', [id, clientId])) throw new AppError('Diese Abgrenzung gibt es nicht.')
  db.update('closingDeferrals', id, input)
  return id
}

export interface DeferralHint {
  entryId: number
  date: string
  text: string | null
  account: string
  name: string
  amount: Cents
}
/** Costs that often reach into the next year and are not on the list yet: by the name of the account or a text that names the next year. */
export function deferralHints(s: HelperScope): DeferralHint[] {
  const next = String(year(s.fy.end) + 1)
  const often = /versicherung|kfz-steuer|kfz-versicherung|beiträge|wartung|lizenz|leasing-sonder/i
  const costs = new Map(s.chart.all().filter((a) => a.kind === 'expense').map((a) => [a.nr, a.name]))
  const rows = s.db.all<Omit<DeferralHint, 'name'>>(
    `SELECT e.id AS entryId, e.date, e.text, p.account, p.debit AS amount FROM postings p JOIN entries e ON e.id = p.entryId
     WHERE p.clientId = $clientId AND p.fiscalYearId = $year AND p.phase = 'run' AND p.book = 'all' AND p.debit >= 10000 AND e.date > $from AND e.reversal = 0 AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id)
       AND NOT EXISTS (SELECT 1 FROM closingDeferrals d WHERE d.entryId = e.id) ORDER BY p.debit DESC`,
    { clientId: s.client.id, year: s.fy.id, from: s.fy.start },
  )
  // What comes every month belongs to its month, also when the text names the month.
  const kind = (r: { account: string; text: string | null }) => `${r.account}|${r.text?.replace(/[\d./]+/g, '')}`
  const seen = Map.groupBy(rows, kind)
  return rows
    .filter((r) => seen.get(kind(r))!.length <= 2)
    .filter((r) => costs.has(r.account) && (r.text?.includes(next) || (often.test(costs.get(r.account)!) && !/monat|abschlag|rate/i.test(r.text ?? ''))))
    .slice(0, 12)
    .map((r) => ({ ...r, name: costs.get(r.account)! }))
}

export const deferralHelper: Helper<Record<string, never>> = {
  title: 'Rechnungsabgrenzung', law: '§ 250 HGB, § 5 Abs. 5 EStG', applies: (c) => c.profitMethod === 'bilanz', input: z.object({}),
  plan(s) {
    const list = deferrals(s.db, s.fy)
    const balance = { active: closingAccount(s.client, s.chart, 'prepaid'), passive: closingAccount(s.client, s.chart, 'deferredIncome') }
    const small = list.filter((d) => d.amount <= smallDeferral && d.closing > 0)
    return {
      steps: list.map((d) => ({ label: `${d.title}, ${formatDate(d.start)} bis ${formatDate(d.end)}`, amount: d.closing, text: d.opening ? 'mit Vortrag' : undefined })),
      drafts: list.map((d) => ({
        key: String(d.id), amount: d.change, text: `Abgrenzung ${d.title}`,
        ...(d.side === 'active' ? { debit: balance.active, credit: d.account } : { debit: d.account, credit: balance.passive }),
      })),
      notes: small.length ? [`${small.length === 1 ? 'Ein Posten liegt' : `${small.length} Posten liegen`} bei höchstens 800 €. Steuerlich darf man darauf verzichten, dann aber bei allen Fällen des Jahres (§ 5 Abs. 5 Satz 2 EStG).`] : [],
    }
  },
}
