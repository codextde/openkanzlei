import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatMonth } from '../../../core/dates.ts'
import { statementName } from '../../../core/payroll/pension.ts'
import { contributionRows } from '../../../core/payroll/reports.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { paidIn } from './effective.ts'
import { nameOf } from './run.ts'
import { employees } from './service.ts'
import { payrollSettings } from './settings.ts'

/** Beitragsabrechnung (§ 9 BVV): the employees behind the statement of each insurer. */
export function contributionPdf(db: Db, client: Client, month: string): Promise<Uint8Array> {
  const numbers = new Map(employees(db, client.id, { who: 'all' }).map((e) => [e.id, e.number]))
  const rows = paidIn(db, client.id, month, month).flatMap((p) => contributionRows([p]).map((r) => ({ ...r, number: numbers.get(p.employeeId)! })))
  if (!rows.length) throw new AppError('In diesem Monat gibt es keine Beiträge.')
  const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
  const insurers = [...new Set(rows.map((r) => r.insurer))].map((id) => ({ id, name: statementName(id), rows: rows.filter((r) => r.insurer === id).sort((a, b) => a.number - b.number) })).sort((a, b) => a.name.localeCompare(b.name, 'de'))
  return reportPdf(db, client, {
    title: 'Beitragsabrechnung', subtitle: `${formatMonth(month)}, Betriebsnummer ${payrollSettings(client).companyNumber || 'fehlt'}`, landscape: true,
    content: insurers.map((k): Content => {
      const sum = (pick: (r: (typeof rows)[number]) => number) => k.rows.reduce((n, r) => n + pick(r), 0)
      const amounts = (get: (pick: (r: (typeof rows)[number]) => number) => number, bold = false) => [get((r) => r.pay), ...k.rows[0]!.branches.map((_, i) => get((r) => r.branches[i]!)), get((r) => r.employee), get((r) => r.employer), get((r) => r.total)].map((v) => moneyCell(v, { bold }))
      return {
        unbreakable: k.rows.length < 25,
        stack: [
          { text: k.name, style: 'h2' },
          {
            table: {
              headerRows: 1, widths: [16, '*', 62, 34, 24, 48, 46, 40, 46, 42, 40, 34, 48, 48, 50],
              body: [
                [th('Nr.'), th('Name'), th('SV-Nummer'), th('Gruppe'), th('Tage', true), th('Entgelt', true), th('KV', true), th('PV', true), th('RV', true), th('ALV', true), th('Umlagen', true), th('Steuer', true), th('Mitarbeiter', true), th('Betrieb', true), th('Gesamt', true)],
                ...k.rows.map((r): TableCell[] => [String(r.number), `${nameOf(r.slip.person)}${r.slip.month === month ? '' : `, ${formatMonth(r.slip.month)}`}${r.correction ? ', bisher' : ''}`, r.slip.person.svNumber ?? '', r.group, { text: String(r.days), alignment: 'right' }, ...amounts((pick) => pick(r))]),
                [{ text: 'Summe', colSpan: 5, bold: true }, '', '', '', '', ...amounts(sum, true)],
              ],
            },
            layout: { ...plainTable, paddingLeft: () => 2, paddingRight: () => 2 }, fontSize: 7,
          },
        ],
      }
    }),
  })
}
