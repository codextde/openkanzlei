import type { Content } from 'pdfmake/interfaces'
import type { CaseInputs } from '../../../core/advisory/cases.ts'
import { assessInvestment, assessLoan, compareLease } from '../../../core/advisory/financing.ts'
import { ratingRules } from '../../../core/advisory/rating.ts'
import { formatMonth } from '../../../core/dates.ts'
import type { RatingReport } from './books.ts'
import { euro, facts, h2, pct, small, table } from './printKit.ts'

const loanKinds = { annuity: 'Annuität', linear: 'gleiche Tilgung', bullet: 'endfällig' }

export function loansContent(i: CaseInputs['loans']): Content[] {
  const results = i.offers.map((o) => assessLoan({ ...o, amount: i.amount }))
  const best = results.reduce((a, b) => ((b.effective ?? 99) < (a.effective ?? 99) ? b : a))
  const years = Math.max(...results.map((r) => Math.ceil(r.offer.months / 12)))
  return [
    facts([['Darlehensbetrag', euro(i.amount)], ['Angebote', String(i.offers.length)]]),
    h2('Vergleich'),
    table(['Angebot', 'Art', 'Laufzeit', 'Tilgungsfrei', 'Sollzins', 'Effektivzins', 'Rate', 'Zinsen', 'Kosten gesamt', 'Rest nach Zinsbindung'],
      results.map((r) => [r.offer.name, loanKinds[r.offer.kind], `${r.offer.months} Monate`, r.offer.grace ? `${r.offer.grace} Monate` : '', pct(r.offer.rate, 2), pct(r.effective, 2), r.payment, r.interest, r.cost, r.restAfterFixed || null]), { bold: [results.indexOf(best)] }),
    small('Effektivzins nach der Formel der Preisangabenverordnung aus Auszahlung, Raten, Gebühren und Tilgungszuschuss. Rate: erste Rate mit Tilgung; bei gleicher Tilgung sinkt sie. Kosten: Zinsen, Abschlag und Gebühren, abzüglich Zuschuss.'),
    h2('Restschuld am Jahresende'),
    table(['Jahr', ...results.map((r) => r.offer.name)], Array.from({ length: Math.min(years, 30) }, (_, y) => [String(y + 1), ...results.map((r) => r.schedule[Math.min(r.offer.months, (y + 1) * 12) - 1]!.rest)])),
  ]
}

export function leaseContent(i: CaseInputs['lease']): Content[] {
  const ways = compareLease(i)
  const best = ways.reduce((a, b) => (b.present < a.present ? b : a))
  return [
    facts([['Preis netto', euro(i.price)], ['Vergleich über', `${i.months} Monate`], ['Nutzungsdauer', `${i.life} Jahre${i.declining ? `, degressiv ${pct(i.declining, 0)}` : ''}`], ['Steuersatz', pct(i.tax)], ['Zins auf eigenes Geld', pct(i.rate, 2)], ['Verkaufswert am Ende', euro(i.residual)]]),
    h2('Vergleich nach Steuern'),
    table(['Weg', 'Ausgaben abzüglich Verkauf', 'Steuerersparnis', 'Barwert der Kosten'], ways.map((w) => [w.label, w.outflow, w.taxSaved, w.present]), { bold: [ways.indexOf(best)] }),
    { margin: [0, 6, 0, 0], text: `Am günstigsten: ${best.label}.` },
    ...ways.flatMap((w) => [h2(w.label), table(['Jahr', 'Bezahlt', 'Aufwand', 'Steuerersparnis'], w.years.map((y) => [String(y.year), y.paid, y.expense, y.taxSaved]))]),
    small('Der Leasinggegenstand ist dem Leasinggeber zugerechnet (Leasingerlasse des BMF: Grundmietzeit zwischen 40 und 90 % der Nutzungsdauer). Ein Fünftel der Raten zählt zu den Finanzierungskosten nach § 8 Nr. 1 GewStG; das ist hier nicht gerechnet.'),
  ]
}

export function investmentContent(i: CaseInputs['investment']): Content[] {
  const r = assessInvestment(i)
  return [
    facts([['Anschaffung', euro(i.amount)], ['Kalkulationszins', pct(i.rate, 2)], ['Steuersatz', pct(i.tax)], ['Abschreibung', `${i.life} Jahre`], ['Verkaufswert am Ende', euro(i.residual)]]),
    h2('Ergebnis'),
    table(['', 'Wert'], [['Kapitalwert', r.npv], ['Interner Zinsfuß', pct(r.irr, 2)], ['Annuität im Jahr', r.annuity], ['Zurückverdient nach', r.payback === null ? 'nicht im Zeitraum' : `${r.payback.toLocaleString('de-DE')} Jahre`], ['Mit Zinsen zurückverdient nach', r.paybackDiscounted === null ? 'nicht im Zeitraum' : `${r.paybackDiscounted.toLocaleString('de-DE')} Jahre`]], { bold: [0] }),
    { margin: [0, 6, 0, 0], text: r.npv >= 0 ? 'Der Kapitalwert ist positiv: Die Investition bringt mehr als den Kalkulationszins.' : 'Der Kapitalwert ist negativ: Die Investition bringt weniger als den Kalkulationszins.' },
    h2('Verlauf'),
    table(['Jahr', 'Überschuss', 'Steuer', 'Nach Steuer', 'Barwert', 'Stand mit Zinsen'], r.years.map((y) => [String(y.year), y.flow, -y.tax, y.net, y.present, y.presentBalance])),
  ]
}

const showValue = (unit: string, value: number | null) => (value === null ? 'fehlt' : unit === 'percent' ? pct(value) : unit === 'days' ? `${value.toLocaleString('de-DE')} Tage` : value >= 99 ? 'keine Schulden' : value.toLocaleString('de-DE'))
export function ratingContent(r: RatingReport): Content[] {
  return [
    { text: r.score === null ? r.label : `${r.score} von 100 Punkten: ${r.label}`, fontSize: 14, bold: true },
    { text: `${r.text}${r.month ? ` Grundlage: Buchführung bis ${formatMonth(r.month)}.` : ''}`, margin: [0, 4, 0, 8] },
    table(['Kennzahl', 'Wert', 'Punkte', 'Gewicht', 'Nächste Stufe'], r.lines.map((l) => [l.label, showValue(l.unit, l.value), l.points === null ? '' : `${l.points} von 4`, `${l.weight} %`, l.next === null ? '' : `${ratingRules.find((x) => x.id === l.id)!.better === 'up' ? 'ab' : 'bis'} ${showValue(l.unit, l.next)}`])),
    small('Eigene Punktwertung von OpenKanzlei aus sechs üblichen Kennzahlen. Sie ist kein Bankrating und keine Auskunft einer Ratingagentur; jede Bank rechnet anders und wertet auch Kontoführung, Branche und Leitung.'),
  ]
}
