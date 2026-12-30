import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate } from '../../../../core/dates.ts'
import { amountInWords, donationKinds, type GoodsOrigin, goodsOrigins, type Notice, noticeText, receiptTexts, useText } from '../../../../core/industry/nonprofit/receipts.ts'
import { formatEuro, sum } from '../../../../core/money.ts'
import type { Client } from '../../../module.ts'
import { ink, moneyCell, plainTable, renderPdf } from '../../../pdf.ts'
import { isFoundation } from './settings.ts'
import type { Donation } from './donations.ts'

export interface ReceiptInput {
  nr: string
  date: string
  client: Pick<Client, 'name' | 'street' | 'zip' | 'city' | 'legalForm'>
  gifts: Donation[]
  notice: Notice
  feesDeductible: boolean
  unsigned: boolean
  signer: string | null
}
const lined = { hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => ink.line, vLineColor: () => ink.line, paddingLeft: () => 6, paddingRight: () => 6, paddingTop: () => 4, paddingBottom: () => 5 }
const label = (text: string): Content => ({ text, fontSize: 7.5, color: ink.muted, margin: [0, 0, 0, 2] })
/** Drawn, because the font has no box characters. */
const tick = (text: string, on: boolean): Content => ({
  columns: [{ width: 13, canvas: [{ type: 'rect', x: 0, y: 1, w: 8, h: 8, lineWidth: 0.7, lineColor: ink.text }, ...(on ? [{ type: 'line' as const, x1: 1.5, y1: 2.5, x2: 6.5, y2: 7.5, lineWidth: 1 }, { type: 'line' as const, x1: 6.5, y1: 2.5, x2: 1.5, y2: 7.5, lineWidth: 1 }] : [])] }, { width: '*', text }],
  margin: [0, 0, 0, 4],
})
const para = (text: string, extra: object = {}): Content => ({ text, margin: [0, 0, 0, 7], ...extra })

/** Confirmation of a gift in the wording and order of the official templates (BMF 7.11.2013, BStBl I S. 1333). */
export function receiptPdf(i: ReceiptInput): Promise<Uint8Array> {
  const first = i.gifts[0]!
  const goods = first.kind === 'goods'
  const collective = i.gifts.length > 1
  const total = sum(i.gifts.map((g) => g.amount))
  const foundation = isFoundation(i.client)
  const waiver = i.gifts.some((g) => g.kind === 'waiver')
  const address = (p: { street: string | null; zip: string | null; city: string | null }) => [p.street, [p.zip, p.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  const period = collective ? `${formatDate(i.gifts[0]!.date)} bis ${formatDate(i.gifts.at(-1)!.date)}` : formatDate(first.date)
  const title = goods ? 'Bestätigung über Sachzuwendungen' : `${collective ? 'Sammelbestätigung' : 'Bestätigung'} über Geldzuwendungen${foundation ? '' : '/Mitgliedsbeitrag'}`

  const body: Content[] = [
    { table: { widths: ['*'], body: [[{ stack: [label('Aussteller (Bezeichnung und Anschrift der steuerbegünstigten Einrichtung)'), { text: i.client.name, bold: true, fontSize: 10 }, address(i.client)] }]] }, layout: lined, margin: [0, 0, 0, 12] },
    { text: title, bold: true, fontSize: 13 },
    para(foundation ? receiptTexts.foundation : receiptTexts.club, { margin: [0, 2, 0, 9] }),
    {
      table: {
        widths: ['*', '*', 'auto'],
        body: [
          [{ stack: [label('Name und Anschrift des Zuwendenden'), { text: first.donor, bold: true }, address(first)], colSpan: 3 }, {}, {}],
          [
            { stack: [label(`${goods ? 'Wert' : collective ? 'Gesamtbetrag' : 'Betrag'} der Zuwendung - in Ziffern -`), { text: formatEuro(total), bold: true }] },
            { stack: [label('- in Buchstaben -'), amountInWords(total)] },
            { stack: [label(collective ? 'Zeitraum der Sammelbestätigung' : 'Tag der Zuwendung'), period] },
          ],
          ...(goods ? [[{ stack: [label('Genaue Bezeichnung der Sachzuwendung mit Alter, Zustand, Kaufpreis usw.'), first.goods ?? ''], colSpan: 3 }, {}, {}] as TableCell[]] : []),
        ],
      },
      layout: lined, margin: [0, 0, 0, 9],
    },
  ]
  if (goods) {
    body.push(...(Object.keys(goodsOrigins) as GoodsOrigin[]).filter((o) => o === first.origin).map((o) => tick(receiptTexts.goods[o], true)))
    if (first.proof) body.push(tick(receiptTexts.goodsProof, true))
  } else if (collective) body.push(para(waiver ? receiptTexts.collectiveWaiver : 'Es handelt sich nicht um den Verzicht auf Erstattung von Aufwendungen.'))
  else body.push({ columns: [{ width: 'auto', text: 'Es handelt sich um den Verzicht auf Erstattung von Aufwendungen' }, { width: 45, margin: [14, 0, 0, 0], ...(tick('Ja', waiver) as object) }, { width: 60, margin: [14, 0, 0, 0], ...(tick('Nein', !waiver) as object) }], columnGap: 12, margin: [0, 0, 0, 6] } as Content)
  body.push({ text: '', margin: [0, 2, 0, 0] }, tick(noticeText(i.notice), true), para(useText(i.notice), { margin: [0, 5, 0, 7] }))
  if (foundation && !goods) body.push(para(first.toAssets ? receiptTexts.toAssets : receiptTexts.notConsumed))
  if (!foundation && !goods && !i.feesDeductible) body.push(para(receiptTexts.notAFee))
  if (collective) body.push(para(receiptTexts.collectiveOnce))
  body.push(
    i.unsigned
      ? { text: `${i.client.city ?? ''}, ${formatDate(i.date)}\nDiese Bestätigung wurde maschinell erstellt und ist ohne Unterschrift gültig.${i.signer ? ` Verantwortlich: ${i.signer}.` : ''}`, margin: [0, 16, 0, 12] }
      : { stack: [{ text: `${i.client.city ?? ''}, ${formatDate(i.date)}`, margin: [0, 26, 0, 2] }, { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 300, y2: 0, lineWidth: 0.6, lineColor: ink.muted }] }, label('(Ort, Datum und Unterschrift des Zuwendungsempfängers)')], margin: [0, 0, 0, 12] },
    { stack: [{ text: 'Hinweis:', bold: true }, { text: receiptTexts.liability, margin: [0, 0, 0, 4] }, receiptTexts.age], fontSize: 7.5, color: ink.muted },
  )
  if (collective)
    body.push({ text: `Anlage zur Sammelbestätigung vom ${formatDate(i.date)}`, bold: true, fontSize: 12, pageBreak: 'before' }, para(`${first.donor}, Zeitraum ${period}`, { margin: [0, 2, 0, 8] }), {
      table: {
        headerRows: 1, widths: ['auto', '*', '*', 'auto'],
        body: [
          ['Datum der Zuwendung', 'Art der Zuwendung', 'Verzicht auf die Erstattung von Aufwendungen', 'Betrag'].map((text, n): TableCell => ({ text, style: 'th', alignment: n === 3 ? 'right' : 'left' })),
          ...i.gifts.map((g): TableCell[] => [formatDate(g.date), g.kind === 'fee' ? donationKinds.fee : 'Geldzuwendung', g.kind === 'waiver' ? 'ja' : 'nein', moneyCell(g.amount)]),
          [{ text: 'Gesamtsumme', bold: true, colSpan: 3 }, {}, {}, moneyCell(total, { bold: true })],
        ],
      },
      layout: plainTable,
    })
  return renderPdf({ pageMargins: [62, 48, 50, 44], info: { title: `${title} ${i.nr}` }, footer: () => ({ text: `Nr. ${i.nr}`, fontSize: 7, color: ink.muted, margin: [62, 12, 50, 0] }), content: body })
}
