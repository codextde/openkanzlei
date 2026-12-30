import type { Content, TableCell } from 'pdfmake/interfaces'
import { relations } from '../../../core/advisory/giftTax.ts'
import { formatDate } from '../../../core/dates.ts'
import { formatCents, formatEuro } from '../../../core/money.ts'
import { type AcquirerResult, assessEstate, type EstateResult } from '../../../core/tax/estate/assess.ts'
import { deferralPlan } from '../../../core/tax/estate/duties.ts'
import { reviewOf } from '../../../core/tax/estate/later.ts'
import { type EntryForm, entryAid, noticeOf } from '../../../core/tax/estate/forms.ts'
import type { Step } from '../../../core/tax/estate/params.ts'
import { landKinds } from '../../../core/tax/estate/property.ts'
import type { Estate } from '../../../core/tax/estate/types.ts'
import type { Place } from '../../../core/tax/deadlines.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { ink, letterPdf, moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { placeOf } from '../practice/plan.ts'
import { csv } from '../system/csv.ts'
import type { CaseView } from './store.ts'

/** Why there is no send button; shown on the page and printed. */
export const noSending = 'Zum Übertragen in Mein ELSTER oder in den Vordruck. OpenKanzlei sendet diese Erklärung nicht, weil uns die amtliche Schnittstelle dafür fehlt.'

const head = (...cells: string[]): TableCell[] => cells.map((text, n) => ({ text, style: 'th', ...(n === cells.length - 1 ? { alignment: 'right' as const } : {}) }))
export const stepTable = (steps: Step[]): Content => ({
  fontSize: 8.5,
  table: {
    headerRows: 1, dontBreakRows: true, widths: ['*', 150, 82],
    body: [head('Schritt', 'Grundlage', 'Betrag in €'), ...steps.map((s): TableCell[] => [{ text: [s.label, ...(s.amount !== undefined && s.text ? [{ text: `\n${s.text}`, color: ink.muted, bold: false }] : [])], bold: s.strong }, { text: s.law ?? '', style: 'muted' }, s.amount === undefined ? { text: s.text ?? '', alignment: 'right', style: 'muted' } : moneyCell(s.amount, { bold: s.strong })])],
  },
  layout: { ...plainTable, fillColor: (r: number) => (steps[r - 1]?.strong ? ink.soft : null) },
})
const facts = (rows: [string, string][]): Content => ({ table: { widths: [130, '*'], body: rows.filter(([, v]) => v).map(([k, v]) => [{ text: k, style: 'muted' }, { text: v }]) }, layout: 'noBorders', margin: [0, 0, 0, 8] })
const hints = (title: string, list: string[]): Content[] => (list.length ? [{ unbreakable: true, stack: [{ text: title, style: 'h2' }, { ul: list }] }] : [])
const nameOf = (a: { name: string }, n: number) => a.name || `Erwerber ${n + 1}`
const taxName = (e: Estate) => (e.periodic ? 'Ersatzerbschaftsteuer' : e.kind === 'death' ? 'Erbschaftsteuer' : 'Schenkungsteuer')
const dayName = (e: Estate) => (e.periodic ? 'Stichtag' : e.kind === 'death' ? 'Todestag' : 'ausgeführt am')

function personContent(e: Estate, r: AcquirerResult, n: number, place: Place): Content[] {
  const a = e.acquirers[n]!
  const plan = deferralPlan(r.deferral.business, a, place)
  return [
    { text: nameOf(a, n), fontSize: 12, bold: true, margin: [0, 0, 0, 4], ...(n ? { pageBreak: 'before' as const } : {}) },
    facts(e.periodic ? [['Steuerpflicht', 'Familienstiftung, alle 30 Jahre (§ 1 Abs. 1 Nr. 4 ErbStG)']] : [
      [a.foundation === 'none' ? (e.kind === 'death' ? 'Verhältnis zum Erblasser' : 'Verhältnis zum Schenker') : 'Entferntester Berechtigter der Stiftung', a.foundation === 'later' ? 'Zustiftung, Steuerklasse III' : relations[a.relation]], ['Verhältnis zum zuerst Verstorbenen', a.after.on ? relations[a.after.relation] : ''],
      ['Steuerklasse', 'I'.repeat(r.cls)], [e.kind === 'death' ? 'Erbteil' : 'Anteil', a.num ? `${a.num}/${a.den}` : 'keiner'], ['Steuerpflicht', e.liability === 'limited' ? 'beschränkt, nur Inlandsvermögen' : ''],
    ]),
    stepTable(r.steps),
    ...(r.annuity ? [{ text: `Auf Verlangen zahlbar in 30 gleichen Jahresbeträgen von ${formatEuro(r.annuity)} einschließlich 5,5 % Zinsen (§ 24 ErbStG), gerechnet mit Zahlung am Ende jedes Jahres.`, margin: [0, 6, 0, 0] as [number, number, number, number] }] : []),
    ...(r.deferral.business || r.deferral.housing ? [{ text: 'Stundung auf Antrag', style: 'h2' }, facts([['Für begünstigtes Betriebsvermögen', r.deferral.business ? `${formatEuro(r.deferral.business)}, bis zu 7 Jahre (§ 28 Abs. 1 ErbStG)` : ''], ['Für Wohngrundstücke', r.deferral.housing ? `${formatEuro(r.deferral.housing)}, bis zu 10 Jahre, wenn sonst verkauft werden müsste (§ 28 Abs. 3 ErbStG)` : '']])] : []),
    ...(plan ? [{ fontSize: 8.5, table: { headerRows: 1, widths: [90, 90, 90], body: [head('Fällig', 'Jahresbetrag', 'Zinsen'), ...plan.lines.map((l): TableCell[] => [{ text: formatDate(l.due) }, moneyCell(l.amount, { alignment: 'left' }), moneyCell(l.interest)])] }, layout: plainTable }] : []),
    ...hints('Hinweise', r.notes),
  ]
}

/** One sheet for each acquirer, or for one of them. */
export function calculationPdf(db: Db, owner: Client, row: CaseView, who: string | null): Promise<Uint8Array> {
  const e = row.input
  const r = assessEstate(e)
  const place = placeOf(db, owner.id)
  const list = r.acquirers.map((a, n) => ({ a, n })).filter(({ a }) => !who || a.id === who)
  if (who && !list.length) throw new AppError('Diese Person gibt es in dem Fall nicht.', undefined, 404)
  const content: Content[] = list.length ? list.flatMap(({ a, n }, i) => { const c = personContent(e, a, n, place); if (i === 0) delete (c[0] as { pageBreak?: string }).pageBreak; return c }) : [{ text: 'Es ist noch kein Erwerber eingetragen.' }]
  return reportPdf(db, owner, { title: `Berechnung der ${taxName(e)}`, subtitle: `${row.title}, ${dayName(e)} ${formatDate(e.date)}`, content: [...content, ...hints('Es fehlt noch', r.missing)] })
}

/** Valuation sheet of one property or farm; all of them without `unit`. */
export function valuationPdf(db: Db, owner: Client, row: CaseView, unit: string | null): Promise<Uint8Array> {
  const e = row.input
  const r = assessEstate(e)
  const sheets = [
    ...e.properties.map((p) => ({ id: p.id, name: p.name || landKinds[p.kind], facts: [['Lage', p.place], ['Grundbuch, Aktenzeichen', p.register], ['Grundstücksart', landKinds[p.kind]], ['Lagefinanzamt', p.taxOffice]] as [string, string][], result: r.properties[p.id]! })),
    ...e.farms.map((f) => ({ id: f.id, name: f.name || 'Betrieb der Land- und Forstwirtschaft', facts: [['Lage', f.place], ['Grundbuch, Aktenzeichen', f.register], ['Region', f.region], ['Lagefinanzamt', f.taxOffice]] as [string, string][], result: r.farms[f.id]! })),
  ].filter((s) => !unit || s.id === unit)
  if (!sheets.length) throw new AppError('Diese Bewertung gibt es in dem Fall nicht.', undefined, 404)
  return reportPdf(db, owner, {
    title: 'Bewertung von Grundbesitz', subtitle: `${row.title}, Bewertungsstichtag ${formatDate(e.date)}`,
    content: sheets.flatMap((s, n): Content[] => [
      { text: s.name, fontSize: 12, bold: true, margin: [0, 0, 0, 4], ...(n ? { pageBreak: 'before' as const } : {}) }, facts(s.facts), stepTable(s.result.steps),
      ...hints('Hinweise', s.result.notes), ...hints('Es fehlt noch', s.result.missing),
    ]),
  })
}

const formSection = (s: EntryForm['sections'][number]): Content => ({
  fontSize: 8.5, margin: [0, 0, 0, 6], unbreakable: s.rows.length <= 20,
  table: { headerRows: 1, dontBreakRows: true, widths: [44, '*', 190], body: [[{ text: s.title, colSpan: 3, bold: true, fillColor: ink.soft }, '', ''], ...s.rows.map((x): TableCell[] => [{ text: x.line, style: 'muted' }, { text: x.label }, { text: x.value, alignment: 'right' }])] }, layout: plainTable,
})
export function formsPdf(db: Db, owner: Client, row: CaseView, r: EstateResult = assessEstate(row.input)): Promise<Uint8Array> {
  return reportPdf(db, owner, {
    title: row.input.periodic ? 'Angaben zur Ersatzerbschaftsteuer' : row.kind === 'death' ? 'Eingabehilfe Erbschaftsteuererklärung' : 'Eingabehilfe Schenkungsteuererklärung', subtitle: row.title,
    content: [
      { text: row.input.periodic ? 'Zum Übertragen in den Vordruck Ihres Finanzamts. Die Angaben stehen ohne Zeilennummern, weil die Vordrucke der Länder verschieden sind.' : `${noSending} Die Zeilen folgen den Vordrucken der bayerischen Steuerverwaltung, Stand Dezember 2026; andere Länder können abweichen.`, style: 'muted', margin: [0, 0, 0, 8] },
      ...hints('Es fehlt noch', r.missing),
      ...entryAid(row.input, r).flatMap((f): Content[] => {
        const [first, ...rest] = f.sections.map(formSection)
        return [{ unbreakable: (f.sections[0]?.rows.length ?? 0) <= 20, stack: [{ text: [f.form, f.about].filter(Boolean).join(': '), fontSize: 11, bold: true, margin: [0, 14, 0, 4] }, ...(first ? [first] : [])] }, ...rest]
      }),
    ],
  })
}
export const formsCsv = (row: CaseView): string => csv(['Vordruck', 'Zu', 'Abschnitt', 'Zeile', 'Angabe', 'Wert'], entryAid(row.input, assessEstate(row.input)).flatMap((f) => f.sections.flatMap((s) => s.rows.map((r) => [f.form, f.about, s.title, r.line, r.label, r.value]))))

/** All assets and debts of the case as a table for a spreadsheet. */
export function assetsCsv(row: CaseView): string {
  const r = assessEstate(row.input)
  return csv(['Erwerber', 'Gegenstand', 'Wert', 'Steuerfrei'], r.acquirers.flatMap((a, n) => a.pieces.map((p) => [nameOf(row.input.acquirers[n]!, n), p.name, formatCents(p.value), formatCents(p.exempt)])))
}

const letterFrom = (a: { name: string; street: string; city: string }, n: number) => ({ name: nameOf(a, n), street: a.street, zip: /^\d{5}/.exec(a.city)?.[0] ?? '', city: a.city.replace(/^\d{5}\s*/, '') })
const closing = (name: string): Content[] => [{ text: '\nMit freundlichen Grüßen\n\n\n\n', margin: [0, 8, 0, 0] }, { text: name }]

/** Notice of what happened later (§ 13a Abs. 7, § 28a Abs. 5 ErbStG, § 153 Abs. 2 AO) with the tax before and after. */
export function laterPdf(db: Db, row: CaseView, who: string): Promise<Uint8Array> {
  const e = row.input
  const n = e.acquirers.findIndex((a) => a.id === who)
  const review = reviewOf(e, row.later, placeOf(db, row.clientId))
  const events = review.events.filter((l) => l.who === who)
  if (n < 0 || !events.length) throw new AppError('Für diese Person ist nichts eingetragen.', undefined, 404)
  const a = e.acquirers[n]!
  const tax = review.people[n]!
  return letterPdf(db, {
    from: letterFrom(a, n), to: { name: e.giver.taxOffice || 'Finanzamt', contact: 'Erbschaft- und Schenkungsteuerstelle' }, subject: 'Anzeige zu einer Steuerbefreiung (§ 13a Abs. 7, § 28a Abs. 5 ErbStG)',
    facts: [[e.kind === 'death' ? 'Todestag' : 'Schenkung', formatDate(e.date)], ...(e.giver.name ? [[e.kind === 'death' ? 'Erblasser' : 'Schenker', e.giver.name] as [string, string]] : [])],
    content: [
      { text: 'Sehr geehrte Damen und Herren,\n\nzu dem genannten Erwerb zeige ich Folgendes an.', margin: [0, 0, 0, 8] },
      { table: { headerRows: 1, widths: [62, '*', 150], body: [head('Tag', 'Vorgang', 'Grundlage').map((c, i) => (i === 2 ? { ...(c as object), alignment: 'left' as const } : c) as TableCell), ...events.map((l): TableCell[] => [{ text: formatDate(l.date) }, { text: [l.title, ...(l.effect ? [`. ${l.effect}`] : [])] }, { text: l.law, style: 'muted' }])] }, layout: plainTable },
      { text: `\nNach meiner Berechnung ändert sich die Steuer von ${formatEuro(tax.before)} auf ${formatEuro(tax.after)}. Die Berechnung liegt bei.`, margin: [0, 4, 0, 4] },
      ...closing(nameOf(a, n)),
      { text: 'Berechnung nach dem Vorgang', style: 'h2', pageBreak: 'before' }, stepTable(review.result.acquirers[n]!.steps),
    ],
  })
}

/** Notice under § 30 ErbStG as a letter of the acquirer to the tax office. */
export function noticePdf(db: Db, row: CaseView, who: string): Promise<Uint8Array> {
  const e = row.input
  const n = e.acquirers.findIndex((a) => a.id === who)
  const r = assessEstate(e).acquirers[n]
  if (n < 0 || !r) throw new AppError('Diese Person gibt es in dem Fall nicht.', undefined, 404)
  const a = e.acquirers[n]!
  const death = e.kind === 'death'
  return letterPdf(db, {
    from: letterFrom(a, n),
    to: { name: (e.periodic ? a.taxOffice : e.giver.taxOffice) || 'Finanzamt', contact: 'Erbschaft- und Schenkungsteuerstelle' },
    subject: e.periodic ? 'Anzeige der Ersatzerbschaftsteuer (§ 1 Abs. 1 Nr. 4, § 30 ErbStG)' : death ? 'Anzeige eines Erwerbs von Todes wegen (§ 30 ErbStG)' : 'Anzeige einer Schenkung (§ 30 ErbStG)',
    facts: [[e.periodic ? 'Stichtag' : death ? 'Todestag' : 'Schenkung', formatDate(e.date)], ...(e.giver.taxId ? [['Steuer-ID', e.giver.taxId] as [string, string]] : [])],
    content: [
      { text: `Sehr geehrte Damen und Herren,\n\n${e.periodic ? 'für das Vermögen der Familienstiftung ist an diesem Tag die Ersatzerbschaftsteuer entstanden.' : 'ich zeige den folgenden Erwerb an.'}`, margin: [0, 0, 0, 8] },
      ...noticeOf(e, a, r).map((s): Content => ({ unbreakable: s.rows.length <= 16, stack: [{ text: s.title, bold: true, margin: [0, 6, 0, 2] }, { table: { widths: [170, '*'], body: s.rows.map(([k, v]) => [{ text: k }, { text: v }]) }, layout: plainTable }] })),
      ...closing(nameOf(a, n)),
    ],
  })
}
