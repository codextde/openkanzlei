import { addDays, type IsoDate } from '../../../../core/dates.ts'
import type { DocumentKind } from '../../files/service.ts'
import { type Sums, itemRows, readSums, reasonFor } from './amounts.ts'
import { findDates, parseDate, parseService, parseTerms } from './dates.ts'
import { clear, sameTax, settlesService, writtenByClient } from './direction.ts'
import { behind, type Cell, type Layout, layout, placeOf, sureOf } from './layout.ts'
import { ibans, ibansOf, type Known, mentions, namedIn, type Self, sender, taxNumbers, vatIds } from './parties.ts'
import type { Extract, Field, FieldSource, Reading } from './types.ts'

export interface Context {
  self: Self
  partners: Known[]
}

const kinds: [RegExp, DocumentKind][] = [
  [/kontoauszug|umsatzübersicht|account statement/i, 'bank'],
  [/lohnabrechnung|gehaltsabrechnung|entgeltabrechnung|verdienstabrechnung|abrechnung der brutto/i, 'payroll'],
  [/(steuer|gewerbesteuer|umsatzsteuer|körperschaftsteuer|feststellungs|vorauszahlungs|haftungs|gebühren|beitrags)bescheid|bescheid (für|über) \d{4}/i, 'assessment'],
  [/\b(miet|kauf|leasing|darlehens|arbeits|dienst|werk|wartungs|gesellschafts|rahmen|versicherungs)vertrag\b/i, 'contract'],
  [/^\s*(angebot|kostenvoranschlag|auftragsbestätigung|lieferschein|mahnung|zahlungserinnerung|bestellung)\b/im, 'letter'],
]
const invoiceWords = /rechnung|invoice|gutschrift|credit note|honorarnote|liquidation|kostennote/i
const receiptWords = /quittung|kassenbon|kassenbeleg|\bbon\b|ec-?karte|girocard|kartenzahlung|bar(zahlung| erhalten|\s+gegeben)?\s|rückgeld|tse[- ]|tisch \d/i

function kindOf(text: string, title: string, sums: Sums | null): DocumentKind {
  const other = kinds.find(([pattern]) => pattern.test(title))?.[1]
  if (other && !/^\s*rechnung|rechnungs?-?\s?(nr|nummer|datum)/im.test(text)) return other
  if (invoiceWords.test(text) && sums) return receiptWords.test(text) && sums.gross <= 25_000 && !/rechnung(s?-?\s?(nr|nummer)|\s+\S*\d)/i.test(text) ? 'receipt' : 'invoice_in'
  if (sums && receiptWords.test(text)) return 'receipt'
  return kinds.find(([pattern]) => pattern.test(text))?.[1] ?? (sums && sums.taxes.some((t) => t.tax > 0) ? 'receipt' : 'letter')
}

const numberLabels: [RegExp, number][] = [
  [/^(rechnungskorrektur|korrekturrechnung|stornorechnung|storno|gutschrift)\s*(nr|nummer)?\.?/i, 0.95],
  [/(rechnungs?|gutschrifts?|beleg|quittungs?|bon)[\s-]*(nr|nummer|no)\b\.?/i, 0.96],
  [/\b(rechnung|gutschrift|abschlagsrechnung|schlussrechnung|korrekturrechnung|stornorechnung|teilrechnung|honorarnote|kostennote|liquidation|invoice|credit note)\s*(nr|no|nummer|number|#)\b\.?/i, 0.95],
  [/\binvoice\s*(number|id|#)/i, 0.95],
  [/^(rechnung|invoice|gutschrift|quittung)\s*:?(?=\s+[A-Z]{0,6}[-/]?\d)/i, 0.85],
  [/^(nr|no)\.?\s*:?/i, 0.8],
]
const numberValue = /^((?:[A-Z]{1,6}[\s-]?)?[A-Z0-9][A-Z0-9/_.-]*\d[A-Z0-9/_.-]*|\d+)(?=$|[\s,;)])/i

function readNumber(l: Layout, from: FieldSource): Field | undefined {
  for (const [label, sure] of numberLabels) {
    for (const hit of behind(l, label)) {
      if (/zu[mr]? (unserer |ihrer )?(rechnung|gutschrift)/i.test(hit.cell.text)) continue
      const value = numberValue.exec(hit.text)?.[1]?.replace(/[.,;:-]+$/, '')
      if (!value || value.length > 30 || parseDate(value) || /^\d+[.,]\d{2}$/.test(value)) continue
      return { value, sure: sure * sureOf(hit.cell, value), from, place: placeOf(l, hit.cell, value) }
    }
  }
  return undefined
}

const dateLabels: [RegExp, number][] = [
  [/(rechnungs|beleg|ausstellungs|gutschrifts|invoice\s*)-?\s?(datum|date)/i, 0.97],
  [/^(datum|date|vom|issued|issue date)\b/i, 0.93],
  [/(rechnung|gutschrift)\S*\s(\S+\s){0,3}vom\b/i, 0.9],
]
/** "vom 3.12.2026" counts only right after the word, otherwise it is some other day in a sentence. */
const startsWithDate = (text: string) => (findDates(text)[0]?.index ?? 99) <= 2
const otherDate = /liefer|leistung|fällig|zahlbar|bestell|auftrag|delivery|due|geburt|gültig|valuta|mandat|order/i

function readDate(l: Layout, from: FieldSource): Field | undefined {
  for (const [label, sure] of dateLabels) {
    for (const hit of behind(l, label)) {
      const value = parseDate(hit.text)
      if (value && startsWithDate(hit.text) && !otherDate.test(hit.cell.text.slice(0, hit.cell.text.indexOf(hit.text)))) return { value, sure: sure * sureOf(hit.cell, hit.text.split(' ')[0]), from, place: placeOf(l, hit.cell, hit.text.split(' ')[0]) }
    }
  }
  // "Leipzig, 1. Dezember 2026" at the head of a letter.
  const head = l.rows.flatMap((r) => r.cells).find((c) => /^\p{Lu}[\p{L} ()/.-]{2,40},\s*(den\s+)?\d{1,2}\./u.test(c.text) && parseDate(c.text))
  if (head) return { value: parseDate(head.text), sure: 0.92 * sureOf(head), from, place: placeOf(l, head) }
  const loose = l.rows.flatMap((r) => r.cells).find((c) => parseDate(c.text) && !otherDate.test(c.text))
  return loose && { value: parseDate(loose.text), sure: 0.55 * sureOf(loose), from, place: placeOf(l, loose) }
}

const serviceLabel = /(leistungs|liefer|ausführungs|abrechnungs|bestell-?\/liefer)-?\s?(datum|zeitraum|zeit|monat|tag|termin|periode)|(geliefert|erbracht|ausgeführt|lieferung|leistung|montage)\s+(am|vom|im)|leistung(?=$|\s*:)|delivery date|service (date|period)|billing period/i

function readService(l: Layout, issued: IsoDate, from: FieldSource): Pick<Reading['fields'], 'serviceDate' | 'serviceEnd'> {
  const same = l.rows.flatMap((r) => r.cells).find((c) => /(leistungs|liefer)-?(datum|zeitpunkt)[^.]{0,30}(=|entspricht|gleich|ist)[^.]{0,12}(rechnungs|beleg)datum|soweit nicht anders/i.test(c.text))
  const make = (value: IsoDate, cell: Cell, sure: number): Field => ({ value, sure: sure * sureOf(cell), from, place: placeOf(l, cell) })
  for (const hit of behind(l, serviceLabel)) {
    const s = parseService(hit.text, issued)
    if (s.deliveryDate) return { serviceDate: make(s.deliveryDate, hit.cell, 0.93) }
    if (s.periodStart) return { serviceDate: make(s.periodStart, hit.cell, 0.92), serviceEnd: make(s.periodEnd, hit.cell, 0.92) }
  }
  if (same && issued) return { serviceDate: make(issued, same, 0.93) }
  const range = l.rows.flatMap((r) => r.cells).find((c) => /\d{1,2}\.\d{1,2}\.(\d{2,4})?\s*(-|–|bis)\s*\d{1,2}\.\d{1,2}\.\d{2,4}/.test(c.text))
  const s = range && parseService(range.text, issued)
  return s?.periodStart ? { serviceDate: make(s.periodStart, range!, 0.75), serviceEnd: make(s.periodEnd, range!, 0.75) } : {}
}

function readDue(l: Layout, issued: IsoDate, from: FieldSource): { dueDate?: Field; skonto: Reading['skonto'] } {
  const block = l.rows.filter((r) => /zahlbar|zahlung|fällig|skonto|netto innerhalb|überweis|begleichen|ausgleich|payment|due|tagen|\btage\b|wochen/i.test(r.text) && !/verzug|mahn/i.test(r.text))
  const terms = parseTerms(block.map((r) => r.text).join(' \n ').slice(0, 4000), issued)
  const best = [...terms.skonto].sort((a, b) => b.percent - a.percent)[0] ?? null
  for (const hit of behind(l, /(fällig(keit)?(sdatum)?|zahlbar|zahlungsziel|zahlungseingang|due( date)?|zu zahlen|ziehen wir|buchen wir|abbuchung|einzug)\s*(am|bis(\s+zum)?|spätestens)?/i)) {
    const value = parseDate(hit.text)
    if (value && value >= issued && (!best || value !== addDays(issued, best.days))) return { dueDate: { value, sure: 0.93 * sureOf(hit.cell, hit.text), from, place: placeOf(l, hit.cell) }, skonto: best }
  }
  const cell = block[0]?.cells[0]
  return { dueDate: terms.dueDate && cell ? { value: terms.dueDate, sure: (terms.unsure ? 0.7 : 0.9) * sureOf(cell), from, place: placeOf(l, cell) } : undefined, skonto: best }
}

/** Finds somebody in the books: numbers prove it, a name has to match in full. */
export function partnerOf(partners: Known[], kind: Known['kind'], by: { vatId: string; iban: string; taxNumber: string; name: string; email: string }): Known | undefined {
  const bare = (text: string | null) => (text ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase()
  const list = partners.filter((p) => p.kind === kind)
  const same = (key: 'vatId' | 'iban' | 'taxNumber') => (by[key] ? list.find((p) => bare(p[key]) !== '' && bare(p[key]) === bare(by[key])) : undefined)
  return same('vatId') ?? same('iban') ?? same('taxNumber') ?? (by.name ? list.find((p) => mentions(by.name, p.name) && mentions(p.name, by.name)) : undefined) ?? (by.email ? list.find((p) => p.email?.toLowerCase() === by.email.toLowerCase()) : undefined)
}

/** Reads a letter or a receipt by rules alone. Nothing is made up: what does not stand there stays empty. */
export function readText(source: Extract, context: Context): { reading: Reading; text: string } {
  const l = layout(source.pages)
  const from: FieldSource = source.ocr ? 'ocr' : 'text'
  const sums = readSums(l)
  const title = l.rows.filter((r) => r.page === 0).slice(0, 26).map((r) => r.text).join('\n')
  const flat = l.text.replace(/[^\S\n]+/g, ' ')
  const kind = l.rows.length === 0 ? 'other' : kindOf(flat, title, sums)
  const reading: Reading = { source: from, kind, credit: false, partnerId: null, fields: {}, taxes: [], lines: [], skonto: null, paid: null, messages: [], pages: source.count }
  const f = reading.fields

  const accounts = ibans(l)
  const numbers = vatIds(l)
  const taxes = taxNumbers(l)
  const own = { ibans: ibansOf(context.self), vatId: context.self.vatId?.replace(/\s/g, '') }
  const points = writtenByClient(l, context.self, context.partners, { ibans: accounts, vatIds: numbers, taxNumbers: taxes }, kind === 'receipt')
  const written = points > 0
  const settles = kind === 'invoice_in' ? settlesService(flat, title, taxes) : false
  // Whoever settles a service by credit note writes the invoice of the other side.
  const outgoing = written !== Boolean(settles)
  if (kind === 'invoice_in' || kind === 'receipt') {
    if (outgoing) reading.kind = 'invoice_out'
    if (Math.abs(points) < clear) reading.unclear = 'issuer'
    else if (settles === null) reading.unclear = 'credit'
  }
  const foreign = {
    iban: outgoing ? undefined : accounts.find((a) => !own.ibans.includes(a.value) && (written || !a.recipient)),
    vatId: numbers.find((n) => n.value !== own.vatId && n.recipient === written) ?? numbers.find((n) => n.value !== own.vatId),
    tax: written ? undefined : taxes.find((t) => !sameTax(t.value, context.self.taxNumber) && !t.recipient),
  }
  const id = (found: { value: string; cell: Cell; repaired: boolean } | undefined): Field | undefined => found && { value: found.value, sure: found.repaired ? 0.85 : 0.97, from, place: placeOf(l, found.cell, found.value) }
  f.iban = id(foreign.iban)
  f.vatId = id(foreign.vatId)
  f.taxNumber = foreign.tax && { value: foreign.tax.value, sure: 0.9 * sureOf(foreign.tax.cell, foreign.tax.value), from, place: placeOf(l, foreign.tax.cell, foreign.tax.value) }
  const bicHit = /BIC\W{0,3}([A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b/.exec(flat)
  if (bicHit && f.iban) f.bic = { value: bicHit[1]!, sure: 0.9, from }

  const known = partnerOf(context.partners, outgoing ? 'customer' : 'supplier', { vatId: foreign.vatId?.value ?? '', iban: foreign.iban?.value ?? '', taxNumber: foreign.tax?.value ?? '', name: '', email: '' })
  const named = known ?? namedIn(l, context.partners.filter((p) => p.kind === (outgoing ? 'customer' : 'supplier')))
  const printed = written ? null : sender(l, context.self, from)
  if (named) {
    const cell = l.rows.flatMap((r) => r.cells).find((c) => mentions(c.text, named.name))
    f.partner = { value: named.name, sure: known ? 0.98 : 0.92, from: 'master', place: cell && placeOf(l, cell) }
    reading.partnerId = named.id
  } else if (printed) Object.assign(f, { partner: printed.name, street: printed.street, zip: printed.zip, city: printed.city })
  const mail = /(?<![\w.+-])[\w.+-]+@[\w-]+\.[\w.-]+\w/.exec(flat)
  if (mail && !written) f.email = { value: mail[0], sure: 0.8, from }
  const buyerRow = l.rows.flatMap((r) => r.cells).find((c) => mentions(c.text, context.self.name))
  if (buyerRow && !outgoing) f.buyer = { value: context.self.name, sure: 0.95, from, place: placeOf(l, buyerRow) }

  f.date = readDate(l, from)
  const issued = f.date?.value ?? ''
  if (['bank', 'payroll', 'assessment', 'contract', 'letter', 'report', 'other'].includes(reading.kind)) return { reading, text: l.text }

  f.number = readNumber(l, from)
  Object.assign(f, readService(l, issued, from))
  const due = readDue(l, issued, from)
  f.dueDate = due.dueDate
  reading.skonto = due.skonto
  reading.credit = !settles && /^\s*(rechnungskorrektur|gutschrift|storno(rechnung)?|credit note)\b/im.test(title)
  reading.paid = /(dankend\s+)?(bar)\s+(erhalten|bezahlt|gezahlt)|barzahlung|bargeld|rückgeld/i.test(flat) ? 'cash' : /ec-?karte|girocard|kartenzahlung|kreditkarte|mastercard|visa|paypal/i.test(flat) && !/zahlungsarten/i.test(flat) ? 'card' : /lastschrift|abgebucht|eingezogen|sepa-?mandat|buchen .{0,30} ab\b/i.test(flat) ? 'debit' : null
  if (sums) {
    const field = (value: number, hit: Sums['cells']['gross'], sure: number): Field<number> => ({ value, sure, from: hit ? from : 'sum', place: hit && placeOf(l, hit.cell, hit.text) })
    f.gross = field(sums.gross, sums.cells.gross, sums.sure)
    f.net = field(sums.net, sums.cells.net, sums.computed ? sums.sure * 0.9 : sums.sure)
    f.tax = field(sums.tax, sums.cells.tax, sums.computed ? sums.sure * 0.9 : sums.sure)
    reading.taxes = sums.taxes
    const main = sums.taxes[0]
    reading.lines = itemRows(l, sums).map((i) => ({ ...i, category: main?.category ?? 'S', rate: main?.rate ?? 19 }))
  }
  if (/(abzgl|abzüglich|minus|\.\/\.)\.?\s+(anzahlung|abschlag|vorauszahlung|teilzahlung)|bereits (gezahlt|berechnet|geleistet)|noch zu zahlen|restbetrag/i.test(flat) && f.gross) {
    f.gross.sure = Math.min(f.gross.sure, 0.7)
    reading.messages.push({ level: 'warning', text: 'Es ist eine Anzahlung abgezogen. Bitte prüfen, welcher Teil schon gebucht ist.', law: '§ 14 Abs. 5 UStG' })
  }
  const currency = /\b(USD|CHF|GBP|PLN|CZK|DKK|SEK|NOK|HUF|RON|JPY|CNY|TRY|CAD|AUD)\b/.exec(flat)?.[1] ?? { $: 'USD', '£': 'GBP' }[/[$£](?=\s?\d)/.exec(flat)?.[0] ?? '']
  f.currency = { value: currency && !/€|\bEUR\b/.test(flat) ? currency : 'EUR', sure: 0.95, from }
  // In America the month comes first: 03/05/2026 is 5 March.
  if (f.currency.value === 'USD' && f.date) {
    const [, month, day] = f.date.value.split('-').map(Number) as [number, number, number]
    if (day <= 12 && day !== month && new RegExp(`\\b0?${day}/0?${month}/`).test(flat)) f.date.sure = Math.min(f.date.sure, 0.6)
  }
  const order = behind(l, /(bestell|auftrags?|order|po)[\s-]*(nr|nummer|no|number)\b\.?/i)[0]
  const orderValue = order && numberValue.exec(order.text)?.[1]
  if (order && orderValue) f.orderNumber = { value: orderValue, sure: 0.85, from, place: placeOf(l, order.cell, orderValue) }
  const customer = behind(l, /kunden[\s-]*(nr|nummer)\b\.?|customer (no|number)\b\.?/i)[0]
  const customerValue = customer && numberValue.exec(customer.text)?.[1]
  if (customer && customerValue) f.customerNumber = { value: customerValue, sure: 0.85, from, place: placeOf(l, customer.cell, customerValue) }

  reading.messages.push(...legalNotes(reading, reasonFor(l)))
  return { reading, text: l.text }
}

/** Missing legal fields as far as text can tell; a scan may simply have been read badly. */
function legalNotes({ kind, fields: f, credit, taxes }: Reading, reason: string | null): Reading['messages'] {
  if (kind !== 'invoice_in') return []
  const notes: Reading['messages'] = []
  const missing = (text: string, law: string) => void notes.push({ level: 'warning', text, law })
  const small = (f.gross?.value ?? 0) <= 25_000
  if (!f.number) missing('Keine Rechnungsnummer gefunden.', '§ 14 Abs. 4 Nr. 4 UStG')
  if (!f.vatId && !f.taxNumber && f.partner?.from !== 'master' && !small) missing('Keine Steuernummer oder USt-IdNr. des Ausstellers gefunden.', '§ 14 Abs. 4 Nr. 2 UStG')
  if (!f.serviceDate && !small && !credit) missing('Kein Leistungsdatum gefunden.', '§ 14 Abs. 4 Nr. 6 UStG')
  if (!f.buyer && !small) missing('Der Mandant steht nicht als Empfänger auf der Rechnung.', '§ 14 Abs. 4 Nr. 1 UStG')
  if (taxes.every((t) => t.tax === 0) && !reason) missing('Keine Umsatzsteuer und kein Hinweis auf eine Befreiung gefunden.', '§ 14 Abs. 4 Nr. 8 UStG')
  return notes
}
