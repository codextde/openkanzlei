import { today } from '../../../core/dates.ts'
import { taxOffice } from '../../../core/elster/taxnumber.ts'
import { formatEuro, sum } from '../../../core/money.ts'
import { periodLabel, periodRange, periodsOf } from '../../../core/vat/periods.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { addPayments } from '../bank/service.ts'
import { fiscalYearAt } from '../clients/index.ts'
import type { Filing } from '../elster/service.ts'
import { getChart } from '../ledger/chart.ts'
import { post } from '../ledger/service.ts'
import { finishDeadline } from '../practice/service.ts'
import { getSetting } from '../system/settings.ts'
import { type ReturnRow, returnForFiling, returnsOf, settlementAccounts, vatDue, vatSettings } from './service.ts'

/** Bank accounts of the tax offices, typed in once for the whole firm. */
export const officeBank = (db: Db, office: string | null): { iban: string; bic: string | null } | null => (office ? (getSetting<Record<string, { iban: string; bic: string | null }>>(db, 'vat.offices', {})[office] ?? null) : null)

/** What the client owes for a return: Kz 83 of a corrected return minus what was filed before. */
const owedNow = (db: Db, row: ReturnRow): number => row.payable - sum(returnsOf(db, row.clientId, row.kind, row.period).filter((r) => r.status === 'filed' && r.id < row.id).slice(-1).map((r) => r.payable))

/** Books the liability towards the tax office. With an EÜR only the payment counts (§ 11 EStG). */
function book(db: Db, client: Client, row: ReturnRow, amount: number, userId: number | null): number | null {
  if (amount === 0 || client.profitMethod === 'euer') return null
  const accounts = settlementAccounts(getChart(db, client))
  const wanted = row.kind === 'sva' ? `${row.period}-01-31` : periodRange(row.period).to
  const date = [wanted, today()].find((d) => fiscalYearAt(db, client.id, d)?.status === 'open')
  if (!date) return null
  const what = row.kind === 'sva' ? `Sondervorauszahlung ${row.period}` : `USt-Voranmeldung ${periodLabel(row.period)}${row.corrected ? ' berichtigt' : ''}`
  const [id] = post(db, client.id, [{ date, amount: Math.abs(amount), side: amount > 0 ? 'S' : 'H', account: row.kind === 'sva' ? accounts.special : accounts.prepaid, contra: accounts.owed, text: what.slice(0, 60), doc1: `${row.kind === 'sva' ? 'SVZ' : 'UStVA'} ${row.period}`, origin: `vat:${row.kind}:${row.period}:${row.id}` }], { userId, origin: 'vat' })
  return id!
}

/** Puts the transfer into the client's payment list. Returns a sentence when the user has to do something. */
function pay(db: Db, client: Client, row: ReturnRow, amount: number, due: string, userId: number | null): string | null {
  if (amount <= 0) return amount < 0 ? `Das Finanzamt erstattet ${formatEuro(-amount)}.` : null
  if (vatSettings(client).pay === 'mandate') return 'Das Finanzamt bucht den Betrag ab.'
  const bank = officeBank(db, client.taxOffice)
  if (!bank) return 'Keine Überweisung angelegt: Die IBAN des Finanzamts fehlt.'
  const name = row.kind === 'sva' ? `Sondervorauszahlung ${row.period}` : `Umsatzsteuer ${periodLabel(row.period)}`
  try {
    db.tx(() =>
      addPayments(db, client.id, [{ kind: 'transfer', purpose: 'tax', name: `Finanzamt ${taxOffice(client.taxOffice)?.name ?? ''}`.trim(), iban: bank.iban, bic: bank.bic, amount, text: `St.-Nr. ${client.taxNumber ?? ''} ${name}`, date: due < today() ? today() : due, ref: `vat:${row.kind}:${row.period}:${row.id}` }], userId),
    )
    return `Überweisung über ${formatEuro(amount)} angelegt.`
  } catch (error) {
    // The return is filed whatever happens here; the payment can be made up for by hand.
    return `Überweisung nicht angelegt: ${error instanceof Error ? error.message : 'unbekannter Fehler'}`
  }
}

/** A return was filed: fix its figures, book, pay, tick off the deadline. */
export function returnFiled(db: Db, filing: Filing, userId: number | null = null): void {
  const row = returnForFiling(db, filing.id)
  if (!row || row.status === 'filed') return
  const client = getClient(db, row.clientId)
  const at = (filing.sentAt ?? new Date().toISOString()).slice(0, 10)
  const note: (string | null)[] = []
  let entryId: number | null = null
  // A municipality pays by order: a second person approves it and the cash office acts on it.
  if (client.legalForm === 'kommune') {
    if (row.kind === 'ustva' || row.kind === 'sva' || row.kind === 'ust') note.push('Verrechnen und Zahlung anordnen: Gemeinde, Umsatzsteuer.')
  } else if (row.kind === 'ustva' || row.kind === 'sva') {
    const amount = owedNow(db, row)
    entryId = book(db, client, row, amount, userId)
    note.push(pay(db, client, row, amount, row.kind === 'sva' ? `${row.period}-02-10` : vatDue(client, row.period), userId))
  }
  else if (row.kind === 'ust') note.push(pay(db, client, row, owedNow(db, row), today(), userId))
  closeReturn(db, client, row, { filedAt: at, reference: filing.ticket, entryId, note: note.filter(Boolean).join(' ') || null }, userId)
}

/** Marks a report as handed in and ticks off its deadlines. */
export function closeReturn(db: Db, client: Client, row: ReturnRow<any>, values: { filedAt: string; reference: string | null; entryId?: number | null; note?: string | null }, userId: number | null): void {
  db.update('vatReturns', row.id, { ...values, status: 'filed' })
  const { period } = row
  const refs = {
    ustva: [`ustva:${client.id}:${period}`],
    sva: [`ustsva:${client.id}:${period}`],
    dfv: [],
    // A quarterly report also settles the monthly deadlines of a plan made before.
    zm: [`zm:${client.id}:${period}`, ...(period.includes('Q') ? periodsOf(Number(period.slice(0, 4)), 'month').filter((m) => m >= periodRange(period).from.slice(0, 7) && m <= periodRange(period).to.slice(0, 7)).map((m) => `zm:${client.id}:${m}`) : [])],
    oss: [`oss:${client.id}:${row.options.scheme === 'nonEu' ? `n-${period}` : period}`],
    ust: [`return:${client.id}:ust:${period}`],
  }[row.kind]
  for (const ref of refs) finishDeadline(db, ref, userId)
}
