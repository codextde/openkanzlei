import { formatDate } from '../../../../core/dates.ts'
import { revenueOf } from '../../../../core/einvoice/sales.ts'
import { extraOn } from '../../../../core/industry/developer/plan.ts'
import type { EntryInput } from '../../../../core/ledger/types.ts'
import { sum } from '../../../../core/money.ts'
import { type Db, json } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { getDoc } from '../../invoicing/docs.ts'
import { getChart } from '../../ledger/chart.ts'
import { type EntryRow, onPosted, post } from '../../ledger/service.ts'
import { devAccount } from './accounts.ts'
import { getSite, type Unit } from './sites.ts'

/** Received down payments without VAT, as the invoicing module books them. */
const received = { skr03: '1710', skr04: '3250' } as const
const originOf = (unitId: number) => `dev:claim:${unitId}`

interface Change { date: string; on: boolean }
/** Days on which a final invoice of the unit came into the books or left them. */
function invoiced(db: Db, clientId: number, u: Unit): Change[] {
  const ids = [...u.earlierDocIds, ...(u.finalDocId ? [u.finalDocId] : [])].filter((id) => db.value('SELECT id FROM salesDocs WHERE id = ? AND clientId = ?', [id, clientId]))
  return ids.map((id) => getDoc(db, clientId, id)).filter((d) => d.status !== 'draft').flatMap((d): Change[] => {
    const gone = d.status === 'cancelled' ? db.value<string>("SELECT date FROM salesDocs WHERE clientId = ? AND sourceId = ? AND kind = 'cancel' AND status = 'final'", [clientId, d.id]) : null
    return [{ date: d.date, on: true }, ...(gone ? [{ date: gone, on: false }] : [])]
  })
}

export interface Claim {
  /** Price of a unit that was handed over in the year without a final invoice by its end. */
  amount: number
  /** What the buyer had paid of it. */
  paid: number
}
/** § 252 Abs. 1 Nr. 4 HGB: the revenue belongs to the year of the handover, whenever the invoice is written. */
export function claimOf(db: Db, c: Client, u: Unit, fy: Pick<FiscalYear, 'start' | 'end'>): Claim {
  const none = { amount: 0, paid: 0 }
  if (!u.handoverOn || u.handoverOn < fy.start || u.handoverOn > fy.end) return none
  if (invoiced(db, c.id, u).filter((x) => x.date <= fy.end).reduce((n, x) => n + (x.on ? 1 : -1), 0) > 0) return none
  const nr = getChart(db, c).std(received[c.chart])
  const paid = db.all<{ docId: number }>('SELECT docId FROM devStages WHERE unitId = ? AND clientId = ? AND docId IS NOT NULL', [u.id, c.id]).map(({ docId }) =>
    db.value<number>('SELECT COALESCE(SUM(p.credit - p.debit), 0) FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND p.account = ? AND p.date <= ? AND e.origin LIKE ?', [c.id, nr, fy.end, `advance:${docId}:%`]) ?? 0)
  return { amount: u.price + extraOn(u.extras, fy.end), paid: sum(paid) }
}

/** Closing entries for it: revenue against a claim, and the down payments off that claim. */
export function claimEntries(db: Db, c: Client, u: Unit, fy: FiscalYear): EntryInput[] {
  const { amount, paid } = claimOf(db, c, u, fy)
  if (!amount) return []
  const chart = getChart(db, c)
  const claim = devAccount(c, 'claim')
  const site = getSite(db, c.id, u.siteId).nr
  const base = { date: fy.end, phase: 'close' as const, side: 'S' as const, origin: originOf(u.id) }
  const name = `${site} ${u.nr}, Übergabe ${formatDate(u.handoverOn!)}`
  return [
    // Exempt sales belong into the return of the year too (Kz 48). With the option the VAT follows the invoice, § 13b Abs. 2 UStG.
    { ...base, amount, account: claim, contra: chart.std(revenueOf(u.sale === 'option' ? 'reverse' : 'exempt', 0, c.chart).account), text: `Umsatz ${name}`.slice(0, 60), cost2: site, ...(u.sale === 'option' ? { taxKey: '40' } : {}) },
    ...(paid > 0 ? [{ ...base, amount: paid, account: chart.std(received[c.chart]), contra: claim, text: `Anzahlungen ${name}`.slice(0, 60), taxKey: '40' }] : []),
  ]
}

const live = 'NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id)'
/** Takes the claim out of the books when the final invoice arrives, and puts it back when that one is cancelled. */
function settle(db: Db, c: Client, unitId: number, date: string, open: boolean, userId: number | null): void {
  const all = db.all<EntryRow>(`SELECT e.* FROM entries e WHERE e.clientId = ? AND e.origin = ? AND ${live} ORDER BY e.id`, [c.id, originOf(unitId)])
  const signed = (e: EntryRow) => (e.reversal ? -e.amount : e.amount)
  const due = all.filter((e) => e.phase === 'close').flatMap((e): EntryInput[] => {
    const now = sum(all.filter((x) => x.account === e.account && x.contra === e.contra).map(signed))
    if (now === (open ? e.amount : 0)) return []
    const { amount, side, account, contra, taxKey, cost2, text, origin } = e
    return [{ date, amount, side, account, contra, taxKey, cost2, text, origin, reversal: !open }]
  })
  if (!due.length) return
  const ids = post(db, c.id, due, { userId, origin: 'closing', batchName: 'Übergebene Einheiten' })
  const fyId = all.find((e) => e.phase === 'close')!.fiscalYearId
  const known = json<number[]>(db.value<string>('SELECT entryIds FROM devValuations WHERE clientId = ? AND fiscalYearId = ?', [c.id, fyId]) ?? '[]', [])
  db.run('UPDATE devValuations SET entryIds = ? WHERE clientId = ? AND fiscalYearId = ?', [JSON.stringify([...known, ...ids]), c.id, fyId])
}
/** The closing of a year is often booked when the final invoice of the next year is there already. */
export function replay(db: Db, c: Client, u: Unit, fy: FiscalYear, userId: number | null): void {
  for (const x of invoiced(db, c.id, u).filter((x) => x.date > fy.end).sort((a, b) => a.date.localeCompare(b.date) || Number(a.on) - Number(b.on))) settle(db, c, u.id, x.date, !x.on, userId)
}

onPosted((db, { client: c, entry }) => {
  const reversed = /^reversal:(\d+)$/.exec(entry.origin ?? '')?.[1]
  const origin = reversed ? db.value<string>('SELECT origin FROM entries WHERE id = ? AND clientId = ?', [Number(reversed), c.id]) : entry.origin
  const docId = Number(/^invoice:(\d+)$/.exec(origin ?? '')?.[1] ?? 0)
  const unitId = docId ? db.value<number>('SELECT id FROM devUnits WHERE clientId = ? AND finalDocId = ?', [c.id, docId]) : null
  if (unitId) settle(db, c, unitId, entry.date, Boolean(reversed), entry.createdBy)
})
