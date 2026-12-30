import { chartRows, type ChartLine, type ChartProps, readChart } from '../../../core/ledger/chartTable.ts'
import { discountAccounts } from '../../../core/ledger/expand.ts'
import type { Account, ChartName } from '../../../core/ledger/types.ts'
import { vatRules } from '../../../core/vat/codes.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { checkFunctions, places } from './accounts.ts'
import { type Chart, type ChartRow, forgetChart, getChart, rowAccount, standardChart } from './chart.ts'

export interface OwnChart {
  id: number
  name: string
  base: ChartName
  length: number
  createdAt: string
  createdBy: number | null
  updatedAt: string
}
type Row = ChartRow & { guess: number }

const byNumber: Record<ChartName, Map<string, Account>> = { skr03: new Map(standardChart('skr03').map((a) => [a.nr, a])), skr04: new Map(standardChart('skr04').map((a) => [a.nr, a])) }

export function ownChart(db: Db, id: number): OwnChart {
  const row = db.one<OwnChart>('SELECT * FROM ownCharts WHERE id = ?', [id])
  if (!row) throw new AppError('Diesen Kontenrahmen gibt es nicht.', undefined, 404)
  return row
}

export function ownCharts(db: Db) {
  return db.all<OwnChart & { accounts: number; open: number; guesses: number; clients: number }>(
    `SELECT o.*, COUNT(a.nr) AS accounts, COALESCE(SUM(a."like" IS NULL AND json_extract(a.props, '$.kind') IS NULL), 0) AS open, COALESCE(SUM(a.guess), 0) AS guesses,
       (SELECT COUNT(*) FROM clientCharts c WHERE c.chartId = o.id) AS clients
     FROM ownCharts o LEFT JOIN ownChartAccounts a ON a.chartId = o.id GROUP BY o.id ORDER BY o.name`)
}

const rowsOf = (db: Db, id: number) => db.all<Row>('SELECT nr, name, "like", main, guess, props FROM ownChartAccounts WHERE chartId = ? ORDER BY nr', [id])
const toLine = (r: Row): ChartLine => ({ nr: r.nr, name: r.name, like: r.like, main: Boolean(r.main), guess: Boolean(r.guess), props: json<ChartProps>(r.props, {}) })
export const chartLines = (db: Db, id: number): ChartLine[] => rowsOf(db, id).map(toLine)

/** What each account ends up with, and what is still open. */
export function chartAccounts(db: Db, id: number) {
  const { base } = ownChart(db, id)
  return rowsOf(db, id).map((r) => {
    const a = rowAccount(base, r)
    return { ...toLine(r), likeName: r.like ? (byNumber[base].get(r.like)?.name ?? null) : null, open: a === null, kind: a?.kind ?? null, auto: a?.auto ?? null, hgb: a?.hgb ?? null, bwa: a?.bwa ?? null, eur: a?.eur ?? null, bank: Boolean(a?.bank), cash: Boolean(a?.cash) }
  })
}

/** Work the program cannot do without an account for it. */
const essential = (base: ChartName): string[] => {
  const taxes = (['UST19', 'UST7', 'VST19', 'VST7'] as const).flatMap((code) => [vatRules[code].taxOut, vatRules[code].taxIn, vatRules[code].taxPending].flatMap((t) => (t ? [t[base]] : [])))
  const people = base === 'skr03' ? ['1400', '1600'] : ['1200', '3300']
  return [...people, ...taxes, ...Object.values(discountAccounts).flatMap((d) => Object.values(d[base])), '9000', '9008', '9009']
}
/** Essential work whose standard number the chart uses for something else, without naming another account for it. */
export function chartGaps(db: Db, id: number): { nr: string; name: string }[] {
  const { base, length } = ownChart(db, id)
  const rows = rowsOf(db, id)
  const done = new Set(rows.map((r) => r.like))
  const taken = new Set(rows.map((r) => r.nr))
  return essential(base).filter((nr) => !done.has(nr) && taken.has(nr.padEnd(length, '0'))).map((nr) => ({ nr, name: byNumber[base].get(nr)!.name }))
}

function insertLines(db: Db, chartId: number, lines: ChartLine[]): void {
  for (const l of lines) db.run('INSERT INTO ownChartAccounts (chartId, nr, name, "like", main, guess, props) VALUES (?, ?, ?, ?, ?, ?, ?)', [chartId, l.nr, l.name, l.like, Number(l.main), Number(l.guess), JSON.stringify(checkFunctions(l.nr, l.props))])
}

export function createChart(db: Db, input: { name: string; base: ChartName; length: number; lines: ChartLine[] }, userId: number | null): number {
  const name = input.name.trim().slice(0, 60)
  if (name.length < 2) throw new AppError('Bitte einen Namen für den Kontenrahmen eingeben.', 'name')
  if (db.value('SELECT 1 FROM ownCharts WHERE name = ?', [name])) throw new AppError(`Einen Kontenrahmen „${name}“ gibt es schon.`, 'name')
  if (input.lines.length === 0) throw new AppError('In dem Kontenrahmen ist kein Konto.')
  return db.tx(() => {
    const now = new Date().toISOString()
    const id = db.insert('ownCharts', { name, base: input.base, length: input.length, createdAt: now, createdBy: userId, updatedAt: now })
    insertLines(db, id, input.lines)
    return id
  })
}

const standardLines = (base: ChartName): ChartLine[] => standardChart(base).map((a) => ({ nr: a.nr, name: a.name, like: a.nr, main: false, guess: false, props: {} }))
const kept = ['kind', 'auto', 'hgb', 'hgbAlt', 'bwa', 'eur', 'bank', 'cash', 'openItem', 'asset'] as const

/** The accounts of a client as a chart of their own: with everything they changed, on request only what they use. */
function clientLines(db: Db, client: Client, onlyUsed: boolean): ChartLine[] {
  const used = onlyUsed ? new Set(db.all<{ account: string }>('SELECT DISTINCT account FROM postings WHERE clientId = ?', [client.id]).map((r) => r.account)) : null
  return getChart(db, client).all().flatMap((a): ChartLine[] => {
    if (a.kind === 'customer' || a.kind === 'supplier' || (used ? !used.has(a.nr) && !a.own : a.filled)) return []
    const pattern = a.like ? byNumber[client.chart].get(a.like) : undefined
    const props = Object.fromEntries(kept.flatMap((key) => (a[key] === pattern?.[key] ? [] : [[key, a[key] ?? (key === 'auto' ? null : undefined)]]))) as ChartProps
    return [{ nr: a.nr, name: a.name, like: a.like || null, main: false, guess: false, props }]
  })
}

export type CopySource = { from: 'standard'; base: ChartName } | { from: 'chart'; id: number } | { from: 'client'; client: Client; onlyUsed: boolean }
export function copyChart(db: Db, name: string, source: CopySource, userId: number | null): number {
  if (source.from === 'standard') return createChart(db, { name, base: source.base, length: 4, lines: standardLines(source.base) }, userId)
  if (source.from === 'client') return createChart(db, { name, base: source.client.chart, length: source.client.accountLength, lines: clientLines(db, source.client, source.onlyUsed) }, userId)
  const { base, length } = ownChart(db, source.id)
  return createChart(db, { name, base, length, lines: chartLines(db, source.id) }, userId)
}

export function importChart(db: Db, name: string, base: ChartName, rows: string[][], userId: number | null): { id: number; problems: string[] } {
  const read = readChart(rows, standardChart(base), places)
  if (!read) throw new AppError('In der Datei ist keine Tabelle mit den Spalten Konto und Bezeichnung.', 'file')
  return { id: createChart(db, { name, base, ...read }, userId), problems: read.problems }
}

export const exportRows = (db: Db, id: number): string[][] => chartRows(chartLines(db, id), byNumber[ownChart(db, id).base])

/** Accounts of a client whose meaning must not change: booked ones and their own. */
const fixed = (db: Db, clientId: number): { booked: string[]; own: string[] } => ({
  booked: db.all<{ account: string }>('SELECT DISTINCT account FROM postings WHERE clientId = ? ORDER BY account', [clientId]).map((r) => r.account),
  own: db.all<{ nr: string }>('SELECT nr FROM accountOverrides WHERE clientId = ? AND hidden = 0 ORDER BY nr', [clientId]).map((r) => r.nr),
})

function compare(client: Client, before: Chart, after: Chart, nrs: { booked: string[]; own: string[] }): void {
  const stop = (nr: string, why: string): never => {
    throw new AppError(`${client.name}: ${nrs.booked.includes(nr) ? `Auf Konto ${nr} ist gebucht` : `Konto ${nr} ist ein eigenes Konto des Mandanten`}. ${why}`)
  }
  for (const nr of new Set([...nrs.booked, ...nrs.own])) {
    const [a, b] = [before.get(nr), after.get(nr)]
    if (!a) continue
    if (!b || (b.filled && !a.filled)) stop(nr, 'Es muss im Kontenrahmen bleiben.')
    if (b!.kind !== a.kind) stop(nr, 'Seine Art muss gleich bleiben.')
    if (b!.auto !== a.auto) stop(nr, 'Seine Steuer muss gleich bleiben.')
    if (a.like && before.std(a.like) === nr && after.std(a.like) !== nr) stop(nr, `Das Programm bucht darauf „${byNumber[client.chart].get(a.like)?.name}“. Diese Aufgabe kann kein anderes Konto übernehmen.`)
  }
}

/** Runs a change of charts and takes it back when it would give booked accounts another meaning. */
function keepingBooks(db: Db, clients: Client[], change: () => void): void {
  const before = clients.map((client) => ({ client, chart: getChart(db, client), nrs: fixed(db, client.id) }))
  try {
    db.tx(() => {
      change()
      for (const { client, chart, nrs } of before) {
        forgetChart(db, client.id)
        compare(client, chart, getChart(db, db.one<Client>('SELECT * FROM clients WHERE id = ?', [client.id])!), nrs)
      }
    })
  } finally {
    for (const { client } of before) forgetChart(db, client.id)
  }
}
const clientsWith = (db: Db, chartId: number) => db.all<Client>('SELECT c.* FROM clients c JOIN clientCharts x ON x.clientId = c.id WHERE x.chartId = ?', [chartId])

function checkUsable(db: Db, chart: OwnChart): void {
  const open = rowsOf(db, chart.id).filter((r) => !rowAccount(chart.base, r))
  if (open.length) throw new AppError(`Bei ${open.length === 1 ? 'einem Konto' : `${open.length} Konten`} fehlt noch, wie ${open.length === 1 ? 'es' : 'sie'} arbeiten ${open.length === 1 ? 'soll' : 'sollen'}: ${open.slice(0, 5).map((r) => r.nr).join(', ')}${open.length > 5 ? ' und weitere' : ''}.`)
  const gaps = chartGaps(db, chart.id)
  if (gaps.length) throw new AppError(`Für diese Aufgaben fehlt ein Konto: ${gaps.slice(0, 4).map((g) => `${g.name} (${chart.base.toUpperCase()} ${g.nr})`).join(', ')}${gaps.length > 4 ? ` und ${gaps.length - 4} weitere` : ''}.`)
}

const touch = (db: Db, id: number) => db.update('ownCharts', id, { updatedAt: new Date().toISOString() })
function change(db: Db, chartId: number, run: () => void): void {
  const clients = clientsWith(db, chartId)
  keepingBooks(db, clients, () => {
    run()
    touch(db, chartId)
    if (clients.length) checkUsable(db, ownChart(db, chartId))
  })
}

export function saveChartAccount(db: Db, chartId: number, input: Omit<ChartLine, 'guess'>): void {
  const chart = ownChart(db, chartId)
  if (!/^\d+$/.test(input.nr) || input.nr.length !== chart.length) throw new AppError(`Die Konten haben hier ${chart.length} Stellen.`, 'nr')
  if (input.name.trim().length < 2) throw new AppError('Bitte eine Bezeichnung eingeben.', 'name')
  if (input.like && !byNumber[chart.base].has(input.like)) throw new AppError(`Das Konto ${input.like} gibt es im ${chart.base.toUpperCase()} nicht.`, 'like')
  if (!input.like && !input.props.kind) throw new AppError('Bitte ein Konto nennen, wie das neue arbeiten soll, oder die Art wählen.', 'like')
  const props = JSON.stringify(checkFunctions(input.nr, input.props))
  change(db, chartId, () => {
    if (input.main && input.like) db.run('UPDATE ownChartAccounts SET main = 0 WHERE chartId = ? AND "like" = ?', [chartId, input.like])
    db.run('INSERT INTO ownChartAccounts (chartId, nr, name, "like", main, guess, props) VALUES (?, ?, ?, ?, ?, 0, ?) ON CONFLICT DO UPDATE SET name = excluded.name, "like" = excluded."like", main = excluded.main, guess = 0, props = excluded.props',
      [chartId, input.nr, input.name.trim().slice(0, 200), input.like, Number(input.main), props])
  })
}

/** Marks proposals as looked at. */
export function acceptGuesses(db: Db, chartId: number, nrs: string[]): number {
  ownChart(db, chartId)
  return db.run('UPDATE ownChartAccounts SET guess = 0 WHERE chartId = ? AND guess = 1 AND "like" IS NOT NULL AND nr IN (SELECT value FROM json_each(?))', [chartId, JSON.stringify(nrs)]).changes
}

export function removeChartAccount(db: Db, chartId: number, nr: string): void {
  ownChart(db, chartId)
  change(db, chartId, () => void db.run('DELETE FROM ownChartAccounts WHERE chartId = ? AND nr = ?', [chartId, nr]))
}

export function removeChart(db: Db, id: number): void {
  const [client] = clientsWith(db, id)
  if (client) throw new AppError(`Mit diesem Kontenrahmen arbeitet noch ${client.name}.`)
  ownChart(db, id)
  db.remove('ownCharts', id)
}

/** Gives a client a chart of the firm; null goes back to SKR03 or SKR04. Before the first posting the base and the length follow the chart. */
export function assignChart(db: Db, client: Client, chartId: number | null): void {
  const next = chartId === null ? null : ownChart(db, chartId)
  if (next) checkUsable(db, next)
  const empty = !db.value('SELECT 1 FROM entries WHERE clientId = ? LIMIT 1', [client.id])
  if (next && next.base !== client.chart && !empty) throw new AppError(`Der Kontenrahmen baut auf ${next.base.toUpperCase()} auf, gebucht ist nach ${client.chart.toUpperCase()}.`)
  if (next && next.length > client.accountLength && !empty) throw new AppError(`Der Kontenrahmen hat ${next.length} Stellen, gebucht ist mit ${client.accountLength}.`)
  keepingBooks(db, [client], () => {
    db.run('DELETE FROM clientCharts WHERE clientId = ?', [client.id])
    if (!next) return
    if (empty) db.update('clients', client.id, { chart: next.base, accountLength: Math.max(next.length, client.accountLength) })
    db.insert('clientCharts', { clientId: client.id, chartId: next.id })
  })
}

/** The other client works with a chart of the firm: this one gets it too, before own accounts are copied. */
export function shareChart(db: Db, from: Client, to: Client): void {
  const [theirs, ours] = [getChart(db, from).own, getChart(db, to).own]
  if (theirs?.id === ours?.id) return
  if (ours) throw new AppError(`Die beiden Mandanten haben verschiedene Kontenrahmen: „${theirs?.name ?? from.chart.toUpperCase()}“ und „${ours.name}“.`, 'accounts')
  assignChart(db, to, theirs!.id)
}
