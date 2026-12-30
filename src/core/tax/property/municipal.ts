import type { State } from '../est.ts'
import type { Kind } from './types.ts'

/** Rates of a municipality in hundredths of a percent; null where a list says nothing. */
export interface MunicipalRate {
  /** Amtlicher Gemeindeschlüssel, 8 digits */
  ags: string
  name: string
  a: number | null
  b: number | null
  /** Own rates for homes and for everything else, as state law allows since 2025. */
  homes: number | null
  other: number | null
  /** Building land, § 25 Abs. 5 GrStG */
  c: number | null
  trade: number | null
}
type Column = Exclude<keyof MunicipalRate, 'ags' | 'name'>
export const stateKeys: Record<State, string> = { SH: '01', HH: '02', NI: '03', HB: '04', NW: '05', HE: '06', RP: '07', BW: '08', BY: '09', SL: '10', BE: '11', BB: '12', MV: '13', SN: '14', ST: '15', TH: '16' }

/** Finds the column in the joined headings above it. Amounts of tax stand beside the rates in many lists. */
function columnOf(heading: string, marked: boolean): Column | null {
  const h = heading.toLowerCase().replace(/\s+/g, ' ')
  if (marked ? !/hebes(a|ä)tz/.test(h) : /aufkommen|betrag|betr(a|ä)ge|kraft/.test(h)) return null
  if (/gewerbest/.test(h)) return 'trade'
  if (/grundsteuer\s*a\b/.test(h)) return 'a'
  if (/grundsteuer\s*c\b/.test(h)) return 'c'
  if (!/grundsteuer\s*b\b/.test(h)) return null
  return /nicht-?\s?wohn/.test(h) ? 'other' : /wohn/.test(h) ? 'homes' : 'b'
}
const columnNames: Record<Column, string> = { a: 'Grundsteuer A', b: 'Grundsteuer B', homes: 'Grundsteuer B für Wohngrundstücke', other: 'Grundsteuer B für andere Grundstücke', c: 'Grundsteuer C', trade: 'Gewerbesteuer' }
/** A number as lists write it: "1.290" are thousands, "655.5" is a decimal. */
const numberOf = (cell = ''): number | null => {
  const text = cell.replace(/[\s%]/g, '')
  const n = Number((/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(text) ? text.replaceAll('.', '') : text).replace(',', '.'))
  return text && n >= 0 ? n : null
}
/** In 2024 the rates went from 68 % to 2100 %; no tax at all exists as well. */
const plausible = (percent: number) => percent === 0 || (percent >= 10 && percent <= 5_000)

/** The key in a cell; Excel drops the zero in front of the states 01 to 09. */
function keyOf(cell = ''): string | null {
  const text = cell.trim()
  const key = /^(\d|\d{4}|\d{7}|\d{11})$/.test(text) ? `0${text}` : text
  return /^(\d{5}|\d{8}|\d{12}|02|11)$/.test(key) ? key : null
}

/** Reads a list of the federal or a state statistics office: headings in one or more lines, one line for each municipality. `doubts` names rates nobody has; they are left out. */
export function readMunicipalRates(rows: string[][]): { year: number | null; rates: MunicipalRate[]; doubts: string[] } {
  // Amounts can have as many digits as a key, so the column with the most keys counts.
  const counts: number[] = []
  for (const r of rows) r.forEach((c, i) => { if (c.trim().length > 4 && keyOf(c)) counts[i] = (counts[i] ?? 0) + 1 })
  const at = counts.indexOf(Math.max(...counts.filter(Boolean)))
  const first = rows.findIndex((r) => keyOf(r[at]) && r.some((c, i) => i !== at && numberOf(c) !== null))
  if (at < 0 || first < 0) throw new Error('In der Datei steht keine Spalte mit dem Gemeindeschlüssel (AGS).')
  // A heading over several columns stands only in the first of them.
  const heads: string[] = []
  for (const r of rows.slice(Math.max(0, first - 20), first)) {
    let last = ''
    r.forEach((c, i) => {
      const head = c.trim().slice(0, 200) || (i > at + 1 ? last : '')
      if (c.trim()) last = head
      heads[i] = [heads[i], head].filter(Boolean).join(' ')
    })
  }
  const marked = heads.some((h) => /hebes(a|ä)tz/i.test(h) && /steuer/i.test(h))
  const columns = heads.flatMap((h, n) => { const c = columnOf(h, marked); return c ? [[c, n] as const] : [] })
  if (!columns.length) throw new Error('In der Datei steht keine Spalte mit Hebesätzen der Grundsteuer oder Gewerbesteuer.')
  const nameAt = rows[first]!.findIndex((c, i) => i !== at && /\p{L}{2}/u.test(c))
  const lines = rows.slice(first).filter((r) => keyOf(r[at]))
  const keys = lines.map((r) => keyOf(r[at])!)
  const longer = new Set(keys.filter((k) => k.length > 5).map((k) => k.slice(0, 5)))
  const short = new Set(keys.filter((k) => k.length > 2).map((k) => k.slice(0, 2)))
  const rates = new Map<string, MunicipalRate>()
  const doubts: string[] = []
  lines.forEach((r, i) => {
    const key = keys[i]!
    // A district has its municipalities below it, a city without districts stands alone.
    if ((key.length === 5 && longer.has(key)) || (key.length === 2 && short.has(key))) return
    const ags = key.length === 12 ? key.slice(0, 5) + key.slice(9) : key.padEnd(8, '0')
    const found: MunicipalRate = { ags, name: (r[nameAt] ?? '').replace(/\s+/g, ' ').trim().slice(0, 120), a: null, b: null, homes: null, other: null, c: null, trade: null }
    for (const [c, n] of columns) {
      if (n >= r.length) break
      const percent = numberOf(r[n])
      if (percent === null) continue
      if (plausible(percent)) found[c] = Math.round(percent * 100)
      else doubts.push(`${found.name || ags}: ${columnNames[c]} ${percent.toLocaleString('de-DE')} %`)
    }
    if (Object.values(found).some((v) => typeof v === 'number')) rates.set(ags, found)
  })
  const years = new Set(rows.slice(0, first).flat().flatMap((c) => c.match(/\b20\d\d\b/g) ?? []))
  return { year: years.size === 1 ? Number([...years][0]) : null, rates: [...rates.values()], doubts }
}

/** Rate for a kind of property. Vacant land goes with what is not a home; Grundsteuer C needs a decision of the municipality and is only shown. */
export function propertyRate(r: Pick<MunicipalRate, 'a' | 'b' | 'homes' | 'other'>, kind: Kind): number | null {
  if (kind === 'farm') return r.a
  return (['single', 'double', 'rental', 'flat'].includes(kind) ? r.homes : r.other) ?? r.b
}

const plain = (name: string) => name.toLocaleLowerCase('de').replace(/\s+/g, ' ').trim()
/** How well a name fits what was typed: "Essen, Stadt" is Essen. Null for no match. */
export function fit(name: string, place: string): number | null {
  const [full, wanted] = [plain(name), plain(place)]
  if (!wanted) return null
  if (full === wanted || full.split(',')[0]!.trim() === wanted) return 0
  return full.startsWith(wanted) ? 1 : full.includes(wanted) ? 2 : null
}
