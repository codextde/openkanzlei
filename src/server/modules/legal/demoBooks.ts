import { addDays, addMonths, daysInMonth, today, year } from '../../../core/dates.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { nextWorkday } from '../../../core/tax/deadlines.ts'
import { periodLabel } from '../../../core/vat/periods.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { demoYear } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { saveBankAccount } from '../bank/accounts.ts'
import { addFiscalYear, createClient, saveClientSetting } from '../clients/index.ts'
import { fileByHand } from '../elster/sending.ts'
import { getChart } from '../ledger/chart.ts'
import { commitBatch, post } from '../ledger/service.ts'
import { feeSettings } from '../practice/feeData.ts'
import { book } from '../practice/feeIssue.ts'
import type { InvoiceRow } from '../practice/fees.ts'
import { type FirmProfile, getSetting, setSetting } from '../system/settings.ts'
import { prepareReturn, vatYear } from '../vat/returns.ts'
import { settlementAccounts, vatSettings } from '../vat/service.ts'

const opening = 41_280_15

/** The firm as its own client, with its business account. */
export function demoFirm(db: Db): { own: Client; business: number } {
  const start = `${demoYear() - 1}-01-01`
  const firm = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const id = createClient(db, {
    number: 10100, name: `${firm.name}, eigene Bücher`, legalForm: 'partg', chart: 'skr03', profitMethod: 'euer', vatMethod: 'soll', vatPeriod: 'month', taxNumber: '9198011310061', taxOffice: '9198', country: 'DE', state: 'BW', fiscalYearStart: start,
    street: firm.street, zip: firm.zip, city: firm.city, email: firm.email, contact: firm.owner, bankName: firm.bank, iban: firm.iban, bic: firm.bic, since: start, industry: 'Steuerberatung und Rechtsberatung',
  })
  for (let y = demoYear(); y <= year(today()); y++) addFiscalYear(db, id, `${y}-01-01`)
  saveClientSetting(db, id, 'vat', { ...vatSettings(getClient(db, id)), pay: 'mandate' })
  setSetting(db, 'practice.fees', { ...feeSettings(db), ownClientId: id })
  const own = getClient(db, id)
  return { own, business: saveBankAccount(db, own, { kind: 'giro', name: 'Geschäftskonto Sparkasse', account: '1200', iban: firm.iban, startDate: start, startBalance: opening }) }
}

/** What a small firm earns and spends, its invoices with their payments, and the VAT returns up to today. */
export function demoBooks(db: Db, own: Client, business: number, userId: number | null): void {
  const now = today()
  const start = `${demoYear() - 1}-01-01`
  post(db, own.id, [{ date: start, amount: opening, side: 'S', account: '1200', contra: '9000', text: 'Eröffnungsbilanz', phase: 'open' }, { date: start, amount: opening, side: 'H', account: '0880', contra: '9000', text: 'Eröffnungsbilanz', phase: 'open' }], { userId, origin: 'opening' })
  /** Money on the business account: the line of the statement and its booking. */
  const pay = (rows: (EntryInput & { name: string })[]) => {
    const past = rows.filter((r) => r.date < now)
    const ids = post(db, own.id, past.map(({ name, ...entry }) => ({ ...entry, account: '1200' })), { userId, origin: 'bank' })
    past.forEach((r, i) => {
      const transactionId = db.insert('bankTransactions', { clientId: own.id, bankAccountId: business, date: r.date, valueDate: r.date, amount: r.side === 'S' ? r.amount : -r.amount, name: r.name, text: r.text ?? '', hash: crypto.randomUUID() })
      db.insert('bankLinks', { transactionId, entryId: ids[i]! })
    })
  }
  const months: Parameters<typeof pay>[0] = []
  for (let first = start, n = 0; first < now; first = addMonths(first, 1), n++) {
    const on = (day: number) => nextWorkday(`${first.slice(0, 8)}${String(Math.min(day, daysInMonth(year(first), Number(first.slice(5, 7))))).padStart(2, '0')}`, 'BW')
    const costs: [day: number, contra: string, cents: number, name: string, text: string, taxKey?: string][] = [
      [1, '4210', 2_380_00, 'Hausverwaltung Gerbergasse', 'Miete Kanzleiräume', '9'], [5, '4806', 714_00, 'Rechenzentrum Kocher eG', 'Server und Programme', '9'], [9, '4920', 107_10, 'Telefon Hohenlohe', 'Telefon und Internet', '9'],
      [15, '4360', 189_00, 'Berufshaftpflicht Süd VVaG', 'Berufshaftpflicht'], [26, '4130', 1_870_00, 'Krankenkasse', 'Sozialversicherung'], [27, '4120', 8_900_00, 'Gehälter', 'Gehälter'], [28, '1800', 8_200_00, 'Johanna Sommer', 'Privatentnahme'],
    ]
    months.push({ date: on(12), amount: 26_180_00 + (((n * 7) % 5) - 2) * 595_00, side: 'S', account: '1200', contra: '8400', name: 'Sammeleinzug Honorare', text: 'Honorare der übrigen Mandate' })
    for (const [day, contra, amount, name, text, taxKey] of costs) months.push({ date: on(day), amount, side: 'H', account: '1200', contra, taxKey, name, text })
  }
  pay(months.sort((a, b) => a.date.localeCompare(b.date)))

  for (const row of db.all<InvoiceRow>("SELECT * FROM feeInvoices WHERE status = 'issued' AND bookedEntryId IS NULL AND date >= ? ORDER BY date, id", [start])) book(db, row, getClient(db, row.clientId), userId)
  pay(db.all<{ date: string; amount: number; number: string; account: string; name: string }>(
    `SELECT p.date, p.amount, i.number, k.account, k.name FROM feePayments p JOIN feeInvoices i ON i.id = p.invoiceId JOIN clients c ON c.id = i.clientId JOIN partners k ON k.clientId = ? AND k.kind = 'customer' AND k.customerNumber = c.number
     WHERE i.bookedEntryId IS NOT NULL AND p.amount > 0 ORDER BY p.date, p.id`, [own.id]).map((p) => ({ date: p.date, amount: p.amount, side: 'S', account: '1200', contra: p.account, doc1: p.number, name: p.name, text: `Rechnung ${p.number}` })))

  const { prepaid } = settlementAccounts(getChart(db, own))
  for (let y = demoYear() - 1; y <= year(now); y++) {
    for (const p of vatYear(db, own, y)) {
      if (p.state !== 'ready' || p.due >= now) continue
      const { filingId } = prepareReturn(db, own, p.period, {}, userId)
      const date = addDays(p.due, -1)
      db.update('filings', filingId, { createdAt: `${date}T08:40:00.000Z` })
      fileByHand(db, own.id, filingId, { date, ticket: `et${date.replaceAll('-', '')}${String(filingId).padStart(9, '0')}` }, userId)
      db.run('UPDATE filingLog SET at = ? WHERE filingId = ?', [`${date}T09:15:00.000Z`, filingId])
      pay([{ date: p.due, amount: p.payable, side: 'H', account: '1200', contra: prepaid, name: 'Finanzamt', text: `USt ${periodLabel(p.period)}` }])
    }
  }
  const lockBefore = addMonths(`${now.slice(0, 7)}-01`, -2)
  for (const { id } of db.all<{ id: number }>(`SELECT id FROM batches WHERE clientId = ? AND status = 'open' AND "end" < ? ORDER BY start, id`, [own.id, lockBefore])) commitBatch(db, own.id, id, userId)
}
