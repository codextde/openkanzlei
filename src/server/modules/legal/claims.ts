import { z } from 'zod'
import { addMonths, formatDate, today } from '../../../core/dates.ts'
import { claimKinds, claimStatement, costKinds, interestModes, paymentPlan } from '../../../core/legal/claim.ts'
import { type TitleKind, titleKinds } from '../../../core/legal/labels.ts'
import { computePeriod, type LimitationKind, limitationEnd, limitationKinds, periodRule } from '../../../core/legal/periods.ts'
import { visibleClients } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx, zCents, zDate, zId } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { type DeadlineRow, logDeadline, setDeadline } from '../practice/service.ts'
import { desk, matterOf, type MatterRow, openMatter, partOf } from './base.ts'
import { claimEntries, type ClaimRow, type Plan, suspensionsOf } from './claimData.ts'
import { addNote, partiesOf } from './matters.ts'

const keys = <K extends string>(record: Record<K, unknown>) => Object.keys(record) as [K, ...K[]]
const zEntry = z.object({
  date: zDate, kind: z.enum(keys(claimKinds)), text: z.string().trim().min(2, 'Text fehlt').max(200), amount: zCents.positive('Betrag fehlt'), interest: z.enum(keys(interestModes)).default('none'), rate: z.number().min(0).max(100).nullable().default(null), interestFrom: zDate.nullable().default(null), credit: z.enum(['law', 'principal']).default('law'), costKind: z.enum(keys(costKinds)).nullable().default(null),
})
const claimFields = {
  title: z.string().trim().min(2, 'Bitte benennen').max(160), debtorId: zId.nullable(), catalogue: z.number().int().min(1).max(99).nullable(), reason: z.string().trim().max(300).nullable(), creditOrder: z.enum(['law', 'loan']),
  limitation: z.enum(keys(limitationKinds)), limitationFrom: zDate, suspensions: z.array(z.object({ from: zDate, to: zDate.nullable() })).max(20),
  orderRef: z.string().trim().max(40).nullable(), orderServed: zDate.nullable(),
  titleKind: z.enum(keys(titleKinds)).nullable(), titleDate: zDate.nullable(), titleRef: z.string().trim().max(60).nullable(), titleCourt: z.string().trim().max(160).nullable(),
}

export const limitationOf = (row: Pick<ClaimRow, 'limitation' | 'limitationFrom' | 'suspensions'>) => limitationEnd(row.limitation, row.limitationFrom, suspensionsOf(row))

/** The end of the limitation stands in the deadline book until the claim is titled, paid or given up. */
export function watchLimitation(db: Db, matter: MatterRow, claim: ClaimRow, userId: number | null): void {
  const ref = `legal:${matter.id}:limitation:${claim.id}`
  const { end } = limitationOf(claim)
  if (claim.status === 'open' && end && end >= today()) return void setDeadline(db, { clientId: matter.clientId, kind: 'court', title: `Verjährung: ${claim.title}, ${matter.number}`.slice(0, 160), due: end, strict: true, ref, userId: matter.userId })
  const row = db.one<DeadlineRow>("SELECT * FROM deadlines WHERE ref = ? AND status IN ('open','check')", [ref])
  if (!row) return
  db.update('deadlines', row.id, { status: 'void' })
  logDeadline(db, row.id, 'struck', userId, claim.status !== 'open' ? 'Forderung erledigt' : end ? 'Verjährung neu berechnet, liegt in der Vergangenheit' : 'Verjährung gehemmt')
}

/** Six months for the Vollstreckungsbescheid from the day the Mahnbescheid was served (§ 701 ZPO). */
function watchOrder(db: Db, matter: MatterRow, claim: ClaimRow, userId: number | null): void {
  const ref = `legal:${matter.id}:order:${claim.id}`
  if (claim.orderServed && !claim.titleKind && claim.status === 'open') return void setDeadline(db, { clientId: matter.clientId, kind: 'court', title: `Vollstreckungsbescheid beantragen: ${claim.title}, ${matter.number}`.slice(0, 160), due: computePeriod(periodRule('antragVb')!, claim.orderServed, matter.state).due, strict: true, ref, userId: matter.userId })
  const row = db.one<DeadlineRow>("SELECT * FROM deadlines WHERE ref = ? AND status IN ('open','check')", [ref])
  if (!row) return
  db.update('deadlines', row.id, { status: 'void' })
  logDeadline(db, row.id, 'struck', userId, claim.titleKind ? 'Titel liegt vor' : 'Mahnbescheid erledigt')
}

export interface ClaimView extends Omit<ClaimRow, 'suspensions' | 'plan'> {
  matterNumber: string
  matterTitle: string
  clientId: number
  clientName: string
  debtor: string | null
  principal: number
  total: number
  paid: number
  limitationEnd: string | null
  /** Instalments due by now that did not come in. */
  behind: number
}
/** Instalments agreed until today less everything paid since the plan began. */
export function planBehind(plan: Plan | null, payments: { date: string; amount: number }[], total: number, on: string): number {
  if (!plan) return 0
  let due = 0
  for (let n = 0; n < 240 && addMonths(plan.first, n) <= on; n++) due += plan.monthly
  const paid = payments.filter((p) => p.date >= addMonths(plan.first, -1)).reduce((n, p) => n + p.amount, 0)
  return Math.max(0, Math.min(due - paid, total))
}

export const claimApi = {
  claims: desk('read', { state: z.enum(['open', 'all']).default('open') }, (c, i) =>
    readRows('Forderung', c.db.all<ClaimRow & { matterNumber: string; matterTitle: string; clientId: number; clientName: string; debtor: string | null }>(
      `SELECT x.*, m.number AS matterNumber, m.title AS matterTitle, m.clientId, c.name AS clientName, p.name AS debtor FROM legalClaims x JOIN legalMatters m ON m.id = x.matterId JOIN clients c ON c.id = m.clientId LEFT JOIN legalParties p ON p.id = x.debtorId
       WHERE m.clientId IN (SELECT value FROM json_each($seen)) AND ($state = 'all' OR x.status = 'open') ORDER BY x.id DESC`, { seen: JSON.stringify(visibleClients(c.db, c.user, 'kanzlei:read')), state: i.state },
    ), ({ suspensions, plan, ...x }): ClaimView => {
      const entries = claimEntries(c.db, x.id)
      const s = claimStatement(entries, today(), x.creditOrder)
      return { ...x, principal: s.principal, total: s.total, paid: s.paid, limitationEnd: limitationOf({ ...x, suspensions }).end, behind: planBehind(plan ? (JSON.parse(plan) as Plan) : null, entries.filter((e) => e.kind === 'payment'), s.total, today()) }
    })),
  claim: desk('read', { id: zId }, (c, i) => {
    const row = partOf<ClaimRow>(c, 'legalClaims', i.id, 'Diese Forderung', 'read')
    const matter = matterOf(c, row.matterId, 'read')
    return { ...row, suspensions: suspensionsOf(row), plan: row.plan ? readRow('Forderung', row, (r) => JSON.parse(r.plan!) as Plan) : null, entries: claimEntries(c.db, row.id), debtors: partiesOf(c.db, matter.id).filter((p) => p.role === 'opponent').map((p) => ({ id: p.id, name: p.name })), matter: { id: matter.id, number: matter.number, title: matter.title, clientId: matter.clientId, closed: matter.status === 'closed' }, limitationEnd: limitationOf(row).end }
  }),
  addClaim: desk('write', { matterId: zId, title: claimFields.title, debtorId: claimFields.debtorId, entries: z.array(zEntry).min(1, 'Bitte die Hauptforderung eintragen').max(100), reason: claimFields.reason.default(null), catalogue: claimFields.catalogue.default(null), limitation: claimFields.limitation.default('regular'), limitationFrom: zDate }, (c, i) => {
    const matter = openMatter(c, i.matterId)
    checkDebtor(c, matter.id, i.debtorId)
    return c.db.tx(() => {
      const id = addClaim(c.db, matter, i, c.user.id)
      c.audit('create', 'legalClaim', id, { matterId: matter.id, title: i.title })
      return { id }
    })
  }),
  saveClaim: desk('write', { id: zId, ...z.object(claimFields).partial().shape, plan: z.object({ first: zDate, monthly: zCents.positive('Rate fehlt') }).nullable().optional(), status: z.enum(['open', 'paid', 'stopped']).optional() }, (c, { id, suspensions, plan, ...i }) => {
    const row = partOf<ClaimRow>(c, 'legalClaims', id, 'Diese Forderung')
    const matter = openMatter(c, row.matterId)
    checkDebtor(c, matter.id, i.debtorId)
    if (plan && paymentPlan(claimEntries(c.db, id), plan.first, plan.monthly, today(), row.creditOrder).endless) throw new AppError('Mit dieser Rate wird die Forderung in zehn Jahren nicht getilgt. Bitte eine höhere Rate wählen.', 'monthly')
    c.db.tx(() => {
      c.db.update('legalClaims', id, { ...i, suspensions: suspensions === undefined ? undefined : JSON.stringify(suspensions), plan: plan === undefined ? undefined : plan === null ? null : JSON.stringify(plan) })
      const saved = c.db.one<ClaimRow>('SELECT * FROM legalClaims WHERE id = ?', [id])!
      watchLimitation(c.db, matter, saved, c.user.id)
      watchOrder(c.db, matter, saved, c.user.id)
      // § 212 Abs. 1 Nr. 1 BGB
      if (plan) addNote(c.db, matter.id, 'note', `Ratenzahlung vereinbart: ${row.title}, erste Rate am ${formatDate(plan.first)}. Ein Anerkenntnis lässt die Verjährung neu beginnen (§ 212 BGB).`, c.user.id)
      c.audit('update', 'legalClaim', id, { ...i, plan, suspensions })
    })
    return true
  }),
  saveClaimEntry: desk('write', { id: zId.optional(), claimId: zId, ...zEntry.shape }, (c, { id, ...i }) => {
    const claim = partOf<ClaimRow>(c, 'legalClaims', i.claimId, 'Diese Forderung')
    if (i.date > today()) throw new AppError('Der Tag liegt in der Zukunft.', 'date')
    if (i.interest === 'fixed' && !i.rate) throw new AppError('Bitte den Zinssatz eintragen.', 'rate')
    const values = { ...i, ...(i.kind === 'payment' || i.kind === 'interest' ? { interest: 'none', rate: null, interestFrom: null } : {}), costKind: i.kind === 'cost' ? i.costKind : null }
    return c.db.tx(() => {
      if (id) {
        if (c.db.value('SELECT claimId FROM legalClaimEntries WHERE id = ?', [id]) !== claim.id) throw new AppError('Diese Zeile gehört zu einer anderen Forderung.')
        c.db.update('legalClaimEntries', id, values)
      } else id = c.db.insert('legalClaimEntries', { ...values, createdAt: new Date().toISOString(), createdBy: c.user.id })
      c.audit('saveEntry', 'legalClaim', claim.id, { id, ...values })
      const total = closeWhenPaid(c, claim)
      return { id, total }
    })
  }),
  removeClaimEntry: desk('write', { id: zId }, (c, i) => {
    const row = c.db.one<{ id: number; claimId: number }>('SELECT * FROM legalClaimEntries WHERE id = ?', [i.id])
    if (!row) throw new AppError('Diese Zeile gibt es nicht.', undefined, 404)
    partOf<ClaimRow>(c, 'legalClaims', row.claimId, 'Diese Forderung')
    if (c.db.value<number>('SELECT COUNT(*) FROM legalClaimEntries WHERE claimId = ?', [row.claimId]) === 1) throw new AppError('Die letzte Zeile bleibt. Eine erledigte Forderung lässt sich abschließen.')
    c.db.remove('legalClaimEntries', row.id)
    c.audit('removeEntry', 'legalClaim', row.claimId, row)
    return true
  }),
}

/** What is still owed; a claim with nothing left is closed. */
function closeWhenPaid(c: Ctx, claim: ClaimRow): number {
  const { total } = claimStatement(claimEntries(c.db, claim.id), today(), claim.creditOrder)
  if (total <= 0 && claim.status === 'open') {
    c.db.update('legalClaims', claim.id, { status: 'paid' })
    watchLimitation(c.db, openMatter(c, claim.matterId), { ...claim, status: 'paid' }, c.user.id)
  }
  return total
}
/** Money that came in on the Anderkonto, credited to the claim account of the same matter. */
export function creditClaim(c: Ctx, matterId: number, claimId: number, p: { date: string; amount: number; text: string }): void {
  const claim = partOf<ClaimRow>(c, 'legalClaims', claimId, 'Diese Forderung')
  if (claim.matterId !== matterId) throw new AppError('Diese Forderung gehört zu einer anderen Akte.', 'claimId')
  c.db.insert('legalClaimEntries', { claimId, kind: 'payment', ...p, createdAt: new Date().toISOString(), createdBy: c.user.id })
  closeWhenPaid(c, claim)
}
function checkDebtor(c: Ctx, matterId: number, debtorId: number | null | undefined): void {
  if (debtorId && !c.db.value("SELECT id FROM legalParties WHERE id = ? AND matterId = ? AND role = 'opponent'", [debtorId, matterId])) throw new AppError('Der Schuldner muss als Gegner in dieser Akte stehen.', 'debtorId')
}
export function addClaim(db: Db, matter: MatterRow, i: { title: string; debtorId: number | null; entries: z.input<typeof zEntry>[]; reason?: string | null; catalogue?: number | null; limitation?: LimitationKind; limitationFrom: string; titleKind?: TitleKind; titleDate?: string; titleRef?: string; titleCourt?: string; plan?: Plan }, userId: number | null): number {
  const { entries, plan, ...claim } = i
  const now = new Date().toISOString()
  const id = db.insert('legalClaims', { matterId: matter.id, ...claim, plan: plan ? JSON.stringify(plan) : null, createdAt: now, createdBy: userId })
  for (const e of entries) db.insert('legalClaimEntries', { claimId: id, ...e, createdAt: now, createdBy: userId })
  watchLimitation(db, matter, db.one<ClaimRow>('SELECT * FROM legalClaims WHERE id = ?', [id])!, userId)
  return id
}
