import type { Content } from 'pdfmake/interfaces'
import { formatDate, monthNames, today } from '../../../core/dates.ts'
import { type Cents, formatCents, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { letterPdf, moneyCell, renderPdf } from '../../pdf.ts'
import { saveDocument } from '../files/service.ts'
import { officeAddress } from '../practice/letters.ts'
import { demoYear } from '../../demo.ts'
import { dues } from './account.ts'
import { figuresOf } from './figures.ts'
import { getReturn } from './store.ts'

const sample = (date: string): Content => ({ text: `Muster aus den Demodaten von OpenKanzlei vom ${formatDate(date)}, kein echtes Schreiben.`, style: 'muted', margin: [0, 14, 0, 0] })
const firm = { name: 'Sommer & Partner Steuerberatung', street: 'Gerbergasse 12', zip: '74523', city: 'Schwäbisch Hall' }
const periodName = (period: string) => (/-\d\d$/.test(period) ? `${monthNames[Number(period.slice(5)) - 1]!.slice(0, 3)} ${period.slice(0, 4)}` : `${period.slice(6)}. Vj. ${period.slice(0, 4)}`)

/** Two letters that wait to be read: a statement with a penalty and one amount that differs, and the notice of a town with next year's prepayments. */
export async function demoNotices(db: Db, statementOf: Client, noticeOf: Client, by: number | null): Promise<void> {
  const date = today()
  const store = (owner: Client, title: string, bytes: Uint8Array) => saveDocument(db, { clientId: owner.id, name: `${title}.pdf`, mime: 'application/pdf', bytes, kind: 'assessment', status: 'filed', title, date, source: 'post', userId: by })

  const known = dues(db, statementOf.id).filter((d) => d.tax === 'ust' && d.kind === 'assessment' && d.period && !d.period.endsWith('-S') && d.due <= date).slice(0, 4).reverse()
  if (known.length) {
    const last = known.at(-1)!
    const rows = known.flatMap((d) => [
      [periodName(d.period!), formatDate(d.due), moneyCell(d === last ? d.amount + 12_000 : d.amount), 'Voranmeldung'],
      ...d.payments.map((p) => [periodName(d.period!), formatDate(p.date), moneyCell(-p.amount), p.amount < 0 ? 'Erstattung' : 'Zahlung']),
    ])
    const content: Content = [
      { text: 'Umsatzsteuer', bold: true, margin: [0, 6, 0, 4] },
      { table: { widths: [90, 90, 90, '*'], body: [['Zeitraum', 'Wert/Fälligkeit', 'Betrag in Euro', 'Erläuterung'], ...rows, [periodName(last.period!), formatDate(date), moneyCell(1_200), 'Säumniszuschlag']] }, layout: 'noBorders' },
      sample(date),
    ]
    store(statementOf, 'Kontoauszug des Finanzamts', await letterPdf(db, { from: officeAddress(statementOf), to: firm, date, subject: 'Kontoauszug zum Steuerkonto', facts: [['Steuernummer', statementOf.taxNumber ?? '']], content }))
  }

  const year = demoYear() - 1
  const id = db.value<number>("SELECT id FROM taxReturns WHERE clientId = ? AND year = ? AND kind = 'gewst'", [noticeOf.id, year])
  const steps = id ? (figuresOf(db, noticeOf, getReturn(db, noticeOf.id, id)).outcome?.steps ?? []) : []
  const [base, tax] = [/^Steuermessbetrag/, /^Gewerbesteuer .*Hebesatz/].map((r) => steps.find((s) => r.test(s.label)))
  const rate = Number(tax?.label.match(/Hebesatz (\d+)/)?.[1])
  if (!base?.amount || !tax || !rate) return
  const paid = sum(dues(db, noticeOf.id).filter((d) => d.tax === 'gewst' && d.kind === 'prepayment' && d.year === year).map((d) => d.amount))
  const quarter: Cents = Math.round(tax.amount / 400) * 100
  const content: Content = [
    { table: { widths: ['*', '*', '*'], body: [['Steuermessbetrag', 'Hebesatz', 'Gewerbesteuer'], [`${formatCents(base.amount)} €`, `${rate} v. H.`, `${formatCents(tax.amount)} €`]] }, layout: 'noBorders', margin: [0, 6, 0, 6] },
    `abzüglich festgesetzte Vorauszahlungen ${formatCents(paid)} €`,
    `${tax.amount < paid ? 'Erstattung' : 'Nachzahlung'} ${formatCents(Math.abs(tax.amount - paid))} €`,
    { text: `Vorauszahlungen ${year + 2}`, bold: true, margin: [0, 10, 0, 4] },
    { table: { widths: [90, 90], body: ['02', '05', '08', '11'].map((m) => [`15.${m}.${year + 2}`, moneyCell(quarter)]) }, layout: 'noBorders' },
    sample(date),
  ]
  store(noticeOf, `Gewerbesteuerbescheid ${year}`, await letterPdf(db, { from: { name: `Stadt ${noticeOf.city}`, street: 'Am Markt 6', zip: noticeOf.zip ?? '', city: noticeOf.city ?? '' }, to: firm, date, subject: `Gewerbesteuerbescheid für das Jahr ${year}`, facts: [], content }))
}

/** The file Lena Kern has saved in Mein ELSTER: her wage certificate and one the return has no field for. It waits in the documents. */
export async function demoCertificates(db: Db, kern: Client, by: number | null): Promise<void> {
  const [year, date, id] = [demoYear(), today(), '57549285017']
  const gross = 2_718_000
  const share = (percent: number) => formatCents(Math.round((gross * percent) / 100))
  const person: [string, string][] = [['Identifikationsnummer', id], ['Vorname', 'Lena'], ['Name', 'Kern']]
  const block = (title: string, rows: [string, string][]): Content => [{ text: title, bold: true, margin: [0, 8, 0, 3] }, { table: { widths: [290, '*'], body: rows.map(([label, value]) => [{ text: label, alignment: 'right' }, value]) }, layout: 'noBorders' }]
  const content: Content = [
    `Identifikationsnummer: ${id}`, `Abfragedatum: ${formatDate(date)}`, `Veranlagungszeitraum: ${year}`,
    { text: 'Lohnsteuerbescheinigung', style: 'title', margin: [0, 12, 0, 4] },
    block('Arbeitnehmer', person), block('Arbeitgeber', [['Name des Arbeitgebers', 'Buchhandlung Seiler']]), block('Betroffenes Jahr', [['Beschäftigungsjahr', String(year)]]), block('Besteuerungsmerkmale', [['Kirchensteuermerkmal (Konfession)', 'evangelisch']]),
    block('Arbeitslohn', [['Bruttoarbeitslohn', formatCents(gross)], ['Einbehaltene Lohnsteuer', formatCents(229_000)], ['Einbehaltene Kirchensteuer des Arbeitnehmers', formatCents(12_600)], ['Steuerfreie Verpflegungszuschüsse bei Auswärtstätigkeit', formatCents(5_600)]]),
    block('Versicherungsbeiträge', [
      ['Arbeitgeberanteil zur gesetzlichen Rentenversicherung', share(9.3)], ['Arbeitnehmeranteil zur gesetzlichen Rentenversicherung', share(9.3)], ['Arbeitnehmerbeiträge zur gesetzlichen Krankenversicherung', share(8.55)],
      ['Arbeitnehmerbeiträge zur sozialen Pflegeversicherung', share(1.55)], ['Arbeitnehmerbeiträge zur Arbeitslosenversicherung', share(1.3)],
    ]),
    { text: 'Vermögensbildungsbescheinigung', style: 'title', margin: [0, 18, 0, 4] },
    block('Arbeitnehmer', person), block('Anlage', [['Vermögenswirksame Leistungen', formatCents(48_000)]]),
    sample(date),
  ]
  const title = `Bescheinigungen ${year} aus Mein ELSTER, Lena Kern`
  saveDocument(db, { clientId: kern.id, name: `${title}.pdf`, mime: 'application/pdf', bytes: await renderPdf({ info: { title }, content }), kind: 'tax', status: 'filed', title, date, source: 'portal', userId: by })
}
