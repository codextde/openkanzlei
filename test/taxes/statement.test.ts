import { afterAll, beforeAll, expect, setDefaultTimeout, setSystemTime, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { setPrepayments } from '../../src/server/modules/taxes/account.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
setSystemTime(new Date('2027-04-10T09:00:00Z'))
afterAll(() => void setSystemTime())
let w: World
beforeAll(async () => void (w = await world()))

const firm = () => testClient(w.db, { name: 'Beispiel GmbH', city: 'Musterstadt', state: 'NW' })
const file = (c: Client, text: string) => saveDocument(w.db, { clientId: c.id, name: 'Schreiben.pdf', mime: 'application/pdf', bytes: new TextEncoder().encode(`%PDF-1.4 ${crypto.randomUUID()}`), kind: 'assessment', status: 'filed', source: 'upload', text, userId: null })
const read = (c: Client, text: string) => w.call('taxes.readStatement', { clientId: c.id, documentId: file(c, text) })
const compare = (c: Client, r: { lines: unknown[]; open: boolean; paper: string | null }) => w.call('taxes.compareStatement', { clientId: c.id, lines: r.lines, open: r.open, whole: r.paper === 'statement', date: '2027-04-10' })
const dues = async (c: Client) => (await w.call('taxes.account', { clientId: c.id })).dues as { title: string; amount: number; soli: number; church: number; due: string; paid: number; open: number }[]
const due = (c: Client, values: object) => w.db.insert('taxDues', { clientId: c.id, tax: 'ust', year: 2027, kind: 'assessment', due: '2027-02-10', main: 0, createdAt: '2027-01-01T00:00:00.000Z', ...values })

const statement = `Kontoauszug zum Steuerkonto  Stand vom 31.03.2027
Umsatzsteuer
Zeitraum  Wert/Fälligkeit  Betrag in Euro  Erläuterung
Jan 2027  10.02.2027  1.234,00  Voranmeldung
Jan 2027  12.02.2027  -1.234,00  Zahlung
Feb 2027  10.03.2027  700,00  Voranmeldung
Mrz 2027  12.04.2027  90,00  Voranmeldung`

test('statement of the tax office: same, different, new and missing there', async () => {
  const c = firm()
  const january = due(c, { period: '2027-01', main: 1_234_00 })
  w.db.insert('taxPayments', { clientId: c.id, dueId: january, date: '2027-02-12', amount: 1_234_00, createdAt: '2027-02-12T00:00:00.000Z' })
  due(c, { period: '2027-02', main: 650_00, due: '2027-03-10' })
  due(c, { period: '2027-S', main: 80_00 })
  const settled = due(c, { year: 2027, period: '2027-12', main: 30_00, due: '2027-01-11' })
  w.db.insert('taxPayments', { clientId: c.id, dueId: settled, date: '2027-01-11', amount: 30_00, createdAt: '2027-01-11T00:00:00.000Z' })
  due(c, { tax: 'lsta', period: '2027-01', main: 45_00 })
  const r = await read(c, statement)
  expect(r).toMatchObject({ paper: 'statement', date: '2027-03-31', turned: false, open: false, unclear: [] })
  const result = await compare(c, r)
  expect(result.lines).toEqual([
    { state: 'same', amount: 1_234_00, paid: 1_234_00, open: 0, paidOn: '2027-02-12', charge: null }, { state: 'differs', amount: 650_00, paid: 0, open: 650_00, paidOn: null, charge: null }, { state: 'new', amount: null, paid: 0, open: 0, paidOn: null, charge: null },
  ])
  // Only what the statement should have shown: the tax, the year, and nothing settled before its first line.
  expect(result.missing).toEqual([{ title: 'Umsatzsteuer-Sondervorauszahlung 2027', due: '2027-02-10', amount: 80_00 }])
  expect(await w.call('taxes.saveStatement', { clientId: c.id, date: '2027-03-31', lines: r.lines })).toEqual({ added: 1, same: 1, changed: 1, payments: 0 })
  expect((await compare(c, r)).lines.map((l: { state: string }) => l.state)).toEqual(['same', 'same', 'same'])
})

test('a statement that prints debts with a minus is turned round when the own account proves it', async () => {
  const c = firm()
  due(c, { period: '2027-01', main: 1_234_00 })
  const r = await read(c, 'Steuerart: Umsatzsteuer\nAbfragedatum: 31.03.2027\nZeitraum  Wert/Fälligkeit  Betrag in Euro  Erläuterung\nJan 2027  10.02.2027  -1.234,00  Voranmeldung')
  expect(r).toMatchObject({ turned: true, lines: [{ amount: 1_234_00 }] })
})

test('a list of payments only: the amount comes from the own account, the payment is entered', async () => {
  const c = firm()
  due(c, { period: '2027-02', main: 700_00, due: '2027-03-10' })
  const r = await read(c, 'Steuerkonto\nZahlungen und Erstattungen  Stand 31.03.2027\nUmsatzsteuer  Feb 2027  10.03.2027  -700,00  Lastschrift')
  expect(r.lines).toEqual([{ tax: 'ust', kind: 'assessment', period: '2027-02', due: '2027-03-10', amount: 700_00, paid: 700_00, paidOn: '2027-03-10', town: '' }])
  await w.call('taxes.saveStatement', { clientId: c.id, date: '2027-03-31', lines: r.lines })
  expect((await dues(c))[0]).toMatchObject({ amount: 700_00, paid: 700_00, open: 0 })
})

test('a reminder never takes back what is entered as paid', async () => {
  const c = firm()
  const id = due(c, { period: '2027-02', main: 700_00, due: '2027-03-10' })
  w.db.insert('taxPayments', { clientId: c.id, dueId: id, date: '2027-03-29', amount: 700_00, createdAt: '2027-03-29T00:00:00.000Z' })
  const r = await read(c, 'Finanzamt Musterstadt  Datum 26.03.2027\nMahnung\nAbgabeart  Zeitraum  fällig am  Rückstand EUR  Säumniszuschläge EUR\nUmsatzsteuer  Feb 2027  10.03.2027  700,00  7,00\nGesamtbetrag  707,00')
  expect(r).toMatchObject({ paper: 'reminder', open: true, difference: 0 })
  const { lines } = await compare(c, r)
  expect(lines[0]).toMatchObject({ state: 'differs', open: 0, paidOn: '2027-03-29' })
  // The penalty this program expects stands beside the one the office asks for.
  expect(lines[1]).toMatchObject({ state: 'new', charge: 7_00 })
  expect(await w.call('taxes.saveStatement', { clientId: c.id, date: '2027-03-26', open: true, lines: r.lines })).toEqual({ added: 1, same: 1, changed: 0, payments: 0 })
  expect((await dues(c)).map((d) => [d.title, d.amount, d.open]).sort()).toEqual([['Umsatzsteuer Februar 2027', 700_00, 0], ['Zuschlag zur Umsatzsteuer Februar 2027', 7_00, 7_00]])
})

test('prepayment notice: quarters with surcharge and church tax, payment dates and the time for an objection', async () => {
  const c = testClient(w.db, { name: 'Eva Beispiel', legalForm: 'privat', profitMethod: 'euer', state: 'NW' })
  setPrepayments(w.db, c, 'est', 2027, [{ quarter: 2, due: '2027-06-10', main: 1_000_00, soli: 0, church: 0 }])
  const text = `Finanzamt Musterstadt  Datum: 05.04.2027
Bescheid für 2027 über Einkommensteuer, Solidaritätszuschlag und Kirchensteuer
Festsetzung der Vorauszahlungen
fällig am  Einkommensteuer  Kirchensteuer  Solidaritätszuschlag  Insgesamt
10.06.2027  2.500,00  200,00  137,50  2.837,50
10.09.2027  2.500,00  200,00  137,50  2.837,50`
  const r = await read(c, text)
  expect(r).toMatchObject({ paper: 'prepayment', date: '2027-04-05' })
  expect((await compare(c, r)).lines.map((l: { state: string }) => l.state)).toEqual(['differs', 'new'])
  expect(await w.call('taxes.saveStatement', { clientId: c.id, date: '2027-04-05', lines: r.lines, paper: 'prepayment' })).toMatchObject({ added: 1, changed: 1 })
  expect((await dues(c)).map((d) => [d.title, d.amount, d.soli, d.church])).toEqual([['Einkommensteuer, 3. Vorauszahlung 2027', 2_837_50, 137_50, 200_00], ['Einkommensteuer, 2. Vorauszahlung 2027', 2_837_50, 137_50, 200_00]])
  const kept = w.db.all<{ title: string; due: string; kind: string }>("SELECT title, due, kind FROM deadlines WHERE clientId = ? AND status = 'open' ORDER BY due", [c.id])
  // 5 April + 4 days = 9 April (§ 122 Abs. 2 AO), one month later is a Sunday.
  expect(kept).toContainEqual({ title: 'Einspruch gegen Vorauszahlungsbescheid Einkommensteuer 2027', due: '2027-05-10', kind: 'objection' })
  expect(kept).toContainEqual({ title: 'Einkommensteuer-Vorauszahlung 3. Quartal 2027', due: '2027-09-10', kind: 'payment' })
})

test('a paper of another kind is named instead of read wrongly', async () => {
  const c = firm()
  expect(await read(c, 'Bescheid für 2025 über Körperschaftsteuer und Solidaritätszuschlag\nFestgesetzt werden 1.000,00 55,00\nweiterer Text')).toMatchObject({ paper: 'assessment', lines: [] })
  expect(await w.call('taxes.readAssessment', { clientId: c.id, documentId: file(c, 'Finanzamt Musterstadt Datum 26.03.2027\nMahnung\nUmsatzsteuer Feb 2027 10.03.2027 700,00') })).toMatchObject({ paper: 'reminder', found: 0, lines: [] })
  expect(w.call('taxes.readStatement', { clientId: c.id, documentId: file(c, 'kurz') })).rejects.toThrow('kein lesbarer Text')
  const stranger = firm()
  expect(w.call('taxes.readStatement', { clientId: stranger.id, documentId: file(c, statement) })).rejects.toThrow()
})

test('trade tax notice of a town: other years, prepayments and the surcharge go along', async () => {
  const c = testClient(w.db, { name: 'Gamma GmbH', city: 'Musterstadt' })
  const documentId = file(c, `Stadt Musterstadt
Gewerbesteuerbescheid
Datum: 12.02.2027
Jahr  neuer Messbetrag  alter Messbetrag  Hebesatz %  neue Jahressteuer  alte Jahressteuer  Änderung
2024  2.000,00  1.500,00  400  8.000,00  6.000,00  2.000,00
2025  3.000,00  2.000,00  400  12.000,00  8.000,00  4.000,00
Verspätungszuschlag 2024  75,00
Vorauszahlungen 2027
15.05.2027  3.000,00`)
  const first = await w.call('taxes.readAssessment', { clientId: c.id, documentId })
  expect(first.read).toMatchObject({ kind: 'gewst', year: 2024, years: [2024, 2025], main: 8_000_00 })
  const second = await w.call('taxes.readAssessment', { clientId: c.id, documentId, year: 2025 })
  expect(second.read).toMatchObject({ year: 2025, main: 12_000_00, credited: 8_000_00 })
  await w.call('taxes.saveAssessment', { clientId: c.id, kind: 'gewst', year: 2025, date: '2027-02-12', lines: [], main: 12_000_00, credited: 8_000_00, documentId, town: second.read.town, account: second.read.account })
  expect((await dues(c)).map((d) => [d.title, d.amount]).sort()).toEqual([['Gewerbesteuer Musterstadt 2025', 4_000_00], ['Gewerbesteuer Musterstadt, 2. Vorauszahlung 2027', 3_000_00], ['Zuschlag zur Gewerbesteuer Musterstadt 2024', 75_00]])
})
