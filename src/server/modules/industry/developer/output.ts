import { formatDate, today } from '../../../../core/dates.ts'
import { conditions } from '../../../../core/industry/developer/plan.ts'
import { sum } from '../../../../core/money.ts'
import { AppError, type RouteCtx } from '../../../module.ts'
import { fiscalYear } from '../../clients/index.ts'
import { type Report, sendReport } from '../output.ts'
import { requirePack } from '../store.ts'
import { getUnit, pack, unitSheets } from './sites.ts'
import { stockRows } from './stock.ts'
import { unitTaxes } from './tax.ts'
import { trust } from './trust.ts'

function open(c: RouteCtx) {
  const client = c.requireClient(Number(c.params.clientId), 'rewe:read')
  requirePack(c.db, client.id, pack)
  return client
}
type Of = ReturnType<typeof open>
const money = (label: string) => ({ label, type: 'money' as const })
const day = (label: string) => ({ label, type: 'date' as const })
const states = { planned: 'offen', draft: 'Entwurf', open: 'berechnet', partial: 'zum Teil bezahlt', paid: 'bezahlt', missing: 'Rechnung fehlt' } as const
const vat = { exempt: 'steuerfrei', option: 'mit Option' } as const

const reports = {
  /** Contract, priority notice, handover and entry in the land register of every unit. */
  transfers(c: RouteCtx, client: Of): Report {
    const list = unitSheets(c.db, client).filter((u) => u.contractOn)
    return {
      file: 'Uebergang', title: 'Übergabe und Grundbuch', subtitle: `Stand ${formatDate(today())}`, landscape: true,
      sheets: [{
        name: 'Übergang', columns: [{ label: 'Bauvorhaben', width: 26 }, { label: 'Einheit', width: 22 }, { label: 'Käufer', width: 24 }, money('Preis'), day('Kaufvertrag'), day('Vormerkung'), day('Übergabe'), day('Grundbuch')],
        rows: [...list.map((u) => [u.site, `${u.nr} ${u.name}`, u.buyer, u.total, u.contractOn, u.noticeOn, u.handoverOn, u.registeredOn]), ['Summe', '', '', sum(list.map((u) => u.total)), null, null, null, null]], bold: [list.length],
      }],
    }
  },
  trust(c: RouteCtx, client: Of): Report {
    const rows = trust(c.db, client)
    return {
      file: 'Kundengelder', title: 'Kundengelder', subtitle: `Stand ${formatDate(today())}, Raten nach § 3 Abs. 2 MaBV`, landscape: true,
      sheets: [
        {
          name: 'Käufer', columns: [{ label: 'Bauvorhaben', width: 26 }, { label: 'Einheit', width: 22 }, { label: 'Käufer', width: 24 }, money('Erhalten'), money('Erlaubt'), money('Zu viel'), { label: 'Es fehlt', width: 40 }],
          rows: rows.flatMap((s) => s.units.map((u) => [s.site, u.unit, u.buyer, u.received, u.allowed, u.excess, u.open.map((k) => conditions[k]).join('; ')])),
        },
        { name: 'Bauvorhaben', columns: [{ label: 'Bauvorhaben', width: 30 }, money('Erhalten'), money('Kosten bisher'), money('Noch nicht verbaut'), money('Zu viel'), money('Sonderkonto')], rows: rows.map((s) => [s.site, s.received, s.cost, s.unused, s.excess, s.escrowBalance]) },
      ],
    }
  },
  tax(c: RouteCtx, client: Of): Report {
    const rows = unitTaxes(c.db, client)
    return {
      file: 'Vorsteuer_15a', title: 'Vorsteuer je Einheit', subtitle: 'Berichtigung nach § 15a Abs. 2 UStG', landscape: true,
      sheets: [{
        name: 'Vorsteuer', columns: [{ label: 'Bauvorhaben', width: 26 }, { label: 'Einheit', width: 22 }, { label: 'Geplant' }, { label: 'Verkauf' }, day('Übergabe'), money('Vorsteuer'), money('Abgezogen'), money('Berichtigung')],
        rows: rows.map((r) => [r.site, r.unit, vat[r.planned], vat[r.sold], r.handoverOn, r.total, r.deducted, r.correction]),
      }],
    }
  },
}

export const routes = {
  'GET /industry/developer/:clientId/report/:name': (c: RouteCtx) => {
    const client = open(c)
    const make = Object.hasOwn(reports, c.params.name!) ? reports[c.params.name as keyof typeof reports] : null
    if (!make) throw new AppError('Diese Auswertung gibt es nicht.', undefined, 404)
    return sendReport(c.db, client, make(c, client), c.url.searchParams.get('format'))
  },
  'GET /industry/developer/:clientId/plan/:unitId': (c: RouteCtx) => {
    const client = open(c)
    const unit = getUnit(c.db, client.id, Number(c.params.unitId))
    const u = unitSheets(c.db, client, { siteId: unit.siteId }).find((x) => x.id === unit.id)!
    return sendReport(c.db, client, {
      file: `Ratenplan_${u.nr}`, title: `Ratenplan ${u.nr} ${u.name}`, subtitle: `${u.site}${u.buyer ? `, ${u.buyer}` : ''}, § 3 Abs. 2 MaBV`, landscape: true,
      sheets: [{
        name: 'Ratenplan', columns: [{ label: 'Rate', width: 6 }, { label: 'Fällig nach', width: 46 }, { label: 'Anteil' }, money('Betrag'), money('Sicherheit'), money('Zu zahlen'), day('Erreicht'), { label: 'Stand' }],
        rows: [...u.stages.map((s, i) => [String(i + 1), s.text, `${s.percent.toLocaleString('de-DE')} %`, s.amount, s.kept, s.amount - s.kept, s.reachedOn, states[s.bill.state]]), ['', 'Summe', '', sum(u.stages.map((s) => s.amount)), sum(u.stages.map((s) => s.kept)), sum(u.stages.map((s) => s.amount - s.kept)), null, '']], bold: [u.stages.length],
      }],
    }, c.url.searchParams.get('format'))
  },
  'GET /industry/developer/:clientId/stock/:fiscalYearId': (c: RouteCtx) => {
    const client = open(c)
    const fy = fiscalYear(c.db, client.id, Number(c.params.fiscalYearId))
    const rows = stockRows(c.db, client, fy)
    const total = (key: 'production' | 'writeDown' | 'value' | 'provision') => sum(rows.map((r) => r[key]))
    return sendReport(c.db, client, {
      file: 'Bauten_zum_Verkauf', title: 'Bauten zum Verkauf', subtitle: `zum ${formatDate(fy.end)}, Herstellungskosten nach § 255 HGB, Gewinn erst mit der Übergabe`, landscape: true,
      sheets: [{
        name: 'Bestand', bold: [rows.length], columns: [{ label: 'Bauvorhaben', width: 24 }, { label: 'Einheit', width: 22 }, { label: 'Stand' }, money('Preis'), money('Grundstück'), money('Bau'), money('Gemeinkosten'), money('Herstellungskosten'), money('Abschlag'), money('Bestand'), money('Rückstellung')],
        rows: [...rows.map((r) => [r.site, r.unit, r.handedOver ? 'übergeben' : r.finished ? 'fertig' : 'im Bau', r.price, r.land, r.building, r.overhead, r.production, r.writeDown, r.value, r.provision]), ['Summe', '', '', null, null, null, null, total('production'), total('writeDown'), total('value'), total('provision')]],
      }],
    }, c.url.searchParams.get('format'))
  },
}
