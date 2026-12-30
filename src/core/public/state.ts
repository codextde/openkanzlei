import { files } from '../../data/public/index.ts'
import type { AccountKind } from '../ledger/types.ts'
import type { VatAccounts } from './vat.ts'

export interface Row {
  nr: string
  label: string
  kind: 'in' | 'out' | 'sum'
  /** Beginnings of account numbers; the longest one wins. */
  accounts?: string[]
  /** Rows of a sum, "-17" is taken off. */
  of?: string[]
}
export interface Position {
  id: string
  label: string
  accounts?: string[]
}
interface FrameAccount {
  nr: string
  name: string
  kind: AccountKind
  bank?: boolean
  cash?: boolean
  asset?: boolean
  bwa?: string
}
export interface Life {
  key: string
  section: string
  group: string
  name: string
  from: number
  to: number
  account: string
}
interface ProductArea {
  nr: string
  name: string
  groups: { nr: string; name: string }[]
}

/** One paragraph of the budget statute. `what` is the sentence up to "wird auf ... festgesetzt". */
export interface StatuteArticle {
  kind: 'loans' | 'commitments' | 'equity' | 'equityState' | 'liquidity' | 'rates' | 'concept' | 'text'
  what?: string
  none?: string
}
/** A gain goes to the first reserve; a loss uses the reserves in this order and the rest is carried forward. */
export type Settling = [reserves: string[], loss: string]
/** What happens to the result at the end of the year: it waits for the decision of the council, or goes to its reserve or loss at once. `total`: from that year on both parts together. */
export type ResultRule = { kind: 'waits'; /** A reserve each for ordinary and extraordinary result. */ split?: boolean; /** A loss above the reserve is carried forward instead of taken off the general reserve. */ carries?: boolean } | { kind: 'direct'; ordinary: Settling; extraordinary: Settling; total: { from: number; accounts: Settling } | null }

/** How a state sets the reminder fee. Amounts in cents. */
export type ReminderFee =
  /** `fee` up to a sum and a share of what is above it. `step`: the claim is first cut to full steps. `withPenalty`: most it may be next to late payment penalties. */
  | { kind: 'share'; upTo: number; fee: number; percent: number; step: number; round: 'down' | 'up' | 'cent'; max: number | null; withPenalty: number | null }
  | { kind: 'table'; steps: { upTo: number | null; fee: number }[] }
  /** The municipality chooses inside the limits; null: the program does not know the limits. */
  | { kind: 'own'; min: number | null; max: number | null }
export interface DunningRule {
  fee: ReminderFee
  /** Days to pay after the reminder has arrived. */
  deadlineDays: number
  law: string
  /** Smaller claims are not reminded. */
  small: number
}

/** Everything that differs between the states. Another state is another file of this shape. */
export interface StateProfile {
  state: string
  name: string
  system: string
  law: string
  /** Day the rules were read. */
  asOf: string
  sources: { name: string; url: string }[]
  /** What the program does not know for this state, in plain words for the page. */
  missing: string[]
  /** Accounts the program needs and the chart of the state leaves open. */
  ownAccounts: string[]
  deadlines: { what: string; when: string; law: string }[]
  /** Beginnings of the accounts by what they hold. */
  classes: Record<'asset' | 'liability' | 'income' | 'expense' | 'receipt' | 'payment', string[]>
  liquid: string[]
  /** Accounts of the asset register, and those of them for assets under construction. */
  register: string[]
  building: string[]
  /** Accounts whose additions are investments. */
  invested: string[]
  /** Receipts and payments for investments. */
  invest: { in: string[]; out: string[] }
  loans: string[]
  /** Accounts of what the municipality owes. */
  owed: string[]
  /** Counter accounts only the program books. */
  counters: string[]
  /** Income that bears late payment penalties: taxes and public charges. */
  penalised: string[]
  /** Rows the program reads out of the statements. */
  rows: {
    income: string[]; expenses: string[]; runningIncome: string[]; runningExpenses: string[]; ordinaryExpenses: string; result: string; ordinary: string | null; extraordinary: string | null; direct: string | null
    currentIn: string; currentOut: string; investIn: string; investOut: string; loansIn: string[]; loansOut: string[]; loans: string[]
    /** Change of the own liquid funds, without foreign money. */
    change: string[]
    /** Current money that stands outside the two sums, such as interest. */
    currentBeside?: string[]
  }
  places: { equity: string; fixed: string[]; claims: string[]; debts: string; /** Where more debt than assets stands on the left; null: the equity turns negative. */ deficit: string | null }
  resultRule: ResultRule
  /** Names of the places a result can go to; null: the state does not know this one. */
  reserves: { equalisation: string | null; general: string; lossCarried: string | null }
  /** Wording of the official forms; {{gemeinde}}, {{tag}}, {{jahr}}, {{satzung}}, {{anzeige}} and {{zustimmung}} are filled in. "-17" in rows is taken off. */
  statuteForm: {
    intro: string; supplementIntro: string; plan: string; supplement: string; resultHead: string; financeHead: string
    result: [label: string, rows: string[]][]; finance: [label: string, rows: string[]][]
    articles: StatuteArticle[]; signatures: ('treasurer' | 'mayor')[]; publication: string
  }
  texts: Record<'statute' | 'supplement' | 'supplementLaw' | 'council' | 'councilOf' | 'resultPlan' | 'financePlan' | 'resultSheet' | 'financeSheet' | 'balance' | 'report' | 'treasury' | 'provisional' | 'carryLaw' | 'overLaw' | 'lockLaw' | 'poolLaw' | 'commitmentLaw' | 'separationLaw' | 'dailyLaw' | 'reliefLaw' | 'feeLaw' | 'livesLaw', string>
  result: Row[]
  resultNotes: Row[]
  /** Internal charges, shown for a part of the municipality only. Empty: they have a row in the statement itself. */
  internal: Row[]
  finance: Row[]
  foreign: { in: string[]; out: string[] }
  unclear: { in: string[]; out: string[] }
  balance: { assets: Position[]; liabilities: Position[] }
  deficit: string | null
  /** Finance account for money in and out against a balance sheet account. */
  flows: Record<string, [string, string]>
  /** Beginnings of income and expense accounts whose finance account has the same digits behind the first one. */
  twins: string[]
  accounts: Record<
    | 'opening' | 'flowContra' | 'unclearIn' | 'unclearOut' | 'foreign' | 'foreignIn' | 'foreignOut' | 'result' | 'generalReserve' | 'equalisation' | 'lossCarried' | 'bank' | 'cash' | 'surcharge' | 'allowance' | 'allowancePublic' | 'allowancePrivate'
    | 'payable' | 'transferPayable' | 'depreciation' | 'retirement' | 'disposalIncome' | 'feeReserve' | 'feeReserveIncome' | 'feeReserveCost' | 'receivableTax' | 'receivableFee' | 'receivableContribution'
    | 'receivableTransfer' | 'receivablePublic' | 'receivablePrivate' | 'grantIncome' | 'contributionIncome' | 'otherGrantIncome', string>
  /** Where the state tells depreciation and sales apart by the kind of asset, by beginning of the asset account. */
  byAsset: Record<string, { depreciation: string; disposalIncome: string; retirement: string }>
  claims: Record<string, string>
  debts: Record<string, string>
  grantIncome: Record<string, string>
  reclassNegative: Record<string, string>
  /** cutPercent 0: the state knows no global cut. materiality null: the council sets the amount itself. */
  budget: { checked: string[]; exempt: string[]; cutPercent: number; years: number; materiality: number | null }
  /** What a notice names as its basis in the law, by levy; the rates add the statutes of the town. */
  noticeLaws: Record<string, string>
  levies: Record<string, string>
  dunning: DunningRule
  /** Interest on deferred local levies; property and trade tax follow the AO everywhere. aboveBase null: as in the AO. null: the program does not know the rule. */
  deferral: { aboveBase: number | null; law: string } | null
  /** Longest period a fee is calculated for and when a surplus goes back to the payers. null: the program does not know the rule. */
  feePeriod: { years: number; back: string; shortfall: 'sollen' | 'können' } | null
  remedy: { title: string; text: string; law: string }
  frame: FrameAccount[]
  lives: Life[]
  livesSource: string
  areas: ProductArea[]
  /** Loaded by the town from its own documents. */
  own?: true
  /** Accounts for VAT and wages of such a chart; the program knows those of the shipped ones. */
  vat?: VatAccounts
  payroll?: Record<string, string>
}

export const states = Object.fromEntries(files.map(([rules, accounts, products, lives]) => [rules.state, { ...rules, frame: accounts, areas: products.areas, lives: lives.items, livesSource: lives.source }])) as unknown as Record<string, StateProfile>
export const shipped = Object.keys(states)
/** Why the program carries no chart and forms for these states. */
const city = 'Der Stadtstaat wirtschaftet nach seinem Landeshaushaltsrecht und nicht nach einer Gemeindehaushaltsverordnung.'
export const notShipped: Record<string, string> = {
  SH: 'Schleswig-Holstein veröffentlicht den geltenden Kontenrahmen und die Muster nur in seinem Rechtsportal, und das lässt automatische Abrufe nicht zu.',
  TH: 'Thüringen veröffentlicht die Muster für Rechnungen und Bilanz nur in seinem Rechtsportal, und das lässt automatische Abrufe nicht zu.',
  SL: 'Die Seiten des Saarlandes lassen automatische Abrufe nicht zu.',
  BE: city, HB: city, HH: city,
}

/** The value of the longest key that starts the account number. */
export function byPrefix<T>(table: Record<string, T>, nr: string): T | undefined {
  for (let i = nr.length; i > 0; i--) if (nr.slice(0, i) in table) return table[nr.slice(0, i)]
  return undefined
}

/** Row or position an account belongs to. */
export function placeOf(rows: { accounts?: string[] }[], nr: string): number {
  let best = -1
  let length = 0
  rows.forEach((row, i) => {
    for (const start of row.accounts ?? []) if (start.length > length && nr.startsWith(start)) (best = i), (length = start.length)
  })
  return best
}
