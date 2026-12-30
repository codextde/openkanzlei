import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { letterPdf, moneyCell, plainTable } from '../../pdf.ts'
import { type Books, named, requirePartner } from './base.ts'
import { grounds, remedyBlock, signature } from './disclosureLetters.ts'
import { sender } from './dunning.ts'
import { lawFor, requireCase, ruleOf } from './enforcement.ts'
import type { Mortgage } from './mortgages.ts'
import { claimTable, p } from './seizureLetters.ts'

const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
const plotTable = (m: Mortgage): Content => ({ fontSize: 9, margin: [0, 0, 0, 10], layout: plainTable, table: { headerRows: 1, dontBreakRows: true, widths: ['*', 'auto', 'auto', '*', 'auto'], body: [
  [th('Grundbuch von'), th('Blatt'), th('Nr. im Bestandsverzeichnis'), th('Flurstück'), th('Betrag', true)], ...m.plots.map((x): TableCell[] => [x.register, x.sheet, x.number, x.parcel, moneyCell(x.amount)]),
] } })
const address = (x: { street: string | null; zip: string | null; city: string | null }): string => [x.street, [x.zip, x.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')

/** Request under § 38 GBO: signed and sealed, it stands in for the deed. */
export function mortgageRequest(b: Books, m: Mortgage): Promise<Uint8Array> {
  const debtor = requirePartner(b, m.partnerId)
  const rule = ruleOf(b)
  return letterPdf(b.db, { from: sender(b), to: m.office, date: m.date, subject: 'Ersuchen um Eintragung einer Sicherungshypothek', facts: [['Ersuchen', String(m.nr)], ['Kassenzeichen', formatReference(m.reference)]], content: [
    p('Guten Tag,'),
    p([{ text: `wir bitten Sie, für ${named(b.client.name, 'die')} eine Zwangssicherungshypothek über ${formatEuro(m.amount)} einzutragen`, bold: true }, m.burden ? ', und zwar unter der aufschiebenden Bedingung, dass das Vorrecht der öffentlichen Last nach § 10 Abs. 1 Nr. 3 des Zwangsversteigerungsgesetzes wegfällt.' : '.'] as unknown as Content),
    plotTable(m),
    p(`Eigentümer und Schuldner: ${debtor.name}${address(debtor) ? `, ${address(debtor)}` : ''}.`),
    { text: 'Die Forderung', style: 'h2' },
    { fontSize: 9, margin: [0, 0, 0, 10], layout: plainTable, table: { headerRows: 1, dontBreakRows: true, widths: ['*', 'auto', 'auto', 'auto'], body: [[th('Grund'), th('Bescheid vom'), th('Fällig am'), th('Betrag', true)], ...m.claims.map((x): TableCell[] => [x.text, x.notice ? formatDate(x.notice) : '', formatDate(x.due), moneyCell(x.amount)]), [{ text: 'Zusammen', bold: true }, '', '', moneyCell(m.amount, { bold: true })]] } },
    p('Wir bestätigen, dass die gesetzlichen Voraussetzungen der Vollstreckung vorliegen.'),
    ...(m.plots.length > 1 ? [p('Die Forderung ist auf die Grundstücke so verteilt, wie es die Tabelle zeigt.')] : []),
    ...(rule?.clause ? [p(rule.clause)] : []),
    p('Bitte teilen Sie uns die Eintragung mit.'), signature('Unterschrift und Dienstsiegel'), grounds(lawFor(b, 'land'), '§§ 29 Abs. 3 und 38 der Grundbuchordnung'),
  ] })
}
export function mortgageCopy(b: Books, m: Mortgage): Promise<Uint8Array> {
  const c = requireCase(b, m.reference, m.date)
  const { fee, feeLaw } = ruleOf(b)?.land ?? { fee: null, feeLaw: '' }
  return letterPdf(b.db, { from: sender(b), to: requirePartner(b, m.partnerId), date: m.date, subject: 'Sicherungshypothek auf Ihrem Grundstück', facts: [['Ersuchen', String(m.nr)], ['Kassenzeichen', formatReference(m.reference)]], content: [
    p('Guten Tag,'), p(`Sie haben diese Beträge trotz Mahnung nicht gezahlt.${c.office ? ` Wir vollstrecken sie auf Ersuchen von ${c.office}.` : ''}`), claimTable(b, c),
    p(`Deshalb haben wir ${m.office.name} heute gebeten, dafür eine Sicherungshypothek über ${formatEuro(m.amount)} einzutragen:`), plotTable(m),
    p('Die Hypothek sichert die Forderung. Sie bleibt eingetragen, auch wenn das Grundstück verkauft wird. Bleibt die Forderung offen, können wir das Grundstück zwangsweise versteigern lassen.'),
    p(`Zahlen Sie alles, bekommen Sie von uns die Bewilligung, die Hypothek zu löschen.${m.fee ? ` Für das Ersuchen entsteht eine Gebühr von ${formatEuro(m.fee)}${fee && feeLaw ? ` (${feeLaw})` : ''}.` : ''} Die Kosten des Grundbuchamts tragen Sie.`, 14),
    ...remedyBlock(b), grounds(lawFor(b, 'land')),
  ] })
}
export const clearLetter = (b: Books, m: Mortgage): Promise<Uint8Array> =>
  letterPdf(b.db, { from: sender(b), to: requirePartner(b, m.partnerId), date: m.clearedOn!, subject: 'Löschungsbewilligung', facts: [['Ersuchen', String(m.nr)], ['Kassenzeichen', formatReference(m.reference)]], content: [
    p('Guten Tag,'), p('die Forderung ist bezahlt. Mit diesem Schreiben können Sie die Hypothek löschen lassen. Reichen Sie es im Original beim Grundbuchamt ein und beantragen Sie dort die Löschung.'),
    { text: 'Bewilligung', style: 'h2' },
    p(`Wir bewilligen, dass die für ${named(b.client.name, 'die')} in Abteilung III unter ${m.entry} am ${formatDate(m.enteredOn!)} eingetragene Sicherungshypothek über ${formatEuro(m.amount)} gelöscht wird.`),
    plotTable(m), signature('Unterschrift und Dienstsiegel'), grounds('§§ 19 und 29 Abs. 3 der Grundbuchordnung'),
  ] })
