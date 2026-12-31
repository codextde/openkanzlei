import { type Cents, sum } from '../../../core/money.ts'
import type { TaxStep } from '../../../core/tax/est.ts'
import { taxDuties } from '../../../core/tax/legalForms.ts'
import { taxOffice } from '../../../core/elster/taxnumber.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { jsonText } from '../../rows.ts'
import { bookFigures, fiscalYearsOf } from './books.ts'
import { gewstFigures, suggest } from './corporate.ts'
import { farmBooks, ownProfit } from './farmBooks.ts'
import { type IncomeKind, incomeKinds, soleForm } from './forms/fest.ts'
import { type Data, only, Reader, type Suggestions } from './forms/types.ts'
import type { Hint } from './hints.ts'
import { homeOfficeOf, ownIncome, paysTradeTax } from './incomeKind.ts'
import type { Allocation } from './partners.ts'

export const isSole = (c: Pick<Client, 'legalForm'>): boolean => taxDuties[c.legalForm].income === 'est'
/** § 180 Abs. 1 Satz 1 Nr. 2 Buchst. b AO: farms, trades and free professions of one person, not letting or capital. */
export const mayAssess = (db: Db, c: Client): boolean => {
  const own = isSole(c) ? ownIncome(db, c) : null
  return own !== null && ['trade', 'free', 'farm'].includes(own.kind)
}
/** The office of the home is not the one of the business. */
export const mustAssess = (db: Db, c: Client): boolean => {
  const home = homeOfficeOf(c)
  return Boolean(home && c.taxOffice && home !== c.taxOffice) && mayAssess(db, c)
}
export const officeName = (nr: string | null): string => (nr ? (taxOffice(nr)?.name ?? nr) : '')

/** Private clients whose income tax return takes its profit from the books of this one, with another tax office. */
export const ownersElsewhere = (db: Db, c: Client): { id: number; name: string; taxOffice: string }[] =>
  !c.taxOffice || !mayAssess(db, c) ? [] : db.all(
    `SELECT DISTINCT o.id, o.name, o.taxOffice FROM taxReturns r JOIN clients o ON o.id = r.clientId, json_each(${jsonText('r.data')}) g, json_each(g.value) i
     WHERE r.kind = 'est' AND o.id <> $id AND o.taxOffice IS NOT NULL AND o.taxOffice <> '' AND o.taxOffice <> $office AND (g.key LIKE 'business:%' OR g.key LIKE 'farm:%') AND json_extract(i.value, '$.values.client') = $id`, { id: c.id, office: c.taxOffice })

export const firstOwner = (c: Client): Data => ({ owner: [{ id: only, values: {} }] })

function soleSuggestions(db: Db, c: Client, year: number): Suggestions {
  const list: Suggestions = {}
  const own = ownIncome(db, c)
  if (own) suggest(list, 'result', 'kind', own.kind, own.source)
  const years = fiscalYearsOf(db, c.id, year)
  if (own?.kind === 'farm') {
    const farm = farmBooks(db, c, year)
    for (const [field, value] of [['profit', farm?.current], ['ending', farm?.endingShare], ['beginning', farm?.beginningShare], ['saleGain', farm?.gains]] as const) suggest(list, 'result', field, value, farm?.source ?? '')
  } else if (years.length) {
    const profit = ownProfit(db, c, year, years)
    if (profit) suggest(list, 'result', 'profit', profit.profit, profit.source)
  }
  if (paysTradeTax(db, c)) {
    const { result } = gewstFigures(db, c, year)
    suggest(list, 'trade', 'base', result.base, `Gewerbesteuer ${year}`)
    suggest(list, 'trade', 'paid', result.tax, `Gewerbesteuer ${year}`)
  }
  if (years.length) {
    const { addBacks } = bookFigures(db, c, years)
    for (const [field, value] of [['donations', addBacks.donations], ['capitalTax', addBacks.capitalTax], ['soli', addBacks.capitalSoli]] as const) suggest(list, 'credits', field, value.amount, `Buchführung, Konto ${value.accounts.map((a) => a.nr).join(', ')}`)
  }
  const master = 'Stammdaten'
  suggest(list, 'owner', 'name', c.contact ?? c.name, master)
  suggest(list, 'owner', 'taxId', c.taxId, master)
  suggest(list, 'owner', 'office', officeName(homeOfficeOf(c)), 'Finanzamt des Wohnsitzes')
  return list
}

export const soleReader = (db: Db, c: Client, year: number, data: Data): Reader => new Reader(soleForm, data, soleSuggestions(db, c, year))

/** One person, one figure: nothing to share out. */
export function soleAssessment(r: Reader): Allocation {
  const result = r.one('result')
  const kind = (result.text('kind') || 'trade') as IncomeKind
  const law = { trade: '§ 15 EStG', free: '§ 18 EStG', farm: '§ 13 EStG' }[kind as 'trade'] ?? '§ 2 Abs. 1 EStG'
  const [profit, gain] = [result.money('profit'), result.money('saleGain')]
  const steps: TaxStep[] = []
  const add = (label: string, of: string, amount: Cents) => void steps.push({ step: steps.length + 1, label, law: of, amount })
  if (kind === 'farm' && (result.money('ending') || result.money('beginning'))) {
    add('Anteil aus dem Wirtschaftsjahr, das im Jahr endet', '§ 4a Abs. 2 Nr. 1 EStG', result.money('ending'))
    add('Anteil aus dem Wirtschaftsjahr, das im Jahr beginnt', '§ 4a Abs. 2 Nr. 1 EStG', result.money('beginning'))
  }
  add('Laufender Gewinn', law, profit)
  if (gain) add('Gewinn aus Verkauf oder Aufgabe des Betriebs', kind === 'farm' ? '§ 14 EStG' : kind === 'free' ? '§ 18 Abs. 3 EStG' : '§ 16 EStG', gain)
  add('Gesondert festzustellen', '§ 180 Abs. 1 Satz 1 Nr. 2 Buchst. b AO', sum([profit, gain]))
  const parts = result.money('ending') + result.money('beginning')
  return { kind, profit, total: profit, incomes: [{ kind, amount: profit + gain }], partners: [], steps, warnings: kind === 'farm' && parts && parts !== profit ? ['Die Anteile der beiden Wirtschaftsjahre ergeben zusammen nicht den laufenden Gewinn.'] : [] }
}

export function soleHints(db: Db, c: Client, year: number, r: Reader, add: (level: Hint['level'], topic: string, text: string) => void): void {
  const own = ownIncome(db, c)
  if (!mayAssess(db, c)) add('wrong', 'gewinn', `Einkünfte aus ${own ? incomeKinds[own.kind] : 'dieser Art'} werden bei einer Person nicht gesondert festgestellt (§ 180 Abs. 1 Satz 1 Nr. 2 Buchst. b AO).`)
  const owner = r.one('owner')
  if (!owner.has('office')) add('check', 'inhaber', 'Das Finanzamt des Wohnsitzes fehlt. Es steht unter „Steuererklärungen“ bei der Einkunftsart, dann gilt es für jedes Jahr.')
  else if (!mustAssess(db, c)) add('check', 'inhaber', 'Eine gesonderte Feststellung gibt es nur, wenn für den Betrieb und den Wohnsitz verschiedene Finanzämter zuständig sind. In den Stammdaten ist es dasselbe.')
  else add('tip', 'inhaber', 'Liegen Betrieb und Wohnung in derselben Gemeinde, ist oft das Finanzamt des Betriebs auch für die Einkommensteuer zuständig (§ 19 Abs. 3 AO). Dann entfällt die Feststellung.')
  if (!owner.has('street') || !owner.has('city')) add('check', 'inhaber', 'Die private Anschrift fehlt.')
  if (own?.kind === 'farm') for (const text of farmBooks(db, c, year)?.hints ?? []) add('check', 'gewinn', text)
}
