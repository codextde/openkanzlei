import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatMonth } from '../../../core/dates.ts'
import { type Cents, formatCents, formatEuro } from '../../../core/money.ts'
import { contributionDetail, listedBranches } from '../../../core/payroll/contributionList.ts'
import { insurerRates, MINIJOB_CENTER } from '../../../core/payroll/params.ts'
import { insurerOf, ofPayer, statementName } from '../../../core/payroll/pension.ts'
import { contributionRows } from '../../../core/payroll/reports.ts'
import { svParams, type SvYear } from '../../../core/payroll/sv.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { plainTable, reportPdf } from '../../pdf.ts'
import { statements } from './authorities.ts'
import { paidIn } from './effective.ts'
import { nameOf } from './run.ts'
import { employees } from './service.ts'
import { levyRates, payrollSettings, settingsAt } from './settings.ts'

const percent = (n: number) => `${String(n).replace('.', ',')} %`
/** Two amounts in a cell: the upper line and the one below it. */
const two = (a: Cents, b: Cents, bold = false): TableCell => ({ text: `${a || b ? formatCents(a) : ''}\n${b ? formatCents(b) : ''}`, alignment: 'right', noWrap: true, bold })
const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
const muted = (text: string): Content => ({ text, style: 'muted', margin: [0, 0, 0, 4] })

/** Beitragsabrechnung (§ 9 BVV): the employees behind the statement of each insurer, with bases and shares. */
export function contributionPdf(db: Db, client: Client, month: string): Promise<Uint8Array> {
  const numbers = new Map(employees(db, client.id, { who: 'all' }).map((e) => [e.id, e.number]))
  const paid = paidIn(db, client.id, month, month)
  const rows = paid.flatMap((p) => contributionRows([p]).map((r) => ({ ...r, number: numbers.get(p.employeeId)!, detail: contributionDetail(r) })))
  const free = paid.filter(({ slip: s }) => !s.sv.lines.length && !s.pension && s.gross).map(({ slip, employeeId }) => ({ slip, number: numbers.get(employeeId)! })).sort((a, b) => a.number - b.number)
  if (!rows.length && !free.length) throw new AppError('In diesem Monat gibt es keine Beiträge.')
  const settings = settingsAt(payrollSettings(client), month)
  const p = svParams(Number(month.slice(0, 4)) as SvYear)
  const ratesText = (id: string) => {
    const r = insurerRates(insurerOf(id), `${month}-01`)
    const u1 = r && levyRates(settings, r)
    const own = id === MINIJOB_CENTER
      ? [`KV pauschal ${percent(p.minijob.kv)}`, `RV ${percent(p.rv)}, davon Betrieb ${percent(p.minijob.rv)}`, `Pauschsteuer ${percent(p.minijob.pauschsteuer)}`]
      : [`KV ${percent(p.kvAllgemein)}, ermäßigt ${percent(p.kvErmaessigt)}`, r?.supplement ? `Zusatzbeitrag ${percent(r.supplement)}` : '', `PV ${percent(p.pv)}, Kinderlose ${percent(p.pvKinderlos)} mehr`, `RV ${percent(p.rv)}`, `ALV ${percent(p.alv)}`]
    return [...own, u1 ? `U1 ${percent(u1.satz)} bei ${percent(u1.erstattung)} Erstattung` : '', r?.u2 ? `U2 ${percent(r.u2)}` : '', `Insolvenzgeldumlage ${percent(p.insolvenzgeldumlage)}`].filter(Boolean).join('  ·  ')
  }
  const known = new Map(statements(db, client, month).map((s) => [s.insurer, s]))
  const insurers = [...new Set(rows.map((r) => r.insurer))].map((id) => ({ id, name: statementName(id), rows: rows.filter((r) => r.insurer === id).sort((a, b) => a.number - b.number) })).sort((a, b) => a.name.localeCompare(b.name, 'de'))
  return reportPdf(db, client, {
    title: 'Beitragsabrechnung', subtitle: `${formatMonth(month)}, Betriebsnummer ${payrollSettings(client).companyNumber || 'fehlt'}`, landscape: true,
    content: [
      muted('In jeder Spalte steht oben der Anteil des Mitarbeiters und darunter der des Betriebs, beim Entgelt und bei den Grundlagen oben der ganze Betrag und darunter die Einmalzahlung darin.'),
      ...insurers.map((k): Content => {
        type Row = (typeof rows)[number]
        const line = (get: (pick: (r: Row) => number) => number, bold = false) => [
          two(get((r) => r.pay), get((r) => r.pay - r.regular), bold), two(get((r) => r.detail.health.all), get((r) => r.detail.health.once), bold), two(get((r) => r.detail.pension.all), get((r) => r.detail.pension.once), bold),
          ...listedBranches.map((b) => two(get((r) => r.detail.branches[b].employee), get((r) => r.detail.branches[b].employer), bold)), two(get((r) => r.employee), get((r) => r.employer), bold), two(get((r) => r.total), 0, bold),
        ]
        const s = known.get(k.id)
        return {
          stack: [
            { text: k.name, style: 'h2' }, ...(ofPayer(k.id) ? [] : [muted(ratesText(k.id))]),
            {
              table: {
                headerRows: 1, dontBreakRows: true, widths: [14, '*', 26, 20, 38, 38, 38, 33, 30, 30, 34, 30, 27, 25, 25, 25, 36, 38],
                body: [
                  [th('Nr.'), th('Name'), th('Gruppe'), th('Tage', true), ...['Entgelt', 'Grundlage KV', 'Grundlage RV', 'KV', 'Zusatz', 'PV', 'RV', 'ALV', 'U1', 'U2', 'Insolv.', 'Steuer', 'Anteile', 'Gesamt'].map((t) => th(t, true))],
                  ...k.rows.map((r): TableCell[] => [String(r.number), { stack: [`${nameOf(r.slip.person)}${r.slip.month === month ? '' : `, ${formatMonth(r.slip.month)}`}`, { text: [r.slip.person.svNumber, ...r.detail.marks].filter(Boolean).join(', '), color: '#62646b' }] }, `${r.slip.person.personGroup}\n${r.group}`, { text: String(r.days), alignment: 'right' }, ...line((pick) => pick(r))]),
                  [{ text: 'Summe', colSpan: 4, bold: true }, '', '', '', ...line((pick) => k.rows.reduce((n, r) => n + pick(r), 0), true)],
                ],
              },
              layout: { ...plainTable, paddingLeft: () => 1.5, paddingRight: () => 1.5 }, fontSize: 6,
            },
            ...(s ? [{ text: `Beitragsnachweis: ${s.groups.map((g) => `${g.code} ${formatCents(g.amount)}`).join('  ·  ') || 'ohne Beiträge'}  ·  Gesamt ${formatCents(s.total)}`, margin: [0, 5, 0, 0], fontSize: 7 } as Content] : []),
            ...(s?.estimated ? [muted(`Abgegeben als Schätzung.${s.open ? ` Der Unterschied zu den endgültigen Beiträgen von ${formatEuro(s.open)} geht in den nächsten Nachweis.` : ''}`)] : []),
            ...(s?.carried ? [muted(`Darin ${formatEuro(s.carried)} Unterschied zwischen geschätzten und endgültigen Beiträgen des Vormonats.`)] : []),
          ],
        }
      }),
      ...(free.length ? [{ stack: [
        { text: 'Ohne Beiträge', style: 'h2' }, muted('Nicht versicherte Beschäftigte und ihr Entgelt (§ 9 Abs. 1 BVV).'),
        { table: { headerRows: 1, widths: [30, '*', 60, 70], body: [[th('Nr.'), th('Name'), th('Gruppe'), th('Entgelt', true)], ...free.map(({ slip: s, number }): TableCell[] => [String(number), nameOf(s.person), s.person.contributionGroup, { text: formatCents(s.gross), alignment: 'right' }])] }, layout: plainTable, fontSize: 7 },
      ] } as Content] : []),
    ],
  })
}
