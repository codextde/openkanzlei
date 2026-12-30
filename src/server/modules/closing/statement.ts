import { statementWords } from '../../../core/closing/entity.ts'
import { addDays, addMonths, formatDate } from '../../../core/dates.ts'
import { buildStatement } from '../../../core/reports/statements.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { accountOf, balancesAt, previousYear } from '../reports/data.ts'
import { type HgbStatement, hgbStatement, type StatementQuery } from '../reports/service.ts'

/** The books start here with values from another program. A short first year is a new company, it has no year before. */
const takenOver = (db: Db, fy: FiscalYear): boolean =>
  !previousYear(db, fy) && addMonths(fy.start, 12) <= addDays(fy.end, 1) && db.value("SELECT 1 FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase = 'open' LIMIT 1", [fy.clientId, fy.id]) !== null

/** Names of the year and of the one before it, null where nothing is known of it. */
export type YearNames = [string, string | null]
export function yearNames(db: Db, fy: FiscalYear): { balance: YearNames; result: YearNames } {
  const before = previousYear(db, fy)?.name ?? null
  const last = addDays(fy.start, -1)
  return { balance: [fy.name, before ?? (takenOver(db, fy) ? (last.endsWith('-12-31') ? last.slice(0, 4) : formatDate(last)) : null)], result: [fy.name, before] }
}

/** Balance sheet and P&L; opening values taken over from another program are the balance sheet of the year before (§ 265 Abs. 2 HGB). */
export function closingStatement(db: Db, client: Client, fy: FiscalYear, query: StatementQuery): HgbStatement {
  const s = hgbStatement(db, client.id, fy, query)
  if (!takenOver(db, fy)) return s
  const chart = getChart(db, client)
  const { list, opening } = balancesAt(db, client, fy, fy.end, s.book)
  const collective = { customer: chart.std(chart.collectiveAccount('customer')), supplier: chart.std(chart.collectiveAccount('supplier')) }
  const { aktiva, passiva, total, previousDifference } = buildStatement(list, [...opening].map(([nr, amount]) => ({ account: accountOf(chart, nr), amount })), { legal: s.legal, size: s.size, method: s.method, grossResult: query.grossResult, interim: false, collective, ...statementWords(client.legalForm) }, [])
  return { ...s, aktiva, passiva, total, previousDifference }
}
