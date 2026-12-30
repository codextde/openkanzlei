import { addDays, addMonths, year } from '../../../core/dates.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoEnd, demoYear } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { type Batch, commitBatch, type Partner, post, savePartner } from '../ledger/service.ts'
import { answerConfirmation, confirmations, createConfirmations, remindConfirmations } from './confirmations.ts'
import { rebuild } from './engine.ts'
import { createInterest, interestClaims } from './interest.ts'
import { createRun } from './runs.ts'
import { items } from './service.ts'

/** Older months are locked in the demo; what is added there gets locked as well. */
function lockOld(db: Db, clientId: number, end: string) {
  const before = addMonths(`${end.slice(0, 7)}-01`, -1)
  for (const batch of db.all<Batch>(`SELECT * FROM batches WHERE clientId = ? AND "end" < ? AND status = 'open' ORDER BY start, id`, [clientId, before])) commitBatch(db, clientId, batch.id)
}

export async function oposDemo(db: Db): Promise<void> {
  const end = demoEnd()
  const day = (back: number) => addDays(end, -back)
  const brandt = demoClient(db, 'brandt')
  const linde = demoClient(db, 'linde')
  db.tx(() => {
    for (const { id } of db.all<{ id: number }>('SELECT id FROM clients')) rebuild(db, db.one<Client>('SELECT * FROM clients WHERE id = ?', [id])!)
    lateCustomers(db, brandt, day)
    catering(db, linde, day)
    for (const c of [brandt, linde]) lockOld(db, c.id, end)
  })
  const lenz = items(db, brandt.id, { account: '10002' }).filter((i) => i.dueDate < day(30)).map((i) => i.id)
  for (const [back, without] of [[75, []], [45, []], [20, lenz]] as const) {
    const overdue = [...new Set(items(db, brandt.id, { kind: 'customer', asOf: day(back) }).filter((i) => i.open > 0).map((i) => i.account))]
    await createRun(db, brandt, { date: day(back), accounts: overdue, without: [...without] }, null)
  }
  for (const id of lenz) db.update('opItems', id, { note: 'Zahlung am Telefon für Ende des Monats zugesagt.' })
  // Who pays late depends on the day of the demo; two of the customers above always do.
  const late = interestClaims(db, brandt, day(12), false).map((c) => c.account)
  await createInterest(db, brandt, { date: day(12), until: day(12), payUntil: day(-2), flatFee: false, accounts: [late.includes('10002') ? '10002' : late[0]!] }, null)
  await yearEndLetters(db, brandt, demoYear())
}

/** Balance confirmations for the last annual accounts: most agree, one invoice is missing on the other side, one partner is silent. */
async function yearEndLetters(db: Db, client: Client, y: number) {
  const asOf = `${y - 1}-12-31`
  const ids: number[] = []
  for (const kind of ['customer', 'supplier'] as const) ids.push(...(await createConfirmations(db, client, { kind, accounts: [], asOf, replyBy: `${y}-01-30` }, null, `${y}-01-12`)).ids)
  const list = confirmations(db, client.id).filter((r) => ids.includes(r.id))
  const [silent, ...answered] = list.toReversed()
  for (const [n, row] of answered.entries()) {
    const missing = n === 0 ? items(db, client.id, { account: row.account, asOf })[0]!.open : 0
    answerConfirmation(db, client.id, row.id, { answeredAt: `${y}-01-${19 + n}`, theirBalance: row.balance - missing, note: null, resolved: false })
  }
  if (silent) await remindConfirmations(db, client, { ids: [silent.id], replyBy: `${y}-02-20` }, null, `${y}-02-06`)
}

/** Customers of the joinery that pay late, partly, too little or without a number. */
function lateCustomers(db: Db, client: Client, day: (back: number) => string) {
  const y = year(day(150))
  const invoice = (back: number, account: string, nr: number, euro: number, text: string, term: number): EntryInput => ({ date: day(back), amount: Math.round(euro * 100), side: 'S', account, contra: '8400', doc1: `${y}-${nr}`, text, dueDate: addDays(day(back), term), cost1: '100' })
  const pays = (back: number, account: string, doc1: string | null, euro: number, text: string): EntryInput => ({ date: day(back), amount: Math.round(euro * 100), side: 'S', account: '1200', contra: account, doc1, text })
  const dietrich = db.one<Partner>("SELECT * FROM partners WHERE clientId = ? AND account = '10005'", [client.id])!
  savePartner(db, client, { kind: 'customer', name: dietrich.name, vatId: 'DE129273398' }, dietrich.id)
  savePartner(db, client, { kind: 'supplier', account: '70006', name: dietrich.name, street: dietrich.street, zip: dietrich.zip, city: dietrich.city, email: dietrich.email, vatId: 'DE129273398', termDays: 30, defaultAccount: '3400' })
  post(db, client.id, [
    invoice(150, '10005', 501, 6_545, 'Ausstellungsmöbel Küche', 21),
    invoice(75, '10006', 502, 1_487.5, 'Schuhschrank nach Maß', 14),
    invoice(40, '10001', 503, 4_760, 'Garderobe Empfang', 14),
    pays(18, '10001', `${y}-503`, 2_000, 'Teilzahlung Hotel Goldener Adler KG'),
    invoice(34, '10003', 504, 3_808, 'Wohnungstüren Haus B', 30),
    pays(6, '10003', `${y}-504`, 3_731.84, 'Zahlung abzüglich 2 % Skonto'),
    pays(9, '10004', null, 2_500, 'Abschlag Bürgerhaus'),
    { date: day(20), amount: 119_000, side: 'H', account: '70006', contra: '3400', doc1: 'DM-2207', text: 'Beschläge aus Lagerauflösung', dueDate: addDays(day(20), 30) },
  ], { batchName: 'Nachbuchungen Debitoren' })
  for (const [account, creditLimit] of [['10005', 1_000_000], ['10001', 500_000], ['10003', 2_500_000]] as const) db.insert('opPartners', { clientId: client.id, account, creditLimit })
}

/** The café invoices catering; it pays VAT when the money comes (Ist-Versteuerung). */
function catering(db: Db, client: Client, day: (back: number) => string) {
  const guests: [name: string, street: string][] = [['Autohaus Kübler GmbH', 'Raiffeisenstraße 3'], ['Notariat Rieger', 'Am Schuppach 9'], ['Volkshochschule Hall e. V.', 'Salinenstraße 6']]
  guests.forEach(([name, street], i) => savePartner(db, client, { kind: 'customer', account: String(10001 + i), name, street, zip: '74523', city: 'Schwäbisch Hall', termDays: 14 }))
  const y = year(day(110))
  const sales: [back: number, guest: number, euro: number, paidAfter: number | null, text: string][] = [[110, 0, 1_428, 12, 'Catering Neuwagenabend'], [83, 2, 642.6, 20, 'Kaffee Herbstprogramm'], [58, 1, 357, 9, 'Empfang Kanzleijubiläum'], [36, 0, 1_190, null, 'Catering Kundenabend'], [24, 2, 535.5, 15, 'Kaffee Dozententreffen'], [8, 1, 416.5, null, 'Weihnachtsfeier Getränke']]
  post(db, client.id, sales.flatMap(([back, guest, euro, paidAfter, text], n): EntryInput[] => {
    const account = String(10001 + guest)
    const doc1 = `C${y}-${n + 1}`
    const amount = Math.round(euro * 100)
    return [
      { date: day(back), amount, side: 'S', account, contra: '4400', doc1, text },
      ...(paidAfter === null ? [] : [{ date: addDays(day(back), paidAfter), amount, side: 'S', account: '1800', contra: account, doc1, text: `Zahlung ${guests[guest]![0]}` } as const]),
    ]
  }), { batchName: 'Rechnungen Catering' })
}
