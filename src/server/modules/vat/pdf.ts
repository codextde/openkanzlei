import type { TableCell } from 'pdfmake/interfaces'
import { formatEuro } from '../../../core/money.ts'
import { type Db, json } from '../../db.ts'
import type { Client } from '../../module.ts'
import { moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { berlinDay } from '../../rows.ts'
import type { AnnualView } from './annual.ts'
import type { VatIdCheck } from './vatids.ts'

const head = (labels: string[]): TableCell[] => labels.map((text, i) => ({ text, style: 'th', alignment: i < 2 ? 'left' : 'right' }))

/** Umsatzsteuerverprobung: annual return, comparison with the advance returns, revenue accounts. */
export function annualPdf(db: Db, client: Client, view: AnnualView): Promise<Uint8Array> {
  return reportPdf(db, client, {
    title: `Umsatzsteuerverprobung ${view.year}`,
    subtitle: `Steuer ${formatEuro(view.tax)}, Vorauszahlungen ${formatEuro(view.prepaid)}, ${view.balance < 0 ? 'Erstattung' : 'Abschlusszahlung'} ${formatEuro(Math.abs(view.balance))}`,
    content: [
      { text: 'Voranmeldungen und Buchführung', style: 'h2' },
      { table: { headerRows: 1, widths: [24, '*', 72, 72, 66], body: [head(['Kz', 'Bezeichnung', 'Angemeldet', 'Buchführung', 'Differenz']), ...view.compare.map((r): TableCell[] => [r.kz, r.label, moneyCell(r.declared), moneyCell(r.books), moneyCell(r.difference, { bold: r.difference !== 0 })])] }, layout: plainTable },
      { text: 'Erlöskonten und Steuer', style: 'h2' },
      {
        table: {
          headerRows: 1, widths: [40, '*', 68, 68, 58, 58],
          body: [head(['Konto', 'Bezeichnung', 'Saldo', 'Bemessung', 'Steuer soll', 'Steuer ist']), ...view.accounts.map((a): TableCell[] => [a.account, `${a.name} (${a.label})`, moneyCell(a.balance), moneyCell(a.base, { bold: a.difference !== 0 }), moneyCell(a.expected), moneyCell(a.booked)])],
        },
        layout: plainTable,
      },
      { text: 'Umsatzsteuererklärung', style: 'h2' },
      { table: { headerRows: 1, widths: [28, '*', 80], body: [head(['Kz', 'Bezeichnung', 'Betrag']), ...view.rows.map((r): TableCell[] => [r.kz ?? '', r.label, moneyCell(r.value)])] }, layout: plainTable },
    ],
  })
}

const answers: Record<string, string> = { A: 'stimmt', B: 'stimmt nicht', C: 'nicht angefragt', D: 'nicht mitgeteilt' }
const parts: Record<string, string> = { name: 'Name', city: 'Ort', zip: 'PLZ', street: 'Straße' }
const when = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' })

/** Every confirmation of a year with day, time and number of the request (Abschnitt 18e.1 UStAE). */
export function confirmationsPdf(db: Db, client: Client, year: number): Promise<Uint8Array> {
  const rows = db.all<Pick<VatIdCheck, 'vatId' | 'service' | 'at' | 'message' | 'requestId' | 'name' | 'city'> & { matches: string }>(`SELECT vatId, service, at, message, requestId, name, city, matches FROM vatIdChecks WHERE clientId = ? AND substr(${berlinDay('at')}, 1, 4) = ? ORDER BY id`, [client.id, String(year)])
  return reportPdf(db, client, {
    title: `Bestätigungen von USt-IdNrn. ${year}`,
    subtitle: `Eigene USt-IdNr. ${client.vatId ?? 'fehlt'}, ${rows.length === 1 ? 'eine Abfrage' : `${rows.length} Abfragen`}`,
    landscape: true,
    content: rows.length === 0 ? [{ text: 'In diesem Jahr gab es keine Abfrage.', style: 'muted' }] : [
      {
        table: {
          headerRows: 1, widths: [82, 86, '*', 190, 110, 120], dontBreakRows: true,
          body: [
            ['Zeitpunkt', 'USt-IdNr.', 'Angefragt', 'Antwort', 'Abgleich', 'Nummer der Anfrage'].map((text) => ({ text, style: 'th' })),
            ...rows.map((r): TableCell[] => [when.format(new Date(r.at)), r.vatId, [r.name, r.city].filter(Boolean).join(', ') || '–', `${r.service === 'evatr' ? 'BZSt' : 'VIES'}: ${r.message ?? ''}`, Object.entries(json<Record<string, string>>(r.matches, {})).map(([k, v]) => `${parts[k] ?? k} ${answers[v] ?? v}`).join('\n') || 'nur die Nummer', r.requestId ?? '–']),
          ],
        },
        layout: plainTable,
      },
    ],
  })
}
