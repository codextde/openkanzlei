import { formatDate, localDay, today } from '../../../core/dates.ts'
import { type EubpRecord, eubpStamp } from '../../../core/payroll/eubpFormat.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { balances, type EntryRow } from '../ledger/service.ts'
import { type EubpResult, eubpSettings, frame } from './eubp.ts'
import { payrollSettings } from './settings.ts'

/** The books for the audit (euBP, Anlage 2): every account with its bookings, except those of customers. */

type Row = Pick<EntryRow, 'date' | 'doc1' | 'text' | 'documentId' | 'createdAt'> & { account: string; debit: number; credit: number; vatRole: string | null; vatRate: number | null; main: string; contra: string }

/** One record for each account (DSKB). An account that moved in any of the years stands in the file of every year (Pflichtenheft FiBu, page 10). */
function yearRecords(db: Db, client: Client, own: string, fy: FiscalYear, to: string, accounts: string[]): EubpRecord[] {
  const chart = getChart(db, client)
  const partners = new Map(db.all<{ account: string; name: string }>('SELECT account, name FROM partners WHERE clientId = ?', [client.id]).map((p) => [p.account, p.name]))
  const rows = Map.groupBy(db.all<Row>(
    `SELECT p.account, p.date, p.debit, p.credit, p.vatRole, e.vatRate, e.account AS main, e.contra, e.doc1, e.text, e.documentId, e.createdAt FROM postings p JOIN entries e ON e.id = p.entryId
     WHERE p.clientId = ? AND p.fiscalYearId = ? AND p.phase <> 'open' AND p.book IN ('all', 'tax') AND p.date <= ? ORDER BY p.date, p.id`, [client.id, fy.id, to]), (r) => r.account)
  const sums = balances(db, client.id, fy, { book: 'tax', to })
  return accounts.map((account): EubpRecord => {
    const personal = chart.isPersonal(account)
    const b = sums.get(account) ?? { opening: 0, debit: 0, credit: 0 }
    return {
      name: 'DSKB',
      values: {
        'org-id': own, abschlart: '0', kontoart: personal ? '1' : '0', ktonr: account, gltab: fy.start, gltbis: fy.end, ktoname: (personal ? partners.get(account) : chart.get(account)?.name) ?? account,
        vwertsoll: Math.max(0, b.opening), vwerthaben: Math.max(0, -b.opening), soll: b.debit, haben: b.credit,
        anbuch: (rows.get(account) ?? []).map((r) => ({
          belegdt: r.date, buchdt: localDay(r.createdAt), gktonr: r.account === r.main ? r.contra : r.main, buchtext: r.text, belegnr: r.doc1, beleg: r.documentId ? '1' : '0', soll: r.debit || null, haben: r.credit || null,
          stsatz: r.vatRate === null ? null : Math.round(r.vatRate * 100), stkz: r.vatRole === null || r.vatRate === null ? null : `${r.vatRole === 'in' ? 'Vorsteuer' : 'Umsatzsteuer'} ${r.vatRate} %`,
        })),
      },
    }
  })
}
/** An account that fills a file alone goes without its bookings (Pflichtenheft FiBu, page 11). */
const withoutBookings = ([r]: EubpRecord[]): EubpRecord[] => [{ ...r!, values: { ...r!.values, anbuch: [] } }]

/** Files of their own for each fiscal year, all of them one shipment (Anlage 5, section 4.1, KENNZSEKO). `until`: last day of the audited time. */
export function booksFiles(db: Db, client: Client, years: FiscalYear[], number = 1, until: string | null = null): EubpResult {
  const own = payrollSettings(client).companyNumber
  if (!own) throw new AppError('Die Betriebsnummer des Mandanten fehlt. Bitte unter Angaben eintragen.')
  const list = years.toSorted((a, b) => a.start.localeCompare(b.start))
  if (!list.length) throw new AppError('Bitte ein Wirtschaftsjahr wählen.')
  const ahead = list.find((fy) => fy.start > today())
  if (ahead) throw new AppError(`Das Wirtschaftsjahr ${ahead.name} hat noch nicht begonnen.`)
  const end = list.at(-1)!.end
  const to = until && until >= list.at(-1)!.start && until < end ? until : end
  const chart = getChart(db, client)
  const moved = new Set(list.flatMap((fy) => [...balances(db, client.id, fy, { book: 'tax', to }).keys()]))
  const accounts = [...moved].filter((a) => !(chart.isPersonal(a) && chart.personalKind(a) === 'customer')).sort((a, b) => a.localeCompare(b))
  if (!accounts.length) throw new AppError(list.length === 1 ? `Im Wirtschaftsjahr ${list[0]!.name} ist nichts gebucht.` : 'In diesen Wirtschaftsjahren ist nichts gebucht.')
  const files = frame(db, { client, settings: eubpSettings(db, client), own, now: eubpStamp(new Date()), from: list[0]!.start, to: to < today() ? to : today(), model: 'AGBPF', first: number }, list.map((fy) => ({ head: [], groups: yearRecords(db, client, own, fy, to, accounts).map((r) => [r]), small: withoutBookings })))
  const open = list.filter((fy) => fy.status !== 'closed')
  return {
    files, people: 0, slips: accounts.length,
    hints: [
      ...open.map((fy) => `Das Wirtschaftsjahr ${fy.name} ist noch nicht abgeschlossen. Spätere Buchungen fehlen in der Datei.`),
      ...(to < end ? [`Buchungen nach dem ${formatDate(to)} sind nicht in der Datei: Dort endet der Prüfzeitraum.`] : []),
    ],
  }
}
