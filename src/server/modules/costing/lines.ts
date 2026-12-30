import { costRows, outputRows } from '../../../core/costing/bwa.ts'
import { allocate } from '../../../core/money.ts'
import type { Account } from '../../../core/ledger/types.ts'
import type { Db } from '../../db.ts'
import { type Client } from '../../module.ts'
import { clientSetting, type FiscalYear } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'

export interface CostSettings {
  /** Accounts with direct wages (Fertigungslöhne). On a production centre they are direct cost, elsewhere overhead. */
  wages: string[]
  /** Booked interest counts as cost, as long as no imputed interest replaces it. */
  interest: boolean
  /** Rates the price calculation and the projects use. */
  rates: { material: number; production: number; admin: number; sales: number }
}
export const costSettings = (client: Client): CostSettings =>
  clientSetting<CostSettings>(client, 'costing', { wages: client.chart === 'skr03' ? ['4100', '4110', '4120'] : ['6000', '6010', '6020'], interest: false, rates: { material: 0, production: 0, admin: 0, sales: 0 } })

export const imputedAccounts = {
  skr03: { depreciation: ['4993', '2893'], interest: ['4992', '2892'], salary: ['4990', '2890'], rent: ['4991', '2891'], risk: ['4994', '2894'] },
  skr04: { depreciation: ['6976', '6986'], interest: ['6974', '6984'], salary: ['6970', '6980'], rent: ['6972', '6982'], risk: ['6978', '6988'] },
} as const

export interface CostLine {
  account: string
  month: string
  cost1: string | null
  cost2: string | null
  /** Debit minus credit. */
  amount: number
  quantity: number
}

/** One entry on one account with one pair of keys. */
export interface EntryPart extends CostLine {
  id: number
  date: string
  text: string | null
  doc1: string | null
  journalNo: number | null
  /** Part of the entry, 1 when it is not divided. */
  share: number
}
const inCostBook = "p.clientId = $clientId AND p.fiscalYearId = $fy AND p.phase <> 'open' AND p.book IN ('all','calc') AND p.date BETWEEN $from AND $to"

/** Entries with keys of their own beside the ledger, divided so that the parts add up to the cent. */
function dividedParts(db: Db, clientId: number, fy: FiscalYear, from: string, to: string): (EntryPart & { posting: number })[] {
  const rows = db.all<EntryPart & { posting: number }>(
    `SELECT p.id AS posting, p.entryId AS id, p.date, e.text, e.doc1, e.journalNo, p.account, substr(p.date, 1, 7) AS month, a.cost1, a.cost2, a.share, p.debit - p.credit AS amount, COALESCE(p.quantity, 0) AS quantity
     FROM costAssignments a JOIN postings p ON p.entryId = a.entryId JOIN entries e ON e.id = p.entryId WHERE a.clientId = $clientId AND ${inCostBook} ORDER BY p.id, a.id`,
    { clientId, fy: fy.id, from, to },
  )
  const parts: typeof rows = []
  for (let i = 0; i < rows.length; ) {
    let end = i
    while (rows[end]?.posting === rows[i]!.posting) end++
    const group = rows.slice(i, end)
    const total = group.reduce((n, g) => n + g.share, 0)
    const amounts = allocate(group[0]!.amount, group.map((g) => g.share))
    group.forEach((g, k) => parts.push({ ...g, amount: amounts[k]!, share: g.share / total, quantity: (g.quantity * g.share) / total }))
    i = end
  }
  return parts
}

/** Profit and loss postings of the cost book (common entries and book "calc") with their cost keys; re-assignments replace the keys of the entry. */
export function costLines(db: Db, clientId: number, fy: FiscalYear, from = fy.start, to = fy.end): CostLine[] {
  const plain = db.all<CostLine>(
    `SELECT p.account, substr(p.date, 1, 7) AS month, p.cost1, p.cost2, SUM(p.debit - p.credit) AS amount, SUM(COALESCE(p.quantity, 0)) AS quantity FROM postings p
     WHERE ${inCostBook} AND p.entryId NOT IN (SELECT entryId FROM costAssignments WHERE clientId = $clientId) GROUP BY 1, 2, 3, 4`,
    { clientId, fy: fy.id, from, to },
  )
  return plain.concat(dividedParts(db, clientId, fy, from, to))
}

/** The same lines entry by entry, newest first. Parts of one entry on one account are one line when `keyOf` gives them the same key. */
export function entryParts(db: Db, clientId: number, fy: FiscalYear, from: string, to: string, keyOf: (line: CostLine) => string | null): EntryPart[] {
  const plain = db.all<EntryPart>(
    `SELECT p.entryId AS id, p.date, e.text, e.doc1, e.journalNo, p.account, substr(p.date, 1, 7) AS month, p.cost1, p.cost2, 1.0 AS share, SUM(p.debit - p.credit) AS amount, SUM(COALESCE(p.quantity, 0)) AS quantity
     FROM postings p JOIN entries e ON e.id = p.entryId WHERE ${inCostBook} AND p.entryId NOT IN (SELECT entryId FROM costAssignments WHERE clientId = $clientId) GROUP BY p.entryId, p.account, p.cost1, p.cost2`,
    { clientId, fy: fy.id, from, to },
  )
  const merged = new Map<string, EntryPart & { posting: number }>()
  for (const part of dividedParts(db, clientId, fy, from, to)) {
    const key = `${part.id}:${part.account}:${keyOf(part)}`
    const same = merged.get(key)
    if (!same) {
      merged.set(key, { ...part })
      continue
    }
    same.amount += part.amount
    // Several postings of one entry on the account have the same shares; they count once.
    if (same.posting === part.posting) same.share += part.share
  }
  return [...plain, ...merged.values()].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
}

/** Material, wages of production and everything booked on a cost unit are direct cost. The rest is overhead (null) and reaches the units by the rates. */
export function directKind(view: CostView, production: Set<string>, row: string, line: Pick<CostLine, 'account' | 'cost1' | 'cost2'>): 'material' | 'wages' | 'other' | null {
  if (row === 'material') return 'material'
  if (view.isWage(line.account) && (line.cost1 ? production.has(line.cost1) : line.cost2)) return 'wages'
  return line.cost2 ? 'other' : null
}

export interface CostView {
  chart: Chart
  settings: CostSettings
  /** BWA row when the account is a cost here, null when it is replaced or not a cost. */
  costRow(account: Account | undefined): string | null
  outputRow(account: Account | undefined): string | null
  isWage(nr: string): boolean
  /** Booked depreciation or interest that imputed costs replace. */
  replaced(account: Account | undefined): boolean
}

/** Decides what counts as cost. Imputed depreciation replaces the booked one, imputed interest the booked interest. */
export function costView(db: Db, client: Client, fy: FiscalYear): CostView {
  const chart = getChart(db, client)
  const settings = costSettings(client)
  const calc = new Set(db.all<{ account: string }>("SELECT DISTINCT account FROM postings WHERE clientId = ? AND fiscalYearId = ? AND book = 'calc'", [client.id, fy.id]).map((r) => r.account))
  const accounts = imputedAccounts[client.chart]
  const imputed = new Set(Object.values(accounts).map(([nr]) => chart.std(nr)))
  const has = (kind: keyof typeof accounts) => calc.has(chart.std(accounts[kind][0]))
  const wages = new Set(settings.wages.map(chart.std))
  const replaced = (a: Account | undefined) => Boolean(a && !imputed.has(a.nr) && ((has('depreciation') && a.hgb?.startsWith('guv.7a')) || (has('interest') && settings.interest && a.bwa === 'zinsaufwand')))
  return {
    chart, settings, replaced,
    costRow: (a) => (!a?.bwa || replaced(a) ? null : costRows.includes(a.bwa) || (settings.interest && a.bwa === 'zinsaufwand') ? a.bwa : null),
    outputRow: (a) => (a?.bwa && outputRows.includes(a.bwa) ? a.bwa : null),
    isWage: (nr) => wages.has(nr),
  }
}
