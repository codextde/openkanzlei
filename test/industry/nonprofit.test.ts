import { describe, expect, test } from 'bun:test'
import { at, nonprofitNr } from '../../src/core/industry/nonprofit/accounts.ts'
import { readMembers } from '../../src/core/industry/nonprofit/memberFile.ts'
import { fiscalYears } from '../../src/server/modules/clients/index.ts'
import { commitBatch, post } from '../../src/server/modules/ledger/service.ts'
import { person } from '../admin/actors.ts'
import { testClient, world } from '../helpers.ts'

const w = await world()
const { db, call } = w
const e = (euro: number) => Math.round(euro * 100)
const nr = (n: number) => nonprofitNr('skr03', n)
const notice = { kind: 'freistellung' as const, office: 'Schwäbisch Hall', taxNumber: '84085/12345', date: '2024-08-14', period: '2021 bis 2023' }

async function club(overrides: object = {}) {
  const c = testClient(db, { chart: 'skr03', legalForm: 'verein', profitMethod: 'euer', vatMethod: 'ist', name: 'TSV Test', fiscalYearStart: '2026-01-01', city: 'Hall', creditorId: 'DE98ZZZ09999999999', ...overrides } as never)
  await call('industry.activatePack', { clientId: c.id, pack: 'nonprofit' })
  const settings = await call('industry.npSettings', { clientId: c.id })
  await call('industry.npSaveSettings', { clientId: c.id, ...settings, purposes: 'des Sports', notice })
  return { c, id: c.id, fy: fiscalYears(db, c.id)[0]! }
}
const bank = (date: string, side: 'S' | 'H', contra: string, euro: number, text = 'x') => ({ date, amount: e(euro), side, account: '1200', contra, text })

describe('Bereiche', () => {
  test('eigene Konten haben ihren Bereich, § 64 Abs. 3 AO zählt mit Umsatzsteuer', async () => {
    const { id, fy } = await club()
    post(db, id, [bank('2026-02-01', 'S', nr(5), 1_000), bank('2026-02-02', 'S', nr(42), 1_190), bank('2026-02-03', 'H', nr(91), 595), bank('2026-02-04', 'S', nr(32), 535), bank('2026-02-05', 'S', nr(20), 50), bank('2026-02-06', 'H', '4930', 40)])
    const v = await call('industry.npSpheres', { clientId: id, fiscalYearId: fy.id })
    expect(v.result).toEqual({ ideell: e(1_000), vermoegen: e(50), zweck: e(500), geschaeft: e(500) })
    expect(v.open).toEqual({ income: 0, costs: e(40), count: 1 })
    const l = await call('industry.npLimits', { clientId: id, fiscalYearId: fy.id })
    expect(l.business).toMatchObject({ income: e(1_190), limit: e(50_000), profit: e(500) })
    expect(l.sports).toMatchObject({ income: e(535), state: 'below' })
    expect(l.funds.income).toBe(e(1_000 + 1_190 + 535 + 50))
    expect((await call('industry.checks', { clientId: id, fiscalYearId: fy.id })).some((x: any) => x.id === 'spheres')).toBe(true)
  })
  test('Konto, Kostenstelle und Buchung: das Nähere gilt, auch bei festgeschriebenen Buchungen', async () => {
    const { id, fy } = await club()
    await call('industry.npMakeCenters', { clientId: id })
    const key = await call('industry.npSaveKey', { clientId: id, name: 'Halle', shares: { ideell: 70, geschaeft: 30 } })
    await call('industry.npAssignAccount', { clientId: id, account: '4240', target: `key:${key.id}` })
    const ids = post(db, id, [bank('2026-03-01', 'H', '4240', 100), { ...bank('2026-03-02', 'H', '4240', 100), cost1: 'V3' }, { ...bank('2026-03-03', 'H', '4240', 100), cost1: 'V3' }])
    commitBatch(db, id, db.value<number>('SELECT batchId FROM entries WHERE id = ?', [ids[0]!])!)
    await call('industry.npAssignEntries', { clientId: id, entryIds: [ids[2]!], target: 'vermoegen' })
    const v = await call('industry.npSpheres', { clientId: id, fiscalYearId: fy.id })
    expect(v.costs).toEqual({ ideell: e(70), vermoegen: e(100), zweck: e(100), geschaeft: e(30) })
    expect((await call('industry.npLines', { clientId: id, fiscalYearId: fy.id, account: '4240' })).map((l: any) => l.source)).toEqual(['account', 'center', 'entry'])
    await expect(call('industry.npRemoveKey', { clientId: id, id: key.id })).rejects.toThrow('noch verwendet')
    await expect(call('industry.npSaveKey', { clientId: id, name: 'Falsch', shares: { ideell: 70 } })).rejects.toThrow('70')
  })
  test('§ 12 Abs. 2 Nr. 8a UStG: 7 % im Geschäftsbetrieb fällt auf, Speisen nicht', async () => {
    const { id, fy } = await club()
    await call('industry.npAssignAccount', { clientId: id, account: '8300', target: 'geschaeft' })
    post(db, id, [bank('2026-04-01', 'S', '8300', 107), bank('2026-04-02', 'S', nr(40), 107)])
    const v = await call('industry.npSpheres', { clientId: id, fiscalYearId: fy.id })
    expect(v.vat.map((f: any) => [f.account, f.tone])).toEqual([['8300', 'warn']])
  })
  test('§ 67a Abs. 1 AO: über der Grenze gehören Sportveranstaltungen in den Geschäftsbetrieb', async () => {
    const { id, fy } = await club()
    post(db, id, [bank('2026-05-01', 'S', nr(32), 53_500)])
    expect((await call('industry.checks', { clientId: id, fiscalYearId: fy.id })).find((x: any) => x.id === 'sports')?.tone).toBe('bad')
  })
})

describe('Rücklagen', () => {
  test('Höchstbetrag, Verzeichnis und Buchung im Eigenkapital', async () => {
    const { id, fy } = await club({ profitMethod: 'bilanz', vatMethod: 'soll' })
    post(db, id, [bank('2026-01-10', 'S', nr(5), 20_000), bank('2026-01-11', 'S', nr(8), 5_000), bank('2026-01-12', 'S', nr(21), 9_000), bank('2026-01-13', 'H', nr(75), 3_000)])
    const free = await call('industry.npSaveReserve', { clientId: id, kind: 'frei', name: 'Freie Rücklage', reason: null, goal: null, until: null })
    await expect(call('industry.npSaveReserve', { clientId: id, kind: 'projekt', name: 'Halle', reason: null, goal: null, until: null })).rejects.toThrow('Vorhaben')
    await call('industry.npAddMove', { clientId: id, reserveId: free.id, date: '2026-12-31', amount: e(4_500), note: null })
    const v = await call('industry.npFunds', { clientId: id, fiscalYearId: fy.id })
    // A third of 6,000 and 10 % of 20,000; the 5,000 for the assets do not count.
    expect(v.maximum).toMatchObject({ third: e(2_000), base: e(20_000), total: e(4_000) })
    expect(v.free.at(-1)).toMatchObject({ over: e(500) })
    expect(v.statement).toMatchObject({ reserves: e(4_500), rest: e(31_000 - 4_500), duty: false })
    const { entryIds } = await call('industry.npBookReserves', { clientId: id, fiscalYearId: fy.id })
    expect(db.one<{ account: string; contra: string; side: string }>('SELECT account, contra, side FROM entries WHERE id = ?', [entryIds[0]!])).toEqual({ account: nr(at.freeReserve), contra: nr(at.toReserve), side: 'H' })
    await expect(call('industry.npBookReserves', { clientId: id, fiscalYearId: fy.id })).rejects.toThrow('gebucht')
    expect((await call('industry.npSpheres', { clientId: id, fiscalYearId: fy.id })).open.count).toBe(0)
    await expect(call('industry.npAddMove', { clientId: id, reserveId: free.id, date: '2026-12-31', amount: e(-4_600), note: null })).rejects.toThrow('nicht mehr auflösen')
  })
  test('Ausfüllhilfe zur Anlage Gem nimmt die Zahlen der Bücher', async () => {
    const { id, fy } = await club()
    post(db, id, [bank('2026-01-10', 'S', nr(5), 2_000), bank('2026-01-12', 'S', nr(43), 59_500), bank('2026-01-12', 'H', nr(68), 300)])
    const g = await call('industry.npGem', { clientId: id, fiscalYearId: fy.id })
    const row = (line: string) => g.parts.flatMap((p: any) => p.rows).find((r: any) => r.line === line)?.value
    expect([row('1'), row('9'), row('10'), row('64, 65')]).toEqual(['2024 bis 2026', e(61_500), 'Ja', e(300)])
    expect(g.annexes).toHaveLength(3)
  })
})

describe('Spenden', () => {
  const gift = { kind: 'money', donor: 'Ina Probst', street: 'Weg 1', zip: '74523', city: 'Hall', partnerId: null, toAssets: false, goods: null, origin: null, proof: false, basis: null, note: null, entryId: null, contra: null }
  test('Bestätigung mit Nummer, Doppel in den Unterlagen, Rückzug und neue Nummer', async () => {
    const { id } = await club()
    const one = await call('industry.npSaveDonation', { clientId: id, ...gift, date: '2026-03-01', amount: e(250), contra: '1200' })
    const two = await call('industry.npSaveDonation', { clientId: id, ...gift, date: '2026-04-01', amount: e(100), kind: 'waiver', basis: 'Beschluss vom 05.01.2026', contra: '4670' })
    const r = await call('industry.npGiveReceipt', { clientId: id, ids: [one.id, two.id], date: '2026-12-28' })
    expect(r.nr).toBe('2026-001')
    expect(db.one('SELECT kind, amount, keepUntil FROM documents WHERE id = ?', [r.documentId])).toEqual({ kind: 'tax', amount: e(350), keepUntil: '2036-12-31' })
    await expect(call('industry.npGiveReceipt', { clientId: id, ids: [one.id], date: '2026-12-28' })).rejects.toThrow('schon eine Bestätigung')
    await expect(call('industry.npRemoveDonation', { clientId: id, id: one.id })).rejects.toThrow('zuerst zurück')
    await call('industry.npCancelReceipt', { clientId: id, id: r.id, reason: 'Anschrift falsch' })
    expect((await call('industry.npGiveReceipt', { clientId: id, ids: [one.id], date: '2026-12-28' })).nr).toBe('2026-002')
    const v = await call('industry.npDonations', { clientId: id, year: 2026 })
    expect([v.total, v.open.length, v.receipts.length]).toEqual([e(350), 0, 2])
    expect(db.value<string>("SELECT contra FROM entries WHERE clientId = ? AND account = '4670'", [id])).toBe(nr(at.waiver))
  })
  test('§ 63 Abs. 5 AO und § 10b Abs. 1 Satz 8 EStG verhindern Bestätigungen; der Sammellauf nennt den Grund', async () => {
    const { id } = await club()
    const old = await call('industry.npSaveDonation', { clientId: id, ...gift, date: '2026-03-01', amount: e(50) })
    await expect(call('industry.npGiveReceipt', { clientId: id, ids: [old.id], date: '2029-08-15' })).rejects.toThrow('§ 63 Abs. 5 AO')
    const fee = await call('industry.npSaveDonation', { clientId: id, ...gift, kind: 'fee', date: '2026-03-02', amount: e(120) })
    await expect(call('industry.npGiveReceipt', { clientId: id, ids: [fee.id], date: '2026-12-28' })).rejects.toThrow('nicht abziehbar')
    await call('industry.npSaveDonation', { clientId: id, ...gift, donor: 'Ohne Adresse', street: null, city: null, date: '2026-03-03', amount: e(20) })
    const all = await call('industry.npGiveAll', { clientId: id, year: 2026, date: '2026-12-28' })
    expect([all.given.map((g: any) => g.donor), all.skipped.map((g: any) => g.reason)]).toEqual([['Ina Probst'], ['Die Anschrift des Zuwendenden fehlt.']])
  })
  test('gebuchte Spenden ohne Eintrag werden gefunden', async () => {
    const { id } = await club()
    const [entryId] = post(db, id, [bank('2026-03-01', 'S', nr(5), 75, 'Spende Kern')])
    expect((await call('industry.npDonations', { clientId: id, year: 2026 })).open).toMatchObject([{ id: entryId, amount: e(75), kind: 'money' }])
    await call('industry.npSaveDonation', { clientId: id, ...gift, date: '2026-03-01', amount: e(75), entryId })
    expect((await call('industry.npDonations', { clientId: id, year: 2026 })).open).toEqual([])
  })
})

test('Zuwendung und Vergütung: fremde Buchungen und Adressen werden abgelehnt, Gebuchtes behält seinen Betrag', async () => {
  const a = await club()
  const b = await club()
  const gift = { kind: 'money', donor: 'Ina Probst', street: 'Weg 1', zip: '74523', city: 'Hall', partnerId: null, toAssets: false, goods: null, origin: null, proof: false, basis: null, note: null, entryId: null, contra: null, date: '2026-03-01', amount: e(75) }
  const [entryId] = post(db, a.id, [bank('2026-03-01', 'S', nr(5), 75, 'Spende Probst')])
  await expect(call('industry.npSaveDonation', { clientId: b.id, ...gift, entryId })).rejects.toThrow('gibt es nicht')
  const saved = await call('industry.npSaveDonation', { clientId: a.id, ...gift, entryId })
  await expect(call('industry.npSaveDonation', { clientId: a.id, ...gift, entryId })).rejects.toThrow('schon im Verzeichnis')
  await expect(call('industry.npSaveDonation', { clientId: a.id, ...gift, id: saved.id, amount: e(80) })).rejects.toThrow('gebucht')
  await call('industry.npSaveDonation', { clientId: a.id, ...gift, id: saved.id, street: 'Weg 2' })
  const v = await call('industry.npDonations', { clientId: a.id, year: 2026 })
  expect(v.donors).toEqual([{ name: 'Ina Probst', street: 'Weg 2', zip: '74523', city: 'Hall', partnerId: null }])
  const partnerId = db.insert('partners', { clientId: b.id, kind: 'customer', account: '10000', name: 'Fremd', createdAt: '2026-01-01' })
  await expect(call('industry.npSaveDonation', { clientId: a.id, ...gift, partnerId })).rejects.toThrow('Adresse')
})

describe('Mitglieder', () => {
  const member = { nr: null, born: null, street: 'Weg 1', zip: '74523', city: 'Hall', email: null, phone: null, joined: '2020-01-01', left: null, payerId: null, groupName: null, note: null, iban: null, mandateRef: null, mandateDate: null }
  test('Beitragslauf: Forderungen und Lastschriften, jede Periode nur einmal, Rücknahme', async () => {
    const { id, fy } = await club()
    const fee = await call('industry.npSaveFee', { clientId: id, name: 'Erwachsene', amount: e(120), interval: 'year', prorated: true, account: null, active: true })
    const child = await call('industry.npSaveFee', { clientId: id, name: 'Kinder', amount: e(60), interval: 'year', prorated: true, account: null, active: true })
    const mum = await call('industry.npSaveMember', { clientId: id, ...member, name: 'Eva Braun', feeId: fee.id, iban: 'DE89 3704 0044 0532 0130 00', mandateDate: '2020-01-01' })
    await call('industry.npSaveMember', { clientId: id, ...member, name: 'Tim Braun', feeId: child.id, payerId: mum.id, joined: '2026-07-10' })
    await call('industry.npSaveMember', { clientId: id, ...member, name: 'Karl Rau', feeId: fee.id })
    await call('industry.npSaveMember', { clientId: id, ...member, name: 'Ehren Mitglied', feeId: null })
    await expect(call('industry.npSaveMember', { clientId: id, ...member, name: 'Falsche Iban', feeId: null, iban: 'DE00 1234' })).rejects.toThrow('IBAN')
    const plan = await call('industry.npProposeDues', { clientId: id, day: '2026-01-01' })
    expect([plan.total, plan.debits, plan.missing.length]).toEqual([e(120 + 30 + 120), e(150), 1])
    const run = await call('industry.npRunDues', { clientId: id, name: 'Beitrag 2026', day: '2026-01-01', dueDate: '2026-02-01', collect: true })
    expect(run).toMatchObject({ count: 2, total: e(270), debits: 1 })
    expect(db.one('SELECT kind, amount, status FROM bankPayments WHERE clientId = ?', [id])).toEqual({ kind: 'debit', amount: e(150), status: 'open' })
    expect((await call('industry.npProposeDues', { clientId: id, day: '2026-06-01' })).payers).toEqual([])
    // Cash basis: a receivable is no income before it is paid.
    expect((await call('industry.npSpheres', { clientId: id, fiscalYearId: fy.id })).income.ideell).toBe(0)
    const karl = (await call('industry.npMembers', { clientId: id })).rows.find((m: any) => m.name === 'Karl Rau')!
    expect(karl.open).toBe(e(120))
    post(db, id, [{ ...bank('2026-02-05', 'S', karl.account!, 120, 'Beitrag'), doc1: `B${run.id}-${karl.nr}` }])
    expect((await call('industry.npSpheres', { clientId: id, fiscalYearId: fy.id })).income.ideell).toBe(e(120))
    await call('industry.npUndoRun', { clientId: id, id: run.id })
    expect([db.value('SELECT count(*) FROM bankPayments WHERE clientId = ?', [id]), (await call('industry.npProposeDues', { clientId: id, day: '2026-06-01' })).total]).toEqual([0, e(270)])
  })
  test('ein Beitrag, der erst nach dem Zeitraum fällig wird, gehört noch in das alte Jahr', async () => {
    const { id } = await club()
    const fee = await call('industry.npSaveFee', { clientId: id, name: 'Tennis', amount: e(45), interval: 'quarter', prorated: false, account: null, active: true })
    await call('industry.npSaveMember', { clientId: id, ...member, name: 'Karl Rau', feeId: fee.id })
    const run = await call('industry.npRunDues', { clientId: id, name: 'Tennis Q4', day: '2026-12-29', dueDate: '2027-01-12', collect: false })
    expect(db.one('SELECT date, dueDate FROM entries WHERE clientId = ? AND origin = ?', [id, `np:dues:${run.id}`])).toEqual({ date: '2026-12-31', dueDate: '2027-01-12' })
  })
  test('ohne Gläubiger-Identifikationsnummer kein Einzug', async () => {
    const { id } = await club({ creditorId: null })
    const fee = await call('industry.npSaveFee', { clientId: id, name: 'Monat', amount: e(10), interval: 'month', prorated: false, account: null, active: true })
    await call('industry.npSaveMember', { clientId: id, ...member, name: 'Eva Braun', feeId: fee.id, iban: 'DE89370400440532013000', mandateDate: '2020-01-01' })
    await expect(call('industry.npRunDues', { clientId: id, name: 'Beitrag 05', day: '2026-05-01', dueDate: '2026-05-05', collect: true })).rejects.toThrow('Gläubiger')
  })
  test('Mitgliederliste aus einer Datei', async () => {
    const text = 'Mitgl.-Nr.;Vorname;Nachname;Geburtsdatum;PLZ;Ort;Eintritt;Beitragsart;IBAN;Mandatsreferenz;Mandat vom\n7;Eva;Braun;01.02.1980;74523;Hall;01.01.2020;Erwachsene;DE89 3704 0044 0532 0130 00;M-7;01.01.2020\n8;Karl;Rau;;74523;Hall;;Erwachsene;;;\n'
    const file = readMembers(text)
    expect(file.errors).toEqual(['Zeile 3: Eintritt fehlt oder ist kein Datum.'])
    expect(file.rows[0]).toMatchObject({ nr: 7, name: 'Eva Braun', born: '1980-02-01', joined: '2020-01-01', fee: 'Erwachsene', iban: 'DE89370400440532013000', mandateRef: 'M-7', mandateDate: '2020-01-01' })
    const { id } = await club()
    expect(await call('industry.npImportMembers', { clientId: id, text })).toEqual({ added: 1, updated: 0, fees: ['Erwachsene'] })
    expect(await call('industry.npImportMembers', { clientId: id, text })).toMatchObject({ added: 0, updated: 1 })
  })
})

describe('Übungsleiter und Ehrenamt', () => {
  test('§ 3 Nr. 26 und 26a EStG: Grenze des Jahres abzüglich dessen, was woanders genutzt wird', async () => {
    const { id, fy } = await club()
    const [entryId] = post(db, id, [bank('2026-06-01', 'H', nr(at.trainer), 2_500, 'Trainer Mai')])
    const h = await call('industry.npSaveHelper', { clientId: id, year: 2026, name: 'Jo Lenz', kind: 'trainer', activity: 'Turnen', declaredOn: '2026-01-02', elsewhere: e(1_000), note: null })
    const before = await call('industry.npHelpers', { clientId: id, year: 2026 })
    expect(before.unregistered).toMatchObject([{ id: entryId, amount: e(2_500), kind: 'trainer' }])
    await call('industry.npAddAllowance', { clientId: id, helperId: h.id, date: '2026-06-01', amount: e(2_500), entryId })
    const v = await call('industry.npHelpers', { clientId: id, year: 2026 })
    expect([v.limit, v.rows[0].left, v.unregistered.length]).toEqual([{ trainer: e(3_300), office: e(960) }, e(-200), 0])
    expect((await call('industry.checks', { clientId: id, fiscalYearId: fy.id })).find((x: any) => x.id === 'helpers')?.tone).toBe('bad')
    expect((await call('industry.npHelpers', { clientId: id, year: 2025 })).limit).toEqual({ trainer: e(3_000), office: e(840) })
  })
})

test('Vergütungen mit dem Namen im Text gehen auf einmal an die Person', async () => {
  const { id } = await club()
  post(db, id, [bank('2026-06-01', 'H', nr(at.trainer), 200, 'Turnen Jo Lenz'), bank('2026-07-01', 'H', nr(at.trainer), 200, 'Turnen JO LENZ Juli'), bank('2026-07-02', 'H', nr(at.office), 100, 'Platzwart Jo Lenz')])
  const h = await call('industry.npSaveHelper', { clientId: id, year: 2026, name: 'Jo Lenz', kind: 'trainer', activity: 'Turnen', declaredOn: null, elsewhere: 0, note: null })
  const open = (await call('industry.npHelpers', { clientId: id, year: 2026 })).unregistered
  expect(open.map((u: any) => u.helperId)).toEqual([h.id, h.id, null])
  expect(await call('industry.npTakeAllowances', { clientId: id, year: 2026 })).toEqual({ count: 2 })
  const v = await call('industry.npHelpers', { clientId: id, year: 2026 })
  expect([v.rows[0].amount, v.unregistered.length]).toEqual([e(400), 1])
  await expect(call('industry.npAddAllowance', { clientId: id, helperId: h.id, date: '2026-06-01', amount: e(200), entryId: open[0].id })).rejects.toThrow('schon zugeordnet')
})

test('andere Mandanten bleiben zu, ohne Schreibrecht keine Änderung', async () => {
  const a = await club()
  const b = await club()
  const [entry] = post(db, a.id, [bank('2026-02-01', 'S', nr(5), 10)])
  await expect(call('industry.npAssignEntries', { clientId: b.id, entryIds: [entry!], target: 'zweck' })).rejects.toThrow('gibt es nicht')
  const h = await call('industry.npSaveHelper', { clientId: a.id, year: 2026, name: 'Jo Lenz', kind: 'office', activity: 'Platzwart', declaredOn: null, elsewhere: 0, note: null })
  await expect(call('industry.npAddAllowance', { clientId: b.id, helperId: h.id, date: '2026-06-01', amount: 100, entryId: null })).rejects.toThrow('gibt es nicht')
  const stranger = await person(w, { email: 'fremd@verein.example' })
  await expect(stranger.call('industry.npMembers', { clientId: a.id })).rejects.toThrow()
  expect((await stranger.fetch(`industry/nonprofit/${a.id}/mitglieder?fy=${a.fy.id}`)).ok).toBe(false)
  for (const name of ['bereiche', 'mittel', 'gem', 'spenden', 'mitglieder', 'ehrenamt']) {
    const pdf = await w.fetch(`industry/nonprofit/${a.id}/${name}?fy=${a.fy.id}`)
    expect([name, pdf.status, pdf.headers.get('content-type')]).toEqual([name, 200, 'application/pdf'])
    expect((await w.fetch(`industry/nonprofit/${a.id}/${name}?fy=${a.fy.id}&format=xlsx`)).status).toBe(200)
  }
})
