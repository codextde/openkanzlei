import { beforeAll, describe, expect, test } from 'bun:test'
import { townKeyIn } from '../../src/core/tax/notices/tradeData.ts'
import type { Client } from '../../src/server/module.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { dues, setPrepayments } from '../../src/server/modules/taxes/account.ts'
import { enterLines } from '../../src/server/modules/taxes/statement.ts'
import { findTown } from '../../src/server/modules/taxes/towns.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
type Line = Parameters<typeof enterLines>[2][number]
const line = (town: string, amount: number, more: Partial<Line> = {}): Line => ({ tax: 'gewst', kind: 'assessment', period: '2027-Q1', due: '2027-02-15', amount, paid: 0, paidOn: null, town, ...more })
const enter = (c: Client, lines: Line[], more = {}) => enterLines(w.db, c, lines, { source: 'Bescheid', userId: 1, ...more })
/** The way rows were kept before towns had names. */
const old = (c: Client, main: number, more: object = {}) => w.db.insert('taxDues', { clientId: c.id, tax: 'gewst', year: 2027, kind: 'prepayment', quarter: 1, due: '2027-02-15', main, createdAt: '2026-12-01T00:00:00.000Z', ...more })
const rows = (c: Client) => dues(w.db, c.id).filter((d) => d.tax === 'gewst').map((d) => [d.town, d.amount]).sort()
const deadlines = (c: Client) => w.db.all<{ title: string }>("SELECT title FROM deadlines WHERE clientId = ? AND kind = 'payment' AND status = 'open' ORDER BY title", [c.id]).map((d) => d.title)

describe('which town a name means', () => {
  const at = (stored: string[], name: string) => {
    const c = testClient(w.db, { city: 'Halle' })
    for (const [i, town] of stored.entries()) old(c, 1, { town, quarter: i + 1 })
    return findTown(w.db, c.id, name)
  }
  test.each([
    // Nobody has to be asked: one town in the list, the same words, or words cut short.
    [[], 'Crailsheim', 'Crailsheim'], [['Crailsheim'], 'CRAILSHEIM', 'Crailsheim'], [['Ellwangen (Jagst)'], 'Ellwangen', 'Ellwangen (Jagst)'], [['Ellwangen'], 'Ellwangen (Jagst)', 'Ellwangen'],
    [['Halle (Westf.)'], 'Halle (Westfalen)', 'Halle (Westf.)'], [['Neustadt an der Weinstraße'], 'Neustadt a.d. Weinstraße', 'Neustadt an der Weinstraße'], [['Weiden i.d.OPf.'], 'Weiden in der Oberpfalz', 'Weiden i.d.OPf.'], [['Sankt Ingbert'], 'St. Ingbert', 'Sankt Ingbert'],
    // A whole name stands for itself, also beside a longer or a similar one.
    [['Halle (Saale)'], 'Halle (Westf.)', 'Halle (Westf.)'], [['Halle (Saale)', 'Halle (Westf.)'], 'Halle (Saale)', 'Halle (Saale)'], [['Essen'], 'Essen (Oldenburg)', 'Essen (Oldenburg)'], [[], 'Essen', 'Essen'],
    // Not in the list, e.g. because it became part of another one.
    [[], 'Musterstadt', 'Musterstadt'], [['Musterstadt'], 'Nebenstadt', 'Nebenstadt'], [[], '', ''],
  ])('%p, %p: %p', (stored, name, town) => expect(at(stored, name)).toEqual({ town, choices: [] }))
  test.each([
    [[], 'Halle', ['Halle (Saale)', 'Halle (Westf.)']], [['Halle (Saale)'], 'Halle', ['Halle (Saale)', 'Halle (Westf.)']], [['Halle (Westf.)', 'Halle (Saale)'], 'Halle', ['Halle (Saale)', 'Halle (Westf.)']],
    [['Halle'], 'Halle (Saale)', ['Halle', 'Halle (Saale)']], [[], 'Neustadt', ['Neustadt (Hessen)', 'Neustadt an der Weinstraße', 'Neustadt in Holstein']], [['Neustadt an der Weinstraße'], 'Neustadt', ['Neustadt an der Weinstraße', 'Neustadt (Hessen)']],
    [[], 'Frankfurt', ['Frankfurt am Main', 'Frankfurt (Oder)']], [['Essen (Oldenburg)'], 'Essen', ['Essen (Oldenburg)', 'Essen']], [['Musterstadt'], 'Musterstadt Nord', ['Musterstadt', 'Musterstadt Nord']],
  ])('%p, %p: one of %p', (stored, name, choices) => {
    const found = at(stored, name)
    expect(found.choices).toEqual(expect.arrayContaining(choices))
    expect(new Set(found.choices).size).toBe(found.choices.length)
  })
  test('municipalities with the very same name can be told apart', () => {
    const { choices } = at([], 'Berg')
    expect(choices).toEqual(expect.arrayContaining(['Berg (Pfalz)', 'Berg (Baden-Württemberg, 08436013)']))
    const bavarian = choices.filter((c) => /^Berg \(Bayern, 09\d{6}\)$/.test(c))
    expect(bavarian.length).toBeGreaterThan(1)
    // The chosen name is clear from then on, also beside its twin.
    expect(at([bavarian[0]!], bavarian[1]!)).toEqual({ town: bavarian[1]!, choices: [] })
  })
  test('the municipality key of a digital notice decides, unless the letterhead names another town', () => {
    const c = testClient(w.db)
    old(c, 1, { town: 'Halle (Westf.)' })
    expect(findTown(w.db, c.id, 'Halle', '15002000')).toEqual({ town: 'Halle (Saale)', choices: [] })
    expect(findTown(w.db, c.id, 'Halle', '05754012')).toEqual({ town: 'Halle (Westf.)', choices: [] })
    expect(findTown(w.db, c.id, null, '08127014')).toEqual({ town: 'Crailsheim', choices: [] })
    expect(findTown(w.db, c.id, 'Ellwangen', '08127014')).toEqual({ town: 'Ellwangen', choices: [] })
    expect(findTown(w.db, c.id, 'Crailsheim', '00000000')).toEqual({ town: 'Crailsheim', choices: [] })
    expect([townKeyIn([{ name: 'factur-x.xml' }, { name: 'Gewerbesteuer-XML-15002000-3102000000000-2026-12-22.xml' }]), townKeyIn([{ name: 'Gewerbesteuer-XML.xml' }])]).toEqual(['15002000', null])
  })
})

describe('the same notice stands on the account once', () => {
  test('it does not matter where the client is, what the return says, or what comes in between', async () => {
    const c = testClient(w.db, { city: 'Kocherau' })
    const { id } = await w.call('taxes.open', { clientId: c.id, year: 2026, kind: 'gewst' })
    const places = (names: string[]) => w.db.run('UPDATE taxReturns SET data = json_set(data, ?, json(?)) WHERE id = ?', ['$.municipality', JSON.stringify(names.map((name, i) => ({ id: `m${i}`, values: { name } }))), id])
    places(['Crailsheim'])
    enter(c, [line('Crailsheim', 500_00)])
    places(['Crailsheim', 'Ellwangen'])
    enter(c, [line('Crailsheim', 500_00), line('Ellwangen', 200_00)])
    w.db.update('clients', c.id, { city: 'Ellwangen' })
    enter(c, [line('CRAILSHEIM', 500_00), line('Ellwangen (Jagst)', 200_00)])
    expect(rows(c)).toEqual([['Crailsheim', 500_00], ['Ellwangen', 200_00]])
  })
  test('a row without a town is taken for the one that asks for the same, with its deadline and its payment', () => {
    const c = testClient(w.db, { city: 'Kocherau' })
    setPrepayments(w.db, c, 'gewst', 2098, [{ quarter: 1, due: '2098-02-17', main: 500_00, soli: 0, church: 0 }])
    const id = dues(w.db, c.id)[0]!.id
    w.db.insert('taxPayments', { clientId: c.id, dueId: id, date: '2026-05-01', amount: 100_00, createdAt: 'x' })
    const again = [line('Crailsheim', 500_00, { period: '2098-Q1', due: '2098-02-17' })]
    expect(enter(c, again)).toMatchObject({ same: 1, added: 0 })
    expect(enter(c, again)).toMatchObject({ same: 1, added: 0 })
    expect(dues(w.db, c.id)).toMatchObject([{ id, town: 'Crailsheim', amount: 500_00, paid: 100_00 }])
    expect(deadlines(c)).toEqual(['Gewerbesteuer-Vorauszahlung Crailsheim 1. Quartal 2098'])
  })
  test('another amount: somebody has to say whose it is', async () => {
    const [mine, foreign] = [testClient(w.db), testClient(w.db)]
    for (const c of [mine, foreign]) {
      old(c, 400_00)
      const lines = [line('Crailsheim', 500_00)]
      const compare = (list: Line[]) => w.call('taxes.compareStatement', { clientId: c.id, lines: list, open: false, whole: false, date: '2027-03-01' })
      expect((await compare(lines)).lines).toMatchObject([{ state: 'unnamed', amount: 400_00 }])
      await expect(w.call('taxes.saveStatement', { clientId: c.id, date: '2026-11-12', lines })).rejects.toThrow('Im Steuerkonto stehen 400,00 € ohne Gemeinde (Gewerbesteuer, 1. Vorauszahlung 2027). Bitte geben Sie an, ob sie zu Crailsheim gehören.')
      expect(rows(c)).toEqual([['', 400_00]])
      const answered = [{ ...lines[0]!, unnamed: c === mine ? ('same' as const) : ('other' as const) }]
      expect((await compare(answered)).lines).toMatchObject([{ state: c === mine ? 'differs' : 'new' }])
      await w.call('taxes.saveStatement', { clientId: c.id, date: '2026-11-12', lines: answered })
    }
    expect(rows(mine)).toEqual([['Crailsheim', 500_00]])
    expect(rows(foreign)).toEqual([['', 400_00], ['Crailsheim', 500_00]])
    // Once answered, the next notice of the town knows its own row.
    enter(foreign, [line('Crailsheim', 550_00)])
    expect(rows(foreign)).toEqual([['', 400_00], ['Crailsheim', 550_00]])
  })
  test('a reminder names what is open', () => {
    const c = testClient(w.db)
    const id = old(c, 500_00)
    w.db.insert('taxPayments', { clientId: c.id, dueId: id, date: '2027-02-15', amount: 200_00, createdAt: 'x' })
    expect(enter(c, [line('Crailsheim', 300_00)], { open: true })).toMatchObject({ same: 1 })
    expect(rows(c)).toEqual([['Crailsheim', 500_00]])
  })
  test('a line without a town goes with the only one there is, or somebody has to name it', async () => {
    const c = testClient(w.db)
    enter(c, [line('Crailsheim', 500_00)])
    enter(c, [line('', 500_00)])
    expect(rows(c)).toEqual([['Crailsheim', 500_00]])
    expect(() => enter(c, [line('', 600_00)])).toThrow('Gewerbesteuer, 1. Vorauszahlung 2027: Im Steuerkonto steht schon ein Betrag für Crailsheim. Bitte tragen Sie die Gemeinde ein.')
    enter(c, [line('Ellwangen', 500_00)])
    expect(() => enter(c, [line('', 500_00)])).toThrow('Crailsheim und Ellwangen')
    expect((await w.call('taxes.compareStatement', { clientId: c.id, lines: [line('', 500_00)], open: false, whole: false, date: '2027-03-01' })).lines).toMatchObject([{ state: 'town' }])
  })
  test('a short name is asked for, and the chosen one stands on the account', async () => {
    const c = testClient(w.db, { city: 'Halle' })
    const save = (town: string, amount: number, townSure?: boolean) => w.call('taxes.saveStatement', { clientId: c.id, date: '2026-11-12', lines: [line(town, amount, { townSure })] })
    enter(c, [line('Halle (Saale)', 500_00)])
    await expect(save('Halle', 300_00)).rejects.toThrow('„Halle“ kann mehrere Gemeinden meinen: Halle (Saale)')
    expect((await w.call('taxes.town', { clientId: c.id, name: 'Halle' })).choices).toContain('Halle (Westf.)')
    await save('Halle (Westf.)', 300_00)
    expect(rows(c)).toEqual([['Halle (Saale)', 500_00], ['Halle (Westf.)', 300_00]])
    // A name that is short for another one stands for itself once it was chosen.
    const other = testClient(w.db)
    old(other, 100_00, { town: 'Halle' })
    await expect(w.call('taxes.savePrepayments', { clientId: other.id, tax: 'gewst', year: 2027, town: 'Halle (Saale)', quarters: [] })).rejects.toThrow('mehrere Gemeinden')
    await w.call('taxes.savePrepayments', { clientId: other.id, tax: 'gewst', year: 2027, town: 'Halle (Saale)', townSure: true, quarters: [{ quarter: 1, due: '2027-02-15', main: 200_00, soli: 0, church: 0 }] })
    expect(rows(other)).toEqual([['Halle (Saale)', 200_00], ['Halle', 100_00]])
  })
})

test('prepayments typed in: the year shows its town, and amounts without one are asked about', async () => {
  const c = testClient(w.db, { city: 'Crailsheim' })
  const load = (more: object = {}) => w.call('taxes.prepayments', { clientId: c.id, tax: 'gewst', year: 2027, ...more })
  const save = (town: string, main: number, more: object = {}) => w.call('taxes.savePrepayments', { clientId: c.id, tax: 'gewst', year: 2027, town, quarters: [1, 2].map((quarter) => ({ quarter, due: `2027-0${quarter * 3 - 1}-15`, main, soli: 0, church: 0 })), ...more })
  expect(await load()).toMatchObject({ town: 'Crailsheim', unnamed: null, quarters: [{ main: 0 }, { main: 0 }, { main: 0 }, { main: 0 }] })
  old(c, 400_00)
  expect(await load()).toMatchObject({ town: '', quarters: [{ main: 400_00 }, {}, {}, {}] })
  expect(await load({ town: 'Ellwangen' })).toMatchObject({ town: 'Ellwangen', unnamed: 400_00, quarters: [{ main: 0 }, {}, {}, {}] })
  expect(await load({ town: 'Ellwangen', unnamed: 'same' })).toMatchObject({ quarters: [{ main: 400_00 }, {}, {}, {}] })
  await expect(save('Ellwangen', 100_00)).rejects.toThrow('ob sie zu Ellwangen gehören')
  await save('Ellwangen', 100_00, { unnamed: 'other' })
  expect(rows(c)).toEqual([['', 400_00], ['Ellwangen', 100_00], ['Ellwangen', 100_00]])
  await save('Crailsheim', 400_00)
  expect(rows(c)).toEqual([['Crailsheim', 400_00], ['Crailsheim', 400_00], ['Ellwangen', 100_00], ['Ellwangen', 100_00]])
  await expect(save('', 400_00)).rejects.toThrow('Bitte tragen Sie die Gemeinde ein.')
})
test('one quarter got its town from a notice, the others have none yet', async () => {
  const c = testClient(w.db, { city: 'Crailsheim' })
  for (const quarter of [1, 2, 3]) old(c, 400_00, { quarter, due: `2027-0${quarter * 3 - 1}-15` })
  enter(c, [line('Crailsheim', 400_00)])
  const load = (more: object = {}) => w.call('taxes.prepayments', { clientId: c.id, tax: 'gewst', year: 2027, ...more })
  expect(await load()).toMatchObject({ town: 'Crailsheim', unnamed: 800_00, quarters: [{ main: 400_00 }, { main: 0 }, { main: 0 }, { main: 0 }] })
  const { quarters } = await load({ unnamed: 'same' })
  expect(quarters.map((q: { main: number }) => q.main)).toEqual([400_00, 400_00, 400_00, 0])
  const save = (main: number, more: object = {}) => w.call('taxes.savePrepayments', { clientId: c.id, tax: 'gewst', year: 2027, town: 'Crailsheim', quarters: quarters.map((q: object) => ({ ...q, main })), ...more })
  await expect(save(450_00)).rejects.toThrow('Im Steuerkonto stehen 800,00 € ohne Gemeinde (Vorauszahlungen 2027)')
  await save(450_00, { unnamed: 'same' })
  expect(rows(c)).toEqual([1, 2, 3, 4].map(() => ['Crailsheim', 450_00]))
})

describe('notices of a year', () => {
  const save = (c: Client, main: number, more: object = {}) => w.call('taxes.saveAssessment', { clientId: c.id, kind: 'gewst', year: 2025, date: '2026-11-12', lines: [], main, ...more })
  const last = (c: Client, town: string) => w.call('taxes.assessmentTemplate', { clientId: c.id, kind: 'gewst', year: 2025, town })
  test('an earlier one without a town: the same tax is the same notice, another one is asked about', async () => {
    const [again, changed, other] = [testClient(w.db), testClient(w.db), testClient(w.db)]
    for (const c of [again, changed, other]) await save(c, 1_000_00)
    expect(await last(again, 'Crailsheim')).toMatchObject({ last: null, unnamed: { main: 1_000_00 } })
    await save(again, 1_000_00, { town: 'Crailsheim' })
    expect(rows(again)).toEqual([['Crailsheim', 1_000_00]])
    await expect(save(changed, 1_200_00, { town: 'Crailsheim' })).rejects.toThrow('Zu 2025 gibt es einen Gewerbesteuerbescheid ohne Gemeinde (vom 12.11.2026 über 1.000,00 €). Bitte geben Sie an, ob er auch von Crailsheim kommt.')
    await save(changed, 1_200_00, { town: 'Crailsheim', unnamed: 'same' })
    // Only the difference is new.
    expect(rows(changed)).toEqual([['Crailsheim', 1_000_00], ['Crailsheim', 200_00]])
    expect(await last(changed, 'Crailsheim')).toMatchObject({ last: { main: 1_200_00 }, unnamed: null })
    await save(other, 1_200_00, { town: 'Crailsheim', unnamed: 'other' })
    expect(rows(other)).toEqual([['', 1_000_00], ['Crailsheim', 1_200_00]])
    await expect(save(again, 900_00)).rejects.toThrow('Bitte tragen Sie die Gemeinde ein.')
  })
})

test('the bank account of the own town serves its rows by name, and stays with it when the client moves', async () => {
  const c = testClient(w.db, { city: 'Crailsheim' })
  enter(c, [line('Crailsheim', 500_00), line('Ellwangen', 200_00)])
  const payees = async () => (await w.call('taxes.account', { clientId: c.id })).payees
  const { office, city } = await payees()
  await w.call('taxes.savePayees', { clientId: c.id, office, city: { ...city, iban: 'DE02 1203 0000 0000 2020 51' } })
  const ibans = async () => Object.fromEntries(Object.entries((await payees()).towns as Record<string, { iban: string }>).map(([town, p]) => [town, p.iban]))
  expect(await ibans()).toEqual({ Crailsheim: 'DE02120300000000202051', Ellwangen: '' })
  w.db.update('clients', c.id, { city: 'Ellwangen' })
  expect(await ibans()).toEqual({ Crailsheim: 'DE02120300000000202051', Ellwangen: '' })
  const { towns: _, ...same } = await payees()
  await w.call('taxes.savePayees', { clientId: c.id, ...same })
  expect(await ibans()).toEqual({ Crailsheim: 'DE02120300000000202051', Ellwangen: '' })
})

test('a notice whose letterhead names a town that exists several times', async () => {
  const c = testClient(w.db)
  const documentId = saveDocument(w.db, { clientId: c.id, name: 'Bescheid.pdf', mime: 'application/pdf', bytes: new TextEncoder().encode('%PDF-1.4 halle'), kind: 'assessment', status: 'filed', text: 'Stadt Halle Steueramt\n12.11.2026\nGewerbesteuerbescheid für das Jahr 2025\nSteuermessbetrag  Hebesatz  Gewerbesteuer\n1.000,00  400 %  4.000,00\nVorauszahlungen 2027\n15.02.2027  300,00\n' })
  const { read } = await w.call('taxes.readAssessment', { clientId: c.id, documentId })
  expect(read).toMatchObject({ town: 'Halle', account: [{ town: 'Halle', amount: 300_00 }] })
  const save = (town: string) => w.call('taxes.saveAssessment', { clientId: c.id, kind: 'gewst', year: 2025, date: read.date, lines: [], main: read.main, town, townSure: town !== read.town, account: [line(town, 300_00, { townSure: town !== read.town })] })
  await expect(save(read.town)).rejects.toThrow('kann mehrere Gemeinden meinen')
  expect(rows(c)).toEqual([])
  await save('Halle (Saale)')
  expect(rows(c)).toEqual([['Halle (Saale)', 300_00], ['Halle (Saale)', 4_000_00]])
})
