import type { Content } from 'pdfmake/interfaces'
import { assessCrisis, crisisFindings, type CrisisInput, liquidityWords } from '../../../core/advisory/crisis.ts'
import { formatDate, formatMonth } from '../../../core/dates.ts'
import { formatEuro, sum } from '../../../core/money.ts'
import { h2, small, table } from './printKit.ts'

const list = (title: string, rows: { label: string; amount: number }[], more: [string, number][] = []): (string | number | null)[][] => [...rows.map((r) => [r.label, r.amount]), ...more, [title, sum(rows.map((r) => r.amount)) + sum(more.map((m) => m[1]))]]

export function crisisContent(i: CrisisInput): Content[] {
  const c = assessCrisis(i)
  const l = c.liquidity
  const findings = crisisFindings(i, c)
  const status = [...list('Flüssige Mittel am Stichtag', i.funds, [['Freie Kreditlinie', i.creditFree]]), ...list('Fällig am Stichtag', i.due), ...list('Einzahlungen in drei Wochen', i.soonIn), ...list('Fällig in drei Wochen', i.soonOut)]
  const bold = [i.funds.length + 1, i.funds.length + i.due.length + 2, i.funds.length + i.due.length + i.soonIn.length + 3, status.length - 1]
  return [
    { text: findings.length ? findings.map((f) => `${f}\n`) : 'Aus diesen Zahlen ergibt sich kein Hinweis auf einen Insolvenzgrund.', margin: [0, 0, 0, 6] },
    h2(`Liquiditätsstatus am ${formatDate(i.date)}`),
    table(['', 'Betrag in €'], status, { bold }),
    { margin: [0, 6, 0, 0], text: `${liquidityWords[l.state].title}: ${l.gap > 0 ? `Es fehlen ${formatEuro(l.gap)}, das sind ${l.percent.toLocaleString('de-DE')} % der fälligen Verbindlichkeiten. ` : ''}${liquidityWords[l.state].text}` },
    small('§ 17 InsO; Maßstab nach BGH vom 24.05.2005, IX ZR 123/04 (drei Wochen, 10 %) und vom 19.12.2017, II ZR 88/16 (in drei Wochen fällige Verbindlichkeiten zählen mit).'),
    ...(c.weeks.length ? [h2('Die nächsten 13 Wochen'), table(['Woche', 'Einzahlungen', 'Auszahlungen', 'Stand', 'Mit Kreditlinie'], c.weeks.map((w) => [`${formatDate(w.from)} bis ${formatDate(w.to)}`, w.in, -w.out, w.closing, w.room]))] : []),
    ...(c.months.length ? [h2('Die nächsten 24 Monate'), table(['Monat', 'Einzahlungen', 'Auszahlungen', 'Finanzierung', 'Stand', 'Mit Kreditlinie'], c.months.map((m) => [formatMonth(m.month), m.in, -m.out, m.financing || null, m.closing, m.room])), small('Reichen die Mittel in diesem Zeitraum voraussichtlich nicht, droht Zahlungsunfähigkeit (§ 18 Abs. 2 InsO).')] : []),
    ...(i.limited ? [
      h2('Überschuldung'), { text: { yes: 'Die Fortführung in den nächsten zwölf Monaten ist nach den Umständen überwiegend wahrscheinlich. Eine Überschuldung liegt damit nicht vor (§ 19 Abs. 2 InsO).', no: 'Die Fortführung in den nächsten zwölf Monaten ist nicht überwiegend wahrscheinlich. Es zählt das Vermögen zu Liquidationswerten.', open: 'Die Fortführung in den nächsten zwölf Monaten ist noch nicht beurteilt.' }[i.goingConcern] }, ...(i.reasons ? [{ text: i.reasons, margin: [0, 4, 0, 0] } as Content] : []),
      ...(i.goingConcern === 'yes' ? [] : [
        table(['Vermögen', 'Buchwert', 'Liquidationswert'], [...i.assets.map((a) => [a.label, a.book, a.liquidation ?? 'nicht bewertet']), ['Zusammen', sum(i.assets.map((a) => a.book)), c.debt.assets]], { bold: [i.assets.length] }), ...(c.debt.unvalued ? [small('Posten ohne Liquidationswert zählen mit dem Buchwert. Bitte vor einer Entscheidung bewerten.')] : []), h2('Verbindlichkeiten'),
        table(['', 'Betrag in €', 'Zählt mit'], [...i.debts.map((d) => [d.label, d.amount, d.subordinated ? 'nein, nachrangig' : 'ja']), ['Zusammen', c.debt.debts, '']], { bold: [i.debts.length] }),
      ]),
    ] : []),
  ]
}
