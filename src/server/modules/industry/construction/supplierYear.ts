import { today, year } from '../../../../core/dates.ts'
import { type Before, needsWithholding, withheld } from '../../../../core/industry/construction/withholding.ts'
import { round, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import { getChart } from '../../ledger/chart.ts'
import { items } from '../../opos/service.ts'
import { type Certificate, certificates, stateOf } from './certificates.ts'

export interface SupplierBill {
  entryId: number
  doc1: string | null
  date: string
  dueDate: string
  open: number
  /** Part of it nothing was withheld from yet. */
  free: number
  /** VAT the client owes itself on the free part, § 13b UStG. */
  owed: number
  /** Deduction from the free part alone. */
  base: number
  amount: number
  kept: boolean
  /** A certificate covers this invoice today. */
  exempt: boolean
  /** Open at the end of a past year, paid since then. */
  settled: boolean
}
export interface SupplierYear {
  partnerId: number
  account: string
  name: string
  paid: number
  open: number
  /** Payments of the calendar year with VAT, made and expected, that no certificate covers. */
  total: number
  /** Paid with VAT under a certificate. */
  exempt: number
  /** Paid with VAT without certificate and without deduction. */
  late: number
  /** Paid this year on invoices whose deduction belongs to an earlier year. It counts there, not here. */
  earlier: number
  before: Before
  certificate: (Pick<Certificate, 'validTo' | 'number' | 'onlyFor'> & { state: string }) | null
  needed: boolean
  kept: number
  bills: SupplierBill[]
}

interface Bill {
  gross: number
  owed: number
  /** Where the name of a contract can stand. */
  words: string
}
/** Gross and own VAT of an invoice as it was posted. A retention paid out later follows its invoice. */
function billOf(db: Db, clientId: number, account: string, entryId: number): Bill {
  const read = (id: number): Bill & { origin: string | null } => {
    const { gross, owed } = db.one<{ gross: number; owed: number }>(
      `SELECT COALESCE(SUM(CASE WHEN account = $account THEN credit - debit END), 0) AS gross, COALESCE(SUM(CASE WHEN vatRole IN ('out', 'pending') AND vatCode LIKE 'RC13B%' THEN credit - debit END), 0) AS owed
       FROM postings WHERE entryId = $id AND book IN ('all', 'hgb')`, { account, id })!
    const { origin, words } = db.one<{ origin: string | null; words: string }>(
      `SELECT e.origin, concat_ws(' ', e.doc1, e.text, e.cost1, e.cost2, k.name) AS words FROM entries e LEFT JOIN costCenters k ON k.clientId = e.clientId AND k.dimension = 2 AND k.nr = e.cost2 WHERE e.id = $id AND e.clientId = $clientId`, { id, clientId })!
    return { gross, owed, words, origin }
  }
  const bill = read(entryId)
  const retention = bill.origin?.match(/^invoice:retention:(\d+):/)?.[1]
  if (!retention) return bill
  const source = db.value<number>(
    `SELECT i.entryId FROM buildRetentions r JOIN entries e ON e.clientId = r.clientId AND e.doc1 = r.doc1 JOIN opItems i ON i.entryId = e.id AND i.account = $account
     WHERE r.id = $id AND r.clientId = $clientId AND i.type = 'invoice' AND e.id <> $entryId ORDER BY e.id LIMIT 1`, { account, id: Number(retention), clientId, entryId })
  return source ? read(source) : bill
}
const owedOn = (part: number, b: Bill | null) => (b?.gross ? round((part * b.owed) / b.gross) : 0)

/** A certificate for a single contract covers the invoices that name it. */
const covers = (list: Certificate[], partnerId: number, day: string, words: string) =>
  list.some((c) => c.kind === 'exemption' && c.partnerId === partnerId && c.validFrom <= day && c.validTo >= day && (!c.onlyFor || words.toLowerCase().includes(c.onlyFor.toLowerCase())))

interface Kept { entryId: number | null; invoiceId: number | null; doc1: string | null; docDate: string; paidOn: string; part: number; base: number; amount: number }
interface Invoice { entryId: number; doc1: string | null; docDate: string; amount: number }
/** Invoice a deduction was made from. Rows of earlier versions carry no invoice, or the first entry with the same number. */
function invoiceOf(k: Kept, invoices: Invoice[], tax: number | null): number | null {
  const linked = invoices.find((i) => i.entryId === k.invoiceId)
  if (linked?.docDate === k.docDate) return linked.entryId
  const same = invoices.filter((i) => i.docDate === k.docDate && i.doc1 === k.doc1)
  return (same.find((i) => i.amount === k.base) ?? same[0])?.entryId ?? tax ?? linked?.entryId ?? null
}

/**
 * Building firms the client pays, with what § 48 EStG asks for in a calendar year. `entryId`: invoice that is paid this year in any case.
 * A payment whose tax was withheld counts in the year of the deduction (§ 48a Abs. 1 EStG), also when the money goes out after the turn of the year.
 */
export function supplierYears(db: Db, c: Client, ofYear: number, day: string, rentOnly: boolean, only: { partnerId?: number; entryId?: number } = {}): SupplierYear[] {
  const list = certificates(db, c.id)
  const chart = getChart(db, c)
  const partners = db.all<{ partnerId: number; account: string; name: string }>(
    'SELECT p.id AS partnerId, p.account, p.name FROM buildPartners b JOIN partners p ON p.id = b.partnerId WHERE b.clientId = $clientId AND ($partnerId IS NULL OR p.id = $partnerId) ORDER BY p.name', { clientId: c.id, partnerId: only.partnerId })
  const range = { clientId: c.id, from: `${ofYear}-01-01`, to: `${ofYear}-12-31` }
  // A year that is over is shown as it stood on its last day. Who books a payment for it works with what is open today.
  const past = !only.entryId && range.to < today()
  const asOf = past ? range.to : undefined
  const inYear = (d: string) => d >= range.from && d <= range.to
  return partners.map((p) => {
    const cache = new Map<number, Bill>()
    const bill = (id: number) => cache.get(id) ?? cache.set(id, billOf(db, c.id, p.account, id)).get(id)!
    const matches = db.all<{ payment: number; invoice: number; amount: number; date: string }>(
      `SELECT d.entryId AS payment, i.entryId AS invoice, m.amount, d.date FROM opMatches m JOIN opItems d ON d.id = m.debitId JOIN opItems i ON i.id = m.creditId
       WHERE m.clientId = $clientId AND i.account = $account AND m.until IS NULL AND ($asOf IS NULL OR d.date <= $asOf) ORDER BY d.date, d.entryId`, { clientId: c.id, account: p.account, asOf })
    const invoices = db.all<Invoice>(
      `SELECT i.entryId, e.doc1, i.docDate, -i.amount AS amount FROM opItems i JOIN entries e ON e.id = i.entryId
       WHERE i.clientId = $clientId AND i.account = $account AND i.state = 'live' AND i.amount < 0 AND ($asOf IS NULL OR i.date <= $asOf) ORDER BY i.date, i.id`, { clientId: c.id, account: p.account, asOf })
    const kept = db.all<Kept>(
      'SELECT entryId, invoiceId, doc1, docDate, paidOn, part, base, amount FROM buildWithheld WHERE clientId = $clientId AND partnerId = $partnerId AND ($asOf IS NULL OR paidOn <= $asOf) ORDER BY paidOn, id', { clientId: c.id, partnerId: p.partnerId, asOf })
      .map((k) => {
        const invoiceId = invoiceOf(k, invoices, matches.find((m) => m.payment === k.entryId)?.invoice ?? null)
        const b = invoiceId ? bill(invoiceId) : null
        // Before `part` existed, the base with the client's own VAT was all there was.
        const part = b?.owed && k.part === k.base ? round((k.base * b.gross) / (b.gross + b.owed)) : k.part
        // left: what the supplier still gets. loose: money that went out for it without being matched to the invoice.
        return { ...k, invoiceId, left: Math.max(0, part - k.amount), sent: 0, loose: 0 }
      })
    const own = kept.filter((k) => year(k.paidOn) === ofYear)
    const taxes = new Map(kept.map((k) => [k.entryId, k.invoiceId]))
    const settled = db.all<{ id: number; date: string; other: string; amount: number }>(
      `SELECT id, date, CASE WHEN account = $nr THEN contra ELSE account END AS other, CASE WHEN (account = $nr) = (side = 'S') THEN amount ELSE -amount END AS amount FROM entries
       WHERE clientId = $clientId AND $nr IN (account, contra) AND date >= $from AND ($asOf IS NULL OR date <= $asOf) AND phase = 'run' ORDER BY date, id`, { clientId: c.id, from: kept[0] && kept[0].paidOn < range.from ? kept[0].paidOn : range.from, asOf, nr: p.account })
      .filter((m) => taxes.has(m.id) || chart.get(m.other)?.bank || chart.get(m.other)?.cash)
    const all = items(db, c.id, { account: p.account, asOf })
    const newest = invoices.at(-1)

    // Payments by invoice, so that rounding happens once for each of them. An advance without invoice follows the newest one.
    const covered = new Map<number, number>()
    const taxable = new Map<number, number>()
    const add = (to: Map<number, number>, id: number, amount: number) => void to.set(id, (to.get(id) ?? 0) + amount)
    const linked = new Set<number>()
    let earlier = 0
    for (const m of settled) {
      const now = inYear(m.date)
      if (taxes.has(m.id)) {
        if (now) add(taxable, taxes.get(m.id) ?? newest?.entryId ?? 0, m.amount)
        continue
      }
      const parts = m.amount > 0 ? matches.filter((x) => x.payment === m.id).map((x) => ({ invoice: x.invoice, amount: x.amount })) : []
      const rest = m.amount - sum(parts.map((x) => x.amount))
      const waits = kept.find((k) => k.left > 0 && k.left === rest && k.paidOn <= m.date)
      if (waits) {
        waits.loose += rest
        linked.add(m.id)
      }
      for (const x of [...parts, ...(rest !== 0 ? [{ invoice: waits?.invoiceId ?? newest?.entryId ?? 0, amount: rest }] : [])]) {
        let open = x.amount
        for (const k of kept.filter((k) => (k.invoiceId === x.invoice || k === waits) && k.left > 0 && k.paidOn <= m.date)) {
          const taken = Math.max(0, Math.min(k.left, open))
          k.left -= taken
          k.sent += taken
          open -= taken
          if (now && !own.includes(k)) earlier += taken
        }
        if (now && open !== 0) add(covers(list, p.partnerId, m.date, x.invoice ? bill(x.invoice).words : '') ? covered : taxable, x.invoice, open)
      }
    }
    const bills = all.filter((d) => d.open > 0).map((b): SupplierBill => {
      const tax = bill(b.entryId)
      const rows = kept.filter((k) => k.invoiceId === b.entryId)
      const matched = sum(matches.filter((m) => m.invoice === b.entryId && taxes.has(m.payment)).map((m) => m.amount))
      const loose = Math.max(0, sum(rows.map((k) => k.amount)) - matched) + sum(rows.map((k) => k.loose))
      let free = Math.max(0, b.open - loose)
      // Withheld already, but the money for the supplier is still to go out.
      for (const k of rows) {
        const waiting = Math.min(free, k.left)
        free -= waiting
        if (own.includes(k)) add(taxable, b.entryId, waiting)
      }
      const owed = owedOn(free, tax)
      return { entryId: b.entryId, doc1: b.doc1, date: b.date, dueDate: b.dueDate, open: b.open, free, owed, ...withheld({ paid: free, owed, date: day }), kept: free === 0, exempt: covers(list, p.partnerId, day, tax.words), settled: false }
    })
    for (const k of own) if (k.invoiceId && k.sent) add(taxable, k.invoiceId, k.sent)
    if (past) {
      const still = new Set(items(db, c.id, { account: p.account }).map((i) => i.entryId))
      for (const b of bills) b.settled = !still.has(b.entryId)
    }
    const withTax = (map: Map<number, number>) => sum([...map].map(([id, amount]) => amount + owedOn(amount, id ? bill(id) : null)))
    const before: Before = { base: withTax(taxable), declared: sum(own.map((k) => k.base)), kept: sum(own.map((k) => k.amount)) }
    // What nobody paid in a year that is over counts in the next one.
    const expected = past ? [] : bills.filter((b) => !b.exempt && (b.entryId === only.entryId || b.dueDate <= range.to))
    // Credit notes and overpayments that are still open will be set off against the next payment.
    const credits = all.filter((d) => d.open < 0 && !taxes.has(d.entryId) && !linked.has(d.entryId)).map((d) => d.open + owedOn(d.open, d.type === 'credit' ? bill(d.entryId) : newest ? bill(newest.entryId) : null))
    const total = Math.max(before.base, before.base + sum(expected.map((b) => b.base)) + sum(credits))

    const mine = list.filter((x) => x.kind === 'exemption' && x.partnerId === p.partnerId)
    const certificate = mine.filter((x) => x.validFrom <= day && x.validTo >= day).sort((a, b) => Number(a.onlyFor !== null) - Number(b.onlyFor !== null))[0] ?? mine.at(-1) ?? null
    const valid = certificate !== null && !certificate.onlyFor && stateOf(certificate, day) !== 'expired' && certificate.validFrom <= day
    return {
      ...p, bills, total, before, paid: sum(settled.filter((m) => inYear(m.date) && !taxes.has(m.id)).map((m) => m.amount)), open: sum(all.map((d) => d.open)), exempt: withTax(covered),
      late: Math.max(0, before.base - before.declared), earlier, kept: before.kept,
      certificate: certificate && { validTo: certificate.validTo, number: certificate.number, onlyFor: certificate.onlyFor, state: stateOf(certificate, day) },
      needed: needsWithholding({ yearTotal: total, certificate: valid, rentOnly, date: day }),
    }
  })
}
/** Day a calendar year is looked at. */
export const dayIn = (ofYear: number): string => (ofYear === year(today()) ? today() : `${ofYear}-12-31`)
