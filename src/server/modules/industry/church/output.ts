import { formatDate, year as yearOf } from '../../../../core/dates.ts'
import { businessStates } from '../../../../core/industry/church/business.ts'
import { capitalKinds } from '../../../../core/industry/church/capital.ts'
import { assetKinds } from '../../../../core/industry/church/statement.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, type RouteCtx } from '../../../module.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { type Report, sendReport } from '../output.ts'
import { requirePack } from '../store.ts'
import { activityView } from './activities.ts'
import { assetView } from './assets.ts'
import { capitalView, movements } from './capital.ts'
import { shiftView } from './shifts.ts'

const money = (label: string) => ({ label, type: 'money' as const })
type Sheet = Report['sheets'][number]

const capitalSheets = (db: Db, c: Client, fy: FiscalYear): Sheet[] => {
  const v = capitalView(db, c, fy, fy.end)
  const moves = movements(db, c.id).filter((m) => m.date <= fy.end)
  return [
    {
      name: 'Kapitalerhalt', columns: [{ label: `Stand ${formatDate(fy.end)}`, width: 60 }, money('Betrag')], bold: [0, 5],
      rows: [
        ['Grundstockvermögen, nominal zu erhalten', v.nominal], ['Stiftungskapital laut Büchern', v.stock], ['Umschichtungsergebnisse', v.shifts], ['Kapitalerhaltungsrücklage', v.preservation],
        ['Stiftungskapital mit beiden Rücklagen', v.kept], ['Grundstockvermögen mit Preisindex, real zu erhalten', v.real], ['Eigenkapital insgesamt', v.equity],
        ...(v.consumable.register || v.consumable.books ? [['Verbrauchsvermögen', v.consumable.books || v.consumable.register]] : []),
        ...(v.missing.length ? [[`Preisindex fehlt für ${v.missing.join(', ')}`, null]] : []),
      ],
    },
    { name: 'Entwicklung des Grundstocks', columns: [{ label: 'Datum', type: 'date' }, { label: 'Art', width: 36 }, { label: 'Zuwendender', width: 28 }, { label: 'Bemerkung', width: 32 }, money('Betrag')], rows: moves.map((m) => [m.date, capitalKinds[m.kind].label, m.giver, m.note, capitalKinds[m.kind].sign * m.amount]) },
  ]
}
const shiftSheet = (db: Db, c: Client, fy: FiscalYear): Sheet => {
  const v = shiftView(db, c, fy)
  return {
    name: 'Umschichtungen', columns: [{ label: 'Datum', type: 'date' }, { label: 'Vermögensgegenstand', width: 40 }, money('Buchwert'), money('Erlös'), money('Kosten'), money('Ergebnis')],
    rows: v.rows.filter((r) => r.date <= fy.end).toReversed().map((r) => [r.date, r.name, r.book, r.proceeds, r.costs, r.gain]),
  }
}

const reports: Record<string, (db: Db, c: Client, fy: FiscalYear) => Report> = {
  vermoegen(db, c, fy) {
    const v = assetView(db, c, fy)
    const rows: Sheet['rows'] = []
    const bold: number[] = []
    const strong = (row: Sheet['rows'][number]) => (bold.push(rows.length), rows.push(row))
    for (const p of v.parts) {
      strong([p.label, '', p.book, p.market])
      for (const a of p.assets) rows.push([`  ${a.name}${a.market === null ? ' (Buchwert)' : ''}`, assetKinds[a.kind], a.book, a.market ?? a.book])
    }
    strong(['Vermögen', '', v.book, v.market])
    rows.push(['Rückstellungen und Verbindlichkeiten', '', -v.debts, -v.debts])
    strong(['Reinvermögen', '', v.net, v.market - v.debts])
    return {
      file: 'Vermoegensuebersicht', title: 'Vermögensübersicht', subtitle: `Stand ${formatDate(fy.end)}`,
      sheets: [{ name: 'Vermögensübersicht', title: [c.name, `Vermögensübersicht zum ${formatDate(fy.end)}`], columns: [{ label: 'Vermögen', width: 48 }, { label: 'Art', width: 30 }, money('Buchwert'), money('Zeitwert')], rows, bold }, ...capitalSheets(db, c, fy), shiftSheet(db, c, fy)],
    }
  },
  kapital: (db, c, fy) => ({ file: 'Kapitalerhalt', title: 'Kapitalerhalt', subtitle: fy.name, sheets: [...capitalSheets(db, c, fy)] }),
  umschichtungen: (db, c, fy) => ({ file: 'Umschichtungen', title: 'Umschichtungen des Grundstockvermögens', subtitle: `Bis ${formatDate(fy.end)}`, sheets: [shiftSheet(db, c, fy)] }),
  betriebe(db, c, fy) {
    const v = activityView(db, c, yearOf(fy.end))
    return {
      file: 'Betriebe_gewerblicher_Art', title: 'Tätigkeiten und Betriebe gewerblicher Art', subtitle: String(v.year), landscape: true,
      sheets: [{
        name: 'Tätigkeiten', title: [c.name, `Tätigkeiten ${v.year}`],
        columns: [{ label: 'Tätigkeit', width: 36 }, { label: 'Einordnung', width: 32 }, money('Umsatz'), money('Vorjahr'), money('Gewinn'), money('Körperschaftsteuer'), money('Solidaritätszuschlag'), { label: 'Bemerkung', width: 40 }],
        rows: v.rows.map((r) => [r.name, businessStates[r.state], r.turnover, r.before, r.profit, r.tax?.tax ?? null, r.tax?.surcharge ?? null, r.note]),
      }],
    }
  },
}

export const routes: Record<string, (c: RouteCtx) => Promise<Response>> = {
  'GET /industry/church/:clientId/:report': async (c) => {
    const client = c.requireClient(Number(c.params.clientId), 'rewe:read')
    requirePack(c.db, client.id, 'church')
    const make = reports[c.params.report!]
    if (!make) throw new AppError('Diese Auswertung gibt es nicht.', undefined, 404)
    const q = c.url.searchParams
    return sendReport(c.db, client, make(c.db, client, fiscalYear(c.db, client.id, Number(q.get('fy')))), q.get('format'))
  },
}
