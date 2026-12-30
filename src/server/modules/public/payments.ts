import { z } from 'zod'
import { diffDays } from '../../../core/dates.ts'
import { parseCamt } from '../../../core/bank/camt.ts'
import { decodeText } from '../../../core/bank/csv.ts'
import { parseMt940 } from '../../../core/bank/mt940.ts'
import { lineKey, type Statement, StatementError, type StatementLine } from '../../../core/bank/statement.ts'
import { findReferences, formatReference, isReference, plainReference } from '../../../core/public/reference.ts'
import { AppError, zCents, zDate, zId } from '../../module.ts'
import { post } from '../ledger/service.ts'
import { body, type Books, requireLiquid, requireOfficer, requirePartner } from './base.ts'
import { bySelf } from './follow.ts'
import { createItem, foreignAccount, items, type OpenItem, offsetCredits, requireItems, settle, spread, unsettle } from './items.ts'

export interface Payment {
  id: number
  date: string
  account: string
  /** Positive: money came in. */
  amount: number
  /** Part nobody has assigned yet. */
  open: number
  name: string | null
  iban: string | null
  text: string
}
export interface NewPayment {
  date: string
  account: string
  amount: number
  name?: string | null
  iban?: string | null
  text?: string
  key?: string | null
  /** Kassenzeichen, when somebody typed it. */
  reference?: string | null
}

/** Books money that moved. Known references settle their claims by § 225 AO, the rest waits among the funds of others. */
export function receive(b: Books, p: NewPayment): { id: number; assigned: number } {
  if (!p.amount) throw new AppError('Der Betrag fehlt.', 'amount')
  requireLiquid(b, p.account)
  return b.db.tx(() => {
    const id = b.db.insert('publicPayments', { clientId: b.clientId, date: p.date, account: p.account, amount: p.amount, name: p.name, iban: p.iban, text: p.text ?? '', key: p.key, createdBy: b.userId })
    let left = p.amount
    for (const reference of p.reference ? [p.reference] : findReferences(p.text ?? '')) {
      if (!left) break
      const open = items(b, { reference }).filter((i) => i.date <= p.date)
      if (left > 0) {
        const { parts } = spread(open.filter((i) => i.direction === 'in' && i.hold !== 'suspension'), left)
        for (const part of parts) settle(b, open.find((i) => i.id === part.id)!, { date: p.date, amount: part.amount, kind: 'payment', account: p.account, paymentId: id })
        left -= parts.reduce((n, x) => n + x.amount, 0)
      } else {
        // Money out: a debt of ours, or a credit paid back.
        for (const i of open.filter((x) => (x.direction === 'out') === x.open > 0)) {
          const size = Math.min(-left, Math.abs(i.open))
          if (size <= 0) break
          settle(b, i, { date: p.date, amount: Math.sign(i.open) * size, kind: 'payment', account: p.account, paymentId: id })
          left += size
        }
      }
    }
    if (left) {
      const [entryId] = bySelf(() => post(b.db, b.clientId, [{ date: p.date, amount: Math.abs(left), side: left > 0 ? 'S' : 'H', account: p.account, contra: foreignAccount(b), text: `${p.name ?? 'Ungeklärte Zahlung'} ${p.text ?? ''}`.trim().slice(0, 200), origin: `public:payment:${id}` }], { userId: b.userId, origin: 'payments' }))
      b.db.update('publicPayments', id, { open: left, entryId })
    }
    return { id, assigned: Math.abs(p.amount - left) }
  })
}

function requirePayment(b: Books, id: number): Payment {
  const row = b.db.one<Payment>('SELECT * FROM publicPayments WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!row) throw new AppError('Diese Zahlung gibt es nicht.')
  return row
}
/** Unclear money finds its claim: from the funds of others to the item. */
export function assign(b: Books, paymentId: number, itemIds: number[], date: string): number {
  const p = requirePayment(b, paymentId)
  if (!p.open) throw new AppError('Diese Zahlung ist schon ganz zugeordnet.')
  if (date < p.date) throw new AppError('Die Zuordnung liegt vor der Zahlung.', 'date')
  return b.db.tx(() => {
    let left = p.open
    const wanted = requireItems(b, itemIds).filter((i) => (i.direction === 'in') === (i.open > 0 ? left > 0 : left < 0) && i.open)
    if (!wanted.length) throw new AppError(left > 0 ? 'Bitte wählen Sie offene Forderungen.' : 'Bitte wählen Sie offene Verbindlichkeiten oder Guthaben.')
    const parts = left > 0 && wanted.every((i) => i.direction === 'in') ? spread(wanted, left).parts : wanted.map((i) => ({ id: i.id, amount: Math.sign(i.open) * Math.abs(i.open) }))
    for (const part of parts) {
      const item = wanted.find((i) => i.id === part.id)!
      const size = Math.min(Math.abs(part.amount), Math.abs(left))
      if (!size) break
      settle(b, item, { date, amount: Math.sign(item.open) * size, kind: 'clearing', paymentId })
      left -= Math.sign(left) * size
    }
    b.db.update('publicPayments', paymentId, { open: left })
    return Math.abs(p.open - left)
  })
}
/** Money that belongs to nobody here goes back with the next payment run. */
export function payBack(b: Books, paymentId: number, partnerId: number, date: string): number {
  const p = requirePayment(b, paymentId)
  if (p.open <= 0) throw new AppError('Zurückzahlen lässt sich nur Geld, das noch nicht zugeordnet ist.')
  const partner = requirePartner(b, partnerId)
  return b.db.tx(() => {
    const id = createItem(b, { direction: 'out', kind: 'main', reference: `RZ${p.id}`, partnerId: partner.id, text: `Rückzahlung vom ${p.date.split('-').reverse().join('.')}: ${p.text}`.slice(0, 140), amount: p.open, date, due: date, account: foreignAccount(b), product: '' })
    b.db.update('publicPayments', paymentId, { open: 0 })
    return id
  })
}

export interface ImportResult {
  lines: number
  known: number
  assigned: number
  unclear: number
  returned: number
  runs: number
}
/** A bank statement: every line becomes a payment. Sums of our own payment runs only confirm what is booked. */
export function importStatement(b: Books, account: string, bytes: Uint8Array): ImportResult {
  requireLiquid(b, account)
  const text = decodeText(bytes)
  let statements: Statement[]
  try {
    statements = text.includes('<Document') ? parseCamt(text) : parseMt940(text)
  } catch (error) {
    if (error instanceof StatementError) throw new AppError(error.message)
    throw error
  }
  if (!statements.length) throw new AppError('Die Datei enthält keinen Kontoauszug. Möglich sind CAMT.053 und MT940.')
  const result: ImportResult = { lines: 0, known: 0, assigned: 0, unclear: 0, returned: 0, runs: 0 }
  b.db.tx(() => {
    for (const s of statements) {
      for (const [n, line] of s.lines.entries()) {
        result.lines++
        const key = line.bankRef ?? `${lineKey(line)}|${s.lines.slice(0, n).filter((l) => lineKey(l) === lineKey(line)).length}`
        if (b.db.value('SELECT 1 FROM publicPayments WHERE clientId = ? AND account = ? AND key = ?', [b.clientId, account, key])) {
          result.known++
          continue
        }
        if (confirmRun(b, account, line)) {
          b.db.insert('publicPayments', { clientId: b.clientId, date: line.date, account, amount: line.amount, name: line.name, text: line.text, key, createdBy: b.userId })
          result.runs++
        } else if (line.returned && line.amount < 0 && giveBack(b, account, line, key)) result.returned++
        else {
          const parts = line.parts.length > 1 && line.parts.reduce((t, p) => t + p.amount, 0) === line.amount ? line.parts : [line]
          parts.forEach((p, k) => {
            const { assigned } = receive(b, { date: line.date, account, amount: p.amount, name: p.name ?? line.name, iban: p.iban, text: [p.text, p.endToEndId].filter(Boolean).join(' '), key: k ? `${key}#${k}` : key })
            assigned === Math.abs(p.amount) ? result.assigned++ : result.unclear++
          })
        }
      }
      if (s.closing !== null) keepBalances(b, account, s)
    }
  })
  return result
}
function confirmRun(b: Books, account: string, line: StatementLine): boolean {
  const run = b.db.one<{ id: number }>("SELECT id FROM publicPaymentRuns WHERE clientId = ? AND account = ? AND status = 'released' AND confirmedOn IS NULL AND total = ? AND direction = ? AND ABS(julianday(date) - julianday(?)) <= 5 ORDER BY date", [b.clientId, account, Math.abs(line.amount), line.amount > 0 ? 'in' : 'out', line.date])
  if (!run) return false
  b.db.update('publicPaymentRuns', run.id, { confirmedOn: line.date })
  return true
}
/** A direct debit the payer's bank sent back opens the claims again. */
function giveBack(b: Books, account: string, line: StatementLine, key: string): boolean {
  const amount = -line.amount - line.fee
  for (const reference of findReferences(`${line.text} ${line.endToEndId ?? ''}`)) {
    const run = b.db.one<{ runId: number }>('SELECT s.runId FROM publicSettlements s JOIN publicItems i ON i.id = s.itemId WHERE s.clientId = ? AND i.reference = ? AND s.runId IS NOT NULL AND s.reversed = 0 GROUP BY s.runId HAVING SUM(s.amount) = ? ORDER BY s.runId DESC', [b.clientId, reference, amount])
    if (!run) continue
    for (const s of b.db.all<{ id: number }>('SELECT s.id FROM publicSettlements s JOIN publicItems i ON i.id = s.itemId WHERE s.clientId = ? AND s.runId = ? AND i.reference = ? AND s.reversed = 0', [b.clientId, run.runId, reference])) unsettle(b, s.id, line.date)
    // The charge of the bank stays with whoever has to bear it.
    if (line.fee) receive(b, { date: line.date, account, amount: -line.fee, text: `Entgelt Rücklastschrift ${formatReference(reference)}`, name: line.name, key: `${key}#fee` })
    b.db.insert('publicPayments', { clientId: b.clientId, date: line.date, account, amount: -amount, name: line.name, text: line.text, key, createdBy: b.userId })
    return true
  }
  return false
}
/** Balance at the end of each day of the statement, for the daily closing. */
function keepBalances(b: Books, account: string, s: Statement): void {
  const last = s.to ?? s.lines.at(-1)?.date
  if (!last) return
  let balance = s.closing!
  const keep = (date: string) => b.db.run('INSERT INTO publicBankBalances (clientId, account, date, amount) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET amount = excluded.amount', [b.clientId, account, date, balance])
  keep(last)
  for (const day of [...new Set(s.lines.map((l) => l.date))].sort().reverse()) {
    if (day < last) keep(day)
    balance -= s.lines.filter((l) => l.date === day).reduce((n, l) => n + l.amount, 0)
  }
}

/** Claims an unclear payment may belong to: the same name, or the same amount. */
function ideas(b: Books, p: Payment, open: OpenItem[]): OpenItem[] {
  const words = (t: string | null) => new Set((t ?? '').toLowerCase().split(/[^a-zäöüß]+/).filter((w) => w.length > 2))
  const mine = words(p.name)
  return open.filter((i) => (p.open > 0 ? i.direction === 'in' && i.open > 0 : i.direction === 'out' && i.open > 0) && (Math.abs(p.open) === i.open || [...words(i.name)].some((w) => mine.has(w)))).slice(0, 12)
}

export const paymentsApi = {
  payments: body('bank:read', { from: zDate, to: zDate, unclear: z.boolean().default(false) }, (c, i) => {
    if (diffDays(i.from, i.to) > 1100) throw new AppError('Bitte wählen Sie höchstens drei Jahre.')
    const rows = c.db.all<Payment>(`SELECT id, date, account, amount, open, name, iban, text FROM publicPayments WHERE clientId = ? AND ${i.unclear ? 'open <> 0 AND date <= ?' : 'date BETWEEN ? AND ?'} ORDER BY date DESC, id DESC LIMIT 2000`, i.unclear ? [c.clientId, i.to] : [c.clientId, i.from, i.to])
    const open = rows.some((p) => p.open) ? items(c) : []
    const references = new Map(c.db.all<{ paymentId: number; list: string }>('SELECT s.paymentId, group_concat(DISTINCT i.reference) AS list FROM publicSettlements s JOIN publicItems i ON i.id = s.itemId WHERE s.clientId = ? AND s.paymentId IS NOT NULL GROUP BY s.paymentId', [c.clientId]).map((r) => [r.paymentId, r.list.split(',')]))
    return rows.map((p) => ({ ...p, references: references.get(p.id) ?? [], ideas: p.open ? ideas(c, p, open).map((i2) => ({ id: i2.id, name: i2.name, text: i2.text, reference: i2.reference, due: i2.due, open: i2.open })) : [] }))
  }),
  receive: body('bank:write', { date: zDate, account: z.string(), amount: zCents, name: z.string().trim().max(120).nullable().default(null), text: z.string().trim().max(200).default(''), reference: z.string().trim().max(20).nullable().default(null) }, (c, i) => {
    requireOfficer(c, 'cash')
    const known = (reference: string) => items(c, { reference, all: true }).length > 0
    // Items taken over from another program keep their old signs.
    const reference = i.reference && (known(i.reference) ? i.reference : plainReference(i.reference))
    if (reference && !known(reference)) throw new AppError(isReference(reference) ? 'Zu diesem Kassenzeichen gibt es keine Posten.' : 'Dieses Kassenzeichen stimmt nicht, die Prüfziffer passt nicht.', 'reference')
    const done = receive(c, { ...i, reference })
    c.audit('create', 'publicPayment', done.id, i)
    return done
  }),
  assignPayment: body('bank:write', { paymentId: zId, itemIds: z.array(zId).min(1).max(200), date: zDate }, (c, i) => {
    requireOfficer(c, 'cash')
    const amount = assign(c, i.paymentId, i.itemIds, i.date)
    c.audit('assign', 'publicPayment', i.paymentId, i)
    return { amount }
  }),
  payBack: body('bank:write', { paymentId: zId, partnerId: zId, date: zDate }, (c, i) => {
    requireOfficer(c, 'cash')
    const itemId = payBack(c, i.paymentId, i.partnerId, i.date)
    c.audit('payBack', 'publicPayment', i.paymentId, i)
    return { itemId }
  }),
  unsettle: body('bank:write', { settlementId: zId, date: zDate }, (c, i) => {
    requireOfficer(c, 'cash')
    c.db.tx(() => {
      const s = c.db.one<{ paymentId: number | null; amount: number; kind: string }>('SELECT paymentId, amount, kind FROM publicSettlements WHERE id = ? AND clientId = ?', [i.settlementId, c.clientId])
      unsettle(c, i.settlementId, i.date)
      // The money is still there: it goes back to the unclear payments.
      if (s?.kind === 'payment' && s.paymentId) {
        const p = requirePayment(c, s.paymentId)
        bySelf(() => post(c.db, c.clientId, [{ date: i.date, amount: Math.abs(s.amount), side: p.amount > 0 ? 'S' : 'H', account: p.account, contra: foreignAccount(c), text: `Zuordnung aufgehoben ${p.text}`.slice(0, 200), origin: `public:payment:${p.id}` }], { userId: c.userId, origin: 'payments' }))
      }
      if (s?.paymentId) c.db.run('UPDATE publicPayments SET open = open + ? WHERE id = ?', [Math.sign(requirePayment(c, s.paymentId).amount) * Math.abs(s.amount), s.paymentId])
    })
    c.audit('reverse', 'publicSettlement', i.settlementId, i)
    return true
  }),
  offsetCredits: body('bank:write', { reference: z.string(), date: zDate }, (c, i) => {
    const amount = offsetCredits(c, i.reference, i.date)
    c.audit('offset', 'publicItem', null, { ...i, amount })
    return { amount }
  }),
}
