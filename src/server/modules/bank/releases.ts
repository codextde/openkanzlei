import type { TableCell } from 'pdfmake/interfaces'
import { formatIban } from '../../../core/checks.ts'
import { formatDate, today } from '../../../core/dates.ts'
import { formatCents } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { getClient } from '../../access.ts'
import { AppError, type Client } from '../../module.ts'
import { moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { saveDocument } from '../files/service.ts'
import { type Approval, approvers, onApprovalAnswered, releasedBy, requestApproval, withdrawApproval } from '../portal/service.ts'
import { checkPayments, fingerprint, getPayments, isWage, payee, type PaymentRow } from './payments.ts'
import { bankSettings } from './settings.ts'

/** Takes back what the client was asked about these payments, for all payments of the same request. */
export function withdrawReleases(db: Db, clientId: number, list: PaymentRow[]): void {
  for (const ref of new Set(list.flatMap((p) => p.releaseRef ?? []))) {
    withdrawApproval(db, ref)
    db.run("UPDATE bankPayments SET releaseRef = NULL, approvedHash = NULL, note = 'Die Anfrage an den Mandanten ist zurückgezogen, weil sich die Liste geändert hat.' WHERE clientId = ? AND releaseRef = ? AND status = 'open'", [clientId, ref])
  }
}

/** Asks the client to release payments; their answer approves them. Wages go in a request of their own to people who may see them. */
export async function requestRelease(db: Db, client: Client, ids: number[], userId: number): Promise<number> {
  const read = () => getPayments(db, client.id, ids).filter((p) => p.status === 'open')
  const list = read()
  if (list.length === 0) throw new AppError('Alle gewählten Zahlungen sind schon freigegeben.')
  const parts = ([['bank', list.filter((p) => !isWage(p))], ['lohn', list.filter(isWage)]] as const).filter(([, part]) => part.length > 0)
  for (const [area] of parts) if (approvers(db, client.id, area).length === 0) throw new AppError(`Beim Mandanten darf noch niemand ${area === 'lohn' ? 'Lohnzahlungen' : 'Zahlungen'} freigeben. Das stellen Sie beim Zugang des Mandanten ein.`)
  const checks = checkPayments(db, client.id, list)
  for (const p of list) {
    const block = checks.get(p.id)!.find((c) => c.level === 'block')
    if (block) throw new AppError(`${payee(p)}: ${block.text}`)
  }
  const drawn = await Promise.all(parts.map(async ([area, part]) => ({ area, part, bytes: await listPdf(db, client, area === 'lohn' ? 'Lohnzahlungen zur Freigabe' : 'Zahlungen zur Freigabe', part) })))
  return db.tx(() => {
    // Drawing takes a moment. What the client reads must be what stands in the list now.
    const now = new Map(read().map((p) => [p.id, fingerprint(p)]))
    if (list.some((p) => now.get(p.id) !== fingerprint(p))) throw new AppError('Eine der Zahlungen hat sich inzwischen geändert. Bitte die Freigabe noch einmal anfragen.')
    withdrawReleases(db, client.id, list)
    for (const { area, part, bytes } of drawn) {
      const ref = `payments:${client.id}:${crypto.randomUUID()}`
      const title = `${part.length === 1 ? 'Eine Zahlung' : `${part.length} ${area === 'lohn' ? 'Lohnzahlungen' : 'Zahlungen'}`} über ${inWords(sumsOf(part))}`
      const documentId = saveDocument(db, { clientId: client.id, name: 'Zahlungen zur Freigabe.pdf', mime: 'application/pdf', bytes, kind: area === 'lohn' ? 'payroll' : 'bank', status: 'filed', folder: 'Zahlungsdateien', title, date: today(), source: 'payments', userId })
      requestApproval(db, { clientId: client.id, title, message: 'Bitte prüfen Sie Empfänger und Beträge. Nach Ihrer Freigabe geht die Liste an die Bank.', documentId, ref, area, userId })
      for (const p of part) db.update('bankPayments', p.id, { releaseRef: ref, approvedHash: fingerprint(p), note: null })
    }
    return list.length
  })
}

/** The client answered in the portal. Refusing here refuses the answer. */
export function followReleases(): void {
  onApprovalAnswered((db: Db, a: Approval) => {
    if (!a.ref.startsWith('payments:') || (a.status !== 'approved' && a.status !== 'rejected')) return
    const list = getPayments(db, a.clientId, db.all<{ id: number }>("SELECT id FROM bankPayments WHERE clientId = ? AND releaseRef = ? AND status IN ('open','approved')", [a.clientId, a.ref]).map((r) => r.id))
    if (a.status === 'rejected') {
      for (const p of list) db.run("UPDATE bankPayments SET status = 'open', approvedAt = NULL, approvedBy = NULL, approvedHash = NULL, releaseRef = NULL, note = ? WHERE id = ?", [`Abgelehnt von ${a.answeredBy ?? 'Mandant'}${a.comment ? `: ${a.comment}` : ''}`, p.id])
      return
    }
    if (list.length === 0 || list.some((p) => p.approvedHash !== fingerprint(p))) throw new AppError('Die Zahlungen haben sich inzwischen geändert. Bitte lassen Sie sich die Freigabe neu schicken.')
    const { fourEyes } = bankSettings(getClient(db, a.clientId))
    const people = releasedBy(db, a.id)
    for (const p of list.filter((x) => x.status === 'open')) {
      if ((fourEyes || p.fourEyes) && people.every((id) => id === p.createdBy)) throw new AppError('Wer eine Zahlung erfasst, gibt sie nicht selbst frei. Bitte eine zweite Person.')
      db.update('bankPayments', p.id, { status: 'approved', approvedAt: new Date().toISOString(), note: `Freigegeben von ${a.answeredBy ?? 'Mandant'}` })
    }
  })
}

/** One sum for each currency, euro first. */
function sumsOf(list: Pick<PaymentRow, 'amount' | 'currency'>[], more = 0): [currency: string, total: number][] {
  const sums = new Map<string, number>(more || list.length === 0 ? [['EUR', more]] : [])
  for (const p of list.toSorted((a, b) => Number(b.currency === 'EUR') - Number(a.currency === 'EUR'))) sums.set(p.currency, (sums.get(p.currency) ?? 0) + p.amount)
  return [...sums]
}
const money = (cents: number, currency: string, extra?: Record<string, unknown>) => moneyCell(cents, { ...extra, ...(currency !== 'EUR' && { text: `${formatCents(cents)} ${currency}` }) })
const inWords = (sums: [string, number][]) => sums.map(([currency, total]) => `${formatCents(total)} ${currency === 'EUR' ? '€' : currency}`).join(' und ')

/** List of payments to read and sign. `wages` stands for payments the reader may not see one by one. */
export const listPdf = (db: Db, c: Client, title: string, list: PaymentRow[], subtitle?: string, wages?: { count: number; amount: number } | null) => {
  const totals = sumsOf(list, wages?.amount)
  return reportPdf(db, c, {
    title, subtitle: subtitle ?? `${list.length} Positionen, Summe ${inWords(totals)}`,
    content: {
      table: {
        headerRows: 1, widths: ['*', 118, '*', 50, 62],
        body: <TableCell[][]>[
          ['Name', 'IBAN oder Konto', 'Verwendungszweck', 'Termin', { text: 'Betrag', alignment: 'right' }].map((t) => (typeof t === 'string' ? { text: t, style: 'th' } : { ...t, style: 'th' })),
          ...list.map((p) => [p.name, { text: p.abroad ? [p.iban, p.bic ?? p.abroad.bank?.name].filter(Boolean).join('\n') : formatIban(p.iban), noWrap: !p.abroad, fontSize: 8 }, p.text, formatDate(p.date), money(p.amount, p.currency)]),
          ...(wages ? [[{ text: `Löhne und Abgaben, ${wages.count} ${wages.count === 1 ? 'Zahlung' : 'Zahlungen'}. Die Einzelheiten sieht, wer das Recht für Lohn hat.`, colSpan: 4 }, '', '', '', moneyCell(wages.amount)]] : []),
          ...totals.map(([currency, total]) => [{ text: totals.length > 1 ? `Summe ${currency}` : 'Summe', style: 'sum' }, '', '', '', money(total, currency, { style: 'sum' })]),
        ],
      },
      layout: plainTable,
    },
  })
}
