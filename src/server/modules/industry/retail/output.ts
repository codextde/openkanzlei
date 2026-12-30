import { endOfMonth, formatDate, formatMonth } from '../../../../core/dates.ts'
import { platforms, rowTypes } from '../../../../core/industry/retail/types.ts'
import { type Db } from '../../../db.ts'
import { AppError, type Client, type RouteCtx } from '../../../module.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { readList } from '../../documents/read/extract.ts'
import { type Report, sendReport } from '../output.ts'
import { requirePack } from '../store.ts'
import { importFile } from './import.ts'
import { settlementDetail } from './settlements.ts'
import { figuresOf } from './stock.ts'

const percent = (n: number | null) => (n === null ? '' : `${n.toLocaleString('de-DE')} %`)
const money = (label: string) => ({ label, type: 'money' as const })

function figuresReport(db: Db, client: Client, fy: FiscalYear, to: string): Report {
  const f = figuresOf(db, client, fy, to)
  const period = `${formatDate(f.from)} bis ${formatDate(f.to)}`
  return {
    file: 'Rohertrag', title: 'Rohertrag und Lager', subtitle: period, landscape: true,
    sheets: [
      {
        name: 'Rohertrag', title: [client.name, `Rohertrag ${period}, netto`], bold: [f.groups.length + (f.rest.sales || f.rest.purchases ? 1 : 0)],
        columns: [{ label: 'Warengruppe', width: 30 }, money('Umsatz'), money('Einkauf'), money('Anfangsbestand'), money('Endbestand'), money('Wareneinsatz'), money('Rohertrag'), { label: 'Spanne', width: 12 }, { label: 'Aufschlag', width: 12 }],
        rows: [
          ...f.groups.map((g) => [g.name, g.sales, g.purchases, g.opening, g.closing, g.used, g.profit, percent(g.margin), percent(g.markup)]),
          ...(f.rest.sales || f.rest.purchases ? [['Ohne Warengruppe', f.rest.sales, f.rest.purchases, null, null, f.rest.purchases, f.rest.sales - f.rest.purchases, '', '']] : []),
          ['Summe', f.total.sales, f.total.purchases, null, f.total.closing, f.total.used, f.total.profit, percent(f.total.margin), percent(f.trade?.markup ?? null)],
        ],
      },
      {
        name: 'Lager', columns: [{ label: 'Warengruppe', width: 30 }, money('Mittlerer Bestand'), { label: 'Umschlag im Jahr', type: 'number' }, { label: 'Tage im Lager', type: 'number' }, { label: 'Anteil am Umsatz', width: 18 }, { label: 'Letzter Bestand', width: 18 }],
        rows: f.groups.filter((g) => g.average !== null).map((g) => [g.name, g.average, g.turnover, g.daysInStock, percent(g.share), g.closingMonth ? formatMonth(g.closingMonth) : '']),
      },
    ],
  }
}

function settlementReport(db: Db, client: Client, id: number): Report {
  const s = settlementDetail(db, client, id)
  const rows = s.lines.map((l) => [l.date, rowTypes[l.type], l.country, l.vatRate === null ? '' : percent(l.vatRate), l.account ? `${l.account} ${s.names[l.account] ?? ''}` : '', l.amount])
  return {
    file: `Abrechnung_${s.platform}_${s.payoutId}`, title: `Abrechnung ${platforms[s.platform]} ${s.payoutId}`, subtitle: `${formatDate(s.start)} bis ${formatDate(s.end)}, Beträge in ${s.currency}`, landscape: true,
    sheets: [{
      name: 'Abrechnung', title: [client.name, `${platforms[s.platform]} ${s.payoutId}`], bold: [rows.length],
      columns: [{ label: 'Datum', type: 'date' }, { label: 'Art', width: 28 }, { label: 'Land', width: 8 }, { label: 'Satz', width: 8 }, { label: 'Konto', width: 46 }, money('Betrag')],
      rows: [...rows, [null, 'Summe der Zeilen', '', '', '', s.amount], ...s.payouts.map((p) => [p.date, p.name, '', '', `${s.transit} ${s.names[s.transit] ?? ''}`, p.amount])],
    }],
  }
}

export const retailRoutes: Record<string, (c: RouteCtx) => Promise<Response>> = {
  'POST /industry/retail/:clientId/import': async (c) => {
    const client = c.requireClient(Number(c.params.clientId), 'rewe:write')
    requirePack(c.db, client.id, 'retail')
    const file = (await c.req.formData()).get('file')
    if (!(file instanceof File)) throw new AppError('Es ist keine Datei angekommen.')
    const bytes = new Uint8Array(await file.arrayBuffer())
    const result = importFile(c.db, client, { name: file.name, mime: file.type, bytes }, await readList(bytes, 'settlements'), c.user.id)
    c.audit('import', 'retailSettlement', result.ids[0] ?? null, { file: file.name, platform: result.platform, added: result.added })
    return Response.json(result)
  },
  'GET /industry/retail/:clientId/rohertrag': async (c) => {
    const client = c.requireClient(Number(c.params.clientId), 'rewe:read')
    requirePack(c.db, client.id, 'retail')
    const q = c.url.searchParams
    const fy = fiscalYear(c.db, client.id, Number(q.get('fy')))
    const month = q.get('month') ?? ''
    return sendReport(c.db, client, figuresReport(c.db, client, fy, /^\d{4}-\d\d$/.test(month) ? endOfMonth(`${month}-01`) : fy.end), q.get('format'))
  },
  'GET /industry/retail/:clientId/abrechnung/:id': async (c) => {
    const client = c.requireClient(Number(c.params.clientId), 'rewe:read')
    requirePack(c.db, client.id, 'retail')
    return sendReport(c.db, client, settlementReport(c.db, client, Number(c.params.id)), c.url.searchParams.get('format'))
  },
}
