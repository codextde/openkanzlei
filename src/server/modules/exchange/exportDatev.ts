import { formatDate, formatMonth, today } from '../../../core/dates.ts'
import { bookingRow, documentNumber } from '../../../core/exchange/datevBookings.ts'
import { type Category, datevBytes, type HeaderInput } from '../../../core/exchange/datevFile.ts'
import { FormatError } from '../../../core/exchange/text.ts'
import { type Address, type Term, termName, writeAccountName, writeAddress, writeSeries, writeTerm } from '../../../core/exchange/datevMaster.ts'
import { isVatTransfer } from '../../../core/exchange/taxKeyBridge.ts'
import { toWindows1252 } from '../../../core/exchange/text.ts'
import { zipFiles } from '../../../core/exchange/zip.ts'
import type { Book } from '../../../core/ledger/types.ts'
import { sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, type User } from '../../module.ts'
import { recurringList } from '../booking/recurring.ts'
import { type FiscalYear, fiscalYear } from '../clients/index.ts'
import { type DocumentRow, saveBytes } from '../files/service.ts'
import { getChart } from '../ledger/chart.ts'
import { balances, type EntryRow, type Partner } from '../ledger/service.ts'
import { textSheet } from './importTexts.ts'
import { chartView, count, documentGuid, exchangeSettings, parts, receiverNumbers } from './settings.ts'

export interface ExportOptions {
  fiscalYearId: number
  from: string
  to: string
  content: ('bookings' | 'partners' | 'accounts' | 'terms' | 'recurring' | 'texts')[]
  /** Leave out what went out before; changed entries go out as reversal and new entry. */
  onlyNew: boolean
}
export interface Note {
  level: 'bad' | 'warn' | 'plain'
  text: string
  entryIds?: number[]
}
interface ExportFile {
  name: string
  /** null: a plain table. */
  category: Category | null
  title: string
  rows: number
  total: number
  bytes: Uint8Array
}
export interface ExportPlan {
  files: ExportFile[]
  notes: Note[]
  /** Entries already handed over and unchanged. */
  skipped: number
  sent: { entity: 'entry' | 'partner'; key: string; data: string }[]
}

const maxRows = 99_999
const kept = ['date', 'amount', 'side', 'account', 'contra', 'taxKey', 'doc1', 'doc2', 'text', 'discount', 'cost1', 'cost2', 'quantity', 'dueDate', 'serviceDate', 'vatId', 'country', 'vatRate', 'currency', 'fxAmount', 'fxRate', 'documentId', 'reversal', 'book', 'phase'] as const
type Sent = Pick<EntryRow, (typeof kept)[number]>
const snapshot = (e: Sent) => JSON.stringify(kept.map((k) => e[k]))
const restore = (data: string): Sent => Object.fromEntries((JSON.parse(data) as unknown[]).map((v, i) => [kept[i]!, v])) as unknown as Sent
const purposes: Record<Book, 0 | 30 | 40 | 50> = { all: 0, hgb: 50, tax: 30, calc: 40 }
const fileNames: Record<Book, string> = { all: '', hgb: '_Handelsrecht', tax: '_Steuerrecht', calc: '_Kalkulatorik' }
const purposeNames: Record<Book, string> = { all: '', hgb: ' Handelsrecht', tax: ' Steuerrecht', calc: ' Kalkulatorik' }

/** What went out last, by entry or partner. */
function lastSent(db: Db, clientId: number, entity: 'entry' | 'partner'): Map<string, string> {
  const rows = db.all<{ key: string; data: string }>(
    'SELECT s.key, s.data FROM exchangeSent s JOIN exchangeExports x ON x.id = s.exportId WHERE s.clientId = ? AND s.entity = ? AND x.cancelledAt IS NULL ORDER BY s.exportId',
    [clientId, entity],
  )
  return new Map(rows.map((r) => [r.key, r.data]))
}

export function planExport(db: Db, client: Client, user: User, o: ExportOptions): ExportPlan {
  const fy = fiscalYear(db, client.id, o.fiscalYearId)
  if (o.from < fy.start || o.to > fy.end || o.to < o.from) throw new AppError('Der Zeitraum muss im Wirtschaftsjahr liegen.', 'from')
  if (o.content.length === 0) throw new AppError('Bitte wählen, was übergeben werden soll.')
  const settings = exchangeSettings(db, client)
  const numbers = receiverNumbers(db, client)
  const header = (category: Category, extra: Partial<HeaderInput> = {}): HeaderInput => ({
    category, ...numbers, yearStart: fy.start, accountLength: client.accountLength, chart: getChart(db, client).own ? null : client.chart, createdAt: new Date().toISOString(), user: user.name, ...extra,
  })
  const plan: ExportPlan = { files: [], notes: [], skipped: 0, sent: [] }
  const add = (category: Category, title: string, name: string, lines: string[], total = 0, extra: Partial<HeaderInput> = {}) => {
    if (lines.length) plan.files.push({ name: `EXTF_${name}.csv`, category, title, rows: lines.length, total, bytes: datevBytes(header(category, { title, ...extra }), lines) })
  }
  const terms = termNumbers(db, client.id)
  if (o.content.includes('terms')) add(46, 'Zahlungsbedingungen', 'Zahlungsbedingungen', [...terms.values()].map(writeTerm))
  if (o.content.includes('partners')) addPartners(db, client, o, terms, plan, add)
  if (o.content.includes('accounts')) add(20, 'Kontenbeschriftungen', 'Kontenbeschriftungen', db.all<{ nr: string; name: string }>('SELECT nr, name FROM accountOverrides WHERE clientId = ? AND hidden = 0 ORDER BY nr', [client.id]).map((a) => writeAccountName(a.nr, a.name)))
  if (o.content.includes('bookings')) addBookings(db, client, fy, o, settings, plan, add)
  if (o.content.includes('recurring')) addRecurring(db, client, plan, add)
  if (o.content.includes('texts')) {
    const { rows, csv } = textSheet(db, client)
    if (rows) plan.files.push({ name: 'Buchungstexte.csv', category: null, title: 'Buchungstexte', rows, total: 0, bytes: toWindows1252(csv) })
    if (rows) plan.notes.push({ level: 'plain', text: 'Buchungstexte gehen als einfache Tabelle mit Nummer und Text. Für die Kategorie Buchungstextkonstanten ist kein Aufbau veröffentlicht, nach dem sich eine Datei schreiben ließe.' })
  }
  return plan
}
type Add = (category: Category, title: string, name: string, lines: string[], total?: number, extra?: Partial<HeaderInput>) => void

function termNumbers(db: Db, clientId: number): Map<string, Term> {
  const known = new Map(db.all<{ nr: number; name: string; days: number; discountDays: number | null; discountPercent: number | null }>('SELECT nr, name, days, discountDays, discountPercent FROM exchangeTerms WHERE clientId = ? ORDER BY nr', [clientId]).map((t) => [termKey(t.days, t.discountDays, t.discountPercent), t]))
  let next = Math.max(9, ...[...known.values()].map((t) => t.nr))
  for (const p of db.all<{ termDays: number; discountDays: number | null; discountPercent: number | null }>('SELECT DISTINCT termDays, discountDays, discountPercent FROM partners WHERE clientId = ? AND termDays IS NOT NULL ORDER BY termDays, discountPercent', [clientId])) {
    const key = termKey(p.termDays, p.discountDays, p.discountPercent)
    if (!known.has(key) && next < 999) known.set(key, { nr: ++next, name: termName(p.termDays, p.discountDays, p.discountPercent), days: p.termDays, discountDays: p.discountDays, discountPercent: p.discountPercent })
  }
  return known
}
const termKey = (days: number, discountDays: number | null, percent: number | null) => (percent ? `${days}/${discountDays ?? 0}/${percent}` : String(days))

function addPartners(db: Db, client: Client, o: ExportOptions, terms: Map<string, Term>, plan: ExportPlan, add: Add): void {
  const before = o.onlyNew ? lastSent(db, client.id, 'partner') : new Map<string, string>()
  const lines: string[] = []
  for (const p of db.all<Partner>('SELECT * FROM partners WHERE clientId = ? ORDER BY account', [client.id])) {
    const line = writeAddress(p as Address, p.termDays === null ? null : (terms.get(termKey(p.termDays, p.discountDays, p.discountPercent))?.nr ?? null))
    if (before.get(p.account) === line) continue
    lines.push(line)
    plan.sent.push({ entity: 'partner', key: p.account, data: line })
  }
  add(16, 'Debitoren und Kreditoren', 'Debitoren_Kreditoren', lines)
}

function addRecurring(db: Db, client: Client, plan: ExportPlan, add: Add): void {
  const view = chartView(getChart(db, client))
  const now = today().slice(0, 7)
  const all = recurringList(db, client.id).filter((r) => !r.paused && (!r.end || r.end >= now))
  const series = all.filter((r) => r.kind === 'repeat')
  if (series.length < all.length) plan.notes.push({ level: 'plain', text: `${count(all.length - series.length, 'Abgrenzung bleibt', 'Abgrenzungen bleiben')} draußen: Ihre Monatsbeträge sind nicht gleich hoch.` })
  if (series.some((r) => /\{/.test(`${r.entry.text}${r.entry.doc1}`))) plan.notes.push({ level: 'plain', text: 'Platzhalter wie {Monat} in Texten wiederkehrender Buchungen entfallen, das Format kennt sie nicht.' })
  add(65, 'Wiederkehrende Buchungen', 'Wiederkehrende_Buchungen', series.map((r) => {
    const next = r.booked.length ? nextMonth(r.booked.toSorted().at(-1)!, r.every) : r.start
    return writeSeries(r, next < r.start ? r.start : next, view)
  }))
}
function nextMonth(month: string, every: 'month' | 'quarter' | 'half' | 'year'): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 + { month: 1, quarter: 3, half: 6, year: 12 }[every]
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
}

type Row = Sent & { id: number | null; locked: boolean }

function addBookings(db: Db, client: Client, fy: FiscalYear, o: ExportOptions, settings: ReturnType<typeof exchangeSettings>, plan: ExportPlan, add: Add): void {
  const chart = getChart(db, client)
  const view = chartView(chart)
  const before = o.onlyNew ? lastSent(db, client.id, 'entry') : new Map<string, string>()
  const rows: Row[] = []
  const seen = new Set<string>()
  let changed = 0
  let transfers = 0
  for (const e of db.all<EntryRow>('SELECT * FROM entries WHERE clientId = ? AND fiscalYearId = ? AND date >= ? AND date <= ? ORDER BY date, id', [client.id, fy.id, o.from, o.to])) {
    const key = String(e.id)
    seen.add(key)
    if (!settings.vatTransfers && isVatTransfer(e, view)) {
      transfers++
      continue
    }
    const data = snapshot(e)
    const last = before.get(key)
    if (last === data) {
      plan.skipped++
      continue
    }
    if (last && last !== 'null') {
      changed++
      rows.push({ ...undo(restore(last)), id: null, locked: false })
    }
    rows.push({ ...e, locked: e.journalNo !== null })
    plan.sent.push({ entity: 'entry', key, data })
  }
  let deleted = 0
  for (const [key, data] of before) {
    if (seen.has(key) || data === 'null') continue
    const old = restore(data)
    if (old.date < o.from || old.date > o.to || db.value('SELECT id FROM entries WHERE id = ? AND clientId = ?', [Number(key), client.id])) continue
    deleted++
    rows.push({ ...undo(old), id: null, locked: false })
    plan.sent.push({ entity: 'entry', key, data: 'null' })
  }
  if (changed) plan.notes.push({ level: 'plain', text: `${count(changed, 'Buchung wurde', 'Buchungen wurden')} nach der letzten Übergabe geändert: Die alte Fassung geht als Generalumkehr mit, dazu die neue.` })
  if (deleted) plan.notes.push({ level: 'plain', text: `${count(deleted, 'Buchung wurde', 'Buchungen wurden')} nach der letzten Übergabe gelöscht und geht als Generalumkehr mit.` })
  if (transfers) plan.notes.push({ level: 'plain', text: `${count(transfers, 'Umbuchung', 'Umbuchungen')} „Umsatzsteuer nicht fällig“ auf „fällig“ bleiben draußen. Bei Ist-Versteuerung bucht das empfangende Programm sie selbst (änderbar unter „Nummern“).` })

  const guids = new Map(db.all<Pick<DocumentRow, 'id' | 'clientId' | 'sha'>>('SELECT id, clientId, sha FROM documents WHERE clientId = ? AND deletedAt IS NULL AND id IN (SELECT documentId FROM entries WHERE clientId = ? AND fiscalYearId = ?)', [client.id, client.id, fy.id]).map((d) => [d.id, documentGuid(d)]))
  const replaced = new Map<string, number[]>()
  const lost = new Map<string, number[]>()
  const renamed = new Map<string, Set<string>>()
  const failed: { id: number | null; text: string }[] = []
  const groups = new Map<string, { row: Row; line: string }[]>()
  for (const row of rows) {
    const locked = settings.lock === 'here' && row.locked
    try {
      const { line, key } = bookingRow({ ...row, reversal: Boolean(row.reversal) }, view, { locked, guid: row.documentId ? guids.get(row.documentId) : null })
      if (key.replaced) push(replaced, `Schlüssel ${key.replaced.key}: Konto ${key.replaced.to} statt ${key.replaced.from}`, row.id)
      if (key.lost) push(lost, key.lost, row.id)
      if (row.doc1) {
        const clean = documentNumber(row.doc1)
        if (clean !== row.doc1) (renamed.get(clean) ?? renamed.set(clean, new Set()).get(clean)!).add(row.doc1)
      }
      const group = [row.phase === 'open' ? '0' : row.date.slice(0, 7), row.phase, row.book, Number(locked)].join('|')
      ;(groups.get(group) ?? groups.set(group, []).get(group)!).push({ row, line })
    } catch (error) {
      if (!(error instanceof FormatError)) throw error
      failed.push({ id: row.id, text: error.message })
    }
  }
  for (const [text, ids] of replaced) plan.notes.push({ level: 'plain', text: `${text} bei ${count(ids.length, 'Buchung', 'Buchungen')}. Für diesen Schlüssel gibt es keine allgemeine Nummer, das Automatikkonto sagt dasselbe.`, entryIds: ids })
  for (const [key, ids] of lost) plan.notes.push({ level: 'warn', text: `${count(ids.length, 'Buchung geht', 'Buchungen gehen')} ohne den Schlüssel ${key} raus. Bitte im empfangenden Programm prüfen.`, entryIds: ids })
  if (renamed.size) plan.notes.push({ level: 'plain', text: `${count(renamed.size, 'Belegnummer enthält', 'Belegnummern enthalten')} Zeichen, die das Format nicht erlaubt, zum Beispiel „${[...renamed.values().next().value!][0]}“ → „${renamed.keys().next().value}“.` })
  const clash = [...renamed].find(([, names]) => names.size > 1)
  if (clash) plan.notes.push({ level: 'warn', text: `Verschiedene Belegnummern werden dabei gleich: ${[...clash[1]].join(' und ')} → ${clash[0]}.` })
  if (failed.length) plan.notes.push({ level: 'bad', text: `${count(failed.length, 'Buchung passt', 'Buchungen passen')} nicht in das Format. ${failed[0]!.text}`, entryIds: failed.flatMap((f) => f.id ?? []) })

  for (const [group, items] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const [month, phase, book, locked] = group.split('|') as [string, EntryRow['phase'], Book, string]
    const base = phase === 'open' ? `EB-Werte ${fy.name}` : phase === 'close' ? `Abschluss ${month}` : `Buchungen ${month}`
    const dates = items.map((i) => i.row.date)
    for (const [index, part] of parts(items, maxRows).entries()) {
      const title = `${base}${purposeNames[book]}${index ? ` ${index + 1}` : ''}`.slice(0, 30)
      add(21, title, `Buchungsstapel_${phase === 'open' ? 'EB' : month}${phase === 'close' ? '_Abschluss' : ''}${fileNames[book]}${locked === '1' ? '' : '_offen'}${index ? `_${index + 1}` : ''}`, part.map((i) => i.line), sum(part.map((i) => i.row.amount)), {
        from: phase === 'open' ? fy.start : monthRange(month, fy)[0], to: phase === 'open' ? dates.reduce((a, b) => (a > b ? a : b)) : monthRange(month, fy)[1], locked: locked === '1', kind: phase === 'close' ? 2 : 1, purpose: purposes[book],
      })
    }
  }
}
const push = (map: Map<string, number[]>, key: string, id: number | null) => void (map.get(key) ?? map.set(key, []).get(key)!).push(...(id === null ? [] : [id]))
const undo = (e: Sent): Sent => ({ ...e, reversal: e.reversal ? 0 : 1, text: `Korrektur ${e.text ?? ''}`.trim().slice(0, 60) })
function monthRange(month: string, fy: FiscalYear): [string, string] {
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate()
  const [from, to] = [`${month}-01`, `${month}-${String(last).padStart(2, '0')}`]
  return [from < fy.start ? fy.start : from, to > fy.end ? fy.end : to]
}

const euro = (cents: number) => `${cents < 0 ? '-' : ''}${Math.floor(Math.abs(cents) / 100)},${String(Math.abs(cents) % 100).padStart(2, '0')}`
const quoted = (value: string) => `"${value.replaceAll('"', '""')}"`

/** Trial balance of the year up to the last day, to compare on the other side. */
export function trialSheet(db: Db, client: Client, fy: FiscalYear, to: string): Uint8Array {
  const chart = getChart(db, client)
  const rows = [...balances(db, client.id, fy, { to }).values()].sort((a, b) => a.account.length - b.account.length || a.account.localeCompare(b.account))
  return toWindows1252(['Konto;Bezeichnung;EB-Wert;Soll;Haben;Saldo', ...rows.map((b) => `${b.account};${quoted(chart.get(b.account)?.name ?? '')};${euro(b.opening)};${euro(b.debit)};${euro(b.credit)};${euro(b.balance)}`), ''].join('\r\n'))
}
/** For the person on the other side. */
function readMe(client: Client, fy: FiscalYear, plan: ExportPlan, to: string): Uint8Array {
  const width = Math.max(...plan.files.map((f) => f.name.length)) + 2
  return toWindows1252([
    `${client.name}, Mandant ${client.number}, Wirtschaftsjahr ${fy.name}`, '', `${'Datei'.padEnd(width)}${'Zeilen'.padStart(8)}${'Summe Umsatz'.padStart(18)}`,
    ...plan.files.map((f) => `${f.name.padEnd(width)}${String(f.rows).padStart(8)}${(f.category === 21 ? euro(f.total) : '').padStart(18)}`), '',
    ...plan.notes.map((n) => `- ${n.text}`), '',
    `Summen_und_Salden_${to}.csv zeigt alle Salden bis ${formatDate(to)}. Soll ist positiv, Haben negativ.`,
    'DATEV ist eine Marke der DATEV eG. OpenKanzlei steht mit ihr in keiner Verbindung.', '',
  ].join('\r\n'))
}

export function runExport(db: Db, client: Client, user: User, o: ExportOptions): { id: number; name: string; files: number; rows: number } {
  const plan = planExport(db, client, user, o)
  if (plan.files.length === 0) throw new AppError(plan.skipped ? 'Seit der letzten Übergabe hat sich nichts geändert.' : 'Für diese Auswahl gibt es nichts zu übergeben.')
  const fy = fiscalYear(db, client.id, o.fiscalYearId)
  const files = { ...Object.fromEntries(plan.files.map((f) => [f.name, f.bytes])), [`Summen_und_Salden_${o.to}.csv`]: trialSheet(db, client, fy, o.to), 'Lies mich.txt': readMe(client, fy, plan, o.to) }
  const span = o.from === fy.start && o.to === fy.end ? fy.name : o.from.slice(0, 7) === o.to.slice(0, 7) ? o.from.slice(0, 7) : `${o.from.slice(0, 7)}_${o.to.slice(0, 7)}`
  const name = `DATEV-Format_${client.number}_${span}.zip`
  const bookings = plan.files.filter((f) => f.category === 21)
  const id = db.insert('exchangeExports', {
    clientId: client.id, fiscalYearId: fy.id, kind: 'datev', name, options: JSON.stringify(o), files: JSON.stringify(plan.files.map(({ bytes: _, ...f }) => f)), notes: JSON.stringify(plan.notes),
    count: sum(plan.files.map((f) => f.rows)), total: sum(bookings.map((f) => f.total)), sha: saveBytes(db, zipFiles(files)), createdAt: new Date().toISOString(), createdBy: user.id,
  })
  for (const s of plan.sent) db.run('INSERT INTO exchangeSent (exportId, clientId, entity, key, data) VALUES (?, ?, ?, ?, ?)', [id, client.id, s.entity, s.key, s.data])
  return { id, name, files: plan.files.length, rows: sum(plan.files.map((f) => f.rows)) }
}

export const describeRange = (o: ExportOptions): string => (o.from.slice(0, 7) === o.to.slice(0, 7) ? formatMonth(o.from) : `${formatDate(o.from)} bis ${formatDate(o.to)}`)
