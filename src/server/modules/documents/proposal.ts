import { addDays, formatDate } from '../../../core/dates.ts'
import { keyForCode } from '../../../core/ledger/taxkeys.ts'
import { standardNr } from '../../../core/ledger/types.ts'
import { allocate, type Cents, formatEuro, sum } from '../../../core/money.ts'
import { type VatCode, vatRules } from '../../../core/vat/codes.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { fiscalYearAt } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import type { Partner } from '../ledger/service.ts'
import { sentWith } from './asked.ts'
import { foreign } from './currency.ts'
import { goods, guessAccount, sales } from './keywords.ts'
import { firmAccount } from '../bank/service.ts'
import { type Decision, decisionsFor, keywords, pastEntries } from './memory.ts'
import type { Reading, TaxLine } from './read/types.ts'
import { dataOf, type Doc, isVoucher, paidBy, paymentStates, unsure } from './store.ts'

export type Light = 'green' | 'yellow' | 'red'
export interface ProposedLine {
  account: string
  taxKey: string | null
  /** Gross, or net where the recipient owes the tax. */
  amount: Cents
  cost1: string | null
  cost2: string | null
  text: string
  category: string
  rate: number
  /** What the tax key has to say, whichever account is chosen. */
  code: VatCode | null
  words: string[]
  /** Where the account comes from, in words. */
  reason: string
  /** From an earlier booking or the master data, not a guess. */
  known: boolean
}
export interface Match {
  entryId: number
  date: string
  amount: Cents
  side: string
  account: string
  contra: string
  text: string | null
  doc1: string | null
  /** number: same document number. amount: same amount around the same time. */
  by: 'number' | 'amount'
}
export interface Proposal {
  direction: 'in' | 'out'
  credit: boolean
  partner: Pick<Partner, 'id' | 'account' | 'name'> | null
  /** Personal account, cash or clearing account on the other side; empty when a new partner has to be made. */
  settle: string
  date: string
  number: string
  dueDate: string | null
  serviceDate: string | null
  /** In euro. */
  gross: Cents
  /** As printed, when that is another currency. */
  fx: { currency: string; amount: Cents; rate: number; date: string | null } | null
  lines: ProposedLine[]
  problems: string[]
  hints: string[]
  matches: Match[]
  light: Light
}

const eu = new Set('AT BE BG CY CZ DK EE EL GR ES FI FR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK XI'.split(' '))

/** Which VAT rule of the books an invoice line stands for. */
export function vatCodeFor(direction: 'in' | 'out', category: string, rate: number, country: string): VatCode | null {
  const pick = (code: string) => (code in vatRules ? (code as VatCode) : null)
  const abroad = country !== 'DE' && country !== ''
  if (direction === 'in') {
    if (category === 'S') return abroad ? null : pick(`VST${rate}`)
    if (category === 'K') return rate === 7 ? 'IGE7' : 'IGE19'
    if (category === 'AE') return eu.has(country) ? 'RC13BEU19' : 'RC13B19'
    return null
  }
  if (category === 'S') return pick(`UST${rate}`)
  if (category === 'K') return 'EUL'
  if (category === 'AE') return abroad ? 'EUS' : 'RC13BAUS'
  if (category === 'G') return 'DRITT'
  if (category === 'O') return 'NSTB'
  return category === 'Z' ? 'UST0PV' : 'SF'
}

/** The account with the key that gives exactly this VAT rule; an automatic account of another rate is swapped. */
export function withTax(chart: Chart, client: Client, nr: string, code: VatCode | null, twins: Record<string, string>): { account: string; taxKey: string | null } {
  if (client.vatMethod === 'none') return { account: nr, taxKey: null }
  const auto = chart.get(nr)?.auto
  if (auto === code || (!auto && !code)) return { account: nr, taxKey: null }
  if (auto && !code) {
    const plain = twins.none && chart.get(chart.std(twins.none))
    return plain && Object.values(twins).includes(standardNr(chart.get(nr)!)) ? { account: plain.nr, taxKey: null } : { account: nr, taxKey: '40' }
  }
  if (auto) {
    const twin = twins[code!] && chart.get(chart.std(twins[code!]!))
    if (twin) return { account: twin.nr, taxKey: null }
    const plain = twins.none && chart.get(chart.std(twins.none))
    if (plain) return { account: plain.nr, taxKey: keyForCode(code!) }
  }
  return { account: nr, taxKey: code ? keyForCode(code) : null }
}

const describe = (d: Pick<Decision, 'date' | 'number'>) => `Wie zuletzt am ${formatDate(d.date)}${d.number ? ` (${d.number})` : ''}`

interface Part {
  text: string
  words: string[]
  weight: number
}

function choose(db: Db, client: Client, chart: Chart, doc: Doc, reading: Reading, direction: 'in' | 'out', partner: Partner | null, tax: TaxLine, part: Part, memory: Decision[], past: ReturnType<typeof pastEntries>): Omit<ProposedLine, 'amount' | 'text' | 'words'> {
  const country = reading.fields.country?.value ?? reading.fields.vatId?.value.slice(0, 2) ?? partner?.country ?? 'DE'
  const code = vatCodeFor(direction, tax.category, tax.rate, country)
  const twins = direction === 'in' ? goods[client.chart] : sales[client.chart]
  const base = { cost1: null, cost2: null, category: tax.category, rate: tax.rate, code: client.vatMethod === 'none' ? null : code }
  const same = memory.filter((d) => d.category === tax.category && d.rate === tax.rate && chart.get(d.account))
  if (same.length > 0) {
    const score = (d: Decision) => d.words.split(' ').filter((w) => part.words.includes(w)).length
    const best = same.reduce((a, b) => (score(b) > score(a) ? b : a))
    // Several accounts for this partner and no word that decides: the last one, but it needs a look.
    const clear = score(best) > 0 || new Set(same.map((d) => d.account)).size === 1
    return { ...base, account: best.account, taxKey: best.taxKey, cost1: best.cost1, cost2: best.cost2, reason: describe(best), known: clear }
  }
  const fits = (nr: string) => !chart.get(nr)?.auto || chart.get(nr)!.auto === code
  const before = past.filter((e) => fits(e.account))
  const earlier = before.find((e) => keywords(e.text ?? '').some((w) => part.words.includes(w))) ?? before[0]
  if (earlier) {
    const clear = new Set(before.slice(0, 12).map((e) => e.account)).size === 1
    return { ...base, account: earlier.account, taxKey: withTax(chart, client, earlier.account, code, twins).taxKey, cost1: earlier.cost1, reason: `Wie zuletzt am ${formatDate(earlier.date)}${earlier.doc1 ? ` (${earlier.doc1})` : ''}`, known: clear }
  }
  if (partner?.defaultAccount && chart.get(partner.defaultAccount)) {
    const fitted = withTax(chart, client, partner.defaultAccount, code, twins)
    return { ...base, ...fitted, taxKey: fitted.taxKey ?? (code ? null : partner.defaultTaxKey), reason: `Hinterlegt bei ${partner.name}`, known: true }
  }
  const common = direction === 'in' && firmAccount(db, client, { vatId: reading.fields.vatId?.value ?? partner?.vatId, iban: reading.fields.iban?.value ?? partner?.iban })
  if (common) return { ...base, ...withTax(chart, client, common, code, twins), reason: 'Regel der Kanzlei', known: true }
  if (direction === 'out') {
    const account = twins[code ?? 'SF']
    if (account && chart.get(chart.std(account))) return { ...base, account: chart.std(account), taxKey: null, reason: `Erlöskonto für „${code ? vatRules[code].label : 'steuerfrei'}“`, known: true }
  }
  const guess = guessAccount(client.chart, `${part.text} ${reading.fields.partner?.value ?? ''} ${doc.text?.slice(0, 1500) ?? ''}`)
  if (guess && chart.get(chart.std(guess.account))) return { ...base, ...withTax(chart, client, chart.std(guess.account), code, twins), reason: `Stichwort „${guess.word}“`, known: false }
  return { ...base, account: '', taxKey: null, reason: 'Kein Konto gefunden', known: false }
}

/** Entries that look like this document was booked already, or paid straight from the bank. */
export function findMatches(db: Db, clientId: number, doc: Pick<Doc, 'number' | 'date' | 'amount' | 'currency' | 'fxAmount' | 'partnerName' | 'partnerId'>): Match[] {
  if (!doc.amount) return []
  const rows = db.all<Match & { taken: number }>(
    `SELECT e.id AS entryId, e.date, e.amount, e.side, e.account, e.contra, e.text, e.doc1, CASE WHEN e.doc1 = $number THEN 'number' ELSE 'amount' END AS "by",
       (e.documentId IS NOT NULL OR EXISTS (SELECT 1 FROM documentEntries d WHERE d.entryId = e.id)) AS taken
     FROM entries e WHERE e.clientId = $clientId AND (e.amount = $amount OR (e.currency = $currency AND e.fxAmount = $fxAmount)) AND e.reversal = 0 AND e.phase = 'run' AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.clientId = e.clientId AND r.origin = 'reversal:' || e.id)
       AND (e.doc1 = $number OR ($from IS NOT NULL AND e.date BETWEEN $from AND $to)) ORDER BY e.doc1 = $number DESC, abs(julianday(e.date) - julianday($date)) LIMIT 40`,
    { clientId, amount: Math.abs(doc.amount), currency: doc.currency, fxAmount: doc.fxAmount && Math.abs(doc.fxAmount), number: doc.number, date: doc.date, from: doc.date ? addDays(doc.date, -3) : null, to: doc.date ? addDays(doc.date, 45) : null },
  )
  const account = doc.partnerId ? db.value<string>('SELECT account FROM partners WHERE id = ?', [doc.partnerId]) : null
  const names = keywords(doc.partnerName ?? '')
  return rows
    .filter((r) => !r.taken && (r.by === 'number' ? !account || r.account === account || r.contra === account : keywords(r.text ?? '').some((w) => names.includes(w))))
    .map(({ taken: _, ...r }) => r)
}

/** Asked where the paper leaves open which way the money goes. */
const questions = {
  issuer: 'Es ist nicht klar, ob der Mandant die Rechnung geschrieben oder bekommen hat. Bitte die Art bestätigen oder ändern.',
  credit: 'Es ist nicht klar, ob die Gutschrift eine Rechnung berichtigt oder eine Leistung abrechnet (§ 14 Abs. 2 UStG). Bitte die Art bestätigen oder ändern.',
}

/** Ready-made entry for a document, with reasons and everything that speaks against booking it blindly. */
export function propose(db: Db, client: Client, doc: Doc): Proposal | null {
  const data = dataOf(doc)
  const { reading, suggestion } = data
  if (!reading || !isVoucher(doc.kind)) return null
  const chart = getChart(db, client)
  const direction = doc.kind === 'invoice_out' ? 'out' : 'in'
  const partner = doc.partnerId ? db.one<Partner>('SELECT * FROM partners WHERE id = ? AND clientId = ?', [doc.partnerId, client.id]) : null
  const memory = decisionsFor(db, client.id, direction, { id: doc.partnerId, name: doc.partnerName })
  const past = partner ? pastEntries(db, client, partner.account) : []
  const problems: string[] = []
  const hints: string[] = []
  const credit = (doc.amount ?? 0) < 0 || reading.credit

  const gross = Math.abs(doc.amount ?? 0)
  const taxes = reading.taxes.length > 0 ? reading.taxes : [{ category: 'O', rate: 0, net: gross, tax: 0 }]
  // A person corrected the amount: the parts follow in the same proportion.
  const parts = allocate(gross, taxes.map((t) => Math.abs(t.net + t.tax)))
  const lines: ProposedLine[] = taxes.flatMap((tax, t) => {
    const items = reading.lines.filter((l) => l.category === tax.category && l.rate === tax.rate && l.net !== 0)
    const whole: Part = { text: items[0]?.text ?? '', words: keywords(items.map((i) => i.text).join(' ')), weight: 1 }
    const split = items.length > 1 && items.length <= 60 && reading.source === 'xml' ? items.map((i): Part => ({ text: i.text, words: keywords(i.text), weight: Math.max(0, i.net) })) : [whole]
    const chosen = split.map((part) => ({ part, choice: choose(db, client, chart, doc, reading, direction, partner, tax, part, memory, past) }))
    // Items that go to the same account become one line.
    const groups = new Map<string, typeof chosen>()
    for (const c of chosen) {
      const key = [c.choice.account, c.choice.taxKey, c.choice.cost1, c.choice.cost2].join('|')
      groups.set(key, [...(groups.get(key) ?? []), c])
    }
    const list = [...groups.values()]
    const amounts = allocate(parts[t]!, list.map((g) => sum(g.map((c) => c.part.weight)) || 1))
    return list.map((g, i): ProposedLine => ({ ...g[0]!.choice, amount: amounts[i]!, text: (g[0]!.part.text || doc.partnerName || doc.title || '').slice(0, 60), words: [...new Set(g.flatMap((c) => c.part.words))].slice(0, 12) }))
  }).filter((l) => l.amount !== 0)
  const twins = direction === 'in' ? goods[client.chart] : sales[client.chart]
  let moved = 0
  for (const [i, line] of lines.entries()) {
    const wanted = suggestion?.accounts[i]
    if (!wanted || wanted === line.account || !chart.get(wanted)) continue
    lines[i] = { ...line, ...withTax(chart, client, wanted, line.code, twins), reason: 'Vorschlag des Mandanten', known: false }
    moved++
  }

  const paid = paidBy(data)
  const cash = chart.all().find((a) => a.cash) ?? chart.get(client.chart === 'skr03' ? '1000' : '1600')
  const transit = chart.get(client.chart === 'skr03' ? '1360' : '1460')
  const settle = partner?.account ?? memory.find((d) => d.settle)?.settle ?? (doc.kind === 'receipt' || doc.kind === 'cash' ? ((paid === 'card' || paid === 'debit' || paid === 'transfer' ? transit : cash)?.nr ?? '') : '')

  const date = doc.date ?? ''
  const fx = foreign(doc.currency) && doc.fxAmount && doc.fxRate ? { currency: doc.currency, amount: Math.abs(doc.fxAmount), rate: doc.fxRate, date: doc.fxDate } : null
  if (reading.unclear) problems.push(questions[reading.unclear])
  if (!gross) problems.push(foreign(doc.currency) && doc.fxAmount ? `Der Kurs für ${doc.currency} fehlt. Bitte bei den Angaben eintragen.` : 'Der Betrag fehlt.')
  if (!date) problems.push('Das Belegdatum fehlt.')
  else if (!fiscalYearAt(db, client.id, date)) problems.push(`Für den ${formatDate(date)} ist kein Wirtschaftsjahr angelegt.`)
  else if (fiscalYearAt(db, client.id, date)!.status === 'closed') problems.push(`Das Wirtschaftsjahr zum ${formatDate(date)} ist abgeschlossen.`)
  if (lines.some((l) => !l.account)) problems.push('Für mindestens eine Zeile fehlt das Konto.')
  if (doc.duplicateOf) problems.push('Dieser Beleg liegt schon einmal vor.')
  const blocking = problems.length > 0

  const names: Record<string, string> = { partner: 'Name', number: 'Belegnummer', date: 'Belegdatum', gross: 'Betrag' }
  const show = (value: string | number, name: string) => (name === 'gross' ? formatEuro(Number(value)) : name === 'date' ? formatDate(String(value)) : `„${value}“`)
  const theirs = Object.entries(names).flatMap(([name, label]) => {
    const field = reading.fields[name as 'number']
    return field?.from === 'client' && field.before !== undefined ? [{ label, before: field.before === null ? null : show(field.before, name) }] : []
  })
  const changed = theirs.filter((t) => t.before !== null)
  const added = theirs.filter((t) => t.before === null)
  if (changed.length > 0) hints.push(`Vom Mandanten geändert: ${changed.map((t) => `${t.label} (gelesen ${t.before})`).join(', ')}.`)
  if (added.length > 0) hints.push(`Nur vom Mandanten angegeben: ${added.map((t) => t.label).join(', ')}.`)
  if (moved > 0) hints.push(`Der Mandant schlägt ein anderes Konto vor${suggestion!.note ? `: „${suggestion!.note}“` : '.'}`)
  else if (suggestion?.note) hints.push(`Der Mandant schreibt zum Vorschlag: „${suggestion.note}“`)
  if (data.payment?.state === 'cash' && doc.kind === 'invoice_in') hints.push(`Laut ${data.payment.by === 'client' ? 'Mandant' : 'Kanzlei'} ${data.payment.date ? `am ${formatDate(data.payment.date)} ` : ''}${paymentStates.cash}. Die Zahlung gehört in die Kasse.`)
  if (fx) hints.push(`Umgerechnet mit 1 € = ${fx.rate.toLocaleString('de-DE', { maximumFractionDigits: 6 })} ${fx.currency}${fx.date ? `, Referenzkurs der EZB vom ${formatDate(fx.date)}` : ', eigener Kurs'}.${client.vatMethod !== 'none' && lines.some((l) => l.code) ? ' Für die Umsatzsteuer gilt der Monatskurs des BMF; den Tageskurs muss das Finanzamt gestattet haben (§ 16 Abs. 6 UStG).' : ''}`)
  const weak = unsure(reading).filter((n) => n !== 'kind' && reading.fields[n]?.from !== 'person')
  if (weak.length > 0) hints.push(`Unsicher gelesen: ${weak.map((n) => names[n]).join(', ')}.`)
  if (!partner && !settle) hints.push(`${direction === 'in' ? 'Kreditor' : 'Debitor'} wird neu angelegt.`)
  if (lines.some((l) => l.account && !l.known && l.reason !== 'Vorschlag des Mandanten')) hints.push('Das Konto ist eine erste Vermutung.')
  const country = reading.fields.country?.value ?? partner?.country ?? 'DE'
  if (direction === 'in' && client.vatMethod !== 'none' && country !== 'DE' && taxes.every((t) => t.tax === 0 && !['AE', 'K'].includes(t.category)) && lines.every((l) => l.taxKey === null)) hints.push('Rechnung aus dem Ausland ohne Steuer: Bitte § 13b UStG prüfen.')
  if (direction === 'in' && country !== 'DE' && taxes.some((t) => t.tax > 0)) hints.push('Ausländische Umsatzsteuer ist keine Vorsteuer. Sie ist Teil der Kosten.')
  if (client.vatMethod === 'none' && taxes.some((t) => t.category === 'AE' || t.category === 'K')) hints.push('Die Steuer nach § 13b UStG schuldet der Mandant auch ohne eigene Umsatzsteuer.')
  const printed = reading.fields.iban?.value.replace(/\s/g, '')
  if (direction === 'in' && partner?.iban && printed && partner.iban.replace(/\s/g, '') !== printed) hints.push(`Die IBAN auf der Rechnung weicht von der hinterlegten ab. Vor dem Bezahlen bei ${partner.name} nachfragen.`)
  const asked = sentWith(db, doc)
  // It is in the books already, so what a new entry still lacks does not matter.
  if (asked?.free) hints.unshift(`Angefordert für die Buchung vom ${formatDate(asked.entry!.date)} über ${formatEuro(asked.entry!.amount)}. Bitte verbinden, nicht neu buchen.`, ...problems.splice(0))
  const matches = findMatches(db, client.id, doc).filter((m) => m.entryId !== asked?.entry?.id)
  if (matches.length > 0) hints.push(matches[0]!.by === 'number' ? 'Zu dieser Nummer gibt es schon eine Buchung.' : `Es gibt schon eine Zahlung über ${formatEuro(matches[0]!.amount)}.`)
  const serious = reading.messages.some((m) => m.level === 'error')
  return {
    direction, credit, partner: partner && { id: partner.id, account: partner.account, name: partner.name }, settle, date, number: doc.number ?? '', dueDate: doc.dueDate, serviceDate: reading.fields.serviceEnd?.value ?? reading.fields.serviceDate?.value ?? null, gross, fx, lines, problems, hints, matches,
    light: blocking && !asked?.free ? 'red' : hints.length > 0 || serious ? 'yellow' : 'green',
  }
}
