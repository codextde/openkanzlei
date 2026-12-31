import { type Amount, amountsOf, type Day, dayIn, type Decimal, daysOf, decimalOf, type PaperRow, type Token, tokensOf } from './tokens.ts'

export type Column = 'book' | 'value' | 'amount' | 'debit' | 'credit' | 'saldo'
export interface Head {
  kind: Column
  x: number
  right: number
}
export interface Balance {
  /** `named`: "Kontostand am …", whether old or new shows only the order. */
  kind: 'opening' | 'closing' | 'carry' | 'named'
  row: number
  amount: Amount
  day: Day | null
  column: Column | null
}
/** One booking as printed. */
export interface Entry {
  row: number
  days: Day[]
  /** The day above the booking, where the paper prints it once for several. */
  heading: Day | null
  amount: Amount | null
  column: Column | null
  saldo: Amount | null
  texts: string[]
  /** A row with an amount only: a second booking of the day, or something else. */
  loose: boolean
  /** Why the amount may not be the one meant. */
  doubt: string | null
}
export interface Read {
  entries: Entry[]
  balances: Balance[]
  /** Rows of the bookings, with their purposes. */
  booked: Set<number>
  /** Rows with the words above the columns. */
  heads: Set<number>
  /** What was not understood: an amount without a place, a booking without an amount. */
  left: { row: number; text: string; booking: boolean }[]
}

const words: [Column, RegExp][] = [
  ['book', /^(buchungs?-?(tag|datum)?|bu\.?-?tag|datum|tag|date|booking)$/i],
  ['value', /^(wert(stellung(sdatum|stag)?)?|valuta(datum)?|value)$/i],
  ['debit', /^(soll|belastung(en)?|lasten|ausgang|ausgänge|auszahlung(en)?|abgang|abgänge|ausgaben|debit|outgoing)$/i],
  ['credit', /^(haben|gutschrift(en)?|gunsten|eingang|eingänge|einzahlung(en)?|zugang|zugänge|einnahmen|credit|incoming)$/i],
  ['saldo', /^(saldo|kontostand|guthaben|balance)$/i],
  ['amount', /^(betrag|umsatz|umsätze|amount)$/i],
]
const labels: [Balance['kind'], RegExp][] = [
  ['opening', /(?<!\p{L})(?:(?:alte[rsn]?|anfangs|vorherige[rs]?|letzte[rs]?|start)[- ]?(?:konto)?-?(?:stand|saldo|bestand|guthaben)|saldo-?vortrag|(?:opening|previous) balance)/giu],
  ['closing', /(?<!\p{L})(?:(?:neue[rsn]?|end|schlu(?:ss|ß)|aktuelle[rs]?)[- ]?(?:konto)?-?(?:stand|saldo|bestand|guthaben)|(?:closing|new) balance)/giu],
  ['carry', /(?<!\p{L})(?:(?:ü|ue)bertrag|zwischen-?(?:saldo|summe|stand)|(?:carried|brought) forward)/giu],
  ['named', /(?<!\p{L})(?:konto-?(?:stand|saldo)|(?:stand|saldo) (?:am|vom|per|zum|in)(?!\p{L}))/giu],
]
/** Rows with amounts that are neither bookings nor balances. */
const aside = /^\W*(?:(?:gesamt|zwischen)?summen?\b|gesamt|total|umsatzsumme|verfügbar|dispo|kreditlinie|(?:eingeräumte|geduldete|genehmigte)|kontoüberziehung|überziehung|freistellung|sollzins|habenzins|zinssatz|limit)|kreditlinie|verfügbarer (?:betrag|rahmen)/i
/** Words that say what an amount outside of the table is. */
const known = /summen?\b|gesamt|total|verfügbar|dispo|kredit(?:linie|rahmen|limit)|limit|überziehung|freistellung|zins|einlagensicherung|sicherungsgrenze|durchschnitt|(?:entgelte?|gebühr|preis)e?n? (?:pro|je|für|ab)(?!\p{L})/iu
const onlyDay = /^(?:(?:buchungs(?:tag|datum)|datum|gebucht am|buchungen vom)\s*:?)?$/i

interface Look {
  tokens: Token[]
  days: Day[]
  amounts: Amount[]
  heads: Head[] | null
  labels: { kind: Balance['kind']; from: number; to: number; right: number }[]
}

function lookAt(row: PaperRow, decimal: Decimal): Look {
  const tokens = tokensOf(row)
  const amounts = amountsOf(tokens, decimal)
  const days = daysOf(tokens).filter((d) => !amounts.some((a) => d.at >= a.from && d.at <= a.to))
  const heads = amounts.length || days.length ? [] : tokens.flatMap((t): Head[] => t.text.split(/[/|]/).flatMap((part) => words.find(([, pattern]) => pattern.test(part.replace(/[():.*]/g, '')))?.[0] ?? []).map((kind) => ({ kind, x: t.x, right: t.right })))
  const kinds = new Set(heads.map((h) => h.kind))
  const joined = tokens.map((t) => t.text).join(' ')
  const starts = tokens.map((_, i) => tokens.slice(0, i).reduce((n, t) => n + t.text.length + 1, 0))
  const tokenAt = (at: number) => starts.findLastIndex((s) => s <= at)
  const found: Look['labels'] = []
  for (const [kind, pattern] of labels)
    for (const m of joined.matchAll(pattern)) {
      const [from, to] = [tokenAt(m.index), tokenAt(m.index + m[0].length - 1)]
      if (!found.some((f) => from <= f.to && to >= f.from)) found.push({ kind, from, to, right: tokens[to]!.right })
    }
  const dated = kinds.has('book') || kinds.has('value')
  const header = kinds.size >= 2 && (dated || (found.length === 0 && kinds.has('debit') && kinds.has('credit')))
  return { tokens, days, amounts, heads: header ? heads : null, labels: found.sort((a, b) => a.from - b.from) }
}

/** The column an amount stands in, by the words above it, and how far beside them it is. */
function headOf(amount: Amount, heads: Head[] | null): { kind: Column; off: number } | null {
  const both = heads?.some((h) => h.kind === 'debit') && heads.some((h) => h.kind === 'credit')
  const list = heads?.filter((h) => ['debit', 'credit', 'saldo'].includes(h.kind) || (h.kind === 'amount' && !both)) ?? []
  const off = (h: Head) => (amount.right >= h.x && amount.x <= h.right ? Math.abs(amount.right - h.right) / 100 : Math.max(h.x - amount.right, amount.x - h.right))
  return list.map(({ kind, ...h }) => ({ kind, off: off({ kind, ...h }) })).toSorted((a, b) => a.off - b.off)[0] ?? null
}
const columnOf = (amount: Amount, heads: Head[] | null) => headOf(amount, heads)?.kind ?? null

/** Days that open a booking: at the front, or behind a running number. */
const front = ({ days, tokens }: Look): Day[] => days.filter((d) => d.at <= 1 && (d.at === 0 || /^\d{1,4}\.?$/.test(tokens[0]!.text) || days.some((o) => o.at === 0)))

interface Places {
  /** Right edges of the amounts of bookings, and those of a running balance. */
  amounts: number[]
  saldo: number[]
  /** Left edges of the days in front. */
  days: number[]
}
/** Where the table has its columns: what stands at the end of rows with a day. */
function placesOf(looks: Look[], columns: (Head[] | null)[], slack: number): Places {
  // An amount in the purpose stands nowhere near the words above the columns.
  const below = looks.map((l, i) => ({ ...l, amounts: l.amounts.filter((a) => (headOf(a, columns[i]!)?.off ?? 0) < 30) }))
  const dated = below.flatMap((l, i) => (l.amounts.length && !l.labels.length && (front(l).length || l.days.some((d) => d.alone)) ? [{ ...l, saldo: columns[i]?.some((h) => h.kind === 'saldo') ? l.amounts.filter((a) => columnOf(a, columns[i]!) === 'saldo') : [] }] : []))
  const pairs = dated.flatMap((l) => (l.saldo.length === 0 && l.amounts.length >= 2 ? [l.amounts.slice(-2) as [Amount, Amount]] : []))
  // Without a word above it: the last amount is a balance when it goes on by the one before it.
  const steps = pairs.slice(1).filter(([amount, saldo], i) => { const step = Math.abs(saldo.cents - pairs[i]![1].cents); return step === amount.cents || step === pairs[i]![0].cents }).length
  const chained = pairs.length >= 3 && pairs.length >= dated.length * 0.8 && steps >= (pairs.length - 1) * 0.7
  const amounts: number[] = []
  const saldo: number[] = []
  for (const l of dated) {
    const behind = chained ? l.amounts.slice(-1) : l.saldo
    const last = l.amounts.filter((a) => !behind.includes(a)).at(-1)
    if (last) amounts.push(last.right)
    saldo.push(...behind.map((a) => a.right))
  }
  // Without such words a column is where several amounts end.
  const often = amounts.filter((x) => amounts.filter((o) => Math.abs(o - x) <= slack).length > 1)
  return { amounts: columns.some(Boolean) || !often.length ? amounts : often, saldo, days: dated.flatMap((l) => front(l)[0]?.x ?? []) }
}

/** Goes down the paper once and says what every row is. */
export function readRows(rows: PaperRow[]): Read {
  const decimal = decimalOf(rows)
  const looks = rows.map((r) => lookAt(r, decimal))
  let heads: Head[] | null = null
  const columns = looks.map((l) => (heads = l.heads ?? heads))
  const slack = rows.some((r) => r.cells.some((c) => c.items.some((i) => i.sure < 1))) ? 9 : 4
  const places = placesOf(looks, columns, slack)
  const at = (list: number[], x: number) => list.some((p) => Math.abs(p - x) <= slack)
  const inTable = (a: Amount) => at(places.amounts, a.right) || at(places.saldo, a.right)
  const isSaldo = (a: Amount, i: number) => at(places.saldo, a.right) && !(at(places.amounts, a.right) && columnOf(a, columns[i]!) !== 'saldo')

  const entries: Entry[] = []
  const balances: Balance[] = []
  const used = new Set<number>()
  const booked = new Set<number>()
  /** Amounts with a place: what is left at the end was not understood. */
  const spent = new Set<Amount>()
  /** Rows with something in the column of the amounts that is no amount. */
  const garbled = new Set<number>()
  let open: Entry | null = null
  let last: PaperRow | null = null
  let heading: Day | null = null
  let left = 0
  /** The booking a page ended with. */
  let cut: Entry | null = null

  /** A box has its words in one row and the amounts in the next. */
  const below = (i: number, from: Token, right: number): Amount | null => {
    for (const n of [i + 1, i + 2]) {
      // With a day it is a booking: the balance could not be read then.
      if (looks[n]?.days.length || looks[n]?.heads) return null
      const amount = looks[n]?.labels.length ? null : looks[n]?.amounts.find((a) => a.right >= from.x - 5 && a.x <= right + 5)
      if (amount) return used.add(n), spent.add(amount), amount
    }
    return null
  }
  const balanceRow = (l: Look, i: number): boolean => {
    const days = front(l)
    if (days.length && l.labels[0]!.from > days.at(-1)!.at + 1) return false
    let any = false
    for (const [n, label] of l.labels.entries()) {
      const end = l.labels[n + 1]?.from ?? l.tokens.length
      const amount = l.amounts.find((a) => a.from > label.to && a.from < end) ?? (l.amounts.length ? null : below(i, l.tokens[label.from]!, label.right))
      // Inside a purpose the word means something else.
      if (!amount || (open && ['carry', 'named'].includes(label.kind) && !inTable(amount))) continue
      spent.add(amount)
      balances.push({ kind: label.kind, row: i, amount, day: l.days.find((d) => d.at > label.to && d.at < amount.from) ?? days[0] ?? null, column: columnOf(amount, columns[i]!) })
      any = true
    }
    return any
  }
  /** Whether an amount follows before the next day in front: then a day begins a booking, otherwise it is the value day of the one above. */
  const amountAhead = (i: number): boolean => {
    for (let n = i + 1; n < looks.length && n < i + 12; n++) {
      if (front(looks[n]!).some((d) => at(places.days, d.x)) || looks[n]!.labels.length || looks[n]!.heads) return false
      if (looks[n]!.amounts.some(inTable)) return true
    }
    return false
  }
  const textOf = (l: Look, but: (Pick<Day, 'at'> | Amount)[]) => {
    const out = new Set(but.flatMap((b) => ('cents' in b ? Array.from({ length: b.to - b.from + 1 }, (_, n) => b.from + n) : [b.at])))
    return l.tokens.filter((_, i) => !out.has(i)).map((t) => t.text).join(' ').trim()
  }

  const take = (l: Look, i: number) => {
    booked.add(i)
    for (const a of l.amounts) spent.add(a)
  }

  for (const [i, row] of rows.entries()) {
    const l = looks[i]!
    const words = textOf(l, [...l.days, ...l.amounts])
    const close = () => void (open = null)
    if (used.has(i) || l.heads || (l.labels.length && balanceRow(l, i))) {
      // Below the words of the columns on the next page its purpose may go on.
      if (l.heads && row.page !== last?.page) (open = cut ?? open), (last = row)
      else close()
      cut = null
      continue
    }
    if (l.days.length === 1 && !l.amounts.length && onlyDay.test(words) && !(open && !words)) {
      heading = l.days[0]!
      close()
      continue
    }
    const lead = front(l).filter((d) => !places.days.length || at(places.days, d.x))
    if (!lead.length && aside.test(row.text)) {
      close()
      continue
    }
    const table = l.amounts.filter(inTable)
    const saldo = table.find((a) => isSaldo(a, i)) ?? null
    const amount = table.filter((a) => a !== saldo).at(-1) ?? null
    const more = table.filter((a) => a !== saldo).length > 1
    const own = l.days.filter((d) => d.alone && !lead.includes(d))
    const before = entries.at(-1)
    if ((open || lead.length) && l.tokens.some((t, n) => /\d/.test(t.text) && /[.,]\S/.test(t.text) && at(places.amounts, t.right) && !dayIn(t.text) && !l.amounts.some((a) => n >= a.from && n <= a.to))) garbled.add(i)
    const start = lead.length
      ? garbled.has(i) || !(open?.amount && open.days.length === 1 && lead.length === 1 && !amount && !amountAhead(i))
      : amount !== null && (own.length > 0 || ((open === null || open.amount !== null) && (before !== undefined || heading !== null)))
    if (start) {
      const days = [...lead, ...own]
      open = { row: i, days, heading: columns[i]?.some((h) => h.kind === 'book') || days.length > 1 ? null : heading, amount, column: amount && columnOf(amount, columns[i]!), saldo, texts: [textOf(l, [...days, ...(amount ? [amount] : []), ...(saldo ? [saldo] : [])])].filter(Boolean), loose: days.length === 0 && heading === null, doubt: more ? 'In der Zeile stehen zwei Beträge.' : null }
      // The words of the head say which day is which.
      const [book, value] = (['book', 'value'] as const).map((kind) => columns[i]?.find((h) => h.kind === kind))
      if (book && value && days.length === 2 && value.x < book.x && days[0]!.x < days[1]!.x) days.reverse()
      if (open.loose && before) open.days = before.days.slice(0, 1)
      left = Math.min(...l.tokens.filter((_, n) => !days.some((d) => d.at === n)).map((t) => t.x))
      entries.push(open)
      cut = null
      take(l, i)
      last = row
      continue
    }
    if (open && row.page !== last!.page) cut = open
    if (!open || row.page !== last!.page || row.y - (last!.y + last!.h) > 2.2 * Math.max(row.h, last!.h)) {
      close()
      continue
    }
    // Some banks print the year below the day.
    const years = l.tokens.filter((t) => /^20\d\d$/.test(t.text) && open!.days.some((d) => d.y === null && Math.abs(d.x - t.x) <= slack))
    if (years.length) {
      for (const d of open.days) d.y ??= Number((years.find((t) => Math.abs(d.x - t.x) <= slack) ?? years[0]!).text)
      last = row
      if (years.length === l.tokens.length) {
        take(l, i)
        continue
      }
    }
    if (lead.length) open.days.push(lead[0]!)
    else if (l.tokens.find((t) => !years.includes(t))!.x < left - 15) {
      close()
      continue
    }
    take(l, i)
    const mine = !open.amount && amount ? amount : null
    if (mine) Object.assign(open, { amount: mine, column: columnOf(mine, columns[i]!), saldo })
    const text = textOf(l, [...years.map((t) => ({ at: l.tokens.indexOf(t) })), ...lead, ...(mine ? [mine] : []), ...(mine && saldo ? [saldo] : [])])
    const value = /^(?:wertstellung|valuta|wert)\W*$/i.test(textOf(l, l.days)) ? l.days[0] : undefined
    if (value) open.days.push(value)
    else if (text) open.texts.push(text)
    last = row
  }
  const names = (i: number, n: number) => rows[n]?.page === rows[i]!.page && !booked.has(n) && (aside.test(rows[n]!.text) || known.test(rows[n]!.text))
  /** In a box the words stand in the rows above, and a sentence may go on in the next row. */
  const explained = (i: number, amount: Amount) => names(i, i) || (/\p{L}{4}/u.test(rows[i]!.text) ? amount.sign === 0 && !/[.!?]$/.test(rows[i - 1]?.text ?? '') && names(i, i - 1) : names(i, i - 1) || names(i, i - 2))
  const unread = [
    ...looks.flatMap((l, i) => (l.amounts.some((a) => !spent.has(a) && a.cents !== 0 && !explained(i, a)) ? [{ row: i, text: rows[i]!.text, booking: false }] : [])),
    ...[...new Set([...garbled, ...entries.flatMap((e) => (e.amount ? [] : [e.row]))])].map((row) => ({ row, text: rows[row]!.text, booking: true })),
  ].sort((a, b) => a.row - b.row)
  return { entries: entries.filter((e) => e.amount), balances, booked, heads: new Set(looks.flatMap((l, i) => (l.heads ? [i] : []))), left: unread }
}
