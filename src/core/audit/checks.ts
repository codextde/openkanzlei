import { cashLimit, limitLaw } from '../cash/limit.ts'
import { diffDays, formatDate, formatMonth, localDay, weekday } from '../dates.ts'
import type { AccountKind } from '../ledger/types.ts'
import { formatEuro } from '../money.ts'

/** Looks for bookings that deserve a second look. A finding is a question, never proof. */

export const checkNames = {
  negativeCash: 'Kasse im Minus', cashCount: 'Kassenzählung weicht ab', cashLarge: 'Große Barbeträge', duplicate: 'Doppelte Rechnungen', gap: 'Lücken in Rechnungsnummern', reused: 'Rechnungsnummer mehrfach vergeben', employeeBank: 'Lieferant mit Konto von Beschäftigten',
  sharedBank: 'Gleiche Bankverbindung', split: 'Geteilte Rechnungen', limit: 'Knapp unter einer Grenze', vat: 'Umsatzsteuer passt nicht', vatMix: 'Wechselnder Steuerschlüssel', pair: 'Ungewöhnliche Kontenpaare', yearEnd: 'Handbuchungen zum Jahresende', late: 'Nachträglich erfasst',
  night: 'Erfasst nachts oder am Wochenende', sunday: 'Rechnungsdatum am Sonntag', user: 'Ungewöhnliche Personen', noDocument: 'Aufwand ohne Beleg', noText: 'Buchung ohne Text', round: 'Glatte Beträge', benford: 'Auffällige Anfangsziffern', markup: 'Rohgewinnaufschlag springt',
  tillNumbers: 'Kasse: Lücken in den Nummern', tillTotals: 'Kasse: Belege und Abschluss', tillVoid: 'Kasse: Stornos', tillTraining: 'Kasse: Trainingsbelege', tillHours: 'Kasse: Unübliche Zeiten', tillZero: 'Kasse: Nullbelege', tillDiscount: 'Kasse: Hohe Rabatte', tillOpen: 'Kasse: Lange offene Belege', tillDrawer: 'Kasse: Gezählt und errechnet', tillTse: 'Kasse: Signaturen der TSE',
} as const
export type CheckKey = keyof typeof checkNames
export type Severity = 'high' | 'medium' | 'low'

export interface Entry {
  id: number
  date: string
  amount: number
  side: 'S' | 'H'
  account: string
  contra: string
  taxKey: string | null
  doc1: string | null
  text: string | null
  documentId: number | null
  /** Batch it came with: manual, bank, payroll … */
  origin: string
  phase: 'open' | 'run' | 'close'
  reversal: boolean
  createdAt: string
  createdBy: number | null
}
export interface Finding {
  check: CheckKey
  /** The same finding keeps its key from run to run, so that status and note stay with it. */
  key: string
  severity: Severity
  title: string
  /** Why it stands out, in one or two sentences. */
  reason: string
  entryIds: number[]
  amount: number
}
export interface Book {
  entries: Entry[]
  kind: (nr: string) => AccountKind | undefined
  name: (nr: string) => string
  isCash: (nr: string) => boolean
  isMoney: (nr: string) => boolean
  userName: (id: number | null) => string
  yearEnd: string
  /** Amount in cents below which a single entry is not worth a question. */
  floor: number
}
const live = (b: Book) => b.entries.filter((e) => e.phase !== 'open' && !e.reversal)
const list = (names: string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} und ${names.at(-1)}`)
const total = (entries: Entry[]) => entries.reduce((n, e) => n + e.amount, 0)
const many = (n: number, one: string, more: string) => `${n.toLocaleString('de-DE')} ${n === 1 ? one : more}`
const group = <K, V>(rows: V[], key: (row: V) => K | null): Map<K, V[]> => {
  const found = new Map<K, V[]>()
  for (const row of rows) {
    const k = key(row)
    if (k === null) continue
    const known = found.get(k)
    if (known) known.push(row)
    else found.set(k, [row])
  }
  return found
}

interface Invoice {
  e: Entry
  partner: string
  kind: 'customer' | 'supplier'
  other: string
}
/** Entries that open an item: customer in debit, supplier in credit, and not against money. */
export function invoices(b: Book): Invoice[] {
  return live(b).flatMap((e): Invoice[] => {
    for (const [nr, other, side] of [[e.account, e.contra, e.side], [e.contra, e.account, e.side === 'S' ? 'H' : 'S']] as const) {
      const kind = b.kind(nr)
      if ((kind === 'customer' && side === 'S') || (kind === 'supplier' && side === 'H')) return b.isMoney(other) || b.kind(other) === 'customer' || b.kind(other) === 'supplier' ? [] : [{ e, partner: nr, kind, other }]
    }
    return []
  })
}

export function duplicates(b: Book): Finding[] {
  const found: Finding[] = []
  const all = invoices(b)
  const cancelled = new Set(b.entries.filter((e) => e.reversal).map((e) => `${e.account}|${e.contra}|${e.amount}|${e.doc1}`))
  const same = [...group(all, (i) => (cancelled.has(`${i.e.account}|${i.e.contra}|${i.e.amount}|${i.e.doc1}`) ? null : `${i.partner}|${i.e.amount}`)).values()].filter((g) => g.length > 1)
  for (const g of same) {
    const [first] = g as [Invoice]
    const numbers = group(g, (i) => (i.e.doc1 ? i.e.doc1.replace(/[^a-z0-9]/gi, '').toLowerCase() : null))
    for (const [number, twice] of numbers) {
      if (twice.length < 2) continue
      // Several lines of one invoice may carry the same amount on the same day against different accounts.
      if (new Set(twice.map((i) => i.other)).size === twice.length && new Set(twice.map((i) => i.e.date)).size === 1) continue
      found.push({ check: 'duplicate', key: `${first.partner}:${number}:${first.e.amount}`, severity: 'high', title: `${b.name(first.partner)}: ${twice[0]!.e.doc1} zweimal gebucht`, reason: `Gleicher Partner, gleiche Rechnungsnummer, gleicher Betrag (${formatEuro(first.e.amount)}) am ${list(twice.map((i) => formatDate(i.e.date)))}.`, entryIds: twice.map((i) => i.e.id), amount: first.e.amount * (twice.length - 1) })
    }
    // Rent and subscriptions repeat every month; three times and more is a habit, not a slip.
    if (first.kind === 'supplier' && g.length === 2 && first.e.amount >= b.floor) {
      const [x, y] = g as [Invoice, Invoice]
      if (diffDays(x.e.date, y.e.date) <= 14 && x.e.doc1 !== y.e.doc1 && x.e.amount % 1000 !== 0) found.push({ check: 'duplicate', key: `${first.partner}:${x.e.id}:${y.e.id}`, severity: 'medium', title: `${b.name(first.partner)}: zweimal ${formatEuro(first.e.amount)}`, reason: `Zwei Rechnungen über denselben krummen Betrag innerhalb von ${Math.abs(diffDays(x.e.date, y.e.date))} Tagen, mit verschiedenen Nummern (${x.e.doc1 ?? 'ohne'} und ${y.e.doc1 ?? 'ohne'}).`, entryIds: [x.e.id, y.e.id], amount: first.e.amount })
    }
  }
  return found
}

/** Own invoice numbers have to run through without gaps, or each gap has to have a reason (§ 14 Abs. 4 Nr. 4 UStG, § 146 AO). */
export function numberGaps(b: Book): Finding[] {
  const found: Finding[] = []
  const sales = invoices(b).filter((i) => i.kind === 'customer' && i.e.doc1)
  for (const [number, rows] of group(sales, (i) => i.e.doc1)) {
    const partners = [...new Set(rows.map((r) => r.partner))]
    if (partners.length > 1) found.push({ check: 'reused', key: number, severity: 'high', title: `Rechnungsnummer ${number} bei ${partners.length} Kunden`, reason: `Eine Nummer darf nur einmal vorkommen (§ 14 Abs. 4 Satz 1 Nr. 4 UStG). Verwendet für ${list(partners.map(b.name))}.`, entryIds: rows.map((r) => r.e.id), amount: total(rows.map((r) => r.e)) })
  }
  const series = group(sales, (i) => i.e.doc1!.match(/^(.*?)(\d{2,9})$/)?.[1] ?? null)
  for (const [prefix, rows] of series) {
    const width = rows[0]!.e.doc1!.length - prefix.length
    const numbers = [...new Set(rows.filter((r) => r.e.doc1!.length - prefix.length === width).map((r) => Number(r.e.doc1!.slice(prefix.length))))].sort((x, y) => x - y)
    if (numbers.length < 10) continue
    const holes: [number, number][] = []
    for (let i = 1; i < numbers.length; i++) if (numbers[i]! - numbers[i - 1]! > 1) holes.push([numbers[i - 1]! + 1, numbers[i]! - 1])
    const missing = holes.reduce((n, [x, y]) => n + y - x + 1, 0)
    // A series with more holes than numbers is not a series.
    if (!missing || missing > numbers.length) continue
    const text = (n: number) => `${prefix}${String(n).padStart(width, '0')}`
    found.push({ check: 'gap', key: prefix || 'ohne', severity: missing > 3 ? 'high' : 'medium', title: `${many(missing, 'Rechnungsnummer fehlt', 'Rechnungsnummern fehlen')} in der Reihe ${text(numbers[0]!)} bis ${text(numbers.at(-1)!)}`, reason: `Nicht gebucht: ${holes.slice(0, 8).map(([x, y]) => (x === y ? text(x) : `${text(x)} bis ${text(y)}`)).join(', ')}${holes.length > 8 ? ' und weitere' : ''}. Entweder fehlen Einnahmen, oder die Nummern wurden verworfen; dann gehört ein Vermerk dazu.`, entryIds: [], amount: 0 })
  }
  return found
}

/** Limits people like to stay below: small invoices, low-value assets, approval limits of the client. */
export interface Limit {
  amount: number
  label: string
}
export function belowLimits(b: Book, limits: Limit[]): Finding[] {
  const bills = invoices(b).filter((i) => i.kind === 'supplier')
  return limits.flatMap((l): Finding[] => {
    const under = bills.filter((i) => i.e.amount < l.amount && i.e.amount >= l.amount * 0.95)
    const over = bills.filter((i) => i.e.amount >= l.amount && i.e.amount < l.amount * 1.05)
    if (under.length < 4 || under.length < over.length * 3 + 1) return []
    return [{ check: 'limit', key: String(l.amount), severity: 'medium', title: `${under.length} Rechnungen knapp unter ${formatEuro(l.amount)}`, reason: `${l.label}: ${under.length} Rechnungen liegen höchstens 5 % darunter, nur ${over.length} im gleichen Abstand darüber. Bei freien Beträgen wären beide Seiten etwa gleich stark.`, entryIds: under.map((i) => i.e.id), amount: total(under.map((i) => i.e)) }]
  })
}
export function splitInvoices(b: Book, limits: Limit[]): Finding[] {
  const found = new Map<string, Finding>()
  const bills = invoices(b).filter((i) => i.kind === 'supplier')
  for (const l of [...limits].sort((x, y) => y.amount - x.amount)) {
    for (const [partner, rows] of group(bills.filter((i) => i.e.amount < l.amount && i.e.amount >= l.amount * 0.4), (i) => i.partner)) {
      for (const [date, day] of group(rows, (r) => r.e.date)) {
        const sum = total(day.map((r) => r.e))
        if (new Set(day.map((r) => r.e.doc1)).size < 2 || sum < l.amount || found.has(`${partner}:${date}`)) continue
        found.set(`${partner}:${date}`, { check: 'split', key: `${partner}:${date}`, severity: 'medium', title: `${b.name(partner)}: ${day.length} Rechnungen an einem Tag`, reason: `Zusammen ${formatEuro(sum)}, einzeln jeweils unter ${formatEuro(l.amount)} (${l.label}). Vielleicht wurde ein Auftrag geteilt, um die Grenze nicht zu erreichen.`, entryIds: day.map((r) => r.e.id), amount: sum })
      }
    }
  }
  return [...found.values()]
}

export function unusualPairs(b: Book): Finding[] {
  // Pay runs set off benefits in kind against revenue; that is how it has to be.
  const rows = live(b).filter((e) => e.phase === 'run' && e.origin !== 'payroll')
  const uses = new Map<string, number>()
  for (const e of rows) for (const nr of [e.account, e.contra]) uses.set(nr, (uses.get(nr) ?? 0) + 1)
  const odd: Record<string, string> = {
    'expense|revenue': 'Aufwand gegen Erlös: Umsatz und Kosten werden verrechnet statt getrennt gezeigt (§ 246 Abs. 2 HGB).', 'customer|expense': 'Aufwand direkt gegen einen Kunden: Ist das eine Gutschrift, ein Forderungsverlust oder ein verrechneter Einkauf?',
    'revenue|supplier': 'Erlös direkt gegen einen Lieferanten: Ist das ein Bonus, oder gehört die Buchung auf ein Aufwandskonto?', 'equity|revenue': 'Erlös direkt gegen Eigenkapital: Das ist nur bei Entnahmen von Waren üblich.', 'customer|supplier': 'Kunde gegen Lieferant: Eine Verrechnung braucht eine Vereinbarung oder zwei fällige Forderungen (§ 387 BGB).',
  }
  return [...group(rows, (e) => [e.account, e.contra].sort().join('|'))].flatMap(([key, g]): Finding[] => {
    const [x, y] = key.split('|') as [string, string]
    const sum = total(g)
    if (sum < b.floor) return []
    const kinds = [b.kind(x), b.kind(y)].sort().join('|')
    const why = odd[kinds]
    const title = `${x} ${b.name(x)} gegen ${y} ${b.name(y)}`
    if (why) return [{ check: 'pair', key, severity: 'medium', title, reason: `${why} ${many(g.length, 'Buchung', 'Buchungen')}, ${formatEuro(sum)}.`, entryIds: g.map((e) => e.id), amount: sum }]
    // Both accounts are in daily use, but never together.
    if (g.length === 1 && sum >= b.floor * 5 && uses.get(x)! >= 12 && uses.get(y)! >= 12 && g[0]!.origin === 'manual') return [{ check: 'pair', key, severity: 'low', title, reason: `Beide Konten werden oft bebucht (${uses.get(x)} und ${uses.get(y)} Mal), miteinander nur dieses eine Mal über ${formatEuro(sum)}.`, entryIds: [g[0]!.id], amount: sum }]
    return []
  })
}

const touchesProfit = (b: Book, e: Entry) => [e.account, e.contra].some((nr) => ['revenue', 'expense'].includes(b.kind(nr) ?? ''))
export function yearEndEntries(b: Book): Finding[] {
  const rows = live(b).filter((e) => e.origin === 'manual' && !b.isMoney(e.account) && !b.isMoney(e.contra) && ![e.account, e.contra].some((nr) => ['customer', 'supplier'].includes(b.kind(nr) ?? '')) && touchesProfit(b, e) && e.amount >= b.floor && diffDays(e.date, b.yearEnd) <= 5 && diffDays(e.date, b.yearEnd) >= 0)
  if (!rows.length) return []
  return rows.map((e) => ({ check: 'yearEnd', key: `${e.account}|${e.contra}|${e.amount}`, severity: e.amount >= b.floor * 20 ? 'medium' : 'low', title: `${e.text || `${b.name(e.account)} gegen ${b.name(e.contra)}`}, ${formatEuro(e.amount)}`, reason: `Am ${formatDate(e.date)} von ${b.userName(e.createdBy)} von Hand gebucht, ohne Geldfluss und mit Wirkung auf das Ergebnis. Bitte Berechnung und Beleg ansehen.`, entryIds: [e.id], amount: e.amount }))
}
/** GoBD paragraphs 45 to 52: cash the same day, everything else within the period of the next return. */
export function lateEntries(b: Book, days = 60): Finding[] {
  const typed = live(b).filter((e) => e.origin === 'manual' && !inBulk(b).has(e.id) && diffDays(e.date, localDay(e.createdAt)) > days)
  return [...group(typed, (e) => e.date.slice(0, 7))].map(([month, rows]) => ({ check: 'late', key: month, severity: 'low', title: `${formatMonth(month)}: ${many(rows.length, 'Buchung', 'Buchungen')} erst später erfasst`, reason: `Zwischen Buchungsdatum und Erfassung liegen mehr als ${days} Tage, im längsten Fall ${Math.max(...rows.map((e) => diffDays(e.date, localDay(e.createdAt))))}. Zeitnah ist nach den GoBD die Erfassung bis zum Ablauf des Folgemonats.`, entryIds: rows.map((e) => e.id), amount: total(rows) }))
}

const berlin = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })
const bulkCache = new WeakMap<Entry[], Set<number>>()
/** Entries made in one go by the program; nobody typed them at that minute. */
function inBulk(b: Book): Set<number> {
  let set = bulkCache.get(b.entries)
  if (!set) bulkCache.set(b.entries, (set = new Set([...group(b.entries, (e) => `${e.createdBy}|${e.createdAt.slice(0, 16)}`).values()].filter((g) => g.length > 15).flatMap((g) => g.map((e) => e.id)))))
  return set
}
export function oddHours(b: Book): Finding[] {
  const typed = live(b).filter((e) => e.origin === 'manual' && !inBulk(b).has(e.id))
  const odd = typed.flatMap((e) => {
    const [day, clock] = berlin.format(new Date(e.createdAt)).split(' ') as [string, string]
    const hour = Number(clock.slice(0, 2))
    return weekday(day) >= 6 || hour >= 22 || hour < 5 ? [{ e, day }] : []
  })
  // Whoever always works at night is no exception.
  return [...group(odd, (o) => o.e.createdBy ?? 0)].filter(([user, rows]) => rows.length <= typed.filter((e) => (e.createdBy ?? 0) === user).length / 4).map(([user, rows]) => ({
    check: 'night', key: String(user), severity: 'low', title: `${b.userName(user || null)}: ${many(rows.length, 'Buchung', 'Buchungen')} zu ungewohnter Zeit`, reason: `Erfasst nach 22 Uhr, vor 5 Uhr oder am Wochenende, zum Beispiel am ${formatDate(rows[0]!.day)}. Sonst bucht diese Person werktags.`, entryIds: rows.map((r) => r.e.id), amount: total(rows.map((r) => r.e)),
  }))
}
export function sundayInvoices(b: Book): Finding[] {
  const bills = invoices(b).filter((i) => i.kind === 'supplier')
  // Whoever always bills on Sundays, like a restaurant, is no exception.
  const odd = [...group(bills.filter((i) => weekday(i.e.date) === 7), (i) => i.partner)].filter(([partner, rows]) => rows.length <= bills.filter((i) => i.partner === partner).length / 4)
  if (!odd.length) return []
  const rows = odd.flatMap(([, r]) => r)
  const names = odd.sort((x, y) => y[1].length - x[1].length).map(([partner, r]) => `${b.name(partner)} (${r.length})`)
  return [{ check: 'sunday', key: 'all', severity: 'low', title: many(rows.length, 'Eingangsrechnung mit Sonntagsdatum', 'Eingangsrechnungen mit Sonntagsdatum'), reason: `Betriebe schreiben sonntags selten Rechnungen: ${list(names.length > 5 ? [...names.slice(0, 4), `${names.length - 4} weitere`] : names)}.`, entryIds: rows.map((r) => r.e.id), amount: total(rows.map((r) => r.e)) }]
}
export function rareUsers(b: Book, inactive: Set<number>): Finding[] {
  const typed = b.entries.filter((e) => e.createdBy !== null && ['manual', 'bank', 'documents', 'cash', 'closing'].includes(e.origin))
  const people = group(typed, (e) => e.createdBy!)
  return [...people].flatMap(([user, rows]): Finding[] => {
    if (inactive.has(user)) return [{ check: 'user', key: String(user), severity: 'medium', title: `${b.userName(user)}: Zugang inzwischen gesperrt`, reason: `${many(rows.length, 'Buchung', 'Buchungen')} von einer Person, die keinen Zugang mehr hat, zuletzt am ${formatDate(rows.map((e) => localDay(e.createdAt)).sort().at(-1)!)}.`, entryIds: rows.map((e) => e.id), amount: total(rows) }]
    if (people.size > 1 && rows.length <= Math.max(3, typed.length * 0.01)) return [{ check: 'user', key: String(user), severity: 'low', title: `${b.userName(user)} bucht hier sonst nicht`, reason: `Nur ${rows.length} von ${typed.length.toLocaleString('de-DE')} Buchungen stammen von dieser Person.`, entryIds: rows.map((e) => e.id), amount: total(rows) }]
    return []
  })
}

/** § 238 Abs. 1, § 257 HGB, § 146 AO: no entry without a voucher. `calculated`: accounts whose amounts come from a calculation, such as depreciation. */
export function missingDocuments(b: Book, calculated: (nr: string) => boolean): Finding[] {
  const cost = (e: Entry) => [e.account, e.contra].find((nr) => b.kind(nr) === 'expense' && !calculated(nr))
  const bare = live(b).filter((e) => e.phase === 'run' && ['manual', 'bank', 'import'].includes(e.origin) && !e.documentId && !e.doc1 && e.amount >= b.floor && cost(e))
  const found: Finding[] = [...group(bare, (e) => cost(e)!)].map(([account, rows]) => {
    const steady = rows.length >= 3 && new Set(rows.map((e) => e.amount)).size === 1
    return {
      check: 'noDocument', key: account, severity: steady || total(rows) < b.floor * 20 ? 'low' : 'medium', title: `${account} ${b.name(account)}: ${many(rows.length, 'Buchung', 'Buchungen')} ohne Beleg`,
      reason: `Keine Belegnummer und keine Datei, zusammen ${formatEuro(total(rows))}. ${steady ? 'Immer derselbe Betrag: Liegt der Vertrag bei den Unterlagen, genügt ein Vermerk.' : 'Ohne Rechnung entfallen Nachweis und Vorsteuerabzug.'}`, entryIds: rows.map((e) => e.id), amount: total(rows),
    }
  })
  const silent = live(b).filter((e) => !e.text?.trim() && e.phase === 'run')
  if (silent.length) found.push({ check: 'noText', key: 'all', severity: 'low', title: many(silent.length, 'Buchung ohne Text', 'Buchungen ohne Text'), reason: 'Der Geschäftsvorfall muss sich aus der Buchung erkennen lassen (GoBD Rz. 94).', entryIds: silent.map((e) => e.id), amount: total(silent) })
  return found
}

export function roundAmounts(b: Book): Finding[] {
  const rows = live(b).filter((e) => e.phase === 'run' && e.origin !== 'payroll' && e.amount >= Math.max(b.floor, 50_000) && e.amount % 50_000 === 0 && [e.account, e.contra].some((nr) => b.kind(nr) === 'expense'))
  return [...group(rows, (e) => (b.kind(e.account) === 'expense' ? e.account : e.contra))].flatMap(([account, g]): Finding[] => {
    // The same sum every month is a contract.
    const single = [...group(g, (e) => e.amount).values()].filter((x) => x.length < 3).flat()
    if (!single.length) return []
    return [{ check: 'round', key: account, severity: 'low', title: `${account} ${b.name(account)}: ${many(single.length, 'glatter Betrag', 'glatte Beträge')}`, reason: `Echte Rechnungen enden selten auf volle 500 €. Geschätzt, pauschal vereinbart oder eine Anzahlung?`, entryIds: single.map((e) => e.id), amount: total(single) }]
  })
}

export interface VatLine {
  entryId: number
  account: string
  code: string
  rate: number
  base: number
  tax: number
}
/** Tax against base, entry by entry, and typed amounts on tax accounts. */
export function vatCheck(b: Book, lines: VatLine[], typed: { entryId: number; account: string; amount: number }[], untaxed: { entryId: number; account: string; amount: number }[]): Finding[] {
  const wrong = lines.filter((l) => Math.abs(Math.abs(l.tax) - Math.abs(l.base) * (l.rate / 100)) > 2)
  const found: Finding[] = [...group(wrong, (l) => l.code)].map(([code, rows]) => ({ check: 'vat', key: code, severity: 'high', title: `Steuer und Bemessungsgrundlage passen nicht (${rows[0]!.rate} %)`, reason: `Bei ${many(rows.length, 'Buchung', 'Buchungen')} weicht die Steuer vom Satz ab.`, entryIds: rows.map((r) => r.entryId), amount: rows.reduce((n, r) => n + Math.abs(r.tax), 0) }))
  for (const [account, rows] of group(typed, (t) => t.account)) found.push({ check: 'vat', key: `typed:${account}`, severity: 'medium', title: `${account} ${b.name(account)}: Steuer von Hand gebucht`, reason: `${many(rows.length, 'Buchung geht', 'Buchungen gehen')} direkt auf das Steuerkonto, ohne Entgelt daneben. In der Voranmeldung fehlt dann die passende Bemessungsgrundlage.`, entryIds: rows.map((r) => r.entryId), amount: rows.reduce((n, r) => n + Math.abs(r.amount), 0) })
  for (const [account, rows] of group(untaxed, (t) => t.account)) found.push({ check: 'vat', key: `none:${account}`, severity: 'high', title: `${account} ${b.name(account)}: Erlöse ohne Steuerschlüssel`, reason: `${many(rows.length, 'Buchung trägt', 'Buchungen tragen')} weder Steuersatz noch Befreiungsgrund und ${rows.length === 1 ? 'fehlt' : 'fehlen'} damit in der Voranmeldung.`, entryIds: rows.map((r) => r.entryId), amount: rows.reduce((n, r) => n + Math.abs(r.amount), 0) })
  return found
}
/** The same cost, now with tax and now without. */
export function mixedKeys(b: Book): Finding[] {
  const rows = live(b).filter((e) => e.phase === 'run')
  const side = (e: Entry) => (b.kind(e.contra) === 'expense' ? e.contra : b.kind(e.account) === 'expense' ? e.account : null)
  const words = (text: string) => text.toLowerCase().replace(/[\d./-]+/g, ' ').replace(/\s+/g, ' ').trim()
  return [...group(rows, (e) => (side(e) && e.text ? `${side(e)}|${words(e.text)}` : null))].flatMap(([key, g]): Finding[] => {
    const keys = [...group(g, (e) => e.taxKey ?? '')].sort((x, y) => y[1].length - x[1].length)
    if (keys.length < 2 || g.length < 5 || keys[0]![1].length < g.length * 0.7) return []
    const odd = keys.slice(1).flatMap(([, r]) => r)
    return [{ check: 'vatMix', key, severity: 'medium', title: `${key.split('|')[0]} ${odd[0]!.text}: anderer Steuerschlüssel als sonst`, reason: `${keys[0]![1].length} Mal mit ${keys[0]![0] ? `Schlüssel ${keys[0]![0]}` : 'ohne Schlüssel'}, ${odd.length} Mal mit ${odd[0]!.taxKey ? `Schlüssel ${odd[0]!.taxKey}` : 'keinem'}. Eine der Varianten ist vermutlich falsch.`, entryIds: odd.map((e) => e.id), amount: total(odd) }]
  })
}

export interface Person {
  name: string
  iban: string | null
}
export function bankMatches(suppliers: (Person & { account: string })[], employees: Person[], spent: (account: string) => { amount: number; entryIds: number[] }): Finding[] {
  const clean = (iban: string) => iban.replace(/\s/g, '').toUpperCase()
  const found: Finding[] = []
  const staff = new Map(employees.filter((e) => e.iban).map((e) => [clean(e.iban!), e.name]))
  for (const [iban, group_] of group(suppliers, (s) => (s.iban ? clean(s.iban) : null))) {
    const owner = staff.get(iban)
    for (const s of owner ? group_ : []) found.push({ check: 'employeeBank', key: s.account, severity: 'high', title: `${s.account} ${s.name} hat das Konto von ${owner}`, reason: 'Die Bankverbindung des Lieferanten gehört laut Personalstamm zu einer beschäftigten Person. Das kann eine Auslage sein, oder eine Rechnung, die es nicht geben dürfte.', ...spent(s.account) })
    if (!owner && group_.length > 1) found.push({ check: 'sharedBank', key: iban, severity: 'medium', title: `${list(group_.map((s) => s.name))} mit derselben IBAN`, reason: `${group_.length} Lieferanten nutzen ${iban}. Doppelt angelegt, oder ein Konto für mehrere Namen?`, amount: group_.reduce((n, s) => n + spent(s.account).amount, 0), entryIds: group_.flatMap((s) => spent(s.account).entryIds) })
  }
  return found
}

/** A till cannot hold less than nothing; one day in the red shakes the whole cash book (§ 146 Abs. 1 AO, § 158 AO). */
export function negativeCash(b: Book, account: string, days: { date: string; balance: number; entryIds: number[] }[]): Finding[] {
  const red = days.filter((d) => d.balance < 0)
  if (!red.length) return []
  const worst = red.reduce((x, y) => (y.balance < x.balance ? y : x))
  return [{ check: 'negativeCash', key: account, severity: 'high', title: `${account} ${b.name(account)}: ${many(red.length, 'Tag', 'Tage')} im Minus`, reason: `Zuerst am ${formatDate(red[0]!.date)}, am tiefsten am ${formatDate(worst.date)} mit ${formatEuro(worst.balance)}. Eine Kasse kann nicht weniger als leer sein: Es fehlen Einnahmen, Einlagen oder das richtige Datum.`, entryIds: [...new Set(red.flatMap((d) => d.entryIds))], amount: -worst.balance }]
}
export interface CashCount {
  date: string
  total: number
  expected: number
  by: string
}
/** § 146 Abs. 1 Satz 2 AO: a till has to be countable at any time; whoever never counts cannot show that it was right. */
export function cashCounts(book: { account: string; name: string }, counts: CashCount[], months: number): Finding[] {
  if (!counts.length) return months < 3 ? [] : [{ check: 'cashCount', key: `${book.account}:none`, severity: 'medium', title: `${book.name}: keine Zählung in ${months} Monaten`, reason: 'Ohne Zählprotokoll lässt sich nicht zeigen, dass der gebuchte Bestand in der Kasse lag.', entryIds: [], amount: 0 }]
  return counts.filter((c) => Math.abs(c.total - c.expected) >= 1_000).map((c) => ({ check: 'cashCount', key: `${book.account}:${c.date}`, severity: Math.abs(c.total - c.expected) >= 10_000 ? 'high' : 'medium', title: `${book.name}: ${formatEuro(Math.abs(c.total - c.expected))} ${c.total < c.expected ? 'zu wenig' : 'zu viel'} am ${formatDate(c.date)}`, reason: `Gezählt von ${c.by}: ${formatEuro(c.total)}, nach dem Kassenbuch ${formatEuro(c.expected)}.`, entryIds: [], amount: Math.abs(c.total - c.expected) }))
}
/** Duty to identify the customer of a dealer in goods starts at 10,000 euros in cash (§ 10 Abs. 6a GwG). */
export function largeCash(b: Book, limit: number): Finding[] {
  const rows = live(b).filter((e) => (b.isCash(e.account) || b.isCash(e.contra)) && !(b.isMoney(e.account) && b.isMoney(e.contra)) && e.amount >= limit)
  const rule = (way: string) => `Seit dem ${formatDate(cashLimit.from)} dürfen Betriebe höchstens ${formatEuro(cashLimit.amount)} in bar ${way} (${limitLaw}).`
  const reason = (e: (typeof rows)[number]) =>
    e.date < cashLimit.from || e.amount <= cashLimit.amount ? `Ab ${formatEuro(limit)} in bar müssen Güterhändler den Vertragspartner feststellen (§ 10 Abs. 6a GwG). Liegt die Ausweiskopie vor?`
    : b.isCash(e.account) === (e.side === 'S') ? `${rule('annehmen')} Die Tageseinnahme von vielen Kunden, Darlehen und Privates sind nicht gemeint.`
    : `${rule('zahlen')} Als Aufwand ist der Betrag nicht abziehbar (§ 4 Abs. 5 Satz 1 Nr. 14 EStG). Löhne, Steuern und Privates sind nicht gemeint.`
  return rows.map((e) => ({ check: 'cashLarge', key: String(e.id), severity: 'medium', title: `${formatEuro(e.amount)} bar am ${formatDate(e.date)}`, reason: reason(e), entryIds: [e.id], amount: e.amount }))
}
