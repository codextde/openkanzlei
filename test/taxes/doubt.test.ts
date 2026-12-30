import { afterAll, beforeAll, describe, expect, setDefaultTimeout, setSystemTime, test } from 'bun:test'
import { readAccount } from '../../src/core/tax/notices/account.ts'
import { readPrepayments } from '../../src/core/tax/notices/prepayments.ts'
import { dayOf, rowsOf } from '../../src/core/tax/notices/rows.ts'
import { formatCents } from '../../src/core/money.ts'
import type { Client } from '../../src/server/module.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { dues } from '../../src/server/modules/taxes/account.ts'
import { readAssessmentText } from '../../src/server/modules/taxes/readAssessment.ts'
import { enterLines } from '../../src/server/modules/taxes/statement.ts'
import { testClient, type World, world } from '../helpers.ts'

// Every name, number and amount is invented. A wrong amount is worse than none: what the text leaves open has to be asked.
setDefaultTimeout(60_000)
setSystemTime(new Date('2027-01-05T09:00:00Z'))
afterAll(() => void setSystemTime())

const head = `Finanzamt Musterstadt
12.11.2026
Bescheid für 2025 über
Einkommensteuer, Solidaritätszuschlag und Kirchensteuer
Festsetzung und Abrechnung
  Einkommensteuer  Solidaritätszuschlag  Kirchensteuer ev.  Insgesamt
Festgesetzt werden  12.345,00  0,00  1.111,05  13.456,05
`
describe('what is left to pay, and what is paid', () => {
  const settled = { main: 12_345_00, soli: 0, church: 1_111_05, payable: 2_556_05, credited: 10_900_00, doubt: [] }
  test.each([
    'Bitte zahlen Sie bis zum 15.12.2026  2.556,05',
    'Bitte zahlen Sie spätestens am 15.12.2026  2.345,00  0,00  211,05  2.556,05',
    'zu wenig gezahlt  2.345,00  0,00  211,05  2.556,05',
    'Noch zu zahlen  2.345,00  0,00  211,05  2.556,05',
    'Abrechnung nach dem Stand vom 05.11.2026\nabzurechnen sind  12.345,00  0,00  1.111,05  13.456,05\nbereits getilgt  10.000,00  0,00  900,00  10.900,00\nmithin sind zu wenig entrichtet  2.345,00  0,00  211,05  2.556,05',
    'Bitte zahlen Sie bis zum 15.12.2026\n2.556,05 €',
  ])('%s', (text) => expect(readAssessmentText(head + text)).toMatchObject(settled))

  test('refund: the total counts as well', () => {
    expect(readAssessmentText(`${head}zu viel gezahlt  2.345,00  0,00  211,05  2.556,05`)).toMatchObject({ payable: -2_556_05, credited: 16_012_10 })
    expect(readAssessmentText(`${head}mithin sind zu viel entrichtet  2.345,00  0,00  211,05  2.556,05`)).toMatchObject({ payable: -2_556_05, credited: 16_012_10 })
  })
  test('paid and left do not make up the tax: neither is filled in', () => {
    const r = readAssessmentText(`${head}bereits getilgt  10.000,00  0,00  900,00  10.900,00\nBitte zahlen Sie bis zum 15.12.2026  2.606,05`)
    expect(r).toMatchObject({ main: 12_345_00, payable: null, credited: null })
    expect(r.doubt).toEqual(['bereits getilgt 10.000,00 0,00 900,00 10.900,00', 'Bitte zahlen Sie bis zum 15.12.2026 2.606,05'])
  })
})

test('the day of settlement is not the day of the notice', () => {
  const settled = 'Abrechnung nach dem Stand vom 05.11.2026'
  expect(readAssessmentText(`${head}${settled}\nBitte zahlen Sie  2.556,05`).date).toBe('2026-11-12')
  expect(dayOf(rowsOf(`Finanzamt Musterstadt\nBescheid für 2025 über Einkommensteuer\n${settled}`))).toBeNull()
  expect(dayOf(rowsOf('Finanzamt Musterstadt\nBescheid für 2025 über Einkommensteuer\nAbrechnung nach dem\nStand vom 05.11.2026'))).toBeNull()
  expect(dayOf(rowsOf('Kontoauszug zum Steuerkonto\nStand vom 31.03.2027'))).toBe('2027-03-31')
})

describe('statement with columns', () => {
  const lines = (text: string) => readAccount(text).lines.map((l) => [l.tax, l.period, l.amount, l.paid])
  test('fixed, paid and still open are three things', () => {
    const r = readAccount('Kontoauszug\nAbfragedatum: 28.12.2026\nZeitraum  Fällig am  Soll  Ist  Rückstand\nEinkommensteuer\n2025  12.10.2026  1.000,00  400,00  600,00\nUmsatzsteuer\n10/2026  10.12.2026  500,00  0,00  500,00\nSumme  1.500,00  400,00  1.100,00')
    expect(r.lines.map((l) => [l.tax, l.period, l.amount, l.paid])).toEqual([['est', '2025', 1_000_00, 400_00], ['ust', '2026-10', 500_00, 0]])
    expect(r).toMatchObject({ printed: 1_100_00, open: false, unclear: [] })
    expect(lines('Kontoabfrage\nStand: 28.12.2026\nAbgabeart  Zeitraum  fällig am  Betrag  getilgt  offener Betrag\nUmsatzsteuer  Okt 2026  10.12.2026  500,00  200,00  300,00\nLohnsteuer  Nov 2026  10.12.2026  800,00  800,00  0,00')).toEqual([['ust', '2026-10', 500_00, 200_00], ['lsta', '2026-11', 800_00, 800_00]])
  })
  test('without the column of payments they follow from the rest', () => expect(lines('Kontoauszug\nAbgabeart  Zeitraum  fällig am  Soll  Rückstand\nUmsatzsteuer  Okt 2026  10.12.2026  500,00  300,00')).toEqual([['ust', '2026-10', 500_00, 200_00]]))
  test('only what is open: the amounts are no fixed ones', () => expect(readAccount('Kontoauszug\nAbgabeart  Zeitraum  fällig am  Rückstand\nUmsatzsteuer  Okt 2026  10.12.2026  300,00')).toMatchObject({ open: true, lines: [{ amount: 300_00, paid: 0 }] }))
  test('columns that do not add up are asked', () => expect(readAccount('Kontoauszug\nAbgabeart  Zeitraum  fällig am  Soll  Ist  Rückstand\nUmsatzsteuer  Okt 2026  10.12.2026  500,00  200,00  800,00')).toMatchObject({ lines: [], unclear: ['Umsatzsteuer Okt 2026 10.12.2026 500,00 200,00 800,00'] }))
})

describe('prepayments nobody can place are named', () => {
  const read = (text: string) => readPrepayments(rowsOf(`Festsetzung der Vorauszahlungen\n${text}`), 'est')
  test.each([
    'jeweils zum 10.03., 10.06., 10.09. und 10.12.  500,00',
    '10.03.2027  500',
    '10.06.2027  500 €',
    'nachträglich für 2026 fällig am 25.01.2027  1.500,00',
    'am 10.04.2027  500,00',
  ])('%s', (row) => expect(read(row)).toEqual({ lines: [], unclear: [row.replace(/\s+/g, ' ')] }))
  test('the ones beside them are still read', () => {
    const r = read('nachträglich für 2026 fällig am 25.01.2027  1.500,00\n10.03.2027  500,00')
    expect(r.lines.map((l) => [l.period, l.amount])).toEqual([['2027-Q1', 500_00]])
    expect(r.unclear).toEqual(['nachträglich für 2026 fällig am 25.01.2027 1.500,00'])
  })
})

describe('in the books of a client', () => {
  let w: World
  beforeAll(async () => void (w = await world()))
  const file = (c: Client, text: string) => saveDocument(w.db, { clientId: c.id, name: 'Bescheinigungen.pdf', mime: 'application/pdf', bytes: new TextEncoder().encode(`%PDF-1.4 ${crypto.randomUUID()}`), kind: 'tax', status: 'filed', source: 'upload', text, userId: null })

  test('trade tax prepayments of two towns stand beside each other', async () => {
    const c = testClient(w.db, { city: 'Musterstadt' })
    const line = (town: string, amount: number) => ({ tax: 'gewst' as const, kind: 'assessment' as const, period: '2027-Q1', due: '2027-02-15', amount, paid: 0, paidOn: null, town })
    enterLines(w.db, c, [line('Musterstadt', 500_00)], { source: 'Bescheid', userId: 1 })
    enterLines(w.db, c, [line('Nebenstadt', 300_00)], { source: 'Bescheid', userId: 1 })
    // Once more, and a change of the second one.
    enterLines(w.db, c, [line('Musterstadt', 500_00), line('Nebenstadt', 350_00)], { source: 'Bescheid', userId: 1 })
    expect(dues(w.db, c.id).map((d) => [d.title, d.amount]).sort()).toEqual([['Gewerbesteuer Musterstadt, 1. Vorauszahlung 2027', 500_00], ['Gewerbesteuer Nebenstadt, 1. Vorauszahlung 2027', 350_00]])
    expect(w.db.all<{ title: string }>("SELECT title FROM deadlines WHERE clientId = ? AND kind = 'payment' ORDER BY title", [c.id]).map((d) => d.title)).toEqual(['Gewerbesteuer-Vorauszahlung Musterstadt 1. Quartal 2027', 'Gewerbesteuer-Vorauszahlung Nebenstadt 1. Quartal 2027'])
  })

  const notice = (town: string, base: number, rate: number, paid: number, quarter: number) => {
    const tax = (base * rate) / 100
    return `Stadt ${town} Steueramt\nPostfach 12 34\n12.11.2026\nGewerbesteuerbescheid für das Jahr 2025\nSteuermessbetrag  Hebesatz  Gewerbesteuer\n${formatCents(base)}  ${rate} %  ${formatCents(tax)}\nabzüglich Vorauszahlungen  ${formatCents(paid)}\nNachzahlung  ${formatCents(tax - paid)}\nVorauszahlungen 2027\n15.02.2027  ${formatCents(quarter)}\n15.05.2027  ${formatCents(quarter)}\n`
  }
  test('notices of two towns: each has its own row, its own payee, and neither changes the other', async () => {
    const c = testClient(w.db, { city: 'Musterstadt' })
    const save = async (town: string, base: number, rate: number, paid: number, quarter: number) => {
      const { read } = await w.call('taxes.readAssessment', { clientId: c.id, documentId: file(c, notice(town, base, rate, paid, quarter)) })
      expect(read).toMatchObject({ kind: 'gewst', year: 2025, date: '2026-11-12', main: (base * rate) / 100, credited: paid, doubt: [], unclear: [] })
      const { last } = await w.call('taxes.assessmentTemplate', { clientId: c.id, kind: 'gewst', year: 2025, town: read.town })
      const account = read.account.map(({ soli: _s, church: _c, ...l }: { soli?: number; church?: number }) => l)
      await w.call('taxes.saveAssessment', { clientId: c.id, kind: 'gewst', year: 2025, date: read.date, lines: [], main: read.main, credited: read.credited, town: read.town, amends: last?.id ?? null, account })
      return { town: read.town, last }
    }
    expect(await save('Musterstadt', 3_000_00, 400, 10_000_00, 500_00)).toEqual({ town: 'Musterstadt', last: null })
    expect(await save('Nebenstadt', 1_000_00, 350, 3_000_00, 300_00)).toEqual({ town: 'Nebenstadt', last: null })
    // Spelled another way it is the same town, and this notice takes the place of its first one.
    expect((await save('NEBENSTADT', 1_200_00, 350, 3_000_00, 350_00)).last).not.toBeNull()
    const { dues: list } = await w.call('taxes.account', { clientId: c.id })
    expect(list.map((d: { title: string; amount: number }) => [d.title, d.amount]).sort()).toEqual([
      ['Gewerbesteuer Musterstadt 2025', 2_000_00], ['Gewerbesteuer Musterstadt, 1. Vorauszahlung 2027', 500_00], ['Gewerbesteuer Musterstadt, 2. Vorauszahlung 2027', 500_00], ['Gewerbesteuer Nebenstadt 2025', 500_00], ['Gewerbesteuer Nebenstadt 2025', 700_00],
      ['Gewerbesteuer Nebenstadt, 1. Vorauszahlung 2027', 350_00], ['Gewerbesteuer Nebenstadt, 2. Vorauszahlung 2027', 350_00],
    ])
    const prepaid = async (town: string) => (await w.call('taxes.prepayments', { clientId: c.id, tax: 'gewst', year: 2027, town })).quarters.map((q: { main: number }) => q.main)
    expect([await prepaid('Musterstadt'), await prepaid('Nebenstadt')]).toEqual([[500_00, 500_00, 0, 0], [350_00, 350_00, 0, 0]])

    // The bank account of the client's own town is no account of the other one.
    const { payees } = await w.call('taxes.account', { clientId: c.id })
    expect(Object.keys(payees.towns).sort()).toEqual(['Musterstadt', 'Nebenstadt'])
    await w.call('taxes.savePayees', { clientId: c.id, office: payees.office, city: { ...payees.city, iban: 'DE02 1203 0000 0000 2020 51' } })
    const id = list.find((d: { title: string }) => d.title === 'Gewerbesteuer Nebenstadt, 1. Vorauszahlung 2027').id
    await expect(w.call('taxes.orderPayments', { clientId: c.id, ids: [id] })).rejects.toThrow('Die IBAN von Stadt oder Gemeinde Nebenstadt fehlt.')
  })

  describe('the same certificate in a second download', () => {
    const health = (amount = '3.200,00', issuer = 'Beispiel Kranken AG') => `Bescheinigungen verwalten\nVeranlagungszeitraum 2025\nKranken- und Pflegeversicherung\nVersicherungsnehmer\nIdentifikationsnummer  65929970489\nVorname  Eva\nVersicherer\nName  ${issuer}\nBeiträge zur Krankenversicherung (Basisabsicherung)  ${amount}\nBeiträge zur Pflege-Pflichtversicherung  420,00\n`
    const pension = 'Rentenbezugsmitteilung\nLeistungsempfänger\nIdentifikationsnummer  65929970489\nVorname  Eva\nMitteilungspflichtige Stelle\nName  Rentenkasse Musterland\nRentenbetrag  14.400,00\nBeiträge zur Krankenversicherung  1.100,00\n'
    const wage = 'Lohnsteuerbescheinigung für 2025\nArbeitnehmer\nIdentifikationsnummer  65929970489\nVorname  Eva\nArbeitgeber\nName  Beispiel Technik GmbH\nBruttoarbeitslohn  50.000,00\nEinbehaltene Lohnsteuer  8.900,00\n'
    async function taxReturn() {
      const c = testClient(w.db, { name: 'Muster, Eva', legalForm: 'privat' })
      const id = (await w.call('taxes.open', { clientId: c.id, year: 2025, kind: 'est' })).id
      const input = { clientId: c.id, id, persons: [] }
      return {
        add: (text: string) => file(c, text),
        read: async (documentIds: number[]) => (await w.call('taxes.readCertificates', { ...input, documentIds })).certificates.flatMap((x: { lines: object[] }) => x.lines) as { path: string; choice: string; taken: boolean; twin: string | null }[],
        take: (documentIds: number[], choices = {}) => w.call('taxes.takeCertificates', { ...input, documentIds, choices }),
        insurance: async () => (await w.call('taxes.return', { clientId: c.id, id })).data['insurance:A']?.[0].values,
      }
    }
    test('nothing is counted twice, alone or among others', async () => {
      const r = await taxReturn()
      await r.take([r.add(health() + pension)])
      expect(await r.insurance()).toMatchObject({ health: 4_300_00, care: 420_00 })
      const again = r.add(wage + pension + health())
      const lines = await r.read([again])
      expect(lines.filter((l) => l.path.startsWith('insurance')).map((l) => [l.path, l.choice, l.taken, l.twin])).toEqual([['insurance:A/1/health', 'leave', false, 'same'], ['insurance:A/1/health', 'leave', false, 'same'], ['insurance:A/1/care', 'leave', false, 'same']])
      await r.take([again])
      expect(await r.insurance()).toMatchObject({ health: 4_300_00, care: 420_00 })
    })
    test('both files at once', async () => {
      const r = await taxReturn()
      await r.take([r.add(health()), r.add(wage + health())])
      expect(await r.insurance()).toMatchObject({ health: 3_200_00, care: 420_00 })
    })
    test('another amount from the same insurer is asked, another insurer is added', async () => {
      const r = await taxReturn()
      await r.take([r.add(health())])
      const [corrected, other] = [r.add(health('3.350,00')), r.add(health('900,00', 'Zweite Kasse'))]
      expect((await r.read([corrected])).find((l) => l.path.endsWith('/health'))).toMatchObject({ choice: 'leave', twin: 'other' })
      await r.take([corrected], { '0:insurance:A/1/health': 'take' })
      expect(await r.insurance()).toMatchObject({ health: 3_350_00 })
      expect((await r.read([other])).find((l) => l.path.endsWith('/health'))).toMatchObject({ choice: 'add', twin: null })
    })
  })
})
