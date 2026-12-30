import type { Content, TableCell } from 'pdfmake/interfaces'
import { z } from 'zod'
import { formatDate, year } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import type { StatuteArticle } from '../../../core/public/state.ts'
import { moneyCell, plainTable } from '../../pdf.ts'
import { fiscalYear } from '../clients/index.ts'
import { type Books, fiscalYearOf, named, stored } from './base.ts'
import { type BudgetRow, budgetsOf } from './funds.ts'
import { multipliers } from './levies.ts'
import { statuteTotals } from './plan.ts'
import { balanceAmounts, balanceSheet } from './statements.ts'

const article = (nr: number, content: Content): Content => ({ stack: [{ text: `§ ${nr}`, alignment: 'center', bold: true, margin: [0, 10, 0, 4] }, content], unbreakable: true })
const lines = (rows: [string, number][]): Content => ({ table: { widths: ['*', 'auto'], body: rows.map(([label, amount]): TableCell[] => [label, moneyCell(amount)]) }, layout: plainTable })
type Totals = ReturnType<typeof statuteTotals>
const resultRows = (t: Totals): [string, number][] => [...t.resultRows, ...(t.cut ? [['abzüglich globaler Minderaufwand', t.cut] as [string, number]] : [])]

/** Budget statute and supplementary statute in the wording of the forms of the state. */
export function statuteContent(b: Books, budget: BudgetRow): Content[] {
  const fy = fiscalYear(b.db, b.clientId, budget.fiscalYearId)
  const y = year(fy.start)
  const { texts, statuteForm: form } = b.profile
  const materiality = b.config.materiality ?? b.profile.budget.materiality
  const all = budgetsOf(b, fy.id).filter((x) => x.nr <= budget.nr)
  const now = statuteTotals(b, all)
  const before = budget.nr ? statuteTotals(b, all.filter((x) => x.nr < budget.nr)) : null
  const limitBefore = all.at(-2)?.liquidityLimit ?? 0
  const town = named(b.client.name, 'der')
  const name = budget.nr ? texts.supplement : texts.statute
  const fill = (text: string) => text.replaceAll('{{gemeinde}}', town).replaceAll('{{tag}}', budget.adoptedOn ? formatDate(budget.adoptedOn) : '[Datum des Beschlusses]').replaceAll('{{jahr}}', String(y)).replaceAll('{{zustimmung}}', materiality === null ? '[Betrag]' : formatEuro(materiality)).replaceAll('{{satzung}}', name).replaceAll('{{anzeige}}', budget.notifiedOn ? formatDate(budget.notifiedOn) : '[Datum der Anzeige]')

  const rates = budget.status === 'draft' ? currentRates(b, fy.start) : stored(z.record(z.string(), z.number()), budget.rates, {})
  const changed = (a: StatuteArticle, old: number, next: number) => fill(before && old === next ? `${a.what} wird nicht geändert.` : before ? `${a.what} wird von bisher ${formatEuro(old)} auf ${formatEuro(next)} neu festgesetzt.` : next || !a.none ? `${a.what} wird auf ${formatEuro(next)} festgesetzt.` : a.none)
  const content: Record<StatuteArticle['kind'], (a: StatuteArticle) => Content> = {
    loans: (a) => ({ text: changed(a, before?.loans ?? 0, now.loans) }),
    commitments: (a) => ({ text: changed(a, before?.commitments ?? 0, now.commitments) }),
    liquidity: (a) => ({ text: changed(a, limitBefore, budget.liquidityLimit) }),
    equity: () => ({ text: reserveText(b, fy, now.result) }),
    equityState: (a) => ({ stack: [{ text: fill(a.what!), margin: [0, 0, 0, 4] }, lines(equityStates(b, y, now.result))] }),
    rates: (a) => ({ stack: [{ text: fill(a.what!), margin: [0, 0, 0, 4] }, Object.keys(rates).length ? { table: { widths: ['*', 'auto'], body: Object.entries(rates).map(([key, value]): TableCell[] => [multipliers[key] ?? key, { text: `${value.toLocaleString('de-DE')} v. H.`, alignment: 'right' }]) }, layout: plainTable } : { text: 'Es sind noch keine Hebesätze hinterlegt.', color: '#62646b' }] }),
    concept: (a) => ({ text: budget.concept || a.none! }),
    text: (a) => ({ text: fill(a.what!) }),
  }
  const signers = { treasurer: ['Aufgestellt', b.config.treasurer || b.profile.texts.treasury], mayor: ['Bestätigt', b.config.mayor || 'Bürgermeisteramt'] }

  return [
    { text: `${budget.nr ? `${budget.nr}. ${name}` : name} ${town} für das Haushaltsjahr ${y}`, fontSize: 13, bold: true, margin: [0, 0, 0, 8] },
    ...(budget.status === 'draft' ? [{ text: 'Entwurf', color: '#62646b', margin: [0, 0, 0, 6] as [number, number, number, number] }] : []),
    { text: fill(budget.nr ? form.supplementIntro : form.intro) },
    article(1, before
      ? { stack: [{ text: fill(form.supplement), margin: [0, 0, 0, 4] }, supplementTable([...resultRows(before), ...before.financeRows], [...resultRows(now), ...now.financeRows])] }
      : { stack: [{ text: fill(form.plan), margin: [0, 0, 0, 4] }, { text: form.resultHead, margin: [0, 4, 0, 2] }, lines(resultRows(now)), { text: form.financeHead, margin: [0, 8, 0, 2] }, lines(now.financeRows)] }),
    ...form.articles.map((a, k) => article(k + 2, content[a.kind](a))),
    { unbreakable: true, margin: [0, 28, 0, 0], columns: form.signatures.map((s) => ({ stack: [{ text: '______________________________' }, { text: form.signatures.length > 1 ? signers[s].join(': ') : signers[s][1]! }] })) },
    ...(budget.status === 'draft' ? [] : [{ unbreakable: true, margin: [0, 24, 0, 0] as [number, number, number, number], stack: [{ text: `Bekanntmachung der ${name}`, style: 'h2' }, { text: fill(form.publication) }, { text: `${b.client.city ?? ''}, den ${budget.publishedOn ? formatDate(budget.publishedOn) : '[Datum der Bekanntmachung]'}`, margin: [0, 8, 0, 0] as [number, number, number, number] }] }]),
  ]
}
function reserveText(b: Books, fy: Parameters<typeof balanceAmounts>[1], result: number): string {
  const deficit = Math.max(0, -result)
  if (!deficit) return 'Eine Inanspruchnahme des Eigenkapitals ist nicht vorgesehen.'
  const fromReserve = Math.min(deficit, Math.max(0, -(balanceAmounts(b, fy).get(b.profile.accounts.equalisation) ?? 0)))
  return [`Die Inanspruchnahme der Ausgleichsrücklage aufgrund des voraussichtlichen Jahresergebnisses im Ergebnisplan wird auf ${formatEuro(fromReserve)} festgesetzt.`, deficit > fromReserve ? ` Die Verringerung der allgemeinen Rücklage wird auf ${formatEuro(deficit - fromReserve)} festgesetzt.` : ''].join('')
}
/** Equity at the end of the last two years as booked, and at the end of the year planned. */
function equityStates(b: Books, y: number, result: number): [string, number][] {
  const at = (n: number) => {
    const fy = fiscalYearOf(b, n)
    return fy ? balanceSheet(b, fy).liabilities.find((p) => p.id === b.profile.places.equity)!.value : null
  }
  const [first, last] = [at(y - 2), at(y - 1)]
  return [...(first === null ? [] : [[`zum 31. Dezember ${y - 2}`, first] as [string, number]]), ...(last === null ? [] : [[`zum 31. Dezember ${y - 1}, voraussichtlich`, last] as [string, number]]), [`zum 31. Dezember ${y}, geplant`, (last ?? 0) + result]]
}
/** Multipliers in force on a day. */
export function currentRates(b: Books, day: string): Record<string, number> {
  return Object.fromEntries(Object.keys(multipliers).flatMap((key) => {
    const value = b.db.value<number>('SELECT value FROM publicRates WHERE clientId = ? AND key = ? AND validFrom <= ? ORDER BY validFrom DESC LIMIT 1', [b.clientId, key, day])
    return value === null ? [] : [[key, value]]
  }))
}
function supplementTable(before: [string, number][], now: [string, number][]): Content {
  const head = ['', 'bisher', 'erhöht um', 'vermindert um', 'nunmehr'].map((text, k): TableCell => ({ text, style: 'th', alignment: k ? 'right' : 'left' }))
  return { table: { headerRows: 1, widths: ['*', 'auto', 'auto', 'auto', 'auto'], body: [head, ...now.map(([label, amount]): TableCell[] => {
    const old = before.find(([l]) => l === label)?.[1] ?? 0
    return [label, moneyCell(old), moneyCell(Math.max(0, amount - old)), moneyCell(Math.max(0, old - amount)), moneyCell(amount)]
  })] }, layout: plainTable }
}
