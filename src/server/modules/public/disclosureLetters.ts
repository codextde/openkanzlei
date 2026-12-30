import type { Content } from 'pdfmake/interfaces'
import { addMonths, formatDate } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { disclosureResults, payDays } from '../../../core/public/measures.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { letterPdf, reportPdf } from '../../pdf.ts'
import { type Books, named, requirePartner } from './base.ts'
import { type Disclosure, disclosureRule } from './disclosures.ts'
import { sender } from './dunning.ts'
import { lawFor, requireCase, ruleOf } from './enforcement.ts'
import { claimTable, p } from './seizureLetters.ts'

export const listed = (list: string[]): Content => ({ ul: list, margin: [0, 0, 0, 8] })
export const grounds = (...laws: string[]): Content => ({ text: laws.some(Boolean) ? `Rechtsgrundlagen: ${[...new Set(laws.filter(Boolean))].join('; ')}` : '', fontSize: 7.5, color: '#62646b' })
export const remedyBlock = (b: Books): Content[] => (b.config.enforcementRemedy ? [{ text: 'Rechtsbehelfsbelehrung', style: 'h2' }, p(b.config.enforcementRemedy, 14)] : [])
export const signature = (text: string): Content => ({ stack: [{ canvas: [{ type: 'line', x1: 0, y1: 0, x2: 220, y2: 0, lineWidth: 0.5 }] }, { text, fontSize: 7.5, color: '#62646b' }], margin: [0, 34, 0, 10] })

/** Two weeks to pay, and the appointment in case nothing comes: with what to bring and what follows if nobody appears (§ 284 Abs. 6 AO). */
export function summonsLetter(b: Books, d: Disclosure): Promise<Uint8Array> {
  const c = requireCase(b, d.reference, d.date)
  const rule = disclosureRule(b)
  return letterPdf(b.db, { from: sender(b), to: requirePartner(b, d.partnerId), date: d.date, subject: 'Zahlungsaufforderung und Ladung zur Vermögensauskunft', facts: [['Kassenzeichen', formatReference(d.reference)], ['Zustellung', 'förmlich, an Sie selbst']], content: [
    p('Guten Tag,'),
    p(`Sie haben diese Beträge trotz Mahnung nicht gezahlt.${c.office ? ` Wir vollstrecken sie auf Ersuchen von ${c.office}.` : ''}`),
    claimTable(b, c),
    p([{ text: `Bitte zahlen Sie ${formatEuro(c.sums.total)} innerhalb von ${payDays === 14 ? 'zwei Wochen' : `${payDays} Tagen`} nach der Zustellung dieses Schreibens`, bold: true }, `${b.client.iban ? `, Konto ${b.client.iban}` : ''}, Kassenzeichen ${formatReference(d.reference)}. Dann entfällt der Termin.`] as unknown as Content),
    { text: 'Ihr Termin, wenn Sie nicht zahlen', style: 'h2' },
    p([{ text: `${formatDate(d.day!)}, ${d.time} Uhr, ${d.place}`, bold: true }] as unknown as Content),
    p('Sie müssen uns dort Auskunft über Ihr Vermögen geben und an Eides statt versichern, dass Ihre Angaben richtig und vollständig sind. Falsche oder unvollständige Angaben sind strafbar.'),
    ...(d.again ? [p(`Eine neue Auskunft ist nötig, weil sich Ihre Verhältnisse wesentlich geändert haben: ${d.again}`)] : []),
    { text: 'Was Sie angeben und mitbringen', style: 'h2' },
    listed([
      'Ihren Ausweis, Geburtsnamen, Geburtsdatum und Geburtsort. Firmen und Vereine: Name, Sitz und Registernummer',
      'Alles, was Ihnen gehört: Konten, Bargeld, Lohn und andere Einkünfte, Versicherungen, Fahrzeuge, Grundstücke, Forderungen gegen andere mit den Belegen',
      'Was Sie in den letzten zwei Jahren an nahestehende Personen verkauft haben',
      'Was Sie in den letzten vier Jahren verschenkt haben, ohne übliche kleine Geschenke',
    ]),
    { text: 'Was passiert, wenn Sie nicht kommen', style: 'h2' },
    p('Bleiben Sie ohne ausreichende Entschuldigung weg oder verweigern Sie die Auskunft ohne Grund, kann das Amtsgericht auf unseren Antrag Haft anordnen, um die Auskunft zu erzwingen. Außerdem können wir anordnen, dass Sie in das Schuldnerverzeichnis eingetragen werden. Das ist auch möglich, wenn Ihr Vermögen nicht reicht oder Sie nicht innerhalb eines Monats nach der Auskunft alles zahlen. Das Schuldnerverzeichnis können zum Beispiel Banken und Vermieter einsehen.'),
    p('Haben Sie in den letzten zwei Jahren schon eine Vermögensauskunft abgegeben, sagen Sie uns bitte gleich, wann und bei welcher Stelle.'),
    ...(d.fee ? [p(`Mit der Zustellung dieser Ladung entsteht eine Gebühr von ${formatEuro(d.fee)}${rule.feeLaw ? ` (${rule.feeLaw})` : ''}. Bitte zahlen Sie sie mit.`, 14)] : []),
    ...remedyBlock(b), grounds(lawFor(b, 'disclose'), d.fee ? rule.feeLaw : ''),
  ] })
}

/** Order to the bailiff of the court, where the law of the state lets us or makes us use him. */
export function bailiffLetter(b: Books, d: Disclosure): Promise<Uint8Array> {
  const c = requireCase(b, d.reference, d.date)
  const debtor = requirePartner(b, d.partnerId)
  const rule = ruleOf(b)
  return letterPdf(b.db, { from: sender(b), to: { ...d.office!, name: d.office!.name }, date: d.date, subject: 'Vollstreckungsersuchen: Abnahme der Vermögensauskunft', facts: [['Kassenzeichen', formatReference(d.reference)], ['Auftrag', String(d.nr)]], content: [
    p('Guten Tag,'),
    p(`wir bitten Sie, ${debtor.name}, ${[debtor.street, [debtor.zip, debtor.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')}, zur Zahlung aufzufordern und, wenn nicht gezahlt wird, die Vermögensauskunft nach § 802c der Zivilprozessordnung abzunehmen.`),
    claimTable(b, c),
    p('Die Bescheide sind unanfechtbar oder sofort vollziehbar. Die Person ist gemahnt worden, die Mahnfrist ist abgelaufen.'),
    p(`Beim zentralen Vollstreckungsgericht haben wir am ${formatDate(d.checkedOn!)} nach einem Vermögensverzeichnis gefragt. ${d.again ? `Eine neue Auskunft ist nötig: ${d.again}` : 'Eines aus den letzten zwei Jahren liegt nicht vor.'}`),
    p('Bitte übersenden Sie uns einen Ausdruck des Vermögensverzeichnisses und Ihre Kostenrechnung. Bleibt die Person weg oder verweigert sie die Auskunft, teilen Sie uns das bitte mit.'),
    ...(rule?.clause ? [p(rule.clause)] : []),
    signature('Unterschrift und Dienstsiegel'), grounds(rule?.disclosure.officer ?? '', lawFor(b, 'disclose')),
  ] })
}

export function recordPdf(b: Books, d: Disclosure): Promise<Uint8Array> {
  const debtor = requirePartner(b, d.partnerId)
  const rows: [string, string][] = [['Termin', `${formatDate(d.day!)}, ${d.time} Uhr, ${d.place}`], ['Schuldner', debtor.name], ['Anschrift', [debtor.street, [debtor.zip, debtor.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')], ['Ladung zugestellt am', formatDate(d.servedOn!)], ['Gegenstand', `Vollstreckung von ${formatEuro(d.amount)}`], ['Ergebnis', disclosureResults[d.result!]]]
  return reportPdf(b.db, b.client, { title: 'Niederschrift zur Vermögensauskunft', subtitle: `Nummer ${d.nr}, Kassenzeichen ${formatReference(d.reference)}`, content: [
    { layout: 'noBorders', margin: [0, 0, 0, 10], table: { widths: [130, '*'], body: rows.map(([label, text]) => [{ text: label, style: 'muted' }, text]) } },
    ...(d.result === 'given' ? [
      { text: 'Belehrung', style: 'h2' }, p('Die Person wurde über die Bedeutung der eidesstattlichen Versicherung und die strafrechtlichen Folgen falscher oder unvollständiger Angaben belehrt.'),
      { text: 'Angaben zum Vermögen', style: 'h2' }, p(d.assets!),
      { text: 'Versicherung', style: 'h2' }, p('Die Angaben wurden vorgelesen oder am Bildschirm gezeigt. Die Person versichert an Eides statt, dass sie sie nach bestem Wissen und Gewissen richtig und vollständig gemacht hat.'),
      signature(debtor.name),
      p('Das Vermögensverzeichnis im amtlichen Format hinterlegt die Vollstreckungsbehörde beim zentralen Vollstreckungsgericht.'),
    ] as Content[] : [{ text: 'Verlauf', style: 'h2' }, p(d.assets || (d.result === 'absent' ? 'Die Person ist zum Termin nicht erschienen. Eine Entschuldigung liegt nicht vor.' : 'Die Person hat die Auskunft verweigert, ohne einen Grund zu nennen.'))] as Content[]),
    signature('Unterschrift der Vollstreckungsbehörde'), grounds(lawFor(b, 'disclose')),
  ] })
}

const why: Record<NonNullable<Disclosure['entryReason']>, (d: Disclosure) => string> = {
  absent: (d) => (d.result === 'absent' ? `Sie sind zum Termin am ${formatDate(d.day ?? d.heldOn!)} ohne ausreichende Entschuldigung nicht gekommen.` : `Sie haben die Vermögensauskunft am ${formatDate(d.heldOn!)} ohne Grund verweigert.`),
  hopeless: (d) => `Nach Ihrer Vermögensauskunft vom ${formatDate(d.heldOn!)} reicht Ihr Vermögen offensichtlich nicht, um die Forderung vollständig zu bezahlen.`,
  unpaid: (d) => `Sie haben die Forderung nicht innerhalb eines Monats nach der Vermögensauskunft vom ${formatDate(d.heldOn!)} vollständig bezahlt, also nicht bis zum ${formatDate(addMonths(d.heldOn!, 1))}.`,
}
export function entryLetter(b: Books, d: Disclosure): Promise<Uint8Array> {
  const c = requireCase(b, d.reference, d.entryOn!)
  const debtor = requirePartner(b, d.partnerId)
  const wait = disclosureRule(b).enter === 'month' ? 'einen Monat' : 'zwei Wochen'
  return letterPdf(b.db, { from: sender(b), to: debtor, date: d.entryOn!, subject: 'Eintragung in das Schuldnerverzeichnis', facts: [['Kassenzeichen', formatReference(d.reference)], ['Zustellung', 'förmlich']], content: [
    p('Guten Tag,'),
    p([{ text: `wir ordnen an, dass ${debtor.name} in das Schuldnerverzeichnis eingetragen wird.`, bold: true }] as unknown as Content),
    { text: 'Warum', style: 'h2' }, p(`Sie schulden ${named(b.client.name, 'der')} noch ${formatEuro(c.sums.total)}. ${why[d.entryReason!](d)}`),
    claimTable(b, c),
    { text: 'Was jetzt geschieht', style: 'h2' },
    p(`Wir schicken diese Anordnung ${wait} nach der Zustellung an das zentrale Vollstreckungsgericht. Zahlen Sie vorher alles, heben wir die Anordnung auf und Sie werden nicht eingetragen. Ein Rechtsbehelf hält die Eintragung nicht von allein auf.`),
    p('Ihr Name, Ihr Geburtsdatum und Ihr Wohnort stehen drei Jahre im Verzeichnis. Zahlen Sie später, können Sie beim zentralen Vollstreckungsgericht die Löschung beantragen.', 14),
    ...remedyBlock(b), grounds(lawFor(b, 'enter')),
  ] })
}
