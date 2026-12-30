import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate } from '../../../core/dates.ts'
import { formatCents, formatEuro, formatWhole } from '../../../core/money.ts'
import states from '../../../core/tax/deductions/states.json'
import { activities, type CbcrCountry, reportingRoles } from '../../../core/tax/reliefs/cbcr.ts'
import { type Dac6Party, dutyRoles, hallmarks, reasons, userGrounds } from '../../../core/tax/reliefs/dac6.ts'
import { matrixDue, methods, subjects } from '../../../core/tax/reliefs/matrix.ts'
import { type HeadParty, headReasons, minorActivity, safeHarbour } from '../../../core/tax/reliefs/minimumTax.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { ink, moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { placeOf } from '../practice/plan.ts'
import { csv } from '../system/csv.ts'
import { loadReport, type Report } from './dutyReports.ts'
import { formPdf, section } from './form.ts'

const names: Record<string, string> = { DE: 'Deutschland', ...states }
const stateName = (code: string) => names[code] ?? code
const head = (text: string, right = false): TableCell => ({ text, bold: true, fillColor: ink.soft, alignment: right ? 'right' : 'left' })
const year = (r: Report) => `Wirtschaftsjahr ${r.year}`
const harbourTests = { small: 'De-minimis-Test', rate: 'Effektivsteuersatz-Test', routine: 'Routinegewinn-Test' } as const

const matrixHead = ['Lfd. Nr.', 'Gegenstand und Art', 'Leistungserbringer', 'Leistungsempfänger', 'Volumen (Euro)', 'Entgelt (Euro)', 'Vertragliche Grundlage', 'Verrechnungspreismethode', 'Steuerhoheitsgebiet des Partners', 'Abweichung von der Regelbesteuerung']
const matrixRows = (c: Client, r: Report<'matrix'>) => r.data.rows.map((x, n) => {
  const other = x.partner
  return [n + 1, [subjects[x.subject], x.detail].filter(Boolean).join(': '), x.side === 'renders' ? c.name : other, x.side === 'renders' ? other : c.name, x.volume ?? x.price, x.price, x.contract, x.method ? methods[x.method] : '', stateName(x.state), x.special ? `Ja${x.specialNote ? `, ${x.specialNote}` : ''}` : 'Nein'] as const
})
export const matrixCsv = (db: Db, c: Client, y: number): string => csv(matrixHead, matrixRows(c, loadReport(db, c, 'matrix', y)).map((r) => r.map((v, i) => (i === 4 || i === 5 ? formatCents(v as number) : v))))

const partyText = (p: Dac6Party) => [[p.first, p.name].filter(Boolean).join(' '), p.tin && `Nummer ${p.tin}`, p.street, [p.zip, p.city].filter(Boolean).join(' '), stateName(p.country)].filter(Boolean).join(', ')
const headText = (title: string, p: HeadParty) => section(title, ['Name', p.name], ['Straße', p.street], ['Ort', [p.zip, p.city].filter(Boolean).join(' ')], ['Staat', p.country && stateName(p.country)], ['Steuernummer', p.taxNumber], ['Wirtschafts-ID oder ausländische Nummer', p.otherNumber])

const pdfs = {
  matrix: (db: Db, c: Client, r: Report<'matrix'>) => reportPdf(db, c, {
    title: 'Transaktionsmatrix', subtitle: `§ 90 Abs. 3 Satz 2 Nr. 1 AO, ${year(r)}`, landscape: true,
    content: [
      { text: `Aufbau nach dem Merkblatt des BMF vom 02.04.2025. Vorzulegen innerhalb von 30 Tagen nach Bekanntgabe der Prüfungsanordnung${r.data.ordered ? `, hier bis zum ${formatDate(matrixDue(r.data.ordered, placeOf(db, c.id)))}` : ''}.`, style: 'muted', margin: [0, 0, 0, 8] },
      { layout: plainTable, fontSize: 7.5, table: { headerRows: 1, dontBreakRows: true, widths: [22, '*', 76, 76, 56, 56, 76, 96, 78, 66], body: [matrixHead.map((h, i) => head(h, i === 4 || i === 5)), ...matrixRows(c, r).map((row) => row.map((v, i): TableCell => (i === 4 || i === 5 ? moneyCell(v as number) : String(v))))] } },
    ],
  }),
  cbcr: (db: Db, c: Client, r: Report<'cbcr'>) => {
    const d = r.data
    const money = (pick: (x: CbcrCountry) => number) => d.countries.map((x): TableCell => ({ text: formatWhole(pick(x)), alignment: 'right', noWrap: true }))
    const columns: [string, TableCell[]][] = [
      ['Erträge fremde Dritte', money((x) => x.unrelated)], ['Erträge Nahestehende', money((x) => x.related)], ['Erträge gesamt', money((x) => x.unrelated + x.related)], ['Ergebnis vor Ertragsteuern', money((x) => x.profit)], ['Gezahlte Ertragsteuern', money((x) => x.taxPaid)],
      ['Ertragsteuern des Jahres', money((x) => x.taxAccrued)], ['Eigenkapital', money((x) => x.capital)], ['Einbehaltener Gewinn', money((x) => x.earnings)], ['Beschäftigte', d.countries.map((x) => ({ text: x.employees.toLocaleString('de-DE'), alignment: 'right' }))], ['Materielle Werte', money((x) => x.assets)],
    ]
    const content: Content = [
      { text: `${d.group}. Berichtende Gesellschaft: ${d.entity.name}, ${reportingRoles[d.role]}. ${formatDate(d.start)} bis ${formatDate(d.end)}, Beträge in Euro.`, margin: [0, 0, 0, 8] },
      { layout: plainTable, fontSize: 7.5, table: { headerRows: 1, dontBreakRows: true, widths: ['*', ...columns.map(() => 'auto' as const)], body: [[head('Steuerhoheitsgebiet'), ...columns.map(([t]) => head(t, true))], ...d.countries.map((x, n) => [stateName(x.country), ...columns.map(([, cells]) => cells[n]!)])] } },
      { text: 'Geschäftseinheiten', bold: true, margin: [0, 14, 0, 4] },
      { layout: plainTable, fontSize: 7.5, table: { headerRows: 1, dontBreakRows: true, widths: [90, '*', 90, 90, 220], body: [['Steuerhoheitsgebiet', 'Gesellschaft', 'Steuernummer', 'Gegründet nach Recht von', 'Wichtigste Tätigkeiten'].map((t) => head(t)), ...d.countries.flatMap((x) => x.entities.map((e) => [stateName(x.country), e.name, e.tin || 'keine', stateName(e.incorporated || x.country), [...e.activities.map((a) => activities[a]), e.other].filter(Boolean).join('; ')]))] } },
      ...(d.info ? [{ text: 'Zusätzliche Angaben', bold: true, margin: [0, 14, 0, 4] as [number, number, number, number] }, d.info] : []),
    ]
    return reportPdf(db, c, { title: 'Länderbezogener Bericht', subtitle: `§ 138a AO, ${year(r)}`, landscape: true, content })
  },
  dac6: (db: Db, c: Client, r: Report<'dac6'>) => {
    const d = r.data
    return formPdf(db, c, {
      title: 'Grenzüberschreitende Steuergestaltung', subtitle: '§§ 138d bis 138k AO', prose: true, note: 'Zusammenfassung der Angaben in der Datei für das BZSt.',
      sections: [
        section('Meldung', ['Meldende Stelle', partyText(d.discloser)], ['Rolle', dutyRoles[d.role]], d.role === 'user' && ['Warum der Nutzer meldet', userGrounds[d.ground]], ['Arrangement-ID', d.arrangementId], ['Disclosure-ID', d.disclosureId]),
        section('Gestaltung', ['Bezeichnung', d.name], ['Art', d.marketable ? 'marktfähig' : 'maßgeschneidert'], ['Zusammenfassung', d.summary], ['Vorschriften', d.provisions], ['Erster Schritt der Umsetzung', d.implementedOn && formatDate(d.implementedOn)], ['Auslöser der Pflicht', reasons[d.reason]], ['Wert', d.amount === null ? 'unbekannt' : formatEuro(d.amount)], ['Betroffene Staaten', d.states.map(stateName).join(', ')]),
        section('Kennzeichen nach § 138e AO', ...d.hallmarks.map((h): [string, string] => [hallmarks[h].split(' ')[0]!, hallmarks[h].slice(hallmarks[h].indexOf(' ') + 1)]), ['Hauptvorteil', d.mainBenefit ? 'erfüllt' : 'nicht erfüllt'], ['Erläuterung', d.otherText]),
        section('Beteiligte', ...d.users.map((u, n): [string, string] => [`Nutzer ${n + 1}`, partyText(u.party)]), ...d.helpers.map((p, n): [string, string] => [`Weiterer Intermediär ${n + 1}`, partyText(p)])),
      ],
    })
  },
  mintax: (db: Db, c: Client, r: Report<'mintax'>) => {
    const d = r.data
    const minor = minorActivity(d.states)
    return formPdf(db, c, {
      title: 'Gruppenträgermeldung', subtitle: `§ 3 Abs. 4 MinStG, ${r.year}`, prose: true, note: 'Das BZSt nimmt die Meldung nur im BZSt online.portal entgegen. Eine Datei zum Hochladen gibt es nicht. Übertragen Sie die Angaben in das Formular.',
      sections: [
        section('Meldung', ['Grund', headReasons[d.reason]], ['Wer meldet', d.filer === 'self' ? 'Der Gruppenträger selbst' : 'Ein Bevollmächtigter'], ['Mindeststeuergruppe seit', formatDate(d.since)]),
        headText('Gruppenträger', d.head), headText('Oberste Muttergesellschaft', d.parent), section('Ansprechpartner', ['Name', d.contact.name], ['Telefon', d.contact.phone], ['E-Mail', d.contact.email]),
        section('Vereinfachung mit dem Länderbericht, § 84 MinStG', ...d.states.map((s): [string, string] => {
          const h = safeHarbour(s, r.year)
          return [stateName(s.country), h.test ? `Steuererhöhungsbetrag 0 €: ${harbourTests[h.test]}` : `Kein Test erfüllt, volle Berechnung nötig${h.rate === null ? '' : `. Effektiver Satz ${h.rate.toLocaleString('de-DE', { maximumFractionDigits: 2 })} %, nötig ${h.needed} %`}`]
        })),
        d.states.length > 0 ? section('Untergeordnete Auslandstätigkeit, § 83 MinStG', ['Ergebnis', `${minor.ok ? 'Voraussetzungen erfüllt' : 'Voraussetzungen nicht erfüllt'}: ${minor.count} Staaten, ${formatEuro(minor.outside)} Sachanlagen außerhalb von ${stateName(minor.home)}`]) : section(''),
      ],
    })
  },
}
export function dutySheet(db: Db, c: Client, kind: string, y: number, id: number | null): Promise<Uint8Array> {
  if (!(kind in pdfs) || !Number.isInteger(y) || (kind === 'dac6' && !id)) throw new AppError('Diese Übersicht gibt es nicht.', undefined, 404)
  const k = kind as keyof typeof pdfs
  return (pdfs[k] as (db: Db, c: Client, r: Report) => Promise<Uint8Array>)(db, c, loadReport(db, c, k, y, id))
}
