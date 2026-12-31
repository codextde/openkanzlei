import { type TillDuty, tillDuty, tillDutyLimits, type tillStates, type TurnoverYear } from '../../../core/cash/duty.ts'
import { today, year as yearOf } from '../../../core/dates.ts'
import { expand } from '../../../core/ledger/expand.ts'
import { LedgerError } from '../../../core/ledger/types.ts'
import { type Cents, round, splitGross, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { clientSetting } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { ledgerContext } from '../ledger/service.ts'
import { settledItems } from '../opos/service.ts'
import { ownIncome } from '../taxes/incomeKind.ts'
import { totalTurnover, turnoverRule } from '../vat/turnover.ts'
import { getBook } from './books.ts'
import { entriesWhere, ledgerLine } from './entries.ts'

/** What a client keeps about § 146b AO: released by the tax office since this day (Abs. 4). */
export interface TillDutySettings {
  released: string | null
}
export const tillDutySettings = (client: Client): TillDutySettings => clientSetting(client, 'tillDuty', { released: null })

const inBooks = "p.phase <> 'open' AND p.book IN ('all','hgb')"

export interface CashTurnover {
  /** What belongs to the total turnover of § 19 Abs. 2 UStG. */
  counted: Cents
  /** Exempt sales, which that turnover leaves out. */
  exempt: Cents
}
/** Sales of a calendar year paid in cash, without the tax: straight into the till, invoices paid in cash, and lines that still wait in the cash book. */
export function cashTurnover(db: Db, client: Client, year: number): CashTurnover {
  const chart = getChart(db, client)
  const rule = turnoverRule(db, client)
  const [from, to] = [`${year}-01-01`, `${year}-12-31`]
  const result = { counted: 0, exempt: 0 }
  const cashAccounts = JSON.stringify(chart.all().filter((a) => a.cash).map((a) => a.nr))
  const waiting = entriesWhere(db, 'clientId = $id AND transferredAt IS NULL AND date BETWEEN $from AND $to', { id: client.id, from, to })
  const inYears = `p.clientId = $id AND p.fiscalYearId IN (SELECT id FROM fiscalYears WHERE clientId = $id AND start <= $to AND "end" >= $from) AND p.date BETWEEN $from AND $to AND p.account IN (SELECT value FROM json_each($cash)) AND ${inBooks}`
  const params = { id: client.id, from, to, cash: cashAccounts }
  // Most clients take little cash. Then nobody has to ask what it was for.
  const received = (db.value<number>(`SELECT SUM(p.debit) FROM postings p WHERE ${inYears}`, params) ?? 0) + sum(waiting.flatMap((e) => e.splits.map((x) => Math.abs(x.amount))))
  if (received < tillDutyLimits.cash) return result

  const advance = (nr: string) => Boolean(chart.get(nr)?.hgb?.startsWith('passiva.C.3'))
  const isTaking = (nr: string) => chart.get(nr)?.kind === 'revenue' || advance(nr)
  const cards = new Set(db.all<{ nr: string }>('SELECT cardAccount AS nr FROM cashBooks WHERE clientId = ? AND cardAccount IS NOT NULL', [client.id]).map((r) => r.nr))
  type Part = { account: string; code: string | null; amount: Cents }
  // An advance is turnover when the money comes (§ 13 Abs. 1 Nr. 1 a UStG).
  const worth = (rows: Part[], share = 1) => {
    result.counted += share * sum(rows.filter((r) => advance(r.account) || (isTaking(r.account) && rule.counts(r.account, r.code))).map((r) => rule.net(r.account, r.code, r.amount, to)))
    result.exempt += share * sum(rows.filter((r) => rule.exempt(r.account, r.code)).map((r) => r.amount))
  }

  // Every line of a closing goes through the drawer in full; what was paid by card leaves it again.
  let [takings, byCard] = [0, 0]
  const direct: Part[] = []
  const paid: { id: number; amount: Cents }[] = []
  const throughCash = `SELECT p.entryId AS id, SUM(p.debit - p.credit) AS amount FROM postings p WHERE ${inYears} GROUP BY p.entryId`
  for (const r of db.all<{ id: number; other: string; amount: Cents }>(`SELECT c.id, CASE WHEN e.account IN (SELECT value FROM json_each($cash)) THEN e.contra ELSE e.account END AS other, c.amount FROM (${throughCash}) c JOIN entries e ON e.id = c.id`, params)) {
    if (isTaking(r.other)) takings += r.amount
    else if (cards.has(r.other)) byCard -= r.amount
    else if (chart.get(r.other)?.kind === 'customer') paid.push(r)
  }
  direct.push(...db.all<Part>(`SELECT p.account, p.vatCode AS code, SUM(p.credit - p.debit) AS amount FROM (${throughCash}) c JOIN postings p ON p.entryId = c.id WHERE ${inBooks} GROUP BY p.account, p.vatCode`, params))

  let unknown = 0
  for (const e of waiting) {
    const book = getBook(db, client.id, e.bookId)
    for (const split of e.splits) {
      if (!split.account || !split.amount) continue
      if (cards.has(split.account)) byCard -= split.amount
      else if (chart.get(split.account)?.kind === 'customer') unknown += split.amount
      if (!isTaking(split.account)) continue
      takings += split.amount
      direct.push(...postingsOf(ledgerLine(book, e, split)).filter((p) => p.account !== book.account).map((p) => ({ account: p.account, code: p.vatCode ?? null, amount: p.credit - p.debit })))
    }
  }
  function postingsOf(line: ReturnType<typeof ledgerLine>) {
    try {
      return expand(line, ledgerContext(chart, client))
    } catch (error) {
      if (!(error instanceof LedgerError)) throw error
      return []
    }
  }
  worth(direct, takings > 0 ? Math.max(0, 1 - byCard / takings) : 1)

  const settled = Map.groupBy(settledItems(db, client.id, paid.map((p) => p.id)), (s) => s.entryId)
  const invoice = (id: number) => db.all<Part & { gross: Cents }>("SELECT p.account, p.vatCode AS code, p.credit - p.debit AS amount, e.amount AS gross FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.entryId = ? AND p.book IN ('all','hgb')", [id])
  for (const p of paid) {
    const items = (settled.get(p.id) ?? []).filter((s) => s.invoiceId !== null)
    const sign = Math.sign(p.amount)
    for (const s of items) {
      const rows = invoice(s.invoiceId!)
      if (rows[0]?.gross) worth(rows, (sign * s.amount) / rows[0].gross)
    }
    unknown += sign * Math.max(0, Math.abs(p.amount) - sum(items.map((s) => s.amount)))
  }
  // Money whose invoice nobody knows: the usual rate is taken off.
  result.counted += client.vatMethod === 'none' ? unknown : splitGross(unknown, 19).net
  return { counted: round(result.counted), exempt: round(result.exempt) }
}

export interface ClientTill {
  state: keyof typeof tillStates
  names: string[]
}
/** Tills the program knows: the register, the archive, and closings typed or read in. */
export function clientTill(db: Db, clientId: number): ClientTill {
  const listed = db.all<{ name: string; tse: number }>("SELECT COALESCE(NULLIF(TRIM(COALESCE(maker, '') || ' ' || COALESCE(model, '')), ''), serial) AS name, COALESCE(tseSerial, '') <> '' AS tse FROM cashTills WHERE clientId = ? AND retired IS NULL", [clientId])
  const archived = db.all<{ name: string; tse: number }>("SELECT TRIM(g.brand || ' ' || g.name) AS name, EXISTS (SELECT 1 FROM tillReceipts r JOIN tillClosings c ON c.id = r.closingId WHERE c.registerId = g.id AND r.tseNumber IS NOT NULL) AS tse FROM tillRegisters g WHERE g.clientId = ?", [clientId])
  const known = listed.length ? listed : archived
  const signing = known.filter((t) => t.tse)
  const tse = [...listed, ...archived].some((t) => t.tse) || db.value('SELECT 1 FROM tillUnits WHERE clientId = ? LIMIT 1', [clientId]) !== null
  const other = db.value("SELECT 1 FROM cashReports WHERE clientId = $id AND cancelled = 0 UNION ALL SELECT 1 FROM cashBooks WHERE clientId = $id AND kind = 'till' AND active = 1 LIMIT 1", { id: clientId }) !== null
  return { state: tse ? 'tse' : known.length || other ? 'till' : 'none', names: [...new Set((signing.length ? signing : known).map((t) => t.name))].slice(0, 4) }
}

export interface ClientDuty extends Omit<TillDuty, 'until'> {
  till: ClientTill
  released: string | null
  /** Only with these exempt sales in cash the client is over the limit, and the law does not say whether they count. */
  exempt: Cents | null
}
/** Only a trade, a farm or a profession has the duty, not a household, an office of a public body or somebody who lets property (§ 146b Abs. 1 Satz 1 AO). */
function hasBusiness(db: Db, client: Client): boolean {
  if (client.legalForm === 'kommune') return false
  const kind = ownIncome(db, client)?.kind
  return client.legalForm === 'privat' ? kind === 'farm' : kind !== 'rent' && kind !== 'capital'
}
interface YearFigures extends TurnoverYear {
  exempt: Cents
}
const closedYears = new WeakMap<Chart, Map<string, YearFigures>>()
/** Figures of a closed year stay until somebody books in it again, so the list of the firm need not read all years anew. */
function yearFigures(db: Db, client: Client, year: number): YearFigures {
  const { open, mark } = db.one<{ open: number; mark: string }>(
    `WITH years AS (SELECT id, status FROM fiscalYears WHERE clientId = $id AND start <= $to AND "end" >= $from)
     SELECT (SELECT COUNT(*) FROM years WHERE status = 'open') + (SELECT COUNT(*) FROM cashEntries WHERE clientId = $id AND transferredAt IS NULL AND date BETWEEN $from AND $to) AS open, (SELECT COUNT(*) || '/' || COALESCE(MAX(id), 0) FROM postings WHERE clientId = $id AND fiscalYearId IN (SELECT id FROM years)) AS mark`,
    { id: client.id, from: `${year}-01-01`, to: `${year}-12-31` })!
  const key = `${year}/${client.vatMethod}/${mark}`
  const chart = getChart(db, client)
  const kept = closedYears.get(chart) ?? new Map<string, YearFigures>()
  const known = open ? undefined : kept.get(key)
  if (known) return known
  const { counted, exempt } = cashTurnover(db, client, year)
  // Below 12,000 euros in cash the rest does not matter.
  const figures = { year, cash: counted, exempt, turnover: counted + exempt < tillDutyLimits.cash ? 0 : totalTurnover(db, client, year) }
  if (!open) closedYears.set(chart, kept.set(key, figures))
  return figures
}
/** Whether and from when a client has to use an electronic till (§ 146b AO, Art. 101a EGAO); null for everybody it does not concern. */
export function clientDuty(db: Db, client: Client): ClientDuty | null {
  const now = yearOf(today())
  const years: YearFigures[] = []
  for (let year = tillDutyLimits.firstYear; year <= now; year++) years.push(yearFigures(db, client, year))
  const running = (list: TurnoverYear[]) => { const duty = tillDuty(list, now); return duty?.until ? null : duty }
  const sure = running(years)
  const duty = sure ?? running(years.map((y) => ({ ...y, cash: y.cash + y.exempt })))
  if (!duty || !hasBusiness(db, client)) return null
  const cause = years.find((y) => y.year === duty.cause.year)!
  return { from: duty.from, mayEnd: duty.mayEnd, cause: { year: cause.year, turnover: cause.turnover, cash: cause.cash }, exempt: sure ? null : cause.exempt, till: clientTill(db, client.id), released: tillDutySettings(client).released }
}
