import { formatDate } from '../../../core/dates.ts'
import { allocate, type Cents, sum } from '../../../core/money.ts'
import { flatten } from '../../../core/reports/statements.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { loadReserves, type ReserveYear, reserveYear } from '../assets/reserves.ts'
import { assetSchedule, loanTerms } from '../assets/service.ts'
import { addAmounts, noAmounts } from '../assets/spiegel.ts'
import { type FiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { accountOf } from '../reports/data.ts'
import type { Section } from '../reports/render.ts'
import type { HgbStatement } from '../reports/service.ts'
import type { CapitalRow } from './capital.ts'
import type { ProvisionLine } from './helpers/provisions.ts'
import { closingData, saveClosingData } from './store.ts'

export interface Terms {
  upTo1: Cents
  from1To5: Cents
  over5: Cents
  secured: Cents
  security: string
}
export interface LiabilityRow extends Terms {
  position: string
  label: string
  nr: string
  name: string
  total: Cents
  previous: Cents
  source: 'loan' | 'input' | 'chart'
}

export type TermInput = Record<string, Omit<Terms, 'upTo1'>>
export const termInput = (db: Db, fy: FiscalYear): TermInput => closingData<TermInput>(db, fy, 'liabilities', {})
export const saveTermInput = (db: Db, fy: FiscalYear, input: TermInput) => saveClosingData(db, fy, 'liabilities', input)

/** Liabilities by remaining term and security (§ 268 Abs. 5, § 285 Nr. 1, 2 HGB): from the loan plans, by hand, or from the kind of account. */
export function liabilitySchedule(db: Db, client: Client, fy: FiscalYear, s: HgbStatement): LiabilityRow[] {
  const chart = getChart(db, client)
  const loans = loanTerms(db, client.id, fy.end)
  const input = termInput(db, fy)
  const rows = flatten(s.passiva, true).filter((r) => r.node.id.startsWith('passiva.C'))
  // "davon aus Steuern" belongs to the other liabilities.
  const home = (id: string) => rows.find((r) => r.node.id === id.split('.').slice(0, 3).join('.'))?.node
  return rows.filter((r) => r.account).map(({ node, account: line }) => {
    const { nr, name, amount: total, previous } = line!
    const { id: position, label } = home(node.id) ?? node
    const base = { position, label, nr, name, total, previous }
    const own = loans.filter((l) => l.account === nr)
    const byHand = input[nr]
    if (byHand) return { ...base, ...byHand, upTo1: total - byHand.from1To5 - byHand.over5, source: 'input' as const }
    if (own.length && total > 0) {
      // The plan gives the proportions, the ledger the amount.
      const [upTo1, from1To5, over5] = allocate(total, [sum(own.map((l) => l.upTo1)), sum(own.map((l) => l.from1To5)), sum(own.map((l) => l.over5))]) as [number, number, number]
      return { ...base, upTo1, from1To5, over5, secured: Math.min(total, sum(own.map((l) => l.secured))), security: [...new Set(own.map((l) => l.collateral).filter(Boolean))].join(', '), source: 'loan' as const }
    }
    const { rlz } = accountOf(chart, nr)
    const [middle, late] = total > 0 ? [rlz === '1-5' || rlz === '1+' ? total : 0, rlz === '5+' ? total : 0] : [0, 0]
    return { ...base, upTo1: total - middle - late, from1To5: middle, over5: late, secured: 0, security: '', source: 'chart' as const }
  })
}

const byPosition = <T extends { position: string; label: string }>(rows: T[]) => {
  const groups = new Map<string, T[]>()
  for (const r of rows) groups.set(r.position, [...(groups.get(r.position) ?? []), r])
  return [...groups.values()]
}

export function liabilitySection(rows: LiabilityRow[], heading?: string): Section {
  const of = (list: LiabilityRow[]) => (['total', 'upTo1', 'from1To5', 'over5', 'secured', 'previous'] as const).map((f) => sum(list.map((r) => r[f])))
  return {
    ...(heading ? { heading } : {}),
    columns: [{ label: 'Art der Verbindlichkeit', width: '*' }, ...['Gesamt', 'bis 1 Jahr', '1 bis 5 Jahre', 'über 5 Jahre', 'davon gesichert', 'Vorjahr'].map((label) => ({ label, type: 'money' as const }))],
    rows: [...byPosition(rows).map((list) => ({ cells: [list[0]!.label, ...of(list)] })), { cells: ['Summe', ...of(rows)], look: 'sum' as const }],
    text: [...new Set(rows.map((r) => r.security).filter(Boolean))].map((s) => `Sicherheiten: ${s}`),
  }
}

export function provisionSection(lines: ProvisionLine[], heading?: string): Section {
  const of = (l: Pick<ProvisionLine, 'opening' | 'used' | 'released' | 'added' | 'interest' | 'discount' | 'closing'>) => [l.opening, l.used, l.released, l.added, l.interest, l.discount, l.closing]
  const total = lines.reduce((t, l) => of(l).map((v, i) => v + t[i]!), [0, 0, 0, 0, 0, 0, 0])
  return {
    ...(heading ? { heading } : {}),
    columns: [{ label: 'Rückstellung', width: '*' }, ...['Anfang', 'Verbrauch', 'Auflösung', 'Zuführung', 'Aufzinsung', 'Abzinsung', 'Ende'].map((label) => ({ label, type: 'money' as const }))],
    rows: [...lines.map((l) => ({ cells: [l.name, ...of(l)] })), { cells: ['Summe', ...total], look: 'sum' as const }],
  }
}

/** Fixed assets gross (§ 284 Abs. 3 HGB), one row per position. */
export function assetSection(db: Db, client: Client, fy: FiscalYear, heading?: string): Section | null {
  const groups = new Map<string, { label: string; amounts: ReturnType<typeof noAmounts> }>()
  for (const r of assetSchedule(db, client.id, fy.id, client.profitMethod === 'bilanz' ? 'hgb' : 'tax')) {
    const group = groups.get(r.position) ?? { label: r.positionName, amounts: noAmounts() }
    addAmounts(group.amounts, r)
    groups.set(r.position, group)
  }
  if (groups.size === 0) return null
  const total = noAmounts()
  for (const g of groups.values()) addAmounts(total, g.amounts)
  const cells = (label: string, a: ReturnType<typeof noAmounts>) => [label, a.costOpening, a.costAdditions, a.costDisposals, a.costTransfers, a.costClosing, a.depreciationOpening, a.depreciationYear, a.writeUps, a.depreciationDisposals, a.depreciationClosing, a.bookValue, a.previousBookValue]
  return {
    ...(heading ? { heading } : {}),
    columns: [{ label: 'Posten', width: '*' }, ...['AK/HK Beginn', 'Zugänge', 'Abgänge', 'Umbuchung', 'AK/HK Ende', 'Abschr. Beginn', 'des Jahres', 'Zuschreibung', 'auf Abgänge', 'Abschr. Ende', 'Buchwert', 'Vorjahr'].map((label) => ({ label, type: 'money' as const }))],
    rows: [...[...groups].sort(([a], [b]) => a.localeCompare(b)).map(([, g]) => ({ cells: cells(g.label, g.amounts) })), { cells: cells('Summe', total), look: 'sum' as const }],
  }
}

export function capitalSection(rows: CapitalRow[], heading?: string): Section {
  const of = (r: CapitalRow) => [r.opening, r.deposits, -r.withdrawals, r.transfers, r.share.total, r.closing]
  const total = rows.reduce((t, r) => of(r).map((v, i) => v + t[i]!), [0, 0, 0, 0, 0, 0])
  return {
    ...(heading ? { heading } : {}),
    columns: [{ label: 'Name', width: '*' }, ...['Anfang', 'Einlagen', 'Entnahmen', 'Umbuchung', 'Ergebnisanteil', 'Ende'].map((label) => ({ label, type: 'money' as const }))],
    rows: [
      ...rows.flatMap((r) => [
        { cells: [r.name, ...of(r)], look: 'sum' as const },
        ...r.lines.map((l) => ({ cells: [`${l.nr} ${l.name}`, l.opening, l.deposits, -l.withdrawals, l.transfers, null, l.opening + l.deposits - l.withdrawals + l.transfers], look: 'account' as const, depth: 1 })),
        ...(r.share.advance ? [{ cells: ['Vorabgewinn', null, null, null, null, r.share.advance, null], look: 'account' as const, depth: 1 }] : []),
        ...(r.share.interest ? [{ cells: ['Verzinsung des Kapitals', null, null, null, null, r.share.interest, null], look: 'account' as const, depth: 1 }] : []),
      ]),
      ...(rows.length > 1 ? [{ cells: ['Summe', ...total], look: 'sum' as const }] : []),
    ],
  }
}

/** Reserves for new assets with their last day (§ 6b EStG, R 6.6 EStR), as the asset module keeps them. */
export function reserveSection(db: Db, client: Client, fy: FiscalYear): Section | null {
  const list = loadReserves(db, client).filter((r) => r.date <= fy.end).map((r) => ({ name: `${r.name}, ${r.law}, bis ${formatDate(r.end)}`, ...reserveYear(r, fy.start, fy.end) })).filter((r) => r.opening || r.formed || r.closing)
  if (!list.length) return null
  const of = (r: Pick<ReserveYear, 'opening' | 'formed' | 'transferred' | 'released' | 'closing'>) => [r.opening, r.formed, r.transferred, r.released, r.closing]
  return {
    columns: [{ label: 'Rücklage', width: '*' }, ...['Anfang', 'Gebildet', 'Übertragen', 'Aufgelöst', 'Ende'].map((label) => ({ label, type: 'money' as const }))],
    rows: [...list.map((r) => ({ cells: [r.name, ...of(r)] })), { cells: ['Summe', ...list.reduce((t, r) => of(r).map((v, i) => v + t[i]!), [0, 0, 0, 0, 0])], look: 'sum' as const }],
  }
}
