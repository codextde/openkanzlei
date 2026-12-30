import type { Positions } from '../costing/consolidation.ts'
import type { Cents } from '../money.ts'
import { byPrefix, placeOf, type StateProfile } from './state.ts'

export type LineSide = 'a' | 'p' | 'r'
/** One row of the group's balance sheet or income statement: the rows of the state, and the few only a group has. */
export interface GroupLine {
  /** Side and number, "a:1.2.1"; rows only a group has start with "x.". */
  key: string
  nr: string
  label: string
  side: LineSide
  level: number
  parent: string | null
  kind?: 'in' | 'out' | 'sum'
  /** Rows of a sum, "-r:17" is taken off. */
  of?: string[]
  /** Takes amounts itself. */
  open: boolean
}
export interface Layout {
  lines: GroupLine[]
  /** Row for each position of a company that keeps its books by the HGB. */
  homes: Record<string, string>
  equity: string
  /** Row for the result of the year inside the equity. */
  result: string
  minority: string
  deficit: string
  /** Last row of the income statement before it is shared out. */
  total: string
}

/** Where the positions of §§ 266, 275 HGB stand in the rows of a municipality; the first wording that a state has wins. */
const wordings: [LineSide, string, RegExp[]][] = [
  ['a', 'aktiva.A.I', [/Lizenz|Konzession/, /^Immateriell/, /Sonstiges immateriell/]],
  ['a', 'aktiva.A.I.3', [/Geschäfts- oder Firmenwert/]],
  ['a', 'aktiva.A.I.4', [/Anzahlungen auf immaterielle/, /Lizenz|Konzession/, /^Immateriell/]],
  ['a', 'aktiva.A.II.1', [/sonstige[nr]? Dienst/i, /^Bebaute Grundstücke/, /^Bauten einschließlich/, /Bebaute/, /Grundstücke/]],
  ['a', 'aktiva.A.II.2', [/Maschinen/]],
  ['a', 'aktiva.A.II.3', [/Betriebs- und Geschäftsausstattung/]],
  ['a', 'aktiva.A.II.4', [/Anlagen im Bau/]],
  ['a', 'aktiva.A.III.1', [/^Anteile an verbundenen/]],
  ['a', 'aktiva.A.III.2', [/^Ausleihungen an verbundene/, /^an verbundene Unternehmen/, /^Ausleihungen/, /Ausleihungen/]],
  ['a', 'aktiva.A.III.3', [/^(Sonstige )?Beteiligungen/, /^Anteile an sonstigen Beteiligungen/, /Beteiligung/]],
  ['a', 'aktiva.A.III.4', [/^Ausleihungen an Unternehmen, mit denen/, /^an (sonstige )?Beteiligungen/, /^Ausleihungen/, /Ausleihungen/]],
  ['a', 'aktiva.A.III.5', [/Wertpapiere des Anlage/, /^Wertpapiere$/, /Wertpapiere/]],
  ['a', 'aktiva.A.III.6', [/^Sonstige Ausleihungen/, /^Ausleihungen/, /Ausleihungen/]],
  ['a', 'aktiva.B.I.1', [/Roh-, Hilfs/, /^Vorräte/, /Vorratsvermögen/, /Vorräte/]],
  ['a', 'aktiva.B.I.2', [/unfertige/i, /^Vorräte/, /Waren$/, /Vorratsvermögen/, /Vorräte/]],
  ['a', 'aktiva.B.I.3', [/^Fertige/, /fertige/i, /^Vorräte/, /Waren$/, /Vorratsvermögen/, /Vorräte/]],
  ['a', 'aktiva.B.I.4', [/Anzahlungen auf Vorräte/, /^Geleistete Anzahlungen$/, /^Vorräte/, /Vorräte/]],
  ['a', 'aktiva.B.I.5', [/Roh-, Hilfs/, /^Vorräte/, /Vorratsvermögen/, /Vorräte/]],
  ['a', 'aktiva.B.II.1', [/^(Privatrechtliche )?Forderungen aus Lieferungen/, /^Privatrechtliche Forderungen/, /privaten und dem öffentlichen Bereich/, /Privatrecht/i, /Forderungen/]],
  ['a', 'aktiva.B.II.2', [/^Forderungen gegen verbundene/, /^gegenüber verbundenen/, /^Privatrechtliche Forderungen/, /Privatrecht/i, /Forderungen/]],
  ['a', 'aktiva.B.II.3', [/^Forderungen gegen Unternehmen, mit denen/, /^gegenüber sonstigen Beteiligungen/, /^Forderungen gegen verbundene/, /^Privatrechtliche Forderungen/, /Privatrecht/i, /Forderungen/]],
  ['a', 'aktiva.B.II', [/^Sonstige Vermögensgegenstände/, /sonstige Vermögensgegenstände/, /^Privatrechtliche Forderungen/, /Forderungen/]],
  ['a', 'aktiva.B.III', [/^Sonstige Wertpapiere des Umlauf/, /Wertpapiere des Umlauf/, /Wertpapiere/, /Vermögensgegenstände/]],
  ['a', 'aktiva.B.IV', [/^(Liquide|Flüssige) Mittel/, /^Kassenbestand/, /einlagen bei Banken/i]],
  ['a', 'aktiva.C', [/^Sonstige Rechnungsabgrenzung/, /Rechnungsabgrenzung/, /abgrenzung/i]],
  ['a', 'aktiva.D', [/latente Steuern/i]],
  ['a', 'aktiva', [/^Sonstige Vermögensgegenstände/, /sonstige Vermögensgegenstände/, /Forderungen/]],
  ['p', 'passiva.A', [/Allgemeine Rücklage/, /Allgemeine Kapitalrücklage/, /Basiskapital$/, /^Kapitalrücklage/, /^Netto-Position/, /^Reinvermögen/, /^Basis-Reinvermögen/, /Rücklage/]],
  ['p', 'passiva.SP', [/Sonstige[rn]? Sonderposten/, /^(für )?Sonstiges/, /Sonderposten/]],
  ['p', 'passiva.B.1', [/Pension/, /Sonstige Rückstellungen/, /Rückstellungen/]],
  ['p', 'passiva.B.2', [/^Steuerrückstellungen/, /^Sonstige Rückstellungen/, /^(Andere|Weitere) Rückstellungen/, /^Sonstige Verpflichtungen/, /Rückstellungen/]],
  ['p', 'passiva.B', [/^Sonstige Rückstellungen/, /^(Andere|Weitere) Rückstellungen/, /^Sonstige Verpflichtungen/, /Rückstellungen/]],
  ['p', 'passiva.C.1', [/Anleihen/, /^für Investitionen/, /Kredit/]],
  ['p', 'passiva.C.2', [/^von Kreditinstituten/, /gegenüber Kreditinstituten/, /Kredit.*Investition/, /^Verbindlichkeiten aus Kreditaufnahmen/, /Kredit/]],
  ['p', 'passiva.C.3', [/Erhaltene Anzahlungen( auf Bestellungen)?$/, /Empfangene Anzahlungen/, /onstige Verbindlichkeiten/, /Verbindlichkeiten/]],
  ['p', 'passiva.C.4', [/Lieferungen und Leistungen/, /onstige Verbindlichkeiten/]],
  ['p', 'passiva.C.6', [/gegenüber verbundenen/, /onstige Verbindlichkeiten/, /Verbindlichkeiten/]],
  ['p', 'passiva.C.7', [/mit denen ein Beteiligungsverhältnis/, /gegenüber sonstigen Beteiligungen/, /onstige Verbindlichkeiten/, /Verbindlichkeiten/]],
  ['p', 'passiva.D', [/Rechnungsabgrenzung/]],
  ['p', 'passiva.E', [/latente Steuern/i]],
  ['p', 'passiva', [/^(Andere s|S)onstige Verbindlichkeiten/, /onstige Verbindlichkeiten/, /Verbindlichkeiten/]],
  ['r', 'guv.1', [/^(Sonstige )?privatrechtliche (Leistungse|E)ntgelte/i, /Leistungsentgelte/, /Sonstige .*Erträge/]],
  ['r', 'guv.2', [/Bestandsveränderung/, /Sonstige .*Erträge/]],
  ['r', 'guv.3', [/Eigenleistung/, /Sonstige .*Erträge/]],
  ['r', 'guv.4', [/^Sonstige (ordentliche|laufende) Erträge/, /Sonstige .*Erträge/]],
  ['r', 'guv.5', [/Sach- und Dienstleistungen/]],
  ['r', 'guv.6', [/^Personal/]],
  ['r', 'guv.7', [/Abschreibungen/, /Sonstige .*Aufwendungen/]],
  ['r', 'guv.12', [/^Zins.*Aufwendungen/i, /Finanzaufwendungen/, /Abschreibungen/]],
  ['r', 'guv.13', [/^Zins.*Aufwendungen/i, /Finanzaufwendungen/]],
  ['r', 'guv.9', [/Finanzerträge|Zinserträge|Zinsen und ähnliche (Finanze|E)rträge/]],
  ['r', 'guv.10', [/Finanzerträge|Zinserträge|Zinsen und ähnliche (Finanze|E)rträge/]],
  ['r', 'guv.11', [/Finanzerträge|Zinserträge|Zinsen und ähnliche (Finanze|E)rträge/]],
  ['r', 'guv.16a', [/^Sonstige (ordentliche|laufende) Erträge/, /Sonstige .*Erträge/]],
  ['r', 'guv', [/^Sonstige (ordentliche|laufende) Aufwendungen/, /Sonstige .*Aufwendungen/]],
]

/** Kind of a row of the municipality, in positions of the HGB: this is how the cash flow statement and the equity know what a row is. */
const kinds: Record<'a' | 'p', [RegExp, string][]> = {
  a: [
    [/nicht durch Eigenkapital/i, 'passiva.A.IV'], [/latente Steuern/i, 'aktiva.D'], [/Sonderposten für geleistete|Erhaltung der gemeindlichen|Umstellungsaufwand/, 'aktiva.A.I.1'], [/abgrenzung|Disagio/i, 'aktiva.C'],
    [/Liquide Mittel|Flüssige Mittel|Kassenbestand|Bargeld|einlagen bei Banken/i, 'aktiva.B.IV'], [/Forderungen|sonstige Vermögensgegenstände|Durchlaufende/i, 'aktiva.B.II.4'],
    [/des Umlaufvermögens/, 'aktiva.B.III.2'], [/Ausleihungen|Wertpapiere|Sparkassenrechtlich|Versorgungsverband/, 'aktiva.A.III.6'], [/Anteile an verbundenen|Sondervermögen|Eigenbetrieb/, 'aktiva.A.III.1'],
    [/Beteiligung|Zweckverb/, 'aktiva.A.III.3'], [/Vorräte|Vorratsvermögen|Roh-, Hilfs|Erzeugnisse|in Entwicklung/, 'aktiva.B.I.1'], [/Immateriell|Konzession|Lizenz|Firmenwert/i, 'aktiva.A.I.1'],
  ],
  p: [
    [/Sonderposten/, 'passiva.SP'], [/latente Steuern/i, 'passiva.E'], [/Pension|Beihilfe/, 'passiva.B.1'], [/^Steuerrückstellungen/, 'passiva.B.2'], [/rückstellungen/i, 'passiva.B.3'],
    [/abgrenzung/i, 'passiva.D'], [/Lieferungen und Leistungen/, 'passiva.C.4'], [/Anleihen/, 'passiva.C.1'], [/kredit|geldschulden/i, 'passiva.C.2'],
  ],
}
/** Rows that hold money and shares: the engine of the group accounts looks for them under this very name. */
const bare = ['aktiva.B.IV', 'aktiva.A.III.1', 'aktiva.A.III.3']
const mark = '.k:'
export const tagged = (id: string, key: string): string => `${id}${mark}${key}`
/** Row an amount was booked in, when it comes from a municipality or was sent there by hand. */
export const rowOf = (id: string): string | null => (id.includes(mark) ? id.slice(id.indexOf(mark) + mark.length) : null)

const parentOf = (nr: string) => (nr.includes('.') ? nr.slice(0, nr.lastIndexOf('.')) : null)
const labels = (profile: StateProfile, side: 'a' | 'p', nr: string): string[] => {
  const list = side === 'a' ? profile.balance.assets : profile.balance.liabilities
  const path: string[] = []
  for (let n: string | null = nr; n; n = parentOf(n)) path.push(list.find((p) => p.id === n)?.label ?? '')
  return path
}
const within = (nr: string, top: string) => nr === top || nr.startsWith(`${top}.`)

/** Position of the HGB a row of the balance sheet counts as. */
export function kindOf(profile: StateProfile, side: 'a' | 'p', nr: string): string {
  const path = labels(profile, side, nr)
  for (const [test, id] of kinds[side]) if (path.some((label) => test.test(label))) return id
  if (side === 'a') return 'aktiva.A.II.1'
  if (!within(nr, profile.places.equity)) return 'passiva.C.8'
  return path.some((l) => /vortrag|fehlb|jahres|ergebnis(se)? aus vorjahren/i.test(l)) ? 'passiva.A.IV' : 'passiva.A.III'
}
/** Profits and dividends of companies the municipality holds. */
const fromShares = /Gewinnanteil|Erträge aus (den )?((anderen )?Beteiligungen|verbundenen Unternehmen)|Finanzerträge aus (verbundenen|Beteiligungen)/
const notDividends = /Ausleihung|Abgang|Zuschreibung|Veräußerung|Zins/

/** Rows of the income statement; some states keep the parts of a sum below the statement. */
const resultRows = ({ result, resultNotes }: StateProfile) => result.flatMap((r) => [...resultNotes.filter((n) => r.of?.some((nr) => nr.replace(/^-/, '') === n.nr)), r])

/** Position of an account of a municipality: the kind for the arithmetic, and its own row behind it. `amount` is debit minus credit. */
export function positionOf(profile: StateProfile, account: string, name: string, amount: Cents): string | null {
  const { balance, classes, rows, reclassNegative, accounts } = profile
  const isOne = (side: keyof StateProfile['classes']) => classes[side].some((s) => account.startsWith(s))
  if (isOne('income') || isOne('expense')) {
    const list = resultRows(profile)
    const row = list[placeOf(list, account)]
    if (!row) {
      // Gains and losses that go straight to the reserve; internal charges add up to nothing.
      const direct = rows.direct && placeOf(profile.resultNotes, account) >= 0
      return direct ? equityPosition(profile, accounts.generalReserve) : null
    }
    const key = `r:${row.nr}`
    if (row.kind === 'in') return fromShares.test(name) && !notDividends.test(name) ? 'guv.9' : tagged(/Finanzerträge|^Zins/.test(row.label) ? 'guv.11' : 'guv.4', key)
    return tagged(/^Zins/.test(row.label) ? 'guv.13' : /Abschreibungen/.test(row.label) ? 'guv.7' : 'guv.8', key)
  }
  const overdrawn = amount < 0 ? byPrefix(reclassNegative, account) : undefined
  if (overdrawn) return tagged(kindOf(profile, 'p', overdrawn), `p:${overdrawn}`)
  const left = balance.assets[placeOf(balance.assets, account)]
  if (left) {
    const kind = kindOf(profile, 'a', left.id)
    return bare.includes(kind) ? kind : tagged(kind, `a:${left.id}`)
  }
  const right = balance.liabilities[placeOf(balance.liabilities, account)]
  return right ? tagged(kindOf(profile, 'p', right.id), `p:${right.id}`) : null
}
const equityPosition = (profile: StateProfile, account: string): string => {
  const row = profile.balance.liabilities[placeOf(profile.balance.liabilities, account)]?.id ?? profile.places.equity
  return tagged('passiva.A.III', `p:${row}`)
}

/** Rows of the group accounts of a municipality. `own`: positions the municipality sends to another row. */
export function layoutOf(profile: StateProfile, own: Record<string, string> = {}): Layout {
  const { balance, places, resultRule, accounts } = profile
  const lines: GroupLine[] = []
  const openRow = (list: { id: string }[], id: string) => !list.some((p) => p.id !== id && within(p.id, id))
  for (const [side, list] of [['a', balance.assets], ['p', balance.liabilities]] as const) {
    for (const p of list) lines.push({ key: `${side}:${p.id}`, nr: p.id, label: p.label, side, level: p.id.split('.').length - 1, parent: parentOf(p.id) && `${side}:${parentOf(p.id)}`, open: Boolean(p.accounts) || openRow(list, p.id) })
  }
  const inside = (l: GroupLine, top: string): boolean => l.key === top || (l.parent !== null && inside(lines.find((x) => x.key === l.parent)!, top))
  const find = (side: LineSide, tests: RegExp[]) => {
    const own = lines.filter((l) => l.side === side)
    for (const test of tests) {
      const line = own.find((l) => l.open && test.test(l.label))
      if (line) return line
    }
    // Only the heading has the wording: the last row below it, usually "Sonstige".
    const heading = own.find((l) => tests.some((test) => test.test(l.label)))
    return heading && own.findLast((l) => l.open && inside(l, heading.key))
  }
  /** Puts a row behind another one and everything below it. */
  const insert = (after: string | null, line: Pick<GroupLine, 'key' | 'label' | 'side'>, parent: string | null) => {
    const at = after ? lines.findLastIndex((l) => inside(l, after)) : lines.findLastIndex((l) => l.side === line.side)
    lines.splice(at + 1, 0, { ...line, nr: '', level: parent ? lines.find((l) => l.key === parent)!.level + 1 : 0, parent, open: true })
    return line.key
  }
  const equity = `p:${places.equity}`

  if (!find('a', [/Geschäfts- oder Firmenwert/])) {
    const row = lines.find((l) => l.side === 'a' && /^Immateriell/.test(l.label)) ?? lines[0]!
    const holds = lines.some((l) => l.parent === row.key)
    insert(row.key, { key: 'a:x.goodwill', label: 'Geschäfts- oder Firmenwert', side: 'a' }, holds ? row.key : row.parent)
  }
  const shares = find('a', [/^(Sonstige )?Beteiligungen/, /^Anteile an sonstigen Beteiligungen/, /^Anteile an verbundenen/, /Beteiligung/])
  insert(shares?.key ?? null, { key: 'a:x.equity', label: 'Anteile an assoziierten Aufgabenträgern', side: 'a' }, shares?.parent ?? null)
  if (!find('a', [/latente Steuern/i])) insert(null, { key: 'a:x.tax', label: 'Aktive latente Steuern', side: 'a' }, null)
  const deficit = places.deficit && lines.some((l) => l.key === `a:${places.deficit}`) ? `a:${places.deficit}` : insert(null, { key: 'a:x.deficit', label: profile.deficit ?? 'Nicht durch Eigenkapital gedeckter Fehlbetrag', side: 'a' }, null)

  // Lower Saxony keeps its special items inside the net position; the rows of the group go before them.
  const last = lines.findLast((l) => l.parent === equity && !/^Sonderposten/.test(l.label))!.key
  const waiting = resultRule.kind === 'waits' ? balance.liabilities[placeOf(balance.liabilities, accounts.result)] : undefined
  const minority = insert(last, { key: 'p:x.minority', label: 'Ausgleichsposten für Anteile anderer Gesellschafter', side: 'p' }, equity)
  insert(last, { key: 'p:x.currency', label: 'Eigenkapitaldifferenz aus Währungsumrechnung', side: 'p' }, equity)
  const result = waiting ? `p:${waiting.id}` : insert(last, { key: 'p:x.result', label: 'Gesamtjahresergebnis', side: 'p' }, equity)
  insert(equity, { key: 'p:x.negative', label: 'Unterschiedsbetrag aus der Kapitalkonsolidierung', side: 'p' }, null)
  if (!find('p', [/latente Steuern/i])) insert(null, { key: 'p:x.tax', label: 'Passive latente Steuern', side: 'p' }, null)

  const statement = resultRows(profile).map((r): GroupLine => ({ key: `r:${r.nr}`, nr: r.nr, label: r.label, side: 'r', level: 0, parent: null, kind: r.kind, of: r.of?.map((nr) => (nr.startsWith('-') ? `-r:${nr.slice(1)}` : `r:${nr}`)), open: r.kind !== 'sum' }))
  const finance = statement.findIndex((r) => r.kind === 'in' && /Finanzerträge|Zinserträge|Zinsen und ähnliche (Finanze|E)rträge/.test(r.label))
  const income = statement[finance] ?? statement.find((r) => r.kind === 'in')!
  for (const r of statement) if (r.of?.includes(income.key)) r.of.splice(r.of.indexOf(income.key) + 1, 0, 'r:x.equity')
  statement.splice(Math.max(0, statement.indexOf(income)) + 1, 0, { key: 'r:x.equity', nr: '', label: 'Ergebnis aus assoziierten Aufgabenträgern', side: 'r', level: 0, parent: null, kind: 'in', open: true })
  const total = `r:${profile.rows.result}`
  lines.push(
    ...statement,
    { key: 'r:x.minority', nr: '', label: 'Anderen Gesellschaftern zuzurechnendes Ergebnis', side: 'r', level: 0, parent: null, kind: 'out', open: true },
    { key: 'r:x.town', nr: '', label: 'Der Kommune zuzurechnendes Gesamtergebnis', side: 'r', level: 0, parent: null, kind: 'sum', of: [total, '-r:x.minority'], open: false },
  )

  const homes: Record<string, string> = {}
  for (const [side, id, tests] of wordings) homes[id] = find(side, tests)?.key ?? ''
  Object.assign(homes, {
    'aktiva.A.I.3': find('a', [/Geschäfts- oder Firmenwert/])!.key, 'aktiva.A.III.2a': 'a:x.equity', 'aktiva.D': find('a', [/latente Steuern/i])!.key,
    'passiva.A.WU': 'p:x.currency', 'passiva.A.NB': minority, 'passiva.UB': 'p:x.negative', 'passiva.E': find('p', [/latente Steuern/i])!.key, 'guv.9b': 'r:x.equity', 'guv.nb': 'r:x.minority',
  }, Object.fromEntries(Object.entries(own).filter(([, key]) => lines.some((l) => l.key === key && l.open))))
  return { lines, homes, equity, result, minority, deficit, total }
}

/** Row of a position; empty when the state has none for it and nobody has chosen one. */
export function homeOf(layout: Pick<Layout, 'homes'>, id: string): string {
  const own = rowOf(id)
  if (own) return own
  const { homes } = layout
  const whole = id.replace(/^(guv\.\d+)[a-z]$/, '$1')
  if (!homes[id] && homes[whole]) return homes[whole]!
  for (let part: string | null = id; part; part = parentOf(part)) if (homes[part]) return homes[part]!
  return ''
}
/** Positions by row, debit minus credit. */
export function byRow(layout: Layout, positions: Positions): Map<string, Cents> {
  const result = new Map<string, Cents>()
  for (const [id, amount] of Object.entries(positions)) {
    const key = homeOf(layout, id)
    result.set(key, (result.get(key) ?? 0) + amount)
  }
  return result
}

/** Figures of all rows as the statement shows them: the result of the year stands in the equity, more debt than assets on the left. `whole` is false for a column of adjustments. */
export function figuresOf(layout: Layout, amounts: Map<string, Cents>, whole = true): Record<string, Cents> {
  const { lines } = layout
  const own = new Map(amounts)
  const result = [...amounts].reduce((n, [key, v]) => n + (key.startsWith('r:') ? v : 0), 0)
  own.set(layout.result, (own.get(layout.result) ?? 0) + result)
  const figures: Record<string, Cents> = Object.fromEntries(lines.map((l) => [l.key, 0]))
  const raise = (key: string | null, amount: Cents) => {
    for (let k = key; k; k = lines.find((l) => l.key === k)!.parent) figures[k]! += amount
  }
  for (const l of lines) if (l.side !== 'r') raise(l.key, (l.side === 'a' ? 1 : -1) * (own.get(l.key) ?? 0))
  for (const l of lines) if (l.side === 'r' && l.kind !== 'sum') figures[l.key] = (l.kind === 'in' ? -1 : 1) * (own.get(l.key) ?? 0)
  for (const l of lines) if (l.of) figures[l.key] = l.of.reduce((n, k) => n + (k.startsWith('-') ? -figures[k.slice(1)]! : (figures[k] ?? 0)), 0)
  if (whole && figures[layout.equity]! < 0) {
    figures[layout.deficit]! -= figures[layout.equity]!
    figures[layout.equity] = 0
  }
  for (const key in figures) figures[key] ||= 0
  return figures
}
/** Sum of a side of the balance sheet. */
export const sideTotal = (layout: Layout, figures: Record<string, Cents>, side: 'a' | 'p'): Cents => layout.lines.filter((l) => l.side === side && !l.parent).reduce((n, l) => n + figures[l.key]!, 0)
