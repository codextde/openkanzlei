import { type BookKind, bookNames, type BookRow } from '../../../core/closing/partnerBook.ts'
import { type Cents, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import type { Section } from '../reports/render.ts'
import { capitalDevelopment } from './capital.ts'
import { isEmpty, type PartnerBooks, type PartnerYear } from './partnerBooks.ts'
import { closingStatement } from './statement.ts'

export interface PartnerCapital {
  name: string
  joint: Cents
  supplement: Cents
  special: Cents
  total: Cents
}
/** Capital for tax of each partner: his part in the partnership, corrected by the supplementary balance sheet, and what he holds himself. */
export function partnerCapital(db: Db, client: Client, fy: FiscalYear, books: PartnerBooks[]): PartnerCapital[] {
  const { profit } = closingStatement(db, client, fy, { size: 'gross', book: 'tax' })
  return capitalDevelopment(db, client, fy, profit, 'tax').map((r) => {
    const own = books.find((b) => b.shareholder.id === r.shareholder?.id)
    const [supplement, special] = [own?.supplement.capital.closing ?? 0, own?.special.capital.closing ?? 0]
    return { name: r.name, joint: r.closing, supplement, special, total: r.closing + supplement + special }
  })
}
export function partnerCapitalSection(list: PartnerCapital[]): Section {
  const cells = (r: PartnerCapital) => [r.name, r.joint, r.supplement, r.special, r.total]
  const of = (key: Exclude<keyof PartnerCapital, 'name'>) => sum(list.map((r) => r[key]))
  return {
    heading: 'Kapital mit Ergänzungs- und Sonderbilanzen',
    columns: [{ label: 'Name', width: '*' }, ...['Gesamthand', 'Ergänzung', 'Sonder', 'Summe'].map((label) => ({ label, type: 'money' as const }))],
    rows: [...list.map((r) => ({ cells: cells(r) })), { cells: ['Summe', of('joint'), of('supplement'), of('special'), of('total')], look: 'sum' as const }],
  }
}

/** One balance sheet with its P&L as printed. */
function bookSection(name: string, kind: BookKind, y: PartnerYear): Section {
  const lines = (side: BookRow['side']) => y.rows.filter((r) => r.side === side && (r.start || r.end)).map((r) => ({ cells: [r.name, r.end, side === 'income' || side === 'cost' ? null : r.start], depth: 1 }))
  const heading = (label: string) => ({ cells: [label, null, null], look: 'heading' as const })
  const total = (label: string, now: Cents, before: Cents | null) => ({ cells: [label, now, before], look: 'sum' as const })
  const start = (side: BookRow['side']) => sum(y.rows.filter((r) => r.side === side).map((r) => r.start))
  const { capital: c } = y
  return {
    heading: `${bookNames[kind]} ${name}`,
    columns: [{ label: '', width: '*' }, { label: 'Ende', type: 'money' }, { label: 'Anfang', type: 'money' }],
    rows: [
      heading('Aktiva'), ...lines('asset'), total('Summe Aktiva', y.assets, start('asset')),
      heading('Passiva'), { cells: ['Kapital', c.closing, c.opening], depth: 1 }, ...lines('debt'), total('Summe Passiva', c.closing + y.debts, c.opening + start('debt')),
      heading('Gewinn und Verlust'), ...lines('income'), ...lines('cost').map((l) => ({ ...l, cells: [l.cells[0]!, -(l.cells[1] as number), null] })), total('Ergebnis', y.result, null),
      heading('Kapital'), { cells: ['Anfang', c.opening, null], depth: 1 }, { cells: ['Einlagen', c.deposits, null], depth: 1 }, { cells: ['Entnahmen', 0 - c.withdrawals, null], depth: 1 }, { cells: ['Ergebnis', c.result, null], depth: 1 }, total('Ende', c.closing, null),
    ],
  }
}
export const partnerSections = (books: PartnerBooks[]): Section[] =>
  books.flatMap((b) => (['supplement', 'special'] as const).filter((kind) => !isEmpty(b[kind])).map((kind) => bookSection(b.name, kind, b[kind])))
