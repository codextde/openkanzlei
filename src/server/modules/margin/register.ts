import type { TableCell } from 'pdfmake/interfaces'
import { csvText } from '../../../core/csv.ts'
import { formatDate, year as yearOf } from '../../../core/dates.ts'
import { formatCents, formatEuro, sum } from '../../../core/money.ts'
import { marginLimit, marginOf, taxedTrips, totalLabel } from '../../../core/vat/margin.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { type GoodsRow, goodsList, kindLabel, sources } from './goods.ts'
import { dealsOf, getItems, marginSettings, totalIn, totalRows, totalYear } from './goodsTax.ts'
import { accountOf } from './books.ts'
import { tripList, type TripView } from './trips.ts'
import { getTrips, tripSteps } from './tripsTax.ts'

export const schemes: Record<GoodsRow['deals'][number]['scheme'], string> = { single: 'Einzeldifferenz', total: 'Gesamtdifferenz', flat: 'Pauschalmarge 30 %', normal: 'Mit Umsatzsteuer' }

interface RegisterRow {
  item: GoodsRow
  deal: GoodsRow['deals'][number] | null
}
/** The pieces of a year: bought, sold or given back in it, or still there at its end (§ 25a Abs. 6 UStG). */
export function goodsRegister(db: Db, client: Client, year: number): RegisterRow[] {
  return goodsList(db, client).flatMap((r): RegisterRow[] => {
    if (yearOf(r.boughtOn) > year) return []
    const deals = r.deals.filter((d) => yearOf(d.date) === year)
    if (deals.length) return deals.map((deal) => ({ item: r, deal }))
    const before = !r.lot && r.deals.some((d) => yearOf(d.date) < year && !d.cancelled)
    return before || (r.goneOn && yearOf(r.goneOn) < year) ? [] : [{ item: r, deal: null }]
  })
}

/**
 * Tax out of margins as the register has it beside what stands in the books of the year, tax included. What was booked in a later year
 * because the return of its own was filed counts where it belongs.
 */
export function marginCheck(db: Db, client: Client, year: number): { register: number; books: number; account: string } {
  if (client.vatMethod === 'none') return { register: 0, books: 0, account: '' }
  const account = accountOf(db, client)('taxed')
  const items = getItems(db, client.id)
  const deals = dealsOf(db, client, items)
  const steps = new Map<string, { date: string; amount: number }>([
    ...deals.filter((d) => !d.total).flatMap((d) => d.steps.map((s) => [`margin:sale:${d.sale.id}:${s.key}`, s] as const)),
    ...totalRows(db, client, items, deals).map((t) => [`margin:total:${t.period}${t.of ? `:${t.of}` : ''}`, { date: t.period, amount: t.margin }] as const),
    ...getTrips(db, client.id).flatMap((t) => tripSteps(db, client, t).flatMap((s) => [[`margin:trip:${t.id}:${s.key}:taxable`, { date: s.date, amount: s.change.taxable }], [`margin:trip:${t.id}:${s.key}:advanceTaxable`, { date: s.date, amount: s.change.advanceTaxable }]] as const)),
  ])
  const entries = db.all<{ origin: string | null; date: string; amount: number }>(
    `SELECT e.origin, e.date, SUM(p.credit - p.debit) AS amount FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND (p.date BETWEEN ? AND ? OR e.origin GLOB 'margin:*') AND p.phase <> 'open' AND p.book IN ('all','hgb') AND p.vatRole IN ('base','out')
       AND (e.origin GLOB '${taxedTrips}' OR EXISTS (SELECT 1 FROM postings b WHERE b.entryId = p.entryId AND b.account = ?)) GROUP BY e.id`,
    [client.id, `${year}-01-01`, `${year}-12-31`, account],
  )
  return {
    account,
    register: sum([...steps.values()].filter((s) => yearOf(s.date) === year).map((s) => s.amount)),
    books: sum(entries.filter((e) => yearOf(steps.get(e.origin ?? '')?.date ?? e.date) === year).map((e) => e.amount)),
  }
}

const th = (labels: string[], left: number): TableCell[] => labels.map((text, i) => ({ text, style: 'th', alignment: i < left ? 'left' : 'right' }))
const small = (text: string): TableCell => ({ text, fontSize: 8 })

export function goodsPdf(db: Db, client: Client, year: number): Promise<Uint8Array> {
  const rows = goodsRegister(db, client, year)
  const total = totalIn(marginSettings(client), year)
  const totals = totalYear(db, client, year)
  const taxed = rows.flatMap((r) => (r.deal?.net != null && r.deal.scheme !== 'normal' ? [r.deal] : []))
  return reportPdf(db, client, {
    title: `Differenzbesteuerung ${year}`, landscape: true,
    subtitle: `Aufzeichnungen nach § 25a Abs. 6 UStG. ${total ? `Gesamtdifferenz für Einkaufspreise bis ${formatEuro(marginLimit(`${year}-12-31`))}` : 'Einzeldifferenz'}`,
    content: [
      rows.length === 0 ? { text: 'In diesem Jahr gab es keine Ware.', style: 'muted' } : {
        table: {
          headerRows: 1, dontBreakRows: true, widths: [58, '*', 44, 84, 56, 44, 84, 56, 52, 52, 48],
          body: [
            th(['Nummer', 'Gegenstand', 'Ankauf', 'Verkäufer', 'Einkaufspreis', 'Verkauf', 'Käufer, Beleg', 'Verkaufspreis', 'Differenz', 'Bemessung', 'Steuer'], 4),
            ...rows.map(({ item: r, deal: d }): TableCell[] => [
              small(r.number), { stack: [r.name, { text: `${kindLabel(r.kind)}${r.lot ? ', Posten' : ''}${d ? `, ${schemes[d.scheme]}` : ''}${r.goneOn ? `, ${r.goneWhy === 'private' ? 'entnommen' : 'verloren'} ${formatDate(r.goneOn)}` : ''}`, style: 'muted' }] },
              small(formatDate(r.boughtOn)), small(r.seller ?? sources[r.source]), moneyCell(r.price),
              small(d ? formatDate(d.date) : ''), small(d ? [d.buyer, d.number, d.cancelled ? 'storniert' : null].filter(Boolean).join(', ') : ''), moneyCell(d ? d.price : null), moneyCell(d?.margin), moneyCell(d?.scheme === 'total' ? null : d?.net), moneyCell(d?.scheme === 'total' ? null : d?.tax),
            ]),
            [{ text: 'Summe der Einzeldifferenzen', colSpan: 8, bold: true }, ...Array<TableCell>(7).fill(''), moneyCell(sum(taxed.map((d) => d.margin!)), { bold: true }), moneyCell(sum(taxed.map((d) => d.net!)), { bold: true }), moneyCell(sum(taxed.map((d) => d.tax!)), { bold: true })],
          ],
        },
        layout: plainTable,
      },
      ...(totals.length ? [
        { text: 'Gesamtdifferenz je Besteuerungszeitraum (§ 25a Abs. 4 UStG)', style: 'h2' },
        { table: { headerRows: 1, widths: ['*', 90, 90, 90, 90, 90, 80], body: [th(['Zeitraum', 'Verkäufe', 'Einkäufe', 'Unterschied', 'Zu versteuern', 'Bemessung', 'Steuer'], 1), ...totals.map((t): TableCell[] => { const m = marginOf(t.margin); return [totalLabel(t), moneyCell(t.sales), moneyCell(t.purchases), moneyCell(t.difference), moneyCell(t.margin), moneyCell(m.net), moneyCell(m.tax)] })] }, layout: plainTable },
      ] : []),
    ],
  })
}

const csv = (rows: (string | number | null)[][]) => `\ufeff${rows.map((r) => r.map((v) => (v === null ? '' : typeof v === 'number' ? formatCents(v).replace(/\./g, '') : csvText(v))).join(';')).join('\r\n')}\r\n`
export const goodsCsv = (db: Db, client: Client, year: number): string => csv([
  ['Nummer', 'Gegenstand', 'Art', 'Herkunft', 'Ankauf am', 'Verkäufer', 'Einkaufspreis', 'Verkauf am', 'Käufer', 'Beleg', 'Verkaufspreis', 'Verfahren', 'Differenz', 'Bemessungsgrundlage', 'Steuer', 'Bemerkung'],
  ...goodsRegister(db, client, year).map(({ item: r, deal: d }) => [
    r.number, r.name, kindLabel(r.kind), sources[r.source], formatDate(r.boughtOn), r.seller, r.price, d && formatDate(d.date), d && d.buyer, d && d.number, d && d.price, d && schemes[d.scheme], d && d.margin, d && d.net, d && d.tax,
    [d?.cancelled ? 'storniert' : null, r.goneOn ? `${r.goneWhy === 'private' ? 'entnommen' : 'verloren'} am ${formatDate(r.goneOn)}` : null, r.note].filter(Boolean).join(', '),
  ]),
  ...totalYear(db, client, year).map((t) => ['', `Gesamtdifferenz ${totalLabel(t)}`, '', '', '', '', t.purchases, '', '', '', t.sales, schemes.total, t.margin, marginOf(t.margin).net, marginOf(t.margin).tax, '']),
])

const ended = (db: Db, client: Client, year: number) => tripList(db, client, year).filter((t) => yearOf(t.endsOn) === year)
const figures = (t: TripView) => (t.over ? t.real : t.planned)
export function tripsPdf(db: Db, client: Client, year: number): Promise<Uint8Array> {
  const trips = ended(db, client, year)
  const costKinds = { transport: 'Beförderung', lodging: 'Unterkunft', meals: 'Verpflegung', guide: 'Betreuung', other: 'Sonstiges' }
  return reportPdf(db, client, {
    title: `Margenbesteuerung der Reisen ${year}`, landscape: true, subtitle: 'Aufzeichnungen nach § 25 Abs. 5 UStG, Reisen mit Ende in diesem Jahr',
    content: trips.length === 0 ? [{ text: 'In diesem Jahr ging keine Reise zu Ende.', style: 'muted' }] : [
      {
        table: {
          headerRows: 1, dontBreakRows: true, widths: [58, '*', 74, 60, 58, 60, 56, 56, 56, 48],
          body: [
            th(['Nummer', 'Reise', 'Zeitraum', 'Reisepreise', 'Eigene Leistung', 'Vorleistungen', 'Marge', 'Steuerfrei', 'Bemessung', 'Steuer'], 3),
            ...trips.map((t): TableCell[] => { const m = figures(t); return [small(t.number), { stack: [t.name, { text: `${t.persons ? `${t.persons} Reisende` : ''}${t.over ? '' : `${t.persons ? ', ' : ''}noch nicht beendet, geplante Zahlen`}`, style: 'muted' }] }, small(`${formatDate(t.startsOn)} – ${formatDate(t.endsOn)}`), moneyCell(t.over ? t.sold : t.price), moneyCell(m.ownPart), moneyCell(m.costs), moneyCell(m.margin), moneyCell(m.free), moneyCell(m.net), moneyCell(m.tax)] }),
            [{ text: 'Summe', colSpan: 3, bold: true }, '', '', ...[(t: TripView) => (t.over ? t.sold : t.price), (t: TripView) => figures(t).ownPart, (t: TripView) => figures(t).costs, (t: TripView) => figures(t).margin, (t: TripView) => figures(t).free, (t: TripView) => figures(t).net, (t: TripView) => figures(t).tax].map((of) => moneyCell(sum(trips.map(of)), { bold: true }))],
          ],
        },
        layout: plainTable,
      },
      ...(trips.some((t) => t.customers.length) ? [
        { text: 'Marge je Kunde (Abschnitt 25.3 Abs. 1 UStAE)', style: 'h2' },
        {
          table: {
            headerRows: 1, dontBreakRows: true, widths: [58, '*', 48, 60, 58, 60, 56, 56, 56, 48],
            body: [
              th(['Reise', 'Kunde', 'Personen', 'Preis', 'Eigene Leistung', 'Vorleistungen', 'Marge', 'Steuerfrei', 'Bemessung', 'Steuer'], 2),
              ...trips.flatMap((t) => t.customers.map((k): TableCell[] => [small(t.number), { stack: [k.name ?? '–', { text: k.number ?? '', style: 'muted' }] }, { text: String(k.persons), alignment: 'right' }, ...[k.price, k.ownPart, k.costs, k.margin, k.free, k.net, k.tax].map((n) => moneyCell(n))])),
            ],
          },
          layout: plainTable,
        },
      ] : []),
      { text: 'Reisevorleistungen', style: 'h2' },
      {
        table: {
          headerRows: 1, widths: [58, '*', 90, 60, 90, 80, 80],
          body: [th(['Reise', 'Leistungsträger', 'Leistung', 'Datum', 'Außerhalb der EU', 'Geplant', 'Berechnet'], 4), ...trips.flatMap((t) => t.costs.map((c): TableCell[] => [small(t.number), c.bookingId ? { stack: [c.supplier, { text: `nur ${t.bookings.find((b) => b.id === c.bookingId)?.buyer ?? 'für einen Kunden'}`, style: 'muted' }] } : c.supplier, costKinds[c.kind], c.date ? formatDate(c.date) : '', { text: `${String(c.outside).replace('.', ',')} %`, alignment: 'right' }, moneyCell(c.planned), moneyCell(c.amount)]))],
        },
        layout: plainTable,
      },
    ],
  })
}
export const tripsCsv = (db: Db, client: Client, year: number): string => csv([
  ['Nummer', 'Reise', 'Beginn', 'Ende', 'Reisende', 'Reisepreise', 'Eigene Leistung', 'Reisevorleistungen', 'Marge', 'Steuerfrei § 25 Abs. 2', 'Bemessungsgrundlage', 'Steuer', 'Stand'],
  ...ended(db, client, year).map((t) => { const m = figures(t); return [t.number, t.name, formatDate(t.startsOn), formatDate(t.endsOn), String(t.persons), t.over ? t.sold : t.price, m.ownPart, m.costs, m.margin, m.free, m.net, m.tax, t.over ? 'beendet' : 'geplant'] }),
])
/** The same trips, one line for each customer. */
export const customersCsv = (db: Db, client: Client, year: number): string => csv([
  ['Nummer', 'Reise', 'Ende', 'Kunde', 'Beleg', 'Personen', 'Preis', 'Eigene Leistung', 'Reisevorleistungen', 'Marge', 'Steuerfrei § 25 Abs. 2', 'Bemessungsgrundlage', 'Steuer', 'Stand'],
  ...ended(db, client, year).flatMap((t) => t.customers.map((k) => [t.number, t.name, formatDate(t.endsOn), k.name, k.number, String(k.persons), k.price, k.ownPart, k.costs, k.margin, k.free, k.net, k.tax, t.over ? 'beendet' : 'geplant'])),
])
