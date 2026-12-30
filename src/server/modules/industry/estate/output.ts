import type { Content } from 'pdfmake/interfaces'
import { formatDate, formatMonth, today, year } from '../../../../core/dates.ts'
import { costKeys } from '../../../../core/industry/estate/costs.ts'
import { sum } from '../../../../core/money.ts'
import { AppError, fileResponse, type RouteCtx } from '../../../module.ts'
import { letterPdf, moneyCell, plainTable } from '../../../pdf.ts'
import { fiscalYear } from '../../clients/index.ts'
import { getPartner, sellerOf } from '../../invoicing/docs.ts'
import { sendReport } from '../output.ts'
import { requirePack } from '../store.ts'
import { rentRoll } from './dues.ts'
import { houseAccount, planOwners, plans } from './house.ts'
import { statementLetter } from './letters.ts'
import { getObject } from './objects.ts'
import { getStatement, loadStatement, periodText } from './statements.ts'

function open(c: RouteCtx) {
  const client = c.requireClient(Number(c.params.clientId), 'rewe:read')
  requirePack(c.db, client.id, 'estate')
  return client
}
const money = (label: string) => ({ label, type: 'money' as const })
const format = (c: RouteCtx) => c.url.searchParams.get('format')

export const routes = {
  'GET /industry/estate/:clientId/rentroll/:month': (c: RouteCtx) => {
    const client = open(c)
    const month = c.params.month!
    if (!/^\d{4}-\d\d$/.test(month)) throw new AppError('Diesen Monat gibt es nicht.', undefined, 404)
    const rows = rentRoll(c.db, client, month)
    const total = (key: 'rent' | 'costs' | 'heating' | 'parking' | 'reserve') => sum(rows.map((r) => r.due?.[key] ?? 0))
    return sendReport(c.db, client, {
      file: `Mieterliste_${month}`, title: 'Mieterliste', subtitle: formatMonth(month), landscape: true,
      sheets: [{
        name: 'Mieterliste', bold: [rows.length],
        columns: [{ label: 'Objekt', width: 18 }, { label: 'Einheit' }, { label: 'Mieter oder Eigentümer', width: 28 }, { label: 'm²', type: 'number' }, money('Kaltmiete'), money('Betriebskosten'), money('Heizkosten'), money('Stellplatz'), money('Rücklage'), money('Gesamt'), money('Offen')],
        rows: [...rows.map((r) => [r.object, r.unit, r.partner ?? 'Leer', r.area, r.due?.rent, r.due?.costs, r.due?.heating, r.due?.parking, r.due?.reserve, r.total, r.open]), ['Summe', '', '', sum(rows.map((r) => r.area)), total('rent'), total('costs'), total('heating'), total('parking'), total('reserve'), sum(rows.map((r) => r.total)), sum(rows.map((r) => r.open ?? 0))]],
      }],
    }, format(c))
  },
  'GET /industry/estate/:clientId/house/:objectId/:fiscalYearId': (c: RouteCtx) => {
    const client = open(c)
    const o = getObject(c.db, client.id, Number(c.params.objectId))
    const h = houseAccount(c.db, client, o, fiscalYear(c.db, client.id, Number(c.params.fiscalYearId)))
    const lines = (list: typeof h.income) => list.map((r) => [`${r.nr} ${r.name}`, r.amount])
    const rows = [['Einnahmen', null], ...lines(h.income), ['Summe der Einnahmen', h.totalIncome], ['Ausgaben', null], ...lines(h.costs), ['Summe der Ausgaben', h.totalCosts], ['Überschuss', h.totalIncome - h.totalCosts]]
    return sendReport(c.db, client, {
      file: `Hauskonto_${o.cost1}`, title: `Hauskonto ${o.name}`, subtitle: `bis ${formatDate(h.until)}`,
      sheets: [
        { name: 'Einnahmen und Ausgaben', columns: [{ label: 'Konto', width: 50 }, money('Betrag')], rows, bold: [0, h.income.length + 1, h.income.length + 2, rows.length - 2, rows.length - 1] },
        ...(h.arrears.length ? [{ name: 'Rückstände', columns: [{ label: 'Name', width: 30 }, { label: 'Einheit' }, { label: 'seit', type: 'date' as const }, money('Offen')], rows: h.arrears.map((a) => [a.partner, a.unit, a.since, a.open]) }] : []),
      ],
    }, format(c))
  },
  'GET /industry/estate/:clientId/statement/:id': (c: RouteCtx) => {
    const client = open(c)
    const row = getStatement(c.db, client.id, Number(c.params.id))
    const s = loadStatement(c.db, client, row.objectId, row.from, row.to)
    const weg = s.object.kind === 'weg'
    const { lines } = s.settled
    return sendReport(c.db, client, {
      file: `Abrechnung_${s.object.cost1}_${year(s.to)}`, title: `${weg ? 'Jahresabrechnung' : 'Betriebskosten'} ${s.object.name}`, subtitle: periodText(s.from, s.to), landscape: true,
      sheets: [
        {
          name: 'Kosten', columns: [{ label: 'Kostenart', width: 34 }, { label: 'Verteilung', width: 28 }, money('Betrag'), ...(weg ? [] : [money('CO2-Anteil Vermieter')]), money('Lohnanteil Dienste'), money('Lohnanteil Handwerker')], bold: [lines.length],
          rows: [...lines.map((l) => [l.text, `${costKeys[l.key]}${l.areaOnly ? ', nur Fläche' : ''}`, l.amount, ...(weg ? [] : [l.landlordCut]), l.services, l.craftsmen]), ['Summe', '', s.settled.total, ...(weg ? [] : [sum(lines.map((l) => l.landlordCut))]), sum(lines.map((l) => l.services)), sum(lines.map((l) => l.craftsmen))]],
        },
        {
          name: weg ? 'Eigentümer' : 'Mieter', columns: [{ label: 'Einheit' }, { label: 'Name', width: 28 }, { label: 'von', type: 'date' }, { label: 'bis', type: 'date' }, money('Kosten'), money(weg ? 'Vorschüsse' : 'Vorauszahlungen'), money('Nachzahlung (Guthaben minus)')], bold: [s.parties.length],
          rows: [...s.parties.map((p) => [p.unit, p.partner ?? 'Leer, trägt der Vermieter', p.from, p.to, p.total, p.advances, p.balance]), ['Summe', '', '', '', sum(s.parties.map((p) => p.total)), sum(s.parties.map((p) => p.advances)), sum(s.parties.map((p) => p.balance))]],
        },
      ],
    }, format(c))
  },
  'GET /industry/estate/:clientId/letter/:id/:party': async (c: RouteCtx) => {
    const client = open(c)
    const row = getStatement(c.db, client.id, Number(c.params.id))
    const s = loadStatement(c.db, client, row.objectId, row.from, row.to)
    const p = s.parties[Number(c.params.party)]
    if (!p?.leaseId) throw new AppError('Für diese Zeit gibt es keinen Empfänger.', undefined, 404)
    const date = row.sentOn ?? today()
    return fileResponse(await statementLetter(c.db, client, s, p, { date, termDays: 30, late: s.object.kind === 'house' && date > s.deadline }), `Abrechnung_${p.unit}.pdf`.replace(/\s/g, '_'), 'application/pdf', true)
  },
  /** Vermögensbericht, § 28 Abs. 4 WEG. */
  'GET /industry/estate/:clientId/assets/:id': (c: RouteCtx) => {
    const client = open(c)
    const row = getStatement(c.db, client.id, Number(c.params.id))
    const s = loadStatement(c.db, client, row.objectId, row.from, row.to)
    const r = s.reserve
    if (!r) throw new AppError('Einen Vermögensbericht gibt es nur für eine Eigentümergemeinschaft.')
    const table = (rows: [string, number, boolean?][]): Content => ({ table: { widths: ['*', 100], body: rows.map(([text, amount, bold]) => [{ text, bold }, moneyCell(amount, { bold })]) }, layout: plainTable })
    return sendReport(c.db, client, {
      file: `Vermoegensbericht_${s.object.cost1}_${year(s.to)}`, title: `Vermögensbericht ${s.object.name}`, subtitle: `zum ${formatDate(s.to)} nach § 28 Abs. 4 WEG`,
      sheets: [{ name: 'Vermögen', columns: [{ label: 'Posten', width: 50 }, money('Betrag')], rows: [['Erhaltungsrücklage', r.closing], ['Ausstehende Beiträge zur Rücklage', r.missing], ...s.data.assets.map((a) => [a.text, a.amount])] }],
      content: [
        { text: 'Erhaltungsrücklage', style: 'h2' },
        table([[`Stand am ${formatDate(s.from)}`, r.opening], ['Beiträge der Eigentümer, eingegangen', r.paid], ['Zinsen', r.interest], ['Entnommen für Instandhaltung', -r.spent], [`Stand am ${formatDate(s.to)}`, r.closing, true]]),
        { text: r.missing > 0 ? 'Beiträge, die Eigentümer noch schulden, gehören nicht zum Stand der Rücklage. Sie stehen unten als Forderung.' : 'Alle beschlossenen Beiträge sind eingegangen.', style: 'muted', margin: [0, 6, 0, 0] },
        { text: 'Weiteres Vermögen und Schulden', style: 'h2' },
        table([...(r.missing ? [['Ausstehende Beiträge zur Rücklage', r.missing] as [string, number]] : []), ...s.data.assets.map((a): [string, number] => [a.text, a.amount]), ['Vermögen der Gemeinschaft', r.closing + r.missing + sum(s.data.assets.map((a) => a.amount)), true]]),
      ],
    }, format(c))
  },
  'GET /industry/estate/:clientId/plan/:objectId/:year': (c: RouteCtx) => {
    const client = open(c)
    const o = getObject(c.db, client.id, Number(c.params.objectId))
    const p = plans(c.db, client.id, o.id).find((x) => x.year === Number(c.params.year))
    if (!p) throw new AppError('Diesen Wirtschaftsplan gibt es nicht.', undefined, 404)
    const owners = planOwners(c.db, client.id, o, p)
    const total = (key: 'cost' | 'reserve' | 'monthlyCost' | 'monthlyReserve') => sum(owners.map((x) => x[key]))
    return sendReport(c.db, client, {
      file: `Wirtschaftsplan_${o.cost1}_${p.year}`, title: `Wirtschaftsplan ${p.year}`, subtitle: `${o.name}, ${p.decidedOn ? `beschlossen am ${formatDate(p.decidedOn)}` : 'Entwurf nach § 28 Abs. 1 WEG'}`,
      sheets: [
        { name: 'Kosten', columns: [{ label: 'Kosten', width: 40 }, { label: 'Verteilung', width: 28 }, money('Betrag')], rows: [...p.lines.map((l) => [l.text, costKeys[l.key], l.amount]), ['Zuführung zur Erhaltungsrücklage', costKeys.mea, p.reserve], ['Summe', '', sum(p.lines.map((l) => l.amount)) + p.reserve]], bold: [p.lines.length + 1] },
        {
          name: 'Hausgeld je Einheit', bold: [owners.length], columns: [{ label: 'Einheit', width: 14 }, { label: 'Eigentümer', width: 26 }, money('Kosten im Jahr'), money('Rücklage im Jahr'), money('Kosten im Monat'), money('Rücklage im Monat'), money('Hausgeld im Monat')],
          rows: [...owners.map((x) => [x.unit, x.partner, x.cost, x.reserve, x.monthlyCost, x.monthlyReserve, x.monthlyCost + x.monthlyReserve]), ['Summe', '', total('cost'), total('reserve'), total('monthlyCost'), total('monthlyReserve'), total('monthlyCost') + total('monthlyReserve')]],
        },
      ],
    }, format(c))
  },
  /** Tells a tenant the monthly amounts that apply now. */
  'GET /industry/estate/:clientId/terms/:leaseId': async (c: RouteCtx) => {
    const client = open(c)
    const row = c.db.one<{ partnerId: number; from: string; rent: number; costs: number; heating: number; parking: number; name: string; nr: string }>(
      `SELECT l.partnerId, t."from", t.rent, t.costs, t.heating, t.parking, o.name, u.nr FROM estateLeases l JOIN estateTerms t ON t.leaseId = l.id JOIN estateUnits u ON u.id = l.unitId JOIN estateObjects o ON o.id = u.objectId WHERE l.id = ? AND l.clientId = ? AND o.kind = 'house' ORDER BY t."from" DESC LIMIT 1`, [Number(c.params.leaseId), client.id])
    if (!row) throw new AppError('Diesen Vertrag gibt es nicht.', undefined, 404)
    const { name, street, zip, city, email, phone } = sellerOf(client)
    const line = (text: string, amount: number, bold = false) => [{ text, bold }, moneyCell(amount, { bold })]
    const bytes = await letterPdf(c.db, {
      from: { name, street, zip, city, email, phone }, to: getPartner(c.db, client.id, row.partnerId), subject: `Ihre Miete ab ${formatDate(row.from)}, ${row.name}, ${row.nr}`,
      content: [
        { text: 'Guten Tag,\n\nab dem genannten Tag setzt sich Ihre monatliche Zahlung so zusammen:', margin: [0, 0, 0, 8] },
        { table: { widths: ['*', 90], body: [line('Kaltmiete', row.rent), line('Vorauszahlung Betriebskosten', row.costs), line('Vorauszahlung Heizkosten', row.heating), ...(row.parking ? [line('Stellplatz', row.parking)] : []), line('Gesamt', row.rent + row.costs + row.heating + row.parking, true)] }, layout: plainTable },
        { text: `\nBitte passen Sie einen Dauerauftrag an. Liegt uns ein SEPA-Mandat vor, müssen Sie nichts tun.\n\nFreundliche Grüße\n\n${name}` },
      ],
    })
    return fileResponse(bytes, `Miete_${row.nr}.pdf`.replace(/\s/g, '_'), 'application/pdf', true)
  },
}
