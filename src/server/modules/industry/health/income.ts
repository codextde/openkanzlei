import { z } from 'zod'
import { kindsByAccount } from '../../../../core/industry/health/accounts.ts'
import { classify, type IncomeKindId, incomeKindIds, incomeKinds, type IncomeRule, kindLabel } from '../../../../core/industry/health/kinds.ts'
import { sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client, zDate, zId } from '../../../module.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { costLines } from '../../costing/lines.ts'
import { getChart } from '../../ledger/chart.ts'
import { previousYear, yearBefore } from '../../reports/data.ts'
import { eur } from '../../reports/service.ts'
import { requirePack } from '../store.ts'
import { healthSettings } from './settings.ts'

export const zRange = { fiscalYearId: zId, from: zDate, to: zDate }

export interface IncomeLine {
  entryId: number
  date: string
  account: string
  name: string
  text: string | null
  doc1: string | null
  /** Without VAT. */
  amount: number
  kind: IncomeKindId | null
  /** Booked as free of VAT. */
  free: boolean
}
interface RuleRow extends IncomeRule {
  id: number
}
const rulesOf = (db: Db, clientId: number) => db.all<RuleRow>('SELECT id, account, text, kind FROM healthRules WHERE clientId = ? ORDER BY account IS NULL, length(text) DESC, id', [clientId])

/** Turnover of the practice, booking by booking, with the kind the rules give it. */
export function incomeLines(db: Db, c: Client, from: string, to: string): IncomeLine[] {
  const chart = getChart(db, c)
  const known = new Map([...kindsByAccount(c.chart)].map(([nr, kind]) => [chart.std(nr), kind]))
  const rules = rulesOf(db, c.id)
  return db
    .all<Omit<IncomeLine, 'kind' | 'free' | 'name'>>(
      `SELECT p.entryId, p.date, p.account, e.text, e.doc1, SUM(p.credit - p.debit) AS amount FROM postings p JOIN entries e ON e.id = p.entryId
       WHERE p.clientId = ? AND p.date BETWEEN ? AND ? AND p.phase <> 'open' AND p.book IN ('all', 'hgb') GROUP BY p.entryId, p.account ORDER BY p.date DESC, p.entryId DESC`,
      [c.id, from, to],
    )
    .flatMap((l) => {
      const account = chart.get(l.account)
      if (account?.kind !== 'revenue' || account.bwa !== 'umsatz' || l.amount === 0) return []
      return [{ ...l, name: account.name, kind: classify(l, rules, (nr) => known.get(nr)), free: account.auto === 'SF' }]
    })
}

export function incomeOverview(db: Db, c: Client, fy: FiscalYear, from: string, to: string) {
  const { house } = healthSettings(db, c)
  const now = incomeLines(db, c, from, to)
  const last = previousYear(db, fy)
  const before = last ? incomeLines(db, c, yearBefore(from), yearBefore(to)) : []
  const of = (lines: IncomeLine[], kind: IncomeKindId | null) => sum(lines.filter((l) => l.kind === kind).map((l) => l.amount))
  const total = sum(now.map((l) => l.amount))
  const row = (kind: IncomeKindId | null) => ({
    kind, label: kind ? kindLabel(kind, house) : 'Noch nicht zugeordnet', group: kind ? incomeKinds[kind].group : null,
    amount: of(now, kind), previous: of(before, kind), share: total ? (of(now, kind) / total) * 100 : null, count: now.filter((l) => l.kind === kind).length,
  })
  const chart = getChart(db, c)
  const materials = costLines(db, c.id, fy, from, to).filter((l) => chart.get(l.account)?.bwa === 'material')
  const report = c.profitMethod === 'euer' ? eur(db, c.id, fy) : null
  return {
    house, total, previous: sum(before.map((l) => l.amount)), hasPrevious: Boolean(last), rows: [...incomeKindIds, null].map(row).filter((r) => r.amount !== 0 || r.previous !== 0),
    open: { count: now.filter((l) => l.kind === null).length, amount: of(now, null) }, material: sum(materials.map((l) => l.amount)),
    /** Whole year, as the form EÜR shows it. */
    eur: report && { income: report.income, expenses: report.expenses, profit: report.profit, year: fy.name },
  }
}

export const incomeApi = {
  healthIncome: client('rewe:read', zRange, (c, i) => {
    requirePack(c.db, c.clientId, 'health')
    return incomeOverview(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), i.from, i.to)
  }),
  healthIncomeLines: client('rewe:read', { from: zDate, to: zDate, kind: z.enum(incomeKindIds).nullable() }, (c, i) => {
    requirePack(c.db, c.clientId, 'health')
    return incomeLines(c.db, c.client, i.from, i.to).filter((l) => l.kind === i.kind)
  }),
  healthRules: client('rewe:read', {}, (c) => {
    const chart = getChart(c.db, c.client)
    const { house } = healthSettings(c.db, c.client)
    return rulesOf(c.db, c.clientId).map((r) => ({ ...r, accountName: r.account ? (chart.get(r.account)?.name ?? null) : null, label: kindLabel(r.kind, house) }))
  }),
  healthSaveRule: client('rewe:write', { id: zId.optional(), account: z.string().trim().regex(/^\d{4,8}$/).nullable(), text: z.string().trim().min(2, 'Bitte mindestens zwei Zeichen.').max(60).nullable(), kind: z.enum(incomeKindIds) }, (c, i) => {
    requirePack(c.db, c.clientId, 'health')
    if (!i.account && !i.text) throw new AppError('Bitte einen Text oder ein Konto angeben.', 'text')
    const account = i.account ? getChart(c.db, c.client).get(i.account) : null
    if (i.account && account?.kind !== 'revenue') throw new AppError('Bitte ein Erlöskonto wählen.', 'account')
    const row = { account: account?.nr ?? null, text: i.text, kind: i.kind }
    if (i.id && !c.db.value('SELECT id FROM healthRules WHERE id = ? AND clientId = ?', [i.id, c.clientId])) throw new AppError('Diese Regel gibt es nicht.')
    if (i.id) c.db.update('healthRules', i.id, row)
    const id = i.id ?? c.db.insert('healthRules', { clientId: c.clientId, ...row })
    c.audit(i.id ? 'update' : 'create', 'healthRule', id, row)
    return { id }
  }),
  healthRemoveRule: client('rewe:write', { id: zId }, (c, i) => {
    if (!c.db.run('DELETE FROM healthRules WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes) throw new AppError('Diese Regel gibt es nicht.')
    c.audit('delete', 'healthRule', i.id)
    return true
  }),
}
