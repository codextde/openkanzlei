import type { Content } from 'pdfmake/interfaces'
import { assessSuccession, type CaseInputs } from '../../../core/advisory/cases.ts'
import { assessScenario } from '../../../core/advisory/scenario.ts'
import { breakEvens, compareLegalForms, type LegalFormInput, profitCurve, type VariantKey, variantLabel, type VariantYear } from '../../../core/advisory/legalForm.ts'
import { showFraction } from '../../../core/advisory/succession.ts'
import { adjustmentKeys, adjustmentKinds, sensitivity, valuationSources, valueCompany } from '../../../core/advisory/valuation.ts'
import { assessWealth } from '../../../core/advisory/wealth.ts'
import { formatDate } from '../../../core/dates.ts'
import { formatCents, formatWhole, percentOf } from '../../../core/money.ts'
import { type Client, legalForms } from '../../module.ts'
import { ink } from '../../pdf.ts'
import { stepTable } from '../estate/pdf.ts'
import type { AnyCase } from './cases.ts'
import { crisisContent } from './printCrisis.ts'
import { investmentContent, leaseContent, loansContent } from './printFinance.ts'
import { euro, facts, h2, pct, small, table } from './printKit.ts'

export interface Printed {
  content: Content[]
  landscape?: boolean
}
export function caseContent(row: AnyCase, client: Client): Printed {
  switch (row.kind) {
    case 'legalForm': return { content: legalForm(row.input), landscape: true }
    case 'valuation': return { content: valuation(row.input, client) }
    case 'gift': return { content: gift(row.input) }
    case 'succession': return { content: succession(row.input) }
    case 'wealth': return { content: wealth(row.input) }
    case 'loans': return { content: loansContent(row.input), landscape: true }
    case 'lease': return { content: leaseContent(row.input) }
    case 'investment': return { content: investmentContent(row.input) }
    case 'crisis': return { content: crisisContent(row.input) }
  }
}

const tones = ['#23366f', '#b4541a', '#2f7d5b', '#8a4b8f', '#6b7280', '#b58900', '#0f7490']
/** Lines over the profit with a legend; pdfmake draws SVG. */
function lineChart(labels: string[], rows: { label: string; values: number[] }[]): Content {
  const [w, h, left, bottom] = [740, 180, 60, 20]
  const max = Math.max(...rows.flatMap((r) => r.values), 1)
  const step = [1, 2, 2.5, 5, 10].map((m) => m * 10 ** Math.floor(Math.log10(max / 4))).find((s) => s >= max / 4)!
  const top = Math.ceil(max / step) * step
  const x = (n: number) => left + ((w - left - 10) * n) / Math.max(1, labels.length - 1)
  const y = (v: number) => 6 + (1 - v / top) * (h - bottom - 6)
  const grid = Array.from({ length: Math.round(top / step) + 1 }, (_, n) => n * step)
  const text = (tx: number, ty: number, value: string, anchor = 'middle') => `<text x="${tx}" y="${ty}" font-size="8" fill="${ink.muted}" text-anchor="${anchor}">${value}</text>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" font-family="Roboto">${grid.map((g) => `<line x1="${left}" x2="${w - 10}" y1="${y(g)}" y2="${y(g)}" stroke="${ink.line}" stroke-width="0.6"/>${text(left - 6, y(g) + 3, formatWhole(g), 'end')}`).join('')}${labels.map((l, n) => (n % 2 ? text(x(n), h - 6, l) : '')).join('')}${rows.map((r, n) => `<polyline fill="none" stroke="${tones[n]}" stroke-width="1.6" points="${r.values.map((v, k) => `${x(k)},${y(v)}`).join(' ')}"/>`).join('')}</svg>`
  return {
    stack: [{ svg, width: 740 }, { columns: rows.map((r, n) => ({ width: 'auto', columns: [{ width: 10, canvas: [{ type: 'rect', x: 0, y: 3, w: 7, h: 3, color: tones[n]! }] }, { width: 'auto', text: r.label, fontSize: 7.5 }] })), columnGap: 12, margin: [40, 2, 0, 0] }],
  }
}

function legalForm(i: LegalFormInput): Content[] {
  const variants = compareLegalForms(i)
  const label = (k: VariantKey) => variantLabel(k, i)
  const first = i.year
  const rowsOf: [string, (y: VariantYear) => number][] = [
    ['Gewinn vor allem', (y) => y.profit], ['Mehrkosten der Rechtsform', (y) => -y.extraCosts], ['Gewerbesteuer', (y) => -y.tradeTax], ['Körperschaftsteuer', (y) => -y.corporateTax], ['Einkommensteuer', (y) => -y.incomeTax],
    ['Solidaritätszuschlag', (y) => -y.soli], ['Kirchensteuer', (y) => -y.churchTax], ['Sozialversicherung', (y) => -y.social], ['Altersvorsorge', (y) => -y.provision], ['Bleibt im Unternehmen', (y) => -y.kept], ['Für das Privatleben', (y) => y.privateNet],
  ]
  const curve = profitCurve(i, first)
  return [
    facts([
      ['Zeitraum', `${first} bis ${first + i.years - 1}`], ['Gewinn vor Gehalt und Steuern', `${euro(i.profit)}${i.growth ? `, ${pct(i.growth)} im Jahr` : ''}`], ['Hebesatz', `${i.multiplier} %${i.freelance ? ', freiberuflich' : ''}`], ['Inhaber', `${i.partners}`],
      ['Übriges Einkommen', `${euro(i.otherIncome)}${i.joint ? ', Zusammenveranlagung' : ''}`], ['Kirchensteuer', i.church ? 'ja' : 'nein'], ['Bedarf für das Privatleben', `${euro(i.privateNeed)} im Jahr`], ['GmbH-Gehalt', `${euro(i.gmbh.salary)}${i.gmbh.pension ? `, Pensionszusage ${euro(i.gmbh.pension)} im Jahr` : ''}`],
    ]),
    h2(`Belastung ${first} bis ${first + i.years - 1}`),
    table(['Rechtsform', ...variants[0]!.years.map((y) => String(y.year)), 'Summe', 'Quote', 'Spätere Steuer', 'Mit späterer Steuer'], variants.map((v) => [label(v.key), ...v.years.map((y) => y.burden), v.total, pct((v.total / Math.max(1, v.years.reduce((n, y) => n + y.profit, 0))) * 100), v.latent, v.final]), { size: 7.5 }),
    small('Belastung: Steuern von Unternehmen und Inhabern, Sozialversicherung und Mehrkosten der Rechtsform. Spätere Steuer: was anfällt, wenn der einbehaltene Gewinn am Ende entnommen oder ausgeschüttet wird.'),
    { unbreakable: true, stack: [h2(`Belastung nach Gewinn, ${first}`), lineChart(curve.profits.map((p) => formatWhole(p)), curve.rows.map((r) => ({ label: label(r.key), values: r.burden })))] },
    h2(`So setzt sich ${first} zusammen`),
    table(['', ...variants.map((v) => label(v.key))], rowsOf.map(([name, value]) => [name, ...variants.map((v) => value(v.years[0]!))]), { bold: [0, 10], size: 7.5, widths: [120, ...variants.map(() => '*')] }),
    ...breakEvens(i, first).map((b): Content => ({ margin: [0, 4, 0, 0], text: b.profit === null ? `${label(b.company)}: bis 1 Mio. € Gewinn nicht günstiger als ${label(b.person)}.` : `${label(b.company)}: günstiger als ${label(b.person)} ab einem Gewinn von etwa ${euro(b.profit)}.` })),
    small('Körperschaftsteuer: 15 % bis 2027, danach jedes Jahr ein Punkt weniger bis 10 % ab 2032 (§ 23 KStG). Einkommensteuer: Tarif 2027 auch für spätere Jahre, weil ein neuer noch nicht beschlossen ist.'),
  ]
}

function valuation(i: CaseInputs['valuation'], client: Client): Content[] {
  const v = valueCompany(i)
  const s = sensitivity(i.discount, 'earnings')
  const share = (cents: number) => percentOf(cents, i.share)
  return [
    facts([['Stichtag', formatDate(i.date)], ['Bewerteter Anteil', pct(i.share, 0)], ['Rechtsform', legalForms[client.legalForm]]]),
    h2('Ergebnis'),
    table(['Verfahren', 'von', 'Mitte', 'bis', ...(i.share < 100 ? [`Anteil ${pct(i.share, 0)}`] : [])], v.bars.map((b) => [b.label, b.low, b.mid, b.high, ...(i.share < 100 ? [share(b.mid)] : [])])),
    small('Von und bis: Kalkulationszins einen Punkt höher oder niedriger, bei Multiplikatoren die eingegebene Spanne.'),
    ...(i.simplified.years.length ? [
      h2('Vereinfachtes Ertragswertverfahren, §§ 199 bis 203 BewG'),
      table(['', ...i.simplified.years.map((y) => y.name)], [
        ['Ergebnis nach Steuern', ...i.simplified.years.map((y) => y.profit)],
        ...adjustmentKeys.filter((k) => i.simplified.years.some((y) => y.adjustments[k])).map((k) => [`${adjustmentKinds[k].label} (${adjustmentKinds[k].law})`, ...i.simplified.years.map((y) => adjustmentKinds[k].sign * (y.adjustments[k] ?? 0))]),
        ['Betriebsergebnis', ...v.simplified.years.map((y) => y.adjusted)], ['Abzug für Ertragsteuern 30 %', ...v.simplified.years.map((y) => -y.tax)], ['Betriebsergebnis nach Steuern', ...v.simplified.years.map((y) => y.result)],
      ]),
      { margin: [0, 6, 0, 0], text: `Durchschnitt ${euro(v.simplified.average)} × ${v.simplified.factor.toLocaleString('de-DE')} = ${euro(v.simplified.earnings)}${i.simplified.outside + i.simplified.holdings + i.simplified.young ? `, dazu gesondert bewertetes Vermögen ${euro(i.simplified.outside + i.simplified.holdings + i.simplified.young)}` : ''}. ${v.simplified.floor ? 'Der Substanzwert ist höher und gilt als Mindestwert (§ 11 Abs. 2 Satz 3 BewG).' : ''}` },
    ] as Content[] : []),
    ...(i.discount.years.length ? [
      h2('Ertragswert und Discounted Cashflow'),
      table(['', ...i.discount.years.map((y) => y.name), 'danach'], [
        ['Ergebnis vor Zinsen und Steuern', ...i.discount.years.map((y) => y.ebit), ''],
        ['Zufluss an die Eigentümer', ...v.earnings.years.map((y) => y.flow), v.earnings.terminalFlow], [`Barwert bei ${pct(v.rates.equity, 2)}`, ...v.earnings.years.map((y) => y.present), v.earnings.terminal],
        ['Free Cashflow', ...v.entity.years.map((y) => y.flow), v.entity.terminalFlow], [`Barwert bei ${pct(v.rates.wacc, 2)}`, ...v.entity.years.map((y) => y.present), v.entity.terminal],
      ]),
      { margin: [0, 6, 0, 0], text: `Eigenkapitalkosten: Basiszins ${pct(i.discount.baseRate, 2)} + Beta ${v.rates.leveredBeta.toLocaleString('de-DE')} × Marktrisikoprämie ${pct(i.discount.marketRisk, 2)} + Zuschlag ${pct(i.discount.extra, 2)} = ${pct(v.rates.equity, 2)}. WACC ${pct(v.rates.wacc, 2)} bei ${pct(v.rates.equityShare, 0)} Eigenkapital. Wachstum nach der Planung ${pct(i.discount.growth, 2)}.` },
      small(`Basiszins: ${valuationSources.baseRate.source}. Marktrisikoprämie: ${valuationSources.marketRisk.source}. Beta und Zuschlag sind Annahmen des Beraters.`),
      h2('Was wäre, wenn: Ertragswert'),
      table(['Zinssatz', ...s.growths.map((g) => `Wachstum ${pct(g)}`)], s.rates.map((r, n) => [pct(r, 2), ...s.values[n]!])),
    ] as Content[] : []),
    ...(i.assets.length ? [
      h2('Substanzwert'),
      table(['', 'Buchwert', 'Zeitwert'], [...i.assets.map((a) => [`${a.side === 'debt' ? 'Schulden: ' : ''}${a.label}`, a.side === 'debt' ? -a.book : a.book, (a.side === 'debt' ? -1 : 1) * (a.market ?? a.book)]), ['Substanzwert', v.asset.value - v.asset.hidden, v.asset.value]], { bold: [i.assets.length] }),
    ] as Content[] : []),
  ]
}

function gift(i: CaseInputs['gift']): Content[] {
  const results = i.scenarios.map((s) => ({ name: s.name, ...assessScenario(s.transfers) }))
  const best = Math.min(...results.map((r) => r.tax))
  return [
    ...(results.length > 1 ? [h2('Vergleich'), table(['Szenario', 'Summe der Übertragungen', 'Steuer', 'Unterschied'], results.map((r) => [r.name, r.value, r.tax, r.tax - best]), { bold: [results.findIndex((r) => r.tax === best)] })] : []),
    ...results.flatMap((r) => [
      h2(r.name),
      ...r.transfers.flatMap((t): Content[] => [
        { text: `${formatDate(t.transfer.date)}  ${t.transfer.kind === 'gift' ? 'Schenkung' : 'Erwerb von Todes wegen'}: ${t.transfer.giver} an ${t.transfer.receiver}`, bold: true, margin: [0, 6, 0, 3] },
        stepTable(t.steps),
        ...t.notes.map(small),
      ]),
    ]),
    small('Freibeträge und Steuersätze: §§ 16, 19 ErbStG. Beim Bundesverfassungsgericht ist die Verschonung von Betriebsvermögen anhängig (1 BvR 804/22); Bescheide sollten offen bleiben.'),
  ]
}

function succession(i: CaseInputs['succession']): Content[] {
  const r = assessSuccession(i)
  return [
    facts([['Angenommener Todestag', formatDate(i.date)], ['Nachlass', formatCents(i.estate)], ['Schulden und Kosten', formatCents(i.debts)], ['Reiner Nachlass', formatCents(r.net)]]),
    h2('Gesetzliche Erbfolge, §§ 1924 bis 1931, 1371 BGB'), table(['Erbe', 'Stellung', 'Anteil', 'Wert'], r.heirs.map((h) => [h.name, h.role, showFraction(h.share), h.amount])),
    h2('Pflichtteile, §§ 2303, 2325 BGB'), table(['Wer', 'Quote', 'Pflichtteil', 'Ergänzung aus Schenkungen'], r.compulsory.map((h) => [h.name, showFraction(h.share), h.amount, h.supplement])),
    ...(i.gifts.length ? [h2('Schenkungen zu Lebzeiten'), table(['An', 'Am', 'Wert', 'zählt mit', 'Betrag'], i.gifts.map((g, n) => [g.receiver, formatDate(g.date), g.value, pct(r.gifts[n]!.counted * 100, 0), r.gifts[n]!.amount])), small('Für jedes volle Jahr seit der Schenkung zählt ein Zehntel weniger; unter Ehegatten beginnt die Frist nicht vor dem Ende der Ehe (§ 2325 Abs. 3 BGB).')] : []),
    small('Pflichtteile entstehen nur, wenn jemand durch Testament oder Erbvertrag enterbt ist. Beim Ehegatten ist es der kleine Pflichtteil; der genaue Zugewinnausgleich kommt dazu (§ 1371 Abs. 2 BGB). Eigene Zuwendungen des Verstorbenen sind anzurechnen (§§ 2315, 2316, 2327 BGB).'),
  ]
}

function wealth(i: CaseInputs['wealth']): Content[] {
  const r = assessWealth(i)
  const p = r.retirement
  return [
    h2(`Vermögen am ${formatDate(i.date)}`),
    table(['Vermögen', 'Eigentümer', 'Wert'], [...i.assets.map((a) => [a.label, a.owner, a.value]), ['Summe', '', r.assets]], { bold: [i.assets.length] }),
    ...(i.debts.length ? [{ text: '', margin: [0, 4, 0, 0] } as Content, table(['Schulden', 'Schuldner', 'Zins', 'Monatlich', 'Rest'], [...i.debts.map((d) => [d.label, d.owner, pct(d.rate, 2), d.monthly, d.rest]), ['Summe', '', '', null, r.debts]], { bold: [i.debts.length] })] : []),
    { text: `Reinvermögen ${formatCents(r.net)} €`, bold: true, margin: [0, 8, 0, 0], fontSize: 11 },
    h2('Haushalt im Monat'),
    table(['', 'Betrag'], [['Einnahmen', r.budget.income], ...r.budget.groups.map((g) => [g.label, -g.value]), ['Raten für Kredite', -r.budget.payments], ['Versicherungsbeiträge', -r.budget.premiums], ['Bleibt übrig', r.budget.left]], { bold: [r.budget.groups.length + 3] }),
    ...(p ? [
      h2(`Ruhestand mit ${i.goal.retireAge}, ab ${p.startYear}`),
      table(['Im Monat, in Euro von ' + p.startYear, 'Betrag'], [['Bedarf', p.need], ['Renten und Versorgung nach Abzügen', -p.pensions], ['Lücke', p.gap]], { bold: [2] }),
      { margin: [0, 6, 0, 0], text: `Kapital bei Beginn ${euro(p.capital)}, gebraucht bis ${i.goal.untilAge}: ${euro(p.required)}. ${p.shortfall ? `Es fehlen ${euro(p.shortfall)}; dafür wären ab jetzt ${formatCents(p.extraSaving)} € mehr im Monat zu sparen.` : 'Das Kapital reicht.'}${p.lastsUntil ? ` Ohne Änderung ist es mit ${p.lastsUntil} verbraucht.` : ''}` },
      small(`Annahmen: Inflation ${pct(i.goal.inflation)}, Rendite bis zum Ruhestand ${pct(i.goal.returnBefore)}, danach ${pct(i.goal.returnAfter)}, Sparrate ${formatCents(i.goal.saving)} € im Monat.`),
    ] as Content[] : []),
    h2('Prüfpunkte'),
    { ul: r.checks.map((c) => `${c.ok ? 'In Ordnung' : 'Offen'}: ${c.text}`), unbreakable: true } as Content,
  ]
}
