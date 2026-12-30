import type { Content } from 'pdfmake/interfaces'
import { bwaRow, bwaRows } from '../../../core/costing/bwa.ts'
import { assetRows, cashRows, liabilityRows, type PlanData, planFigures, type PlanResult, type RowPlan, type ScenarioName } from '../../../core/costing/plan.ts'
import { formatDate, formatMonth, monthsBetween } from '../../../core/dates.ts'
import { formatEuro, formatWhole, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { ink, plainTable } from '../../pdf.ts'
import type { Sheet } from '../../xlsx.ts'
import { fiscalYear } from '../clients/index.ts'
import { type Report, sheetContent } from './output.ts'
import { type PlanRow, planResult } from './service.ts'

export const scenarioNames: Record<ScenarioName, string> = { base: 'Erwartet', better: 'Besser', worse: 'Schlechter' }
const percent = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `${n.toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`)
const factor = (n: number | null) => (n === null ? 'keine Kredite' : n.toLocaleString('de-DE', { minimumFractionDigits: 2 }))
const shortMonth = (m: string) => `${m.slice(5)}/${m.slice(2, 4)}`

const describe = (id: string, row: RowPlan, d: PlanData): string => {
  if (row.method === 'percent') return row.percent ? `Vorjahr ${row.percent > 0 ? '+' : ''}${percent(row.percent)}` : 'wie Vorjahr'
  if (row.method === 'year') return `${formatEuro(row.year ?? 0)} im Jahr, ${row.spread === 'even' ? 'gleichmäßig verteilt' : 'verteilt wie im Vorjahr'}`
  if (row.method === 'months') return 'je Monat geplant'
  if (row.method === 'share') return `${percent(row.share)} vom Umsatz`
  if (row.method === 'drivers') return d.drivers.map((x) => `${x.quantity.toLocaleString('de-DE')} ${x.unit} ${x.name} zu ${formatEuro(x.price)}`).join('; ')
  return id === 'steuern_ee' ? `${percent(d.params.taxRate)} vom Ergebnis` : id === 'personal' ? 'aus dem Personalplan' : 'aus den Einzelplänen'
}

/** Line and bars without a chart library, as SVG in the page. */
function chart(r: PlanResult): string {
  const [width, height, left, bottom] = [760, 170, 52, 16]
  const values = [...r.liquidity, ...r.rows.vorl_ergebnis!, 0]
  const low = Math.min(...values)
  const high = Math.max(...values, 1)
  const y = (v: number) => 6 + (1 - (v - low) / (high - low)) * (height - bottom - 6)
  const slot = (width - left) / r.months.length
  const x = (i: number) => left + slot * (i + 0.5)
  const every = Math.ceil(r.months.length / 18)
  const text = (at: number, top: number, content: string, anchor: string) => `<text x="${at.toFixed(1)}" y="${top.toFixed(1)}" font-size="7.5" fill="${ink.muted}" text-anchor="${anchor}">${content}</text>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">
    ${[low, 0, high].map((v) => `<line x1="${left}" x2="${width}" y1="${y(v)}" y2="${y(v)}" stroke="${ink.line}" stroke-width="0.6"/>${text(left - 5, y(v) + 2.5, formatWhole(v), 'end')}`).join('')}
    ${r.rows.vorl_ergebnis!.map((v, i) => `<rect x="${(x(i) - slot * 0.3).toFixed(1)}" width="${(slot * 0.6).toFixed(1)}" y="${Math.min(y(v), y(0)).toFixed(1)}" height="${Math.max(0.5, Math.abs(y(v) - y(0))).toFixed(1)}" fill="#c3cbe6"/>`).join('')}
    <polyline fill="none" stroke="${ink.accent}" stroke-width="1.6" points="${r.liquidity.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/>
    ${r.months.map((m, i) => (i % every ? '' : text(x(i), height - 3, shortMonth(m), 'middle'))).join('')}</svg>`
}

/** Everything a bank wants to see of a plan: result, balance sheet and liquidity, assumptions, debts, scenarios. */
export function planReport(db: Db, c: Client, plan: PlanRow): Report {
  const fy = fiscalYear(db, c.id, plan.fiscalYearId)
  const d = JSON.parse(plan.data) as PlanData
  const r = planResult(db, c.id, plan)
  const first = monthsBetween(fy.start, fy.end) + 1
  const years = Array.from({ length: d.years }, (_, i) => ({ from: i === 0 ? 0 : first + (i - 1) * 12, to: first + i * 12 })).map((y) => ({ ...y, name: r.months[y.from]!.slice(0, 4) === r.months[y.to - 1]!.slice(0, 4) ? r.months[y.from]!.slice(0, 4) : `${r.months[y.from]!.slice(0, 4)}/${r.months[y.to - 1]!.slice(2, 4)}`, figures: planFigures(r, y.from, y.to) }))
  const total = (values: number[], y: { from: number; to: number }) => sum(values.slice(y.from, y.to))
  const shown = bwaRows.filter((row) => r.rows[row.id]!.some((v) => v !== 0))
  const sumRows = (list: { type?: string }[]) => list.flatMap((x, i) => (x.type === 'sum' ? [i] : []))
  const money = (labels: string[]) => labels.map((label) => ({ label, type: 'money' as const }))

  const result: Sheet = { name: 'Ergebnis je Jahr', title: [c.name, plan.name], bold: sumRows(shown), columns: [{ label: 'Zeile', width: 36 }, ...money(years.map((y) => y.name))], rows: shown.map((row) => [row.label, ...years.map((y) => total(r.rows[row.id]!, y))]) }
  const monthly = years.map((y): Sheet => ({ name: `Ergebnis ${y.name.replace('/', '-')} je Monat`, bold: sumRows(shown), columns: [{ label: 'Zeile', width: 32 }, ...money([...r.months.slice(y.from, y.to).map(shortMonth), 'Jahr'])], rows: shown.map((row) => [row.label, ...r.rows[row.id]!.slice(y.from, y.to), total(r.rows[row.id]!, y)]) }))
  const flows = cashRows.filter(([key]) => r.cash[key].some((v) => v !== 0))
  const cash = years.map((y): Sheet => {
    const opening = (i: number) => (i === 0 ? d.opening.cash : r.liquidity[i - 1]!)
    const months = r.months.slice(y.from, y.to)
    return {
      name: `Liquidität ${y.name.replace('/', '-')}`, bold: [0, flows.length + 1, flows.length + 2], columns: [{ label: 'Zahlungen', width: 32 }, ...money([...months.map(shortMonth), 'Jahr'])],
      rows: [['Bestand am Anfang', ...months.map((_, i) => opening(y.from + i)), opening(y.from)], ...flows.map(([key, label]) => [label, ...r.cash[key].slice(y.from, y.to), total(r.cash[key], y)]), ['Bestand am Ende', ...r.liquidity.slice(y.from, y.to), r.liquidity[y.to - 1]!], ['Verfügbar mit Kreditlinie', ...r.liquidity.slice(y.from, y.to).map((v) => v + d.params.creditLine), r.liquidity[y.to - 1]! + d.params.creditLine]],
    }
  })
  const assets = assetRows.filter(([key]) => r.balance[key].some((v) => v !== 0))
  const debts = liabilityRows.filter(([key]) => r.balance[key].some((v) => v !== 0))
  const points = [0, ...years.map((y) => y.to)]
  const balance: Sheet = {
    name: 'Bilanz', bold: [assets.length, assets.length + debts.length + 1], columns: [{ label: 'Position', width: 44 }, ...money(['Beginn', ...years.map((y) => `Ende ${y.name}`)])],
    rows: [...assets.map(([key, label]) => [label, ...points.map((p) => r.balance[key][p]!)]), ['Summe Aktiva', ...points.map((p) => sum(assets.map(([key]) => r.balance[key][p]!)))], ...debts.map(([key, label]) => [label, ...points.map((p) => r.balance[key][p]!)]), ['Summe Passiva', ...points.map((p) => sum(debts.map(([key]) => r.balance[key][p]!)))]],
  }
  const p = d.params
  const assumptions: Sheet = {
    name: 'Annahmen', columns: [{ label: 'Bereich', width: 40 }, { label: 'Annahme', width: 70 }],
    rows: [
      ...bwaRows.filter((row) => row.type === 'accounts' && (r.rows[row.id]!.some((v) => v !== 0) || (d.rows[row.id]?.year ?? 0) !== 0)).map((row) => [row.label, describe(row.id, d.rows[row.id] ?? { method: 'percent' }, d)]),
      ...(d.years > 1 ? [['Folgejahre', `Umsatz ${percent(p.growthRevenue)} und Kosten ${percent(p.growthCosts)} mehr je Jahr`]] : []),
      ['Zahlungsziele', `Kunden zahlen nach ${p.customerDays} Tagen, Lieferanten bekommen ihr Geld nach ${p.supplierDays} Tagen`],
      ['Umsatzsteuer', p.vatMethod === 'none' || p.vatPeriod === 'none' ? 'keine' : `${{ month: 'monatlich', quarter: 'vierteljährlich', year: 'jährlich' }[p.vatPeriod]}, ${p.vatMethod === 'ist' ? 'nach vereinnahmten' : 'nach vereinbarten'} Entgelten${p.vatExtension ? ', mit Dauerfristverlängerung' : ''}`],
      ...(p.creditLine ? [['Kreditlinie', `${formatEuro(p.creditLine)}, ${percent(p.overdraftRate)} Zinsen`]] : []),
      ...(p.withdrawals ? [['Entnahmen', `${formatEuro(p.withdrawals)} im Monat`]] : []),
      ...(p.contribution ? [['Einlage', `${formatEuro(p.contribution)} im ${formatMonth(p.contributionMonth ?? r.months[0]!)}`]] : []),
    ],
  }
  const singles = ([
    { name: 'Personalplan', columns: [{ label: 'Stelle', width: 36 }, { label: 'Anzahl', type: 'number' }, { label: 'Brutto je Monat', type: 'money' }, { label: 'Von', width: 12 }, { label: 'Bis', width: 12 }, ...money(years.map((y) => `Kosten ${y.name}`))], rows: d.staff.map((s, i) => [s.name, s.count, s.pay, s.from ? shortMonth(s.from) : 'Beginn', s.to ? shortMonth(s.to) : 'offen', ...years.map((y) => total(r.staff[i]!.cost, y))]) },
    { name: 'Investitionen', columns: [{ label: 'Gegenstand', width: 36 }, { label: 'Monat', width: 12 }, { label: 'Jahre', type: 'number' }, { label: 'Anschaffung netto', type: 'money' }, ...money(years.map((y) => `Abschreibung ${y.name}`))], rows: d.investments.map((s, i) => [s.name, shortMonth(s.month), s.years, s.amount, ...years.map((y) => total(r.assets[i]!.depreciation, y))]) },
    { name: 'Kredite', columns: [{ label: 'Kredit', width: 36 }, { label: 'Zins', width: 10 }, { label: 'Betrag', type: 'money' }, ...money(years.flatMap((y) => [`Zinsen ${y.name}`, `Tilgung ${y.name}`, `Rest ${y.name}`]))], rows: d.loans.map((s, i) => [`${s.name}${s.existing ? ' (läuft)' : `, ab ${shortMonth(s.start)}`}`, percent(s.rate), s.amount, ...years.flatMap((y) => [total(r.loans[i]!.interest, y), total(r.loans[i]!.repayment, y), r.loans[i]!.rest[y.to - 1]!])]) },
  ] satisfies Sheet[]).filter((s) => s.rows.length)
  const last = years[0]!
  const compared = (['worse', 'base', 'better'] as const).map((name) => ({ name, r: planResult(db, c.id, plan, name) }))
  const scenarios: Sheet = {
    name: 'Szenarien', columns: [{ label: `Jahr ${last.name}`, width: 40 }, ...money(compared.map((x) => scenarioNames[x.name]))],
    rows: [
      ...['umsatz', 'rohertrag', 'betriebsergebnis', 'vorl_ergebnis'].map((id) => [bwaRow(id)!.label, ...compared.map((x) => total(x.r.rows[id]!, last))]),
      ['Bestand am Jahresende', ...compared.map((x) => x.r.liquidity[last.to - 1]!)],
      ['Niedrigster Bestand', ...compared.map((x) => planFigures(x.r, last.from, last.to).low.amount)],
    ],
  }
  const s = d.scenarios
  const scenarioText = (['better', 'worse'] as const).map((n) => `${scenarioNames[n]}: Umsatz ${percent(s[n].revenue)}, Materialpreise ${percent(s[n].material)}, übrige Kosten ${percent(s[n].costs)}, Zahlungsziel der Kunden ${s[n].customerDays >= 0 ? '+' : ''}${s[n].customerDays} Tage.`).join(' ')

  const headline: Content = {
    table: {
      headerRows: 1, widths: ['*', ...years.map(() => 'auto')],
      body: [
        ['In Euro', ...years.map((y) => y.name)].map((text, i) => ({ text, style: 'th', alignment: i ? ('right' as const) : ('left' as const) })),
        ...([
          ['Umsatz', (y) => formatWhole(total(r.rows.umsatz!, y))], ['Ergebnis vor Steuern', (y) => formatWhole(total(r.rows.ergebnis_vor_steuern!, y))], ['Ergebnis', (y) => formatWhole(total(r.rows.vorl_ergebnis!, y))],
          ['Bestand am Jahresende', (y) => formatWhole(r.liquidity[y.to - 1]!)], ['Niedrigster Bestand', (y) => `${formatWhole(y.figures.low.amount)} (${shortMonth(y.figures.low.month)})`],
          ['Eigenkapitalquote', (y) => percent(y.figures.equityRatio)], ['Kapitaldienstdeckung', (y) => factor(y.figures.debtService)], ['Umsatz, der die Kosten deckt', (y) => (y.figures.breakEven === null ? '–' : formatWhole(y.figures.breakEven))],
        ] as [string, (y: (typeof years)[number]) => string][]).map(([label, value]) => [{ text: label }, ...years.map((y) => ({ text: value(y), alignment: 'right' as const }))]),
      ],
    },
    layout: plainTable,
  }
  const content: Content = [
    headline,
    { text: 'Bestand auf Bank und Kasse (Linie) und Ergebnis je Monat (Balken)', style: 'h2' },
    { svg: chart(r), width: 740 },
    ...(plan.note ? [{ text: 'Erläuterungen', style: 'h2' }, { text: plan.note, lineHeight: 1.35 }] : []),
    sheetContent(assumptions, { heading: true, breakBefore: true }),
    ...singles.map((x) => sheetContent(x, { heading: true, wholeEuros: true })),
    sheetContent(result, { heading: true, wholeEuros: true, breakBefore: true }),
    sheetContent(balance, { heading: true, wholeEuros: true, breakBefore: true }),
    sheetContent(scenarios, { heading: true, wholeEuros: true }),
    { text: scenarioText, style: 'muted', margin: [0, 4, 0, 0] },
    ...monthly.map((x) => sheetContent(x, { heading: true, wholeEuros: true, breakBefore: true })),
    ...cash.map((x) => sheetContent(x, { heading: true, wholeEuros: true, breakBefore: true })),
    { text: `Die Planung beruht auf den Annahmen des Unternehmens, Stand ${formatDate(plan.updatedAt.slice(0, 10))}. Kapitaldienstdeckung: Ergebnis, Abschreibungen und Zinsen geteilt durch Zinsen und Tilgung; ab 1,0 sind die Raten aus dem laufenden Geschäft gedeckt.`, style: 'muted', margin: [0, 12, 0, 0] },
  ]
  return { file: `Planung_${plan.name}`, title: 'Unternehmensplanung', subtitle: `${plan.name}, Szenario „${scenarioNames[plan.scenario]}“`, landscape: true, content, sheets: [result, balance, ...monthly, ...cash, ...singles, scenarios, assumptions] }
}
