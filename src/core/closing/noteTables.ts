import { type Cents, formatCents, round, sum } from '../money.ts'

/** Tables of the notes nobody can take from the books alone. A row holds a cell per column. */
export type Cell = string | number | null
export type TableRow = Record<string, Cell>
export interface TableColumn {
  key: string
  /** {now} and {before} stand for the names of the years. */
  label: string
  type: 'text' | 'choice' | 'money' | 'percent' | 'number'
  /** Figure of last year; a new year starts with what this other column held. */
  last?: string
  /** Stays right until somebody changes it. */
  keep?: boolean
  total?: boolean
  /** May stay empty, and is printed only where it is used. */
  optional?: boolean
  /** Only there to compare with the books, never printed. */
  inner?: boolean
}
export interface TableForm {
  law: string
  columns: TableColumn[]
  /** The rows are given; this is their first column. */
  fixed?: string[]
  hint?: string
}

const text = (key: string, label: string, more: Partial<TableColumn> = {}): TableColumn => ({ key, label, type: 'text', keep: true, ...more })
const money = (key: string, label: string, more: Partial<TableColumn> = {}): TableColumn => ({ key, label: `${label} EUR`, type: 'money', ...more })
const before = (last: string, more: Partial<TableColumn> = {}) => money('vorjahr', '{before}', { last, optional: true, ...more })
const single: TableColumn[] = [text('art', 'Art'), { key: 'posten', label: 'Posten der GuV', type: 'choice', keep: true }, money('betrag', '{now}'), before('betrag')]

export type TableKey = 'aktivierte_zinsen' | 'anteilsbesitz' | 'aussergewoehnliche_posten' | 'derivate' | 'haftungsverhaeltnisse' | 'latente_steuern' | 'mitarbeiter_gruppen' | 'nahestehende' | 'periodenfremde_posten'
/** Columns after the law as read on 29 December 2026. Last year's figures are not asked for there, but readers want them. */
export const tableForms: Record<TableKey, TableForm> = {
  aktivierte_zinsen: {
    law: '§ 284 Abs. 3 Satz 4 HGB', hint: 'Höchstens so viel wie die Zugänge des Postens im Anlagenspiegel.',
    columns: [{ key: 'posten', label: 'Posten des Anlagevermögens', type: 'choice', keep: true }, money('betrag', '{now}', { total: true }), before('betrag', { total: true })],
  },
  anteilsbesitz: {
    law: '§ 285 Nr. 11, § 286 Abs. 3 HGB', hint: 'Eigenkapital und Ergebnis dürfen fehlen, wenn das andere Unternehmen nicht offenlegen muss und kein beherrschender Einfluss besteht. Der Buchwert wird nur verglichen und nicht gedruckt.',
    columns: [text('name', 'Name'), text('sitz', 'Sitz'), { key: 'anteil', label: 'Anteil in %', type: 'percent', keep: true }, money('eigenkapital', 'Eigenkapital', { keep: true }), money('ergebnis', 'Ergebnis', { keep: true }), text('jahr', 'Geschäftsjahr', { keep: false }), money('buchwert', 'Buchwert', { keep: true, inner: true })],
  },
  aussergewoehnliche_posten: { law: '§ 285 Nr. 31 HGB', columns: single },
  derivate: {
    law: '§ 285 Nr. 19 HGB', hint: 'Lässt sich kein verlässlicher Zeitwert bestimmen, steht der Grund in der letzten Spalte.',
    columns: [text('art', 'Art'), text('umfang', 'Umfang'), money('zeitwert', 'Zeitwert {now}'), before('zeitwert', { label: 'Zeitwert {before} EUR' }), money('buchwert', 'Buchwert', { optional: true }), { key: 'posten', label: 'Bilanzposten', type: 'choice', keep: true, optional: true }, text('grund', 'Grund ohne Zeitwert', { optional: true })],
  },
  haftungsverhaeltnisse: {
    law: '§§ 251, 268 Abs. 7 HGB', hint: 'Nur was nicht schon auf der Passivseite steht. Gleichwertige Rückgriffsforderungen ändern nichts an der Angabe.',
    fixed: ['Begebung und Übertragung von Wechseln', 'Bürgschaften, Wechsel- und Scheckbürgschaften', 'Gewährleistungsverträge', 'Sicherheiten für fremde Verbindlichkeiten'],
    columns: [text('art', 'Art'), money('betrag', '{now}', { total: true }), before('betrag', { total: true }), money('pension', 'davon Altersversorgung', { total: true, optional: true }), money('verbundene', 'davon verbundene und assoziierte Unternehmen', { total: true, optional: true }), text('sicherheit', 'Gewährte Sicherheiten', { optional: true })],
  },
  latente_steuern: {
    law: '§ 285 Nr. 30 HGB', hint: 'Passive abzüglich aktive latente Steuern ergeben den Überhang in der Bilanz.',
    columns: [text('posten', 'Posten'), { key: 'seite', label: 'Seite', type: 'choice', keep: true }, money('anfang', 'Stand am Beginn', { last: 'ende', optional: true }), money('ende', 'Stand am Ende')],
  },
  mitarbeiter_gruppen: {
    law: '§ 285 Nr. 7, § 267 Abs. 5 HGB', hint: 'Durchschnitt der vier Quartalsenden ohne Auszubildende, zusammen so viele wie bei der Größenklasse.',
    columns: [text('gruppe', 'Gruppe'), { key: 'zahl', label: '{now}', type: 'number', total: true }, { key: 'vorjahr', label: '{before}', type: 'number', last: 'zahl', optional: true, total: true }],
  },
  nahestehende: { law: '§ 285 Nr. 21 HGB', columns: [text('beziehung', 'Art der Beziehung'), text('geschaeft', 'Art des Geschäfts'), money('wert', 'Wert {now}'), before('wert', { label: 'Wert {before} EUR' })] },
  periodenfremde_posten: { law: '§ 285 Nr. 32 HGB', columns: single },
}
export const tableKeys = Object.keys(tableForms) as TableKey[]

const figure = (c: TableColumn) => c.type === 'money' || c.type === 'number' || c.type === 'percent'
const amount = (row: TableRow, key: string): number => (typeof row[key] === 'number' ? row[key] : 0)
const blank = (cell: Cell | undefined) => cell === null || cell === undefined || cell === ''
const isTax = (key: TableKey) => key === 'latente_steuern'
/** Somebody gave a figure of this year; deferred taxes may end at zero. */
const live = (key: TableKey, row: TableRow) => tableForms[key].columns.some((c) => figure(c) && !c.last && !blank(row[c.key]) && (isTax(key) || row[c.key] !== 0))
const old = (key: TableKey, row: TableRow) => tableForms[key].columns.some((c) => c.last && amount(row, c.key) !== 0)

export const emptyRow = (key: TableKey, given: TableRow = {}): TableRow => Object.fromEntries(tableForms[key].columns.map((c) => [c.key, given[c.key] ?? null]))
/** Rows of a table nobody has filled in yet. */
export const blankRows = (key: TableKey): TableRow[] => (tableForms[key].fixed ?? []).map((name) => emptyRow(key, { [tableForms[key].columns[0]!.key]: name }))

/** What a new year starts with: names stay, this year's figures become last year's. */
export function carryRows(key: TableKey, rows: TableRow[]): TableRow[] {
  const { columns, fixed } = tableForms[key]
  const next = rows.filter((r) => live(key, r)).map((r) => emptyRow(key, Object.fromEntries(columns.map((c) => [c.key, c.last ? (r[c.last] ?? null) : c.keep ? (r[c.key] ?? null) : null]))))
  const first = columns[0]!.key
  return fixed ? blankRows(key).map((r) => next.find((n) => n[first] === r[first]) ?? r) : next
}

export interface TableBooks {
  /** A position of the balance sheet or the income statement. */
  amount: (position: string) => Cents
  previous: (position: string) => Cents
  /** Additions of the year to a position of the fixed assets. */
  additions: (position: string) => Cents
  /** Average number the size class counts with; null without a size class. */
  employees: number | null
  name: (position: string) => string
}

const euro = (cents: Cents) => `${formatCents(cents)} EUR`
const count = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })

/** What must be put right before the accounts can be final: missing cells, and figures that contradict the accounts. */
export function tableProblems(key: TableKey, rows: TableRow[], books: TableBooks): string[] {
  const { columns, fixed } = tableForms[key]
  const used = rows.filter((r) => live(key, r))
  const nameOf = (r: TableRow, i: number) => String((columns[0]!.type === 'choice' ? r[columns[0]!.key] && books.name(String(r[columns[0]!.key])) : r[columns[0]!.key]) || `Zeile ${i + 1}`)
  const missing = (r: TableRow, c: TableColumn): boolean => {
    if (c.last || c.optional || c.inner || !blank(r[c.key])) return false
    // § 286 Abs. 3 Satz 2 HGB: without control of the other company.
    if (key === 'anteilsbesitz' && ['eigenkapital', 'ergebnis', 'jahr'].includes(c.key)) return amount(r, 'anteil') > 50 || (c.key === 'jahr' && (!blank(r.eigenkapital) || !blank(r.ergebnis)))
    return !(key === 'derivate' && c.key === 'zeitwert' && !blank(r.grund))
  }
  const gaps = used.flatMap((r, i) => {
    const names = columns.filter((c) => missing(r, c)).map((c) => c.label.replace(/ ?\{now\}/, '').replace(/ ?EUR$/, '') || 'Betrag')
    return names.length ? [`${nameOf(r, i)}: ${names.join(', ')} ${names.length > 1 ? 'fehlen' : 'fehlt'}.`] : []
  })
  /** Together no more than the position holds. */
  const within = (cell: string, limit: (position: string) => Cents, where: string) =>
    [...new Set(used.map((r) => r.posten).filter((p): p is string => !blank(p)))].flatMap((p) => {
      const [here, there] = [sum(used.filter((r) => r.posten === p).map((r) => Math.abs(amount(r, cell)))), Math.abs(limit(p))]
      return here > there ? [`${books.name(p)}: ${euro(here)} in der Tabelle, aber nur ${euro(there)} ${where}.`] : []
    })
  const same = (what: string, here: Cents, there: Cents, where: string) => (here === there ? [] : [`${what}: ${euro(here)} in der Tabelle, ${euro(there)} ${where}.`])

  if (key === 'aktivierte_zinsen') return [...gaps, ...within('betrag', books.additions, 'Zugänge im Anlagenspiegel')]
  if (key === 'aussergewoehnliche_posten' || key === 'periodenfremde_posten') return [...gaps, ...within('betrag', books.amount, 'in der Gewinn- und Verlustrechnung')]
  if (key === 'derivate') return [...gaps, ...used.filter((r) => amount(r, 'buchwert') && blank(r.posten)).map((r, i) => `${nameOf(r, i)}: Zum Buchwert fehlt der Bilanzposten.`), ...within('buchwert', books.amount, 'in der Bilanz')]
  if (key === 'anteilsbesitz') {
    const shares = books.amount('aktiva.A.III.1') + books.amount('aktiva.A.III.3')
    return [...gaps, ...used.filter((r) => !blank(r.anteil) && (amount(r, 'anteil') <= 0 || amount(r, 'anteil') > 100)).map((r, i) => `${nameOf(r, i)}: Der Anteil liegt zwischen 0 und 100 %.`), ...same('Buchwerte', sum(used.map((r) => amount(r, 'buchwert'))), shares, 'in der Bilanz (Anteile an verbundenen Unternehmen und Beteiligungen)')]
  }
  if (key === 'latente_steuern') {
    const net = (cell: string) => sum(used.map((r) => (r.seite === 'aktiv' ? -amount(r, cell) : amount(r, cell))))
    const where = 'in der Bilanz (passive abzüglich aktive latente Steuern)'
    return [...gaps, ...same('Überhang am Beginn', net('anfang'), books.previous('passiva.E') - books.previous('aktiva.D'), where), ...same('Überhang am Ende', net('ende'), books.amount('passiva.E') - books.amount('aktiva.D'), where)]
  }
  if (key === 'mitarbeiter_gruppen') {
    const here = round(sum(used.map((r) => Math.round(amount(r, 'zahl') * 100))) / 100, 1)
    return [...gaps, ...(books.employees === null || here === books.employees ? [] : [`Die Gruppen ergeben ${count(here)}, bei der Größenklasse stehen ${count(books.employees)} Arbeitnehmer.`])]
  }
  if (fixed) return used.flatMap((r, i) => (['pension', 'verbundene'] as const).filter((c) => amount(r, c) > amount(r, 'betrag')).map((c) => `${nameOf(r, i)}: ${columns.find((x) => x.key === c)!.label.replace(/ EUR$/, '')} ${euro(amount(r, c))} ist mehr als der Betrag.`))
  return gaps
}

export interface PrintedTable {
  columns: { label: string; type?: 'money' | 'percent' | 'number'; width: '*' | 'auto' }[]
  rows: { cells: (string | number | null)[]; look?: 'sum' | 'heading' }[]
}
export interface TableNames {
  now: string
  before: string
  name: (position: string) => string
}
export const columnLabel = (c: TableColumn, years: Pick<TableNames, 'now' | 'before'>): string => c.label.replace('{now}', years.now).replace('{before}', years.before)

/** The table as the notes show it; null as long as there is no figure of this year. */
export function printTable(key: TableKey, all: TableRow[], names: TableNames): PrintedTable | null {
  const rows = all.filter((r) => live(key, r) || old(key, r))
  if (!all.some((r) => live(key, r))) return null
  const label = (c: TableColumn) => columnLabel(c, names)
  if (isTax(key)) {
    const cells = (list: TableRow[], sign = 1) => {
      const [start, end] = [sum(list.map((r) => sign * amount(r, 'anfang'))), sum(list.map((r) => sign * amount(r, 'ende')))]
      return [start, end - start, end]
    }
    const side = (seite: string, title: string) => {
      const own = rows.filter((r) => (r.seite === 'aktiv') === (seite === 'aktiv'))
      return own.length ? [{ cells: [title], look: 'heading' as const }, ...own.map((r) => ({ cells: [r.posten ?? '', ...cells([r])] }))] : []
    }
    const [active, passive] = [cells(rows.filter((r) => r.seite === 'aktiv')), cells(rows.filter((r) => r.seite !== 'aktiv'))]
    return {
      columns: ['Posten', 'Stand am Beginn EUR', 'Veränderung EUR', 'Stand am Ende EUR'].map((l, i) => (i ? { label: l, type: 'money', width: 'auto' } : { label: l, width: '*' })),
      rows: [...side('passiv', 'Passive latente Steuern'), ...side('aktiv', 'Aktive latente Steuern'), { cells: ['Überhang der passiven latenten Steuern', ...passive.map((v, i) => v - active[i]!)], look: 'sum' }],
    }
  }
  const columns = tableForms[key].columns.filter((c) => !c.inner && (!c.optional || c.last !== undefined || rows.some((r) => !blank(r[c.key]) && r[c.key] !== 0)) && (!c.last || rows.some((r) => amount(r, c.key))))
  const cell = (c: TableColumn, value: Cell | undefined): string | number | null => {
    if (blank(value)) return null
    if (c.type === 'choice') return names.name(String(value))
    return typeof value === 'number' && c.type !== 'money' ? count(value) : value!
  }
  const totals = columns.map((c, i) => (i === 0 ? 'Summe' : c.total ? cell(c, sum(rows.map((r) => amount(r, c.key) * (c.type === 'money' ? 1 : 100))) / (c.type === 'money' ? 1 : 100)) : null))
  return {
    columns: columns.map((c, i) => ({ label: label(c), ...(figure(c) ? { type: c.type as 'money' } : {}), width: i ? 'auto' : '*' })),
    rows: [...rows.map((r) => ({ cells: columns.map((c) => cell(c, r[c.key])) })), ...(rows.length > 1 && columns.some((c) => c.total) ? [{ cells: totals, look: 'sum' as const }] : [])],
  }
}
