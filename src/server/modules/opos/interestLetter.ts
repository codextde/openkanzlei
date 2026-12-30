import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { letterPdf, moneyCell, plainTable } from '../../pdf.ts'
import type { Partner } from '../ledger/service.ts'
import type { InterestClaim, InterestInput } from './interest.ts'
import { head, paymentBox, receiver, sender } from './letters.ts'

const percent = (rate: number) => `${rate.toLocaleString('de-DE', { minimumFractionDigits: 2 })} %`

/** Zinsabrechnung: every invoice with its days, its rate and its interest, so that the customer can check it. */
export function interestPdf(db: Db, client: Client, claim: InterestClaim, i: InterestInput, number: string): Promise<Uint8Array> {
  const partner = db.one<Partner>('SELECT * FROM partners WHERE clientId = ? AND account = ?', [client.id, claim.account])!
  const right = (text: string): TableCell => ({ text, alignment: 'right' })
  const total = (label: string, amount: number, bold = false): TableCell[] => [{ text: label, alignment: 'right', bold }, moneyCell(amount, { bold })]
  const content: Content[] = [
    { text: 'Guten Tag,', margin: [0, 0, 0, 8] },
    { text: `${claim.lines.length === 1 ? 'die folgende Rechnung wurde' : 'die folgenden Rechnungen wurden'} nicht rechtzeitig bezahlt. Dafür berechnen wir Ihnen Verzugszinsen bis zum ${formatDate(i.until)} (§ 288 BGB).`, margin: [0, 0, 0, 8] },
    {
      table: {
        headerRows: 1, dontBreakRows: true, widths: ['*', 118, 28, 62, 46, 50],
        body: [
          head(['Rechnung'], ['Zeitraum'], ['Tage', true], ['Offen', true], ['Zinssatz', true], ['Zinsen', true]),
          ...claim.lines.flatMap((l) => l.steps.map((s, n): TableCell[] => [
            n === 0 ? { stack: [l.doc1 ?? '', { text: `fällig ${formatDate(l.dueDate)}`, style: 'muted' }], rowSpan: Math.min(2, l.steps.length) } : '',
            `${formatDate(s.from)} – ${formatDate(s.to)}`, right(String(s.days)), moneyCell(s.amount), right(percent(s.rate)), moneyCell(s.interest),
          ])),
        ],
      },
      layout: plainTable, margin: [0, 4, 0, 6],
    },
    {
      table: { widths: ['*', 72], body: [...(claim.flatFee ? [total('Verzugszinsen', claim.interest), total('Pauschale nach § 288 Abs. 5 BGB', claim.flatFee)] : []), total('Zu zahlen', claim.total, true)] },
      layout: { ...plainTable, hLineWidth: () => 0 }, margin: [0, 0, 0, 14], unbreakable: true,
    },
    paymentBox(client, claim.total, `${number} Kunde ${partner.customerNumber ?? partner.account}`, i.payUntil),
    { text: `Der Zinssatz liegt ${claim.consumer ? 'fünf' : 'neun'} Prozentpunkte über dem Basiszinssatz (§ 247 BGB), gerechnet nach Tagen. Verzugszinsen und Pauschale sind Schadensersatz, es fällt keine Umsatzsteuer an.`, style: 'muted', fontSize: 8, margin: [0, 0, 0, 12] },
    { stack: ['Mit freundlichen Grüßen', { text: client.name, margin: [0, 14, 0, 0] }], unbreakable: true },
  ]
  return letterPdf(db, { from: sender(client), to: receiver(partner), date: i.date, subject: `Zinsabrechnung ${number}`, facts: [['Nummer', number], ['Kunde', partner.customerNumber ?? partner.account], ['Zahlbar bis', formatDate(i.payUntil)]], content })
}
