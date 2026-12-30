import type { Cents } from '../../../core/money.ts'
import { position } from '../../../core/reports/statements.ts'
import type { PdfChart } from '../../charts.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { previousYear } from '../reports/data.ts'
import type { HgbStatement } from '../reports/service.ts'
import { closingStatement, yearNames } from './statement.ts'

type Part = [label: string, ids: string[]]
const assets: Part[] = [['Anlagevermögen', ['aktiva.A']], ['Vorräte', ['aktiva.B.I']], ['Forderungen', ['aktiva.B.II']], ['Wertpapiere', ['aktiva.B.III']], ['Flüssige Mittel', ['aktiva.B.IV']], ['Übrige Aktiva', ['aktiva.C', 'aktiva.D', 'aktiva.E']]]
const funds: Part[] = [['Eigenkapital', ['passiva.A']], ['Rückstellungen', ['passiva.B']], ['Verbindlichkeiten', ['passiva.C']], ['Übrige Passiva', ['passiva.D', 'passiva.E']]]
const costs: Part[] = [['Material', ['guv.5']], ['Personal', ['guv.6']], ['Abschreibungen', ['guv.7']], ['Sonstige Aufwendungen', ['guv.8']], ['Zinsen', ['guv.13']], ['Steuern', ['guv.14', 'guv.16']]]

/** The accounts in four pictures: result over the years, costs, and both sides of the balance sheet. */
export function pictures(db: Db, client: Client, fy: FiscalYear): PdfChart[] {
  const of = (year: FiscalYear) => closingStatement(db, client, year, { size: 'gross', method: 'gkv', grossResult: false })
  const now = of(fy)
  const names = yearNames(db, fy)
  const value = (s: HgbStatement, ids: string[], field: 'amount' | 'previous') => ids.reduce((n, id) => n + (position(s, id)?.[field] ?? 0), 0)
  const bars = (title: string, parts: Part[], before: string | null): PdfChart => {
    const rows = parts.map(([label, ids]) => ({ label, amount: value(now, ids, 'amount'), previous: value(now, ids, 'previous') })).filter((r) => r.amount || r.previous)
    return { title, kind: 'bars', labels: rows.map((r) => r.label), series: [{ label: fy.name, values: rows.map((r) => r.amount) }, ...(before ? [{ label: before, values: rows.map((r) => r.previous), tone: 'compare' as const }] : [])] }
  }

  const years: { name: string; turnover: Cents; profit: Cents }[] = []
  for (let year: FiscalYear | null = fy; year && years.length < 5; year = previousYear(db, year)) {
    const s = year.id === fy.id ? now : of(year)
    years.unshift({ name: year.name, turnover: value(s, ['guv.1'], 'amount'), profit: s.profit })
  }
  const list: PdfChart[] = [
    { title: 'Umsatz und Jahresergebnis', kind: 'columns', labels: years.map((y) => y.name), series: [{ label: 'Umsatz', values: years.map((y) => y.turnover) }, { label: 'Jahresergebnis', values: years.map((y) => y.profit), tone: 'second' }] },
    bars('Aufwendungen', costs, names.result[1]), bars('Vermögen', assets, names.balance[1]), bars('Kapital', funds, names.balance[1]),
  ]
  return list.filter((c) => c.labels.length > 0)
}
