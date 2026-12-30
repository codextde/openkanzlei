import { endOfMonth, formatDate, formatMonth } from '../../../../core/dates.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, type RouteCtx } from '../../../module.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { type Report, sendReport } from '../output.ts'
import { requirePack } from '../store.ts'
import { overview } from './books.ts'
import { monthRows } from './months.ts'
import { hotelOf } from './settings.ts'
import { wrongRates } from './rates.ts'

const percent = (n: number | null) => (n === null ? '' : `${n.toLocaleString('de-DE')} %`)

function figuresReport(db: Db, client: Client, fy: FiscalYear, to: string): Report {
  const h = hotelOf(db, client)
  const o = overview(db, client, fy, to)
  const t = o.total
  const lodging = h.scope === 'hotel'
  const period = `${formatDate(fy.start)} bis ${formatDate(to)}`
  const money = (label: string) => ({ label, type: 'money' as const })
  const months = monthRows(db, client, fy).filter((m) => m.month <= to.slice(0, 7))
  return {
    file: 'Gastronomie_Kennzahlen', title: 'Kennzahlen Gastronomie', subtitle: period, landscape: true,
    sheets: [
      {
        name: 'Umsatz und Wareneinsatz', title: [client.name, `Umsatz und Wareneinsatz ${period}, netto`], bold: [o.months.length],
        columns: [{ label: 'Monat', width: 18 }, ...(lodging ? [money('Übernachtung')] : []), money('Speisen'), money('Getränke'), money('Weiteres'), money('Waren Küche'), money('Waren Getränke'), money('Personal')],
        rows: [...o.months.map((m) => [formatMonth(m.month), ...(lodging ? [m.lodging] : []), m.food, m.drinks, m.other, m.foodGoods, m.drinkGoods, m.staff]), ['Summe', ...(lodging ? [t.lodging] : []), t.food, t.drinks, t.other, t.foodGoods, t.drinkGoods, t.staff]],
      },
      {
        name: 'Quoten', columns: [{ label: 'Kennzahl', width: 44 }, { label: 'Wert', width: 16 }, { label: 'Vergleich', width: 60 }],
        rows: [
          ['Wareneinsatz Küche in % der Speisen', percent(o.shares.food), ''], ['Wareneinsatz Getränke in % der Getränke', percent(o.shares.drinks), ''], ['Personal in % des Umsatzes', percent(o.shares.staff), ''], ['Waren und Personal in % des Umsatzes', percent(o.shares.prime), ''],
          ...(o.trade ? [['Aufschlag auf den Wareneinsatz', percent(o.trade.markup), `${o.trade.trade}: ${o.trade.range[0]} bis ${o.trade.range[1]} %, mittlerer Satz ${o.trade.range[2]} % (Richtsatzsammlung)`]] : []),
        ],
      },
      {
        name: 'Auslastung',
        columns: lodging
          ? [{ label: 'Monat', width: 18 }, { label: 'Zimmer', type: 'number' }, { label: 'Zimmernächte', type: 'number' }, { label: 'Verkauft', type: 'number' }, { label: 'Belegung', width: 12 }, money('Je verkaufter Nacht'), money('Je verfügbarer Nacht'), money(h.cityTax.name || 'Kurtaxe')]
          : [{ label: 'Monat', width: 18 }, { label: 'Offene Tage', type: 'number' }, { label: 'Gäste', type: 'number' }, money('Umsatz je Gast'), { label: 'Belegungen je Platz und Tag', type: 'number' }],
        rows: months.filter((m) => (lodging ? m.sold !== null : m.covers !== null)).map((m) => (lodging ? [formatMonth(m.month), m.rooms, m.available, m.sold, percent(m.occupancy), m.rate, m.perRoom, m.cityTax] : [formatMonth(m.month), m.days, m.covers, m.perCover, m.turns])),
      },
    ],
  }
}

function ratesReport(db: Db, client: Client, fy: FiscalYear): Report {
  const rows = wrongRates(db, client, fy)
  return {
    file: 'Steuersatz_Pruefung', title: 'Steuersätze in der Gastronomie', subtitle: fy.name, landscape: true,
    sheets: [{
      name: 'Abweichungen', title: [client.name, `Steuersätze ${fy.name}`],
      columns: [{ label: 'Datum', type: 'date' }, { label: 'Konto', width: 34 }, { label: 'Beleg', width: 14 }, { label: 'Text', width: 34 }, { label: 'Brutto', type: 'money' }, { label: 'Gebucht', width: 10 }, { label: 'Richtig', width: 10 }, { label: 'Steuer mehr (+) oder weniger (–)', type: 'money' }],
      rows: rows.map((r) => [r.date, `${r.account} ${r.name}`, r.doc1, r.text, r.gross, percent(r.rate), percent(r.should), r.difference]),
    }],
  }
}

export const hotelRoutes: Record<string, (c: RouteCtx) => Promise<Response>> = {
  'GET /industry/hotel/:clientId/:report': async (c) => {
    const client = c.requireClient(Number(c.params.clientId), 'rewe:read')
    requirePack(c.db, client.id, 'hotel')
    const q = c.url.searchParams
    const fy = fiscalYear(c.db, client.id, Number(q.get('fy')))
    const month = q.get('month') ?? ''
    const to = /^\d{4}-\d\d$/.test(month) && `${month}-01` >= fy.start && `${month}-01` <= fy.end ? endOfMonth(`${month}-01`) : fy.end
    if (c.params.report === 'kennzahlen') return sendReport(c.db, client, figuresReport(c.db, client, fy, to), q.get('format'))
    if (c.params.report === 'steuersaetze') return sendReport(c.db, client, ratesReport(c.db, client, fy), q.get('format'))
    throw new AppError('Diese Auswertung gibt es nicht.', undefined, 404)
  },
}
