import { z } from 'zod'
import { today } from '../../../../core/dates.ts'
import { figures, finalInvoice, type ProjectFigures, steps } from '../../../../core/industry/construction/project.ts'
import { buildRate } from '../../../../core/industry/construction/rates.ts'
import { percentOf, round, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client, type ClientCtx, zCents, zDate, zId } from '../../../module.ts'
import { requireCenter } from '../../costing/centers.ts'
import { type Project, projects } from '../../costing/units.ts'
import { store } from '../../costing/assignments.ts'
import { getDoc, getPartner, saveDraft, type SalesDoc, zDoc } from '../../invoicing/docs.ts'
import { emptyLine } from '../../../../core/einvoice/sales.ts'
import { onPosted } from '../../ledger/service.ts'
import { items } from '../../opos/service.ts'
import { requirePack } from '../store.ts'
import { buildAccount } from './accounts.ts'

export interface BuildProject {
  id: number
  clientId: number
  nr: string
  partnerId: number | null
  contract: number
  estimate: number
  percentDone: number | null
  /** The customer is a builder and owes the VAT, § 13b UStG. */
  reverse: number
  /** The customer is a private person: 90 % cap, statement for the tax return. */
  consumer: number
  retentionPercent: number
  warrantyMonths: number
  acceptedOn: string | null
  finalDocId: number | null
  finalDoc1: string | null
  note: string | null
}
interface Supplement { id: number; date: string; text: string; amount: number; agreedOn: string | null }
interface StepRow { id: number; text: string; percent: number | null; amount: number | null; dueDate: string | null; docId: number | null; doc1: string | null }

export type BillState = 'planned' | 'draft' | 'open' | 'partial' | 'paid' | 'missing'
export interface Billed {
  doc1: string | null
  docId: number | null
  state: BillState
  date: string | null
  net: number
  tax: number
  /** Gross amount that came in as money, retentions left out. */
  paid: number
  months: { month: string; paid: number }[]
}

export const vatRate = 19
export function getProject(db: Db, clientId: number, id: number): BuildProject {
  const row = db.one<BuildProject>('SELECT * FROM buildProjects WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Dieses Projekt gibt es nicht.', undefined, 404)
  return row
}

/** Invoices of a customer as the open items know them: amount, and the money that came in per month. */
export function billBook(db: Db, c: Client) {
  const kept = [buildAccount(c, 'customerPerformance'), buildAccount(c, 'customerWarranty')]
  const claims = Map.groupBy(items(db, c.id, { kind: 'customer', settled: true }).filter((i) => i.amount > 0 && i.doc1), (i) => `${i.partnerId} ${i.doc1}`)
  const money = db.all<{ debitId: number; month: string; amount: number }>(
    `SELECT m.debitId, substr(i.date, 1, 7) AS month, SUM(m.amount) AS amount FROM opMatches m JOIN opItems i ON i.id = m.creditId JOIN entries e ON e.id = i.entryId
     WHERE m.clientId = ? AND m.until IS NULL AND e.account NOT IN (?, ?) AND e.contra NOT IN (?, ?) GROUP BY 1, 2`, [c.id, ...kept, ...kept])
  const byItem = Map.groupBy(money, (m) => m.debitId)
  return (partnerId: number | null, doc1: string) => {
    const list = claims.get(`${partnerId} ${doc1}`) ?? []
    const months = new Map<string, number>()
    for (const i of list) for (const m of byItem.get(i.id) ?? []) months.set(m.month, (months.get(m.month) ?? 0) + m.amount)
    return { found: list.length > 0, date: list[0]?.date ?? null, gross: sum(list.map((i) => i.amount)), open: sum(list.map((i) => i.open)), months: [...months].map(([month, paid]) => ({ month, paid })).sort((a, b) => a.month.localeCompare(b.month)) }
  }
}

export function billed(db: Db, c: Client, p: Pick<BuildProject, 'partnerId' | 'reverse'>, link: { docId: number | null; doc1: string | null }, planned: number, book: ReturnType<typeof billBook>): Billed {
  const rate = p.reverse ? 0 : vatRate
  const doc = link.docId ? getDoc(db, c.id, link.docId) : null
  const none = { months: [], paid: 0, net: planned, tax: percentOf(planned, rate), date: null }
  if (doc?.status === 'cancelled') return { ...none, docId: doc.id, doc1: doc.number, state: 'planned' }
  if (doc?.status === 'draft') return { ...none, docId: doc.id, doc1: null, state: 'draft', net: doc.net, tax: doc.tax, date: doc.date }
  const doc1 = doc?.number ?? link.doc1
  if (!doc1) return { ...none, docId: null, doc1: null, state: 'planned' }
  const entry = book(p.partnerId, doc1)
  if (!entry.found) return { ...none, docId: doc?.id ?? null, doc1, state: 'missing', ...(doc ? { net: doc.net, tax: doc.tax, date: doc.date } : {}) }
  const net = doc?.net ?? round((entry.gross * 100) / (100 + rate))
  const paid = sum(entry.months.map((m) => m.paid))
  return { docId: doc?.id ?? null, doc1, date: doc?.date ?? entry.date, net, tax: doc?.tax ?? entry.gross - net, paid, months: entry.months, state: entry.open <= 0 ? 'paid' : paid > 0 ? 'partial' : 'open' }
}

export interface ProjectSheet extends BuildProject, ProjectFigures {
  name: string
  partner: string | null
  start: string | null
  end: string | null
  cost: Pick<Project, 'material' | 'wages' | 'other' | 'overhead' | 'revenue'>
  costTotal: number
  billedNet: number
  supplements: Supplement[]
  agreed: number
  offered: number
  steps: (StepRow & { net: number; bill: Billed })[]
  final: Billed | null
}

export function projectSheets(db: Db, c: Client, only?: number): ProjectSheet[] {
  const rows = db.all<BuildProject>('SELECT * FROM buildProjects WHERE clientId = $clientId AND ($id IS NULL OR id = $id) ORDER BY nr', { clientId: c.id, id: only ?? null })
  if (!rows.length) return []
  const known = new Map(projects(db, c).map((p) => [p.nr, p]))
  const book = billBook(db, c)
  const all = <T>(table: string) => Map.groupBy(db.all<T & { projectId: number }>(`SELECT * FROM ${table} WHERE clientId = ? ORDER BY id`, [c.id]), (r) => r.projectId)
  const [supplements, plan] = [all<Supplement>('buildSupplements'), all<StepRow>('buildSteps')]
  return rows.map((p) => {
    const unit = known.get(p.nr)
    const cost = { material: unit?.material ?? 0, wages: unit?.wages ?? 0, other: unit?.other ?? 0, overhead: unit?.overhead ?? 0, revenue: unit?.revenue ?? 0 }
    const costTotal = cost.material + cost.wages + cost.other + cost.overhead
    const more = supplements.get(p.id) ?? []
    const agreed = sum(more.filter((s) => s.agreedOn).map((s) => s.amount))
    const list = plan.get(p.id) ?? []
    const amounts = steps(p.contract + agreed, list)
    const bills = list.map((s, i) => ({ ...s, net: amounts[i]!, bill: billed(db, c, p, s, amounts[i]!, book) }))
    const final = p.finalDocId || p.finalDoc1 ? billed(db, c, p, { docId: p.finalDocId, doc1: p.finalDoc1 }, p.contract + agreed, book) : null
    // On a cash basis a down payment is revenue already, with a balance sheet it waits as a liability until the final invoice.
    const advances = c.profitMethod === 'bilanz' && !['open', 'partial', 'paid'].includes(final?.state ?? '') ? sum(bills.filter((b) => ['open', 'partial', 'paid'].includes(b.bill.state)).map((b) => b.bill.net)) : 0
    const billedNet = cost.revenue + advances
    return {
      ...p, name: unit?.name ?? 'Nicht angelegt', partner: p.partnerId ? getPartner(db, c.id, p.partnerId).name : null, start: unit?.start ?? null, end: unit?.end ?? null, cost, costTotal, billedNet,
      supplements: more, agreed, offered: sum(more.filter((s) => !s.agreedOn).map((s) => s.amount)), steps: bills, final,
      ...figures({ contract: p.contract, supplements: agreed, cost: costTotal, estimate: p.estimate, percentDone: p.percentDone, billed: billedNet, accepted: p.acceptedOn !== null && p.acceptedOn <= today() }),
    }
  })
}

/** Net of all advance invoices in percent of the order value; consumers may be asked for 90 %. */
export const advanceShare = (p: ProjectSheet): number => (p.orderValue > 0 ? round((sum(p.steps.filter((s) => s.bill.state !== 'planned').map((s) => s.bill.net)) * 100) / p.orderValue, 1) : 0)

function detail(db: Db, c: Client, id: number) {
  getProject(db, c.id, id)
  const p = projectSheets(db, c, id)[0]!
  const advances = p.steps.filter((s) => s.bill.doc1 && s.bill.state !== 'planned' && s.bill.state !== 'missing')
  const months = new Map<string, { month: string; paid: number; tax: number }>()
  for (const s of advances) {
    const gross = s.bill.net + s.bill.tax
    for (const m of s.bill.months) {
      const row = months.get(m.month) ?? { month: m.month, paid: 0, tax: 0 }
      row.paid += m.paid
      row.tax += gross ? round((s.bill.tax * m.paid) / gross) : 0
      months.set(m.month, row)
    }
  }
  return {
    ...p, advanceShare: advanceShare(p), cap: buildRate('consumerCap', today()),
    taxMonths: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
    check: finalInvoice({ orderValue: p.orderValue, vatRate: p.reverse ? 0 : vatRate, advances: advances.map((s) => ({ doc: s.bill.doc1!, net: s.bill.net, tax: s.bill.tax, paid: s.bill.paid })) }),
  }
}

const line = (name: string, details: string, net: number, reverse: number) => ({ ...emptyLine(), name, details, unit: 'LS', unitPrice: net, rate: reverse ? 0 : vatRate })

function draft(db: Db, c: Client, p: ProjectSheet, kind: 'advance' | 'final', lines: ReturnType<typeof line>[], advances: SalesDoc['advances'], userId: number | null): number {
  if (!p.partnerId) throw new AppError('Bitte zuerst den Kunden des Projekts eintragen.', 'partnerId')
  const doc = zDoc.parse({ date: today(), partnerId: p.partnerId, taxCase: p.reverse ? 'reverse' : 'domestic', intro: `Projekt ${p.nr}, ${p.name}`, ...(kind === 'final' ? { deliveryDate: p.acceptedOn ?? today() } : {}), lines })
  return saveDraft(db, c, doc, { kind, advances }, userId)
}

// The invoice gets its number later, in the invoicing module. Its revenue still has to reach the project.
onPosted((db, { client: c, entry }) => {
  const docId = Number(/^invoice:(\d+)$/.exec(entry.origin ?? '')?.[1] ?? 0)
  if (!docId || entry.cost2) return
  const nr = db.value<string>('SELECT nr FROM buildProjects WHERE clientId = ? AND finalDocId = ?', [c.id, docId])
  if (nr) store(db, c.id, entry.id, [{ cost1: entry.cost1, cost2: nr, share: 1 }], 'rule', entry.createdBy)
})

const pack = 'construction' as const
function mayInvoice(c: ClientCtx): void {
  requirePack(c.db, c.clientId, pack)
  if (!c.can('auftrag:write', c.clientId)) throw new AppError('Dafür brauchen Sie das Recht „Rechnungen schreiben“.', undefined, 403)
}
const zPercent = z.number().min(0).max(100)
export const projectApi = {
  buildProjects: client('rewe:read', {}, (c) => {
    requirePack(c.db, c.clientId, pack)
    const rows = projectSheets(c.db, c.client).map(({ supplements: _, steps: plan, ...p }) => ({ ...p, billsOpen: plan.filter((s) => ['open', 'partial'].includes(s.bill.state)).length }))
    const taken = new Set(rows.map((r) => r.nr))
    return { rows, units: projects(c.db, c.client).filter((u) => !taken.has(u.nr)).map((u) => ({ nr: u.nr, name: u.name, planRevenue: u.planRevenue, planCost: u.planCost })) }
  }),
  buildProject: client('rewe:read', { id: zId }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    return detail(c.db, c.client, i.id)
  }),
  buildSaveProject: client('rewe:write', {
    id: zId.optional(), nr: z.string().trim().min(1).max(36), name: z.string().trim().min(1).max(80), partnerId: zId.nullable(), contract: zCents.min(0), estimate: zCents.min(0), percentDone: zPercent.nullable(), reverse: z.boolean(), consumer: z.boolean(),
    retentionPercent: zPercent, warrantyMonths: z.number().int().min(0).max(360), acceptedOn: zDate.nullable(), finalDoc1: z.string().trim().max(36).nullable(), start: zDate.nullable(), note: z.string().max(2000).nullable(),
  }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    if (i.partnerId) getPartner(c.db, c.clientId, i.partnerId)
    if (i.reverse && i.consumer) throw new AppError('Eine Privatperson schuldet keine Umsatzsteuer nach § 13b UStG.', 'reverse')
    const max = buildRate('securityMax', today())
    if (i.retentionPercent > max) throw new AppError(`Mehr als ${max} % je Zahlung darf der Kunde nicht einbehalten (§ 17 Abs. 6 Nr. 1 VOB/B).`, 'retentionPercent')
    const { id, name, start, nr, partnerId, contract, estimate, percentDone, reverse, consumer, retentionPercent, warrantyMonths, acceptedOn, finalDoc1, note } = i
    const values = { nr, partnerId, contract, estimate, percentDone, reverse, consumer, retentionPercent, warrantyMonths, acceptedOn, finalDoc1, note }
    if (id) getProject(c.db, c.clientId, id)
    if (c.db.value('SELECT id FROM buildProjects WHERE clientId = ? AND nr = ? AND id <> ?', [c.clientId, i.nr, id ?? 0])) throw new AppError(`Das Projekt ${i.nr} gibt es schon.`, 'nr')
    return c.db.tx(() => {
      c.db.run('INSERT INTO costCenters (clientId, dimension, nr, name) VALUES (?, 2, ?, ?) ON CONFLICT (clientId, dimension, nr) DO UPDATE SET name = excluded.name', [c.clientId, i.nr, name])
      requireCenter(c.db, c.clientId, 2, i.nr)
      c.db.run(`INSERT INTO costCenterInfo (clientId, dimension, nr, type, partnerId, planRevenue, planCost, start, status) VALUES ($clientId, 2, $nr, 'Projekt', $partnerId, $contract, $estimate, $start, $status)
        ON CONFLICT (clientId, dimension, nr) DO UPDATE SET partnerId = excluded.partnerId, planRevenue = excluded.planRevenue, planCost = excluded.planCost, start = excluded.start, status = excluded.status`,
        { clientId: c.clientId, nr: i.nr, partnerId: i.partnerId, contract: i.contract, estimate: i.estimate, start, status: i.acceptedOn ? 'abgeschlossen' : 'laufend' })
      const saved = id ?? c.db.insert('buildProjects', { clientId: c.clientId, ...values })
      if (id) c.db.update('buildProjects', id, values)
      c.audit('save', 'buildProject', saved, i)
      return { id: saved }
    })
  }),
  /** The cost unit and everything booked on it stay. */
  buildRemoveProject: client('rewe:write', { id: zId }, (c, i) => {
    const p = getProject(c.db, c.clientId, i.id)
    c.db.remove('buildProjects', p.id)
    c.audit('delete', 'buildProject', p.id, { nr: p.nr })
  }),
  buildSaveSupplement: client('rewe:write', { id: zId.optional(), projectId: zId, date: zDate, text: z.string().trim().min(1).max(200), amount: zCents, agreedOn: zDate.nullable() }, (c, i) => {
    getProject(c.db, c.clientId, i.projectId)
    const { id, projectId, date, text, amount, agreedOn } = i
    if (id && !c.db.run('UPDATE buildSupplements SET date = ?, text = ?, amount = ?, agreedOn = ? WHERE id = ? AND clientId = ? AND projectId = ?', [date, text, amount, agreedOn, id, c.clientId, projectId]).changes) throw new AppError('Diesen Nachtrag gibt es nicht.')
    const saved = id ?? c.db.insert('buildSupplements', { clientId: c.clientId, projectId, date, text, amount, agreedOn })
    c.audit('save', 'buildSupplement', saved, i)
    return { id: saved }
  }),
  buildRemoveSupplement: client('rewe:write', { id: zId }, (c, i) => {
    c.audit('delete', 'buildSupplement', i.id)
    return c.db.run('DELETE FROM buildSupplements WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes > 0
  }),
  buildSavePlan: client('rewe:write', { projectId: zId, steps: z.array(z.object({ id: zId.optional(), text: z.string().trim().min(1).max(120), percent: zPercent.nullable(), amount: zCents.min(0).nullable(), dueDate: zDate.nullable(), doc1: z.string().trim().max(36).nullable() })).max(40) }, (c, i) => {
    getProject(c.db, c.clientId, i.projectId)
    const before = c.db.all<StepRow>('SELECT * FROM buildSteps WHERE projectId = ? AND clientId = ?', [i.projectId, c.clientId])
    const kept = new Set(i.steps.map((s) => s.id))
    for (const s of before) if (s.docId && !kept.has(s.id) && getDoc(c.db, c.clientId, s.docId).status === 'final') throw new AppError(`Zu „${s.text}“ gibt es schon eine Rechnung.`)
    for (const s of i.steps) if ((s.percent === null) === (s.amount === null)) throw new AppError('Jeder Abschlag braucht entweder Prozent oder einen Betrag.')
    c.db.tx(() => {
      c.db.run('DELETE FROM buildSteps WHERE projectId = ? AND clientId = ?', [i.projectId, c.clientId])
      for (const { id, ...s } of i.steps) c.db.insert('buildSteps', { clientId: c.clientId, projectId: i.projectId, ...s, docId: before.find((b) => b.id === id)?.docId ?? null, doc1: s.doc1 || null })
    })
    c.audit('save', 'buildPlan', i.projectId, i.steps)
  }),
  /** The next down payment as a draft of the invoicing module. */
  buildDraftAdvance: client('rewe:write', { stepId: zId }, (c, i) => {
    mayInvoice(c)
    const row = c.db.one<StepRow & { projectId: number }>('SELECT * FROM buildSteps WHERE id = ? AND clientId = ?', [i.stepId, c.clientId])
    if (!row) throw new AppError('Diesen Abschlag gibt es nicht.')
    const p = projectSheets(c.db, c.client, row.projectId)[0]!
    const step = p.steps.find((s) => s.id === row.id)!
    if (step.bill.state !== 'planned') throw new AppError('Diesen Abschlag haben Sie schon berechnet.')
    const cap = buildRate('consumerCap', today())
    if (p.consumer && percentOf(p.orderValue, cap) < sum(p.steps.filter((s) => s.bill.state !== 'planned').map((s) => s.bill.net)) + step.net) throw new AppError(`Von Verbrauchern dürfen Sie bis zur Abnahme höchstens ${cap} % der Auftragssumme verlangen (§ 650m Abs. 1 BGB).`)
    return c.db.tx(() => {
      const docId = draft(c.db, c.client, p, 'advance', [line(`Abschlag: ${step.text}`, step.percent ? `${step.percent.toLocaleString('de-DE')} % der Auftragssumme` : '', step.net, p.reverse)], [], c.user.id)
      c.db.update('buildSteps', step.id, { docId, doc1: null })
      c.audit('create', 'buildAdvance', docId, { step: step.id })
      return { docId }
    })
  }),
  /** Final invoice with contract, supplements and every down payment that came in. */
  buildDraftFinal: client('rewe:write', { id: zId }, (c, i) => {
    mayInvoice(c)
    const p = detail(c.db, c.client, i.id)
    if (p.final && p.final.state !== 'planned') throw new AppError('Zu diesem Projekt gibt es schon eine Schlussrechnung.')
    if (!p.acceptedOn) throw new AppError('Die Schlussrechnung kommt nach der Abnahme. Bitte zuerst den Tag der Abnahme eintragen.', 'acceptedOn')
    const typed = p.steps.filter((s) => s.bill.paid > 0 && !s.docId).map((s) => s.bill.doc1)
    if (typed.length) throw new AppError(`Die Abschläge ${typed.join(', ')} kommen aus einem anderen Programm. Bitte schreiben Sie dort auch die Schlussrechnung.`)
    const advances = p.steps.filter((s) => s.docId && s.bill.paid > 0).map((s) => {
      const { net, tax, paid, doc1, date } = s.bill
      const amount = round((tax * paid) / (net + tax))
      return { docId: s.docId!, number: doc1!, date: date!, gross: paid, taxes: [{ rate: p.reverse ? 0 : vatRate, basis: paid - amount, amount }] }
    })
    const lines = [line(p.name, 'Vertrag', p.contract, p.reverse), ...p.supplements.filter((s) => s.agreedOn).map((s) => line(s.text, 'Nachtrag', s.amount, p.reverse))]
    return c.db.tx(() => {
      const docId = draft(c.db, c.client, p, 'final', lines, advances, c.user.id)
      c.db.update('buildProjects', p.id, { finalDocId: docId, finalDoc1: null })
      c.audit('create', 'buildFinal', docId, { project: p.id })
      return { docId, unpaid: p.check.unpaid }
    })
  }),
}
