import type { Content } from 'pdfmake/interfaces'
import { formatDate, today } from '../../../core/dates.ts'
import { type Cents, formatCents, formatEuro, sum } from '../../../core/money.ts'
import { bzstImport, type BzstRow, MAX_ROWS, rights, stateNames } from '../../../core/tax/deductions/bzstCsv.ts'
import { eeaCountries, type ForeignKind, foreignForms, foreignKinds } from '../../../core/tax/deductions/foreign.ts'
import offices from '../../../data/finanzaemter.json'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { letterPdf, moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { type Cell, csv } from '../system/csv.ts'
import type { Period } from './periods.ts'
import { type Line, linesOf, nameOf, optionsOf, type PartyRow } from './store.ts'

export const officeOf = (p: Pick<PartyRow, 'taxOffice'>) => offices.offices.find((o) => o.nr === p.taxOffice) ?? null
const officeName = (p: Pick<PartyRow, 'taxOffice'>) => {
  const office = officeOf(p)
  return office ? `Finanzamt ${office.name}` : ''
}
const place = (p: PartyRow) => [p.street, [p.zip, p.city].filter(Boolean).join(' '), p.country === 'DE' ? '' : stateNames[p.country]].filter(Boolean).join(', ')

/** Payment of the tax to the BZSt (BZSt, Steuerabzugsverfahren). */
export const bzstAccount = { name: 'Bundeskasse', iban: 'DE89 5900 0000 0059 0010 70', bic: 'MARKDEF1590' }

/** Pictures of the forms, in their order: heading, label, value. */
export interface Section {
  title: string
  rows: [label: string, value: string][]
}

const isCorrection = (p: Period) => p.state === 'reopened' || (p.filed?.version ?? 1) > 1
const percent = (rate: number) => `${formatCents(rate)} %`
const forSender = (db: Db, owner: Client): Section => ({
  title: 'Angaben zum Vergütungsschuldner',
  rows: [['Name', owner.name], ['Anschrift', [owner.street, [owner.zip, owner.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')], ['Steuernummer beim BZSt', optionsOf(db, owner.id).bzstNumber || 'noch nicht eingetragen']],
})

export function foreignSections(db: Db, owner: Client, period: Period): Section[] {
  const kinds = Object.entries(foreignKinds) as [ForeignKind, (typeof foreignKinds)[ForeignKind]][]
  return [
    forSender(db, owner),
    { title: 'Anmeldezeitraum', rows: [['Zeitraum', period.title], ['Fällig am', formatDate(period.due)], ['Berichtigte Anmeldung', isCorrection(period) ? 'Ja' : 'Nein']] },
    {
      title: 'Übersicht der Einkünfte',
      rows: [
        ...kinds.flatMap(([kind, { label }]): [string, string][] => {
          const list = period.lines.filter((l) => l.kind === kind)
          return list.length ? [[label, `${formatEuro(sum(list.map((l) => l.amount + l.costs)))}, Steuer ${formatEuro(sum(list.map((l) => l.tax)))}, SolZ ${formatEuro(sum(list.map((l) => l.soli)))}`]] : []
        }),
        ['Steuer', formatEuro(period.tax)], ['Solidaritätszuschlag', formatEuro(period.soli)], ['Zu zahlen', formatEuro(period.tax + period.soli)],
      ],
    },
    ...period.lines.map((l, i): Section => ({ title: `${i + 1}. ${nameOf(l.party)}, ${formatDate(l.paidOn)}`, rows: foreignRows(l) })),
  ]
}
function foreignRows(l: Line): [string, string][] {
  const p = l.party
  const rows: [string, string][] = [
    ['Rechtsform', foreignForms[p.form]], ['Anschrift', place(p)], ['Geburtsdatum', formatDate(p.birthDate)], ['Ausländische Steuer-ID', p.foreignTin], ['Zuflusstag', formatDate(l.paidOn)], ['Art der Einnahmen', foreignKinds[l.kind as ForeignKind].label],
    ['Auftritte', l.shows.map((s) => `${formatDate(s.date)}${s.count > 1 ? ` (${s.count})` : ''}`).join(', ')], ['Mitglieder der Gruppe', l.kind === 'performance' && p.form === 'transparent' ? String(l.members) : ''],
    ['Rechte', l.rightKind ? (l.rightKind === 'other' ? l.rightText : rights[l.rightKind]) : ''], ['Vereinbarte Vergütung', formatEuro(l.amount)], ['Nettovereinbarung', l.net ? 'Ja' : ''], ['Ausgezahlter Betrag', formatEuro(l.payout)],
    ['Übernommene Kosten', l.costs ? formatEuro(l.costs) : ''], ['Betriebsausgaben, Werbungskosten', l.expenses ? formatEuro(l.expenses) : ''], ['Steuersatz', percent(l.kind === 'board' || (l.expenses && p.form !== 'company') ? 3_000 : 1_500)],
    ['Steuersatz nach DBA', (l.free === 'certificate' && !l.certificate!.orchestra) || l.free === 'limit' ? percent(l.legalRate) : ''], ['Freistellung nach dem Kulturorchestererlass', l.free === 'certificate' && l.certificate!.orchestra ? 'Ja' : ''], ['Freistellungsbescheinigung', l.free === 'certificate' ? `${l.certificate!.number}, ${formatDate(l.certificate!.validFrom)} bis ${formatDate(l.certificate!.validTo)}` : ''],
    ['Begründung', l.free || l.secondStage ? l.reason : ''], ['Einbehaltene Steuer', formatEuro(l.tax)], ['Einbehaltener Solidaritätszuschlag', formatEuro(l.soli)],
  ]
  return rows.filter(([, v]) => v)
}

/** § 73e EStDV: payee, income and tax, to the office that gave the order. */
function orderSections(owner: Client, period: Period): Section[] {
  const first = period.lines[0]
  if (!first?.order) return []
  const { order, party } = first
  const rows = (list: [string, string | null][]) => list.filter((r): r is [string, string] => Boolean(r[1]))
  return [
    { title: 'Vergütungsschuldner', rows: rows([['Name', owner.name], ['Anschrift', [owner.street, [owner.zip, owner.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')], ['Steuernummer', owner.taxNumber ?? 'fehlt']]) },
    { title: 'Anordnung', rows: rows([['Finanzamt', officeName(order) || 'fehlt'], ['Aktenzeichen', order.number], ['Vom', formatDate(order.orderedOn)], ['Einnahmen', order.income], ['Steuersatz', percent(order.rate)], ['Anmeldung', order.rhythm === 'month' ? 'monatlich' : 'vierteljährlich']]) },
    { title: 'Vergütungsgläubiger', rows: rows([['Name', nameOf(party)], ['Anschrift', place(party)], ['Steuernummer', order.taxNumber ?? 'fehlt'], ['Ausländische Steuer-ID', party.foreignTin]]) },
    { title: 'Anmeldezeitraum', rows: rows([['Zeitraum', period.title.split(',')[0]!], ['Fällig am', formatDate(period.due)], ['Berichtigte Anmeldung', isCorrection(period) ? 'Ja' : 'Nein']]) },
    ...period.lines.map((l, i): Section => ({ title: `${i + 1}. Zahlung vom ${formatDate(l.paidOn)}`, rows: rows([['Wofür', l.description], ['Vergütung', formatEuro(l.amount)], ['Übernommene Kosten', l.costs ? formatEuro(l.costs) : ''], ['Nettovereinbarung', l.net ? 'Ja' : ''], ['Steuer', formatEuro(l.tax)], ['Solidaritätszuschlag', formatEuro(l.soli)]]) })),
    { title: 'Summe', rows: [['Steuer', formatEuro(period.tax)], ['Solidaritätszuschlag', formatEuro(period.soli)], ['Zu zahlen', formatEuro(period.tax + period.soli)]] },
  ]
}

export function buildingSections(owner: Client, period: Period): Section[] {
  const party = period.lines[0]?.party
  if (!party) return []
  return [
    { title: 'Leistungsempfänger', rows: [['Name', owner.name], ['Anschrift', [owner.street, [owner.zip, owner.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')], ['Steuernummer', owner.taxNumber ?? 'fehlt']] },
    { title: 'Anmeldezeitraum', rows: [['Monat', period.title.split(',')[0]!], ['Fällig am', formatDate(period.due)], ['Berichtigte Anmeldung', isCorrection(period) ? 'Ja' : 'Nein']] },
    { title: 'Leistender', rows: ([['Name', nameOf(party)], ['Anschrift', place(party)], ['Steuernummer', party.taxNumber ?? 'fehlt'], ['Zuständiges Finanzamt', officeName(party) || 'fehlt']] as [string, string][]).filter(([, v]) => v) },
    ...period.lines.map((l, i): Section => ({ title: `${i + 1}. Bauleistung, Zahlung vom ${formatDate(l.paidOn)}`, rows: ([['Art der Bauleistung', l.description], ['Rechnung', [l.invoiceNo, formatDate(l.invoiceDate)].filter(Boolean).join(' vom ')], ['Gegenleistung mit Umsatzsteuer', formatEuro(l.base)], ['davon Umsatzsteuer nach § 13b UStG', l.reverseVat ? formatEuro(l.reverseVat) : ''], ['davon für frühere Zahlungen', l.madeUp ? formatEuro(l.madeUp) : ''], ['Steuerabzug', formatEuro(l.tax)]] as [string, string][]).filter(([, v]) => v) })),
    { title: 'Summe', rows: [['Gegenleistung', formatEuro(period.base)], ['Steuerabzug, zu zahlen', formatEuro(period.tax)]] },
  ]
}

export const sectionsOf = (db: Db, owner: Client, period: Period): Section[] => (period.kind === 'foreign' ? foreignSections(db, owner, period) : period.kind === 'order' ? orderSections(owner, period) : buildingSections(owner, period))

/** What the form will ask for and is not known yet. */
export function gapsOf(db: Db, owner: Client, period: Period): string[] {
  const gaps = new Set<string>()
  for (const l of period.lines) {
    const p = l.party
    const need = (missing: unknown, what: string) => missing && gaps.add(`${nameOf(p)}: ${what}`)
    need(!p.street || !p.city, 'Anschrift fehlt')
    if (period.kind === 'builder') {
      need(!p.taxNumber, 'Steuernummer fehlt')
      need(!officeOf(p), 'Finanzamt fehlt')
      continue
    }
    if (l.order) {
      need(!officeOf(l.order), 'Finanzamt der Anordnung fehlt')
      need(!l.order.taxNumber, 'Steuernummer fehlt')
      continue
    }
    need(l.free === 'stage', 'Zahlung der zweiten Stufe. Sie steht nicht in der Importdatei, denn Vorlage und Datensatz des BZSt haben kein Feld dafür. Tragen Sie sie im Portal von Hand ein')
    need(p.form === 'person' && !p.birthDate && l.paidOn >= '2026-01-01' && eeaCountries.includes(p.country) && !['IS', 'LI', 'NO'].includes(p.country) && (l.kind === 'board' || l.rightKind === 'copyright' || l.rightKind === 'industrial'), 'Geburtsdatum fehlt, das Formular verlangt es für Zahlungen seit 2026')
    need(l.kind === 'performance' && p.form === 'transparent' && l.members < 3, 'Das Formular nimmt Gruppen erst ab drei Mitgliedern an. Bitte tragen Sie die Personen einzeln ein')
    need(l.free === 'certificate' && !l.certificate!.orchestra && l.certificate!.share === null, 'Freistellungssatz laut Bescheinigung fehlt')
  }
  if (period.kind === 'foreign' && !optionsOf(db, owner.id).bzstNumber) gaps.add('Steuernummer des Mandanten beim BZSt fehlt')
  if (period.kind !== 'foreign' && !owner.taxNumber) gaps.add('Steuernummer des Mandanten fehlt')
  return [...gaps]
}

export const noSending = {
  foreign: 'Das BZSt nimmt diese Anmeldung nur in seinem Portal (BZSt online.portal) an. Eine Schnittstelle, über die das Programm sie abgeben könnte, gibt es nicht. Übertragen Sie die Werte oder laden Sie dort die Importdatei hoch.',
  order: 'Sie melden den Abzug bei dem Finanzamt an, das ihn angeordnet hat, und zahlen auch dorthin. Eine direkte Übermittlung gibt es hier nicht. Übertragen Sie die Werte in das Formular, das der Anordnung beiliegt.',
  builder: 'Die Anmeldung geben Sie in Mein ELSTER beim Finanzamt des Bauunternehmens ab. Für dieses Formular gibt es hier keine direkte Übermittlung.',
}

export function entryAidPdf(db: Db, owner: Client, period: Period): Promise<Uint8Array> {
  const pay = period.kind === 'foreign' ? [`Zahlung an ${bzstAccount.name}, IBAN ${bzstAccount.iban}, BIC ${bzstAccount.bic}, mit dem Kassenzeichen des BZSt.`] : [`Zahlung an das Finanzamt ${period.kind === 'order' ? 'der Anordnung unter der Steuernummer des Vergütungsgläubigers' : 'des Bauunternehmens unter dessen Steuernummer'}.`]
  const content: Content = [
    { text: `Eingabehilfe in der Reihenfolge des Formulars. ${noSending[period.kind]}`, style: 'muted', margin: [0, 0, 0, 6] },
    ...sectionsOf(db, owner, period).map((s): Content => ({ unbreakable: true, stack: [{ text: s.title, style: 'h2' }, { table: { widths: [190, '*'], body: s.rows.map(([k, v]) => [{ text: k, style: 'muted' }, v]) }, layout: plainTable }] })),
    { text: pay.join(' '), margin: [0, 14, 0, 0] },
  ]
  return reportPdf(db, owner, { title: { foreign: 'Steuerabzug nach § 50a EStG', order: 'Angeordneter Steuerabzug nach § 50a Abs. 7 EStG', builder: 'Steuerabzug bei Bauleistungen' }[period.kind], subtitle: `${period.title}, fällig am ${formatDate(period.due)}`, content })
}
export const entryAidCsv = (db: Db, owner: Client, period: Period): string => csv(['Abschnitt', 'Feld', 'Wert'], sectionsOf(db, owner, period).flatMap((s) => s.rows.map(([k, v]): Cell[] => [s.title, k, v])))

export function importFile(period: Period): string {
  if (period.kind !== 'foreign') throw new AppError('Diese Datei gibt es nur für den Steuerabzug nach § 50a EStG.', undefined, 404)
  if (period.lines.length > MAX_ROWS) throw new AppError(`Das Portal prüft höchstens ${MAX_ROWS.toLocaleString('de-DE')} Zeilen je Datei.`)
  return bzstImport(period.lines.filter((l) => l.free !== 'stage').map((l): BzstRow => {
    const p = l.party
    const orchestra = l.free === 'certificate' && l.certificate!.orchestra ? { attached: l.certificate!.documentId !== null } : null
    const relief = orchestra ? null : l.free === 'certificate' ? { by: 'certificate' as const, rate: l.certificate!.rate, share: l.certificate!.share, from: l.certificate!.validFrom, to: l.certificate!.validTo } : l.free === 'limit' ? { by: 'limit' as const, rate: p.treatyRate!, share: null, from: null, to: null } : null
    return {
      form: p.form, salutation: p.salutation, first: p.first, last: p.last, organisation: p.organisation, foreignTin: p.foreignTin, bzstNumber: p.bzstNumber, country: p.country, street: p.street, zip: p.zip, city: p.city, paidOn: l.paidOn, kind: l.kind as ForeignKind,
      shows: l.shows, members: l.members, right: l.rightKind, rightText: l.rightText, birthDate: p.birthDate, amount: l.amount, net: Boolean(l.net), payout: l.payout, costs: l.costs, expenses: l.expenses, rate: l.kind === 'board' || (l.expenses && p.form !== 'company') ? 3_000 : 1_500, relief, orchestra, tax: l.tax, soli: l.soli,
    }
  }))
}

const lineOf = (db: Db, clientId: number, id: number): Line => {
  const line = linesOf(db, clientId).findLast((l) => l.id === id)
  if (!line) throw new AppError('Diese Zahlung gibt es nicht.', undefined, 404)
  return line
}
const recipient = (p: PartyRow) => ({ name: nameOf(p), street: p.street, zip: p.zip, city: p.city, country: p.country })
const amounts = (rows: [string, Cents][]): Content => ({ margin: [0, 8, 0, 8], table: { widths: ['*', 90], body: rows.map(([k, n], i) => [k, moneyCell(n, i === rows.length - 1 ? { bold: true } : {})]) }, layout: plainTable })

/** § 50a Abs. 5 Satz 7 EStG for the payee abroad, § 48a Abs. 2 EStG for the contractor. */
export function certificatePdf(db: Db, owner: Client, id: number, filed: Period | undefined): Promise<Uint8Array> {
  const l = lineOf(db, owner.id, id)
  if (!l.kept && l.tax) throw new AppError('Bei dieser Zahlung wurde nichts einbehalten. Bescheinigen lässt sich nur ein einbehaltener Abzug.')
  return l.kind === 'building' ? statementLetter(db, owner, l) : taxCertificate(db, owner, l, filed)
}
function taxCertificate(db: Db, owner: Client, l: Line, period: Period | undefined): Promise<Uint8Array> {
  if (period?.state !== 'filed' || !period.filed?.paidOn) throw new AppError('Bescheinigt wird erst, wenn die Anmeldung und die Zahlung an das Amt eingetragen sind.')
  const kind = l.order ? { label: l.order.income || 'Angeordneter Steuerabzug', law: '§ 50a Abs. 7 EStG' } : foreignKinds[l.kind as ForeignKind]
  const content: Content = [
    'Wir bescheinigen nach § 50a Abs. 5 Satz 7 des Einkommensteuergesetzes:',
    { margin: [0, 8, 0, 0], table: { widths: [150, '*'], body: ([['Name', nameOf(l.party)], ['Anschrift', place(l.party)], ['Art der Tätigkeit', `${kind.label} (${kind.law})${l.description ? `: ${l.description}` : ''}`], ['Zahlungstag', formatDate(l.paidOn)], ['Anmeldung', `${period.title}, eingereicht am ${formatDate(period.filed.filedAt)}`], ['An das BZSt gezahlt', formatDate(period.filed.paidOn)]]).map(([k, v]) => [{ text: k!, style: 'muted' }, v!]) }, layout: plainTable },
    amounts([['Vergütung', l.net ? l.amount + l.costs + l.tax + l.soli : l.amount + l.costs], ...(l.expenses ? [['Abgezogene Betriebsausgaben oder Werbungskosten', l.expenses] as [string, Cents]] : []), ['Einbehaltene und abgeführte Steuer', l.tax], ['Solidaritätszuschlag dazu', l.soli], ['Ausgezahlt', l.payout]]),
    ...(l.free ? [{ text: `Grund für den ermäßigten oder unterbliebenen Abzug: ${l.reason}.`, margin: [0, 0, 0, 8] as [number, number, number, number] }] : []),
    { text: 'Diese Bescheinigung fügen Sie einem Antrag auf Erstattung beim Bundeszentralamt für Steuern oder der Steuererklärung bei.' },
    { text: `${owner.city ? `${owner.city}, ` : ''}${formatDate(today())}`, margin: [0, 24, 0, 28] },
    { text: 'Unterschrift', style: 'muted' },
  ]
  return letterPdf(db, { from: owner, to: recipient(l.party), subject: 'Steuerbescheinigung nach § 50a EStG', facts: [['Steuernummer', optionsOf(db, owner.id).bzstNumber || (owner.taxNumber ?? '')]], content })
}
function statementLetter(db: Db, owner: Client, l: Line): Promise<Uint8Array> {
  if (!l.tax) throw new AppError('Zu dieser Zahlung gibt es keinen Steuerabzug.')
  const office = officeOf(l.party)
  if (!office) throw new AppError('Bitte tragen Sie beim Bauunternehmen zuerst das Finanzamt ein. Die Abrechnung muss es nennen (§ 48a Abs. 2 Nr. 4 EStG).')
  const invoice = [l.invoiceNo && `Rechnung ${l.invoiceNo}`, l.invoiceDate && `vom ${formatDate(l.invoiceDate)}`].filter(Boolean).join(' ')
  const content: Content = [
    'Sehr geehrte Damen und Herren,',
    { margin: [0, 8, 0, 0], text: `von unserer Zahlung vom ${formatDate(l.paidOn)}${invoice ? ` auf Ihre ${invoice}` : ''} haben wir die Bauabzugsteuer nach § 48 EStG einbehalten. Darüber rechnen wir nach § 48a Abs. 2 EStG ab:` },
    amounts([['Rechnungsbetrag', l.amount], ...(l.reverseVat ? [['Umsatzsteuer, die wir nach § 13b UStG schulden', l.reverseVat] as [string, Cents]] : []), ['Gegenleistung (§ 48 Abs. 3 EStG)', l.base], ['Steuerabzug 15 %', l.tax - l.madeUp], ...(l.madeUp ? [['Steuerabzug für frühere Zahlungen dieses Jahres', l.madeUp] as [string, Cents]] : []), ['Ausgezahlt', l.payout]]),
    { text: `Den Steuerabzug melden wir beim Finanzamt ${office.name}, ${office.strasse}, ${office.plz} ${office.ort}, für Ihre Rechnung an. Das Finanzamt rechnet ihn auf Ihre Steuern an (§ 48c EStG).` },
    { margin: [0, 8, 0, 0], text: 'Mit einer gültigen Freistellungsbescheinigung zahlen wir künftige Rechnungen ohne Abzug. Sie erhalten sie bei Ihrem Finanzamt.' },
    { margin: [0, 16, 0, 0], text: `Mit freundlichen Grüßen\n\n${owner.name}` },
  ]
  return letterPdf(db, { from: owner, to: recipient(l.party), subject: 'Abrechnung über den Steuerabzug bei Bauleistungen', facts: [['Steuernummer', l.party.taxNumber ?? ''], ['Leistung', l.description.slice(0, 60)]].filter(([, v]) => v) as [string, string][], content })
}
