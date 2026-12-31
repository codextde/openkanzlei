import type { Content, TableCell } from 'pdfmake/interfaces'
import { z } from 'zod'
import { formatDate, year } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { type SalesVat, salesVat, taxed } from '../../../core/public/vat.ts'
import { AppError, zCents, zDate } from '../../module.ts'
import { letterPdf, moneyCell, plainTable } from '../../pdf.ts'
import { saveDocument } from '../files/service.ts'
import { type Books, named, requirePartner, stored } from './base.ts'
import { sender } from './dunning.ts'
import type { Notice } from './levyRuns.ts'

/** Own text of the municipality, or the one of the state, with the address filled in. */
export function remedyText(b: Books): string {
  const text = b.config.remedy || b.profile.remedy.text
  if (!text) throw new AppError(`Für ${b.profile.name} liefert das Programm keine Rechtsbehelfsbelehrung mit. Bitte tragen Sie Ihren geprüften Text unter Gemeinde, Einstellungen ein.`, 'remedy')
  const place = [b.client.street, [b.client.zip, b.client.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  return text.replaceAll('{{gemeinde}}', named(b.config.office || b.client.name, 'die')).replaceAll('{{anschrift}}', place || 'Anschrift siehe oben')
}

export const zLine = z.object({
  levy: z.string(), label: z.string(), detail: z.string(), before: zCents, amount: zCents, dues: z.array(z.object({ date: zDate, amount: zCents })), law: z.string().nullable(), vat: z.enum(Object.keys(salesVat) as [SalesVat]).nullish(),
})
type Line = z.output<typeof zLine>
const titles = { annual: 'Bescheid über Abgaben', change: 'Änderungsbescheid über Abgaben', final: 'Gewerbesteuerbescheid' }
const heading = (n: Notice, lines: Line[]) => {
  if (n.kind !== 'annual') return `${titles[n.kind]} ${n.year}`
  const kinds = new Set(lines.map((l) => l.levy.split(/[.:]/)[0]))
  if (kinds.size === 1) return `${{ grundsteuer: 'Grundsteuerbescheid', gewerbesteuer: 'Bescheid über Gewerbesteuer-Vorauszahlungen', hundesteuer: 'Hundesteuerbescheid' }[[...kinds][0]!] ?? 'Gebührenbescheid'} ${n.year}`
  return `Bescheid über Grundbesitzabgaben ${n.year}`
}

/** Net amount and tax of charges that carry VAT, so that the notice serves as an invoice (§ 14 Abs. 4 UStG). */
function vatText(b: Books, lines: Line[]): string {
  const sums = new Map<SalesVat, number>()
  for (const l of lines) if (l.vat) sums.set(l.vat, (sums.get(l.vat) ?? 0) + l.amount - l.before)
  const parts = [...sums].map(([code, amount]) => {
    const { cost, tax } = taxed(code, amount)
    return code === 'SF' ? `${formatEuro(amount)} sind steuerfrei (§ 4 UStG)` : `${formatEuro(tax)} Umsatzsteuer (${salesVat[code]}) auf ${formatEuro(cost)}`
  })
  return parts.length ? `Darin enthalten: ${parts.join('; ')}.${b.client.taxNumber ? ` Steuernummer ${b.client.taxNumber}.` : ''}` : ''
}

/** Notice as a letter. Made once and kept: a second copy is the same file. */
export async function noticeFile(b: Books, id: number): Promise<number> {
  const n = b.db.one<Notice>('SELECT * FROM publicNotices WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!n) throw new AppError('Diesen Bescheid gibt es nicht.', undefined, 404)
  if (n.documentId) return n.documentId
  const { lines, remedy } = stored(z.object({ lines: z.array(zLine), remedy: z.string() }), n.lines, { lines: [], remedy: '' })
  if (!lines.length) throw new AppError('Die Angaben zu diesem Bescheid fehlen oder sind beschädigt. Er lässt sich nicht drucken.')
  const partner = requirePartner(b, n.partnerId)
  const changed = lines.some((l) => l.before)
  const dues = new Map<string, number>()
  for (const l of lines) for (const d of l.dues) dues.set(d.date, (dues.get(d.date) ?? 0) + d.amount)
  const days = [...dues].filter(([, amount]) => amount).sort(([x], [y]) => x.localeCompare(y))
  const pay = days.filter(([, amount]) => amount > 0)
  const back = days.filter(([, amount]) => amount < 0).reduce((s, [, amount]) => s - amount, 0)
  const head = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
  const laws = [...new Set([...lines.map((l) => b.profile.noticeLaws[l.levy.split(/[.:]/)[0]!]), ...lines.map((l) => l.law)].filter(Boolean))]
  const next = lines.some((l) => l.levy.startsWith('grundsteuer'))
  const vat = vatText(b, lines)
  const content: Content = [
    { text: `Für das Jahr ${n.year} setzen wir fest:`, margin: [0, 0, 0, 8] },
    {
      table: {
        headerRows: 1, dontBreakRows: true, widths: ['*', ...(changed ? ['auto', 'auto', 'auto'] : ['auto'])],
        body: [
          [head('Abgabe'), ...(changed ? [head('Bisher', true), head('Neu', true), head('Unterschied', true)] : [head('Betrag', true)])],
          ...lines.map((l) => [{ stack: [{ text: l.label }, { text: l.detail, style: 'muted', fontSize: 7.5 }] }, ...(changed ? [moneyCell(l.before), moneyCell(l.amount), moneyCell(l.amount - l.before)] : [moneyCell(l.amount)])]),
          [{ text: 'Summe', bold: true }, ...(changed ? [moneyCell(lines.reduce((s, l) => s + l.before, 0), { bold: true }), moneyCell(lines.reduce((s, l) => s + l.amount, 0), { bold: true }), moneyCell(n.total, { bold: true })] : [moneyCell(n.total, { bold: true })])],
        ],
      }, layout: plainTable, margin: [0, 0, 0, vat ? 4 : 10],
    },
    ...(vat ? [{ text: vat, fontSize: 8, margin: [0, 0, 0, 10] as [number, number, number, number] }] : []),
    ...(pay.length ? [
      { text: changed ? 'Dadurch ändern sich Ihre Zahlungen' : 'Bitte zahlen Sie', style: 'h2' },
      { table: { widths: ['auto', 'auto'], body: pay.map(([date, amount]) => [`bis zum ${formatDate(date)}`, moneyCell(amount)]) }, layout: plainTable, margin: [0, 0, 0, 8] as [number, number, number, number] },
      { text: partner.mandateRef && partner.iban ? `Wir buchen die Beträge an diesen Tagen von Ihrem Konto ${partner.iban.slice(0, 4)} … ${partner.iban.slice(-4)} ab, Mandat ${partner.mandateRef}.` : `Bitte überweisen Sie${b.client.iban ? ` auf das Konto ${b.client.iban}` : ''} und geben Sie das Kassenzeichen ${formatReference(n.reference)} an.`, margin: [0, 0, 0, 8] as [number, number, number, number] },
    ] : []),
    ...(back ? [{ text: `Ihr Guthaben von ${formatEuro(back)} rechnen wir mit offenen Beträgen auf. Was übrig bleibt, zahlen wir aus.`, margin: [0, 0, 0, 8] as [number, number, number, number] }] : []),
    ...(next && n.kind === 'annual' ? [{ text: `Bis Sie einen neuen Bescheid bekommen, zahlen Sie die Grundsteuer auch in den Folgejahren zu denselben Terminen weiter (§ 29 des Grundsteuergesetzes).`, margin: [0, 0, 0, 8] as [number, number, number, number] }] : []),
    ...(laws.length ? [{ text: `Rechtsgrundlagen: ${laws.join('; ')}.`, fontSize: 8, color: '#62646b', margin: [0, 0, 0, 6] as [number, number, number, number] }] : []),
    { unbreakable: true, stack: [{ text: b.profile.remedy.title, style: 'h2' }, { text: remedy }, { text: `Dieser Bescheid ist maschinell erstellt und ohne Unterschrift gültig.`, fontSize: 8, color: '#62646b', margin: [0, 8, 0, 0] as [number, number, number, number] }] },
  ]
  const title = heading(n, lines)
  const bytes = await letterPdf(b.db, { from: sender(b), to: partner, date: n.date, subject: title, facts: [['Kassenzeichen', formatReference(n.reference)], ['Bescheid', n.nr]], content })
  return b.db.tx(() => {
    const now = b.db.value<number>('SELECT documentId FROM publicNotices WHERE id = ?', [id])
    if (now) return now
    const documentId = saveDocument(b.db, { clientId: b.clientId, name: `${title} ${n.reference}.pdf`.replaceAll('/', '-'), mime: 'application/pdf', bytes, kind: 'assessment', status: 'filed', title: `${title}, ${partner.name}`, number: n.nr, date: n.date, partnerId: n.partnerId, amount: n.total, source: 'public', userId: b.userId, data: { year: year(n.date) } })
    b.db.update('publicNotices', id, { documentId })
    return documentId
  })
}
