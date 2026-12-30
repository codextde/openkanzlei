import type { Content, TableCell } from 'pdfmake/interfaces'
import { addDays, formatDate, formatMonth } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { retirementModels, retirementPhases } from '../../../core/payroll/partialRetirementKinds.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, type Module } from '../../module.ts'
import { moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { type SheetColumn, xlsx } from '../../xlsx.ts'
import { clientOf, file, month, sheet } from './files.ts'
import { type RetirementCase, retirementCases } from './partialRetirement.ts'

const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
const facts = (rows: [string, TableCell][]): Content => ({ layout: plainTable, margin: [0, 0, 0, 12], table: { widths: [200, '*'], body: rows.map(([label, value]) => [{ text: label, style: 'muted' } as TableCell, value]) } })

/** Credit account of one person (§ 7d Abs. 2 SGB IV asks for it once a year in text form). */
function accountPdf(db: Db, client: Client, r: RetirementCase, m: string): Promise<Uint8Array> {
  const p = r.agreement
  return reportPdf(db, client, {
    title: 'Wertguthaben aus Altersteilzeit', subtitle: `${r.name}, Personalnummer ${r.number}, Stand ${formatMonth(m)}`,
    content: [
      facts([
        ['Arbeitsphase', p.leave ? `${formatDate(p.start)} bis ${formatDate(addDays(p.leave, -1))}` : '–'], ['Freistellung', p.leave ? `${formatDate(p.leave)} bis ${formatDate(p.end)}` : '–'],
        ...(p.carried ? [['Übernommenes Guthaben', formatEuro(p.carried.credit)] as [string, TableCell]] : []),
        ['Wertguthaben', { text: formatEuro(r.credit), bold: true }], ['Anteil des Arbeitgebers an den Beiträgen darauf', formatEuro(r.share)],
        ['Sicherung gegen Insolvenz (§ 8a AltTZG)', p.security ? `${p.security}${p.shown ? `, nachgewiesen am ${formatDate(p.shown)}` : ''}` : 'Nicht eingetragen'],
      ]),
      {
        fontSize: 8, layout: plainTable, margin: [0, 0, 0, 12],
        table: {
          headerRows: 1, widths: ['*', 80, 52, 50, 50, 50, 54, 52],
          body: [
            ['Monat', 'Phase'].map((t) => th(t)).concat(['Entgelt vorher', 'Hälfte', 'Zugang', 'Abgang', 'Guthaben', 'Anteil Arbeitgeber'].map((t) => th(t, true))),
            ...r.steps.map((s): TableCell[] => [formatMonth(s.month), retirementPhases[s.phase], moneyCell(s.full), moneyCell(s.half), moneyCell(s.added || null), moneyCell(s.used || null), moneyCell(s.balance), moneyCell(s.share)]),
          ],
        },
      },
      { text: 'Beiträge, wenn das Guthaben vorzeitig ausgezahlt wird', bold: true, margin: [0, 0, 0, 4] },
      facts([['Kranken- und Pflegeversicherung, höchstens aus', formatEuro(Math.min(r.credit, r.room.health))], ['Arbeitslosenversicherung, höchstens aus', formatEuro(Math.min(r.credit, r.room.unemployment))], ['Rentenversicherung, höchstens aus', formatEuro(Math.min(r.credit, r.room.pension))]]),
      { text: 'Das Guthaben ist die im Voraus erarbeitete Hälfte des Entgelts. Die Grenzen für die Beiträge ergeben sich aus dem Unterschied zwischen Beitragsbemessungsgrenze und gezahltem Entgelt (§ 10 Abs. 5 AltTZG, § 23b Abs. 2 SGB IV).', style: 'muted', fontSize: 7.5 },
    ],
  })
}

const columns: [label: string, type: NonNullable<SheetColumn['type']>, value: (r: RetirementCase) => string | number | null][] = [
  ['Name', 'text', (r) => r.name], ['Beginn', 'date', (r) => r.agreement.start], ['Freistellung ab', 'date', (r) => r.agreement.leave], ['Ende', 'date', (r) => r.agreement.end],
  ['Monatlicher Aufwand', 'money', (r) => r.monthly], ['Monate Freistellung', 'number', (r) => r.provision.months], ['Erdient', 'money', (r) => r.provision.earned],
  ['Faktor Steuerbilanz', 'number', (r) => r.provision.factor], ['Steuerbilanz', 'money', (r) => r.provision.tax], ['Zinssatz Handelsbilanz', 'number', (r) => r.provision.rate], ['Handelsbilanz', 'money', (r) => r.provision.commercial],
]
const notes = [
  'Aufwand: halbes Entgelt, Aufstockung und Beiträge des Arbeitgebers aus der letzten Abrechnung ohne Einmalzahlung. Er sammelt sich in der Arbeitsphase gleichmäßig an.',
  'Steuerbilanz: Pauschalwert nach Tabelle 1 des BMF-Schreibens vom 28.03.2007 (IV B 2 – S 2175/07/0002). Mögliche Erstattungen sind vorher abzuziehen. Die Wahl des Pauschalwerts bindet für fünf Jahre.',
  'Handelsbilanz: abgezinst mit dem Zinssatz der Bundesbank bis zur Mitte der Zahlungen (§ 253 Abs. 2 HGB), ohne Sterblichkeit und ohne Steigerung der Entgelte. Hat die Aufstockung den Charakter einer Abfindung, gehört sie mit der Vereinbarung in voller Höhe in die Rückstellung.',
]
const provisions = (db: Db, client: Client, m: string) => {
  const list = retirementCases(db, client, m).filter((r) => r.provision.earned > 0)
  if (!list.length) throw new AppError(`Für ${formatMonth(m)} gibt es kein Wertguthaben und keine offene Freistellung.`)
  return list
}
const sumOf = (list: RetirementCase[], label: string, value: (r: RetirementCase) => string | number | null) => (['Erdient', 'Steuerbilanz', 'Handelsbilanz'].includes(label) ? list.reduce((n, r) => n + (value(r) as number), 0) : null)

function provisionPdf(db: Db, client: Client, list: RetirementCase[], m: string): Promise<Uint8Array> {
  const cell = (type: string, v: string | number | null, bold = false): TableCell => (type === 'money' ? moneyCell(v as number | null, { bold }) : { text: type === 'date' ? formatDate(v as string | null) : typeof v === 'number' ? v.toLocaleString('de-DE', { maximumFractionDigits: 2 }) : (v ?? ''), alignment: type === 'number' ? 'right' : 'left', bold })
  return reportPdf(db, client, {
    title: 'Rückstellung für Altersteilzeit', subtitle: `Stand Ende ${formatMonth(m)}`, landscape: true,
    content: [
      {
        fontSize: 8, layout: plainTable, margin: [0, 0, 0, 12],
        table: {
          headerRows: 1, widths: ['*', 46, 52, 46, 62, 48, 62, 46, 62, 52, 62],
          body: [columns.map(([label, type]) => th(label, type === 'money' || type === 'number')), ...list.map((r) => columns.map(([, type, value]) => cell(type, value(r)))), columns.map(([label, type, value], i) => (i ? cell(type === 'money' ? 'money' : 'text', sumOf(list, label, value), true) : { text: 'Summe', bold: true }))],
        },
      },
      { ul: notes, style: 'muted', fontSize: 7.5 },
    ],
  })
}
const provisionSheet = (client: Client, list: RetirementCase[], m: string) =>
  xlsx([{ name: 'Rückstellung', title: [`Rückstellung für Altersteilzeit, Ende ${formatMonth(m)}`, client.name], columns: columns.map(([label, type]) => ({ label, type, width: label === 'Name' ? 28 : 16 })), rows: [...list.map((r) => columns.map(([, , value]) => value(r))), columns.map(([label, , value], i) => (i ? sumOf(list, label, value) : 'Summe'))], bold: [list.length] }])

export const partialRetirementRoutes: NonNullable<Module['routes']> = {
  'GET /payroll/:clientId/retirement/:id': (c) => {
    const client = clientOf(c)
    const m = month(c)
    const r = retirementCases(c.db, client, m, Number(c.params.id) || 0)[0]
    if (!r) throw new AppError('Für diesen Mitarbeiter ist keine Altersteilzeit eingetragen.', undefined, 404)
    if (r.agreement.model !== 'block') throw new AppError(`Kein Wertguthaben: ${retirementModels.continuous}.`)
    return file(accountPdf(c.db, client, r, m), `Wertguthaben ${m} ${r.name}.pdf`)
  },
  'GET /payroll/:clientId/retirement-provision': (c) => {
    const client = clientOf(c)
    const m = month(c)
    const list = provisions(c.db, client, m)
    const name = `Rückstellung Altersteilzeit ${m} ${client.name}`
    return c.url.searchParams.get('format') === 'xlsx' ? sheet(provisionSheet(client, list, m), `${name}.xlsx`) : file(provisionPdf(c.db, client, list, m), `${name}.pdf`)
  },
}
