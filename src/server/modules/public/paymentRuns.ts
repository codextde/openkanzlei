import { z } from 'zod'
import { bankDay } from '../../../core/bank/target.ts'
import { ibanProblem } from '../../../core/bank/iban.ts'
import { creditTransfers, directDebits, type SepaPayment } from '../../../core/bank/sepa.ts'
import { formatDate } from '../../../core/dates.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { json } from '../../db.ts'
import { AppError, zDate, zId } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import type { Partner } from '../ledger/service.ts'
import { body, type Books, nameOf, requireLiquid, requireOfficer } from './base.ts'
import { isOthers, items, type OpenItem, requireItems, settle } from './items.ts'

interface PaymentRun {
  id: number
  direction: 'in' | 'out'
  date: string
  account: string
  status: 'draft' | 'released'
  lines: string
  total: number
  createdBy: number
  createdAt: string
  releasedBy: number | null
  releasedAt: string | null
  confirmedOn: string | null
}
export interface Line {
  itemId: number
  /** Always positive. */
  amount: number
}

/** Transfers behind a reference that stands for many, such as the net pay of a month. Only the file names them. */
type Payees = (b: Books, reference: string) => { ref: string; name: string; iban: string; amount: number; text: string }[]
let payeesOf: Payees = () => []
export const onManyPayees = (find: Payees): void => void (payeesOf = find)

const partnersOf = (b: Books, list: OpenItem[]) => new Map(b.db.all<Partner>('SELECT * FROM partners WHERE clientId = ? AND id IN (SELECT value FROM json_each(?))', [b.clientId, JSON.stringify(list.map((i) => i.partnerId))]).map((p) => [p.id, p]))
/** Transfers: our debts and credits of the payers. Direct debits: claims with a mandate. */
export function due(b: Books, direction: 'in' | 'out', until: string) {
  const taken = new Set(b.db.all<{ lines: string }>("SELECT lines FROM publicPaymentRuns WHERE clientId = ? AND status = 'draft'", [b.clientId]).flatMap((r) => json<Line[]>(r.lines, []).map((l) => l.itemId)))
  const open = items(b).filter((i) => !i.hold && !isOthers(i) && !taken.has(i.id))
  const credits = open.filter((i) => i.direction === 'in' && i.open < 0 && !open.some((x) => x.reference === i.reference && x.direction === 'in' && x.open > 0 && x.due <= until))
  const list = direction === 'out' ? [...open.filter((i) => i.direction === 'out' && i.open > 0 && i.due <= until), ...credits] : open.filter((i) => i.direction === 'in' && i.open > 0 && i.due <= until)
  const partners = partnersOf(b, list)
  return list.map((i) => {
    const p = partners.get(i.partnerId)!
    const problem = p.paymentBlocked ? 'Zahlungssperre' : payeesOf(b, i.reference).length ? null : !p.iban ? 'IBAN fehlt' : ibanProblem(p.iban) ? 'IBAN stimmt nicht' : null
    return { item: i, iban: p.iban, problem, mandate: Boolean(p.mandateRef && p.mandateDate) }
  }).filter((x) => direction === 'out' || x.mandate)
}

export function prepareRun(b: Books, i: { direction: 'in' | 'out'; date: string; account: string; itemIds: number[] }): number {
  requireLiquid(b, i.account)
  const list = requireItems(b, i.itemIds)
  const possible = new Map(due(b, i.direction, '9999-12-31').map((d) => [d.item.id, d]))
  const bad = list.find((x) => !possible.has(x.id) || possible.get(x.id)!.problem)
  if (bad) throw new AppError(`${bad.name}, ${bad.text}: ${possible.get(bad.id)?.problem ?? 'Der Posten lässt sich nicht zahlen oder steht schon in einem Lauf'}.`)
  if (list.some((x) => x.date > i.date)) throw new AppError('Der Tag der Ausführung liegt vor der Buchung eines Postens.', 'date')
  for (const reference of new Set(list.map((x) => x.reference))) {
    const all = payeesOf(b, reference).reduce((n, p) => n + p.amount, 0)
    if (all && all !== list.filter((x) => x.reference === reference).reduce((n, x) => n + x.open, 0)) throw new AppError(`Die Posten zum Kassenzeichen ${formatReference(reference)} lassen sich nur zusammen zahlen.`)
  }
  const lines: Line[] = list.map((x) => ({ itemId: x.id, amount: Math.abs(x.open) }))
  return b.db.insert('publicPaymentRuns', { clientId: b.clientId, direction: i.direction, date: bankDay(i.date), account: i.account, lines: JSON.stringify(lines), total: lines.reduce((n, l) => n + l.amount, 0), createdBy: b.userId, createdAt: new Date().toISOString() })
}
function requireRun(b: Books, id: number): PaymentRun {
  const run = b.db.one<PaymentRun>('SELECT * FROM publicPaymentRuns WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!run) throw new AppError('Diesen Zahlungslauf gibt es nicht.', undefined, 404)
  return run
}
/** Second signature: books the run and lets the file out (§ 31 Abs. 3 KomHVO NRW). */
export function releaseRun(b: Books, id: number): void {
  const run = requireRun(b, id)
  if (run.status !== 'draft') throw new AppError('Dieser Lauf ist schon freigegeben.')
  if (run.createdBy === b.userId) throw new AppError('Freigeben muss eine zweite Person der Kasse.', undefined, 403)
  const lines = json<Line[]>(run.lines, [])
  const list = requireItems(b, lines.map((l) => l.itemId))
  b.db.tx(() => {
    for (const l of lines) {
      const item = list.find((i) => i.id === l.itemId)!
      if (Math.abs(item.open) < l.amount) throw new AppError(`${item.name}, ${item.text}: Inzwischen ist weniger offen. Bitte löschen Sie den Lauf und stellen Sie ihn neu zusammen.`)
      settle(b, item, { date: run.date, amount: Math.sign(item.open) * l.amount, kind: 'payment', account: run.account, runId: id })
    }
    b.db.update('publicPaymentRuns', id, { status: 'released', releasedBy: b.userId, releasedAt: new Date().toISOString() })
  })
}

export function runFile(b: Books, id: number): { name: string; xml: string } {
  const run = requireRun(b, id)
  if (run.status !== 'released') throw new AppError('Die Datei gibt es nach der Freigabe durch eine zweite Person.')
  const { client } = b
  if (!client.iban) throw new AppError('Bitte hinterlegen Sie in den Stammdaten die IBAN der Gemeinde.')
  if (run.direction === 'in' && !client.creditorId) throw new AppError('Für Lastschriften fehlt in den Stammdaten die Gläubiger-Identifikationsnummer.')
  const lines = json<Line[]>(run.lines, [])
  const list = requireItems(b, lines.map((l) => l.itemId))
  const partners = partnersOf(b, list)
  const payments = new Map<string, SepaPayment>()
  for (const l of lines) {
    const item = list.find((i) => i.id === l.itemId)!
    const p = partners.get(item.partnerId)!
    // One payment per reference: a household sees one booking for all its charges.
    const payees = payeesOf(b, item.reference)
    if (payees.length) {
      for (const x of payees) payments.set(x.ref, { name: x.name, iban: x.iban, endToEndId: `${item.reference}-${id}`, amount: x.amount, text: x.text })
      continue
    }
    const key = `${item.reference}:${p.id}`
    const now = payments.get(key)
    if (now) {
      now.amount += l.amount
      now.text = `Kassenzeichen ${item.reference}`
    } else payments.set(key, { name: p.name, iban: p.iban!, bic: p.bic, address: { street: p.street, zip: p.zip, city: p.city, country: p.country }, endToEndId: `${item.reference}-${id}`, amount: l.amount, text: `Kassenzeichen ${item.reference} ${item.text}`, ...(run.direction === 'in' ? { mandate: { ref: p.mandateRef!, date: p.mandateDate! } } : {}) })
  }
  const file = { messageId: `KASSE-${b.clientId}-${id}`, createdAt: run.releasedAt!, owner: { name: client.name, iban: client.iban, bic: client.bic }, creditorId: client.creditorId, groups: [{ id: `KASSE-${b.clientId}-${id}-1`, date: run.date, collective: true, payments: [...payments.values()] }] }
  return { name: `${run.direction === 'in' ? 'Lastschriften' : 'Ueberweisungen'} ${run.date} Lauf ${id}.xml`, xml: run.direction === 'in' ? directDebits(file) : creditTransfers(file) }
}

export const paymentRunsApi = {
  dueItems: body('bank:read', { direction: z.enum(['in', 'out']), until: zDate }, (c, i) => due(c, i.direction, i.until).map((d) => ({ ...d.item, iban: d.iban, problem: d.problem }))),
  paymentRuns: body('bank:read', {}, (c) =>
    readRows('Zahlungslauf', c.db.all<PaymentRun>('SELECT * FROM publicPaymentRuns WHERE clientId = ? ORDER BY id DESC LIMIT 300', [c.clientId]), (r) => {
      const lines = json<Line[]>(r.lines, [])
      return { ...r, lines: undefined, count: lines.length, createdName: nameOf(c.db, r.createdBy), releasedName: nameOf(c.db, r.releasedBy) }
    })),
  paymentRun: body('bank:read', { id: zId }, (c, i) => {
    const lines = readRow('Zahlungslauf', requireRun(c, i.id), (r) => json<Line[]>(r.lines, []))
    const list = new Map(requireItems(c, lines.map((l) => l.itemId)).map((x) => [x.id, x]))
    return lines.map((l) => ({ id: l.itemId, amount: l.amount, name: list.get(l.itemId)!.name, text: list.get(l.itemId)!.text, reference: list.get(l.itemId)!.reference }))
  }),
  prepareRun: body('bank:write', { direction: z.enum(['in', 'out']), date: zDate, account: z.string(), itemIds: z.array(zId).min(1).max(5000) }, (c, i) => {
    requireOfficer(c, 'cash')
    const id = prepareRun(c, i)
    c.audit('create', 'publicPaymentRun', id, { ...i, day: formatDate(i.date) })
    return { id }
  }),
  releaseRun: body('bank:write', { id: zId }, (c, i) => {
    requireOfficer(c, 'cash')
    releaseRun(c, i.id)
    c.audit('release', 'publicPaymentRun', i.id)
    return true
  }),
  removeRun: body('bank:write', { id: zId }, (c, i) => {
    requireOfficer(c, 'cash')
    if (requireRun(c, i.id).status !== 'draft') throw new AppError('Ein freigegebener Lauf bleibt stehen.')
    c.db.remove('publicPaymentRuns', i.id)
    c.audit('delete', 'publicPaymentRun', i.id)
    return true
  }),
}
