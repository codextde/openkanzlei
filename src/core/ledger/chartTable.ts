import { chartVatCode, isVatCode, type VatCode, vatRules } from '../vat/codes.ts'
import { matcher } from './chartMatch.ts'
import { taxKeys } from './taxkeys.ts'
import type { Account, AccountKind } from './types.ts'

export const kindNames = {
  asset: 'Aktiva', liability: 'Verbindlichkeit', equity: 'Eigenkapital', revenue: 'Ertrag', expense: 'Aufwand', tax_in: 'Vorsteuer', tax_out: 'Umsatzsteuer', carry: 'Vortrag', stat: 'Statistik',
} as const satisfies Partial<Record<AccountKind, string>>
export type LedgerKind = keyof typeof kindNames

/** What an account of a chart differs in from the standard account it works like. */
export type ChartProps = Partial<Pick<Account, 'hgb' | 'hgbAlt' | 'bwa' | 'eur' | 'bank' | 'cash' | 'openItem' | 'asset'>> & { kind?: LedgerKind; auto?: VatCode | null }
export interface ChartLine {
  nr: string
  name: string
  like: string | null
  main: boolean
  /** `like` was found by name and wants a look. */
  guess: boolean
  props: ChartProps
}

export const chartColumns = ['Konto', 'Bezeichnung', 'Wie Konto', 'Steuer', 'Art', 'Bilanz und GuV', 'BWA', 'EÜR', 'Bank', 'Kasse', 'Hauptkonto'] as const
const headings: [keyof typeof none, RegExp][] = [
  ['like', /^(arbeitet )?wie|^(vorlage|standardkonto|entspricht)|^skr ?0?[34]/], ['main', /^haupt/], ['nr', /^(sach)?(konto|kontonummer|kto|kontonr|nummer|nr)\.?( ?nr\.?| ?nummer)?$/],
  ['name', /bezeichnung|beschriftung|^(konto)?name$|^text$/], ['auto', /steuer|^ust|automatik/], ['kind', /^(konten)?(art|typ)$/], ['hgb', /bilanz|guv|position/], ['bwa', /^bwa/], ['eur', /^(eür|euer|anlage e)/], ['bank', /^bank/], ['cash', /^kasse/],
]
const none = { nr: -1, name: -1, like: -1, auto: -1, kind: -1, hgb: -1, bwa: -1, eur: -1, bank: -1, cash: -1, main: -1 }

function layout(rows: string[][]): { at: typeof none; from: number } | null {
  for (const [index, row] of rows.slice(0, 15).entries()) {
    const at = { ...none }
    for (const [i, cell] of row.entries()) {
      const text = cell.trim().toLowerCase()
      const hit = headings.find(([key, pattern]) => at[key] < 0 && pattern.test(text))
      if (hit) at[hit[0]] = i
    }
    if (at.nr >= 0 && at.name >= 0) return { at, from: index + 1 }
  }
  const bare = rows.findIndex((r) => /^\d{3,8}$/.test(r[0]?.trim() ?? '') && /\p{L}/u.test(r[1] ?? ''))
  return bare < 0 ? null : { at: { ...none, nr: 0, name: 1 }, from: bare }
}

const yes = (text: string) => /^(ja|j|x|1|wahr|true)$/i.test(text)
const keyOf = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim()

/** Tax as people write it: a code, a booking key, its name, or "19 %", which means input tax on expenses. */
function readTax(text: string, kind: AccountKind | undefined): VatCode | null | undefined {
  const plain = keyOf(text)
  if (/^(ohne|keine?|-|0|nein)$/.test(plain)) return null
  if (isVatCode(text.toUpperCase())) return text.toUpperCase() as VatCode
  const named = Object.values(vatRules).find((r) => keyOf(r.label) === plain)?.code ?? taxKeys.find((k) => k.key === plain.replace(/^0+/, ''))?.code
  if (named) return named
  const rate = /^(ust|umsatzsteuer|vst|vorsteuer)?\.?\s*(19|16|7|5)\s*%?$/.exec(plain)
  if (!rate) return undefined
  const input = rate[1] ? rate[1].startsWith('v') : kind !== 'revenue'
  return chartVatCode(`${input ? 'VST' : 'UST'}${rate[2]}`, undefined)
}

export interface Places {
  hgb: ReadonlySet<string>
  bwa: ReadonlySet<string>
  eur: ReadonlySet<string>
}

/**
 * Reads a chart of accounts from a table with headings. Accounts without a pattern get the standard account with the
 * most similar name as a proposal; what stays open is for the person to say.
 */
export function readChart(rows: string[][], base: Account[], places: Places): { length: number; lines: ChartLine[]; problems: string[] } | null {
  const frame = layout(rows)
  if (!frame) return null
  const { at } = frame
  const cell = (row: string[], key: keyof typeof none) => (at[key] < 0 ? '' : (row[at[key]] ?? '').trim())
  const raw = rows.slice(frame.from).map((row, i) => ({ row, line: frame.from + i + 1, nr: cell(row, 'nr').replace(/\.0+$/, '').replace(/\s/g, '') })).filter((r) => /^\d{1,9}$/.test(r.nr))
  if (raw.length === 0) return null
  // The usual length wins: longer numbers are customers and suppliers, shorter ones lost their zeros in Excel.
  const lengths = new Map<number, number>()
  for (const { nr } of raw) lengths.set(nr.length, (lengths.get(nr.length) ?? 0) + 1)
  const length = Math.min(8, Math.max(4, [...lengths].reduce((a, b) => (b[1] > a[1] || (b[1] === a[1] && b[0] > a[0]) ? b : a))[0]))

  const standard = new Map(base.map((a) => [a.nr, a]))
  const match = matcher(base)
  const problems: string[] = []
  const lines = new Map<string, ChartLine>()
  let people = 0
  for (const { row, line, nr: written } of raw) {
    if (written.length > length) {
      people++
      continue
    }
    const nr = written.padStart(length, '0')
    const name = cell(row, 'name').slice(0, 200)
    const say = (text: string) => void problems.push(`Zeile ${line}, Konto ${nr}: ${text}`)
    if (name.length < 2) {
      say('Die Bezeichnung fehlt.')
      continue
    }
    if (lines.has(nr)) {
      say('Die Nummer kommt zweimal vor, es zählt die erste Zeile.')
      continue
    }
    const props: ChartProps = {}
    const kindText = keyOf(cell(row, 'kind'))
    const kind = (Object.keys(kindNames) as LedgerKind[]).find((k) => keyOf(kindNames[k]) === kindText || k === kindText)
    if (kindText && !kind) say(`Die Art „${cell(row, 'kind')}“ ist unbekannt.`)
    let like: string | null = cell(row, 'like').replace(/\.0+$/, '').replace(/\D/g, '').padStart(4, '0')
    if (like === '0000') like = null
    if (like && !standard.has(like)) (say(`Das Standardkonto ${like} gibt es nicht.`), (like = null))
    const found = like || kind ? null : match(nr, name)
    like ??= found?.nr ?? null
    const pattern = like ? standard.get(like) : undefined
    if (kind && kind !== pattern?.kind) props.kind = kind
    const taxText = cell(row, 'auto')
    if (taxText) {
      const auto = readTax(taxText, kind ?? pattern?.kind)
      if (auto === undefined) say(`Die Steuer „${taxText}“ ist unbekannt.`)
      else if ((auto ?? undefined) !== pattern?.auto) props.auto = auto
    }
    for (const field of ['hgb', 'bwa', 'eur'] as const) {
      const value = cell(row, field)
      if (value && !places[field].has(value)) say(`Die Position „${value}“ gibt es nicht.`)
      else if (value && value !== pattern?.[field]) props[field] = value
    }
    for (const field of ['bank', 'cash'] as const) {
      const value = cell(row, field)
      if (value && yes(value) !== Boolean(pattern?.[field])) props[field] = yes(value)
    }
    lines.set(nr, { nr, name, like, main: yes(cell(row, 'main')), guess: Boolean(found && !found.sure), props })
  }
  if (people) problems.push(`${people === 1 ? 'Ein Konto hat' : `${people} Konten haben`} mehr als ${length} Stellen, also Debitoren oder Kreditoren. Diese kommen über Adressen.`)
  return { length, lines: [...lines.values()], problems }
}

/** The same table for Excel, to edit it there and read it again. */
export function chartRows(lines: ChartLine[], base: ReadonlyMap<string, Account>): string[][] {
  return lines.map(({ nr, name, like, main, props }) => {
    const a = { ...(like ? base.get(like) : undefined), ...props }
    const flag = (value: boolean | undefined) => (value ? 'ja' : '')
    return [nr, name, like ?? '', a.auto ? vatRules[a.auto].label : props.auto === null ? 'ohne' : '', a.kind ? (kindNames[a.kind as LedgerKind] ?? '') : '', a.hgb ?? '', a.bwa ?? '', a.eur ?? '', flag(a.bank), flag(a.cash), flag(main)]
  })
}
