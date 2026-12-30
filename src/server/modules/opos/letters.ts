import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate } from '../../../core/dates.ts'
import { formatCents, formatEuro, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { ink, type LetterOptions, letterPdf, moneyCell, plainTable } from '../../pdf.ts'
import type { Partner } from '../ledger/service.ts'
import type { DunningLevel } from './settings.ts'
import { fill, type Letter } from './dunning.ts'
import type { Item } from './service.ts'

/** The client writes, not the tax firm. */
export const sender = (client: Client): NonNullable<LetterOptions['from']> => ({
  name: client.name, street: client.street, zip: client.zip, city: client.city, email: client.email, phone: client.phone,
  lines: [client.iban ? `IBAN ${client.iban.replace(/(.{4})(?=.)/g, '$1 ')}` : '', client.bic ? `BIC ${client.bic}` : '', client.taxNumber ? `Steuernummer ${client.taxNumber}` : '', client.vatId ? `USt-IdNr. ${client.vatId}` : '', client.registerNumber ? `${client.registerNumber}${client.registerCourt ? `, Amtsgericht ${client.registerCourt}` : ''}` : ''].filter(Boolean),
})
export const receiver = (p: Partner): LetterOptions['to'] => ({ name: p.name, contact: p.contact, street: p.street, zip: p.zip, city: p.city, country: p.country })
export const head = (...cells: [string, boolean?][]): TableCell[] => cells.map(([text, right]) => ({ text, style: 'th', alignment: right ? 'right' : 'left' }))
const paragraphs = (text: string): Content[] => text.split(/\n{2,}/).map((t) => ({ text: t, margin: [0, 0, 0, 8] }))

/** GiroCode of the European Payments Council: banking apps fill in the transfer from it. */
const giroCode = (client: Client, amount: number, purpose: string) => `BCD\n002\n1\nSCT\n${client.bic ?? ''}\n${client.name.slice(0, 70)}\n${client.iban}\nEUR${(amount / 100).toFixed(2)}\n\n\n${purpose.slice(0, 140)}`

/** Where to pay, with the code for the banking app. */
export const paymentBox = (client: Client, amount: number, purpose: string, payUntil: string): Content =>
  client.iban
    ? {
        columns: [
          { width: 74, qr: giroCode(client, amount, purpose), fit: 66, eccLevel: 'M' },
          {
            stack: [
              { text: [{ text: 'Zahlbar bis ', color: ink.muted }, { text: formatDate(payUntil), bold: true }] },
              { text: [{ text: 'Empfänger ', color: ink.muted }, client.name] },
              { text: [{ text: 'IBAN ', color: ink.muted }, client.iban.replace(/(.{4})(?=.)/g, '$1 '), client.bankName ? `, ${client.bankName}` : ''] },
              { text: [{ text: 'Verwendungszweck ', color: ink.muted }, purpose] },
            ],
          },
        ],
        margin: [0, 0, 0, 12],
      }
    : ''

export function dunningPdf(db: Db, client: Client, partner: Partner, letter: Letter, level: DunningLevel, date: string): Promise<Uint8Array> {
  const claims = letter.lines.filter((l) => l.open > 0)
  const withInterest = letter.interest > 0
  const line = (label: string, amount: number, bold = false): TableCell[] => [{ text: label, alignment: 'right', bold }, moneyCell(amount, { bold })]
  const extras: [string, number][] = [['Verzugszinsen', letter.interest], ['Mahngebühr', letter.fee], ['Pauschale nach § 288 Abs. 5 BGB', letter.flatFee]]
  const purpose = `${claims.map((l) => l.doc1).filter(Boolean).join(', ')} Kunde ${partner.customerNumber ?? partner.account}`.trim()
  const rate = letter.consumer ? 'fünf' : 'neun'
  const content: Content[] = [
    ...paragraphs(fill(level.text, letter)),
    {
      table: {
        headerRows: 1, dontBreakRows: true, widths: withInterest ? [90, 58, 58, '*', 62, 50] : [100, 62, 62, '*', 72],
        body: [
          head(['Rechnung'], ['Datum'], ['Fällig am'], ['Rechnungsbetrag', true], ['Offen', true], ...(withInterest ? ([['Zinsen', true]] as [string, boolean][]) : [])),
          ...letter.lines.map((l): TableCell[] => [
            l.doc1 ?? (l.open < 0 ? 'Ihr Guthaben' : (l.text ?? '')), formatDate(l.date), l.open < 0 ? '' : formatDate(l.dueDate), moneyCell(l.amount), moneyCell(l.open), ...(withInterest ? [moneyCell(l.interest || null)] : []),
          ]),
        ],
      },
      layout: plainTable, margin: [0, 4, 0, 6],
    },
    {
      table: {
        widths: ['*', 72],
        body: [
          ...(letter.total === letter.open ? [] : [line('Offene Rechnungen', letter.open), ...extras.filter(([, amount]) => amount > 0).map(([label, amount]) => line(label, amount))]),
          line('Zu zahlen', letter.total, true),
        ],
      },
      layout: { ...plainTable, hLineWidth: () => 0 }, margin: [0, 0, 0, 14], unbreakable: true,
    },
    paymentBox(client, letter.total, purpose, letter.payUntil),
    withInterest ? { text: `Die Verzugszinsen betragen ${rate} Prozentpunkte über dem Basiszinssatz im Jahr (§ 288 BGB), gerechnet bis zum ${formatDate(date)}.`, style: 'muted', fontSize: 8, margin: [0, 0, 0, 12] } : '',
    { stack: ['Mit freundlichen Grüßen', { text: client.name, margin: [0, 14, 0, 0] }], unbreakable: true },
  ]
  return letterPdf(db, { from: sender(client), to: receiver(partner), date, subject: level.title, facts: [['Kunde', partner.customerNumber ?? partner.account], ['Zahlbar bis', formatDate(letter.payUntil)]], content })
}

/** Saldenbestätigung: the partner compares and sends the lower part back. */
export function confirmationPdf(db: Db, client: Client, partner: Partner, list: Item[], asOf: string, replyBy: string, letter: { date?: string; /** Day of the first letter: this one is a reminder. */ first?: string } = {}): Promise<Uint8Array> {
  const balance = sum(list.map((i) => i.open))
  const customer = partner.kind === 'customer'
  const theirs = balance === 0 ? '' : balance > 0 === customer ? 'zu unseren Gunsten' : 'zu Ihren Gunsten'
  const box = (text: string): Content => ({ columns: [{ canvas: [{ type: 'rect', x: 0, y: 1.5, w: 9, h: 9, lineWidth: 0.7, lineColor: ink.text }], width: 16 }, { text }], margin: [0, 3, 0, 3] })
  const content: Content[] = [
    { text: 'Guten Tag,', margin: [0, 0, 0, 8] },
    { text: [letter.first ? `auf unser Schreiben vom ${formatDate(letter.first)} haben wir noch keine Antwort. Bitte bestätigen Sie uns den Saldo, damit wir unsere Bücher abstimmen können. Zum ` : 'für die Abstimmung unserer Bücher bitten wir Sie um eine kurze Bestätigung. Zum ', { text: formatDate(asOf), bold: true }, ' weist Ihr Konto bei uns diesen Saldo aus:'], margin: [0, 0, 0, 8] },
    { text: `${formatEuro(Math.abs(balance))} ${theirs}`, fontSize: 13, bold: true, margin: [0, 0, 0, 10] },
    list.length
      ? {
          table: { headerRows: 1, dontBreakRows: true, widths: [110, 62, 62, '*', 72], body: [head(['Beleg'], ['Datum'], ['Fällig am'], ['Betrag', true], ['Offen', true]), ...list.map((i): TableCell[] => [i.doc1 ?? i.text ?? '', formatDate(i.date), formatDate(i.dueDate), moneyCell(i.amount), moneyCell(i.open)])] },
          layout: plainTable, margin: [0, 0, 0, 10],
        }
      : '',
    { text: `Bitte senden Sie die Antwort bis zum ${formatDate(replyBy)} zurück${client.email ? `, gern an ${client.email}` : ''}. Das Schreiben ist keine Zahlungsaufforderung.`, margin: [0, 0, 0, 12] },
    {
      unbreakable: true,
      stack: [
        { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 467, y2: 0, dash: { length: 3 }, lineWidth: 0.6, lineColor: ink.muted }], margin: [0, 4, 0, 10] },
        { text: `Antwort an ${[client.name, client.street, [client.zip, client.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')}`, bold: true, margin: [0, 0, 0, 2] },
        { text: `${partner.name}, Konto ${partner.account}, Saldo zum ${formatDate(asOf)}: ${formatEuro(Math.abs(balance))} ${theirs}`, style: 'muted', margin: [0, 0, 0, 6] },
        box('Der Saldo stimmt mit unseren Büchern überein.'),
        box('Der Saldo stimmt nicht. Bei uns beträgt er ______________________ €. Eine Aufstellung liegt bei.'),
        { text: '\n\n________________________________________________\nDatum, Unterschrift, Stempel', style: 'muted', margin: [0, 8, 0, 0] },
      ],
    },
  ]
  return letterPdf(db, { from: sender(client), to: receiver(partner), date: letter.date, subject: `${letter.first ? 'Erinnerung: ' : ''}Saldenbestätigung zum ${formatDate(asOf)}`, facts: [[customer ? 'Kunde' : 'Lieferant', (customer ? partner.customerNumber : null) ?? partner.account]], content })
}

/** § 388 BGB: setting off takes effect with the declaration to the other side. */
export function nettingPdf(db: Db, client: Client, customer: Partner, supplier: Partner, amount: number, date: string): Promise<Uint8Array> {
  return letterPdf(db, {
    from: sender(client), to: receiver(customer), date, subject: 'Verrechnung unserer Forderungen', facts: [['Kunde', customer.customerNumber ?? customer.account], ['Lieferant', supplier.account]],
    content: [
      { text: 'Guten Tag,', margin: [0, 0, 0, 8] },
      { text: `Sie sind Kunde und Lieferant bei uns. Wir erklären die Aufrechnung unserer Forderungen gegen Ihre Forderungen in Höhe von ${formatCents(amount)} € zum ${formatDate(date)} (§§ 387, 388 BGB). Verrechnet werden jeweils die ältesten offenen Rechnungen.`, margin: [0, 0, 0, 8] },
      { text: 'Bitte buchen Sie die Verrechnung ebenso. Eine Zahlung ist in dieser Höhe nicht nötig.', margin: [0, 0, 0, 16] },
      { stack: ['Mit freundlichen Grüßen', { text: client.name, margin: [0, 14, 0, 0] }] },
    ],
  })
}
