import { add, eliminateDividends, eliminateInterim, eliminateMutual, groupRows, type InterimStock, interimProfit, type Mutual, type PairCheck, type PositionInfo, type Positions, statementFigures } from '../../../core/costing/consolidation.ts'
import { type Method, methodProblem, proportion, proportionBySide, quotaOf } from '../../../core/costing/methods.ts'
import { isSummed, type Measure, measure, type Stake, worn } from '../../../core/costing/stake.ts'
import { capitalEntries, type Holding, type SaleResult, type SpanValues, spanValues } from '../../../core/costing/stakeYear.ts'
import { addDays, formatDate } from '../../../core/dates.ts'
import { formatCents, percentOf, round, sum } from '../../../core/money.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { type FiscalYear, fiscalYearAt } from '../clients/index.ts'
import { type Associate, associateEntries, associateOf, equityInterim, type StockRow } from './associates.ts'
import { hgbReader, type Link, type Reader } from './companyBooks.ts'
import { type Group, type Member, memberList, memberOn, yearEarlier } from './members.ts'
import { openingAtEquity, type StakeEvent, type StakeSpan, type Story, storyOf, type Valued } from './stakes.ts'

export interface AdjustmentRow {
  id: number
  year: string
  text: string
  debit: string
  credit: string
  amount: number
}

/** Part of the year in which a company was in the sums, always with the same stake. */
export interface CompanySpan extends SpanValues {
  from: string
  to: string
  quota: number
  stake: Stake
  books: Valued
  /** On the evening before. */
  startBooks: Valued | null
  /** Began with a purchase or sale of this year. */
  event: StakeEvent | null
}
export interface Company {
  id: number
  name: string
  /** In euro, the part that goes into the sums. */
  positions: Positions
  overdraft: number
  fy: FiscalYear | null
  /** As it was held last; null for the parent. */
  member: Member | null
  spans: CompanySpan[]
  /** Its last day in the sums. */
  until: string
  /** Rates of a company that does not keep its books in euro. */
  foreign: { average: number; closing: number } | null
  /** Notes to the positions ("davon"), in euro. */
  parts: Positions
}
/** A company that is in the sums at the end. */
export interface Capital {
  clientId: number
  name: string
  share: number
  method: Method
  stake: Stake
  closing: Measure
  /** What was paid for it above the value, and how much of that was written off before and in this year. */
  goodwill: number
  goodwillBefore: number
  goodwillNow: number
  /** Hidden reserves, as uncovered. */
  reserves: number
  minorityResult: number
}
export interface Consolidation {
  end: string
  companies: Company[]
  /** Adjustment columns in the order of the work sheet. */
  columns: { id: 'capital' | 'debts' | 'income' | 'interim' | 'equity' | 'other'; label: string; positions: Positions }[]
  group: Positions
  capital: Capital[]
  associates: Associate[]
  /** Holdings that stay at cost. */
  others: Member[]
  stories: Story[]
  /** Row of the parent's balance sheet where the shares in a company stand. */
  holdings: Map<number, Holding>
  /** Companies whose method does not fit the influence. */
  problems: { clientId: number; name: string; text: string }[]
  checks: (PairCheck & { creditorName: string; debtorName: string })[]
  interim: number
  adjustments: { debit: string; credit: string; amount: number }[]
  notes: string[]
}

/** The part of a company's books that goes into the sums. */
export const partOf = (v: { positions: Positions; overdraft: number }, quota: number) => ({ positions: proportion(v.positions, quota), overdraft: round(v.overdraft * quota) })
/** Income of a time in which a company was in the sums, against the profit carried forward. */
function incomeOnly(p: Positions): Positions {
  const result = Object.fromEntries(Object.entries(p).filter(([id]) => id.startsWith('guv.')))
  add(result, 'passiva.A.IV', -sum(Object.values(result)))
  return result
}

function companyOf(name: string, story: Story, end: string, taxRate: number): Company | null {
  const { member } = story
  const summed = story.spans.filter((s): s is StakeSpan & { books: Valued } => isSummed(s.stake.method) && s.books !== null)
  const last = summed.at(-1)
  if (!last) return null
  const spans = summed.map((s): CompanySpan => ({ ...spanValues(s, taxRate), from: s.from, to: s.to, quota: quotaOf(s.stake), stake: s.stake, books: s.books, startBooks: s.opening, event: story.events.find((e) => e.step.day === s.from) ?? null }))
  const stays = last.to === end
  const quota = quotaOf(last.stake)
  const { positions: standing, overdraft } = stays ? partOf(last.books.euro, quota) : { positions: {}, overdraft: 0 }
  const positions: Positions = { ...standing }
  for (const s of spans) if (!stays || s.to !== end) for (const [id, amount] of Object.entries(incomeOnly(partOf(s.books.euro, s.quota).positions))) add(positions, id, amount)
  return {
    id: member.clientId, name, positions, overdraft, fy: last.books.fy, member: memberOn(member, last.to), spans, until: last.to, foreign: member.currency === 'EUR' ? null : { average: last.books.average, closing: last.books.closing },
    parts: Object.fromEntries(Object.entries(last.books.parts).map(([p, v]) => [p, round(v * quota)])),
  }
}

/** What the companies show towards each other while both were in the sums. With a joint venture only the part that is in the sums can go out of them (§ 310 Abs. 2 with §§ 303 to 305 HGB). */
function mutualItems(db: Db, read: Reader, companies: Company[], links: Link[], end: string): Mutual[] {
  const parent = companies[0]!
  const start = parent.fy?.start ?? end
  const cuts = [...new Set([start, ...companies.flatMap((c) => c.spans.flatMap((s) => [s.from, addDays(s.to, 1)]))])].filter((d) => d >= start && d <= end).sort()
  const result = new Map<string, Mutual>()
  cuts.forEach((from, i) => {
    const to = cuts[i + 1] ? addDays(cuts[i + 1]!, -1) : end
    const spanOf = (c: Company) => (c.member ? c.spans.find((s) => s.from <= from && s.to >= to) : { quota: 1, books: { average: 1, closing: 1 } })
    const quotas = new Map(companies.flatMap((c) => { const s = spanOf(c); return s ? [[c.id, s.quota] as const] : [] }))
    for (const c of companies) {
      const span = spanOf(c)
      if (!span) continue
      const client = getClient(db, c.id)
      const fy = fiscalYearAt(db, c.id, to)
      for (const m of fy ? read.mutual(db, client, fy, to, links, from) : to === end ? read.openingMutual(db, client, end, links) : []) {
        if (!quotas.has(m.other) || (m.group === 'debts' && to !== end)) continue
        const rate = m.group === 'debts' ? span.books.closing : span.books.average
        const key = `${m.owner}:${m.other}:${m.group}`
        const item = result.get(key) ?? result.set(key, { ...m, positions: {} }).get(key)!
        const euro = rate === 1 ? m.positions : Object.fromEntries(Object.entries(m.positions).map(([p, v]) => [p, Math.round(v / rate)]))
        for (const [id, amount] of Object.entries(proportionBySide(euro, Math.min(quotas.get(m.owner)!, quotas.get(m.other)!)))) add(item.positions, id, amount)
      }
    }
  })
  return [...result.values()]
}

/** Shares in subsidiaries stand in a row of their own, other holdings as a rule under "Beteiligungen"; what the parent's books show goes first. */
function holdingRowsOf(own: Positions, stories: Story[]): Map<number, Holding> {
  const left = { 'aktiva.A.III.1': own['aktiva.A.III.1'] ?? 0, 'aktiva.A.III.3': own['aktiva.A.III.3'] ?? 0 }
  const result = new Map<number, Holding>()
  for (const { member, stake, events } of stories.toSorted((a, b) => Number(b.stake?.method === 'full') - Number(a.stake?.method === 'full'))) {
    const [usual, other]: Holding[] = (stake ?? events.at(-1)?.before)?.method === 'full' ? ['aktiva.A.III.1', 'aktiva.A.III.3'] : ['aktiva.A.III.3', 'aktiva.A.III.1']
    const cost = stake?.cost ?? 0
    const row = left[usual!] < cost && left[other!] >= cost && cost > 0 ? other! : usual!
    left[row] -= cost
    result.set(member.clientId, row)
  }
  return result
}

/** Shares and the income from them in all companies: a municipality also counts what its companies hold in turn. */
function heldBy(companies: Company[]): Positions {
  const own: Positions = {}
  for (const c of companies) for (const id of ['aktiva.A.III.1', 'aktiva.A.III.3', 'guv.9']) add(own, id, c.positions[id] ?? 0)
  return own
}

export function consolidate(db: Db, group: Group, end: string): Consolidation {
  const { taxRate, books: read = hgbReader } = group
  const before = yearEarlier(end)
  const all = memberList(db, group.id).map((m) => ({ ...m, books: group.books }))
  const stories = all.filter((m) => m.acquired <= end).map((m) => storyOf(db, group, m, end))
  const links = db.all<Link>('SELECT id, clientId, account, otherId FROM groupLinks WHERE groupId = ?', [group.id])
  const notes = all.filter((m) => m.acquired > end && isSummed(m.method)).map((m) => `${m.name}: erst am ${formatDate(m.acquired)} erworben, noch nicht einbezogen.`)
  const noYear = (name: string) => `${name}: Für den ${formatDate(end)} ist kein Wirtschaftsjahr angelegt. Das Unternehmen fehlt im Abschluss.`
  const companies: Company[] = []
  const parent = getClient(db, group.parentId)
  const books = read.at(db, parent, end)
  if (books) companies.push({ id: parent.id, name: parent.name, positions: books.positions, overdraft: books.overdraft, fy: books.fy, member: null, spans: [], until: end, foreign: null, parts: books.parts })
  else notes.push(noYear(parent.name))
  for (const story of stories) {
    const company = companyOf(story.member.name, story, end, taxRate)
    if (company) companies.push(company)
    else if (story.spans.some((s) => isSummed(s.stake.method))) notes.push(noYear(story.member.name))
  }
  for (const c of companies) {
    const last = c.spans.at(-1)?.books ?? books!
    if (c.fy && c.until === end && c.fy.end !== end) notes.push(`${c.name}: Das Wirtschaftsjahr endet am ${formatDate(c.fy.end)}. Gerechnet ist mit einem Zwischenstand zum ${formatDate(end)} (§ 299 Abs. 2 HGB).`)
    if (last.unassigned) notes.push(`${c.name}: Es gibt Salden ohne Bilanzposition. Bitte zuerst den Einzelabschluss klären.`)
    if (c.spans.at(-1)?.books.noRates) notes.push(`${c.name}: Für den ${formatDate(end)} fehlen die Umrechnungskurse. Gerechnet ist mit 1 : 1.`)
  }
  const own = group.books ? heldBy(companies) : (books?.positions ?? {})
  const holdings = holdingRowsOf(own, stories)
  const { debts, income, checks } = eliminateMutual(companies.length ? mutualItems(db, read, companies, links, end) : [])

  const present = new Map(companies.map((c) => [c.id, c]))
  const stakeNow = (id: number) => (id === group.parentId ? 'parent' as const : (stories.find((s) => s.member.clientId === id)?.stake ?? null))
  const stakeThen = (id: number) => (id === group.parentId ? 'parent' as const : (stories.find((s) => s.member.clientId === id)?.atStart ?? null))
  const stocks = (year: string) => db.all<StockRow>('SELECT * FROM groupStocks WHERE groupId = ? AND year = ?', [group.id, year])
  const [stocksNow, stocksThen] = [stocks(end), stocks(before)]
  /** Goods between two companies in the sums. */
  const inside = (list: StockRow[], stakeOf: typeof stakeNow, there: (id: number) => boolean): InterimStock[] => list.flatMap((x) => {
    const [a, b] = [stakeOf(x.sellerId), stakeOf(x.buyerId)].map((s) => (s === 'parent' ? 1 : s && isSummed(s.method) ? quotaOf(s) : 0))
    return a && b && there(x.sellerId) && there(x.buyerId) ? [{ ...x, amount: round(x.amount * Math.min(a, b)) }] : []
  })
  const interimNow = inside(stocksNow, stakeNow, (id) => present.has(id))

  const paidIn = (test: (s: StakeSpan) => boolean) => stories.flatMap((s) => { const amount = sum(s.spans.filter(test).map((x) => percentOf(x.paid, x.stake.share))); return amount ? [{ company: s.member.clientId, amount }] : [] })
  const [paid, jointPaid, equityPaid] = [paidIn((s) => s.stake.method === 'full'), paidIn((s) => s.stake.method === 'proportional'), paidIn((s) => s.stake.method === 'equity')]
  const dividends = { affiliates: -(books?.parts['guv.9.vu'] ?? 0), all: -(own['guv.9'] ?? 0) }
  if (dividends.affiliates > 0 && paid.length === 0) notes.push('Das Mutterunternehmen zeigt Erträge aus verbundenen Unternehmen, aber keine Tochter eine Ausschüttung. Der Ertrag ist noch im Konzernergebnis enthalten.')
  let left = dividends.all
  /** Takes what the companies paid out of the parent's income from holdings; subsidiaries first, they may have a row of their own. */
  const payout = (list: typeof paid, amount: number) => {
    const r = eliminateDividends(group.parentId, amount, list)
    checks.push(...r.checks)
    left -= sum(r.checks.map((x) => x.eliminated))
    return r
  }
  const payouts = payout(paid, dividends.affiliates || Math.min(left, sum(paid.map((x) => x.amount)))).entries
  left = Math.max(0, Math.min(left, dividends.all - dividends.affiliates))
  for (const [id, amount] of [...Object.entries(payouts), ...Object.entries(payout(jointPaid, Math.min(left, sum(jointPaid.map((x) => x.amount)))).entries)]) add(income, id, amount)
  const claimed = new Map(payout(equityPaid, Math.min(left, sum(equityPaid.map((x) => x.amount)))).checks.map((c) => [c.debtor, c.eliminated]))

  const [capital, equity]: Positions[] = [read.tiers(stories, companies, holdings), {}]
  const [results, associates]: [Capital[], Associate[]] = [[], []]
  for (const story of stories) {
    const { member: { clientId, name }, stake, events } = story
    const holding = holdings.get(clientId)!
    const company = present.get(clientId)
    const sales = (test: (e: StakeEvent) => boolean): SaleResult[] => events.filter((e) => e.sale && test(e)).map((e) => ({ own: e.step.price - e.costSold, group: e.gain }))
    const closing = measure(stake, story.spans.at(-1)?.end ?? { equity: 0, currency: 0 }, end, taxRate)
    if (company || !isSummed(stake?.method)) for (const [id, amount] of Object.entries(capitalEntries(company?.positions ?? {}, stake, closing, company?.spans ?? [], sales((e) => e.before!.method !== 'equity'), holding))) add(capital!, id, amount)
    if (company && stake && isSummed(stake.method)) {
      const goodwill = stake.layers.filter((l) => l.kind === 'goodwill')
      const written = (day: string) => sum(goodwill.map((l) => worn(l, day)))
      results.push({
        clientId, name, share: stake.share, method: stake.method, stake, closing, goodwill: sum(goodwill.map((l) => l.amount)), goodwillBefore: written(before), goodwillNow: written(end) - written(before),
        reserves: sum(stake.layers.filter((l) => l.kind === 'reserves').map((l) => l.amount)), minorityResult: stake.method === 'full' ? sum(company.spans.map((s) => s.minorityResult)) : 0,
      })
    }
    const valueThen = openingAtEquity(story, taxRate)
    const [now, then] = [equityInterim(stocksNow, clientId, stakeNow, closing.value), equityInterim(stocksThen, clientId, stakeThen, valueThen)]
    const associate = associateOf(story, end, taxRate, holding, valueThen, now, then)
    if (!associate) continue
    associate.claimed = claimed.get(clientId) ?? 0
    associates.push(associate)
    for (const [id, amount] of Object.entries(associateEntries(associate, sales((e) => e.before!.method === 'equity'), now, then, taxRate))) add(equity!, id, amount)
    if (now.over) notes.push(`${name}: Zwischengewinne von ${formatCents(now.over)} € übersteigen den Wert der Beteiligung. Sie bleiben im Konzernergebnis.`)
    if (!associate.known) notes.push(`${name}: Für den ${formatDate(story.unknown.at(-1)!)} fehlen Eigenkapital und Ergebnis. Der Wert ist nur um die Abschreibungen fortgeschrieben.`)
  }
  const held = all.filter((m) => m.acquired <= end).map((m) => memberOn(m, end)).filter((m) => m.share > 0)
  if (!group.books) notes.push(...holdingNotes(own, stories, holdings, held))

  const other: Positions = {}
  const adjustments = db.all<AdjustmentRow>('SELECT * FROM groupAdjustments WHERE groupId = ? AND year = ?', [group.id, end])
  for (const a of adjustments) {
    add(other, a.debit, a.amount)
    add(other, a.credit, -a.amount)
  }
  const columns: Consolidation['columns'] = [
    { id: 'capital', label: 'Kapital', positions: capital! },
    { id: 'debts', label: 'Schulden', positions: debts },
    { id: 'income', label: 'Aufwand und Ertrag', positions: income },
    { id: 'interim', label: 'Zwischenergebnis', positions: eliminateInterim(interimNow, inside(stocksThen, stakeThen, () => true), taxRate) },
    ...(associates.length ? [{ id: 'equity' as const, label: 'At equity', positions: equity! }] : []),
    { id: 'other', label: 'Sonstige', positions: other },
  ]
  const result: Positions = {}
  for (const part of [...companies, ...columns]) for (const [id, amount] of Object.entries(part.positions)) add(result, id, amount)
  const problems = held.flatMap((m) => { const text = methodProblem(m); return text ? [{ clientId: m.clientId, name: m.name, text }] : [] })
  const nameOf = (id: number) => (id === group.parentId ? parent.name : all.find((m) => m.clientId === id)!.name)
  return {
    end, companies, columns, group: result, capital: results, associates, others: held.filter((m) => m.method === 'cost'), stories, holdings, problems, interim: interimProfit(interimNow), adjustments, notes,
    checks: checks.map((x) => ({ ...x, creditorName: nameOf(x.creditor), debtorName: nameOf(x.debtor) })),
  }
}

/** Whether the shares stand where they are taken out, and whether there is a group at all. */
function holdingNotes(own: Positions, stories: Story[], holdings: Map<number, Holding>, held: Member[]): string[] {
  const cost = (row: Holding, test: (s: Stake) => boolean) => sum(stories.filter((s) => s.stake && holdings.get(s.member.clientId) === row && test(s.stake)).map((s) => s.stake!.cost))
  return [
    ...((own['aktiva.A.III.1'] ?? 0) !== cost('aktiva.A.III.1', (s) => s.method !== 'cost') ? ['Der Buchwert der Anteile beim Mutterunternehmen weicht von den eingetragenen Anschaffungskosten ab. Der Unterschied bleibt unter „Anteile an verbundenen Unternehmen“ stehen.'] : []),
    ...((own['aktiva.A.III.3'] ?? 0) < cost('aktiva.A.III.3', () => true) ? ['Die Beteiligungen beim Mutterunternehmen sind niedriger gebucht als die eingetragenen Anschaffungskosten. Der Unterschied bleibt unter „Beteiligungen“ stehen.'] : []),
    ...(held.length && !held.some((m) => m.influence === 'control' || m.influence === null) ? ['Der Konzern hat kein Tochterunternehmen. Einen Konzernabschluss gibt es nur mit mindestens einer Tochter (§ 290 HGB); Beteiligungen allein stehen im Jahresabschluss zu Anschaffungskosten.'] : []),
  ]
}

export interface GroupSheetRow extends Pick<PositionInfo, 'id' | 'no' | 'label' | 'level' | 'part'> {
  bold: boolean
  companies: number[]
  total: number
  columns: number[]
  group: number
  previous: number
}

/** The work sheet: every company, their sum, each adjustment, the group and last year's group. */
export function groupSheet(db: Db, group: Group, end: string, c: Consolidation = consolidate(db, group, end), before?: Consolidation) {
  const previousEnd = yearEarlier(end)
  const last = fiscalYearAt(db, group.parentId, previousEnd) ? statementFigures((before ?? consolidate(db, group, previousEnd)).group) : null
  const parts = c.companies.map((x) => statementFigures(x.positions))
  const columns = c.columns.map((x) => statementFigures(x.positions))
  const figures = statementFigures(c.group)
  const rows = groupRows.flatMap((r): GroupSheetRow[] => {
    const companies = parts.map((p) => p[r.id] ?? 0)
    const adjusted = columns.map((p) => p[r.id] ?? 0)
    const previous = last?.[r.id] ?? 0
    if ([...companies, ...adjusted, previous, figures[r.id] ?? 0].every((v) => v === 0)) return []
    return [{ id: r.id, no: r.no, label: r.label, level: r.level, part: r.part, bold: r.level === 0 && (r.part !== 'guv' || Boolean(r.sum)), companies, total: sum(companies), columns: adjusted, group: figures[r.id] ?? 0, previous }]
  })
  const side = (part: 'aktiva' | 'passiva') => sum(rows.filter((r) => r.part === part && r.level === 0).map((r) => r.group))
  const { stories, holdings: _, companies: __, ...shown } = c
  /** Purchases and sales of the year with their result. */
  const events = stories.flatMap((s) => s.events.map((e) => ({ clientId: s.member.clientId, day: e.step.day, sale: e.sale, gain: e.gain, equity: e.equity })))
  return { ...shown, events, companies: c.companies.map(({ id, name }) => ({ id, name })), rows, balance: { aktiva: side('aktiva'), passiva: side('passiva') }, previousEnd: last ? previousEnd : null }
}
