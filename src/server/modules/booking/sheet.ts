import { addDays } from '../../../core/dates.ts'
import type { AccountKind } from '../../../core/ledger/types.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { type FiscalYear, fiscalYearAt } from '../clients/index.ts'
import { visibleAccounts } from '../ledger/accounts.ts'
import type { Chart } from '../ledger/chart.ts'
import { balances, monthly } from '../ledger/service.ts'

export interface AccountLine {
  nr: string
  name: string
  kind: AccountKind
  auto: string | null
  own: boolean
  partnerId: number | null
  /** Balance on the first day shown, debit minus credit. */
  before: number
  debit: number
  credit: number
  balance: number
  used: boolean
}

export const isPerson = (kind: AccountKind) => kind === 'customer' || kind === 'supplier'

/** The chart of accounts with what moved between two days. */
export function accountLines(db: Db, client: Client, year: FiscalYear, from: string, to: string): AccountLine[] {
  const moved = balances(db, client.id, year, { from, to })
  return visibleAccounts(db, client).map((a) => {
    const b = moved.get(a.nr)
    return {
      nr: a.nr, name: a.name, kind: a.kind, auto: a.auto ?? null, own: Boolean(a.own), partnerId: a.partnerId ?? null,
      before: b ? b.opening + b.before : 0, debit: b?.debit ?? 0, credit: b?.credit ?? 0, balance: b?.balance ?? 0, used: Boolean(b),
    }
  })
}

export interface SheetRow {
  id: number
  entryId: number
  date: string
  journalNo: number | null
  doc1: string | null
  doc2: string | null
  text: string | null
  contra: string
  contraName: string
  taxKey: string | null
  debit: number
  credit: number
  balance: number
  documentId: number | null
  reversal: number
}
export interface AccountSheet {
  account: { nr: string; name: string; kind: AccountKind; auto: string | null; own: boolean; partnerId: number | null }
  opening: number
  rows: SheetRow[]
  debit: number
  credit: number
  closing: number
}

/** Kontoblatt: every posting with the running balance. The opening balance of the year is not a row but the start. Tax lines name the account on the other side. */
export function accountSheet(db: Db, client: Client, chart: Chart, year: FiscalYear, nr: string, from: string, to: string): AccountSheet {
  const account = chart.get(nr)
  if (!account) throw new AppError(`Konto ${nr} gibt es nicht.`, undefined, 404)
  const base = { clientId: client.id, fy: year.id, nr: account.nr, from, to }
  const opening = db.value<number>(
    `SELECT SUM(debit - credit) FROM postings WHERE clientId = $clientId AND fiscalYearId = $fy AND account = $nr AND book IN ('all','hgb') AND ((phase = 'open' AND date <= $to) OR (phase <> 'open' AND date < $from))`,
    base,
  ) ?? 0
  const lines = db.all<Omit<SheetRow, 'balance' | 'contraName'>>(
    `SELECT p.id, p.entryId, p.date, e.journalNo, e.doc1, e.doc2, e.text, 
       CASE WHEN e.account = p.account THEN e.contra WHEN e.contra = p.account THEN e.account WHEN (p.debit <> 0) = (e.side = 'S') THEN e.contra ELSE e.account END AS contra, e.taxKey, p.debit, p.credit, e.documentId, e.reversal
     FROM postings p JOIN entries e ON e.id = p.entryId
     WHERE p.clientId = $clientId AND p.fiscalYearId = $fy AND p.account = $nr AND p.book IN ('all','hgb') AND p.phase <> 'open' AND p.date >= $from AND p.date <= $to ORDER BY p.date, p.id`,
    base,
  )
  let balance = opening
  let debit = 0
  let credit = 0
  const rows = lines.map((line): SheetRow => {
    balance += line.debit - line.credit
    debit += line.debit
    credit += line.credit
    return { ...line, contraName: chart.get(line.contra)?.name ?? '', balance }
  })
  return {
    account: { nr: account.nr, name: account.name, kind: account.kind, auto: account.auto ?? null, own: Boolean(account.own), partnerId: account.partnerId ?? null },
    opening, rows, debit, credit, closing: balance,
  }
}

/** Neighbours with movements, and twelve months of this and the year before. */
export function sheetFrame(db: Db, client: Client, year: FiscalYear, nr: string, months: string[]) {
  const used = [...balances(db, client.id, year).keys()].sort((a, b) => a.length - b.length || a.localeCompare(b))
  const order = (a: string, b: string) => a.length - b.length || a.localeCompare(b)
  const earlier = fiscalYearAt(db, client.id, addDays(year.start, -1))
  const flow = (fy: FiscalYear | null) => new Map((fy ? monthly(db, client.id, fy) : []).filter((m) => m.account === nr).map((m) => [m.month, m.amount]))
  const now = flow(year)
  const last = flow(earlier)
  const opening = balances(db, client.id, year).get(nr)?.opening ?? 0
  const openingBefore = earlier ? (balances(db, client.id, earlier).get(nr)?.opening ?? 0) : null
  return {
    previous: used.findLast((n) => order(n, nr) < 0) ?? null,
    next: used.find((n) => order(n, nr) > 0) ?? null,
    opening, openingBefore,
    months: months.map((m) => ({ month: m, amount: now.get(m) ?? 0, before: earlier ? (last.get(`${Number(m.slice(0, 4)) - 1}${m.slice(4)}`) ?? 0) : null })),
  }
}
