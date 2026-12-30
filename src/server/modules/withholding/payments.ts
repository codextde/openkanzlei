import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { reverseVat } from '../../../core/tax/deductions/construction.ts'
import { MAX_SHOW_DAYS } from '../../../core/tax/deductions/bzstCsv.ts'
import { REGISTER_SINCE } from '../../../core/tax/deductions/foreign.ts'
import type { Db } from '../../db.ts'
import { AppError, client, zCents, zDate, zId } from '../../module.ts'
import { requireStaff } from '../portal/service.ts'
import { change, partyOfPartner } from './parties.ts'
import { settle } from './periods.ts'
import { getOrder, getParty, getPayment, linesOf, optionsOf, type PaymentRow } from './store.ts'
import { ledgerPayments, usesReverse } from './suggestions.ts'

const money = zCents.min(0, 'Der Betrag darf nicht negativ sein').max(100_000_000_000)
const shape = {
  id: zId.optional(), partyId: zId, kind: z.enum(['performance', 'exploitation', 'rights', 'board', 'building', 'ordered']), paidOn: zDate, amount: money, costs: money, expenses: money, net: z.boolean(),
  shows: z.array(z.object({ date: zDate, count: z.number().int().min(1).max(99) })).max(MAX_SHOW_DAYS), members: z.number().int().min(1).max(999),
  right: z.enum(['copyright', 'personality', 'industrial', 'player', 'other']).nullable(), rightText: z.string().trim().max(80), invoiceNo: z.string().trim().max(60), invoiceDate: zDate.nullable(), description: z.string().trim().max(300),
  reverse: z.boolean(), flats: z.boolean(), expected: money, certificateId: zId.nullable(), kept: z.boolean(), orderId: zId.nullable(), secondStage: z.boolean(),
}
export type PaymentInput = z.output<z.ZodObject<typeof shape>>
export const plainPayment = { costs: 0, expenses: 0, net: false, shows: [], members: 1, right: null, rightText: '', invoiceNo: '', invoiceDate: null, description: '', reverse: false, flats: false, expected: 0, certificateId: null, orderId: null, secondStage: false, kept: true } satisfies Partial<PaymentInput>

/** Only what belongs to the kind of payment; the rest is dropped. */
function toRow(db: Db, clientId: number, i: PaymentInput): Omit<PaymentRow, 'id' | 'clientId' | 'entryId' | 'claimedOn'> {
  const party = getParty(db, clientId, i.partyId)
  const building = i.kind === 'building'
  if (building !== (party.kind === 'builder')) throw new AppError('Diese Zahlung passt nicht zum Empfänger.', 'partyId')
  if (i.paidOn < REGISTER_SINCE) throw new AppError(`Zahlungen vor dem ${formatDate(REGISTER_SINCE)} rechnet das Verzeichnis nicht.`, 'paidOn')
  if (i.certificateId && !db.value('SELECT id FROM withholdingCertificates WHERE id = ? AND partyId = ?', [i.certificateId, party.id])) throw new AppError('Diese Bescheinigung gehört zu einem anderen Empfänger.', 'certificateId')
  if (i.kind === 'ordered') {
    const order = getOrder(db, clientId, i.orderId ?? 0)
    if (order.partyId !== party.id) throw new AppError('Diese Anordnung gehört zu einem anderen Empfänger.', 'orderId')
    if (i.paidOn < order.orderedOn || (order.validTo && i.paidOn > order.validTo)) throw new AppError('Die Zahlung liegt außerhalb der Anordnung.', 'paidOn')
  }
  const show = i.kind === 'performance'
  const rights = i.kind === 'rights'
  const base = { partyId: party.id, kind: i.kind, paidOn: i.paidOn, amount: i.amount, invoiceNo: i.invoiceNo, invoiceDate: i.invoiceDate, description: i.description, kept: i.kept ? 1 : 0 }
  const nothing = { costs: 0, expenses: 0, net: 0, shows: '[]', members: 1, rightKind: null, rightText: '', reverseVat: 0, flats: 0, expected: 0, certificateId: null, orderId: null, secondStage: 0 }
  if (building) return { ...nothing, ...base, reverseVat: i.reverse ? reverseVat(i.amount) : 0, flats: i.flats ? 1 : 0, expected: i.expected, certificateId: i.certificateId }
  if (i.kind === 'ordered') return { ...nothing, ...base, costs: i.costs, net: i.net ? 1 : 0, orderId: i.orderId }
  return { ...nothing, ...base, secondStage: i.secondStage ? 1 : 0, costs: i.costs, expenses: rights ? 0 : i.expenses, net: i.net ? 1 : 0, shows: show ? JSON.stringify(i.shows.toSorted((a, b) => a.date.localeCompare(b.date))) : '[]', members: show && party.form === 'transparent' ? i.members : 1, rightKind: rights ? i.right : null, rightText: rights && i.right === 'other' ? i.rightText : '' }
}

function check(db: Db, clientId: number, i: PaymentInput): void {
  const party = getParty(db, clientId, i.partyId)
  if (!i.amount) throw new AppError('Betrag fehlt.', 'amount')
  if (i.paidOn > today()) throw new AppError('Die Zahlung liegt in der Zukunft.', 'paidOn')
  if (i.kind === 'performance' && !i.shows.length) throw new AppError('Bitte mindestens einen Auftrittstag eintragen.', 'shows')
  if (i.kind === 'rights' && !i.right) throw new AppError('Bitte die Art der Rechte wählen.', 'right')
  if (i.kind === 'rights' && i.right === 'other' && !i.rightText) throw new AppError('Bitte die Rechte nennen.', 'rightText')
  if (i.kind === 'building' && !i.description) throw new AppError('Bitte die Art der Bauleistung nennen, eine Rechnungsnummer allein genügt dem Finanzamt nicht.', 'description')
  if (i.expenses && i.kind !== 'rights' && !party.eea) throw new AppError('Betriebsausgaben zählen nur bei Empfängern aus der EU oder dem EWR (§ 50a Abs. 3 EStG). Bitte beim Empfänger eintragen.', 'expenses')
}

export function savePayment(db: Db, clientId: number, i: PaymentInput, userId: number | null, entryId: number | null = null): number {
  check(db, clientId, i)
  const row = toRow(db, clientId, i)
  if (!i.id) return db.insert('withholdingPayments', { ...row, clientId, entryId, createdAt: new Date().toISOString(), createdBy: userId })
  const { claimedOn } = getPayment(db, clientId, i.id)
  db.update('withholdingPayments', i.id, { ...row, claimedOn: row.secondStage ? claimedOn : null })
  return i.id
}

export const paymentApi = {
  /** What would be withheld; nothing is saved. */
  previewPayment: client('steuern:read', shape, (c, i) => {
    const row = toRow(c.db, c.clientId, i)
    const pick = (p: typeof row) => {
      const l = linesOf(c.db, c.clientId, { ...p, id: i.id ?? Number.MAX_SAFE_INTEGER, clientId: c.clientId, entryId: null, claimedOn: null }).find((x) => x.id === (i.id ?? Number.MAX_SAFE_INTEGER))!
      return { base: l.base, tax: l.tax, soli: l.soli, payout: l.payout, reason: l.reason, free: l.free, key: l.key, reverseVat: l.reverseVat }
    }
    // § 50a Abs. 3 EStG is a choice: the higher rate of 30 % can cost more than the expenses save.
    return { ...pick(row), without: row.expenses ? pick({ ...row, expenses: 0 }) : null }
  }),
  savePayment: client('steuern:write', shape, (c, i) => change(c, i.id ? 'update' : 'create', 'withholdingPayment', () => ({ id: savePayment(c.db, c.clientId, i, c.user.id), data: i }))),
  removePayment: client('steuern:write', { id: zId }, (c, i) => change(c, 'delete', 'withholdingPayment', () => {
    const row = getPayment(c.db, c.clientId, i.id)
    c.db.remove('withholdingPayments', row.id)
    return { id: row.id, data: row }
  })),
  /** Payments from the books. They were paid in full, so nothing was withheld yet. */
  adoptPayments: client('steuern:write', { partnerId: zId, entryIds: z.array(zId).min(1).max(500), description: z.string().trim().min(3, 'Bitte die Art der Bauleistung nennen').max(300) }, (c, i) => {
    requireStaff(c.user)
    return c.db.tx(() => {
      const found = ledgerPayments(c.db, c.client, i.partnerId).filter((p) => i.entryIds.includes(p.entryId))
      if (found.length !== new Set(i.entryIds).size) throw new AppError('Diese Zahlungen haben sich geändert. Bitte laden Sie die Seite neu.')
      const partyId = partyOfPartner(c, i.partnerId)
      const reverse = usesReverse(c.db, c.client, i.partnerId)
      const ids = found.map((p) => savePayment(c.db, c.clientId, { ...plainPayment, partyId, kind: 'building', paidOn: p.date, amount: p.amount, invoiceNo: (p.doc ?? '').slice(0, 60), description: i.description, reverse, kept: false }, c.user.id, p.entryId))
      settle(c.db, c.client, c.user.id)
      c.audit('adopt', 'withholdingPayment', partyId, { ...i, ids })
      return { partyId, ids }
    })
  }),
  /** The supplier does no construction work; the payments are not suggested again. */
  ignorePartner: client('steuern:write', { partnerId: zId }, (c, i) => {
    requireStaff(c.user)
    if (!c.db.value("SELECT id FROM partners WHERE id = ? AND clientId = ? AND kind = 'supplier'", [i.partnerId, c.clientId])) throw new AppError('Diesen Lieferanten gibt es nicht.', undefined, 404)
    c.db.run('INSERT OR IGNORE INTO withholdingIgnored (clientId, partnerId) VALUES (?, ?)', [c.clientId, i.partnerId])
    c.audit('ignore', 'withholdingPartner', i.partnerId)
    return true
  }),
  saveOptions: client('steuern:write', { rentOnly: z.boolean(), bzstNumber: z.string().trim().max(20) }, (c, i) => change(c, 'update', 'withholdingOptions', () => {
    const { rentOnly, bzstNumber } = { ...optionsOf(c.db, c.clientId), ...i }
    c.db.run('INSERT INTO withholdingOptions (clientId, rentOnly, bzstNumber) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET rentOnly = excluded.rentOnly, bzstNumber = excluded.bzstNumber', [c.clientId, rentOnly ? 1 : 0, bzstNumber])
    return { id: c.clientId, data: i }
  })),
}
