import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { letterPdf, moneyCell, plainTable } from '../../pdf.ts'
import { type Books, named, requirePartner } from './base.ts'
import { grounds, remedyBlock, signature } from './disclosureLetters.ts'
import { sender } from './dunning.ts'
import { lawFor, requireCase, ruleOf } from './enforcement.ts'
import type { LandCase } from './landCases.ts'
import { address, claimTable, p } from './seizureLetters.ts'

const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
const plotTable = (l: LandCase): Content => ({ fontSize: 9, margin: [0, 0, 0, 10], layout: plainTable, table: { headerRows: 1, dontBreakRows: true, widths: ['*', 'auto', 'auto', '*'], body: [
  [th('Grundbuch von'), th('Blatt'), th('Nr. im Bestandsverzeichnis'), th('Flurstück')], ...l.plots.map((x): TableCell[] => [x.register, x.sheet, x.number, x.parcel]),
] } })
const classes: Record<number, string> = { 3: '§ 10 Abs. 1 Nr. 3', 5: '§ 10 Abs. 1 Nr. 5', 7: '§ 10 Abs. 1 Nr. 7' }
const claimRows = (l: LandCase): Content => ({ fontSize: 8.5, margin: [0, 0, 0, 10], layout: plainTable, table: { headerRows: 1, dontBreakRows: true, widths: ['*', 'auto', 'auto', 'auto', 'auto'], body: [
  [th('Anspruch'), th('Bescheid vom'), th('Fällig am'), th('Rang nach dem ZVG'), th('Betrag', true)],
  ...l.claims.map((c): TableCell[] => [c.text, c.notice ? formatDate(c.notice) : '', formatDate(c.due), classes[c.rank]!, moneyCell(c.amount)]), [{ text: 'Zusammen', bold: true }, '', '', '', moneyCell(l.amount, { bold: true })],
] } })
/** The law of the state without the rules for a mortgage. */
const law = (b: Books): string => lawFor(b, 'land').replace(/,? ?§§ 866 und 867 der Zivilprozessordnung/, '')
const wanted = { sale: 'Zwangsversteigerung', receivership: 'Zwangsverwaltung', both: 'Zwangsversteigerung und Zwangsverwaltung', claim: '' }
const names = { sale: 'die Zwangsversteigerung', receivership: 'die Zwangsverwaltung', both: 'die Zwangsversteigerung und die Zwangsverwaltung', claim: '' }
const facts = (l: LandCase): [string, string][] => [['Kassenzeichen', formatReference(l.reference)], ...(l.courtNr ? [['Ihr Zeichen', l.courtNr] as [string, string]] : [])]

/** The application confirms that the claims can be enforced; it takes the place of a title (§ 322 Abs. 3 AO, §§ 15 to 17 and 27 ZVG). */
export function landApplication(b: Books, l: LandCase): Promise<Uint8Array> {
  const debtor = requirePartner(b, l.partnerId)
  const receiver = l.kind !== 'sale'
  return letterPdf(b.db, { from: sender(b), to: l.court, date: l.date, subject: l.joined ? `Beitritt zum Verfahren ${l.courtNr}` : `Antrag auf ${wanted[l.kind]}`, facts: facts(l), content: [
    p('Guten Tag,'),
    p([{ text: `${named(b.client.name, 'die')} beantragt, ${l.joined ? `ihren Beitritt zu dem Verfahren ${l.courtNr} zuzulassen und ` : ''}${names[l.kind]} dieses Grundbesitzes anzuordnen:`, bold: true }] as unknown as Content),
    plotTable(l),
    p(`Eigentümer und Schuldner: ${debtor.name}${address(debtor) ? `, ${address(debtor)}` : ''}.`),
    { text: 'Die Ansprüche', style: 'h2' }, claimRows(l),
    p('Dazu kommen Säumniszuschläge und Zinsen, die noch entstehen, und die Kosten dieses Verfahrens. Wir bestätigen, dass die gesetzlichen Voraussetzungen der Vollstreckung vorliegen: Die Bescheide sind bekannt gegeben und vollziehbar, die Beträge fällig und angemahnt.'),
    p(`Die Vollstreckung in das bewegliche Vermögen reicht nicht aus: ${l.tried}`),
    p('Dass die Person als Eigentümer eingetragen ist, ergibt sich aus dem Grundbuch. Bitte ziehen Sie es bei. Führt ein anderes Amtsgericht das Grundbuch, reichen wir auf Ihre Nachricht ein Zeugnis des Grundbuchamts nach.'),
    ...(ruleOf(b)?.clause ? [p(ruleOf(b)!.clause!)] : []),
    { unbreakable: true, stack: [
      p(`Bitte teilen Sie uns mit, wann der Beschluss dem Schuldner zugestellt wurde und wann Ihr Ersuchen beim Grundbuchamt eingegangen ist. Davon hängt der Rang unserer Ansprüche ab.${receiver ? ' Schreiben Sie uns auch, wenn Sie für die Zwangsverwaltung einen Vorschuss brauchen.' : ''}`),
      signature('Unterschrift und Dienstsiegel'), grounds(law(b), `§§ ${l.joined ? '15, 16 und 27' : '15 bis 17'}${receiver ? ' und 146' : ''} des Zwangsversteigerungsgesetzes`),
    ] },
  ] })
}
export function landCopy(b: Books, l: LandCase): Promise<Uint8Array> {
  const c = requireCase(b, l.reference, l.date)
  const feeLaw = ruleOf(b)?.land.saleLaw
  return letterPdf(b.db, { from: sender(b), to: requirePartner(b, l.partnerId), date: l.date, subject: `Antrag auf ${wanted[l.kind]} Ihres Grundstücks`, facts: [['Kassenzeichen', formatReference(l.reference)]], content: [
    p('Guten Tag,'), p('Sie haben diese Beträge trotz Mahnung nicht gezahlt, und andere Wege der Vollstreckung haben nicht gereicht:'), claimTable(b, c),
    p(`Deshalb haben wir heute beim ${l.court.name} ${names[l.kind]} beantragt:`), plotTable(l),
    p(`Sie können das noch abwenden. Zahlen Sie ${formatEuro(c.sums.total)}${b.client.iban ? ` auf das Konto ${b.client.iban}` : ''} mit dem Kassenzeichen ${formatReference(l.reference)}, nehmen wir den Antrag zurück. Können Sie das nicht auf einmal, sprechen Sie uns bitte gleich an.`),
    p('Das Gericht schickt Ihnen seinen Beschluss. Darin steht auch, wie Sie sich wehren können und bis wann Sie beantragen können, das Verfahren einstweilen einzustellen.'),
    ...(l.fee ? [p(`Für den Antrag entsteht eine Gebühr von ${formatEuro(l.fee)}${feeLaw ? ` (${feeLaw})` : ''}. Die Kosten des Gerichts kommen dazu.`)] : []),
    ...remedyBlock(b), grounds(law(b)),
  ] })
}
/** Only what is registered before the call for bids keeps its class (§ 37 Nr. 4 and § 110 ZVG). */
export function landRegistration(b: Books, l: LandCase, date: string): Promise<Uint8Array> {
  const debtor = requirePartner(b, l.partnerId)
  return letterPdf(b.db, { from: sender(b), to: l.court, date, subject: 'Anmeldung von Ansprüchen', facts: [...facts(l), ...(l.hearingOn ? [['Termin', formatDate(l.hearingOn)] as [string, string]] : [])], content: [
    p('Guten Tag,'), p(`in dem Verfahren ${l.courtNr} über den Grundbesitz von ${debtor.name} melden wir für ${named(b.client.name, 'die')} diese Ansprüche an und bitten, sie im geringsten Gebot und im Teilungsplan zu berücksichtigen:`), plotTable(l), claimRows(l),
    p(`${l.seizedOn ? `Als Tag der Beschlagnahme haben wir den ${formatDate(l.seizedOn)} zugrunde gelegt.` : 'Der Tag der Beschlagnahme ist uns nicht bekannt. Bitte teilen Sie ihn uns mit, damit wir den Rang prüfen können.'} Grundsteuer und andere öffentliche Lasten, die bis zum Zuschlag noch fällig werden, melden wir ebenfalls an.`),
    p('Die Ansprüche beruhen auf den genannten Bescheiden. Wir bestätigen, dass sie bestehen.'),
    ...(b.client.iban ? [p(`Zahlungen aus dem Erlös bitte auf das Konto ${b.client.iban}, Kassenzeichen ${formatReference(l.reference)}.`, 14)] : []),
    signature('Unterschrift und Dienstsiegel'), grounds('§§ 10, 13, 37 Nr. 4, 45 und 114 des Zwangsversteigerungsgesetzes'),
  ] })
}
export const landWithdrawal = (b: Books, l: LandCase, date: string, paid: boolean): Promise<Uint8Array> =>
  letterPdf(b.db, { from: sender(b), to: l.court, date, subject: l.kind === 'claim' ? 'Rücknahme einer Anmeldung' : `Rücknahme des Antrags vom ${formatDate(l.date)}`, facts: facts(l), content: [
    p('Guten Tag,'), p(`${paid ? `die Forderung gegen ${requirePartner(b, l.partnerId).name} ist gezahlt. Wir nehmen` : `im Verfahren gegen ${requirePartner(b, l.partnerId).name} nehmen wir`} ${l.kind === 'claim' ? 'unsere Anmeldung' : l.joined ? 'unseren Antrag auf Beitritt' : `unseren Antrag auf ${wanted[l.kind]}`} zurück.`),
    ...(l.kind === 'claim' ? [] : [p('Bitte heben Sie das Verfahren auf, soweit wir es betreiben, und lassen Sie den Vermerk im Grundbuch löschen, wenn kein anderer Gläubiger es weiter betreibt.', 14)]),
    signature('Unterschrift und Dienstsiegel'), grounds(l.kind === 'claim' ? '' : '§ 29 des Zwangsversteigerungsgesetzes'),
  ] })
