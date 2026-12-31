import { formatDate, today } from '../../../core/dates.ts'
import { abroadTransfers } from '../../../core/bank/abroad.ts'
import { creditTransfers, directDebits, type SepaGroup, sepaId } from '../../../core/bank/sepa.ts'
import { addBankDays, bankDay } from '../../../core/bank/target.ts'
import { isCreditorId } from '../../../core/einvoice/ids.ts'
import { sum } from '../../../core/money.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { saveDocument } from '../files/service.ts'
import { deleteEntry, getEntry, type Partner, post, reverseEntry } from '../ledger/service.ts'
import { getBankAccount, specialAccounts } from './accounts.ts'
import { checkPayments, fingerprint, getPayments, isWage, mandates, payee, paymentLines, type PaymentRow } from './payments.ts'
import { withdrawReleases } from './releases.ts'
import { bankSettings } from './settings.ts'

export interface RunRow {
  id: number
  clientId: number
  bankAccountId: number
  kind: 'transfer' | 'debit'
  /** AXZ: payments outside of SEPA. */
  scheme: 'CORE' | 'B2B' | 'AXZ' | null
  messageId: string
  date: string
  amount: number
  currency: string
  count: number
  collective: number
  /** Booked against Geldtransit when the file was made. */
  transit: number
  documentId: number | null
  sentAt: string | null
  orderId: string | null
  cancelledAt: string | null
  note: string | null
  createdAt: string
  createdBy: number | null
}
export function getRun(db: Db, clientId: number, id: number): RunRow {
  const row = db.one<RunRow>('SELECT * FROM bankRuns WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Datei gibt es nicht.')
  return row
}

export const localTime = () => {
  const now = new Date()
  const text = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'medium' }).format(now).replace(' ', 'T')
  const offset = Math.round((Date.parse(`${text}Z`) - Math.floor(now.getTime() / 1000) * 1000) / 3_600_000)
  return `${text}+0${offset}:00`
}

/** First day the bank can still carry it out: transfers the same day, direct debits one bank day ahead (Anlage 3, 2.2.2). */
export const earliest = (kind: PaymentRow['kind']) => (kind === 'transfer' ? bankDay(today()) : addBankDays(today(), 1))

/** Makes the files for the bank: approved payments of one kind, grouped by day; CORE and B2B debits need a file each, payments abroad one per currency. */
export function exportPayments(db: Db, client: Client, ids: number[], bankAccountId: number, userId: number | null): number[] {
  return db.tx(() => {
    const list = getPayments(db, client.id, ids)
    if (list.length === 0) throw new AppError('Es ist keine Zahlung ausgewählt.')
    const waiting = list.find((p) => p.status !== 'approved')
    if (waiting) throw new AppError(`${payee(waiting)}: Die Zahlung ist ${waiting.status === 'open' ? 'noch nicht freigegeben' : 'schon in einer Datei'}.`)
    const checks = checkPayments(db, client.id, list)
    for (const p of list) {
      const block = checks.get(p.id)!.find((c) => c.level === 'block')
      if (block) throw new AppError(`${payee(p)}: ${block.text}`)
      if (p.approvedHash !== fingerprint(p)) throw new AppError(`${payee(p)}: Die Zahlung wurde nach der Freigabe geändert. Bitte die Freigabe zurücknehmen und neu erteilen.`)
    }
    withdrawReleases(db, client.id, list)
    const signed = new Map(mandates(db, client.id).map((m) => [m.partnerId, m]))
    const schemeOf = (p: PaymentRow) => (p.abroad ? 'AXZ' : p.kind === 'transfer' ? null : signed.get(p.partnerId!)!.scheme)
    // Wages get a file of their own, which only people with the right for payroll can open.
    const files = Map.groupBy(list, (p) => `${p.kind}:${schemeOf(p) ?? ''}:${p.currency}:${isWage(p)}`)
    return [...files.values()].map((part) => makeFile(db, client, part, bankAccountId, schemeOf(part[0]!), signed, userId))
  })
}

function makeFile(db: Db, client: Client, list: PaymentRow[], bankAccountId: number, scheme: RunRow['scheme'], signed: Map<number, ReturnType<typeof mandates>[number]>, userId: number | null): number {
  const account = getBankAccount(db, client.id, bankAccountId)
  const { kind, currency } = list[0]!
  const abroad = scheme === 'AXZ'
  if (!abroad && account.currency !== 'EUR') throw new AppError(`Das Bankkonto ${account.name} wird in ${account.currency} geführt. SEPA-Zahlungen gehen nur von einem Eurokonto.`)
  if (account.trust) throw new AppError(`${account.name} ist ein Anderkonto. Von dort gehen hier keine Zahlungen hinaus.`)
  if (!account.iban) throw new AppError(`Beim Bankkonto ${account.name} fehlt die IBAN.`)
  if (kind === 'debit' && !isCreditorId(client.creditorId ?? '')) throw new AppError('Für Lastschriften braucht der Mandant eine Gläubiger-Identifikationsnummer der Bundesbank. Sie steht in den Stammdaten.')
  const wishes = bankSettings(client)
  // One sum for payments abroad needs an agreement with the bank. In another currency nobody knows the euro before the statement.
  const settings = abroad ? { collective: false, booking: currency === 'EUR' && account.currency === 'EUR' ? wishes.booking : 'statement' } : wishes
  const first = earliest(kind)
  const day = today().replaceAll('-', '').slice(2)
  const count = db.value<number>('SELECT COUNT(*) FROM bankRuns WHERE clientId = ? AND messageId LIKE ?', [client.id, `OK${client.number}-${day}-%`])!
  const messageId = `OK${client.number}-${day}-${count + 1}`
  const partners = new Map(db.all<Partner>('SELECT * FROM partners WHERE clientId = ?', [client.id]).map((p) => [p.id, p]))

  const sequence = (p: PaymentRow) => (signed.get(p.partnerId ?? 0)?.once ? 'OOFF' : 'RCUR')
  const day0 = (p: PaymentRow) => bankDay(p.date < first ? first : p.date)
  const blocks = [...Map.groupBy(list, (p) => [day0(p), p.purpose === 'salary', kind === 'debit' && sequence(p)].join('|')).values()].sort((a, b) => day0(a[0]!).localeCompare(day0(b[0]!)))
  const groups = blocks.map<SepaGroup>((block, index) => ({
    id: `${messageId}-${index + 1}`,
    date: day0(block[0]!),
    // Wages always go as one sum, so that nobody reads single amounts in the statement.
    collective: settings.collective || block[0]!.purpose === 'salary',
    category: block[0]!.purpose === 'salary' ? 'SALA' : null,
    scheme: scheme === 'AXZ' ? undefined : scheme ?? undefined,
    sequence: kind === 'debit' ? sequence(block[0]!) : undefined,
    payments: block.map((p) => {
      const partner = p.partnerId ? partners.get(p.partnerId) : undefined
      const mandate = p.partnerId ? signed.get(p.partnerId) : undefined
      return { name: p.name, iban: p.iban, bic: p.bic, amount: p.amount, text: p.text, endToEndId: endToEnd(p), address: partner, mandate: mandate?.ref ? { ref: mandate.ref, date: mandate.date! } : undefined }
    }),
  }))
  const head = { messageId, createdAt: localTime() }
  const owner = { name: account.holder ?? client.name, iban: account.iban, bic: account.bic, currency: account.currency }
  const xml = abroad
    ? abroadTransfers({ ...head, owner, groups: groups.map((g, index) => ({ ...g, payments: blocks[index]!.map((p) => ({ endToEndId: endToEnd(p), amount: p.amount, currency, name: p.name, account: p.iban, bic: p.bic, bank: p.abroad!.bank, address: p.abroad!, charges: p.abroad!.charges, text: p.text })) })) })
    : (kind === 'transfer' ? creditTransfers : directDebits)({ ...head, owner, creditorId: client.creditorId?.replace(/\s/g, ''), groups })
  const amount = sum(list.map((p) => p.amount))
  const documentId = saveDocument(db, {
    clientId: client.id, name: `${messageId}.xml`, mime: 'application/xml', bytes: new TextEncoder().encode(xml), kind: isWage(list[0]!) ? 'payroll' : 'bank', status: 'filed', folder: 'Zahlungsdateien', source: 'payments', userId,
    title: `${abroad ? 'Auslandszahlungen' : kind === 'transfer' ? 'Überweisungen' : 'Lastschriften'} ${messageId}`, number: messageId, date: today(), amount, ...(currency !== 'EUR' && { currency }),
  })
  const transit = settings.booking === 'transit'
  const runId = db.insert('bankRuns', { clientId: client.id, bankAccountId, kind, scheme, messageId, date: groups[0]!.date, amount, currency, count: list.length, collective: settings.collective, transit, documentId, createdAt: new Date().toISOString(), createdBy: userId })
  for (const [index, block] of blocks.entries()) for (const p of block) db.update('bankPayments', p.id, { status: 'exported', runId, groupId: groups[index]!.id, date: groups[index]!.date, endToEndId: sepaId(endToEnd(p)), note: null })
  if (transit) bookTransit(db, client, getPayments(db, client.id, list.map((p) => p.id)), userId)
  return runId
}

/** Unique, and readable for the other side. */
const endToEnd = (p: PaymentRow) => sepaId(`P${p.id}${p.items[0]?.doc1 ? `-${p.items[0].doc1}` : ''}`)

/** Wages are booked as one sum per file part, everything else by itself. */
const transitOrigin = (p: PaymentRow) => (isWage(p) ? `payment:${p.groupId}` : `payment:${p.id}`)

function bookTransit(db: Db, client: Client, list: PaymentRow[], userId: number | null): void {
  const { transit } = specialAccounts(db, client)
  for (const [origin, part] of Map.groupBy(list, transitOrigin)) {
    // Without an account of its own the money stays in transit until the statement is booked.
    const lines = paymentLines(db, client, part).filter((l) => l.contra !== transit)
    post(db, client.id, lines.map((l) => ({ date: part[0]!.date, amount: Math.abs(l.amount), side: l.amount > 0 ? ('S' as const) : ('H' as const), account: transit, contra: l.contra, doc1: l.doc1, text: l.text, discount: l.discount, taxKey: l.taxKey, origin })), { userId, origin: 'payments' })
  }
}

/** Deletes a booking, or cancels it when it is locked. */
export function takeBack(db: Db, clientId: number, entryId: number, userId: number | null): void {
  if (getEntry(db, clientId, entryId).journalNo === null) deleteEntry(db, clientId, entryId, userId)
  else reverseEntry(db, clientId, entryId, { userId })
}

/** Refused or recalled payments are open again; what was booked for them goes back. `answered`: the bank itself said that it did not carry them out. */
export function reopenPayments(db: Db, clientId: number, ids: number[], note: string, userId: number | null = null, answered = false): void {
  db.tx(() => {
    const cut = new Set<string>()
    for (const p of getPayments(db, clientId, ids)) {
      if (p.status === 'paid') throw new AppError(`${payee(p)}: Die Zahlung ist schon auf dem Kontoauszug.`)
      if (p.status !== 'exported') continue
      if (!answered && p.recallId && db.value('SELECT 1 FROM bankRecalls WHERE id = ? AND result IS NULL AND transactionId IS NULL', [p.recallId])) throw new AppError(`${payee(p)}: Die Lastschrift ist zurückgerufen und die Bank hat noch nicht geantwortet. Bitte zuerst beim Rückruf eintragen, ob sie ihn ausgeführt hat.`)
      const booked = db.all<{ id: number }>('SELECT id FROM entries e WHERE clientId = ? AND origin = ? AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id)', [clientId, transitOrigin(p)])
      for (const e of booked) takeBack(db, clientId, e.id, userId)
      if (booked.length && isWage(p)) cut.add(p.groupId!)
      db.run("UPDATE bankPayments SET status = 'open', approvedAt = NULL, approvedBy = NULL, approvedHash = NULL, releaseRef = NULL, recallId = NULL, runId = NULL, groupId = NULL, endToEndId = NULL, transactionId = NULL, note = ? WHERE id = ?", [note, p.id])
    }
    // What is left of a sum of wages is booked again.
    for (const groupId of cut) {
      const rest = db.all<{ id: number }>("SELECT id FROM bankPayments WHERE clientId = ? AND groupId = ? AND status = 'exported'", [clientId, groupId])
      if (rest.length) bookTransit(db, getClient(db, clientId), getPayments(db, clientId, rest.map((r) => r.id)), userId)
    }
  })
}

export function cancelRun(db: Db, clientId: number, id: number, note: string, userId: number | null): void {
  const run = getRun(db, clientId, id)
  if (run.cancelledAt) throw new AppError('Diese Datei ist schon zurückgenommen.')
  reopenPayments(db, clientId, db.all<{ id: number }>('SELECT id FROM bankPayments WHERE runId = ?', [id]).map((r) => r.id), note, userId)
  db.update('bankRuns', id, { cancelledAt: new Date().toISOString(), note })
}

export const runTitle = (run: Pick<RunRow, 'kind' | 'date' | 'messageId' | 'scheme'>) => `${run.scheme === 'AXZ' ? 'Auslandszahlungen' : run.kind === 'transfer' ? 'Überweisungen' : 'Lastschriften'} zum ${formatDate(run.date)}`
