import type { Content } from 'pdfmake/interfaces'
import { formatDate } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { letterPdf, moneyCell, plainTable } from '../../pdf.ts'
import { type Books, named, requirePartner } from './base.ts'
import { sender } from './dunning.ts'
import { type Case, lawFor, requireCase, ruleOf } from './enforcement.ts'
import type { SeizureRow } from './seizures.ts'

export const p = (text: Content, bottom = 8): Content => ({ text: text as string, margin: [0, 0, 0, bottom] })
export const numbered = (list: string[]): Content => ({ ol: list, margin: [0, 0, 0, 8] })
export const small = (text: string): Content => ({ text, fontSize: 7.5, color: '#62646b' })
export const address = (x: { street?: string | null; zip?: string | null; city?: string | null }): string => [x.street, [x.zip, x.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')

/** Day of the notice each claim rests on. */
export const noticeDates = (b: Books, ids: number[]): Map<number, string> =>
  new Map(b.db.all<{ id: number; date: string }>('SELECT i.id, n.date FROM publicItems i JOIN publicNotices n ON n.id = i.noticeId WHERE i.clientId = ? AND i.id IN (SELECT value FROM json_each(?))', [b.clientId, JSON.stringify(ids)]).map((r) => [r.id, r.date]))
/** What is owed and why. */
export function claimTable(b: Books, c: Case): Content {
  const notices = noticeDates(b, c.items.map((i) => i.id))
  const th = (text: string, right = false) => ({ text, style: 'th', ...(right ? { alignment: 'right' as const } : {}) })
  return { fontSize: 8.5, margin: [0, 0, 0, 10], layout: plainTable, table: { headerRows: 1, dontBreakRows: true, widths: ['*', 'auto', 'auto', 'auto'], body: [
    [th('Forderung'), th('Bescheid vom'), th('Fällig am'), th('Offen', true)],
    ...c.items.map((i) => [i.text, notices.has(i.id) ? formatDate(notices.get(i.id)!) : '', formatDate(i.originalDue), moneyCell(i.open)]),
    [{ text: 'Zusammen', bold: true }, '', '', moneyCell(c.sums.total, { bold: true })],
  ] } }
}

export const seizedClaims: Record<SeizureRow['kind'], (s: Pick<SeizureRow, 'subject'>, debtor: string) => string> = {
  bank: (s, debtor) => `Gepfändet sind alle gegenwärtigen und künftigen Guthaben von ${debtor} auf Konten bei Ihnen${s.subject ? `, besonders auf dem Konto ${s.subject}` : ''}, die Ansprüche auf Auszahlung und Überweisung daraus, auf Auszahlung von Spareinlagen und Festgeld mit den Zinsen und auf Auszahlung eines eingeräumten Kredits, sobald er abgerufen ist.`,
  wage: (s, debtor) => `Gepfändet sind alle gegenwärtigen und künftigen Ansprüche von ${debtor} auf Arbeitseinkommen und andere Bezüge aus dem Arbeits- oder Dienstverhältnis mit Ihnen${s.subject ? ` (Personalnummer ${s.subject})` : ''}, soweit sie nach den §§ 850 bis 850i der Zivilprozessordnung pfändbar sind.`,
  other: (s, debtor) => `Gepfändet ist dieser Anspruch von ${debtor} gegen Sie: ${s.subject}`,
}
export const holderQuestions = (kind: SeizureRow['kind']): string[] => [
  'Erkennen Sie die Forderung an, und in welcher Höhe zahlen Sie?', 'Machen andere Personen Ansprüche an der Forderung geltend, und welche?', 'Ist die Forderung schon für andere Gläubiger gepfändet, und wegen welcher Ansprüche?',
  ...(kind === 'bank' ? ['Ist für das Konto in den letzten zwölf Monaten nach § 907 der Zivilprozessordnung festgesetzt worden, dass das Guthaben nicht pfändbar ist?', 'Ist das Konto ein Pfändungsschutzkonto oder ein Gemeinschaftskonto? Darf unsere Schuldnerin oder unser Schuldner über ein Gemeinschaftskonto nur zusammen mit anderen verfügen?'] : []),
]

/** To the bank, the employer or whoever else owes the debtor: one sum without its grounds, the order to pay us and the questions of the law. */
export function holderLetter(b: Books, s: SeizureRow): Promise<Uint8Array> {
  const debtor = requirePartner(b, s.partnerId)
  const rule = ruleOf(b)
  const [wait, account] = [rule?.laws.wait, lawFor(b, 'account')]
  const laws = [lawFor(b, 'seize'), s.kind === 'wage' ? lawFor(b, 'wages') : '', lawFor(b, 'declare')].filter(Boolean)
  return letterPdf(b.db, { from: sender(b), to: s.holder, date: s.date, subject: 'Pfändungs- und Einziehungsverfügung', facts: [['Verfügung', String(s.nr)], ['Kassenzeichen', formatReference(s.reference)], ['Zustellung', 'förmlich']], content: [
    p('Guten Tag,'),
    p([{ text: debtor.name, bold: true }, `${address(debtor) ? `, ${address(debtor)}` : ''}, schuldet ${named(b.client.name, 'der')} `, { text: formatEuro(s.amount), bold: true }, '. Bis zu diesem Betrag pfänden wir, was Sie ihr oder ihm schulden, und ziehen es ein.'] as unknown as Content),
    { text: 'Was gepfändet ist', style: 'h2' }, p(seizedClaims[s.kind](s, debtor.name)),
    { text: 'Was Sie jetzt tun', style: 'h2' },
    p(`Zahlen Sie bis zur Höhe des genannten Betrags nicht mehr an ${debtor.name}. Zahlen Sie stattdessen an uns${b.client.iban ? `, Konto ${b.client.iban}` : ''}, mit dem Kassenzeichen ${formatReference(s.reference)}.`),
    ...(s.kind === 'bank' ? [p(wait ? `Ist ${debtor.name} eine natürliche Person, dürfen Sie das Guthaben erst einen Monat nach der Zustellung dieser Verfügung an uns auszahlen (${wait}).` : 'Schreibt das Gesetz eine Wartezeit vor der Auszahlung vor, halten Sie sie bitte ein.'),
      p(`Führen Sie das Konto als Pfändungsschutzkonto, bleibt der geschützte Betrag frei${account ? ` (${account})` : ''}.`)] : []),
    { text: 'Was Sie uns erklären', style: 'h2' }, p('Bitte beantworten Sie uns innerhalb von zwei Wochen nach der Zustellung diese Fragen:'), numbered(holderQuestions(s.kind)),
    p('Wer sie nicht oder falsch beantwortet, haftet für den Schaden, der dadurch entsteht.', 14),
    ...(rule?.clause ? [p(rule.clause, 14)] : []),
    small(`Rechtsgrundlagen: ${[...new Set(laws)].join('; ')}`),
  ] })
}

export function debtorLetter(b: Books, s: SeizureRow): Promise<Uint8Array> {
  const c = requireCase(b, s.reference, s.date)
  const debtor = requirePartner(b, s.partnerId)
  const account = lawFor(b, 'account')
  const remedy = b.config.enforcementRemedy
  return letterPdf(b.db, { from: sender(b), to: debtor, date: s.date, subject: 'Pfändung einer Forderung', facts: [['Verfügung', String(s.nr)], ['Kassenzeichen', formatReference(s.reference)]], content: [
    p('Guten Tag,'),
    p(`Sie haben diese Beträge trotz Mahnung nicht gezahlt.${c.office ? ` Wir vollstrecken sie auf Ersuchen von ${c.office}.` : ''}`),
    claimTable(b, c),
    p(`Deshalb haben wir heute bis zur Höhe von ${formatEuro(s.amount)} gepfändet, was ${s.holder.name}, ${address(s.holder)}, Ihnen schuldet. ${s.kind === 'bank' ? 'Das betrifft Ihre Konten dort.' : s.kind === 'wage' ? 'Das betrifft Ihr Arbeitseinkommen, soweit es pfändbar ist.' : `Das betrifft: ${s.subject}`}`),
    p('Sie dürfen über diese Ansprüche in dieser Höhe nicht mehr verfügen und sie nicht selbst einziehen.'),
    ...(s.kind === 'bank' ? [p(`Als natürliche Person können Sie verlangen, dass Ihre Bank das Konto als Pfändungsschutzkonto führt. Geschieht das innerhalb eines Monats nach der Zustellung an die Bank, ist auch das jetzt gepfändete Guthaben geschützt${account ? ` (${account})` : ''}.`)] : []),
    p(`Zahlen Sie den ganzen Betrag${b.client.iban ? ` auf das Konto ${b.client.iban}` : ''} mit dem Kassenzeichen ${formatReference(s.reference)}, heben wir die Pfändung auf. Können Sie das nicht auf einmal, sprechen Sie uns bitte auf Raten an.`, 14),
    ...(remedy ? [{ text: 'Rechtsbehelfsbelehrung', style: 'h2' }, p(remedy, 14)] : []),
    small(`Rechtsgrundlagen: ${[...new Set([lawFor(b, 'seize'), s.kind === 'wage' ? lawFor(b, 'wages') : '', s.fee || s.expense ? lawFor(b, 'costs') : ''].filter(Boolean))].join('; ')}`),
  ] })
}

export const liftLetter = (b: Books, s: SeizureRow): Promise<Uint8Array> =>
  letterPdf(b.db, { from: sender(b), to: s.holder, date: s.liftedOn!, subject: 'Aufhebung einer Pfändung', facts: [['Verfügung', String(s.nr)], ['Kassenzeichen', formatReference(s.reference)]], content: [
    p('Guten Tag,'),
    p(`wir heben die Pfändungs- und Einziehungsverfügung ${s.nr} vom ${formatDate(s.date)} gegen ${requirePartner(b, s.partnerId).name} ganz auf. Von uns aus dürfen Sie wieder an die berechtigte Person zahlen.`),
    p('Bitte überweisen Sie uns aus dieser Pfändung nichts mehr.', 14),
    ...(lawFor(b, 'lift') ? [small(`Rechtsgrundlage: ${lawFor(b, 'lift')}`)] : []),
  ] })
