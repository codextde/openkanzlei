import hgb from '../../data/hgb.json' with { type: 'json' }
import { type Account, standardNr } from '../ledger/types.ts'
import { type Cents, sum } from '../money.ts'
import { vatRules } from '../vat/codes.ts'

/** Chart data has a few fields only the reports read. */
export type ReportAccount = Account & { eurAlt?: string; nonDeductibleTo?: string; hgbUkv?: string }
export type Size = 'kleinst' | 'klein' | 'mittel' | 'gross'
export type LegalGroup = 'kapges' | 'persges' | 'einzel'
export type Method = 'gkv' | 'ukv'

/** Balance of one account on one day, debit minus credit. */
export interface AccountBalance {
  account: ReportAccount
  amount: Cents
  /** Cost of sales format: how the amount splits over production, sales and administration (ukv.2, 4, 5, 7). */
  functions?: Record<string, Cents>
}

export interface AccountLine {
  nr: string
  name: string
  /** In the sign of the position it stands in. */
  amount: Cents
  previous: Cents
  /** Single customers or suppliers behind a collective line. */
  members?: AccountLine[]
}
export interface StatementNode {
  id: string
  no: string
  label: string
  /** Assets: debit. Equity and liabilities, income: credit. Expenses: debit. */
  amount: Cents
  previous: Cents
  /** P&L: whether the amount adds to (1) or reduces (-1) the result. */
  sign: 1 | -1
  /** "davon": already part of the row above. */
  davon?: boolean
  /** Computed from other rows, has no accounts of its own. */
  sum?: boolean
  basis?: string
  accounts: AccountLine[]
  children: StatementNode[]
}
export interface TermRow {
  id: string
  label: string
  total: Cents
  /** Remaining term up to one year; accounts without a term count here. */
  short: Cents
  long: Cents
  /** Part of `long` above five years. */
  over5: Cents
}
export interface Statement {
  aktiva: StatementNode[]
  passiva: StatementNode[]
  guv: StatementNode[]
  total: { aktiva: Cents; passiva: Cents; previousAktiva: Cents; previousPassiva: Cents }
  profit: Cents
  previousProfit: Cents
  /** Aktiva minus Passiva: zero, or exactly the sum of `unassigned`. */
  difference: Cents
  previousDifference: Cents
  /** Accounts with a balance that have no position, debit positive. */
  unassigned: AccountLine[]
  /** Remaining terms of the liabilities (§ 268 Abs. 5 HGB), current year. */
  terms: TermRow[]
  /** Things a person should look at. */
  notes: string[]
}
export interface StatementOptions {
  legal: LegalGroup
  size?: Size
  method?: Method
  /** Combine rows 1 to 5 into the Rohergebnis (§ 276 HGB). */
  grossResult?: boolean
  /** Report date inside the year: the result is not yet a Jahresüberschuss. */
  interim?: boolean
  /** VAT accounts are one claim or debt towards the tax office; false shows every account on its own side. */
  netVat?: boolean
  collective: { customer: string; supplier: string }
  /** Names of positions that are called differently in this legal form, by id. */
  labels?: Record<string, string>
  /** Splits the equity as § 337 HGB asks of a cooperative. */
  cooperative?: boolean
}

interface Raw {
  id: string
  no: string
  label: string
  sizes: string[]
  sign?: number
  davon?: boolean
  basis?: string
  source?: string
  sum?: string[]
  fromGkv?: string[]
  noByLegal?: Record<string, string>
  replaces?: string[]
  children?: Raw[]
}
const data = hgb as unknown as { aktiva: Raw[]; passiva: Raw[]; guvGkv: Raw[]; guvUkv: Raw[]; guvKleinst: Raw[]; guvRohergebnis: Raw }

const everyId = (raw: Raw): string[] => [raw.id, ...(raw.children ?? []).flatMap(everyId)]
/** Top row of the P&L for each of its parts: guv.5a -> guv.5. */
const topRow = new Map(data.guvGkv.flatMap((r) => everyId(r).map((id) => [id, r.id] as const)))
const rowFrom = (rows: Raw[], id: string) => rows.find((r) => r.fromGkv?.includes(topRow.get(id)!))

const pendingVat = new Set(Object.values(vatRules).flatMap((r) => ('taxPending' in r && r.taxPending ? Object.values(r.taxPending) : [])))
const settlement = new Set(['aus.186', 'ein.141'])
/** Input tax, output tax and prepayments of the running VAT account. */
const isVat = (a: ReportAccount) => (a.kind === 'tax_in' || a.kind === 'tax_out' || settlement.has(a.eur ?? '')) && !pendingVat.has(standardNr(a))

type Lines = Map<string, { account: ReportAccount; amount: Cents }[]>
interface Placed {
  positions: Lines
  unassigned: { account: ReportAccount; amount: Cents }[]
  profit: Cents
  appropriation: Cents
}

/** Puts every balance into its position, on the side where it belongs. Amounts stay debit minus credit. */
function place(balances: AccountBalance[], o: StatementOptions): Placed {
  const positions: Lines = new Map()
  const unassigned: Placed['unassigned'] = []
  const add = (id: string, account: ReportAccount, amount: Cents) => {
    const list = positions.get(id)
    if (list) list.push({ account, amount })
    else positions.set(id, [{ account, amount }])
  }
  const vat = o.netVat === false ? 0 : sum(balances.filter((b) => isVat(b.account)).map((b) => b.amount))
  let profit = 0
  let appropriation = 0
  for (const { account, amount, functions } of balances) {
    if (amount === 0) continue
    const home = account.hgbLegal?.[o.legal] ?? account.hgb
    if (!home) {
      unassigned.push({ account, amount })
      continue
    }
    if (home.startsWith('guv.')) {
      if (home.startsWith('guv.verwendung')) appropriation -= amount
      else profit -= amount
      if (o.method === 'ukv' && !home.startsWith('guv.verwendung')) {
        const target = rowFrom(data.guvUkv, home)
        if (target) add(target.id, account, amount)
        else for (const [id, part] of Object.entries(functions ?? { [account.hgbUkv ?? 'ukv.7']: amount })) add(id, account, part)
      } else add(home, account, amount)
      continue
    }
    if (o.netVat !== false && isVat(account)) {
      add(vat > 0 ? 'aktiva.B.II.4' : 'passiva.C.8.st', account, amount)
      continue
    }
    const wrongSide = home.startsWith('aktiva') ? amount < 0 : amount > 0
    add(wrongSide && account.hgbAlt ? account.hgbAlt : home, account, amount)
  }
  return { positions, unassigned, profit, appropriation }
}

const isPersonal = (a: ReportAccount) => a.kind === 'customer' || a.kind === 'supplier'

/** Accounts of a position with both years; customers and suppliers become one line each. */
function mergeLines(now: { account: ReportAccount; amount: Cents }[], before: { account: ReportAccount; amount: Cents }[], factor: 1 | -1, o: Pick<StatementOptions, 'collective'>): AccountLine[] {
  const lines = new Map<string, AccountLine & { personal?: 'customer' | 'supplier' }>()
  const put = (list: typeof now, field: 'amount' | 'previous') => {
    for (const { account, amount } of list) {
      let line = lines.get(account.nr)
      if (!line) lines.set(account.nr, (line = { nr: account.nr, name: account.name, amount: 0, previous: 0, ...(isPersonal(account) ? { personal: account.kind as 'customer' } : {}) }))
      line[field] += factor * amount || 0
    }
  }
  put(now, 'amount')
  put(before, 'previous')
  const plain: AccountLine[] = []
  const groups = new Map<'customer' | 'supplier', AccountLine[]>()
  for (const { personal, ...line } of [...lines.values()].sort((a, b) => a.nr.length - b.nr.length || a.nr.localeCompare(b.nr))) {
    if (personal) groups.set(personal, [...(groups.get(personal) ?? []), line])
    else plain.push(line)
  }
  for (const [kind, members] of groups) {
    plain.push({ nr: o.collective[kind], name: kind === 'customer' ? 'Debitoren' : 'Kreditoren', amount: sum(members.map((m) => m.amount)), previous: sum(members.map((m) => m.previous)), members })
  }
  return plain.sort((a, b) => a.nr.localeCompare(b.nr))
}

/** "Jahresüberschuss/Jahresfehlbetrag" becomes the word that fits the figures. */
function fitLabel(label: string, amount: Cents, previous: Cents): string {
  const figures = [amount, previous].filter((n) => n !== 0)
  const word = figures.every((n) => n > 0) ? '$1' : figures.every((n) => n < 0) ? '$2' : null
  return word ? label.replace(/^(Jahresüberschuss|Gewinnvortrag|Bilanzgewinn|Überschuss)\/([\wü]+)/, word) : label
}
const interimLabel = 'Überschuss/Fehlbetrag des Zeitraums'

const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X']
const styles: [test: RegExp, write: (i: number) => string][] = [
  [/^A\.$/, (i) => `${String.fromCharCode(65 + i)}.`],
  [/^[IVX]+\.$/, (i) => `${roman[i]}.`],
  [/^\d+\.$/, (i) => `${i + 1}.`],
  [/^[a-z]\)$/, (i) => `${String.fromCharCode(97 + i)})`],
]
/** Rows without amounts are left out (§ 265 Abs. 8 HGB), so the rest is counted again. */
function renumber(nodes: StatementNode[], raw: Raw[]): void {
  const style = styles.find(([test]) => test.test(raw.find((r) => r.no)?.no ?? ''))
  let i = 0
  if (style) for (const node of nodes) if (node.no) node.no = style[1](i++)
}

interface Build {
  now: Placed
  before: Placed
  o: StatementOptions
  /** Factor from debit minus credit to the sign of the row. */
  factor: (raw: Raw) => 1 | -1
  /** Amounts that do not come from accounts, by position. */
  extra: Map<string, [amount: Cents, previous: Cents]>
}

function build(raws: Raw[], b: Build): StatementNode[] {
  const size = b.o.size ?? 'gross'
  const collect = (raw: Raw, field: 'now' | 'before'): { account: ReportAccount; amount: Cents }[] => [...(b[field].positions.get(raw.id) ?? []), ...(raw.children ?? []).flatMap((c) => collect(c, field))]
  const nodes: StatementNode[] = []
  for (const raw of raws) {
    if (!raw.sizes.includes(size)) continue
    const shown = (raw.children ?? []).filter((c) => c.sizes.includes(size))
    const hidden = (raw.children ?? []).filter((c) => !c.sizes.includes(size))
    const own = (field: 'now' | 'before') => [...(b[field].positions.get(raw.id) ?? []), ...hidden.flatMap((c) => collect(c, field))]
    const accounts = mergeLines(own('now'), own('before'), b.factor(raw), b.o)
    const children = build(shown, b)
    const extras = [raw.id, ...hidden.flatMap(everyId)].map((id) => b.extra.get(id) ?? ([0, 0] as const))
    const sign = raw.sign === -1 ? -1 : 1
    const amount = sum(accounts.map((a) => a.amount)) + sum(children.map((c) => c.sign * sign * c.amount)) + sum(extras.map((e) => e[0]))
    const previous = sum(accounts.map((a) => a.previous)) + sum(children.map((c) => c.sign * sign * c.previous)) + sum(extras.map((e) => e[1]))
    if (amount === 0 && previous === 0 && accounts.every((a) => a.amount === 0 && a.previous === 0) && children.length === 0 && !raw.sum) continue
    nodes.push({
      id: raw.id, no: raw.noByLegal?.[b.o.legal] ?? raw.no, label: fitLabel(raw.label, amount, previous), amount, previous, sign,
      ...(raw.davon ? { davon: true } : {}), ...(raw.sum || raw.source ? { sum: true } : {}), ...(raw.basis ? { basis: raw.basis } : {}), accounts, children,
    })
  }
  renumber(nodes, raws)
  return nodes
}

/** An account that is called like its position follows the new name of the position. */
function rename(nodes: StatementNode[], raws: Raw[], labels: Record<string, string>): void {
  const all = raws.flatMap(function rows(r: Raw): Raw[] { return [r, ...(r.children ?? []).flatMap(rows)] })
  const byName = new Map(all.filter((r) => labels[r.id]).map((r) => [r.label, labels[r.id]!]))
  for (const { node, account } of flatten(nodes, true)) {
    if (account) account.name = byName.get(account.name) ?? account.name
    else if (!node.davon) node.label = labels[node.id] ?? node.label
  }
}

/** § 337 HGB: the part of members who have left (Abs. 1), and what the smallest cooperatives name below their equity (Abs. 4). */
function memberRows(equity: StatementNode, now: Placed, before: Placed, micro: boolean): void {
  const add = (to: StatementNode | undefined, id: string, label: string, from: string, test: (name: string) => boolean = () => true) => {
    const [amount, previous] = [now, before].map((p) => -sum((p.positions.get(from) ?? []).filter((l) => test(l.account.name)).map((l) => l.amount)) || 0) as [Cents, Cents]
    if (to && (amount || previous)) to.children.push({ id, no: '', label: `davon ${label}`, amount, previous, sign: 1, davon: true, accounts: [], children: [] })
  }
  if (!micro) return add(equity.children.find((n) => n.id === 'passiva.A.I'), 'passiva.A.I.aus', 'der ausgeschiedenen Mitglieder', 'passiva.A.I', (name) => /ausscheidend|ausgeschieden/.test(name))
  add(equity, 'passiva.A.I', 'Geschäftsguthaben der Mitglieder', 'passiva.A.I')
  add(equity, 'passiva.A.III.1', 'gesetzliche Rücklage', 'passiva.A.III.1')
}

/** `carried`: profit brought forward, which only the balance sheet has as an account; with an appropriation it leads to the Bilanzgewinn (§ 158 AktG). */
function incomeStatement(now: Placed, before: Placed, o: StatementOptions, carried: [Cents, Cents]): StatementNode[] {
  const micro = o.size === 'kleinst' && o.method !== 'ukv'
  // The law has no micro class for the cost of sales format: it shows the rows of a small company.
  const options: StatementOptions = o.method === 'ukv' && o.size === 'kleinst' ? { ...o, size: 'klein' } : o
  const b: Build = { now, before, o: options, factor: (raw) => (raw.sign === -1 ? 1 : -1), extra: new Map([['guv.verwendung.1', carried]]) }
  const appropriated = now.appropriation !== 0 || before.appropriation !== 0
  let raws = micro ? data.guvKleinst : o.method === 'ukv' ? data.guvUkv : data.guvGkv
  if (micro) {
    const move = (placed: Placed): Placed => {
      const positions: Lines = new Map()
      for (const [id, lines] of placed.positions) {
        const target = rowFrom(data.guvKleinst, id)?.id ?? id
        positions.set(target, [...(positions.get(target) ?? []), ...lines])
      }
      return { ...placed, positions }
    }
    Object.assign(b, { now: move(now), before: move(before) })
  }
  const closing = data.guvGkv.filter((r) => r.id === 'guv.verwendung' || r.id === 'guv.bilanzgewinn')
  raws = raws.filter((r) => !closing.includes(r))
  if (appropriated) raws = [...raws, ...closing.map((r) => ({ ...r, sizes: ['kleinst', 'klein', 'mittel', 'gross'] }))]
  let nodes = build(raws, b)

  const value = new Map(nodes.map((n) => [n.id, n]))
  for (const raw of raws) {
    if (!raw.sum) continue
    const node = value.get(raw.id)
    if (!node) continue
    for (const id of raw.sum) {
      const part = value.get(id) ?? (id === 'guv.17' ? nodes.find((n) => n.id === 'ukv.16' || n.id === 'kst.8') : undefined)
      if (!part) continue
      node.amount += part.sign * part.amount
      node.previous += part.sign * part.previous
    }
    const interim = o.interim && raw.label.startsWith('Jahresüberschuss')
    node.label = fitLabel(interim ? interimLabel : raw.label, node.amount, node.previous)
  }
  if (o.grossResult && !micro && o.method !== 'ukv') {
    const raw = data.guvRohergebnis
    const parts = nodes.filter((n) => raw.sum!.includes(n.id))
    const lines = (n: StatementNode): AccountLine[] => [...n.accounts.map((a) => ({ ...a, amount: n.sign * a.amount, previous: n.sign * a.previous })), ...n.children.flatMap(lines)]
    const total = (field: 'amount' | 'previous') => sum(parts.map((p) => p.sign * p[field]))
    nodes = [{ id: raw.id, no: raw.no, label: raw.label, amount: total('amount'), previous: total('previous'), sign: 1, basis: raw.basis, accounts: parts.flatMap(lines), children: [] }, ...nodes.filter((n) => !parts.includes(n))]
    renumber(nodes, data.guvGkv)
  }
  return nodes
}

/** Balance sheet (§ 266 HGB) and P&L (§ 275 HGB) of two years side by side. */
export function buildStatement(current: AccountBalance[], previousYear: AccountBalance[], o: StatementOptions, previousProfitAndLoss: AccountBalance[] = previousYear): Statement {
  const now = place(current, o)
  const before = place(previousYear, o)
  const extra: Build['extra'] = new Map()
  const useBalanceProfit = now.appropriation !== 0 || before.appropriation !== 0
  const result = (p: Placed) => p.profit + p.appropriation
  const carried = [now, before].map((p) => -sum((p.positions.get('passiva.A.IV') ?? []).map((l) => l.amount)) || 0) as [Cents, Cents]
  if (useBalanceProfit) {
    for (const placed of [now, before]) {
      const carried = placed.positions.get('passiva.A.IV')
      if (carried) (placed.positions.delete('passiva.A.IV'), placed.positions.set('passiva.A.BG', carried))
    }
  }
  extra.set(useBalanceProfit ? 'passiva.A.BG' : 'passiva.A.V', [result(now), result(before)])

  const equityRow = (r: Raw): Raw => {
    if (o.interim && r.id === 'passiva.A.V') return { ...r, label: interimLabel }
    // § 337 Abs. 2 HGB: the reserves of a cooperative are always split.
    return o.cooperative && r.id === 'passiva.A.III' ? { ...r, children: r.children!.map((c) => ({ ...c, sizes: r.sizes })) } : r
  }
  const passivaRaw = data.passiva.map((r) => (r.id === 'passiva.A' ? { ...r, children: r.children!.map(equityRow) } : r))
  const aktiva = build(data.aktiva, { now, before, o, factor: () => 1, extra })
  const passiva = build(passivaRaw, { now, before, o, factor: () => -1, extra })

  const equity = passiva.find((n) => n.id === 'passiva.A')
  if (o.cooperative && equity) memberRows(equity, now, before, o.size === 'kleinst')
  if (equity && (equity.amount < 0 || equity.previous < 0)) {
    const deficit: [Cents, Cents] = [Math.max(0, -equity.amount), Math.max(0, -equity.previous)]
    const raw = data.aktiva.find((r) => r.id === (o.legal === 'kapges' ? 'aktiva.F' : 'aktiva.G'))!
    const label = o.legal === 'einzel' ? 'Nicht durch Eigenkapital gedeckter Fehlbetrag' : raw.label
    const existing = aktiva.find((n) => n.id === raw.id)
    if (existing) (existing.amount += deficit[0], existing.previous += deficit[1])
    else aktiva.push({ id: raw.id, no: 'F.', label, amount: deficit[0], previous: deficit[1], sign: 1, sum: true, ...(raw.basis ? { basis: raw.basis } : {}), accounts: [], children: [] })
    renumber(aktiva, data.aktiva)
    if (equity.children.some((c) => !c.davon)) equity.children.push({ id: 'passiva.A.FB', no: '', label: o.legal === 'kapges' ? 'Nicht gedeckter Fehlbetrag' : 'Ausweis auf der Aktivseite', amount: deficit[0], previous: deficit[1], sign: 1, sum: true, accounts: [], children: [] })
    equity.amount += deficit[0]
    equity.previous += deficit[1]
  }

  const total = {
    aktiva: sum(aktiva.map((n) => n.amount)), passiva: sum(passiva.map((n) => n.amount)),
    previousAktiva: sum(aktiva.map((n) => n.previous)), previousPassiva: sum(passiva.map((n) => n.previous)),
  }
  const unassigned = mergeLines(now.unassigned, before.unassigned, 1, o)
  const guv = incomeStatement(now, previousProfitAndLoss === previousYear ? before : place(previousProfitAndLoss, o), o, carried)
  if (o.labels) (rename(aktiva, data.aktiva, o.labels), rename(passiva, data.passiva, o.labels), rename(guv, data.guvGkv, o.labels))
  return {
    aktiva, passiva, guv, total, profit: now.profit, previousProfit: before.profit,
    // `|| 0` keeps -0 out of the JSON.
    difference: total.aktiva - total.passiva || 0, previousDifference: total.previousAktiva - total.previousPassiva || 0,
    unassigned, terms: remainingTerms(current, now), notes: notesFor(now, o, unassigned),
  }
}

function remainingTerms(current: AccountBalance[], placed: Placed): TermRow[] {
  if (current.length === 0) return []
  const liabilities = data.passiva.find((r) => r.id === 'passiva.C')!.children!
  return liabilities.flatMap((raw) => {
    const lines = [raw.id, ...(raw.children ?? []).map((c) => c.id)].flatMap((id) => placed.positions.get(id) ?? [])
    if (lines.length === 0) return []
    const of = (test: (rlz: string | undefined) => boolean) => sum(lines.filter((l) => test(l.account.rlz)).map((l) => -l.amount))
    const total = of(() => true)
    const long = of((r) => r === '1-5' || r === '5+' || r === '1+')
    return [{ id: raw.id, label: raw.label, total, short: total - long, long, over5: of((r) => r === '5+') }]
  })
}

function notesFor(placed: Placed, o: StatementOptions, unassigned: AccountLine[]): string[] {
  const notes: string[] = []
  const allowed: Record<LegalGroup, RegExp> = { kapges: /^passiva\.A\.(I|II|III|IV|V|BG)(\.|$)/, persges: /^passiva\.A\.(KA|RL|IV|V|BG)(\.|$)/, einzel: /^passiva\.A\.(EK|V|BG)(\.|$)/ }
  const misfit = [...placed.positions].filter(([id]) => id.startsWith('passiva.A.') && !allowed[o.legal].test(id)).flatMap(([, lines]) => lines.map((l) => l.account.nr))
  if (misfit.length) notes.push(`Diese Kapitalkonten passen nicht zur Rechtsform: ${misfit.sort().join(', ')}.`)
  const cash = [...placed.positions].flatMap(([id, lines]) => (id === 'aktiva.B.IV' ? lines.filter((l) => l.account.cash && l.amount < 0) : []))
  for (const { account } of cash) notes.push(`Die Kasse ${account.nr} ist im Minus. Das kann nicht sein.`)
  // The carry-forward accounts (9000, 9008, 9009) say nothing as long as they cancel each other out.
  const carry = new Set(placed.unassigned.filter((a) => standardNr(a.account).startsWith('900')).map((a) => a.account.nr))
  const carried = sum(unassigned.filter((a) => carry.has(a.nr)).map((a) => a.amount)) !== 0
  const open = unassigned.filter((a) => a.amount !== 0 && (carried || !carry.has(a.nr)))
  if (open.length) notes.push(`Ohne Position in der Bilanz: ${open.map((a) => `${a.nr} ${a.name}`).join(', ')}.`)
  return notes
}

/** Finds a row anywhere in the tree: `position(s, 'guv.1')?.amount`. */
export function position(s: Pick<Statement, 'aktiva' | 'passiva' | 'guv'>, id: string): StatementNode | undefined {
  const search = (nodes: StatementNode[]): StatementNode | undefined => {
    for (const node of nodes) {
      const hit = node.id === id ? node : search(node.children)
      if (hit) return hit
    }
    return undefined
  }
  return search([...s.aktiva, ...s.passiva, ...s.guv])
}

export interface FlatRow {
  kind: 'position' | 'account'
  depth: number
  node: StatementNode
  /** Set for account rows. */
  account?: AccountLine
}
/** The tree as rows for a table or a page; with `proof` every account below its position (Kontennachweis). */
export function flatten(nodes: StatementNode[], proof = false, depth = 0): FlatRow[] {
  return nodes.flatMap((node) => [
    { kind: 'position' as const, depth, node },
    ...(proof ? node.accounts.map((account) => ({ kind: 'account' as const, depth: depth + 1, node, account })) : []),
    ...flatten(node.children, proof, depth + 1),
  ])
}
