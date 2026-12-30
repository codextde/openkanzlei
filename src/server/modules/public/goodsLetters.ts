import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { letterPdf, moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { type Books, requirePartner } from './base.ts'
import { grounds, listed, remedyBlock, signature } from './disclosureLetters.ts'
import { sender } from './dunning.ts'
import { lawFor, requireCase, ruleOf } from './enforcement.ts'
import { type Good, goodsOf, type Sale, saleKinds } from './goods.ts'
import { claimTable, p } from './seizureLetters.ts'

const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
const when = (s: Sale): string => `${formatDate(s.day)}${s.time ? `, ${s.time} Uhr` : ''}`
const facts = (rows: [string, string][]): Content => ({ layout: 'noBorders', margin: [0, 0, 0, 10], table: { widths: [130, '*'], body: rows.map(([label, text]) => [{ text: label, style: 'muted' }, text]) } })

/** Without a written order of the office nothing is sold. */
export function saleOrder(b: Books, s: Sale): Promise<Uint8Array> {
  const debtor = requirePartner(b, s.partnerId)
  const least = ruleOf(b)?.sale.least
  return reportPdf(b.db, b.client, { title: `Verwertungsanordnung ${s.nr}`, subtitle: `Kassenzeichen ${formatReference(s.reference)}`, content: [
    facts([['Schuldner', debtor.name], ['Art', saleKinds[s.kind]], ['Termin', when(s)], ['Ort', s.place], ['Durchführung', s.officer], ...(s.reason ? [['Begründung', s.reason] as [string, string]] : [])]),
    p('Diese gepfändeten Sachen sind zu verwerten:'),
    { fontSize: 9, margin: [0, 0, 0, 10], layout: plainTable, table: { headerRows: 1, dontBreakRows: true, widths: ['*', 'auto', 'auto', 'auto'], body: [[th('Sache'), th('Gepfändet am'), th('Gewöhnlicher Wert', true), th('Gold- oder Silberwert', true)], ...goodsOf(b, s.id).map((g): TableCell[] => [g.name, formatDate(g.seizedOn), moneyCell(g.value), g.metal ? moneyCell(g.metal) : ''])] } },
    claimTable(b, requireCase(b, s.reference, s.date)),
    p(`Die Sachen gehen nur gegen Zahlung heraus.${s.kind !== 'free' && least ? ` Ein Gebot unter ${least} Prozent des gewöhnlichen Werts darf keinen Zuschlag bekommen.` : ''} Gold- und Silbersachen gehen nicht unter ihrem Metallwert weg. Sobald der Erlös die Forderung und die Kosten deckt, wird nichts mehr verkauft.`),
    ...(ruleOf(b)?.clause ? [p(ruleOf(b)!.clause!)] : []),
    signature('Unterschrift und Dienstsiegel'), grounds(lawFor(b, 'sale')),
  ] })
}
/** For everybody: what, when and where. The debtor is not named. */
export const saleNotice = (b: Books, s: Sale): Promise<Uint8Array> =>
  reportPdf(b.db, b.client, { title: 'Öffentliche Versteigerung', outside: true, subtitle: `Bekanntmachung vom ${formatDate(s.date)}`, content: [
    p(s.kind === 'online' ? `Wir versteigern gepfändete Sachen im Internet auf ${s.place}. Die Versteigerung beginnt am ${when(s)}.` : `Wir versteigern gepfändete Sachen am ${when(s)}. Ort: ${s.place}.`),
    listed(goodsOf(b, s.id).map((g) => g.name)),
    p(s.kind === 'online' ? 'Es gelten die Regeln der Plattform.' : 'Wer den Zuschlag bekommt, zahlt sofort und nimmt die Sache mit.'),
    p('Eine Gewährleistung für Mängel gibt es nicht. Der Termin entfällt, wenn die Forderung vorher bezahlt wird.'), grounds(lawFor(b, 'sale')),
  ] })

export function statementLetter(b: Books, s: Sale, sold: Good[], kept: Good[], surplusTo: number | null): Promise<Uint8Array> {
  const left = requireCase(b, s.reference, s.doneOn!).sums.total
  const cost = s.fee + s.expense
  return letterPdf(b.db, { from: sender(b), to: requirePartner(b, s.partnerId), date: s.doneOn!, subject: 'Abrechnung über verkaufte Pfandsachen', facts: [['Verwertung', String(s.nr)], ['Kassenzeichen', formatReference(s.reference)]], content: [
    p('Guten Tag,'),
    p(sold.length ? `wir haben am ${formatDate(s.doneOn!)} diese gepfändeten Sachen verkauft (${saleKinds[s.kind]}):` : `die Verwertung am ${formatDate(s.doneOn!)} hat keinen Käufer gebracht (${saleKinds[s.kind]}).`),
    ...(sold.length ? [{ fontSize: 9, margin: [0, 0, 0, 10], layout: plainTable, table: { headerRows: 1, dontBreakRows: true, widths: ['*', 'auto'], body: [
      [th('Sache'), th('Erlös', true)], ...sold.map((g): TableCell[] => [g.name, moneyCell(g.price!)]), [{ text: 'Erlös zusammen', bold: true }, moneyCell(s.proceeds, { bold: true })],
      // What was owed before follows from what is left now.
      ['Forderung und Kosten vor dem Verkauf', moneyCell(-(left + s.proceeds - s.surplus - cost))], ...(cost ? [['Gebühr und Auslagen der Verwertung', moneyCell(-cost)] as TableCell[]] : []),
      [{ text: left ? 'Noch offen' : 'Überschuss', bold: true }, moneyCell(left || s.surplus, { bold: true })],
    ] } } as Content] : []),
    p(left ? `Offen sind danach noch ${formatEuro(left)}. Bitte zahlen Sie diesen Betrag${b.client.iban ? ` auf das Konto ${b.client.iban}` : ''}.` : 'Die Forderung ist damit bezahlt.'),
    ...(s.surplus ? [p(surplusTo && surplusTo !== s.partnerId ? `Den Überschuss zahlen wir an ${requirePartner(b, surplusTo).name}, weil die Sachen auch dort gepfändet waren oder der Betrag zu hinterlegen ist.` : 'Den Überschuss überweisen wir Ihnen. Fehlt uns Ihre Bankverbindung, nennen Sie sie uns bitte.')] : []),
    ...(kept.length ? [p(`${left ? 'Weiter gepfändet sind' : 'Nicht mehr gepfändet sind'}: ${kept.map((g) => g.name).join(', ')}.${left ? '' : kept.some((g) => g.taken) ? ' Was bei uns steht, können Sie abholen.' : ' Das Pfandsiegel dürfen Sie entfernen.'}`)] : []),
    ...remedyBlock(b), grounds(lawFor(b, 'sale'), cost ? (ruleOf(b)?.sale.feeLaw ?? '') : ''),
  ] })
}
export const releaseLetter = (b: Books, goods: Good[], date: string, reason: string): Promise<Uint8Array> =>
  letterPdf(b.db, { from: sender(b), to: requirePartner(b, goods[0]!.partnerId), date, subject: 'Freigabe gepfändeter Sachen', facts: [['Kassenzeichen', formatReference(goods[0]!.reference)]], content: [
    p('Guten Tag,'), p('diese Sachen sind nicht mehr gepfändet:'), listed(goods.map((g) => `${g.name}, gepfändet am ${formatDate(g.seizedOn)}`)), p(`Grund: ${reason}`),
    ...(goods.some((g) => !g.taken) ? [p('Das Pfandsiegel an Sachen, die bei Ihnen stehen, dürfen Sie jetzt entfernen.')] : []),
    ...(goods.some((g) => g.taken) ? [p('Was wir mitgenommen haben, können Sie bei uns abholen. Bitte vereinbaren Sie dafür einen Termin.')] : []),
    grounds(lawFor(b, 'lift')),
  ] })
