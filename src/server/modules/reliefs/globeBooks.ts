import { addDays } from '../../../core/dates.ts'
import { elsterTaxNumber } from '../../../core/elster/taxnumber.ts'
import { type Cents, sum } from '../../../core/money.ts'
import { emptyUnit, type GlobeUnit } from '../../../core/tax/reliefs/globe.ts'
import { getClient } from '../../access.ts'
import type { Client, Ctx } from '../../module.ts'
import { booksAt } from '../costing/companyBooks.ts'
import { type Member, memberList, memberOn } from '../costing/members.ts'
import { getChart } from '../ledger/chart.ts'

type Reader = Pick<Ctx, 'db' | 'can'>
type Figures = Partial<Pick<GlobeUnit, 'revenue' | 'income' | 'taxExpense' | 'current' | 'deferred' | 'payroll' | 'assets'>>
/** A company with what its books hold for the year; `missing` says why there is nothing. */
export interface FromBooks {
  unit: GlobeUnit
  figures: Figures
  missing: 'books' | 'rate' | null
}
/** Figures of a company for the minimum tax from its closed or running year that ends on `end`, null without books; `rate`: 1 EUR in the currency of its books. */
function figures(c: Reader, client: Client, end: string, rate: number): Figures | null {
  const books = booksAt(c.db, client, end)
  if (!books?.fy || !Object.keys(books.positions).length) return null
  const start = booksAt(c.db, client, addDays(books.fy.start, -1))
  const at = (p: Record<string, Cents> | undefined, prefix: string) => sum(Object.entries(p ?? {}).filter(([id]) => id === prefix || id.startsWith(`${prefix}.`) || (prefix === 'guv.6' && /^guv\.6[ab]/.test(id))).map(([, v]) => v))
  const euro = (v: Cents) => Math.round(v / rate) || 0
  const chart = getChart(c.db, client)
  // Deferred taxes stand on their own accounts inside the income taxes.
  const deferred = sum(c.db.all<{ account: string; amount: number }>(
    "SELECT account, SUM(debit - credit) AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase <> 'open' AND book IN ('all','hgb') AND date <= ? GROUP BY account", [client.id, books.fy.id, end],
  ).filter((r) => { const a = chart.get(r.account); return a?.hgb === 'guv.14' && /latente/i.test(a.name) }).map((r) => r.amount))
  const taxes = at(books.positions, 'guv.14')
  const earned = Object.entries(books.positions).filter(([id]) => id.startsWith('guv.'))
  const result = -sum(earned.map(([, v]) => v))
  const assets = euro(Math.round((at(books.positions, 'aktiva.A.II') + at(start?.positions, 'aktiva.A.II')) / 2))
  // With opening balances alone the books say nothing about the result.
  return !earned.length ? { assets } : {
    assets, revenue: euro(-at(books.positions, 'guv.1')), income: euro(result), taxExpense: euro(taxes), current: euro(taxes - deferred), deferred: euro(deferred), payroll: euro(at(books.positions, 'guv.6')),
  }
}
function fromBooks(c: Reader, client: Client, end: string, more: Partial<GlobeUnit> = {}, rate: number | null = 1): FromBooks {
  const found = figures(c, client, end, rate ?? 1)
  return {
    unit: { ...emptyUnit(`c${client.id}`), name: client.name, tin: elsterTaxNumber(client.taxNumber, client.state) ?? '', ...more },
    figures: (rate && found) || {}, missing: !found ? 'books' : rate ? null : 'rate',
  }
}

/** The companies of the group accounts this client belongs to, or the client alone. */
export function globeUnits(c: Reader, client: Client, end: string): FromBooks[] {
  const group = c.db.one<{ id: number; parentId: number; taxRate: number }>('SELECT id, parentId, taxRate FROM consolidationGroups WHERE municipal = 0 AND (parentId = $id OR id IN (SELECT groupId FROM groupMembers WHERE clientId = $id)) ORDER BY parentId = $id DESC LIMIT 1', { id: client.id })
  if (!group) return [fromBooks(c, client, end)]
  const allowed = (id: number) => id === client.id || c.can('steuern:read', id)
  const members = memberList(c.db, group.id).map((m) => memberOn(m, end)).filter((m) => m.share > 0 && ['full', 'proportional', 'equity'].includes(m.method) && allowed(m.clientId))
  const parent = `c${group.parentId}`
  const one = (m: Member): FromBooks => {
    const rate = m.currency === 'EUR' ? 1 : (c.db.value<number>('SELECT average FROM groupRates WHERE memberId = ? AND year = ?', [m.id, end]) ?? null)
    // Joint ventures are held with at least half (§ 67 Abs. 4); smaller holdings without control do not belong to the group.
    const kind = m.method !== 'full' ? { kind: 'venture' as const, part: m.name } : m.share <= 30 ? { kind: 'minority' as const } : {}
    return fromBooks(c, getClient(c.db, m.clientId), end, { holders: [{ unit: parent, share: m.share }], deferredRate: group.taxRate, ...kind }, rate)
  }
  return [...(allowed(group.parentId) ? [fromBooks(c, getClient(c.db, group.parentId), end, { deferredRate: group.taxRate })] : []), ...members.filter((m) => m.method === 'full' || m.share >= 50).map(one)]
}
