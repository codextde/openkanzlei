import { beforeAll, expect, test } from 'bun:test'
import { addDays, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { ledgerBalance } from '../../src/server/modules/bank/accounts.ts'
import { person, type Actor } from '../admin/actors.ts'
import { currentClient } from '../helpers.ts'
import { allRefused, type LegalWorld, legalWorld } from './setup.ts'

let l: LegalWorld
let own: Client
let chief: Actor
const day = (n: number) => addDays(today(), -n)

beforeAll(async () => {
  l = await legalWorld()
  own = currentClient(l.w.db, { name: 'Kanzlei, eigene Bücher' })
  chief = await person(l.w, { kind: 'staff', role: 'admin', email: 'chef@test.example', allClients: true })
})
const line = (bankAccountId: number, amount: number, name: string, date = day(3)) => l.w.db.insert('bankTransactions', { clientId: own.id, bankAccountId, date, valueDate: date, amount, name, text: 'Zahlung', hash: crypto.randomUUID() })

test('account of a matter: advance, expenses, court fees and the invoice that takes everything', async () => {
  const { clerk, id, w, mine } = l
  const calculation = (positions: object[]) => ({ kind: 'rvg', input: { value: 1_000_000, vatPercent: 19, positions } })
  const advance = await clerk.call('legal.saveFee', { matterId: id, title: 'Vorschuss', calculation: calculation([{ no: 3100 }]) })
  const first = await clerk.call('legal.invoiceFee', { id: advance.id, advance: true, date: today() })
  await w.call('practice.issueInvoices', { ids: [first.invoiceId] })
  const gross = w.db.value<number>('SELECT gross FROM feeInvoices WHERE id = ?', [first.invoiceId])!
  await w.call('practice.payInvoice', { id: first.invoiceId, date: today(), amount: gross })
  expect((await clerk.call('legal.account', { matterId: id })).advance).toBe(gross)
  const { id: expense } = await clerk.call('legal.addExpense', { matterId: id, rule: 7004, date: day(5), text: 'Bahnfahrt', amount: 8_000 })
  await clerk.call('legal.addOutlay', { matterId: id, date: day(9), direction: 'out', amount: 106_500, party: 'Landgericht Hamburg', text: 'Gerichtskosten' })
  const last = await clerk.call('legal.saveFee', { matterId: id, title: 'Schluss', calculation: calculation([{ no: 3100 }, { no: 3104 }, { no: 7002 }]) })
  const { invoiceId } = await clerk.call('legal.invoiceFee', { id: last.id, advance: false, date: today() })
  // 652.00 × 2.5 + 20 + 80 = 1,730.00 net
  expect(w.db.one('SELECT net, gross, deducted, closing LIKE \'%1.065,00%durchlaufender Posten%\' AS told FROM feeInvoices WHERE id = ?', [invoiceId])).toEqual({ net: 173_000, gross: 205_870, deducted: gross, told: 1 })
  expect(w.db.value("SELECT law FROM feeLines WHERE invoiceId = ? AND kind = 'expense'", [invoiceId])).toBeNull()
  await expect(clerk.call('legal.removeExpense', { id: expense })).rejects.toThrow('schon auf einer Rechnung')
  await w.call('practice.issueInvoices', { ids: [invoiceId] })
  expect(await clerk.call('legal.account', { matterId: id })).toMatchObject({ fees: 205_870 - gross, outlays: 106_500, unbilled: 0, advance: 0, due: 205_870 - gross + 106_500 })
  expect((await clerk.fetch(`legal/matters/${id}/account/pdf`)).headers.get('content-type')).toBe('application/pdf')
  // Client money pays the rest, but never more than the invoice asks for.
  await clerk.call('legal.addMoney', { matterId: id, date: day(1), direction: 'in', amount: 500_000, party: 'Holzwerk', purpose: 'Zahlung' })
  await expect(clerk.call('legal.payFromMoney', { matterId: id, invoiceId, amount: 400_000, date: today() })).rejects.toThrow('nur')
  await clerk.call('legal.payFromMoney', { matterId: id, invoiceId, amount: 205_870 - gross, date: today() })
  expect(await clerk.call('legal.account', { matterId: id })).toMatchObject({ fees: 0, money: 500_000 - 205_870 + gross })
  expect(w.db.value('SELECT clientId FROM feeInvoices WHERE id = ?', [invoiceId])).toBe(mine.id)
})

test('trust account in the own books: posting, bank lines to matters, reconciliation', async () => {
  const { clerk, id, w } = l
  await expect(chief.call('legal.connectTrust')).rejects.toThrow('eigenen Bücher')
  const fees = await w.call('practice.feeSettings')
  await w.call('practice.saveFeeSettings', { ...fees, ownClientId: own.id })
  const { id: bankId } = await chief.call('legal.connectTrust')
  const second = (await clerk.call('legal.addMatter', { clientId: l.mine.id, title: 'Zweite Sache', area: 'civil' })).id
  // What was entered before the books were connected is posted on request.
  let check = await chief.call('legal.trustCheck', { date: today() })
  expect([check.unposted.length, check.liability]).toEqual([2, 0])
  expect(await chief.call('legal.postTrust')).toEqual({ posted: 2, failed: [] })
  check = await chief.call('legal.trustCheck', { date: today() })
  expect(check.liability).toBe(check.files)
  expect(check.ledger).toBe(check.files)

  // A line for two matters.
  const tx = line(bankId, 90_000, 'Holzwerk Nord GmbH')
  await expect(chief.call('legal.assignTrust', { transactionId: tx, parts: [{ matterId: id, amount: 60_000, party: 'Holzwerk', purpose: 'Rate' }] })).rejects.toThrow('Aufteilung')
  await chief.call('legal.assignTrust', { transactionId: tx, parts: [{ matterId: id, amount: 60_000, party: 'Holzwerk', purpose: 'Rate' }, { matterId: second, amount: 30_000, party: 'Holzwerk', purpose: 'Rate' }] })
  expect((await clerk.call('legal.account', { matterId: second })).money).toBe(30_000)
  // An entry made by hand in the file and posted finds its bank line without a second booking.
  const out = await clerk.call('legal.addMoney', { matterId: second, date: today(), direction: 'out', amount: 30_000, party: 'Meine GmbH', purpose: 'Weiterleitung' })
  expect(out.notPosted).toBeNull()
  const before = ledgerBalance(w.db, own.id, '1295', today())
  await chief.call('legal.assignTrust', { transactionId: line(bankId, -30_000, 'Meine GmbH', today()), parts: [{ matterId: second, amount: -30_000, party: 'Meine GmbH', purpose: 'Weiterleitung', moneyId: out.id }] })
  expect(ledgerBalance(w.db, own.id, '1295', today())).toBe(before)
  check = await chief.call('legal.trustCheck', { date: today() })
  expect([check.ledger, check.liability, check.unposted.length, check.strange.length, check.openLines]).toEqual([check.files, check.files, 0, 0, 0])
  expect(check.matters.find((m: { matterId: number }) => m.matterId === second)).toMatchObject({ file: 0, ledger: 0 })
  expect((await chief.fetch(`legal/trust/pdf?date=${today()}`)).headers.get('content-type')).toBe('application/pdf')
  expect((await chief.call('legal.trustLines', { state: 'all' })).map((x: { matters: string }) => x.matters)).toHaveLength(2)
})

test('court fees straight from the bank statement of the firm', async () => {
  const { id, w } = l
  const bank = w.db.insert('bankAccounts', { clientId: own.id, kind: 'giro', name: 'Geschäftskonto', account: '1200', active: 1, createdAt: today() })
  const tx = line(bank, -48_300, 'Landesoberkasse')
  expect((await chief.call('legal.bankLines')).map((x: { id: number }) => x.id)).toEqual([tx])
  const { id: outlay } = await chief.call('legal.outlayFromBank', { matterId: id, transactionId: tx, party: 'Landesoberkasse', text: 'Vorschuss Gutachten' })
  expect(ledgerBalance(w.db, own.id, '1590', today())).toBe(48_300)
  await chief.call('legal.removeOutlay', { id: outlay })
  expect(ledgerBalance(w.db, own.id, '1590', today())).toBe(0)
  expect(await chief.call('legal.bankLines')).toHaveLength(1)
})

test('rights: other matters and the books of the firm stay closed', async () => {
  const { w, clerk, foreign, id, foreignFee } = l
  const { invoiceId } = await w.call('legal.invoiceFee', { id: foreignFee, advance: false, date: today() })
  const outlay = (await w.call('legal.addOutlay', { matterId: foreign, date: today(), direction: 'out', amount: 100, party: 'Gericht', text: 'Kosten' })).id
  const expense = (await w.call('legal.addExpense', { matterId: foreign, date: today(), rule: 7006, text: 'Parken', amount: 100 })).id
  expect(await allRefused(clerk, [
    ['legal.account', { matterId: foreign }], ['legal.addExpense', { matterId: foreign, rule: 7006, date: today(), text: 'Parken', amount: 1 }], ['legal.removeExpense', { id: expense }], ['legal.addOutlay', { matterId: foreign, date: today(), direction: 'out', amount: 1, party: 'Gericht', text: 'Kosten' }], ['legal.removeOutlay', { id: outlay }],
    ['legal.freeInvoices', { matterId: foreign }], ['legal.linkInvoices', { matterId: foreign, ids: [invoiceId] }], ['legal.payFromMoney', { matterId: foreign, invoiceId, amount: 1, date: today() }], ['legal.outlayFromBank', { matterId: foreign, transactionId: 1, party: 'Gericht', text: 'Kosten' }],
    ['legal.trustLines', {}], ['legal.trustWaiting', {}], ['legal.trustCheck', { date: today() }], ['legal.postTrust', {}], ['legal.bankLines', {}], ['legal.assignTrust', { transactionId: 1, parts: [{ matterId: id, amount: 1, party: 'Karl', purpose: 'Zahlung' }] }],
  ])).toEqual([])
  await expect(clerk.call('legal.linkInvoices', { matterId: id, ids: [invoiceId] })).rejects.toThrow('nicht zum Mandanten')
  await expect(clerk.call('legal.payFromMoney', { matterId: id, invoiceId, amount: 1, date: today() })).rejects.toThrow('dieser Akte')
  expect((await clerk.fetch('legal/trust/pdf')).status).toBe(403)
  expect((await clerk.fetch(`legal/matters/${foreign}/account/pdf`)).status).toBe(404)
})
