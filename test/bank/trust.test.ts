import { beforeEach, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { camtStatement } from '../../src/server/modules/bank/demoStatement.ts'
import { ledgerBalance } from '../../src/server/modules/bank/accounts.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { addDays, today } from '../../src/core/dates.ts'
import { currentClient, type World, world } from '../helpers.ts'

const iban = 'DE02500105170137075030'
const payer = 'DE02120300000000202051'
let w: World
let client: Client
let accountId: number
const call = <T = any>(name: string, input: Record<string, unknown> = {}) => w.call<T>(`bank.${name}`, { clientId: client.id, ...input })
const day = addDays(today(), -2)
const rows = async () => (await call('transactions', { accountId, from: day, to: today() })).rows

beforeEach(async () => {
  w = await world()
  client = currentClient(w.db, { name: 'Kanzlei Test' })
  accountId = (await call('saveAccount', { kind: 'giro', name: 'Anderkonto', account: '1295', iban, trust: true }).catch(() => call('saveAccount', { kind: 'giro', name: 'Anderkonto', account: '1210', iban, trust: true }))).id
  savePartner(w.db, client, { kind: 'customer', name: 'Muster AG', account: '10001', iban: payer })
  post(w.db, client.id, [{ date: day, amount: 50_000, side: 'S', account: '10001', contra: '8400', doc1: 'RE-1001' }])
  const form = new FormData()
  form.append('file', new File([camtStatement({ iban, owner: 'Kanzlei Test', number: 1, from: day, to: day, opening: 0, lines: [{ date: day, amount: 50_000, name: 'Muster AG', iban: payer, text: 'RE-1001' }, { date: day, amount: 70_000, name: 'Gegner GmbH', text: 'Vergleich' }] })], 'a.xml'))
  await w.fetch(`bank/${client.id}/import`, { method: 'POST', body: form })
})

test('Anderkonto: nichts wird als Rechnung erkannt, alles wartet auf dem Konto für Fremdgeld', async () => {
  const list = await rows()
  expect(list.map((r: any) => [r.proposal.lines[0].contra, r.proposal.confidence])).toEqual([['1592', 0.6], ['1592', 0.6]])
  await call('book', { items: list.map((r: any) => ({ id: r.id, lines: r.proposal.lines })) })
  expect(ledgerBalance(w.db, client.id, '1592', today())).toBe(-120_000)
  expect(ledgerBalance(w.db, client.id, '10001', today())).toBe(50_000)
  expect(await call('rules')).toEqual([])
  expect(await call('reconcile', { accountId, until: today() })).toMatchObject({ bank: 120_000, difference: 0 })
})

test('Schon gebuchtes Fremdgeld wird gefunden', async () => {
  const { account } = (await call('accounts'))[0]
  post(w.db, client.id, [{ date: day, amount: 70_000, side: 'S', account, contra: '1592', doc1: 'A-7', text: 'Gegner GmbH' }])
  expect((await rows())[1].proposal).toMatchObject({ kind: 'entry', confidence: 0.97 })
})

test('Fremdes Geld zählt nicht zur Liquidität, wartet nicht auf der Startseite und bezahlt nichts', async () => {
  expect(await call('liquidity')).toMatchObject({ accounts: [], balance: 0 })
  expect(await w.call('bank.waiting')).toEqual([])
  const { id } = await call('savePayment', { kind: 'transfer', purpose: 'other', name: 'X', iban: payer, amount: 100, text: 'Test', date: today() })
  await call('approve', { ids: [id] })
  await expect(call('exportPayments', { ids: [id], bankAccountId: accountId })).rejects.toThrow('Anderkonto')
})
