import { type Cents, sum } from '../../../core/money.ts'
import { buildingLimit, reverseVat } from '../../../core/tax/deductions/construction.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'
import { type CertificateRow, certificatesOf, covers, linesOf, optionsOf, packExemptions } from './store.ts'

export interface LedgerPayment {
  entryId: number
  date: string
  amount: Cents
  doc: string | null
}
const marks = (list: unknown[]) => list.map(() => '?').join(',')

/** Money paid to suppliers, without what was reversed and what is in the register already. */
export function ledgerPayments(db: Db, owner: Client, partnerId?: number, year?: number): (LedgerPayment & { partnerId: number })[] {
  const money = [...getChart(db, owner).all()].filter((a) => a.bank || a.cash).map((a) => a.nr)
  if (!money.length) return []
  return db.all(
    `SELECT s.id AS partnerId, e.id AS entryId, e.date, COALESCE(e.doc1, e.doc2) AS doc, SUM(p.debit - p.credit) AS amount
     FROM partners s JOIN postings p ON p.clientId = s.clientId AND p.account = s.account JOIN entries e ON e.id = p.entryId
     WHERE s.clientId = ? AND s.kind = 'supplier' ${partnerId ? 'AND s.id = ?' : ''} ${year ? 'AND p.date BETWEEN ? AND ?' : ''} AND p.phase = 'run' AND e.reversal = 0
       AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id) AND EXISTS (SELECT 1 FROM postings b WHERE b.entryId = e.id AND b.credit > 0 AND b.account IN (${marks(money)}))
       AND NOT EXISTS (SELECT 1 FROM withholdingPayments w WHERE w.entryId = e.id)
     GROUP BY s.id, e.id HAVING amount > 0 ORDER BY e.date, e.id`,
    [owner.id, ...(partnerId ? [partnerId] : []), ...(year ? [`${year}-01-01`, `${year}-12-31`] : []), ...money],
  )
}

/** Accounts where building work is booked; a hint only, the person decides. */
const building = /bauten|bauleistung|fremdleistung|instandhalt|reparatur|grundst|gebäude|einbau/i
const other = /maschin|ausstattung|hardware|software|fahrzeug|kfz|lizenz|überlassung|versicherung|absetzung|abschreib|verlust|buchwert|skonti|unbebaut|miet-|pacht/i

function accountsOf(db: Db, owner: Client): Map<number, { name: string; reverse: boolean }[]> {
  const chart = getChart(db, owner)
  const rows = db.all<{ partnerId: number; account: string }>(
    `SELECT DISTINCT s.id AS partnerId, x.account FROM partners s JOIN postings p ON p.clientId = s.clientId AND p.account = s.account AND p.credit > 0 JOIN postings x ON x.entryId = p.entryId AND x.debit > 0
     WHERE s.clientId = $id AND s.kind = 'supplier' UNION SELECT id, defaultAccount FROM partners WHERE clientId = $id AND kind = 'supplier' AND defaultAccount IS NOT NULL`, { id: owner.id })
  const known = rows.flatMap(({ partnerId, account }) => {
    const a = chart.get(account)
    return a && (a.kind === 'expense' || a.kind === 'asset') && building.test(a.name) && !other.test(a.name) ? [{ partnerId, name: a.name, reverse: Boolean(a.auto?.startsWith('RC13B')) }] : []
  })
  return Map.groupBy(known, (k) => k.partnerId)
}
export const usesReverse = (db: Db, owner: Client, partnerId: number): boolean => Boolean(accountsOf(db, owner).get(partnerId)?.some((a) => a.reverse))

/** Suppliers who may have done building work, were paid more than the limit in one year and showed no certificate for it. */
export function suggestionsOf(db: Db, owner: Client, year: number) {
  const limit = buildingLimit(optionsOf(db, owner.id).rentOnly)
  const ignored = new Set(db.all<{ partnerId: number }>('SELECT partnerId FROM withholdingIgnored WHERE clientId = ?', [owner.id]).map((r) => r.partnerId))
  const partners = new Map(db.all<{ id: number; name: string; partyId: number | null }>("SELECT s.id, s.name, w.id AS partyId FROM partners s LEFT JOIN withholdingParties w ON w.partnerId = s.id AND w.kind = 'builder' WHERE s.clientId = ? AND s.kind = 'supplier'", [owner.id]).map((p) => [p.id, p]))
  const accounts = accountsOf(db, owner)
  const certificates = certificatesOf(db, owner.id)
  const pack = packExemptions(db, owner.id)
  const lines = linesOf(db, owner.id)
  return [...Map.groupBy(ledgerPayments(db, owner, undefined, year), (p) => p.partnerId)].flatMap(([partnerId, all]) => {
    const { name, partyId } = partners.get(partnerId)!
    const booked = accounts.get(partnerId) ?? []
    if (ignored.has(partnerId) || (!partyId && !booked.length)) return []
    const own: CertificateRow[] = partyId ? (certificates.get(partyId) ?? []) : pack.filter((c) => c.partnerId === partnerId)
    const payments = all.filter((p) => !own.some((c) => covers(c, { paidOn: p.date, certificateId: null })))
    const reverse = booked.some((a) => a.reverse)
    const paid = sum(payments.map((p) => p.amount + (reverse ? reverseVat(p.amount) : 0)))
    const registered = sum(lines.filter((l) => l.partyId === partyId && l.kind === 'building' && l.paidOn.startsWith(String(year)) && l.free !== 'certificate' && l.free !== 'flats').map((l) => l.base))
    if (!payments.length || paid + registered <= limit) return []
    return [{ partnerId, partyId, name, accounts: [...new Set(booked.map((a) => a.name))], reverse, total: paid + registered, limit, payments: payments.map(({ partnerId: _, ...p }) => p) }]
  })
}
