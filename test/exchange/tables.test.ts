import { beforeEach, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { savePartner } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'
import { send, take, trial } from './help.ts'

let w: World
let c: Client
let year: number
beforeEach(async () => {
  w = await world()
  c = testClient(w.db)
  year = w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])!
  savePartner(w.db, c, { kind: 'customer', name: 'Kundin', account: '10001' })
})
const one = async (name: string, bytes: string) => (await send(w, c.id, [{ name, bytes }])).ids[0]!

test('a table with its own headings is mapped by hand once and known the next time', async () => {
  const table = (nr: string) => `Export vom 01.05.2026\n\nWann;Wieviel;Von;An;Nr\n03.04.2026;1.190,00;10001;8400;${nr}\n04.04.2026;59,50;4930;1200;K-1\n`
  const id = await one('auszug.csv', table('RE-9'))
  await expect(take(w, c.id, id)).rejects.toThrow('Spalten zuordnen')
  expect((await w.call('exchange.importColumns', { clientId: c.id, id }))[1]).toEqual({ name: 'Wieviel', examples: ['1.190,00', '59,50'] })
  await take(w, c.id, id, { mapping: { date: 0, amount: 1, account: 2, contra: 3, doc1: 4 } })
  expect(await trial(w, c.id, year)).toEqual({ 1200: -5_950, 1776: -19_000, 4930: 5_950, 8400: -100_000, 10001: 119_000 })
  const again = await one('auszug2.csv', table('RE-10'))
  expect((await w.call('exchange.importCheck', { clientId: c.id, id: again })).bookings).toMatchObject({ problems: [], ready: 1, duplicates: [5] })
})

test('opening balances from a trial balance: personal accounts go against 9008, the collective account does not count twice', async () => {
  const id = await one('susa.csv', 'Konto;Bezeichnung;Saldo Soll;Saldo Haben\n0800;Gezeichnetes Kapital;;25.000,00\n1200;Bank;23.810,00;\n1400;Forderungen;1.190,00;\n10001;Kundin;1.190,00;\n')
  await take(w, c.id, id, { purpose: 'opening', date: '2026-01-01' })
  expect(await trial(w, c.id, year)).toEqual({ '0800': -2_500_000, 1200: 2_381_000, 9000: 119_000, 9008: -119_000, 10001: 119_000 })
  const more = await one('susa2.csv', 'Konto;Bezeichnung;Saldo Soll;Saldo Haben\n0800;Kapital;;1,00\n1200;Bank;1,00;\n')
  await expect(take(w, c.id, more, { purpose: 'opening', date: '2026-01-01' })).rejects.toThrow('schon EB-Werte gebucht')
})

test('a trial balance that does not balance is refused as opening', async () => {
  const id = await one('susa.csv', 'Konto;Bezeichnung;Saldo\n0800;Kapital;-25000,00\n1200;Bank;24000,00\n')
  await expect(take(w, c.id, id, { purpose: 'opening', date: '2026-01-01' })).rejects.toThrow('Es fehlen 1.000,00 € im Soll')
})

test('Umzug: the steps follow what is in the books, the end needs equal balances', async () => {
  await w.call('exchange.saveMove', { clientId: c.id, source: 'other', firstYear: '2026-01-01' })
  const steps = async () => Object.fromEntries((await w.call('exchange.move', { clientId: c.id })).steps.map((s: any) => [s.key.replace(/:\d+/, ''), s.state]))
  expect(await steps()).toEqual({ accounts: 'open', partners: 'open', texts: 'open', opening: 'open', bookings: 'open', assets: 'open', staff: 'open', documents: 'open', control: 'open' })
  await expect(w.call('exchange.saveMove', { clientId: c.id, finished: true })).rejects.toThrow('Offen ist noch: Eröffnungswerte 2026, Buchungen 2026, Kontrolle 2026.')
  await take(w, c.id, await one('eb.csv', 'Konto;Bezeichnung;Saldo\n0800;Kapital;-25000,00\n1200;Bank;25000,00\n'), { purpose: 'opening', date: '2026-01-01' })
  await take(w, c.id, await one('journal.csv', 'Datum;Betrag;Konto;Gegenkonto;Belegnummer;Text\n03.04.2026;119,00;10001;8400;RE-1;Tisch\n'))
  await take(w, c.id, await one('susa 30.04.2026.csv', 'Konto;Bezeichnung;Saldo\n0800;Kapital;-25000,00\n1200;Bank;25000,00\n1776;USt;-19,00\n8400;Erlöse;-90,00\n10001;Kundin;119,00\n'))
  expect(await steps()).toMatchObject({ opening: 'done', bookings: 'done', documents: 'open', control: 'bad' })
  await take(w, c.id, await one('susa 30.04.2026.csv', 'Konto;Bezeichnung;Saldo\n0800;Kapital;-25000,00\n1200;Bank;25000,00\n1776;USt;-19,00\n8400;Erlöse;-100,00\n10001;Kundin;119,00\n'))
  expect((await w.call('exchange.saveMove', { clientId: c.id, finished: true })).finishedAt).not.toBeNull()
  const letter = await w.fetch(`exchange/${c.id}/letter.pdf`)
  expect(new TextDecoder().decode((await letter.arrayBuffer()).slice(0, 5))).toBe('%PDF-')
})
