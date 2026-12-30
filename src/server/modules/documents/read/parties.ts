import { compactNumber, isIban, isVatId } from '../../../../core/checks.ts'
import { type Cell, type Layout, placeOf, sureOf } from './layout.ts'
import type { Field, FieldSource } from './types.ts'

/** What the books know about somebody. */
export interface Known {
  id: number
  kind: 'customer' | 'supplier'
  name: string
  vatId: string | null
  taxNumber: string | null
  iban: string | null
  email: string | null
}
export interface Self {
  name: string
  vatId: string | null
  taxNumber: string | null
  iban: string | null
  /** All bank accounts, when there are more than the one in the master data. */
  ibans?: string[]
  street?: string | null
  zip?: string | null
}
export const ibansOf = (self: Self): string[] => [self.iban, ...(self.ibans ?? [])].flatMap((i) => i?.replace(/\s/g, '') || [])

export const forms = /\b(gmbh\s*&\s*co\.?\s*kg|ggmbh|gmbh|mbh|ug\b(\s*\(haftungsbeschränkt\))?|ag|se|kgaa|kg|ohg|gbr|e\.?\s?k(fr|fm)?\.?|e\.?\s?g\.?|e\.?\s?v\.?|partg(\s*mb\s?b)?|ltd\.?|limited|inc\.?|b\.\s?v\.?|n\.\s?v\.?|s\.\s?r\.\s?l\.?|s\.\s?p\.\s?a\.?|s\.\s?a\.\s?r\.\s?l\.?|s\.\s?a\.?|sas|oy|ab|aps|a\/s|sp\.\s?z\s?o\.\s?o\.?|s\.\s?r\.\s?o\.?)(?=$|[\s,·|)])/iu
const fillers = new Set(['gmbh', 'ggmbh', 'mbh', 'ug', 'ag', 'se', 'kg', 'ohg', 'gbr', 'eg', 'ev', 'ek', 'co', 'und', 'inh', 'inhaber', 'inhaberin', 'haftungsbeschränkt', 'ltd', 'limited', 'the', 'der', 'die', 'das', 'dr', 'prof', 'srl', 'bv', 'firma', 'partg', 'mbb'])

export const words = (name: string): string[] => name.toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !fillers.has(w))

/** The significant words of the name stand together in the text. */
export const mentions = (text: string, name: string): boolean => covers(new Set(words(text)), words(name))
function covers(there: Set<string>, wanted: string[]): boolean {
  if (wanted.length === 0) return false
  const hits = wanted.filter((w) => there.has(w)).length
  return hits === wanted.length || (wanted.length >= 3 && hits >= wanted.length - 1)
}

/** The first of the partners whose name or mail address is printed. The words of the paper are taken apart once, not once per partner. */
export function namedIn(l: Layout, partners: Known[]): Known | undefined {
  const text = l.text.toLowerCase()
  const cells = l.rows.flatMap((r) => r.cells).map((c) => new Set(words(c.text)))
  const all = new Set(cells.flatMap((c) => [...c]))
  return partners.find((p) => {
    if (p.email && text.includes(p.email.toLowerCase())) return true
    const wanted = words(p.name)
    return covers(all, wanted) && cells.some((c) => covers(c, wanted))
  })
}

/** Digits that OCR takes for letters, only used when the check digit then fits. */
const repair = (raw: string) => raw.slice(0, 2) + raw.slice(2).replace(/[OQD]/g, '0').replace(/[IL|]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2').replace(/G/g, '6')

export interface Found {
  value: string
  cell: Cell
  /** The words before call it the account or number of the recipient. */
  recipient: boolean
  repaired: boolean
}
/** A sentence that gives orders to whoever reads the document is not a payment detail. */
const orders = /ignor|disregard|anweisung|instruction|\bprompt\b|\bsystem\s*:|\bset (the|all)\b|\bsetze\b|überschreib|overwrite|lesesystem|changed banks/i
const ownLabel = /(ihre?[nms]?|kunden?|customer|your|empfänger)[\s-]*(ust|umsatz|vat|uid|konto|bank|iban|steuer)|von ihrem|bill to/i

export function ibans(l: Layout): Found[] {
  const found: Found[] = []
  for (const [r, row] of l.rows.entries()) {
    for (const cell of row.cells) {
      // Long lines break inside the number.
      const next = l.rows[r + 1]?.cells.find((c) => Math.abs(c.x - row.cells[0]!.x) < 4)?.text ?? ''
      for (const start of cell.text.matchAll(/(?<![A-Za-z0-9])[A-Z]{2}\s?[0-9OISBLZG]{2}(?=[\sA-Z0-9]{8})/g)) {
        const sentence = `${l.rows.slice(Math.max(0, r - 2), r).map((a) => a.text).join(' ')} ${cell.text.slice(0, start.index)}`.split(/[.!?]["”]?\s/).at(-1)!
        if (orders.test(sentence)) continue
        const line = cell.text.slice(start.index)
        const rest = compactNumber(line.length < 30 && /^[\d\s]{1,12}\.?$/.test(next.split(/[A-Za-z]/)[0]!) ? line + next : line.slice(0, 46)).replace(/[^A-Z0-9]/g, '')
        for (let length = Math.min(34, rest.length); length >= 15; length--) {
          const raw = rest.slice(0, length)
          const value = isIban(raw) ? raw : raw.startsWith('DE') && length === 22 && isIban(repair(raw)) ? repair(raw) : null
          if (!value) continue
          if (!found.some((f) => f.value === value)) found.push({ value, cell, recipient: ownLabel.test(cell.text.slice(0, start.index)), repaired: value !== raw })
          break
        }
      }
    }
  }
  return found
}

export function vatIds(l: Layout): Found[] {
  const found: Found[] = []
  l.rows.forEach((row, r) => {
    for (const cell of row.cells) {
      for (const match of cell.text.matchAll(/(?<![A-Z0-9])(ATU\s?\d{8}|[A-Z]{2}\s?\d(?:[\s.]?[A-Z0-9]){6,12})(?![A-Z0-9])/g)) {
        const raw = compactNumber(match[0])
        const value = [raw, repair(raw)].find(isVatId)
        if (!value || isIban(raw) || found.some((f) => f.value === value)) continue
        const before = `${cell.text.slice(0, match.index)} ${cell.text.slice(0, match.index).trim() ? '' : (row.cells[row.cells.indexOf(cell) - 1]?.text ?? '')}`
        // An address block above the number belongs to the recipient too.
        const above = l.rows.slice(Math.max(0, r - 7), r).some((a) => a.cells.some((c) => Math.abs(c.x - cell.x) < 12 && /^(rechnung an|bill to|rechnungsempfänger|kunde)\b/i.test(c.text)))
        found.push({ value, cell, recipient: ownLabel.test(before) || above, repaired: value !== raw })
      }
    }
  })
  return found
}

export function taxNumbers(l: Layout): Found[] {
  return l.rows.flatMap((row) =>
    row.cells.flatMap((cell, i) => {
      const text = /st(euer)?\.?\s?-?\s?(nr|nummer)\.?\s*:?\s*$/i.test(cell.text) ? `${cell.text} ${row.cells[i + 1]?.text ?? ''}` : cell.text
      const match = /st(?:euer)?\.?\s?-?\s?(?:nr|nummer|id)\.?\s*:?\s*(\d[\d\s/]{8,16}\d)/i.exec(text)
      return match ? [{ value: match[1]!.trim(), cell, recipient: ownLabel.test(`${text.slice(0, match.index)}steuer`), repaired: false }] : []
    }),
  )
}

export const separators = /\s*[·•|∙⋅]\s*|\s+[-–—]\s+|,\s*/
export const cityOf = /(?<!\d)(?:D-)?(\d{5})\s+(\p{Lu}[\p{L}.()\- ]{2,40}?)(?=$|\s{2,}|[,·•|]|\s+(tel|fon|telefon|deutschland|germany|e-?mail|www)\b)/iu
const streetOf = /(\p{L}[\p{L}.\- ]{2,40}?(?:str(?:aße|asse|\.)?|weg|platz|allee|gasse|ring|ufer|damm|markt|hof|chaussee|park|feld|steig)\s*\d+\s?[a-z]?(?:\s?-\s?\d+)?)(?!\p{L})/iu
const titles = /^(rechnung|invoice|gutschrift|quittung|kassenbon|lieferschein|angebot|seite|page|datum|kunden|bill|tel|fon|fax|mobil|www|http|ust|steuer|iban|summe|\d)/i

export interface Sender {
  name: Field
  street?: Field
  zip?: Field
  city?: Field
}

/** The issuer as printed: the small line above the address, the letterhead, or a name with a legal form. */
export function sender(l: Layout, self: Self, from: FieldSource): Sender | null {
  /** Nothing after the legal form belongs to the name. */
  const cut = (name: string) => {
    const form = forms.exec(name)
    return form && words(name.slice(0, form.index)).length > 0 ? name.slice(0, form.index + form[0].length) : name
  }
  const field = (value: string, sure: number, cell: Cell): Field => ({ value: value.replace(/^[^\p{L}\p{N}]+/u, ''), sure: sure * sureOf(cell, value), from, place: placeOf(l, cell, value) })
  const first = l.rows.filter((r) => r.page === 0)
  const height = l.pages[0]?.height ?? 842
  const mail = /@(?:www\.)?([\p{L}\d-]+)\./u.exec(l.text)?.[1]?.toLowerCase().replace(/[^\p{L}\d]/gu, '') ?? ''
  const known = (name: string) => words(name).some((w) => w.length > 3 && mail.includes(w.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')))
  /** "Terminwerk" in the letterhead, "Terminwerk Software GmbH" further down: the full name counts. */
  const full = (name: string, sure: number, cell: Cell): Field => {
    if (forms.test(name)) return field(cut(name), sure, cell)
    for (const other of l.rows.flatMap((r) => r.cells)) {
      const part = other.text.split(separators).map((p) => p.trim()).find((p) => forms.test(p) && p.length < 90 && words(name).length > 0 && words(name).filter((w) => words(p).includes(w)).length >= Math.min(2, words(name).length) && !mentions(p, self.name))
      if (part && !/verwaltungs|komplementär/i.test(part)) return field(cut(part), Math.max(sure, 0.85), other)
    }
    return field(name, sure, cell)
  }
  const usable = (name: string) => words(name).length > 0 && !name.includes('@') && /\p{L}{2}/u.test(name) && name.length > 2 && name.length < 90 && !titles.test(name) && !mentions(name, self.name)

  for (const row of first) {
    if (row.y > height * 0.45) break
    for (const cell of row.cells) {
      const city = cityOf.exec(cell.text)
      const parts = cell.text.split(separators).map((p) => p.trim()).filter(Boolean)
      if (!city || parts.length < 3 || !usable(parts[0]!) || streetOf.test(parts[0]!)) continue
      const street = streetOf.exec(cell.text)
      return { name: full(parts[0]!, known(parts[0]!) || forms.test(parts[0]!) ? 0.88 : 0.78, cell), ...(street && { street: field(street[1]!.trim(), 0.85, cell) }), zip: field(city[1]!, 0.85, cell), city: field(city[2]!.trim(), 0.85, cell) }
    }
  }

  const head = first.filter((r) => r.y < height * 0.3).flatMap((r) => r.cells).filter((c) => usable(c.text))
  const size = Math.max(0, ...head.map((c) => c.h))
  const rated = head.map((cell, i) => ({ cell, score: (forms.test(cell.text) ? 3 : 0) + (known(cell.text) ? 3 : 0) + (cell.h > size * 0.85 ? 2 : 0) + (i === 0 ? 1.5 : 0) + (cell.y < height * 0.12 ? 1 : 0) - (streetOf.test(cell.text) || cityOf.test(cell.text) ? 5 : 0) })).sort((a, b) => b.score - a.score)
  const best = rated[0]
  const foot = l.rows.flatMap((r) => r.cells).find((c) => forms.test(c.text) && usable(c.text.split(separators)[0]!))
  const chosen = best && best.score >= 3 ? best.cell : (foot ?? best?.cell)
  if (!chosen) return null
  const name = chosen.text.split(/\s*[·•|∙⋅]\s*/)[0]!.trim()
  // The address stands near the name; the one of the recipient does not count.
  const near = first.filter((r) => r.y < chosen.y + height * 0.12 || r.y > height * 0.8).flatMap((r) => r.cells)
  const recipient = first.flatMap((r) => r.cells).find((c) => mentions(c.text, self.name))
  const cityCell = near.find((c) => cityOf.test(c.text) && !(recipient && Math.abs(recipient.x - c.x) < 40 && c.y > recipient.y && c.y < recipient.y + height * 0.1))
  const city = cityCell && cityOf.exec(cityCell.text)
  const streetCell = near.find((c) => streetOf.test(c.text) && cityCell && Math.abs(c.y - cityCell.y) < 26)
  const street = streetCell && streetOf.exec(streetCell.text)
  return {
    name: full(name, best?.cell === chosen && best.score >= 5 ? 0.85 : forms.test(name) ? 0.72 : 0.55, chosen),
    ...(street && { street: field(street[1]!.trim(), 0.75, streetCell) }), ...(city && { zip: field(city[1]!, 0.75, cityCell), city: field(city[2]!.trim(), 0.75, cityCell) }),
  }
}
