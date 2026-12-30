import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { letterPdf, moneyCell, plainTable } from '../../pdf.ts'
import type { Arrest, ArrestAct } from './arrests.ts'
import { type Books, named, requirePartner } from './base.ts'
import { grounds, remedyBlock, signature } from './disclosureLetters.ts'
import { sender } from './dunning.ts'
import { lawFor, requireCase, ruleOf } from './enforcement.ts'
import { address, claimTable, holderQuestions, numbered, p, seizedClaims } from './seizureLetters.ts'

const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
const claimsOf = (a: Arrest): Content => ({ fontSize: 9, margin: [0, 0, 0, 10], layout: plainTable, table: { headerRows: 1, dontBreakRows: true, widths: ['*', 'auto', 'auto'], body: [
  [th('Forderung'), th('Fällig am'), th('Betrag', true)], ...a.claims.map((c): TableCell[] => [c.text, c.due ? formatDate(c.due) : 'noch offen', moneyCell(c.amount)]), [{ text: 'Zusammen', bold: true }, '', moneyCell(a.amount, { bold: true })],
] } })
const facts = (a: Arrest, more: [string, string][] = []): [string, string][] => [['Arrest', String(a.nr)], ...(a.reference ? [['Kassenzeichen', formatReference(a.reference)] as [string, string]] : []), ...more]
const bold = (text: string): Content => ({ text, bold: true })
const mixed = (...parts: (string | Content)[]): Content => p(parts as unknown as Content)
const law = (b: Books) => lawFor(b, 'arrest')
/** What the arrest rests on, for whoever gets a letter because of it. */
const basis = (a: Arrest): string => (a.court ? `das ${a.court.name} hat am ${formatDate(a.signedOn!)} auf unseren Antrag den dinglichen Arrest angeordnet` : `wir haben am ${formatDate(a.signedOn!)} den dinglichen Arrest angeordnet`)
const releaseText = (a: Arrest): Content[] => [
  { text: 'So wenden Sie den Arrest ab', style: 'h2' },
  mixed('Hinterlegen Sie ', bold(formatEuro(a.deposit)), ' bei der Hinterlegungsstelle des Amtsgerichts und schicken Sie uns den Nachweis. Dann vollziehen wir den Arrest nicht und heben auf, was schon gepfändet oder eingetragen ist.'),
]

/** Reasoned, signed by hand and with the sum that stops it (§ 324 Abs. 1 und 2 AO). */
export function orderLetter(b: Books, a: Arrest): Promise<Uint8Array> {
  return letterPdf(b.db, { from: sender(b), to: requirePartner(b, a.partnerId), date: a.date, subject: 'Arrestanordnung', facts: facts(a, [['Zustellung', 'förmlich']]), content: [
    p('Guten Tag,'),
    mixed(bold('wir ordnen den dinglichen Arrest in Ihr bewegliches und unbewegliches Vermögen an.'), ' Er sichert unsere Forderungen gegen Sie, auch soweit sie noch nicht festgesetzt sind:'),
    claimsOf(a),
    { text: 'Warum', style: 'h2' }, p(a.reason), p('Deshalb ist zu befürchten, dass sich die Forderungen sonst nicht oder nur sehr schwer vollstrecken lassen.'),
    ...releaseText(a),
    { text: 'Was der Arrest bedeutet', style: 'h2' }, p('Wir dürfen Ihre Sachen, Konten und andere Ansprüche pfänden und eine Hypothek auf Ihre Grundstücke eintragen lassen. Das sichert nur. Verwertet oder eingezogen wird erst, wenn die Forderungen vollstreckbar sind.', 14),
    ...remedyBlock(b), signature('Eigenhändige Unterschrift'), grounds(law(b)),
  ] })
}
export function applicationLetter(b: Books, a: Arrest): Promise<Uint8Array> {
  const debtor = requirePartner(b, a.partnerId)
  return letterPdf(b.db, { from: sender(b), to: a.court!, date: a.date, subject: 'Antrag auf Anordnung des dinglichen Arrests', facts: facts(a), content: [
    p('Guten Tag,'),
    mixed(`${named(b.client.name, 'die')} beantragt, `, bold(`gegen ${debtor.name}${address(debtor) ? `, ${address(debtor)}` : ''}, den dinglichen Arrest in das bewegliche und unbewegliche Vermögen anzuordnen`), `, und zwar wegen dieser Forderungen von zusammen ${formatEuro(a.amount)}:`),
    claimsOf(a),
    mixed('Als Betrag, bei dessen Hinterlegung die Vollziehung gehemmt ist und ein vollzogener Arrest aufzuheben ist, bitten wir ', bold(formatEuro(a.deposit)), ' festzusetzen.'),
    { text: 'Arrestgrund', style: 'h2' }, p(a.reason), p('Es ist zu befürchten, dass die Beitreibung sonst vereitelt oder wesentlich erschwert wird. Bescheide und Nachweise liegen bei.'),
    p('Wir bitten, ohne mündliche Verhandlung zu entscheiden und uns die Anordnung in Ausfertigung zu schicken. Zustellen und vollziehen werden wir sie selbst.', 14),
    signature('Unterschrift und Dienstsiegel'), grounds(law(b)),
  ] })
}

const claimHolder = (b: Books, a: Arrest, x: ArrestAct & { kind: 'bank' | 'wage' | 'other' }): Promise<Uint8Array> => {
  const debtor = requirePartner(b, a.partnerId)
  return letterPdf(b.db, { from: sender(b), to: x.holder, date: x.date, subject: 'Pfändung zur Vollziehung eines Arrests', facts: facts(a, [['Zustellung', 'förmlich']]), content: [
    p('Guten Tag,'),
    mixed(`${basis(a)}. Er richtet sich gegen `, bold(debtor.name), `${address(debtor) ? `, ${address(debtor)}` : ''}. Um ihn zu vollziehen, pfänden wir bis zur Höhe von `, bold(formatEuro(a.deposit)), ', was Sie ihr oder ihm schulden.'),
    { text: 'Was gepfändet ist', style: 'h2' }, p(seizedClaims[x.kind](x, debtor.name)),
    { text: 'Was Sie jetzt tun', style: 'h2' }, p(`Zahlen Sie bis zu diesem Betrag nicht mehr an ${debtor.name}. Zahlen Sie auch noch nicht an uns: Die Pfändung sichert die Forderung nur. Sie können das Geld bei der Hinterlegungsstelle des Amtsgerichts hinterlegen. Sobald wir einziehen dürfen, schreiben wir Ihnen.`),
    { text: 'Was Sie uns erklären', style: 'h2' }, p('Bitte beantworten Sie uns innerhalb von zwei Wochen nach der Zustellung diese Fragen:'), numbered(holderQuestions(x.kind)),
    ...(ruleOf(b)?.clause ? [p(ruleOf(b)!.clause!, 14)] : []), grounds(law(b), lawFor(b, 'seize'), lawFor(b, 'declare')),
  ] })
}
/** To the officer: seize and keep, but do not sell (§ 930 ZPO). */
const goodsOrder = (b: Books, a: Arrest, x: ArrestAct): Promise<Uint8Array> => {
  const debtor = requirePartner(b, a.partnerId)
  return letterPdf(b.db, { from: sender(b), to: x.holder, date: x.date, subject: 'Auftrag zur Vollziehung eines Arrests', facts: facts(a), content: [
    p('Guten Tag,'), p(`${basis(a)}. Bitte pfänden Sie bei ${debtor.name}${address(debtor) ? `, ${address(debtor)}` : ''}, bewegliche Sachen bis zum Wert von ${formatEuro(a.deposit)}.`), ...(x.subject ? [p(x.subject)] : []),
    p('Die Pfändung sichert nur. Versteigern Sie nichts. Gepfändetes Geld wird beim Amtsgericht hinterlegt. Drohen Sachen zu verderben, viel Wert zu verlieren oder hohe Lagerkosten zu verursachen, sagen Sie uns gleich Bescheid.'),
    p(`Weist die Person nach, dass sie ${formatEuro(a.deposit)} hinterlegt hat, pfänden Sie nicht.`),
    p('Eine Wohnung darf gegen den Willen der Bewohner nur mit richterlicher Anordnung durchsucht werden. Führen Sie eine Niederschrift und geben Sie eine Abschrift der Arrestanordnung ab.', 14),
    signature('Unterschrift und Dienstsiegel'), grounds(law(b), lawFor(b, 'goods')),
  ] })
}
/** Mortgage up to the deposit sum (§ 932 ZPO). Asking for it in time carries the arrest out. */
const landRequest = (b: Books, a: Arrest, x: ArrestAct): Promise<Uint8Array> => {
  const debtor = requirePartner(b, a.partnerId)
  return letterPdf(b.db, { from: sender(b), to: x.holder, date: x.date, subject: 'Ersuchen um Eintragung einer Arresthypothek', facts: facts(a), content: [
    p('Guten Tag,'), p(`${basis(a)}. Er richtet sich gegen ${debtor.name}${address(debtor) ? `, ${address(debtor)}` : ''}.`),
    mixed(bold(`Wir bitten Sie, für ${named(b.client.name, 'die')} eine Sicherungshypothek bis zum Höchstbetrag von ${formatEuro(a.deposit)} einzutragen.`)),
    { text: 'Grundstück', style: 'h2' }, p(x.subject), { text: 'Gesicherte Forderungen', style: 'h2' }, claimsOf(a),
    p('Wir bestätigen, dass die Voraussetzungen der Vollziehung vorliegen. Eine Ausfertigung der Arrestanordnung liegt bei. Bitte vermerken Sie, wann dieses Ersuchen bei Ihnen eingegangen ist, und teilen Sie uns die Eintragung mit.'),
    ...(ruleOf(b)?.clause ? [p(ruleOf(b)!.clause!)] : []), signature('Unterschrift und Dienstsiegel'), grounds(law(b), lawFor(b, 'land'), '§§ 29 Abs. 3 und 38 der Grundbuchordnung'),
  ] })
}
type ClaimAct = ArrestAct & { kind: 'bank' | 'wage' | 'other' }
export const actLetter = (b: Books, a: Arrest, x: ArrestAct): Promise<Uint8Array> => (x.kind === 'goods' ? goodsOrder(b, a, x) : x.kind === 'land' ? landRequest(b, a, x) : claimHolder(b, a, x as ClaimAct))
export const actCopy = (b: Books, a: Arrest, x: ArrestAct): Promise<Uint8Array> =>
  letterPdf(b.db, { from: sender(b), to: requirePartner(b, a.partnerId), date: x.date, subject: 'Vollziehung des Arrests', facts: facts(a), content: [
    p('Guten Tag,'), p(`${basis(a)}. ${x.kind === 'land' ? `Heute haben wir ${x.holder.name} gebeten, dafür eine Hypothek bis zum Höchstbetrag von ${formatEuro(a.deposit)} einzutragen: ${x.subject}` : `Heute haben wir bis zur Höhe von ${formatEuro(a.deposit)} gepfändet, was ${x.holder.name}, ${address(x.holder)}, Ihnen schuldet. Sie dürfen darüber in dieser Höhe nicht mehr verfügen.`}`),
    ...(x.kind === 'bank' ? [p('Als natürliche Person können Sie verlangen, dass Ihre Bank das Konto als Pfändungsschutzkonto führt.')] : []),
    ...releaseText(a), ...(x.fee ? [p(`Für diese Maßnahme entsteht eine Gebühr von ${formatEuro(x.fee)}.`)] : []), ...remedyBlock(b), grounds(law(b), x.fee ? lawFor(b, 'costs') : ''),
  ] })

export const actLiftLetter = (b: Books, a: Arrest, x: ArrestAct): Promise<Uint8Array> =>
  letterPdf(b.db, { from: sender(b), to: x.holder, date: a.liftedOn!, subject: x.kind === 'land' ? 'Löschung einer Arresthypothek' : 'Aufhebung einer Arrestpfändung', facts: facts(a), content: [
    p('Guten Tag,'), p(a.endedOn ? `wir heben eine Maßnahme aus dem Arrest gegen ${requirePartner(b, a.partnerId).name} auf.` : `der Arrest gegen ${requirePartner(b, a.partnerId).name} ist aufgehoben.`),
    p(x.kind === 'goods' ? `Unser Auftrag vom ${formatDate(x.date)} gilt nicht mehr. Bitte geben Sie frei, was Sie dafür gepfändet haben, und schreiben Sie es in die Akte.` : x.kind === 'land' ? `Wir bewilligen, dass die auf unser Ersuchen vom ${formatDate(x.date)} eingetragene Arresthypothek über höchstens ${formatEuro(a.deposit)} gelöscht wird: ${x.subject}. Ist sie noch nicht eingetragen, nehmen wir das Ersuchen zurück.` : `Unsere Pfändung vom ${formatDate(x.date)} gilt nicht mehr. Von uns aus dürfen Sie wieder an die berechtigte Person zahlen.`, 14),
    ...(x.kind === 'land' ? [signature('Unterschrift und Dienstsiegel')] : []), grounds(law(b), x.kind === 'land' ? '§§ 19 und 29 Abs. 3 der Grundbuchordnung' : lawFor(b, 'lift')),
  ] })
export const liftedLetter = (b: Books, a: Arrest, acts: ArrestAct[]): Promise<Uint8Array> =>
  letterPdf(b.db, { from: sender(b), to: requirePartner(b, a.partnerId), date: a.liftedOn!, subject: 'Aufhebung des Arrests', facts: facts(a), content: [
    p('Guten Tag,'),
    a.court && !a.signedOn ? p('wir haben unseren Antrag auf Arrest beim Amtsgericht zurückgenommen.') : p(`der Arrest vom ${formatDate(a.signedOn ?? a.date)} gegen Sie ist aufgehoben. Grund: ${a.liftReason!.replace(/[^.!?]$/, '$&.')}`),
    ...(acts.length ? [p(`Aufgehoben sind damit auch: ${acts.map((x) => (x.kind === 'goods' ? 'die Pfändung beweglicher Sachen' : x.kind === 'land' ? 'die Arresthypothek' : `die Pfändung bei ${x.holder.name}`)).join(', ')}. Die Stellen bekommen Bescheid.`)] : []),
    p('Die Forderungen selbst bleiben bestehen, soweit Sie sie noch nicht bezahlt haben.', 14), grounds(law(b)),
  ] })

/** Order to collect: turns the seizure under the arrest into an ordinary one with the rank it had. */
export const collectLetter = (b: Books, a: Arrest, x: ArrestAct, nr: number, amount: number, date: string): Promise<Uint8Array> => {
  const debtor = requirePartner(b, a.partnerId)
  return letterPdf(b.db, { from: sender(b), to: x.holder, date, subject: 'Einziehungsverfügung', facts: [['Verfügung', String(nr)], ['Kassenzeichen', formatReference(a.reference!)], ['Zustellung', 'förmlich']], content: [
    p('Guten Tag,'),
    p(`am ${formatDate(x.servedOn!)} haben wir Ihnen eine Pfändung gegen ${debtor.name}, ${address(debtor)}, zugestellt. Sie hat einen Arrest vollzogen und die Forderung nur gesichert. Jetzt ist die Forderung vollstreckbar.`),
    mixed(bold(`Wir ordnen an, dass ${formatEuro(amount)} an uns zu zahlen sind.`), ` Unser Pfandrecht behält den Rang vom ${formatDate(x.servedOn!)}.`),
    p(`Bitte überweisen Sie${b.client.iban ? ` auf das Konto ${b.client.iban}` : ''} mit dem Kassenzeichen ${formatReference(a.reference!)}. Haben Sie Geld hinterlegt, teilen Sie uns Gericht und Aktenzeichen mit.`),
    ...(x.kind === 'bank' && ruleOf(b)?.laws.wait ? [p(`Ist ${debtor.name} eine natürliche Person, dürfen Sie das Guthaben erst einen Monat nach der Zustellung dieser Verfügung an uns auszahlen (${ruleOf(b)!.laws.wait}).`)] : []),
    ...(ruleOf(b)?.clause ? [p(ruleOf(b)!.clause!)] : []), grounds(lawFor(b, 'seize'), law(b)),
  ] })
}
export const collectCopy = (b: Books, a: Arrest, x: ArrestAct, nr: number, amount: number, date: string): Promise<Uint8Array> => {
  const c = requireCase(b, a.reference!, date)
  return letterPdf(b.db, { from: sender(b), to: requirePartner(b, a.partnerId), date, subject: 'Einziehung einer gepfändeten Forderung', facts: [['Verfügung', String(nr)], ['Kassenzeichen', formatReference(a.reference!)]], content: [
    p('Guten Tag,'), p('diese Forderungen sind jetzt vollstreckbar:'), claimTable(b, c),
    p(`Was wir am ${formatDate(x.servedOn!)} bei ${x.holder.name} durch den Arrest gepfändet haben, ziehen wir deshalb bis zur Höhe von ${formatEuro(amount)} ein. Zahlen Sie den ganzen Betrag selbst, heben wir die Pfändung auf.`, 14),
    ...remedyBlock(b), grounds(lawFor(b, 'seize')),
  ] })
}
