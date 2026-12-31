import { formatDate } from '../../../../core/dates.ts'
import { profitMethods } from '../../../../core/industry/farming/year.ts'
import { formatEuro, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, fileResponse, type RouteCtx } from '../../../module.ts'
import type { Sheet } from '../../../xlsx.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { type Report, sendReport } from '../output.ts'
import { csv } from '../../system/csv.ts'
import { requirePack } from '../store.ts'
import { cropsView } from './crops.ts'
import { herdView } from './herds.ts'
import { landView, placeOf } from './land.ts'
import { profitView } from './profit.ts'
import { stockView } from './stock.ts'
import { vatView } from './vat.ts'

const money = (label: string) => ({ label, type: 'money' as const, width: 16 })
const count = (label: string) => ({ label, type: 'number' as const, width: 12 })
const date = (label: string) => ({ label, type: 'date' as const, width: 12 })
const text = (label: string, width = 24) => ({ label, width })
const held = { own: 'Eigen', leased: 'Gepachtet', out: 'Verpachtet' }

type Maker = (db: Db, client: Client, fy: FiscalYear) => Omit<Report, 'subtitle'>

const vat: Maker = (db, client, fy) => {
  const v = vatView(db, client, fy)
  const total = (key: 'other' | 'forest' | 'drinks' | 'base' | 'tax' | 'booked') => sum(v.periods.map((p) => p[key]))
  const c = v.comparison
  return {
    file: 'Durchschnittssaetze', title: 'Umsatzsteuer nach § 24 UStG', landscape: true,
    sheets: [
      {
        name: 'Umsätze', title: [client.name, `Umsätze nach § 24 UStG ${fy.name}`], bold: [v.periods.length],
        columns: [text('Zeitraum', 20), money('Erzeugnisse und Dienste'), money('Forst'), money('Getränke, Sägewerk'), money('Kz 76 netto'), money('Kz 80 Steuer'), money('Gebucht')],
        rows: [...v.periods.map((p) => [p.label, p.other, p.forest, p.drinks, p.base, p.tax, p.booked]), ['Summe', total('other'), total('forest'), total('drinks'), total('base'), total('tax'), total('booked')]],
      },
      {
        name: 'Vergleich', bold: [2, 5, 6], columns: [text('', 60), money('Betrag')],
        rows: [
          ['Umsatz mit Durchschnittssatz', c.gross], ['Steuer auf Getränke', -c.declared], ['Bleibt mit Durchschnittssatz', c.flat], ['Umsatz ohne Steuer bei Regelbesteuerung', c.regularNet], ['Vorsteuer', c.inputTax], ['Bleibt bei Regelbesteuerung', c.regular],
          [c.advantage >= 0 ? 'Vorteil Durchschnittssatz' : 'Vorteil Regelbesteuerung', Math.abs(c.advantage)],
        ],
      },
    ],
  }
}

const land: Maker = (db, client, fy) => {
  const v = landView(db, client, fy)
  return {
    file: 'Flaechen', title: 'Flächenverzeichnis', landscape: true,
    sheets: [
      {
        name: 'Flächen', title: [client.name, `Flächen am ${formatDate(v.day)}`], bold: [v.rows.length],
        columns: [text('Bezeichnung', 24), text('Lage', 44), count('ha'), text('Nutzung', 20), text('Besitz', 12), text('Partner', 24), money('Pacht je ha'), date('Bis'), money(`Pacht ${fy.name}`)],
        rows: [...v.rows.map((p) => [p.name, placeOf(p), p.area, p.useLabel, held[p.held], p.partner, p.rent, p.until, p.held === 'own' ? null : p.rentYear]), ['Bewirtschaftet', '', v.sums.farmed, '', '', '', null, null, v.lease.due]],
      },
      { name: 'Förderung', columns: [text('Art', 50), text('Antragsjahr', 12), text('Hinweis', 26), date('Ausgezahlt'), money('Betrag')], rows: v.payments.map((p) => [p.label, String(p.year), p.notes, p.paidOn, p.amount]) },
    ],
  }
}

const herds: Maker = (db, client, fy) => {
  const v = herdView(db, client, fy)
  const branches: Sheet['rows'] = v.result.branches.map((b) => [b.label, b.names.join(', '), b.units, b.farm ? 'Landwirtschaft' : 'Gewerbe'])
  return {
    file: 'Vieheinheiten', title: 'Tierbestand und Vieheinheiten', landscape: true,
    sheets: [
      {
        name: 'Bestand', title: [client.name, `Tiere vom ${formatDate(fy.start)} bis ${formatDate(v.to)}`], bold: [v.herds.length],
        columns: [text('Gruppe', 24), text('Tierart (Anlage 34 BewG)', 44), count('Bestand'), count('Durchschnitt'), count('Erzeugt'), count('Verluste'), count('Vieheinheiten')],
        rows: [...v.herds.map((h) => [h.name, h.animalLabel, h.now, h.average, h.produced, h.losses, h.units]), ['Summe', '', null, null, null, null, v.result.units]],
      },
      { name: 'Grenze', columns: [text('Zweig', 32), text('Gruppen', 44), count('Vieheinheiten'), text('Einordnung', 18)], rows: [...branches, [`Grenze bei ${v.hectares.toLocaleString('de-DE')} ha (§ 241 BewG)`, '', v.result.limit, '']], bold: [branches.length] },
    ],
  }
}

const stock: Maker = (db, client, fy) => {
  const v = stockView(db, client, fy)
  const rows: Sheet['rows'] = []
  const bold: number[] = []
  for (const k of v.kinds) {
    const own = v.rows.filter((r) => r.kind === k.kind)
    if (!own.length) continue
    for (const r of own) rows.push([`  ${r.name}`, r.quantity, r.unit, r.value, r.total])
    bold.push(rows.length)
    rows.push([k.label, null, '', null, k.total])
  }
  return { file: 'Inventar', title: 'Inventar Tiere und Vorräte', sheets: [{ name: 'Inventar', title: [client.name, `Inventar zum ${formatDate(fy.end)}`], bold, columns: [text('Position', 40), count('Menge'), text('Einheit', 10), money('Wert je Einheit'), money('Wert')], rows }] }
}

const profit: Maker = (db, client, fy) => {
  const v = profitView(db, client, fy)
  return {
    file: 'Gewinn_Landwirtschaft', title: 'Gewinn aus Land- und Forstwirtschaft',
    sheets: [
      { name: 'Voraussetzungen § 13a EStG', title: [client.name, `Gewinn nach Durchschnittssätzen ${fy.name}`], columns: [text('Voraussetzung', 44), text('Stand', 60), text('Erfüllt', 10)], rows: v.average.conditions.map((c) => [c.label, c.text, c.ok ? 'Ja' : 'Nein']) },
      { name: 'Berechnung nach Anlage 1a EStG', bold: [v.average.lines.length], columns: [text('Teil', 32), text('Rechnung', 60), money('Betrag')], rows: [...v.average.lines.map((l) => [l.label, l.detail, l.amount]), ['Gewinn nach Durchschnittssätzen', v.average.allowed ? '' : 'Nur zum Vergleich, nicht zulässig', v.average.profit]] },
      {
        name: 'Aufteilung auf Kalenderjahre', columns: [text('Kalenderjahr (§ 4a EStG)', 32), text('Anteile', 60), money('Gewinn')],
        rows: [[`Grundlage ${fy.name}`, profitMethods[v.method], v.profit] as Sheet['rows'][number]].concat(v.shares.map((s) => [String(s.year), [...s.parts.map((p) => `${p.months} von ${p.of} Monaten ${formatDate(p.start)} bis ${formatDate(p.end)}: ${formatEuro(p.amount)}`), ...(s.gains ? [`Veräußerungsgewinne ${formatEuro(s.gains)}`] : [])].join('; '), s.total])),
      },
    ],
  }
}

const crops: Maker = (db, client, fy) => {
  const v = cropsView(db, client, fy)
  return {
    file: 'Anbauverzeichnis', title: 'Anbauverzeichnis nach § 142 AO', landscape: true,
    sheets: [
      {
        name: 'Flächen', title: [client.name, `Anbauverzeichnis ${fy.name}`], bold: [v.rows.length],
        columns: [text('Fläche', 24), text('Lage', 40), count('ha'), text('Fruchtart', 24), text('Stand', 22), date('Aussaat'), date('Ernte'), text('Notiz', 24)],
        rows: [...v.rows.map((r) => [r.name, r.place, r.area, r.crop, r.extra ? 'zusätzlich im Jahr' : 'Hauptfrucht', r.sown, r.harvested, r.notes]), ['Hauptfrüchte zusammen', '', v.total, '', '', null, null, '']],
      },
      { name: 'Fruchtarten', columns: [text('Fruchtart', 40), count('ha'), count('zusätzlich ha')], rows: v.sums.map((s) => [s.crop, s.area, s.extra || null]) },
    ],
  }
}
/** One line per plot and crop, for other programs. */
const cropsCsv = (db: Db, client: Client, fy: FiscalYear): string => {
  const ha = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 4, useGrouping: false })
  return csv(['Wirtschaftsjahr', 'Fläche', 'Lage', 'Hektar', 'Fruchtart', 'Stand', 'Aussaat', 'Ernte', 'Notiz'], cropsView(db, client, fy).rows.map((r) => [fy.name, r.name, r.place, ha(r.area), r.crop, r.extra ? 'zusätzlich im Jahr' : 'Hauptfrucht', r.sown && formatDate(r.sown), r.harvested && formatDate(r.harvested), r.notes]))
}

const reports: Record<string, Maker> = { umsatzsteuer: vat, flaechen: land, anbauverzeichnis: crops, tiere: herds, inventar: stock, gewinn: profit }

export const farmingRoutes: Record<string, (c: RouteCtx) => Promise<Response>> = {
  'GET /industry/farming/:clientId/:report': async (c) => {
    const client = c.requireClient(Number(c.params.clientId), 'rewe:read')
    requirePack(c.db, client.id, 'farming')
    const make = reports[c.params.report ?? '']
    if (!make) throw new AppError('Diese Auswertung gibt es nicht.', undefined, 404)
    const fy = fiscalYear(c.db, client.id, Number(c.url.searchParams.get('fy')))
    if (c.params.report === 'anbauverzeichnis' && c.url.searchParams.get('format') === 'csv') return fileResponse(cropsCsv(c.db, client, fy), `Anbauverzeichnis_${client.number}.csv`, 'text/csv; charset=utf-8')
    return sendReport(c.db, client, { ...make(c.db, client, fy), subtitle: `Wirtschaftsjahr ${formatDate(fy.start)} bis ${formatDate(fy.end)}` }, c.url.searchParams.get('format'))
  },
}
