import { type Cents, formatCents, sum } from '../../money.ts'
import type { Balance, Entry } from './rows.ts'
import type { Day } from './tokens.ts'

export interface Checked {
  /** Places of the bookings that belong to the statement. */
  kept: number[]
  amounts: Cents[]
  doubts: (string | null)[]
  opening: Cents | null
  closing: Cents | null
  problem: string | null
  unclear: string[]
}

const out = /lastschrift(?!.*rück)|überweisung (?:an|auftrag)|kartenzahlung|girocard|entgelt|gebühr|auszahlung|geldautomat|abbuchung|dauerauftrag|belastung|sollzins/i
const income = /gutschrift|eingang|einzahlung|habenzins|erstattung/i
type Sign = -1 | 0 | 1
const order = (a: Day, b: Day) => (a.y ?? 0) - (b.y ?? 0) || a.m - b.m || a.d - b.d

/** Old and new balance. Where the words do not say which is which, the first one is the old one. */
export function ends(balances: Balance[], entries: Entry[]): [opening: Balance | null, closing: Balance | null] {
  const named = balances.filter((b) => b.kind === 'named')
  const first = entries[0]?.row ?? Number.POSITIVE_INFINITY
  const [a, b] = [named[0]?.day, named.at(-1)?.day]
  if (a && b && order(a, b) > 0) named.reverse()
  const opening = balances.find((b) => b.kind === 'opening') ?? (named.length > 1 || (named[0] && named[0].row < first) ? named[0]! : null)
  const closing = balances.findLast((b) => b.kind === 'closing') ?? (named.at(-1) !== opening ? (named.at(-1) ?? null) : null)
  return [opening, closing]
}

/** What a balance may be worth: without any sign both, the likelier one first. */
const worth = ({ amount: { sign, cents }, column }: Balance): Cents[] => (!cents ? [0] : sign ? [sign * cents] : column === 'debit' ? [-cents] : column === 'credit' ? [cents] : [cents, -cents])

interface Signs {
  signs: Sign[]
  /** At the amount or by its column. */
  printed: boolean[]
  /** Not even the other amounts say what an amount without a sign is. */
  guessed: boolean[]
}
function signsOf(entries: Entry[]): Signs {
  const marks = entries.map((e): Sign => e.amount!.sign || (e.column === 'debit' ? -1 : e.column === 'credit' ? 1 : 0))
  const [minus, plus, letters] = [marks.includes(-1), marks.includes(1), entries.some((e) => e.amount!.letter)]
  const edges = entries.map((e) => e.amount!.right)
  const [left, right] = [Math.min(...edges), Math.max(...edges)]
  const guessed = entries.map(() => false)
  const signs = marks.map((s, i): Sign => {
    if (s) return s
    if (minus !== plus && !letters) return minus ? 1 : -1
    if (!minus && !plus && right - left > 30) return edges[i]! - left < right - edges[i]! ? -1 : 1
    guessed[i] = true
    const text = entries[i]!.texts.join(' ')
    return income.test(text) && !out.test(text) ? 1 : -1
  })
  return { signs, printed: marks.map((s) => s !== 0), guessed }
}

interface Walk {
  signs: Sign[]
  /** The balance behind the booking does not follow from the one before. */
  broken: boolean[]
  /** It does, so amount and sign are right. */
  proven: boolean[]
  /** Bookings before the first balance: nothing on the paper checks them. */
  bare: boolean[]
  opening: Cents | null
  closing: Cents | null
}
/** Goes from balance to balance behind the bookings. Where an amount has no sign, the balances tell it. */
function walk(entries: Entry[], { signs, printed }: Signs, opening: Cents | null, newestFirst: boolean): Walk {
  const no = () => entries.map(() => false)
  const w: Walk = { signs: [...signs], broken: no(), proven: no(), bare: no(), opening, closing: null }
  const places = entries.map((_, i) => i)
  if (newestFirst) places.reverse()
  let at = opening
  let [behind, count] = [0, 0]
  for (const i of places) {
    const { amount, saldo } = entries[i]!
    const now = saldo && (saldo.sign || 1) * saldo.cents
    const step = () => w.signs[i]! * amount!.cents
    count++
    if (at !== null && now !== null) {
      if (!printed[i] && at - step() === now) w.signs[i] = -w.signs[i]! as Sign
      if (at + step() !== now) w.broken[i] = true
      else w.proven[i] = count === 1
    }
    if (w.opening === null) (w.bare[i] = true), (behind += step())
    if (w.opening === null && now !== null) w.opening = now - behind
    at = now ?? (at === null ? null : at + step())
    if (now !== null) count = 0
    w.closing = now
  }
  return w
}

/** Every balance between the first and the last one has to agree with the bookings before it. */
function stops(entries: Entry[], amounts: Cents[], balances: Balance[], ends: (Balance | null)[], [opening, closing]: [Cents, Cents], newestFirst: boolean, doubts: (string | null)[]): string[] {
  const unclear: string[] = []
  const events = [...entries.map((e, i) => ({ row: e.row, i })), ...balances.filter((b) => !ends.includes(b)).map((b) => ({ row: b.row, b }))].sort((a, b) => a.row - b.row)
  if (newestFirst) events.reverse()
  const last = events.findLastIndex((e) => 'i' in e)
  let at = opening
  let part: number[] = []
  for (const [n, e] of events.entries()) {
    if ('i' in e) {
      at += amounts[e.i]!
      part.push(e.i)
      continue
    }
    const values = worth(e.b)
    // The same box may stand on every page.
    if (e.b.kind === 'opening' ? values.includes(opening) : e.b.kind === 'closing' ? values.includes(closing) : values.includes(at) || ((part.length === 0 || n > last) && (values.includes(opening) || values.includes(closing)))) {
      if (values.includes(at)) part = []
      continue
    }
    unclear.push(`${{ opening: 'Ein Anfangsbestand', closing: 'Ein Endbestand', carry: 'Der Übertrag', named: 'Der Kontostand' }[e.b.kind]} von ${formatCents(e.b.amount.cents)} passt nicht zu den Umsätzen davor, das wären ${formatCents(at)}.`)
    for (const i of part) doubts[i] ??= 'Bis zum nächsten Bestand gehen die Beträge nicht auf.'
    if (e.b.kind === 'carry' || e.b.kind === 'named') at = values[0]!
    part = []
  }
  // What stands between the last such balance and the end is wrong as well when the sum agrees all the same.
  if (unclear.length) for (const i of part) doubts[i] ??= 'Bis zum nächsten Bestand gehen die Beträge nicht auf.'
  return unclear
}

interface Reading {
  kept: number[]
  amounts: Cents[]
  opening: Cents
  closing: Cents
  turned: boolean
}

/** Signs and sums. `newestFirst` is null when all bookings are of one day. What nothing on the paper proves gets a doubt. */
export function check(entries: Entry[], balances: Balance[], [first, last]: [Balance | null, Balance | null], newestFirst: boolean | null): Checked {
  const read = signsOf(entries)
  const walks = (first ? worth(first) : [null]).flatMap((opening) => (newestFirst === null ? [false, true] : [newestFirst]).map((turn) => ({ turn, ...walk(entries, read, opening, turn) })))
  const breaks = (w: Walk) => w.broken.filter(Boolean).length
  const best = walks.toSorted((a, b) => breaks(a) - breaks(b))[0]!
  // Bookings of one day may stand in either order: then the balances prove a sign only when both say the same.
  const signs = walks.filter((w) => w.turn !== best.turn && breaks(w) === breaks(best) && (!first || w.opening === best.opening)).reduce((sure, w) => sure.map((s, i) => s && w.signs[i] === best.signs[i]), entries.map(() => true))
  const proven = best.proven.map((p, i) => p && signs[i]!)
  const open = entries.map((_, i) => !read.printed[i] && !proven[i])
  const amountsBy = (turn: boolean) => entries.map((e, i) => (turn && open[i] ? -1 : 1) * best.signs[i]! * e.amount!.cents)

  const all = entries.map((_, i) => i)
  const readings = (kept: number[]): Reading[] =>
    (first ? worth(first) : [best.opening]).flatMap((opening) => (last ? worth(last) : [best.closing]).flatMap((closing) => (kept.some((i) => open[i]) ? [false, true] : [false]).flatMap((turned) => {
      const list = amountsBy(turned)
      const amounts = kept.map((i) => list[i]!)
      return opening !== null && closing !== null && opening + sum(amounts) === closing ? [{ kept, amounts, opening, closing, turned }] : []
    })))
  const found = [all, ...(entries.some((e) => e.loose) ? [all.filter((i) => !entries[i]!.loose)] : [])].map(readings).find((list) => list.length) ?? []
  const [reading] = found
  const { kept, amounts } = reading ?? { kept: all, amounts: amountsBy(false) }
  const [opening, closing] = reading ? [reading.opening, reading.closing] : [first ? worth(first)[0]! : best.opening, last ? worth(last)[0]! : best.closing]
  const difference = opening !== null && closing !== null ? closing - opening - sum(amounts) : 0

  // Another sign or another figure in a single line would change the sum: with both balances printed the sum proves it. Two could make up for each other.
  const shaky = kept.filter((i) => open[i] || entries[i]!.amount!.sure < 0.8)
  const alone = first !== null && last !== null && found.length === 1 && Math.min(first.amount.sure, last.amount.sure) >= 0.8 && shaky.length === 1

  const doubts = kept.map((i, n): string | null => {
    const e = entries[i]!
    const a = amounts[n]!
    const inText = () => [...e.texts.join(' ').matchAll(/(?<![\d.,])([\d.]*\d),(\d\d)(?!\d)/g)].some((m) => Number(m[1]!.replace(/\D/g, '')) * 100 + Number(m[2]) === Math.abs(difference))
    if (e.amount!.cut) return 'Vor dem Betrag steht noch eine Ziffer.'
    if (best.broken[i]) return 'Passt nicht zum Bestand hinter dem Umsatz.'
    if (difference && 2 * a === -difference) return 'Mit umgekehrtem Vorzeichen ginge die Summe auf.'
    if (difference && a === -difference) return 'Ohne diesen Umsatz ginge die Summe auf.'
    if (open[i] && ((read.guessed[i] && !alone) || reading?.turned)) return 'Am Betrag steht kein Vorzeichen.'
    if (open[i] && found.length > 1) return 'Am Betrag steht kein Vorzeichen, und die Summe geht in beiden Richtungen auf.'
    if (best.bare[i] && best.opening !== null) return 'Vor diesem Umsatz nennt der Auszug keinen Bestand, an dem sich der Betrag prüfen lässt.'
    if (e.doubt) return e.doubt
    if (e.amount!.sure < 0.8 && !alone) return 'Der Betrag ist schlecht lesbar.'
    if (difference && inText()) return `Im Text steht ${formatCents(Math.abs(difference))}, das ist genau der Unterschied.`
    return null
  })

  const within = new Set(kept)
  const unclear = entries.flatMap((e, i) => (within.has(i) ? [] : [`Kein Tag und kein Platz in der Summe, deshalb nicht übernommen: „${[...e.texts, formatCents(e.amount!.cents)].join(' ').slice(0, 120)}“`]))
  const minus = [...entries.flatMap((e) => [e.amount!, e.saldo]), ...balances.map((b) => b.amount)].some((a) => a?.sign === -1 && !a.letter)
  const letters = [...entries.map((e) => e.amount!), ...balances.map((b) => b.amount)].some((a) => a.letter)
  for (const [b, value, name] of [[first, opening, 'Anfangsbestand'], [last, closing, 'Endbestand']] as const) {
    if (!b) continue
    if (b.amount.cut) unclear.push(`Vor dem ${name} steht noch eine Ziffer.`)
    if (b.amount.sure < 0.8 || (b.day && b.day.sure < 0.8)) unclear.push(`Der ${name} oder sein Tag ist schlecht lesbar.`)
    if (!reading || !b.amount.cents || b.amount.sign || b.column === 'debit' || b.column === 'credit') continue
    if (value! < 0) unclear.push(`Am ${name} steht kein Vorzeichen. Die Summe geht nur im Minus auf.`)
    else if (letters || (found.length > 1 && !minus && !kept.some((i) => open[i]))) unclear.push(`Am ${name} steht nicht, ob er im Plus oder im Minus ist.`)
  }
  if (opening !== null && closing !== null && (reading || first)) {
    const list = kept.map((i) => entries[i]!)
    unclear.push(...stops(list, amounts, balances, [first, last], [opening, closing], best.turn, doubts))
  }
  const missing = opening === null && closing === null ? 'Anfangs- und Endbestand' : opening === null ? 'Anfangsbestand' : 'Endbestand'
  const problem = opening === null || closing === null ? `Der ${missing} ${opening ?? closing ?? null ? 'steht' : 'stehen'} nicht lesbar im Auszug.` : difference ? `Anfangsbestand und Umsätze ergeben ${formatCents(closing - difference)}, der Auszug nennt ${formatCents(closing)}. Der Unterschied ist ${formatCents(Math.abs(difference))}.` : null
  return { kept, amounts, doubts, opening, closing, problem, unclear }
}
