import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate, localDay } from '../../../core/dates.ts'
import { type Cents, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { ink, moneyCell, reportPdf } from '../../pdf.ts'
import { type Sheet, xlsx } from '../../xlsx.ts'
import { type FiscalYear, fiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { countItems } from './counts.ts'
import { loadDeductions, offBalance } from './deductions.ts'
import { electionsReport } from './elections.ts'
import { ifrsReport } from './ifrs.ts'
import { leaseObligations } from './leases.ts'
import { loanTerms } from './loans.ts'
import { addAmounts, assetSchedule, loadTracks, movementsOf, noAmounts, type ScheduleAmounts, type ScheduleRow } from './spiegel.ts'
import { reservesReport } from './reservesReport.ts'
import { bookName, calendarOf, clientBooks } from './store.ts'
import { type AssetBook, disposalKinds, mainBook, methodNames } from './types.ts'
import { accountAt, costAt, flowBetween, methodOf, planOf, planYears, type Track, valueAt, valueOut } from './valuation.ts'

export interface ReportColumn {
  label: string
  type?: 'text' | 'money' | 'date' | 'number'
  /** Share of the width in the PDF; amounts take what they need. */
  wide?: boolean
}
export interface Report {
  title: string
  subtitle: string
  columns: ReportColumn[]
  /** capture: postings without a card, which can be registered. */
  rows: { cells: (string | number | null)[]; level?: 'head' | 'sum' | 'total'; capture?: boolean }[]
  notes?: string[]
}

export const reportNames = {
  spiegel: 'Anlagenspiegel',
  inventar: 'Inventarverzeichnis',
  zugaenge: 'Zugänge',
  abgaenge: 'Abgänge',
  vorschau: 'Abschreibungsvorschau',
  aveuer: 'Anlage AVEÜR',
  versicherung: 'Versicherungswerte',
  verpflichtungen: 'Leasing und Darlehen',
  abzug: 'Abzugsbeträge und Korrekturen',
  ruecklagen: 'Steuerliche Rücklagen',
  wahlrechte: 'Verzeichnis steuerlicher Wahlrechte',
  ifrs: 'Überleitung auf IFRS',
  bewertungen: 'Bewertungen im Vergleich',
} as const
export type ReportName = keyof typeof reportNames

/** Money columns of rows, added up into one more row. */
export const addUp = (columns: ReportColumn[], rows: Report['rows'], label: string, level: 'sum' | 'total' = 'total'): Report['rows'][number] => ({
  level,
  cells: columns.map((c, i) => (i === 0 ? label : c.type === 'money' ? sum(rows.map((r) => Number(r.cells[i] ?? 0))) : null)),
})

export interface ReportScope {
  db: Db
  client: Client
  fy: FiscalYear
  book: AssetBook
}

const scheduleColumns: ReportColumn[] = [
  { label: 'Posten', wide: true }, { label: 'AK/HK Beginn', type: 'money' }, { label: 'Zugänge', type: 'money' }, { label: 'Abgänge', type: 'money' }, { label: 'Umbuchungen', type: 'money' }, { label: 'AK/HK Ende', type: 'money' },
  { label: 'AfA Beginn', type: 'money' }, { label: 'AfA des Jahres', type: 'money' }, { label: 'Zuschreibung', type: 'money' }, { label: 'AfA Abgänge', type: 'money' }, { label: 'AfA Umbuch.', type: 'money' }, { label: 'AfA Ende', type: 'money' },
  { label: 'Buchwert', type: 'money' }, { label: 'Vorjahr', type: 'money' },
]
const amountsOf = (r: ScheduleAmounts): Cents[] => [
  r.costOpening, r.costAdditions, r.costDisposals, r.costTransfers, r.costClosing, r.depreciationOpening, r.depreciationYear, r.writeUps, r.depreciationDisposals, r.depreciationTransfers, r.depreciationClosing, r.bookValue, r.previousBookValue,
]
const roman: Record<string, string> = { 'aktiva.A.I': 'I. Immaterielle Vermögensgegenstände', 'aktiva.A.II': 'II. Sachanlagen', 'aktiva.A.III': 'III. Finanzanlagen' }

function spiegel(s: ReportScope): Report {
  const list = assetSchedule(s.db, s.client.id, s.fy.id, s.book)
  const rows: Report['rows'] = []
  const add = (label: string, part: ScheduleRow[], level?: 'sum' | 'total') => rows.push({ level, cells: [label, ...amountsOf(part.reduce((a, r) => addAmounts(a, r), noAmounts()))] })
  for (const [group, label] of Object.entries(roman)) {
    const inGroup = list.filter((r) => r.position === group || r.position.startsWith(`${group}.`))
    if (!inGroup.length) continue
    rows.push({ level: 'head', cells: [label] })
    for (const position of new Set(inGroup.map((r) => r.position))) {
      const own = inGroup.filter((r) => r.position === position)
      const number = position.split('.')[3]
      rows.push({ level: 'head', cells: [`${number ? `${number}. ` : ''}${own[0]!.positionName}`] })
      for (const r of own) {
        const open = r.unregistered && amountsOf(r.unregistered)
        if (r.assets) rows.push({ cells: [`${r.account} ${r.name}`, ...amountsOf(r).map((v, i) => v - (open?.[i] ?? 0))] })
        if (open) rows.push({ cells: [`${r.account} ${r.name}, nicht im Verzeichnis`, ...open], capture: true })
      }
      if (own.length > 1) add('Zwischensumme', own, 'sum')
    }
    add(`Summe ${label.slice(label.indexOf(' ') + 1)}`, inGroup, 'sum')
  }
  add('Anlagevermögen', list, 'total')
  const special = sum(list.map((r) => r.special))
  return { title: s.book === 'hgb' ? 'Anlagenspiegel nach § 284 Abs. 3 HGB' : 'Anlagenspiegel', subtitle: `${bookName(s.client, s.book)} · Wirtschaftsjahr ${s.fy.name}`, columns: scheduleColumns, rows, notes: special ? [`In der Abschreibung des Jahres sind ${new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2 }).format(special / 100)} € Sonderabschreibungen enthalten.`] : [] }
}

const planLabel = (t: Track): string => {
  const { method } = planOf(t.asset, t.book).plan
  if (t.asset.state === 'construction') return 'im Bau'
  if (method.kind === 'linear' || method.kind === 'declining') return `${methodNames[method.kind]} ${(method.months / 12).toLocaleString('de-DE', { maximumFractionDigits: 1 })} J.`
  if (method.kind === 'building') return `${(method.rate / 100).toLocaleString('de-DE')} %`
  return methodNames[method.kind]
}

function byAccount(s: ReportScope, columns: ReportColumn[], items: { account: string; cells: (string | number | null)[] }[]): Report['rows'] {
  const chart = getChart(s.db, s.client)
  const rows: Report['rows'] = []
  for (const account of [...new Set(items.map((i) => i.account))].sort()) {
    const own = items.filter((i) => i.account === account).map((i) => ({ cells: i.cells }))
    rows.push({ level: 'head', cells: [`${account} ${chart.get(account)?.name ?? ''}`] }, ...own, addUp(columns, own, 'Summe', 'sum'))
  }
  rows.push(addUp(columns, items, 'Gesamt'))
  return rows
}

function inventar(s: ReportScope): Report {
  const columns: ReportColumn[] = [{ label: 'Nr.' }, { label: 'Bezeichnung', wide: true }, { label: 'Zugang', type: 'date' }, { label: 'Abschreibung' }, { label: 'Standort' }, { label: 'Kost.' }, { label: 'AK/HK', type: 'money' }, { label: 'Buchwert Beginn', type: 'money' }, { label: 'Zu-/Abgänge', type: 'money' }, { label: 'AfA des Jahres', type: 'money' }, { label: 'Buchwert Ende', type: 'money' }]
  const items = loadTracks(s.db, s.client.id, s.book).filter((t) => t.asset.acquired <= s.fy.end && !(t.gone && t.gone < s.fy.start) && !(t.asset.takeoverDate && t.asset.takeoverDate > s.fy.end)).map((t) => {
    const total = [...movementsOf(t, s.fy.start, s.fy.end).values()].reduce((a, b) => addAmounts(a, b), noAmounts())
    const written = total.depreciationYear - total.writeUps
    return { account: accountAt(t.asset, s.fy.end, true), cells: [t.asset.number, t.asset.name, t.asset.acquired, planLabel(t), t.asset.location, t.asset.cost1, total.costOpening + total.costAdditions, total.previousBookValue, total.bookValue - total.previousBookValue + written, written, total.bookValue] }
  })
  return { title: 'Inventarverzeichnis', subtitle: `${bookName(s.client, s.book)} · Wirtschaftsjahr ${s.fy.name}`, columns, rows: byAccount(s, columns, items) }
}

function zugaenge(s: ReportScope): Report {
  const columns: ReportColumn[] = [{ label: 'Nr.' }, { label: 'Bezeichnung', wide: true }, { label: 'Datum', type: 'date' }, { label: 'Lieferant' }, { label: 'Beleg' }, { label: 'Abschreibung' }, { label: 'Betrag', type: 'money' }]
  const items = loadTracks(s.db, s.client.id, s.book).flatMap((t) => t.moves.filter((m) => m.date >= s.fy.start && m.date <= s.fy.end && m.amount > 0).map((m) => ({
    account: accountAt(t.asset, m.date, false), cells: [t.asset.number, m.date === t.asset.acquired ? t.asset.name : `${t.asset.name} (nachträglich)`, m.date, t.asset.supplier, t.asset.documentNo, planLabel(t), m.amount],
  })))
  return { title: 'Zugänge', subtitle: `${bookName(s.client, s.book)} · Wirtschaftsjahr ${s.fy.name}`, columns, rows: byAccount(s, columns, items) }
}

function abgaenge(s: ReportScope): Report {
  const columns: ReportColumn[] = [{ label: 'Nr.' }, { label: 'Bezeichnung', wide: true }, { label: 'Datum', type: 'date' }, { label: 'Art' }, { label: 'AK/HK', type: 'money' }, { label: 'Buchwert', type: 'money' }, { label: 'Erlös netto', type: 'money' }, { label: 'Gewinn/Verlust', type: 'money' }]
  const items = loadTracks(s.db, s.client.id, s.book).filter((t) => t.asset.disposalDate && t.asset.disposalDate >= s.fy.start && t.asset.disposalDate <= s.fy.end).map((t) => {
    const cost = sum(t.moves.map((m) => m.amount))
    const net = netProceeds(t)
    const book = methodOf(t.asset, s.book) === 'pool' ? 0 : valueOut(t)
    return { account: accountAt(t.asset, t.asset.disposalDate!, true), cells: [t.asset.number, t.asset.name, t.asset.disposalDate, disposalKinds[t.asset.disposalKind!], cost, book, net, net - book] }
  })
  return { title: 'Abgänge', subtitle: `${bookName(s.client, s.book)} · Wirtschaftsjahr ${s.fy.name}`, columns, rows: byAccount(s, columns, items) }
}
/** Proceeds without VAT. */
export const netProceeds = (t: Track): Cents => t.asset.events.findLast((e) => e.type === 'disposal')?.data.net ?? t.asset.proceeds ?? 0

function vorschau(s: ReportScope): Report {
  const tracks = loadTracks(s.db, s.client.id, s.book).filter((t) => valueAt(t, s.fy.start) > 0 || t.asset.acquired >= s.fy.start)
  const calendar = calendarOf(s.db, s.client.id)
  const years = Array.from({ length: 6 }, (_, i) => calendar.shift(calendar.at(s.fy.start), i))
  const columns: ReportColumn[] = [{ label: 'Nr.' }, { label: 'Bezeichnung', wide: true }, ...years.map((y): ReportColumn => ({ label: y.name, type: 'money' })), { label: 'später', type: 'money' }]
  const items = tracks.map((t) => {
    const plan = planYears(t, years[0]!.year)
    const amount = (rows: typeof plan) => sum(rows.map((r) => r.plan + r.special + r.down - r.up))
    return { account: t.asset.account, cells: [t.asset.number, t.asset.name, ...years.map((y) => amount(plan.filter((r) => r.year === y.year))), amount(plan.filter((r) => r.year > years.at(-1)!.year))] }
  }).filter((i) => i.cells.slice(2).some(Boolean))
  return { title: 'Abschreibungsvorschau', subtitle: `${bookName(s.client, s.book)} · ab ${s.fy.name}`, columns, rows: byAccount(s, columns, items) }
}

/** Every valuation of the client side by side. */
function bewertungen(s: ReportScope): Report {
  const books = clientBooks(s.client).map((book) => ({ name: bookName(s.client, book), tracks: loadTracks(s.db, s.client.id, book) }))
  const columns: ReportColumn[] = [{ label: 'Nr.' }, { label: 'Bezeichnung', wide: true }, { label: 'AK/HK', type: 'money' }, ...books.flatMap((b): ReportColumn[] => [{ label: `${b.name}, Abschreibung`, type: 'money' }, { label: `${b.name}, Buchwert`, type: 'money' }])]
  const items = books[0]!.tracks.flatMap((t, n) => {
    if (t.asset.acquired > s.fy.end || (t.gone && t.gone < s.fy.start)) return []
    const cells = books.flatMap(({ tracks }) => {
      const flow = flowBetween(tracks[n]!, s.fy.start, s.fy.end)
      return [flow.plan + flow.special + flow.down - flow.up, valueAt(tracks[n]!, s.fy.end)]
    })
    return [{ account: accountAt(t.asset, s.fy.end, true), cells: [t.asset.number, t.asset.name, costAt(t, s.fy.end), ...cells] }]
  })
  return { title: 'Bewertungen im Vergleich', subtitle: `Wirtschaftsjahr ${s.fy.name}`, columns, rows: byAccount(s, columns, items), notes: ['Ohne eigenen Plan folgt eine Bewertung dem Hauptplan. IFRS und eigene Bewertungen werden nicht gebucht.'] }
}

const aveuerGroups: [label: string, test: (account: { hgb?: string; name: string; afa?: string }, method: string, depreciable: boolean) => boolean][] = [
  ['Grund und Boden', (a, _, d) => a.hgb === 'aktiva.A.II.1' && !d],
  ['Häusliches Arbeitszimmer', (a) => /Arbeitszimmer/.test(a.name)],
  ['Gebäude', (a) => a.hgb === 'aktiva.A.II.1'],
  ['Immaterielle Wirtschaftsgüter', (a) => (a.hgb ?? '').startsWith('aktiva.A.I.')],
  ['Sammelposten nach § 6 Abs. 2a EStG', (_, m) => m === 'pool'],
  ['Kraftfahrzeuge', (a) => /4832|6222/.test(a.afa ?? '')],
  ['Finanzanlagen', (a) => (a.hgb ?? '').startsWith('aktiva.A.III')],
  ['Andere bewegliche Wirtschaftsgüter', () => true],
]
/** Figures for the annex AVEÜR: groups of assets with the columns of the form. */
export function aveuer(s: ReportScope): Report {
  const chart = getChart(s.db, s.client)
  const columns: ReportColumn[] = [{ label: 'Gruppe', wide: true }, { label: 'AK/HK, Einlagewert zu Beginn', type: 'money' }, { label: 'Buchwert zu Beginn', type: 'money' }, { label: 'Zugänge', type: 'money' }, { label: 'Sonder-AfA § 7g Abs. 5', type: 'money' }, { label: 'AfA, Auflösung', type: 'money' }, { label: 'Abgänge zum Buchwert', type: 'money' }, { label: 'Buchwert am Ende', type: 'money' }]
  const groups = new Map<string, number[]>()
  for (const t of loadTracks(s.db, s.client.id, 'tax')) {
    if (methodOf(t.asset, 'tax') === 'immediate') continue // low-value assets have their own line in the EÜR
    const total = [...movementsOf(t, s.fy.start, s.fy.end).values()].reduce((a, b) => addAmounts(a, b), noAmounts())
    if (!total.costOpening && !total.costAdditions) continue
    const account = chart.get(accountAt(t.asset, s.fy.end, true))!
    const label = aveuerGroups.find(([, test]) => test(account, methodOf(t.asset, 'tax'), methodOf(t.asset, 'tax') !== 'none' || Boolean(account.afa)))![0]
    const written = total.depreciationYear - total.special - total.writeUps
    const row = [total.costOpening, total.previousBookValue, total.costAdditions, total.special, written, total.previousBookValue + total.costAdditions - total.special - written - total.bookValue, total.bookValue]
    groups.set(label, (groups.get(label) ?? row.map(() => 0)).map((v, i) => v + row[i]!))
  }
  const rows = aveuerGroups.filter(([label]) => groups.has(label)).map(([label]) => ({ cells: [label, ...groups.get(label)!] }))
  return { title: 'Anlage AVEÜR', subtitle: `Anlageverzeichnis zur Einnahmenüberschussrechnung ${s.fy.name}`, columns, rows: [...rows, addUp(columns, rows, 'Summe')], notes: ['Zugänge sind um Herabsetzungen nach § 7g Abs. 2 EStG gemindert. Sofort abgeschriebene geringwertige Wirtschaftsgüter stehen in einer eigenen Zeile der Anlage EÜR.'] }
}

function versicherung(s: ReportScope): Report {
  const columns: ReportColumn[] = [{ label: 'Nr.' }, { label: 'Bezeichnung', wide: true }, { label: 'Standort' }, { label: 'Zugang', type: 'date' }, { label: 'AK/HK', type: 'money' }, { label: 'Buchwert', type: 'money' }, { label: 'Versicherungswert', type: 'money' }]
  const items = loadTracks(s.db, s.client.id, s.book).filter((t) => t.asset.state !== 'disposed' && t.asset.acquired <= s.fy.end && !['land', 'financial', 'goodwill', 'intangible'].includes(t.asset.type)).map((t) => ({
    account: t.asset.account, cells: [t.asset.number, t.asset.name, t.asset.location, t.asset.acquired, sum(t.moves.map((m) => m.amount)), valueAt(t, s.fy.end), t.asset.insured ?? sum(t.moves.map((m) => m.amount))],
  }))
  return { title: 'Versicherungswerte', subtitle: `Stand ${formatDate(s.fy.end)}`, columns, rows: byAccount(s, columns, items), notes: ['Wo kein Versicherungswert hinterlegt ist, stehen die Anschaffungskosten.'] }
}

function verpflichtungen(s: ReportScope): Report {
  const columns: ReportColumn[] = [{ label: 'Vertrag', wide: true }, { label: 'Partner', wide: true }, { label: 'bis 1 Jahr', type: 'money' }, { label: '1 bis 5 Jahre', type: 'money' }, { label: 'über 5 Jahre', type: 'money' }, { label: 'Gesamt', type: 'money' }, { label: 'besichert', type: 'money' }]
  const loans = loanTerms(s.db, s.client.id, s.fy.end).map((l) => ({ cells: [`${l.account} ${l.name}`, l.lender, l.upTo1, l.from1To5, l.over5, l.total, l.secured] }))
  const leases = leaseObligations(s.db, s.client.id, s.fy.end).map((l) => ({ cells: [l.name, l.lessor, l.upTo1, l.from1To5, l.over5, l.total, null] }))
  const rows: Report['rows'] = [
    ...(loans.length ? [{ level: 'head' as const, cells: ['Darlehen nach Restlaufzeit'] }, ...loans, addUp(columns, loans, 'Summe Darlehen', 'sum')] : []),
    ...(leases.length ? [{ level: 'head' as const, cells: ['Nicht bilanzierte Verpflichtungen aus Leasing (§ 285 Nr. 3a HGB)'] }, ...leases, addUp(columns, leases, 'Summe Leasing', 'sum')] : []),
  ]
  return { title: 'Leasing und Darlehen', subtitle: `Stand ${formatDate(s.fy.end)}`, columns, rows }
}

function abzug(s: ReportScope): Report {
  const columns: ReportColumn[] = [{ label: 'Vorgang', wide: true }, { label: 'Vorschrift' }, { label: 'Wirkung auf den Gewinn', type: 'money' }]
  const off = offBalance(s.db, s.client.id, s.fy.id).map((r) => ({ cells: [r.label, r.law, r.amount] }))
  const open = loadDeductions(s.db, s.client.id).filter((d) => d.open > 0).map((d) => ({ cells: [`${d.name}, gebildet ${d.yearName}`, `verwenden bis ${formatDate(d.to)}`, d.open] }))
  return {
    title: `Korrekturen außerhalb der ${mainBook(s.client) === 'hgb' ? 'Bilanz' : 'Gewinnermittlung'}`, subtitle: `Investitionsabzugsbeträge und Rücklagen, ${s.fy.name}`, columns,
    rows: [{ level: 'head', cells: [`Korrekturen ${s.fy.name}`] }, ...off, addUp(columns, off, 'Summe der Korrekturen', 'sum'), ...(open.length ? [{ level: 'head' as const, cells: ['Noch offene Beträge'] }, ...open, addUp(columns, open, 'Summe offen', 'sum')] : [])],
  }
}

/** Full depreciation plan of one asset. */
export function planReport(db: Db, client: Client, t: Track, until: number): Report {
  const columns: ReportColumn[] = [{ label: 'Jahr' }, { label: 'Methode', wide: true }, { label: 'Buchwert Beginn', type: 'money' }, { label: 'Zugänge', type: 'money' }, { label: 'Abschreibung', type: 'money' }, { label: 'Sonder-AfA', type: 'money' }, { label: 'außerplanmäßig', type: 'money' }, { label: 'Abgang', type: 'money' }, { label: 'Buchwert Ende', type: 'money' }]
  const rows = planYears(t, until).map((y) => ({ cells: [y.name, y.method, y.opening, y.additions - y.reduction, y.plan, y.special, y.down - y.up, y.disposed, y.closing] }))
  return { title: `Abschreibungsplan ${t.asset.number}`, subtitle: `${t.asset.name} · ${bookName(client, t.book)} · Konto ${t.asset.account} ${getChart(db, client).get(t.asset.account)?.name ?? ''}`, columns, rows }
}

const builders: Record<ReportName, (s: ReportScope) => Report> = { spiegel, inventar, zugaenge, abgaenge, vorschau, aveuer, versicherung, verpflichtungen, abzug, ruecklagen: reservesReport, wahlrechte: electionsReport, ifrs: ifrsReport, bewertungen }
export function buildReport(db: Db, client: Client, name: ReportName, fiscalYearId: number, book: AssetBook): Report {
  return builders[name]({ db, client, fy: fiscalYear(db, client.id, fiscalYearId), book })
}

export function countReport(db: Db, client: Client, id: number): Report {
  const count = db.one<{ id: number; name: string; date: string; status: 'open' | 'closed'; createdAt: string; closedAt: string | null }>('SELECT id, name, date, status, createdAt, closedAt FROM assetCounts WHERE id = ? AND clientId = ?', [id, client.id])
  if (!count) throw new AppError('Diese Inventur gibt es nicht.', undefined, 404)
  const items = countItems(db, client.id, count)
  const columns: ReportColumn[] = [{ label: 'Nr.' }, { label: 'Bezeichnung', wide: true }, { label: 'Ergebnis' }, { label: 'Standort' }, { label: 'Zustand' }, { label: 'Bemerkung' }, { label: 'Geprüft am', type: 'date' }, { label: 'von' }]
  const place = (i: (typeof items)[number]) => (i.location && i.expected && i.location !== i.expected ? `${i.location} (bisher ${i.expected})` : (i.location ?? i.expected))
  return {
    title: `Inventurprotokoll ${count.name}`, subtitle: `Stichtag ${formatDate(count.date)} · ${count.status === 'closed' ? 'abgeschlossen' : 'noch offen'}`, columns,
    rows: items.map((i) => ({ cells: [i.number, i.name, i.result === 'found' ? 'vorhanden' : i.result === 'missing' ? 'nicht gefunden' : 'offen', place(i), i.condition, i.note, localDay(i.at) ?? null, i.by] })),
    notes: [`${items.length} Anlagen, davon ${items.filter((i) => i.result === 'found').length} vorhanden und ${items.filter((i) => i.result === 'missing').length} nicht gefunden.`],
  }
}

export function reportXlsx(client: Client, r: Report): Uint8Array {
  const sheet: Sheet = { name: r.title, title: [r.title, `${client.name} · ${r.subtitle}`], columns: r.columns.map((c) => ({ label: c.label, type: c.type, width: c.wide ? 40 : undefined })), rows: r.rows.map((x) => x.cells), bold: r.rows.flatMap((x, i) => (x.level ? [i] : [])) }
  return xlsx([sheet])
}

export function reportToPdf(db: Db, client: Client, r: Report): Promise<Uint8Array> {
  const count = r.columns.filter((c) => c.type === 'money').length
  const landscape = r.columns.length > 7
  const size = count > 10 ? 6 : r.columns.length > 9 ? 7 : 8
  const cell = (value: string | number | null | undefined, column: ReportColumn, extra: Record<string, unknown>): TableCell => {
    if (column.type === 'money' && typeof value === 'number') return moneyCell(value, extra)
    return { text: value === null || value === undefined ? '' : column.type === 'date' ? formatDate(String(value)) : String(value), ...extra }
  }
  const body: TableCell[][] = [
    r.columns.map((c) => ({ text: c.label, style: 'th', fontSize: size, alignment: c.type === 'money' ? 'right' : 'left' })),
    ...r.rows.map((row): TableCell[] => {
      if (row.level === 'head') return [{ text: String(row.cells[0]), bold: true, colSpan: r.columns.length, margin: [0, 4, 0, 0] }, ...r.columns.slice(1).map(() => ({}))]
      const extra = row.level ? { bold: true, ...(row.level === 'total' ? { fillColor: ink.soft } : {}) } : {}
      return r.columns.map((c, i) => cell(row.cells[i], c, extra))
    }),
  ]
  const content: Content = [
    { fontSize: size, table: { headerRows: 1, widths: r.columns.map((c) => (c.wide ? '*' : 'auto')), body }, layout: { hLineWidth: (i: number) => (i === 0 ? 0 : 0.5), vLineWidth: () => 0, hLineColor: () => ink.line, paddingLeft: (i: number) => (i ? 3 : 0), paddingRight: () => 3, paddingTop: () => 2, paddingBottom: () => 2 } },
    ...(r.notes ?? []).map((text): Content => ({ text, style: 'muted', margin: [0, 8, 0, 0] })),
  ]
  return reportPdf(db, client, { title: r.title, subtitle: r.subtitle, content, landscape })
}
