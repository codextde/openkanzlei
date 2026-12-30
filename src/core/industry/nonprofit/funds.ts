import { type Cents, sum } from '../../money.ts'
import { mulDiv } from '../../tax/est.ts'

export const reserveKinds = {
  projekt: { label: 'Rücklage für ein Vorhaben', law: '§ 62 Abs. 1 Nr. 1 AO', hint: 'Bestimmtes Vorhaben mit Zeitplan. Ohne Zeitplan muss es glaubhaft und finanziell in angemessener Zeit möglich sein.', capital: false },
  betrieb: { label: 'Betriebsmittelrücklage', law: '§ 62 Abs. 1 Nr. 1 AO', hint: 'Für regelmäßige Ausgaben wie Löhne und Mieten eines angemessenen Zeitraums.', capital: false },
  ersatz: { label: 'Wiederbeschaffungsrücklage', law: '§ 62 Abs. 1 Nr. 2 AO', hint: 'In Höhe der Abschreibung des Wirtschaftsguts, das ersetzt werden soll. Mehr ist zu begründen.', capital: false },
  frei: { label: 'Freie Rücklage', law: '§ 62 Abs. 1 Nr. 3 AO', hint: 'Ein Drittel des Überschusses der Vermögensverwaltung und zehn Prozent der übrigen Mittel.', capital: false },
  beteiligung: { label: 'Rücklage zum Erwerb von Gesellschaftsrechten', law: '§ 62 Abs. 1 Nr. 4 AO', hint: 'Zum Erhalt der Beteiligungsquote. Mindert die freie Rücklage.', capital: false },
  vermoegen: { label: 'Zuführung zum Vermögen', law: '§ 62 Abs. 3 AO', hint: 'Erbschaften, Zuwendungen mit dieser Bestimmung, Aufrufe zur Aufstockung und Sachen, die zum Vermögen gehören.', capital: true },
  aufbau: { label: 'Zuführung einer Stiftung in den ersten Jahren', law: '§ 62 Abs. 4 AO', hint: 'Überschüsse der Vermögensverwaltung und der Geschäftsbetriebe im Jahr der Errichtung und den drei Jahren danach.', capital: true },
} as const
export type ReserveKind = keyof typeof reserveKinds
export const reserveKindIds = Object.keys(reserveKinds) as [ReserveKind, ...ReserveKind[]]

/** Result figures of a year that decide about the free reserve. */
export interface FreeBasis {
  year: number
  /** Surplus of the Vermögensverwaltung; a loss counts as nothing. */
  assets: Cents
  /** Gross income of the ideeller Bereich without additions to the assets. */
  income: Cents
  /** Results of all Zweckbetriebe, and of all taxable businesses, each netted. */
  purpose: Cents
  business: Cents
}
/** Highest amount of a year before earlier years count: AEAO zu § 62 Nr. 10. */
export const freeMaximum = (b: Omit<FreeBasis, 'year'>, percent: number): { third: Cents; base: Cents; share: Cents; total: Cents } => {
  const third = mulDiv(Math.max(0, b.assets), 1, 3, 'down')
  const base = b.income + Math.max(0, b.purpose) + Math.max(0, b.business)
  const share = mulDiv(base, percent, 100, 'down')
  return { third, base, share, total: third + share }
}
export interface FreeYear {
  year: number
  /** Highest amount of the year itself. */
  own: Cents
  /** Put aside for shares, § 62 Abs. 1 Nr. 4 AO; reduces the free reserve. */
  shares: Cents
  /** What was put into the free reserve. */
  used: Cents
}
export interface FreeRow extends FreeYear {
  /** Unused amounts of the two years before. */
  carried: Cents
  /** Shares of earlier years beyond their maximum. */
  overhang: Cents
  available: Cents
  left: Cents
  over: Cents
}
/** The free reserve year by year; what a year does not use can be made up in the two years after it. */
export function freeReserve(years: FreeYear[]): FreeRow[] {
  let unused: { year: number; amount: Cents }[] = []
  let excess = 0
  return years.toSorted((a, b) => a.year - b.year).map((y) => {
    unused = unused.filter((u) => u.year >= y.year - 2 && u.amount > 0)
    const carried = sum(unused.map((u) => u.amount))
    const overhang = excess
    const room = y.own - overhang - y.shares
    const available = Math.max(0, room + carried)
    let rest = y.used
    let ownLeft = Math.max(0, room)
    // Shares beyond the maximum of the year first eat what was carried, then burden the next years.
    let burden = Math.max(0, -room)
    const take = (amount: Cents) => {
      let open = amount
      unused = unused.map((u) => {
        const part = Math.min(open, u.amount)
        open -= part
        return { ...u, amount: u.amount - part }
      })
      return open
    }
    burden = take(burden)
    rest = take(rest)
    const fromOwn = Math.min(rest, ownLeft)
    ownLeft -= fromOwn
    rest -= fromOwn
    excess = burden
    unused.push({ year: y.year, amount: ownLeft })
    return { ...y, carried, overhang, available, left: sum(unused.map((u) => u.amount)), over: rest }
  })
}

/** What an account of the balance is: used for the purposes, part of the assets to keep, or money still to spend. */
export const useKinds = { zweck: 'Dient dem Zweck', vermoegen: 'Zulässiges Vermögen', mittel: 'Mittel' } as const
export type UseKind = keyof typeof useKinds
export interface FundsAccount {
  use: UseKind
  /** Assets positive, debts negative. */
  amount: Cents
}
export interface FundsInput {
  accounts: FundsAccount[]
  reserves: { kind: ReserveKind; amount: Cents }[]
  /** Inflow of funds to be used in time, of this year and the one before. */
  inflow: Cents
  inflowBefore: Cents
  /** Income of the year incl. VAT decides whether the duty exists. */
  income: Cents
  limit: Cents
  /** Free for good: what was there while the body was under the limit. */
  released: Cents
}
export interface FundsStatement {
  total: Cents
  purpose: Cents
  kept: Cents
  reserves: Cents
  /** Additions to the assets that are still money. */
  capital: Cents
  released: Cents
  /** Still to be used; negative: more was spent than came in. */
  rest: Cents
  /** Until the end of the year after next, and until the end of the next one. */
  fromThisYear: Cents
  fromLastYear: Cents
  overdue: Cents
  duty: boolean
}
export interface FundsRow { label: string; amount: Cents; sum?: boolean; /** Part of the sum above. */ part?: boolean; late?: boolean }
/** The statement line by line, for the page and the file. */
export function fundsRows(s: FundsStatement, year: number): FundsRow[] {
  const less = (label: string, amount: Cents): FundsRow[] => (amount ? [{ label, amount: -amount }] : [])
  return [
    { label: 'Vermögen nach Abzug der Schulden', amount: s.total, sum: true },
    ...less('Dient unmittelbar dem Zweck', s.purpose), ...less('Zulässiges Vermögen', s.kept), ...less('Rücklagen, § 62 Abs. 1 AO', s.reserves), ...less('Zuführungen zum Vermögen, noch nicht angelegt', s.capital), ...less('Mittel aus Jahren unter der Einnahmengrenze', s.released),
    { label: s.rest < 0 ? 'Mehr verwendet als zugeflossen' : 'Noch zu verwendende Mittel', amount: s.rest, sum: true },
    ...(s.duty ? [{ label: `davon aus ${year}, zu verwenden bis Ende ${year + 2}`, amount: s.fromThisYear, part: true }, { label: `davon aus ${year - 1}, zu verwenden bis Ende ${year + 1}`, amount: s.fromLastYear, part: true }, { label: 'davon überfällig', amount: s.overdue, part: true, late: s.overdue > 0 }] : []),
  ]
}
/** Mittelverwendungsrechnung from the balances at the end of a year. Oldest money is spent first. */
export function fundsStatement(i: FundsInput): FundsStatement {
  const of = (use: UseKind) => sum(i.accounts.filter((a) => a.use === use).map((a) => a.amount))
  const [purpose, kept, money] = [of('zweck'), of('vermoegen'), of('mittel')]
  const part = (capital: boolean) => sum(i.reserves.filter((r) => reserveKinds[r.kind].capital === capital).map((r) => r.amount))
  const reserves = part(false)
  const capital = Math.max(0, part(true) - Math.max(0, kept))
  const before = money - reserves - capital
  const released = Math.min(i.released, Math.max(0, before))
  const rest = before - released
  const duty = i.income > i.limit
  const fromThisYear = Math.min(Math.max(0, rest), Math.max(0, i.inflow))
  const fromLastYear = Math.min(Math.max(0, rest) - fromThisYear, Math.max(0, i.inflowBefore))
  return { total: money + purpose + kept, purpose, kept, reserves, capital, released, rest, fromThisYear, fromLastYear, overdue: duty ? Math.max(0, rest) - fromThisYear - fromLastYear : 0, duty }
}
