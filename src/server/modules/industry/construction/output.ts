import { formatDate, formatMonth } from '../../../../core/dates.ts'
import { formatEuro, sum } from '../../../../core/money.ts'
import { AppError, fileResponse, type RouteCtx } from '../../../module.ts'
import { letterPdf, moneyCell, plainTable } from '../../../pdf.ts'
import { fiscalYear } from '../../clients/index.ts'
import { getPartner, sellerOf } from '../../invoicing/docs.ts'
import { type Report, sendReport } from '../output.ts'
import { requirePack } from '../store.ts'
import { declarationDue } from '../../../../core/industry/construction/withholding.ts'
import type { State } from '../../../../core/tax/est.ts'
import { buildRate } from '../../../../core/industry/construction/rates.ts'
import { labourLetter } from './labour.ts'
import { projectSheets } from './projects.ts'
import { retentions } from './retentions.ts'
import { valuation } from './valuation.ts'
import { withheldRows } from './withholding.ts'

function open(c: RouteCtx) {
  const client = c.requireClient(Number(c.params.clientId), 'rewe:read')
  requirePack(c.db, client.id, 'construction')
  return client
}
const pdf = (bytes: Uint8Array, name: string) => fileResponse(bytes, `${name.replace(/[^\p{L}\p{N}_-]+/gu, '_')}.pdf`, 'application/pdf', true)
const percent = (n: number | null) => (n === null ? '' : `${n.toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`)
const money = (label: string) => ({ label, type: 'money' as const })
const reports = {
  projects(c: RouteCtx, client: ReturnType<typeof open>): Report {
    const list = projectSheets(c.db, client)
    return {
      file: 'Projekte', title: 'Projekte', subtitle: `Stand ${formatDate(new Date().toISOString().slice(0, 10))}`, landscape: true,
      sheets: [{
        name: 'Projekte', columns: [{ label: 'Projekt', width: 30 }, { label: 'Kunde', width: 24 }, money('Auftragssumme'), money('Kosten bisher'), money('Geplante Kosten'), { label: 'Fertig' }, money('Berechnet'), money('Noch nicht berechnet'), money('Erwartetes Ergebnis')],
        rows: list.map((p) => [`${p.nr} ${p.name}`, p.partner, p.orderValue, p.costTotal, p.estimate, percent(p.completion), p.billedNet, p.unbilled, p.result]),
      }],
    }
  },
  retentions(c: RouteCtx, client: ReturnType<typeof open>): Report {
    const list = retentions(c.db, client.id)
    const sheet = (name: string, direction: string) => {
      const rows = list.filter((r) => r.direction === direction && r.state === 'open')
      return {
        name, columns: [{ label: 'Partner', width: 28 }, { label: 'Rechnung' }, { label: 'Projekt' }, { label: 'vom', type: 'date' as const }, { label: 'fällig', type: 'date' as const }, { label: 'Zweck', width: 20 }, money('Betrag')],
        rows: [...rows.map((r) => [r.partner, r.doc1, r.project, r.date, r.dueDate, r.kind === 'warranty' ? 'Gewährleistung' : 'Vertragserfüllung', r.amount]), ...(rows.length ? [['Summe', '', '', '', '', '', sum(rows.map((r) => r.amount))]] : [])], bold: rows.length ? [rows.length] : [],
      }
    }
    return { file: 'Einbehalte', title: 'Offene Sicherheitseinbehalte', subtitle: `Stand ${formatDate(new Date().toISOString().slice(0, 10))}`, sheets: [sheet('Von Kunden einbehalten', 'customer'), sheet('Bei Nachunternehmern einbehalten', 'supplier')] }
  },
}

export const routes = {
  'GET /industry/construction/:clientId/report/:name': (c: RouteCtx) => {
    const client = open(c)
    const make = reports[c.params.name as keyof typeof reports]
    if (!make) throw new AppError('Diese Auswertung gibt es nicht.', undefined, 404)
    return sendReport(c.db, client, make(c, client), c.url.searchParams.get('format'))
  },
  'GET /industry/construction/:clientId/valuation/:fiscalYearId': (c: RouteCtx) => {
    const client = open(c)
    const fy = fiscalYear(c.db, client.id, Number(c.params.fiscalYearId))
    const rows = valuation(c.db, client, fy, c.url.searchParams.get('admin') === '1')
    const total = (key: 'production' | 'sold' | 'writeDown' | 'value' | 'provision') => sum(rows.map((r) => r[key]))
    return sendReport(c.db, client, {
      file: 'Unfertige_Leistungen', title: 'Unfertige Leistungen', subtitle: `zum ${formatDate(fy.end)}, bewertet nach § 255 Abs. 2 HGB`, landscape: true,
      sheets: [{
        name: 'Unfertige Leistungen', bold: [rows.length],
        columns: [{ label: 'Projekt', width: 30 }, money('Auftragssumme'), money('Material'), money('Löhne'), money('Übrige Einzelkosten'), money('Gemeinkosten'), money('Herstellungskosten'), money('Schon abgerechnet'), money('Abschlag wegen Verlust'), money('Bestand'), money('Rückstellung')],
        rows: [...rows.map((r) => [`${r.nr} ${r.name}`, r.orderValue, r.material, r.wages, r.other, r.overhead, r.production, r.sold, r.writeDown, r.value, r.provision]), ['Summe', null, null, null, null, null, total('production'), total('sold'), total('writeDown'), total('value'), total('provision')]],
      }],
    }, c.url.searchParams.get('format'))
  },
  'GET /industry/construction/:clientId/withheld/:month': (c: RouteCtx) => {
    const client = open(c)
    const month = c.params.month!
    if (!/^\d{4}-\d\d$/.test(month)) throw new AppError('Diesen Monat gibt es nicht.', undefined, 404)
    const rows = withheldRows(c.db, client.id, month)
    return sendReport(c.db, client, {
      file: `Bauabzugsteuer_${month}`, title: 'Bauabzugsteuer', subtitle: `Angaben für die Anmeldung ${formatMonth(month)}, fällig am ${formatDate(declarationDue(month, client.state as State))} (§ 48a Abs. 1 EStG)`, landscape: true,
      sheets: [{
        name: 'Steuerabzug', bold: [rows.length], columns: [{ label: 'Leistender', width: 34 }, { label: 'Steuernummer' }, { label: 'Finanzamt', width: 20 }, { label: 'Rechnung' }, { label: 'vom', type: 'date' }, { label: 'gezahlt', type: 'date' }, money('Gegenleistung mit USt'), money('Steuerabzug')],
        rows: [...rows.map((r) => [`${r.partner}, ${[r.street, [r.zip, r.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')}`, r.taxNumber, r.office, r.doc1, r.docDate, r.paidOn, r.base, r.amount]), ['Summe', '', '', '', '', '', sum(rows.map((r) => r.base)), sum(rows.map((r) => r.amount))]],
      }],
    }, c.url.searchParams.get('format'))
  },
  'GET /industry/construction/:clientId/withheld-letter/:id': async (c: RouteCtx) => {
    const client = open(c)
    const r = withheldRows(c.db, client.id).find((w) => w.id === Number(c.params.id))
    if (!r) throw new AppError('Diesen Abzug gibt es nicht.', undefined, 404)
    const { name, street, zip, city, email, phone } = sellerOf(client)
    const row = (label: string, value: string) => [{ text: label }, { text: value, alignment: 'right' as const }]
    return pdf(await letterPdf(c.db, {
      from: { name, street, zip, city, email, phone }, to: getPartner(c.db, client.id, r.partnerId), date: r.paidOn, subject: `Abrechnung über den Steuerabzug zu Ihrer Rechnung ${r.doc1 ?? ''}`.trim(),
      content: [
        { text: 'Guten Tag,\n\nuns liegt für Ihren Betrieb keine gültige Freistellungsbescheinigung vor. Wir mussten deshalb die Bauabzugsteuer einbehalten (§ 48 EStG). Nach § 48a Abs. 2 EStG rechnen wir so ab:', margin: [0, 0, 0, 8] },
        { table: { widths: ['*', 150], body: [row('Rechnung vom', formatDate(r.docDate)), row('Tag der Zahlung', formatDate(r.paidOn)), [{ text: 'Gegenleistung mit Umsatzsteuer' }, moneyCell(r.base)], ...(r.late > 0 ? [[{ text: 'davon frühere Zahlungen dieses Jahres, noch ohne Abzug' }, moneyCell(r.late)]] : []), [{ text: `Steuerabzug ${buildRate('withholding', r.paidOn)} %`, bold: true }, moneyCell(r.amount, { bold: true })], row('Finanzamt, an das wir zahlen', r.office ?? 'Ihr zuständiges Finanzamt')] }, layout: plainTable },
        { text: `Das Finanzamt rechnet Ihnen ${formatEuro(r.amount)} auf Ihre Steuern an (§ 48c EStG). Sobald wir eine gültige Freistellungsbescheinigung haben, zahlen wir wieder ohne Abzug.`, margin: [0, 10, 0, 0] },
        { text: `\nFreundliche Grüße\n\n${name}` },
      ],
    }), `Bauabzugsteuer_${r.doc1 ?? r.id}`)
  },
  'GET /industry/construction/:clientId/labour/:id': async (c: RouteCtx) => {
    const client = open(c)
    return pdf(await labourLetter(c.db, client, Number(c.params.id)), `Handwerkerleistungen_${c.params.id}`)
  },
}
