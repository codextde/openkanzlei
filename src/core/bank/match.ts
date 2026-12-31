import { addDays, diffDays, formatDate } from '../dates.ts'
import { type Cents, formatCents } from '../money.ts'
import { hints } from './hints.ts'
import { nameKey, nameSimilarity } from './names.ts'
import { plain, type StatementLine } from './statement.ts'

export interface MatchLine extends Pick<StatementLine, 'date' | 'amount' | 'name' | 'iban' | 'text' | 'type' | 'code' | 'endToEndId' | 'batchId' | 'fee' | 'returned' | 'parts'> {
  id: number
  /** `amount` is in euro. This is the money in the other currency: `own` when the account is kept in it, otherwise what was sent. */
  fx?: { currency: string; amount: Cents; own?: boolean } | null
}
export interface MatchItem {
  entryId: number
  account: string
  partnerId: number | null
  name: string
  kind: 'customer' | 'supplier'
  date: string
  doc1: string | null
  open: Cents
  /** Tax key for a cash discount on this item. */
  taxKey: string | null
  documentId: number | null
  /** What is open in the currency of the invoice; positive like the sum of an invoice. */
  fx?: { currency: string; open: Cents } | null
}
export interface MatchPartner {
  id: number
  account: string
  name: string
  iban: string | null
  kind: 'customer' | 'supplier'
  discountDays: number | null
  discountPercent: number | null
}
export interface MatchRule {
  id: number
  iban: string | null
  name: string | null
  text: string | null
  direction: 'in' | 'out' | null
  minAmount: Cents | null
  maxAmount: Cents | null
  account: string
  taxKey: string | null
  bookingText: string | null
  cost1: string | null
  cost2: string | null
  source: 'user' | 'learned'
  hits: number
}
/** A payment or a whole file of ours that the bank has carried out. */
export interface MatchPayment {
  ids: number[]
  endToEndId: string | null
  batchId: string | null
  /** Sign of the bank: negative for transfers. */
  amount: Cents
  date: string
  lines: ProposalLine[]
  /** Outside of SEPA: the sum in its currency; the amounts of the lines are in it too. The bank does not always give the id back. */
  fx?: { currency: string; amount: Cents }
  name?: string
}
export interface MatchEntry {
  id: number
  date: string
  amount: Cents
  contra: string
  doc1: string | null
  text: string | null
}
export interface MatchPast {
  date: string
  amount: Cents
  iban: string | null
  name: string | null
  endToEndId: string | null
  contra: string
  taxKey: string | null
  doc1: string | null
}
export interface MatchContext {
  items: MatchItem[]
  partners: MatchPartner[]
  rules: MatchRule[]
  /** Rules for many clients; what this one has done itself goes first. */
  firmRules?: MatchRule[]
  own: { iban: string; name: string }[]
  payments: MatchPayment[]
  /** Debits we had the bank give back. */
  reversals?: MatchPayment[]
  /** Bookings on this bank account that no statement line belongs to yet. */
  entries: MatchEntry[]
  past: MatchPast[]
  accounts: { transit: string; fees: string }
  chart: 'skr03' | 'skr04'
  deductsVat: boolean
  /** Units of a currency for one euro. */
  rate?: (currency: string, date: string) => number | null
  /** Euro movements on our other accounts from or to this one, for an exchange between them. */
  transfers?: { iban: string; date: string; amount: Cents }[]
}

export interface ProposalLine {
  /** Sign of the bank account; all lines together are the amount of the statement line. */
  amount: Cents
  contra: string
  taxKey?: string | null
  doc1?: string | null
  text?: string | null
  discount?: Cents | null
  cost1?: string | null
  cost2?: string | null
  documentId?: number | null
  /** Open item this line settles. */
  itemId?: number | null
  /** Euro value of what this line settles, with the sign of the bank; the rest up to `amount` is exchange difference. */
  settles?: Cents | null
}
export interface Proposal {
  kind: 'entry' | 'payment' | 'transfer' | 'item' | 'items' | 'partial' | 'return' | 'rule' | 'hint' | 'account'
  lines: ProposalLine[]
  /** Existing booking to link instead of a new one. */
  entryId?: number
  paymentIds?: number[]
  ruleId?: number
  confidence: number
  reason: string
}
/** From here on "accept all sure ones" takes a proposal. */
export const sure = 0.9

const cut = (text: string, max = 60) => text.replace(/\s+/g, ' ').trim().slice(0, max)
const spelled = (text: string) => text.toUpperCase().replace(/Ä/g, 'AE').replace(/Ö/g, 'OE').replace(/Ü/g, 'UE').replace(/ß/g, 'SS')

/** Finds a document number in a purpose text, however it is spaced: "RE 2026 / 1101" for "RE-2026-1101". */
export function mentions(text: string, doc: string | null): boolean {
  const parts = spelled(doc ?? '').match(/[A-Z]+|\d+/g)
  if (!parts || parts.join('').length < 3 || !parts.some((p) => /\d{2}/.test(p))) return false
  const find = (list: string[]) => new RegExp(`(?<![A-Z0-9])${list.join('[^A-Z0-9]*')}(?!\\d)`).test(spelled(text))
  if (find(parts)) return true
  const digits = parts.filter((p) => /\d/.test(p))
  if (digits.join('').length >= 5 && digits.length < parts.length && find(digits)) return true
  // Statement lines break after 27 characters, also inside a number.
  const compact = parts.join('')
  return compact.length >= 7 && new RegExp(`(?<!\\d)${compact}(?!\\d)`).test(plain(text))
}

const itemName = (item: MatchItem) => (item.doc1 ? `Rechnung ${item.doc1}` : `Posten vom ${formatDate(item.date)}`)

interface Target {
  amount: Cents
  name: string | null
  iban: string | null
  text: string
  date: string
  fx?: MatchLine['fx']
}

const personText = (kind: MatchItem['kind'], name: string) => cut(`${kind === 'customer' ? 'Zahlung' : 'Überweisung'} ${name}`)

/** Invoices in another currency. They count as paid in their own currency; what the euro gained or lost since then is left over. */
function matchForeign(t: Target, c: MatchContext, taken: Map<number, Cents>): Proposal | null {
  const sign = Math.sign(t.amount)
  const paid = Math.abs(t.amount)
  const items = c.items.flatMap((i) => {
    const value = (i.kind === 'customer' ? i.open : -i.open) * sign
    const rest = value - (taken.get(i.entryId) ?? 0)
    if (!i.fx || rest <= 0 || i.date > addDays(t.date, 5)) return []
    const open = Math.round((Math.abs(i.fx.open) * rest) / value)
    const rate = c.rate?.(i.fx.currency, t.date)
    return [{ ...i, currency: i.fx.currency, rest, open, expected: rate ? Math.round(open / rate) : rest }]
  })
  if (items.length === 0) return null
  type Foreign = (typeof items)[number]
  const total = (list: Foreign[], key: 'open' | 'expected') => list.reduce((n, i) => n + i[key], 0)
  const sent = t.fx ? Math.abs(t.fx.amount) : null
  /** exact: the bank names the sum in the other currency. near: the sum in euro fits to the rate of the day. */
  const fit = (list: Foreign[]): 'exact' | 'near' | 'far' | null => {
    if (sent !== null) return list.every((i) => i.currency === t.fx!.currency) && total(list, 'open') === sent ? 'exact' : null
    const off = Math.abs(paid - total(list, 'expected')) / total(list, 'expected')
    return off <= 0.02 ? 'near' : off <= 0.05 ? 'far' : null
  }
  const lines = (list: Foreign[]): ProposalLine[] => {
    let left = paid
    return list.map((i, n) => {
      const share = n === list.length - 1 ? left : Math.round((paid * i.expected) / total(list, 'expected'))
      left -= share
      return { amount: sign * share, settles: sign * i.rest, contra: i.account, doc1: i.doc1, itemId: i.entryId, documentId: null, text: personText(i.kind, i.name) }
    })
  }
  const sum = (list: Foreign[]) => `${formatCents(total(list, 'open'))} ${list[0]!.currency}`

  const named = items.filter((i) => mentions(t.text, i.doc1))
  if (named.length) {
    const label = named.length === 1 ? `Nummer ${named[0]!.doc1} im Verwendungszweck` : `${named.length} Rechnungsnummern im Verwendungszweck`
    const hit = fit(named)
    if (hit) return { kind: named.length > 1 ? 'items' : 'item', lines: lines(named), confidence: { exact: 0.97, near: 0.9, far: 0.75 }[hit], reason: `${label}, ${sum(named)}${hit === 'exact' ? ' stimmen' : ' zum Tageskurs'}` }
    const [item] = named
    if (named.length === 1 && item && sent !== null && item.currency === t.fx!.currency && sent < item.open) {
      const partner = c.partners.find((p) => p.account === item.account)
      const percent = partner?.discountPercent ?? 0
      if (percent && sent === item.open - Math.round((item.open * percent) / 100)) {
        const discount = Math.round((item.rest * percent) / 100)
        const late = partner?.discountDays ? diffDays(addDays(item.date, partner.discountDays), t.date) : 99
        return { kind: 'item', lines: [{ ...lines([item])[0]!, settles: sign * (item.rest - discount), discount, taxKey: item.taxKey }], confidence: late <= 5 ? 0.95 : 0.8, reason: `${label}, ${sum(named)} mit ${percent.toLocaleString('de-DE')} % Skonto` }
      }
      return { kind: 'partial', lines: [{ ...lines([item])[0]!, settles: sign * Math.round((item.rest * sent) / item.open) }], confidence: 0.8, reason: `${label}, Teilzahlung: ${formatCents(item.open - sent)} ${item.currency} bleiben offen` }
    }
  }
  const learned = c.rules.find((r) => t.iban && r.iban === t.iban)
  const theirs = items.filter((i) => {
    const iban = c.partners.find((p) => p.account === i.account)?.iban?.replace(/\s/g, '')
    return t.iban && (iban === t.iban || learned) ? iban === t.iban || learned?.account === i.account : nameSimilarity(t.name, i.name) >= 0.8
  })
  const fits = theirs.filter((i) => ['exact', 'near'].includes(fit([i]) ?? ''))
  if (fits.length) {
    const exact = sent !== null
    return { kind: 'item', lines: lines([fits[0]!]), confidence: fits.length > 1 ? 0.7 : exact ? 0.93 : 0.8, reason: `Geschäftspartner und ${sum([fits[0]!])}${exact ? '' : ' zum Tageskurs'} passen zu ${itemName(fits[0]!)}` }
  }
  const only = sent === null ? [] : items.filter((i) => fit([i]) === 'exact')
  return only.length === 1 ? { kind: 'item', lines: lines([only[0]!]), confidence: 0.6, reason: `Nur der Betrag passt zu ${itemName(only[0]!)}, ${sum(only)}` } : null
}

const wording = (tx: MatchLine) => [tx.text, tx.endToEndId].filter(Boolean).join(' ')
/** Among a few payments of ours a number as short as "CV-1" says enough when it stands there exactly so. */
const quotes = (tx: MatchLine, doc: string | null | undefined): boolean =>
  mentions(wording(tx), doc ?? null) || (/[a-z]/i.test(doc ?? '') && /\d/.test(doc!) && ` ${spelled(wording(tx)).replace(/[^A-Z0-9-/.]+/g, ' ')} `.includes(` ${spelled(doc!)} `))
/** Two equal payments to the same company differ only by this. */
const names = (tx: MatchLine, p: MatchPayment) => (p.endToEndId !== null && p.endToEndId === tx.endToEndId) || p.lines.some((l) => quotes(tx, l.doc1))

/** A payment of ours abroad. The statement names its id, the sum in its currency or only the euro; what the euro gained or lost since the invoice is left over. */
function matchSent(tx: MatchLine, c: MatchContext, used: Used): Proposal | null {
  const hits = c.payments.flatMap((p) => {
    if (!p.fx || used.payments.get(p) || Math.sign(p.fx.amount) !== Math.sign(tx.amount) || Math.abs(diffDays(p.date, tx.date)) > 14) return []
    const { currency, amount } = p.fx
    const rate = c.rate?.(currency, tx.date)
    const expected = rate ? amount / rate : p.lines.reduce((n, l) => n + (l.settles ?? 0), 0)
    const exact = tx.fx?.currency === currency ? Math.abs(tx.fx.amount) === Math.abs(amount) : currency === 'EUR' && !tx.fx && tx.amount === amount
    if (!exact && (tx.fx?.currency === currency || !expected || Math.abs(tx.amount / expected - 1) > 0.05)) return []
    if (p.endToEndId !== null && p.endToEndId === tx.endToEndId) return [{ p, score: 0.99 }]
    if (names(tx, p)) return [{ p, score: exact ? 0.95 : 0.9 }]
    // The number of another bill says that it is not this payment.
    return nameSimilarity(tx.name, p.name ?? null) >= 0.8 && !used.named.has(p) && !c.items.some((i) => quotes(tx, i.doc1)) ? [{ p, score: exact ? 0.9 : 0.8 }] : []
  })
  const best = hits.filter((h) => !used.payments.has(h.p)).toSorted((a, b) => b.score - a.score || a.p.date.localeCompare(b.p.date))[0]
  if (!best) return null
  const { p } = best
  const score = hits.filter((h) => h.score === best.score).length > 1 ? Math.min(best.score, 0.75) : best.score
  let left = tx.amount
  const lines = p.lines.map((l, i) => {
    const share = i === p.lines.length - 1 ? left : Math.round((tx.amount * l.amount) / p.fx!.amount)
    left -= share
    return { ...l, amount: share }
  })
  return { kind: 'payment', lines, paymentIds: p.ids, confidence: score, reason: `Aus der Zahlungsliste, ${formatCents(Math.abs(p.fx!.amount))} ${p.fx!.currency}` }
}

/** Everything one incoming or outgoing amount can settle. `amount` is the full sum including a charge kept back. */
function matchItems(t: Target, c: MatchContext, taken: Map<number, Cents>): Proposal | null {
  const foreign = matchForeign(t, c, taken)
  if (foreign) return foreign
  const sign = Math.sign(t.amount)
  const total = Math.abs(t.amount)
  // Money in: customers pay, suppliers refund. Money out: the other way round.
  const items = c.items
    .map((i) => ({ ...i, rest: (i.kind === 'customer' ? i.open : -i.open) * sign - (taken.get(i.entryId) ?? 0) }))
    // In another currency only the same euro counts here; anything near it would look like a cash discount.
    .filter((i) => i.rest > 0 && i.date <= addDays(t.date, 5) && (!i.fx || i.rest === total))
  if (items.length === 0) return null
  const partnerOf = (i: MatchItem) => c.partners.find((p) => p.account === i.account)
  const learned = c.rules.find((r) => t.iban && r.iban === t.iban && c.partners.some((p) => p.account === r.account))
  const byIban = new Set([...c.partners.filter((p) => t.iban && p.iban?.replace(/\s/g, '') === t.iban).map((p) => p.account), ...(learned ? [learned.account] : [])])
  const likeness = new Map<string, number>()
  const isPartner = (i: MatchItem) => {
    if (byIban.size) return byIban.has(i.account)
    if (!likeness.has(i.account)) likeness.set(i.account, nameSimilarity(t.name, i.name))
    return likeness.get(i.account)! >= 0.8
  }
  const line = (i: (typeof items)[number], amount: Cents, discount = 0): ProposalLine => ({
    amount: sign * amount, contra: i.account, doc1: i.doc1, itemId: i.entryId, documentId: null,
    text: personText(i.kind, i.name),
    ...(discount ? { discount, taxKey: i.taxKey } : {}),
  })
  const discountFor = (i: (typeof items)[number], paid: Cents): { discount: Cents; late: number } | null => {
    const discount = i.rest - paid
    const partner = partnerOf(i)
    const percent = partner?.discountPercent ?? 0
    if (discount <= 0 || discount > (i.rest * Math.max(percent, 3)) / 100 + 2) return null
    return { discount, late: percent && partner?.discountDays ? diffDays(addDays(i.date, partner.discountDays), t.date) : 99 }
  }

  const named = items.filter((i) => mentions(t.text, i.doc1))
  if (named.length) {
    const sum = named.reduce((n, i) => n + i.rest, 0)
    const label = named.length === 1 ? `Nummer ${named[0]!.doc1} im Verwendungszweck` : `${named.length} Rechnungsnummern im Verwendungszweck`
    const known = named.every(isPartner)
    if (sum === total) return { kind: named.length > 1 ? 'items' : 'item', lines: named.map((i) => line(i, i.rest)), confidence: known ? 0.99 : 0.95, reason: `${label}, Betrag stimmt` }
    const cuts = named.map((i) => ({ i, off: discountFor(i, i.rest - Math.round((i.rest * (partnerOf(i)?.discountPercent ?? 0)) / 100)) }))
    if (named.length === 1) {
      const [item] = named as [(typeof named)[number]]
      const off = discountFor(item, total)
      if (off) return { kind: 'item', lines: [line(item, total, off.discount)], confidence: off.late <= 5 ? 0.95 : 0.8, reason: `${label}, ${formatCents(off.discount)} Skonto${off.late > 5 && off.late < 99 ? `, Frist seit ${off.late} Tagen vorbei` : ''}` }
      if (total < item.rest) return { kind: 'partial', lines: [line(item, total)], confidence: 0.8, reason: `${label}, Teilzahlung: ${formatCents(item.rest - total)} bleiben offen` }
    } else if (cuts.every((x) => x.off) && cuts.reduce((n, x) => n + x.i.rest - x.off!.discount, 0) === total) {
      return { kind: 'items', lines: cuts.map((x) => line(x.i, x.i.rest - x.off!.discount, x.off!.discount)), confidence: 0.93, reason: `${label}, mit Skonto` }
    }
    if (total > sum) {
      const { account, name, kind } = named[0]!
      return { kind: 'items', lines: [...named.map((i) => line(i, i.rest)), { amount: sign * (total - sum), contra: account, text: cut(`${kind === 'customer' ? 'Überzahlung' : 'Anzahlung'} ${name}`) }], confidence: 0.6, reason: `${label}, ${formatCents(total - sum)} zu viel` }
    }
  }

  const theirs = items.filter(isPartner)
  const who = byIban.size ? 'IBAN' : 'Name'
  const weight = byIban.size ? 0.02 : 0
  const same = theirs.filter((i) => i.rest === total)
  if (same.length) return { kind: 'item', lines: [line(same[0]!, total)], confidence: (same.length === 1 ? 0.92 : 0.78) + weight, reason: `${who} und Betrag passen zu ${itemName(same[0]!)}${same.length > 1 ? `, ${same.length} gleiche Beträge offen` : ''}` }
  const reduced = theirs.map((i) => ({ i, off: discountFor(i, total) })).filter((x) => x.off && x.off.late < 99)
  if (reduced.length) {
    const { i, off } = reduced[0]!
    return { kind: 'item', lines: [line(i, total, off!.discount)], confidence: (reduced.length === 1 && off!.late <= 5 ? 0.9 : 0.7) + weight, reason: `${who} passt, ${itemName(i)} mit ${formatCents(off!.discount)} Skonto` }
  }
  const combination = subset(theirs, total)
  if (combination) return { kind: 'items', lines: combination.items.map((i) => line(i, i.rest)), confidence: combination.unique ? 0.88 : 0.65, reason: `${who} passt, ${combination.items.length} Rechnungen ergeben den Betrag` }
  const exact = items.filter((i) => i.rest === total)
  if (theirs.length === 0 && exact.length === 1) return { kind: 'item', lines: [line(exact[0]!, total)], confidence: 0.6, reason: `Nur der Betrag passt zu ${itemName(exact[0]!)}` }
  if (theirs.length) {
    const oldest = theirs.toSorted((a, b) => a.date.localeCompare(b.date))[0]!
    if (total < oldest.rest) return { kind: 'partial', lines: [line(oldest, total)], confidence: 0.6, reason: `${who} passt, vermutlich Teilzahlung auf ${itemName(oldest)}` }
    return { kind: 'account', lines: [{ amount: t.amount, contra: oldest.account, text: cut(`Zahlung ${oldest.name}`) }], confidence: 0.55, reason: `${who} passt, aber keine Rechnung über diesen Betrag` }
  }
  return null
}

/** Two to five items with exactly this sum, the oldest first. Looks at 24 items at most. */
function subset<T extends { rest: Cents; date: string }>(items: T[], total: Cents): { items: T[]; unique: boolean } | null {
  const list = items.toSorted((a, b) => a.date.localeCompare(b.date)).slice(0, 24)
  const found: T[][] = []
  const walk = (start: number, rest: Cents, chosen: T[]) => {
    if (found.length > 1) return
    if (rest === 0 && chosen.length > 1) return void found.push(chosen)
    if (rest <= 0 || chosen.length === 5) return
    for (let i = start; i < list.length; i++) walk(i + 1, rest - list[i]!.rest, [...chosen, list[i]!])
  }
  walk(0, total, [])
  return found.length ? { items: found[0]!, unique: found.length === 1 } : null
}

function matchRule(tx: Target & { type: string | null }, rules: MatchRule[]): MatchRule | null {
  const text = plain(`${tx.name ?? ''} ${tx.text} ${tx.type ?? ''}`)
  const size = Math.abs(tx.amount)
  const hits = rules.filter(
    (r) =>
      (r.iban || r.name || r.text) &&
      (!r.direction || (r.direction === 'in') === tx.amount > 0) &&
      (!r.iban || r.iban === tx.iban) &&
      (!r.name || (r.source === 'learned' ? nameKey(tx.name) === r.name : plain(tx.name).includes(plain(r.name)))) &&
      (!r.text || text.includes(plain(r.text))) &&
      (r.minAmount === null || size >= r.minAmount) &&
      (r.maxAmount === null || size <= r.maxAmount),
  )
  const detail = (r: MatchRule) => (r.source === 'user' ? 100 : 0) + [r.iban, r.name, r.text, r.minAmount, r.maxAmount, r.direction].filter((x) => x !== null).length * 10 + Math.min(9, r.hits)
  return hits.sort((a, b) => detail(b) - detail(a))[0] ?? null
}

/** Same partner, about the same sum, a month apart. */
function recurring(tx: MatchLine, past: MatchPast[]): MatchPast[] {
  const same = past.filter((p) => Math.sign(p.amount) === Math.sign(tx.amount) && (tx.iban ? p.iban === tx.iban : nameKey(tx.name) !== '' && nameKey(p.name) === nameKey(tx.name)) && Math.abs(p.amount - tx.amount) <= Math.abs(tx.amount) * 0.02 && p.date < tx.date)
  const last = same.toSorted((a, b) => b.date.localeCompare(a.date)).slice(0, 2)
  return last.length === 2 && last.every((p, i) => Math.abs(diffDays(p.date, i === 0 ? tx.date : last[0]!.date) - 30.5) <= 5) ? last : []
}

/** What lines before this one have taken. */
interface Used {
  entries: Set<number>
  /** True when it was clear that it is this one; else it still makes the others uncertain. */
  payments: Map<MatchPayment, boolean>
  /** Payments abroad some line names by id or number, wherever it stands in the list. */
  named: Set<MatchPayment>
}

function propose(tx: MatchLine, c: MatchContext, taken: Map<number, Cents>, used: Used): Proposal | null {
  const text = wording(tx)

  const booked = tx.fx?.own ? tx.fx.amount : tx.amount
  const entries = c.entries.filter((e) => !used.entries.has(e.id) && e.amount === booked && Math.abs(diffDays(e.date, tx.date)) <= 6)
  if (entries.length) {
    const score = (e: MatchEntry) => (mentions(text, e.doc1) ? 4 : 0) + (nameSimilarity(tx.name, e.text) >= 0.6 ? 2 : 0) - Math.abs(diffDays(e.date, tx.date)) / 10
    const best = entries.toSorted((a, b) => score(b) - score(a))[0]!
    return { kind: 'entry', entryId: best.id, lines: [{ amount: best.amount, contra: best.contra, doc1: best.doc1, text: best.text }], confidence: entries.length === 1 || score(best) >= 1.5 ? 0.97 : 0.85, reason: `Schon gebucht am ${formatDate(best.date)}` }
  }

  const isOurs = (p: MatchPayment) => p.amount === tx.amount && Boolean((p.batchId && tx.batchId && (tx.batchId === p.batchId || p.batchId.startsWith(`${tx.batchId}-`))) || (p.endToEndId && p.endToEndId === tx.endToEndId))
  const reversed = c.reversals?.find(isOurs)
  if (reversed) return { kind: 'return', lines: reversed.lines, confidence: 0.99, reason: reversed.ids.length === 1 ? 'Storno einer Lastschrift aus der Zahlungsliste' : `Storno von ${reversed.ids.length} Lastschriften aus der Zahlungsliste` }

  const free = c.payments.filter((p) => !p.fx && !used.payments.get(p))
  const known = free.find((p) => !used.payments.has(p) && isOurs(p))
  const alike = known ? [] : free.filter((p) => p.amount === tx.amount && !tx.name && p.ids.length > 1 && Math.abs(diffDays(p.date, tx.date)) <= 5)
  const ours = known ?? alike.find((p) => !used.payments.has(p))
  if (ours) return { kind: 'payment', lines: ours.lines, paymentIds: ours.ids, confidence: alike.length > 1 ? 0.75 : 0.99, reason: ours.ids.length === 1 ? 'Aus der Zahlungsliste' : `Sammler mit ${ours.ids.length} Zahlungen aus der Zahlungsliste` }

  const sent = matchSent(tx, c, used)
  if (sent) return sent

  const own = c.own.find((o) => o.iban === tx.iban)
  if (own) {
    // Between two currencies both sides take the euro that moved, otherwise transit would not come out even.
    const other = tx.fx?.own ? c.transfers?.find((x) => x.iban === own.iban && Math.sign(x.amount) !== Math.sign(tx.amount) && Math.abs(diffDays(x.date, tx.date)) <= 5 && Math.abs(Math.abs(x.amount) - Math.abs(tx.amount)) <= Math.abs(tx.amount) * 0.05) : undefined
    return { kind: 'transfer', lines: [{ amount: other ? -other.amount : tx.amount, contra: c.accounts.transit, text: cut(`Umbuchung ${own.name}`) }], confidence: tx.fx?.own && !other ? 0.75 : 0.97, reason: `Eigenes Konto: ${own.name}${tx.fx?.own ? (other ? `, dort ${formatCents(-other.amount)} €` : ', zum Tageskurs') : ''}` }
  }

  if (tx.returned) {
    const before = c.past.filter((p) => Math.sign(p.amount) !== Math.sign(tx.amount) && Math.abs(p.amount) === Math.abs(tx.amount) - tx.fee && p.date <= tx.date && ((tx.endToEndId && p.endToEndId === tx.endToEndId) || (tx.iban && p.iban === tx.iban) || nameSimilarity(p.name, tx.name) >= 0.8)).toSorted((a, b) => b.date.localeCompare(a.date))[0]
    if (before) {
      const lines: ProposalLine[] = [{ amount: tx.amount + tx.fee, contra: before.contra, taxKey: before.taxKey, doc1: before.doc1, text: cut(`Rückgabe ${tx.name ?? ''}`) }]
      if (tx.fee) lines.push({ amount: -tx.fee, contra: c.accounts.fees, text: 'Entgelt Rücklastschrift' })
      return { kind: 'return', lines, confidence: 0.92, reason: `Rückgabe der Zahlung vom ${formatDate(before.date)}` }
    }
  }

  // PayPal and card processors keep their charge: the customer paid the full sum.
  const gross = tx.returned ? tx.amount : tx.amount + tx.fee
  const fee: ProposalLine[] = gross === tx.amount ? [] : [{ amount: -tx.fee, contra: c.accounts.fees, text: cut(`Gebühr ${tx.name ?? tx.type ?? ''}`) }]

  if (tx.parts.length > 1) {
    const done = new Map(taken)
    const found = tx.parts.map((p) => {
      const hit = matchItems({ ...p, text: [p.text, p.endToEndId].filter(Boolean).join(' '), date: tx.date }, c, done)
      for (const l of hit?.lines ?? []) if (l.itemId) done.set(l.itemId, (done.get(l.itemId) ?? 0) + Math.abs(l.settles ?? l.amount) + (l.discount ?? 0))
      return hit
    })
    const hits = found.filter((f) => f !== null)
    if (hits.length === tx.parts.length) return { kind: 'items', lines: [...hits.flatMap((h) => h.lines), ...fee], confidence: Math.min(...hits.map((h) => h.confidence)), reason: `Sammler mit ${tx.parts.length} Zahlungen, alle zugeordnet` }
  }

  const item = matchItems({ amount: gross, name: tx.name, iban: tx.iban, text, date: tx.date, fx: tx.fx }, c, taken)
  const withFee = (p: Proposal): Proposal => (fee.length ? { ...p, lines: [...p.lines, ...fee], reason: `${p.reason}, Gebühr ${formatCents(tx.fee)}` } : p)
  if (item && item.confidence >= 0.8) return withFee(item)

  const rule = matchRule(tx, c.rules)
  const again = recurring(tx, c.past)
  const usual = rule ?? (again.length ? { account: again[0]!.contra, taxKey: again[0]!.taxKey, bookingText: null, cost1: null, cost2: null, id: undefined, source: 'learned' as const, hits: 2 } : null)
  const personal = usual && c.partners.some((p) => p.account === usual.account)
  if (usual && !(personal && item)) {
    const confidence = usual.source === 'user' ? 0.97 : Math.min(0.96, 0.74 + usual.hits * 0.08 + (again.length ? 0.08 : 0))
    const reason = again.length ? `Wie am ${again.map((p) => formatDate(p.date)).join(' und ')}` : usual.source === 'user' ? 'Regel' : `${usual.hits === 1 ? 'Einmal' : `${usual.hits}-mal`} so gebucht`
    const booking = usual.bookingText || cut([tx.name, tx.text].filter(Boolean).join(' '))
    return withFee({ kind: 'rule', ruleId: usual.id, lines: [{ amount: gross, contra: usual.account, taxKey: usual.taxKey, text: booking, cost1: usual.cost1, cost2: usual.cost2 }], confidence: personal ? Math.min(confidence, 0.7) : confidence, reason: personal ? 'Bekannter Geschäftspartner, kein offener Posten' : reason })
  }
  if (item) return withFee(item)

  // A supplier of its own comes first: straight to the expense, the invoice that follows would count twice.
  const partner = c.partners.find((p) => (tx.iban && p.iban?.replace(/\s/g, '') === tx.iban) || nameSimilarity(p.name, tx.name) >= 0.9)
  if (partner) return withFee({ kind: 'account', lines: [{ amount: gross, contra: partner.account, text: cut(`Zahlung ${partner.name}`) }], confidence: 0.55, reason: `${partner.name}, kein offener Posten` })

  const common = matchRule(tx, c.firmRules ?? [])
  if (common) {
    const booking = common.bookingText || cut([tx.name, tx.text].filter(Boolean).join(' '))
    return withFee({ kind: 'rule', lines: [{ amount: gross, contra: common.account, taxKey: c.deductsVat ? common.taxKey : null, text: booking }], confidence: common.iban ? 0.9 : 0.8, reason: 'Regel der Kanzlei' })
  }

  const all = [tx.name, tx.text, tx.type].filter(Boolean).join(' ')
  const hint = hints.find((h) => Boolean(h.incoming) === tx.amount > 0 && h.words.test(all))
  if (hint) return withFee({ kind: 'hint', lines: [{ amount: gross, contra: hint.accounts[c.chart], taxKey: hint.taxed && c.deductsVat ? '9' : null, text: cut([tx.name, tx.text].filter(Boolean).join(' ')) }], confidence: hint.confidence, reason: hint.label })
  return null
}

/** Proposals for a list of statement lines. What a sure proposal settles is not offered to the next line again. */
export function proposeAll(list: MatchLine[], c: MatchContext): Map<number, Proposal> {
  const taken = new Map<number, Cents>()
  const abroad = c.payments.filter((p) => p.fx)
  const used: Used = { entries: new Set(), payments: new Map(), named: new Set() }
  const sorted = list.toSorted((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
  if (abroad.length) for (const tx of sorted) for (const p of abroad) if (!used.named.has(p) && Math.sign(p.amount) === Math.sign(tx.amount) && names(tx, p)) used.named.add(p)
  const result = new Map<number, Proposal>()
  for (const tx of sorted) {
    const p = propose(tx, c, taken, used)
    if (!p) continue
    result.set(tx.id, p)
    if (p.entryId) used.entries.add(p.entryId)
    const payment = p.paymentIds && c.payments.find((x) => x.ids === p.paymentIds)
    if (payment) used.payments.set(payment, p.confidence >= 0.8)
    if (p.confidence >= 0.8) for (const l of p.lines) if (l.itemId) taken.set(l.itemId, (taken.get(l.itemId) ?? 0) + Math.abs(l.settles ?? l.amount) + (l.discount ?? 0))
  }
  return result
}
