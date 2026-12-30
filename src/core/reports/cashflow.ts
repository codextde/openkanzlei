import { type Cents, sum } from '../money.ts'
import type { ReportAccount } from './statements.ts'

/** What moved on an account between two days, opening balances left out. */
export interface Movement {
  account: ReportAccount
  debit: Cents
  credit: Cents
  /** Fixed assets: parts of debit minus credit that are depreciation and write-ups, or book values of what was sold. */
  written?: Cents
  disposed?: Cents
}
export type CashSection = 'operating' | 'investing' | 'financing' | 'fund'
export interface CashAccount {
  nr: string
  name: string
  amount: Cents
}
export interface CashRow {
  id: string
  section: CashSection
  label: string
  amount: Cents
  sum?: boolean
  accounts: CashAccount[]
}

const lines = [
  ['result', 'operating', 'Periodenergebnis'],
  ['depreciation', 'operating', 'Abschreibungen abzüglich Zuschreibungen auf das Anlagevermögen'],
  ['provisions', 'operating', 'Zunahme/Abnahme der Rückstellungen'],
  ['assets', 'operating', 'Zunahme/Abnahme der Vorräte, Forderungen und anderer Aktiva'],
  ['liabilities', 'operating', 'Zunahme/Abnahme der Verbindlichkeiten aus L+L und anderer Passiva'],
  ['disposalGain', 'operating', 'Gewinn/Verlust aus dem Abgang von Anlagevermögen'],
  ['interest', 'operating', 'Zinsaufwendungen und Zinserträge'],
  ['participation', 'operating', 'Beteiligungserträge'],
  ['taxExpense', 'operating', 'Ertragsteueraufwand'],
  ['taxPaid', 'operating', 'Ertragsteuerzahlungen'],
  ['disposals', 'investing', 'Einzahlungen aus Abgängen des Anlagevermögens'],
  ['investIntangible', 'investing', 'Auszahlungen für immaterielles Anlagevermögen'],
  ['investTangible', 'investing', 'Auszahlungen für Sachanlagen'],
  ['investFinancial', 'investing', 'Auszahlungen für Finanzanlagen'],
  ['grants', 'investing', 'Zuschüsse und Zulagen'],
  ['interestReceived', 'investing', 'Erhaltene Zinsen'],
  ['dividendsReceived', 'investing', 'Erhaltene Dividenden und Beteiligungserträge'],
  ['equityIn', 'financing', 'Einzahlungen von Gesellschaftern oder Inhabern'],
  ['equityOut', 'financing', 'Auszahlungen an Gesellschafter oder Inhaber'],
  ['loansTaken', 'financing', 'Aufnahme von Krediten'],
  ['loansRepaid', 'financing', 'Tilgung von Krediten'],
  ['interestPaid', 'financing', 'Gezahlte Zinsen'],
  ['unassigned', 'fund', 'Bewegungen auf Konten ohne Bilanzposition'],
] as const
type LineId = (typeof lines)[number][0]
const sections = [
  ['operating', 'Cashflow aus der laufenden Geschäftstätigkeit'],
  ['investing', 'Cashflow aus der Investitionstätigkeit'],
  ['financing', 'Cashflow aus der Finanzierungstätigkeit'],
] as const

export const isMoney = (a: ReportAccount): boolean => Boolean(a.bank || a.cash)
const isLoan = (a: ReportAccount) => /^passiva\.C\.[12](\.|$)/.test(a.hgb ?? '') || (a.hgb === 'passiva.C.8' && /darlehen/i.test(a.name))
const within = (id: string, ...parents: string[]) => parents.some((p) => id === p || id.startsWith(`${p}.`))

/**
 * Cash flow after DRS 21, indirect method. Every movement outside the cash fund lands in exactly one row,
 * so the rows always add up to the change of the fund.
 */
export function buildCashflow(movements: Movement[], openingFund: Cents): { rows: CashRow[]; opening: Cents; closing: Cents } {
  const rows = new Map<LineId, CashAccount[]>(lines.map(([id]) => [id, []]))
  const add = (id: LineId, account: ReportAccount, amount: Cents) => {
    if (amount !== 0) rows.get(id)!.push({ nr: account.nr, name: account.name, amount })
  }
  let change = 0
  let reserves = 0
  const reserveAccounts: CashAccount[] = []
  for (const { account, debit, credit, written = 0, disposed = 0 } of movements) {
    const net = debit - credit
    if (isMoney(account)) {
      change += net
      continue
    }
    const effect = -net || 0
    const home = account.hgb ?? ''
    if (home.startsWith('guv.verwendung') || within(home, 'passiva.A.I', 'passiva.A.II', 'passiva.A.III', 'passiva.A.IV', 'passiva.A.RL')) {
      // Moving profits into reserves is no cash: only what is left over counts.
      reserves += effect
      reserveAccounts.push({ nr: account.nr, name: account.name, amount: effect })
    } else if (home.startsWith('guv.')) {
      add('result', account, effect)
      if (account.eur === 'ein.102' || account.eur === 'aus.135') (add('disposalGain', account, -effect), add('disposals', account, effect))
      else if (within(home, 'guv.13')) (add('interest', account, -effect), add('interestPaid', account, effect))
      else if (within(home, 'guv.10', 'guv.11')) (add('interest', account, -effect), add('interestReceived', account, effect))
      else if (within(home, 'guv.9', 'guv.9a')) (add('participation', account, -effect), add('dividendsReceived', account, effect))
      else if (home === 'guv.14') (add('taxExpense', account, -effect), add('taxPaid', account, effect))
    } else if (home.startsWith('aktiva.A')) {
      add('depreciation', account, -written || 0)
      // The book value goes out here and comes in with the expense above, so the row shows the proceeds.
      add('disposals', account, -disposed || 0)
      add(home.startsWith('aktiva.A.I.') ? 'investIntangible' : home.startsWith('aktiva.A.II.') ? 'investTangible' : 'investFinancial', account, written + disposed - net)
    } else if (home === 'passiva.B.2') add('taxPaid', account, effect)
    else if (home.startsWith('passiva.B')) add('provisions', account, effect)
    else if (home.startsWith('passiva.SP')) add('grants', account, effect)
    else if (home.startsWith('passiva.A') || home === 'passiva.ST' || home === 'passiva.AP') add(effect >= 0 ? 'equityIn' : 'equityOut', account, effect)
    else if (isLoan(account)) (add('loansTaken', account, credit), add('loansRepaid', account, -debit || 0))
    else if (home.startsWith('aktiva')) add('assets', account, effect)
    else if (home.startsWith('passiva')) add('liabilities', account, effect)
    else add('unassigned', account, effect)
  }
  if (reserves !== 0) rows.get(reserves > 0 ? 'equityIn' : 'equityOut')!.push(...reserveAccounts)

  const result: CashRow[] = []
  for (const [section, label] of sections) {
    const own = lines.filter(([, s]) => s === section).map(([id, , text]) => ({ id, section, label: text, amount: sum(rows.get(id)!.map((a) => a.amount)), accounts: rows.get(id)!.sort((a, b) => a.nr.localeCompare(b.nr)) }))
    result.push(...own.filter((r) => r.amount !== 0 || r.id === 'result'), { id: section, section, label, amount: sum(own.map((r) => r.amount)), sum: true, accounts: [] })
  }
  const loose = rows.get('unassigned')!
  if (sum(loose.map((a) => a.amount)) !== 0) result.push({ id: 'unassigned', section: 'fund', label: lines.at(-1)![2], amount: sum(loose.map((a) => a.amount)), accounts: loose })
  result.push(
    { id: 'change', section: 'fund', label: 'Veränderung des Finanzmittelfonds', amount: change, sum: true, accounts: [] },
    { id: 'opening', section: 'fund', label: 'Finanzmittelfonds am Anfang', amount: openingFund, accounts: [] },
    { id: 'closing', section: 'fund', label: 'Finanzmittelfonds am Ende', amount: openingFund + change, sum: true, accounts: [] },
  )
  return { rows: result, opening: openingFund, closing: openingFund + change }
}
