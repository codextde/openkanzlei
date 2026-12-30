import { type Cents, sum } from '../../money.ts'
import type { ReportAccount } from '../../reports/statements.ts'
import { hgbElement, mapAccount } from './mapping.ts'
import type { Position, ReportForm, TaxForm, Taxonomy } from './taxonomy.ts'

/** One balance sheet for both purposes, commercial balance sheet with reconciliation, or tax balance sheet. */
export type Standard = 'HAOE' | 'HGBM' | 'AO'
export const standards: Record<Standard, string> = { HAOE: 'Einheitsbilanz', HGBM: 'Handelsbilanz mit Überleitungsrechnung', AO: 'Steuerbilanz' }

export interface BookedAccount extends Pick<ReportAccount, 'nr' | 'name' | 'kind' | 'auto'> {
  /** Position of the HGB statement it stands in. */
  hgb: string
  /** Debit minus credit. */
  amount: Cents
  /** Known position, for books without the accounts of a chart. */
  element?: string
}
/** One difference between commercial and tax books; amounts are tax minus commercial, debit minus credit. */
export interface Matter {
  title: string
  current: BookedAccount[]
  /** Opening differences from earlier years. */
  previous: BookedAccount[]
}
export interface PartnerLine {
  /** Key of the partner in the master data. */
  key: string
  liability: 'unlimited' | 'limited'
  /** FK fixed, KK limited partner's capital, VK variable, VVK losses carried forward. */
  kind: 'FK' | 'KK' | 'VK' | 'VVK' | 'netIncomeLoss'
  opening: Cents
  deposits: Cents
  withdrawals: Cents
  transfers: Cents
  share: Cents
}
export interface EbilanzInput {
  taxonomy: Taxonomy
  form: ReportForm
  /** A partner's special balance sheet: only here special income and claims against the partnership may stand. */
  special?: boolean
  standard: Standard
  accounts: BookedAccount[]
  /** Element by account, set by hand. */
  exceptions: Record<string, string>
  /** The balance sheet shows a Bilanzgewinn instead of profit and retained earnings. */
  balanceProfit: boolean
  /** Capital at the end of last year, and what the owners put in and took out this year. */
  capital: { previous: Cents; adjustment: Cents; withdrawals: Cents; contributions: Cents }
  partners: PartnerLine[]
  /** Additions and deductions outside the balance sheet by element (sole traders, partnerships). */
  corrections: Record<string, Cents>
  matters: Matter[]
}

export interface Proof {
  element: string
  nr: string | null
  name: string
  /** In the sign of the element. */
  amount: Cents
}
export interface Transfer {
  title: string
  current: [element: string, amount: Cents][]
  previous: [element: string, amount: Cents][]
}
export interface Placement {
  nr: string
  name: string
  hgb: string
  amount: Cents
  element: string | null
  source: 'exception' | 'rule' | 'wide' | 'none'
}
export interface Ebilanz {
  form: ReportForm
  special?: boolean
  standard: Standard
  parts: string[]
  /** Reported amounts, sums included. */
  values: Map<string, Cents>
  /** Required but not derivable from the books. */
  nil: Set<string>
  proofs: Proof[]
  transfers: Transfer[]
  partners: PartnerLine[]
  placements: Placement[]
  profit: Cents
}

const adjustment = 'bs.eqLiab.equity.netIncome.taxBalanceGenerally'
const deficitAssets = 'bs.ass.deficitNotCoveredByCapital'
const deficitEquity = 'bs.eqLiab.equity.deficitNotCoveredByCapital'

/** Adds every value to its sums along the calculation network. */
export function rollUp(positions: Position[], leaves: Map<string, Cents>): Map<string, Cents> {
  const values = new Map(leaves)
  for (const p of [...positions].reverse()) {
    const value = values.get(p.id)
    if (value === undefined || !p.calc || !p.parent) continue
    values.set(p.parent, (values.get(p.parent) ?? 0) + p.calc * value)
  }
  return values
}

/** Values in the reading order of the taxonomy. */
const ordered = (positions: Position[], values: Map<string, Cents>) => new Map(positions.flatMap((p) => (values.has(p.id) ? [[p.id, values.get(p.id)! || 0] as const] : [])))

export function buildEbilanz(input: EbilanzInput): Ebilanz {
  const { taxonomy, form, standard } = input
  // A partner's capital stands where a sole trader has his (technical guide, B.17.3).
  const chartForm: TaxForm = form === 'MU' ? 'EU' : form
  const positions = taxonomy.positions.filter((p) => p.statement !== 'gcd')
  const byId = new Map(positions.map((p) => [p.id, p]))
  const signed = (element: string, debit: Cents) => (byId.get(element)?.balance === 'debit' ? debit : -debit)

  const placements: Placement[] = []
  const place = (a: BookedAccount): string | null => {
    const exception = a.element ?? input.exceptions[a.nr]
    if (exception && byId.has(exception)) return exception
    return mapAccount(a, a.hgb, chartForm, taxonomy.version)?.element ?? null
  }
  const leaves = new Map<string, Cents>()
  const add = (element: string, amount: Cents) => void leaves.set(element, (leaves.get(element) ?? 0) + amount)
  const proofs: Proof[] = []
  for (const a of input.accounts) {
    const exception = input.exceptions[a.nr]
    const element = place(a)
    const wide = !exception && !a.element && mapAccount(a, a.hgb, chartForm, taxonomy.version)?.wide
    placements.push({ nr: a.nr, name: a.name, hgb: a.hgb, amount: a.amount, element, source: exception ? 'exception' : !element ? 'none' : wide ? 'wide' : 'rule' })
    if (!element) continue
    add(element, signed(element, a.amount))
    proofs.push({ element, nr: a.nr, name: a.name, amount: signed(element, a.amount) })
  }

  const inResult = (a: BookedAccount) => a.hgb.startsWith('guv.') && !a.hgb.startsWith('guv.verwendung')
  const profit = -sum(input.accounts.filter(inResult).map((a) => a.amount)) || 0
  const appropriated = -sum(input.accounts.filter((a) => a.hgb.startsWith('guv.verwendung')).map((a) => a.amount)) || 0
  if (input.balanceProfit) {
    const element = hgbElement('passiva.A.BG', chartForm)!
    add(element, profit + appropriated)
    add('incomeUse.gainLoss.netIncome', profit)
    proofs.push({ element, nr: null, name: 'Ergebnis nach Verwendung', amount: profit + appropriated }, { element: 'incomeUse.gainLoss.netIncome', nr: null, name: 'Jahresergebnis laut GuV', amount: profit })
  } else {
    const element = hgbElement('passiva.A.V', chartForm)!
    add(element, profit)
    proofs.push({ element, nr: null, name: 'Jahresergebnis laut GuV', amount: profit })
  }
  const equity = rollUp(positions, new Map([...leaves].filter(([id]) => id.startsWith('bs.eqLiab.equity')))).get('bs.eqLiab.equity') ?? 0
  if (equity < 0) coverDeficit(input, equity, add, leaves, proofs)

  add('BVV.profitLoss.assetsCurrentYear', equity)
  add('BVV.profitLoss.assetsPreviousYear.assets', input.capital.previous)
  if (input.capital.adjustment) add('BVV.profitLoss.assetsPreviousYear.capAdjustments', input.capital.adjustment)
  if (input.capital.withdrawals) add('BVV.profitLoss.withdrawalDistrib', input.capital.withdrawals)
  if (input.capital.contributions) add('BVV.profitLoss.contribution', input.capital.contributions)

  const transfers = input.matters.map((m) => transferOf(m, positions, place, signed))
  if (form !== 'KSt') {
    const difference = sum(transfers.flatMap((t) => t.current.filter(([id]) => id === 'is.netIncome').map(([, amount]) => amount)))
    add('fpl.netIncome', profit + difference)
    for (const [id, amount] of Object.entries(input.corrections)) if (amount) add(id, amount)
    if (form === 'PG' || form === 'MU') add('fplgm.net', rollUp(positions, leaves).get('fpl') ?? 0)
  }

  const values = ordered(positions, rollUp(positions, leaves))
  for (const id of ['bs.ass', 'bs.eqLiab', 'is.netIncome']) if (!values.has(id)) values.set(id, 0)
  for (const [id, amount] of values) if (amount === 0 && !leaves.has(id) && !['bs.ass', 'bs.eqLiab', 'is.netIncome', 'BVV.profitLoss'].includes(id) && !hasReportedChild(id, positions, values)) values.delete(id)

  const parts = ['B', 'GuV', 'BVV', 'KS', ...(input.balanceProfit ? ['EV'] : []), ...(transfers.length ? ['STU'] : []), ...(form !== 'KSt' ? ['SGE'] : []), ...(form === 'PG' ? ['SGEP', 'KKE'] : form === 'MU' ? ['SGEP'] : [])]
  return { form, special: input.special, standard, parts, values, nil: requiredWithoutValue(positions, values, input), proofs: proofs.filter((p) => values.has(p.element)), transfers, partners: input.partners, placements, profit }
}

const hasReportedChild = (id: string, positions: Position[], values: Map<string, Cents>) => positions.some((p) => p.parent === id && values.has(p.id))

/** Negative capital moves to the assets side (§ 268 Abs. 3, § 264c Abs. 2 HGB); capital becomes zero. */
function coverDeficit(input: EbilanzInput, equity: Cents, add: (id: string, amount: Cents) => void, leaves: Map<string, Cents>, proofs: Proof[]): void {
  add(deficitEquity, -equity)
  proofs.push({ element: deficitEquity, nr: null, name: 'Ausweis auf der Aktivseite', amount: -equity })
  const name = 'Nicht durch Eigenkapital gedeckter Fehlbetrag'
  if (input.form === 'EU' || input.form === 'MU') {
    const own = 'bs.eqLiab.equity.subscribed'
    for (const [id, amount] of [...leaves].filter(([id]) => id.startsWith(`${own}.privateAccountSP.`))) {
      const element = id.replace(own, deficitAssets)
      add(element, -amount)
      proofs.push({ element, nr: null, name, amount: -amount })
    }
    return
  }
  const element = input.form === 'KSt' ? deficitAssets : `${deficitAssets}.${input.partners.some((p) => p.liability === 'unlimited') ? 'lossUnlimitedLiablePartnerS' : 'lossLimitedLiablePartnerS'}`
  add(element, -equity)
  proofs.push({ element, nr: null, name, amount: -equity })
}

/** Differences of one matter on every position they touch, sums included, with the counter value in the capital. */
function transferOf(matter: Matter, positions: Position[], place: (a: BookedAccount) => string | null, signed: (id: string, debit: Cents) => Cents): Transfer {
  const side = (accounts: BookedAccount[], counter: string, withResult: boolean): [string, Cents][] => {
    const leaves = new Map<string, Cents>()
    let capital = 0
    for (const a of accounts) {
      const isResult = a.hgb.startsWith('guv.')
      const isCapital = a.hgb.startsWith('passiva.A')
      if (!isResult && !isCapital) capital += a.amount
      const element = isCapital || (isResult && !withResult) ? null : place(a)
      if (element) leaves.set(element, (leaves.get(element) ?? 0) + signed(element, a.amount))
    }
    if (capital) leaves.set(counter, capital)
    return [...ordered(positions, rollUp(positions, leaves))].filter(([, amount]) => amount !== 0)
  }
  return { title: matter.title, current: side(matter.current, `${adjustment}.transferDiffTaxAccounts`, true), previous: side(matter.previous, `${adjustment}.finalPrev`, false) }
}

const statementPart: Partial<Record<Position['statement'], string>> = { bs: 'B', is: 'GuV', bvv: 'BVV', incomeUse: 'EV', fpl: 'SGE', fplgm: 'SGEP' }

/** Whether a position may be sent for this legal form and kind of balance sheet. The P&L always uses the total cost format. */
export function allowed(p: Position, form: ReportForm, standard: Standard, special = false): boolean {
  return (form === 'MU' ? p.forms.length > 0 : p.forms.includes(form)) && p.format !== 'UKV' && (special || !p.special) && !p.notFor?.includes(standard === 'HGBM' ? 'handelsrechtlich' : 'steuerlich')
}

function requiredWithoutValue(positions: Position[], values: Map<string, Cents>, input: EbilanzInput): Set<string> {
  const sent = new Set(['bs', 'is', 'bvv', ...(input.balanceProfit ? ['incomeUse'] : []), ...(input.form !== 'KSt' ? ['fpl'] : []), ...(input.form === 'PG' || input.form === 'MU' ? ['fplgm'] : [])])
  const byId = new Map(positions.map((p) => [p.id, p]))
  const nil = new Set<string>()
  for (const p of positions) {
    if (!sent.has(p.statement) || !statementPart[p.statement] || (p.must !== 'field' && p.must !== 'sum') || values.has(p.id) || !allowed(p, input.form, input.standard, input.special)) continue
    for (let q: Position | undefined = p; q && !values.has(q.id) && !nil.has(q.id); q = q.parent ? byId.get(q.parent) : undefined) {
      if (!q.abstract && q.type === 'monetary') nil.add(q.id)
    }
  }
  return nil
}
