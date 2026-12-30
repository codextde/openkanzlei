import type { Cell, Layout, Row } from './layout.ts'
import { cityOf, forms, type Found, ibansOf, type Known, mentions, namedIn, type Self, separators, words } from './parties.ts'

/** Somebody named on the paper, with or without an address. */
interface Party {
  own: boolean
  /** What the paper calls them, when it says so. */
  role: 'to' | 'from' | null
  /** The whole address stands on one line. */
  line: boolean
  x: number
  top: number
  bottom: number
  h: number
}
export interface Numbers {
  ibans: Found[]
  vatIds: Found[]
  taxNumbers: Found[]
}

const toLabel = /^(rechnung(s(empfänger|anschrift|adresse)|\s+an)|(bill(ed)?|sold|invoiced?) to|kund(e|in)|käufer(in)?|gast|auftraggeber(in)?|besteller(in)?|(leistungs)?empfänger(in)?|customer|buyer|firma(?=\s*(:|$)))(?![\p{L}-])(?!\s*(nr|nummer|no|id)\b)\s*:?\s*/iu
const fromLabel = /^(verkäufer|verkauft (von|durch)|seller|sold by|aussteller|rechnungssteller|leistungserbringer|auftragnehmer|absender|zahlungsempfänger|from)(?![\p{L}-])\s*:?\s*/iu
/** Goods go there, that says nothing about who pays. */
const placeLabel = /^((liefer|versand)(anschrift|adresse|ung an)|ship(ped)? to|deliver(y address|ed to)|leistungsort|baustelle|bauvorhaben|einsatzort|abholort)/i
const tillWords = /quittung|kassenbon|kassenbeleg|\bbon\b|rückgeld|tse[- ]|zapfs|säule\s*\d|terminal-?\s?id|trace-?\s?nr|bediener|tisch \d/i
const debit = /abbuch|abgebucht|einzug|eingezogen|lastschrift|belastet|zu lasten/i
const banks = /bank|sparkasse|\bkasse\b/i
const houseOf = /\p{L}{2}.*\s\d{1,4}\s?[a-z]?(\s?-\s?\d+)?$|^postfach/iu
const digits = (text: string | null) => (text ?? '').replace(/\D/g, '')
/** "99/815/08154" and "2899081508154" are the same number: only the part for the tax office is written differently. */
export const sameTax = (a: string, b: string | null): boolean => digits(a).length >= 10 && digits(a).slice(-8) === digits(b).slice(-8)
const plain = (text: string) => text.toLowerCase().replace(/str(aße|asse|\.)/g, 'str').replace(/[^\p{L}\d]/gu, '')

/** The name of the client and nobody else's: "Weber Bau GmbH" is not "Weber GmbH". */
function names(text: string, self: Self): boolean {
  if (!mentions(text, self.name)) return false
  const wanted = new Set(words(self.name))
  const bare = text.replace(toLabel, '').replace(fromLabel, '')
  return [bare, ...bare.split(separators)].some((part) => {
    const form = forms.exec(part)
    const more = words((form ? part.slice(0, form.index) : part).replace(/^.*:/, '')).some((w) => !wanted.has(w))
    // One word alone may be anybody's: "Elektro Weber".
    return mentions(part, self.name) && (!more || (!form && wanted.size > 1))
  })
}
const column = (a: Cell, b: Cell) => Math.abs(a.x - b.x) < 12 || Math.abs(a.x + a.w / 2 - b.x - b.w / 2) < 8

/** The lines of an address, from the town up to the name. */
function blockOf(rows: Row[], r: number, town: Cell): Cell[] {
  const block = [town]
  for (let i = r - 1; i >= 0 && block.length < 7; i--) {
    if (block[0]!.y - rows[i]!.y - rows[i]!.h > 1.2 * town.h) break
    const next = rows[i]!.cells.find((c) => column(c, town))
    if (!next) continue
    if (cityOf.test(next.text)) break
    block.unshift(next)
    if (toLabel.test(next.text) || placeLabel.test(next.text)) break
  }
  return block
}

/** Everybody the first page names, from top to bottom. */
function partiesOf(l: Layout, self: Self): Party[] {
  const rows = l.rows.filter((r) => r.page === 0)
  const found: Party[] = []
  const used = new Set<Cell>()
  const add = (from: number, cells: Cell[], own: boolean, line: boolean) => {
    const first = cells[0]!
    for (const c of cells) used.add(c)
    let r = from
    while (!rows[r]!.cells.includes(first)) r--
    // The label stands in front of the name, left of it or on the line above.
    const above = rows[r - 1]?.cells.find((c) => c.text.length < 40 && column(c, first) && first.y - c.y - c.h < 1.6 * first.h)
    const labels = [first.text, rows[r]!.cells[rows[r]!.cells.indexOf(first) - 1]?.text ?? '', above?.text ?? '']
    if (labels.some((t) => placeLabel.test(t))) return
    const last = cells.at(-1)!
    found.push({ own, line, role: labels.some((t) => toLabel.test(t)) ? 'to' : labels.some((t) => fromLabel.test(t)) ? 'from' : null, x: first.x, top: first.y, bottom: last.y + last.h, h: first.h })
  }
  rows.forEach((row, r) => {
    for (const town of row.cells.filter((c) => cityOf.test(c.text))) {
      const parts = town.text.split(separators).map((p) => p.trim()).filter(Boolean)
      const line = parts.length >= 3
      const block = line ? [town] : blockOf(rows, r, town)
      if (![...parts, ...block.map((c) => c.text)].some((t) => houseOf.test(t))) continue
      const text = block.map((c) => c.text)
      const named = text.some((t) => names(t, self)) || names(text.slice(0, 2).join(' '), self)
      const here = plain(text.join(' '))
      const home = Boolean(self.zip && self.street) && here.includes(self.zip!) && here.includes(plain(self.street!)) && !text.some((t) => forms.test(t))
      add(r, block, named || home, line)
    }
  })
  rows.forEach((row, r) => {
    for (const cell of row.cells) {
      if (used.has(cell) || cell.text.length > 90) continue
      const own = names(cell.text, self)
      if (own || (forms.test(cell.text) && !banks.test(cell.text) && words(cell.text).length > 0)) add(r, [cell], own, false)
    }
  })
  return found.sort((a, b) => a.top - b.top || a.x - b.x)
}

/** Whose paper it is by the place of the names. */
function byPlace(l: Layout, parties: Party[], till: boolean): number {
  const { width, height } = l.pages[0]!
  const free = parties.filter((p) => !p.role)
  const head = free.filter((p) => till || p.top < height * 0.45)
  const foot = till ? undefined : free.find((p) => p.top > height * 0.8)
  const points = foot ? (foot.own ? 2 : -2) : 0

  // The small line above the window names the sender, the block below it the recipient.
  const beneath = (p: Party) => l.rows.filter((r) => r.page === 0 && r.y >= p.bottom - 1 && r.y < p.bottom + 70).flatMap((r) => r.cells).filter((c) => Math.abs(c.x - p.x) < 15)
  const line = till ? undefined : head.find((p) => p.line && (head.some((q) => q !== p && !q.line && q.own !== p.own && q.top >= p.bottom - 1 && q.top - p.bottom < 40 && Math.abs(q.x - p.x) < 15) || (p.own && beneath(p).some((c) => /^([A-Z]{1,3}[- ])?\d{4,5}\s?([A-Z]{2}\s)?\s*\p{Lu}/u.test(c.text)))))
  if (line) return points + (line.own ? 3 : -3)

  const [first] = head
  if (!first) return points
  const other = head.find((p) => p.own !== first.own)
  const inWindow = (p: Party) => !till && p.x < width * 0.3 && p.top > height * 0.12
  const beside = other && other.top < first.bottom - 1
  const left = beside && other.x < first.x ? other : first
  /** Bigger letters above, or on a till receipt anything at all: the name of a shop. */
  const above = l.rows.some((r) => r.page === 0 && r.y < first.top - 1 && r.cells.some((c) => /\p{L}{3}/u.test(c.text) && !toLabel.test(c.text) && (till || (c.h > first.h * 1.2 && !/rechnung|invoice|gutschrift/i.test(c.text)))))
  const recipient = inWindow(left) && (beside || !other || !inWindow(other)) ? left : !beside && other && inWindow(other) ? other : undefined
  if (recipient) return points + (recipient.own ? -2 : 2)
  if (beside || (above && first.own && other)) return points
  return points + (first.own && !above ? 2 : -2)
}

/** Adds up who wrote the paper: above zero the client, below zero somebody else. No single sign is enough to be sure of it when another one says the opposite. */
export function writtenByClient(l: Layout, self: Self, partners: Known[], numbers: Numbers, receipt: boolean): number {
  if (l.rows.length === 0) return 0
  const till = receipt || tillWords.test(l.text)
  const parties = partiesOf(l, self)
  let points = byPlace(l, parties, till) - (till ? 2 : 0)

  const has = (own: boolean, role: Party['role']) => parties.some((p) => p.own === own && p.role === role)
  const present = l.rows.some((r) => r.cells.some((c) => names(c.text, self)))
  if (has(true, 'to')) points -= 3
  if (has(true, 'from')) points += 3
  if (present && has(false, 'to') && !has(true, 'to')) points += 3
  if (has(false, 'from')) points -= 3

  // A number in an address says who that is, not who wrote the paper.
  const inAddress = (n: Found) => n.cell.page === 0 && parties.some((p) => Math.abs(p.x - n.cell.x) < 12 && p.bottom > p.top + 1.5 * p.h && n.cell.y >= p.bottom - 1 && n.cell.y - p.bottom < 2.5 * n.cell.h)
  const ibans = ibansOf(self)
  let mine = false
  const weigh = (list: Found[], known: boolean, isOwn: (n: Found) => boolean, theirs: (n: Found) => boolean, weight: number) => {
    const own = list.find(isOwn)
    const foreign = known ? list.find((n) => !isOwn(n)) : undefined
    if (own) {
      mine = true
      points += theirs(own) ? -2 : weight
    }
    if (foreign) points += theirs(foreign) ? 2 : -2
  }
  const debited = (n: Found) => l.rows.some((r) => r.page === n.cell.page && n.cell.y - r.y > -n.cell.h && n.cell.y - r.y < 2 * n.cell.h && debit.test(r.text))
  weigh(numbers.ibans, ibans.length > 0, (n) => ibans.includes(n.value), (n) => n.recipient || debited(n), 3)
  weigh(numbers.taxNumbers, digits(self.taxNumber).length >= 10, (n) => sameTax(n.value, self.taxNumber), (n) => n.recipient, 3)
  weigh(numbers.vatIds.filter((n) => !inAddress(n)), Boolean(self.vatId), (n) => n.value === self.vatId?.replace(/\s/g, ''), (n) => n.recipient, 2)
  // Whoever writes an invoice puts the own name on it.
  if (!present && !mine) points -= 2

  const customer = namedIn(l, partners.filter((p) => p.kind === 'customer'))
  const supplier = namedIn(l, partners.filter((p) => p.kind === 'supplier'))
  if (Boolean(customer) !== Boolean(supplier)) points += customer ? 1 : -1
  return points
}

/** Points that make it certain. */
export const clear = 2

/** The word "Gutschrift" has two meanings: an invoice is corrected, or the customer writes the invoice for a service of the supplier (§ 14 Abs. 2 UStG). null: it does not say. */
export function settlesService(text: string, title: string, taxNumbers: Found[]): boolean | null {
  if (!/^\s*gutschrift/im.test(title)) return false
  if (/gutschrift(s?verfahren|s?anzeige nach|\s+(im sinne|nach|gem(äß|\.)?)\s*(des\s*)?§\s*14)|§\s*14\s*abs(\.|atz)\s*2/i.test(text)) return true
  if (/korrektur|storno|retoure|rück(gabe|lieferung|sendung|nahme|erstattung|vergütung)|zurückge|erstattung|reklamation|mangel|minderung|bonus|nachlass|rabatt|überzahl|(zu|zur|auf|für|betr\S*|bezug|ursprungs|original)\W*(ihrer\s+|unserer\s+)?-?rechnung/i.test(text)) return false
  // Such an invoice has to name the tax number of the supplier, who gets it.
  return taxNumbers.some((n) => n.recipient) || null
}
