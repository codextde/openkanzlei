import { afterAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, rmSync } from 'node:fs'
import { today, year as yearOf } from '../../src/core/dates.ts'
import { getClient } from '../../src/server/access.ts'
import type { Client } from '../../src/server/module.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { saveDocument, storedPath } from '../../src/server/modules/files/service.ts'
import { commitBatch, post, savePartner, verifyChain } from '../../src/server/modules/ledger/service.ts'
import { setDeadline } from '../../src/server/modules/practice/service.ts'
import { requestApproval } from '../../src/server/modules/portal/service.ts'
import type { MergeResult } from '../../src/server/modules/system/mergeClients.ts'
import { locked, lockedRows, named, prepared, staying, united } from '../../src/server/modules/system/mergeRules.ts'
import { clientTables } from '../../src/server/modules/system/scope.ts'
import { person } from './actors.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
const bytes = (text: string) => new TextEncoder().encode(text)
const worlds: World[] = []
let w: World
let twin: Client
let keep: Client

const preview = (from = twin.id, into = keep.id) => w.call<MergeResult>('system.mergePreview', { from, into })
const merge = (from = twin.id, into = keep.id) => w.call<{ from: object; into: object }>('system.mergeClients', { from, into, password: 'sehr-geheim-1' })
const dump = () => Object.fromEntries(w.db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('sessions','loginTries') ORDER BY name").map((t) => [t.name, JSON.stringify(w.db.all(`SELECT * FROM "${t.name}"`))]))
const sums = (clientId: number) => Object.fromEntries(w.db.all<{ account: string; sum: number }>('SELECT account, SUM(debit - credit) AS sum FROM postings WHERE clientId = ? GROUP BY account ORDER BY account', [clientId]).map((r) => [r.account, r.sum]))
const year = (clientId: number, start = '2026-01-01') => w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ? AND start = ?', [clientId, start])!

beforeEach(async () => {
  w = await world()
  worlds.push(w)
  const { db } = w
  keep = testClient(db, { name: 'Alpha GmbH', taxNumber: '9198011310010' })
  twin = testClient(db, { name: 'Alpha GmbH (doppelt)', email: 'post@alpha.example', iban: 'DE89370400440532013000' })
  for (const c of [keep, twin]) {
    savePartner(db, c, { kind: 'customer', name: 'Müller GmbH', account: '10000' })
    savePartner(db, c, { kind: 'supplier', name: c === keep ? 'Holz Huber' : 'Papier Petersen', account: '70000' })
  }
  savePartner(db, twin, { kind: 'supplier', name: 'Nur beim Zwilling', account: '70001', defaultAccount: '4930' })
  post(db, keep.id, [{ date: '2026-03-05', amount: 11_900, side: 'S', account: '10000', contra: '8400', text: 'Verkauf', doc1: 'R1' }])
  commitBatch(db, keep.id, db.value<number>('SELECT id FROM batches WHERE clientId = ?', [keep.id])!)
  const documentId = saveDocument(db, { clientId: twin.id, name: 'Rechnung.pdf', mime: 'application/pdf', bytes: bytes('Papier'), kind: 'invoice_in', date: '2026-04-02' })
  post(db, twin.id, [
    { date: '2026-04-02', amount: 2_380, side: 'H', account: '70000', contra: '4930', text: 'Papier', doc1: 'P1', documentId },
    { date: '2026-04-03', amount: 5_950, side: 'S', account: '10000', contra: '8400', text: 'Noch ein Verkauf', doc1: 'R2' },
  ])
  db.update('documents', documentId, { partnerId: db.value<number>("SELECT id FROM partners WHERE clientId = ? AND account = '70000'", [twin.id]) })
})
afterAll(() => worlds.forEach((x) => rmSync(x.db.dir, { recursive: true, force: true })))

describe('preview', () => {
  test('is the merge itself, rolled back', async () => {
    const before = dump()
    const seen = await preview()
    expect(dump()).toEqual(before)
    expect(seen).toMatchObject({
      refused: [], partners: { same: ['10000 Müller GmbH'], renumbered: [{ name: 'Papier Petersen', from: '70000', to: '70002' }] },
      years: [{ name: '2026', entries: 2, both: true }], moved: { entries: 2, documents: 1, partners: 2 },
      filled: [{ label: 'E-Mail', value: 'post@alpha.example' }, { label: 'IBAN', value: 'DE89370400440532013000' }],
    })
    await merge()
    const data = w.db.one<{ data: string }>("SELECT data FROM auditLog WHERE action = 'merge' AND clientId = ?", [keep.id])!
    expect(JSON.parse(data.data)).toMatchObject({ moved: seen.moved, partners: seen.partners, accounts: seen.accounts, dropped: seen.dropped })
  })

  test('names what the two call differently, what is there twice, and who can see more afterwards', async () => {
    const { db } = w
    db.insert('accountOverrides', { clientId: keep.id, nr: '4930', name: 'Büro' })
    db.insert('accountOverrides', { clientId: twin.id, nr: '4930', name: 'Papier und Stifte' })
    db.insert('accountOverrides', { clientId: twin.id, nr: '4931', name: 'Nur beim Zwilling' })
    db.insert('costCenters', { clientId: keep.id, dimension: 1, nr: '100', name: 'Halle' })
    db.insert('costCenters', { clientId: twin.id, dimension: 1, nr: '100', name: 'Werk' })
    post(db, twin.id, [{ date: '2026-03-05', amount: 11_900, side: 'S', account: '10000', contra: '8400', text: 'Verkauf', doc1: 'R1' }])
    const anna = await person(w, { email: 'anna@alpha.example', name: 'Anna Alt', clients: [{ clientId: twin.id, perms: { belege: 'write' } }] })
    const ben = await person(w, { email: 'ben@alpha.example', name: 'Ben Beide', clients: [{ clientId: twin.id, perms: { belege: 'write' } }, { clientId: keep.id, perms: { belege: 'read' } }] })
    const seen = await preview()
    expect(seen.accounts).toEqual([{ nr: '4930', kept: 'Büro', gone: 'Papier und Stifte' }])
    expect(seen.dropped).toEqual(expect.arrayContaining([{ label: 'Kostenstellen', n: 1 }, { label: 'Zugänge', n: 1 }]))
    expect(seen.access).toEqual(['Anna Alt'])
    expect(seen.hints.join(' ')).toContain('Eine Buchung gibt es bei beiden')
    await merge()
    // The rights at the client that stays win.
    expect(db.all('SELECT userId, perms FROM clientAccess WHERE clientId = ? ORDER BY userId', [keep.id])).toEqual([{ userId: anna.id, perms: '{"belege":"write"}' }, { userId: ben.id, perms: '{"belege":"read"}' }])
    expect(db.value('SELECT COUNT(*) FROM clientAccess WHERE clientId = ?', [twin.id])).toBe(0)
    expect(db.all('SELECT nr, name FROM accountOverrides WHERE clientId = ? ORDER BY nr', [keep.id])).toEqual([{ nr: '4930', name: 'Büro' }, { nr: '4931', name: 'Nur beim Zwilling' }])
  })
})

describe('merge', () => {
  test('books, partners and documents are one client; the other one is archived', async () => {
    const { db } = w
    const chain = db.all('SELECT id, hash FROM entries WHERE clientId = ? AND journalNo IS NOT NULL', [keep.id])
    await merge()
    expect(sums(keep.id)).toEqual({ '10000': 17_850, '1776': -2_850, '4930': 2_380, '70002': -2_380, '8400': -15_000 })
    expect(sums(twin.id)).toEqual({})
    expect(db.all('SELECT account, name FROM partners WHERE clientId = ? ORDER BY account', [keep.id])).toEqual([{ account: '10000', name: 'Müller GmbH' }, { account: '70000', name: 'Holz Huber' }, { account: '70001', name: 'Nur beim Zwilling' }, { account: '70002', name: 'Papier Petersen' }])
    const doc = db.one<{ clientId: number; sha: string; account: string }>("SELECT d.clientId, d.sha, p.account FROM documents d JOIN partners p ON p.id = d.partnerId JOIN entries e ON e.documentId = d.id WHERE d.name = 'Rechnung.pdf'")!
    expect(doc).toMatchObject({ clientId: keep.id, account: '70002' })
    expect(existsSync(storedPath(db, doc.sha))).toBe(true)
    expect(db.value('SELECT COUNT(*) FROM entries WHERE clientId = ? AND fiscalYearId <> ?', [keep.id, year(keep.id)])).toBe(0)
    expect(db.all('SELECT id, hash FROM entries WHERE clientId = ? AND journalNo IS NOT NULL', [keep.id])).toEqual(chain)
    expect(verifyChain(db, keep.id, year(keep.id)).brokenAt).toBeNull()
    expect(getClient(db, twin.id)).toMatchObject({ archived: 1, notes: expect.stringContaining(`mit Mandant ${keep.number}`) })
    expect(getClient(db, keep.id)).toMatchObject({ archived: 0, email: 'post@alpha.example', taxNumber: '9198011310010' })
    expect(db.all('PRAGMA foreign_key_check')).toEqual([])
    expect(db.all("SELECT clientId, userId FROM auditLog WHERE action = 'merge' ORDER BY clientId")).toEqual([{ clientId: keep.id, userId: 1 }, { clientId: twin.id, userId: 1 }])
    // Nothing of the client is left but its shell and its log.
    const left: string[] = []
    for (const { table, where } of await clientTables(db)) if (db.value(`SELECT 1 FROM "${table}" WHERE ${where} LIMIT 1`, { clientId: twin.id })) left.push(table)
    expect(left.filter((t) => !['clients', 'fiscalYears', 'auditLog'].includes(t))).toEqual([])
    // The books go on: the entries that came can be locked.
    for (const { id } of db.all<{ id: number }>("SELECT id FROM batches WHERE clientId = ? AND status = 'open'", [keep.id])) commitBatch(db, keep.id, id)
    expect(verifyChain(db, keep.id, year(keep.id))).toEqual({ checked: 3, brokenAt: null })
  })

  test('a year only the dissolved client has comes along', async () => {
    addFiscalYear(w.db, twin.id, '2025-01-01')
    post(w.db, twin.id, [{ date: '2025-06-01', amount: 100, side: 'S', account: '1200', contra: '8400', text: 'Vorjahr' }])
    expect((await preview()).years).toEqual(expect.arrayContaining([{ name: '2025', entries: 1, both: false }]))
    await merge()
    expect(w.db.value("SELECT f.clientId FROM entries e JOIN fiscalYears f ON f.id = e.fiscalYearId WHERE e.text = 'Vorjahr'")).toBe(keep.id)
  })

  test('two farms: the relief from the record of crops of the client that stays counts (§ 142 Abs. 2 und 3 AO)', async () => {
    for (const [id, relief] of [[keep.id, 'forest'], [twin.id, 'released']] as const) w.db.run('INSERT INTO farmCropYears (clientId, fiscalYearId, relief) VALUES (?, ?, ?)', [id, year(id), relief])
    expect(await preview()).toMatchObject({ refused: [], dropped: expect.arrayContaining([{ label: 'Befreiungen vom Anbauverzeichnis', n: 1 }]) })
    await merge()
    expect(w.db.all('SELECT * FROM farmCropYears')).toEqual([{ clientId: keep.id, fiscalYearId: year(keep.id), relief: 'forest' }])
  })
  test('deadlines both have are struck off with a reason, others move with their reference', async () => {
    const { db } = w
    for (const c of [keep, twin]) setDeadline(db, { clientId: c.id, kind: 'return', title: 'ESt 2025', due: '2027-02-28', ref: `return:${c.id}:est:2025` })
    const other = setDeadline(db, { clientId: twin.id, kind: 'return', title: 'GewSt 2025', due: '2027-02-28', ref: `return:${twin.id}:gewst:2025` })
    await merge()
    expect(db.one('SELECT clientId, ref, status FROM deadlines WHERE id = ?', [other])).toEqual({ clientId: keep.id, ref: `return:${keep.id}:gewst:2025`, status: 'open' })
    const struck = db.one<{ id: number; status: string }>('SELECT id, status FROM deadlines WHERE clientId = ?', [twin.id])!
    expect(struck.status).toBe('void')
    expect(db.value<string>("SELECT reason FROM deadlineLog WHERE deadlineId = ? AND action = 'struck'", [struck.id])).toContain(String(keep.number))
  })

  test('requests nobody answered are withdrawn', async () => {
    const id = requestApproval(w.db, { clientId: twin.id, ref: 'manual:x', title: 'Bitte freigeben', area: 'stammdaten' })
    expect((await preview()).hints.join(' ')).toContain('Eine offene Freigabe-Anfrage wird zurückgezogen')
    await merge()
    expect(w.db.one('SELECT clientId, status FROM approvals WHERE id = ?', [id])).toEqual({ clientId: twin.id, status: 'withdrawn' })
  })

  test('shares of other clients in the dissolved one follow', async () => {
    const other = testClient(w.db, { name: 'Erika Alpha', legalForm: 'privat' })
    const at = '2026-01-01'
    const id = w.db.insert('taxReturns', { clientId: other.id, year: 2025, kind: 'est', data: JSON.stringify({ partnership: [{ values: { client: twin.id } }] }), createdAt: at, updatedAt: at })
    await merge()
    expect(w.db.value<string>('SELECT data FROM taxReturns WHERE id = ?', [id])).toBe(JSON.stringify({ partnership: [{ values: { client: keep.id } }] }))
  })

  test('groups of the people follow; those of one name become one, and nobody gets other rights by that', async () => {
    const { db } = w
    const group = (clientId: number, name: string, perms: object) => db.insert('peopleGroups', { clientId, name, perms: JSON.stringify(perms), createdAt: '2026-01-01' })
    const member = async (email: string, clientId: number, groupId: number, perms: object) => {
      const { id } = await person(w, { email, clients: [{ clientId, perms }] })
      db.run('UPDATE clientAccess SET groupId = ?, approve = 0 WHERE userId = ?', [groupId, id])
      return id
    }
    group(keep.id, 'Büro', { belege: 'write' })
    const anna = await member('anna@alpha.example', twin.id, group(twin.id, 'Büro', { lohn: 'read' }), { lohn: 'read' })
    const own = group(twin.id, 'Lohn', { lohn: 'write' })
    const ben = await member('ben@alpha.example', twin.id, own, { lohn: 'write' })
    for (const c of [keep, twin]) db.insert('clientMails', { clientId: c.id, messageId: 'eins@alpha', date: '2026-02-01', direction: 'in', subject: 'Frage', partner: 'Anna', createdAt: '2026-02-01' })
    await merge()
    expect(db.all('SELECT userId, perms, groupId FROM clientAccess WHERE clientId = ? ORDER BY userId', [keep.id])).toEqual([{ userId: anna, perms: '{"lohn":"read"}', groupId: null }, { userId: ben, perms: '{"lohn":"write"}', groupId: own }])
    expect(db.all<{ name: string }>('SELECT name FROM peopleGroups WHERE clientId = ? ORDER BY name', [keep.id]).map((g) => g.name)).toEqual(['Büro', 'Lohn'])
    expect(db.value('SELECT COUNT(*) FROM clientMails WHERE clientId = ?', [keep.id])).toBe(1)
  })

  test('openings follow with their addresses; of the two lists for job boards the one of the client that stays counts', async () => {
    const open = async (clientId: number) => {
      const { id } = await w.call('hr.saveOpening', { clientId, title: 'Tischler (m/w/d)', text: 'Sie bauen Möbel nach Maß und montieren sie beim Kunden.', employment: 'full', city: 'Hall' })
      return (await w.call('hr.publishOpening', { clientId, id, open: true })).token as string
    }
    const tokens = [await open(keep.id), await open(twin.id)]
    const { feed } = await w.call('hr.openings', { clientId: keep.id })
    await merge()
    const after = await w.call('hr.openings', { clientId: keep.id })
    expect([after.feed, after.list.map((o: { token: string }) => o.token).sort()]).toEqual([feed, tokens.sort()])
    expect(w.db.value('SELECT COUNT(*) FROM hrJobFeeds')).toBe(1)
  })

  test('the empty shell can be deleted at once', async () => {
    await merge()
    expect(await w.call('system.deleteClient', { clientId: twin.id, number: twin.number, password: 'sehr-geheim-1' })).toHaveProperty('proof')
    expect(sums(keep.id)['8400']).toBe(-15_000)
  })
})

describe('goods with the tax in the margin (§ 25a UStG)', () => {
  const at = (c: Client) => ({
    buy: async (more = {}) => (await w.call<{ id: number }>('margin.saveItem', { clientId: c.id, item: { name: 'Uhr', kind: 'used', source: 'private', boughtOn: '2026-01-05', price: 50_000, contra: '1200', ...more } })).id,
    sell: (itemId: number, date: string, price: number) => w.call('margin.sell', { clientId: c.id, sale: { itemId, date, price, contra: '1200' } }),
    total: () => w.call('margin.setMethod', { clientId: c.id, year: 2026, total: true }),
    lock: () => { for (const b of w.db.all<{ id: number }>("SELECT id FROM batches WHERE clientId = ? AND status = 'open'", [c.id])) commitBatch(w.db, c.id, b.id) },
    file: async (...periods: string[]) => {
      for (const period of periods) {
        const { figures } = await w.call<any>('vat.period', { clientId: c.id, period })
        w.db.insert('vatReturns', { clientId: c.id, kind: 'ustva', period, figures: JSON.stringify(figures.values), options: '{}', payable: figures.payable, corrected: 0, status: 'filed', filedAt: '2026-04-06', createdAt: '2026-04-06T09:00:00Z' })
      }
    },
    vat: async (period: string) => (await w.call<any>('vat.period', { clientId: c.id, period })).figures.values['81'] ?? 0,
    state: async (period: string) => (await w.call<any>('vat.year', { clientId: c.id, year: 2026 })).periods.find((p: any) => p.period === period).state,
    check: () => w.call<any>('margin.check', { clientId: c.id, year: 2026 }),
  })
  test('one business has one method: both with pieces and another method is refused, with what to do', async () => {
    await at(keep).sell(await at(keep).buy(), '2026-02-05', 169_000)
    at(keep).lock()
    await at(keep).file('2026-01', '2026-02')
    await at(twin).total()
    await at(twin).buy({ price: 10_000, boughtOn: '2026-10-01' })
    const before = dump()
    const reason = 'Alpha GmbH (doppelt) rechnet 2026 mit der Gesamtdifferenz, Alpha GmbH mit der Einzeldifferenz'
    expect((await preview()).refused.join(' ')).toContain(reason)
    await expect(merge()).rejects.toThrow(reason)
    expect(dump()).toEqual(before)
    // The other one is not filed yet and can change.
    await w.call('margin.setMethod', { clientId: twin.id, year: 2026, total: false })
    await merge()
    expect([await at(keep).vat('2026-02'), await at(keep).state('2026-02')]).toEqual([100_000, 'filed'])
    await at(keep).buy({ price: 5_000, boughtOn: '2026-11-02' })
    expect([await at(keep).vat('2026-02'), await at(keep).state('2026-02'), (await at(keep).check()).books]).toEqual([100_000, 'filed', 119_000])
  })
  test('the method comes along only when the client that stays has no pieces', async () => {
    await at(twin).total()
    await at(keep).buy()
    // A setting without pieces changes nothing.
    await merge()
    expect((await w.call<any>('margin.goods', { clientId: keep.id, year: 2026 })).total).toBe(false)
  })
  test('the pieces that come bring their method to a client without any', async () => {
    await at(twin).total()
    await at(twin).sell(await at(twin).buy(), '2026-02-05', 169_000)
    await merge()
    expect(await w.call<any>('margin.goods', { clientId: keep.id, year: 2026 })).toMatchObject({ total: true })
    expect(await at(keep).check()).toMatchObject({ register: 119_000, books: 119_000 })
  })
  test('both with the total margin: one sum afterwards, filed months stay, nothing taxed twice', async () => {
    // What a filed month gets wrong is posted today.
    for (const c of [keep, twin]) for (let y = 2027; y <= yearOf(today()); y++) addFiscalYear(w.db, c.id, `${y}-01-01`)
    await at(keep).total()
    await at(twin).total()
    await at(keep).sell(await at(keep).buy(), '2026-02-05', 169_000)
    at(keep).lock()
    await at(keep).file('2026-02')
    await at(twin).buy({ price: 59_500, boughtOn: '2026-02-10' })
    await at(twin).sell(await at(twin).buy({ price: 10_000, boughtOn: '2026-10-01' }), '2026-10-05', 129_000)
    expect((await preview()).hints.join(' ')).toContain('Gesamtdifferenz')
    await merge()
    // 1,190 at one, 595 at the other (1,190 less 595 bought in February): 1,785 in all.
    expect([await at(keep).vat('2026-02'), await at(keep).state('2026-02')]).toEqual([100_000, 'filed'])
    expect(await at(keep).check()).toMatchObject({ register: 178_500, books: 178_500 })
    const count = w.db.value('SELECT COUNT(*) FROM entries')
    await at(keep).buy({ price: 100, boughtOn: '2026-12-30' })
    await w.call('margin.removeItem', { clientId: keep.id, id: w.db.value<number>('SELECT MAX(id) FROM marginItems')! })
    expect(w.db.value('SELECT COUNT(*) FROM entries')).toBe(count)
  })
  test('numbers the program gave twice: the next free one, also in the text of the entries', async () => {
    await at(keep).buy()
    const second = await at(twin).buy({ name: 'Ring' })
    const trip = (c: Client) => w.call('margin.saveTrip', { clientId: c.id, trip: { name: 'Toskana', startsOn: '2026-10-03', endsOn: '2026-10-10', price: 100_000 } })
    await trip(keep)
    await trip(twin)
    const seen = await preview()
    expect(seen.refused).toEqual([])
    expect(seen.hints.join(' ')).toContain('DB-2026-0001 wird DB-2026-0002')
    await merge()
    expect(w.db.value<string>('SELECT number FROM marginItems WHERE id = ?', [second])).toBe('DB-2026-0002')
    expect(w.db.value<string>("SELECT text FROM entries WHERE origin = ?", [`margin:item:${second}:buy`])).toBe('Ankauf DB-2026-0002 Ring')
    expect(w.db.all('SELECT number FROM marginTrips WHERE clientId = ? ORDER BY number', [keep.id])).toEqual([{ number: 'RV-2026-001' }, { number: 'RV-2026-002' }])
  })
  test('a number somebody typed stays: both with the same one is refused', async () => {
    await at(keep).buy({ number: 'A-1' })
    await at(twin).buy({ number: 'A-1' })
    expect((await preview()).refused.join(' ')).toContain('das Stück mit der Nummer A-1')
  })
})

describe('refused, with the reason and without a change', () => {
  const now = '2026-05-01T10:00:00.000Z'
  const cases: [string, () => void, string][] = [
    ['locked entries', () => void commitBatch(w.db, twin.id, w.db.value<number>('SELECT id FROM batches WHERE clientId = ?', [twin.id])!), '2 festgeschriebene Buchungen'],
    ['a closed year', () => w.db.update('fiscalYears', year(twin.id), { status: 'closed' }), 'ein abgeschlossenes Wirtschaftsjahr'],
    ['a filing that was sent', () => void w.db.insert('filings', { clientId: twin.id, type: 'UStVA', period: '2026-03', version: '1', title: 'UStVA', xml: '<x/>', status: 'accepted', createdAt: now }), 'eine gesendete Übermittlung'],
    ['a filed VAT return', () => void w.db.insert('vatReturns', { clientId: twin.id, kind: 'ustva', period: '2026-03', figures: '{}', status: 'filed', createdAt: now }), 'eine abgegebene Umsatzsteuer-Meldung'],
    ['a closed payroll month', () => void w.db.insert('payRuns', { clientId: twin.id, month: '2026-03', status: 'locked', payDate: '2026-03-31', approvedAt: now }), 'ein abgerechneter Lohnmonat'],
    ['the same bank line at both', () => {
      for (const c of [keep, twin]) {
        const account = w.db.insert('bankAccounts', { clientId: c.id, name: 'Giro', account: '1200', iban: 'DE89370400440532013000', createdAt: now })
        w.db.insert('bankTransactions', { clientId: c.id, bankAccountId: account, date: '2026-03-01', valueDate: '2026-03-01', amount: 100, text: 'x', hash: 'gleich' })
      }
    }, 'Bankumsatz steht bei beiden'],
    ['another bank on the same account', () => {
      for (const c of [keep, twin]) w.db.insert('bankAccounts', { clientId: c.id, name: 'Giro', account: '1200', iban: c === keep ? 'DE89370400440532013000' : 'DE02120300000000202051', createdAt: now })
    }, 'ein Bankkonto auf dem Sachkonto 1200, aber mit verschiedenen IBAN'],
    ['the same employee number', () => {
      for (const c of [keep, twin]) w.db.insert('employees', { ...blank('employees'), clientId: c.id, number: 7 })
    }, 'die Personalnummer 7'],
    ['another chart', () => w.db.update('clients', twin.id, { chart: 'skr04' }), 'Die Kontenpläne passen nicht zusammen: SKR04'],
    ['another taxation', () => w.db.update('clients', twin.id, { vatMethod: 'ist' }), 'Soll oder Ist'],
    ['years that overlap', () => w.db.update('fiscalYears', year(twin.id), { end: '2026-12-30' }), 'überschneidet sich'],
    ['the year is closed at the one that stays', () => w.db.update('fiscalYears', year(keep.id), { status: 'closed' }), 'schon abgeschlossen'],
    ['the one that stays is archived', () => w.db.update('clients', keep.id, { archived: 1 }), 'ist archiviert'],
    ['a personal account without a partner', () => w.db.run("DELETE FROM partners WHERE clientId = ? AND account = '70000'", [twin.id]), 'ohne dass es dort einen Geschäftspartner gibt'],
  ]
  /** Something in every column that must not be empty. */
  const blank = (table: string) => Object.fromEntries(w.db.all<{ name: string; type: string }>('SELECT name, type FROM pragma_table_info(?) WHERE "notnull" = 1 AND dflt_value IS NULL AND pk = 0', [table]).map((c) => [c.name, /INT|REAL/i.test(c.type) ? 1 : '{}']))
  for (const [name, prepare, reason] of cases) test(name, async () => {
    prepare()
    const before = dump()
    expect((await preview()).refused.join(' ')).toContain(reason)
    await expect(merge()).rejects.toThrow(reason)
    expect(dump()).toEqual(before)
  })

  test('a decided approval, all reasons at once', async () => {
    const anna = await person(w, { email: 'anna@alpha.example', clients: [{ clientId: twin.id, perms: { stammdaten: 'read' } }] })
    const id = requestApproval(w.db, { clientId: twin.id, ref: 'manual:y', title: 'Bitte freigeben', area: 'stammdaten' })
    await anna.call('portal.answerApproval', { clientId: twin.id, id, decision: 'approved', password: 'sehr-geheim-1' })
    w.db.update('fiscalYears', year(twin.id), { status: 'closed' })
    const [reason] = (await preview()).refused
    expect(reason).toContain('ein abgeschlossenes Wirtschaftsjahr und eine entschiedene Freigabe')
  })

  test('the same client, the wrong password, people without the role', async () => {
    expect((await preview(keep.id, keep.id)).refused.join(' ')).toContain('zwei verschiedene')
    await expect(w.call('system.mergeClients', { from: twin.id, into: keep.id, password: 'falsch-falsch' })).rejects.toThrow('Passwort')
    const clerk = await person(w, { email: 'mia@kanzlei.example', kind: 'staff', role: 'staff', allClients: true, perms: { stammdaten: 'write', kanzlei: 'write' } })
    await expect(clerk.call('system.mergePreview', { from: twin.id, into: keep.id })).rejects.toThrow('Administration')
    await expect(clerk.call('system.mergeClients', { from: twin.id, into: keep.id, password: 'sehr-geheim-1' })).rejects.toThrow('Administration')
  })
})

test('every lock that would stop a row from changing its client is dealt with', async () => {
  const known = new Set([...staying, ...lockedRows, ...locked.map((l) => l.table), 'batches', 'postings', 'cashCounts', 'cashEntries'])
  const stopped = (await clientTables(w.db)).filter((t) => t.columns.includes('clientId') && !known.has(t.table)).flatMap((t) =>
    w.db.all<{ name: string; sql: string }>("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? AND sql LIKE '%RAISE(%' AND sql LIKE '%BEFORE UPDATE%'", [t.table])
      .filter(({ sql }) => !/BEFORE UPDATE OF ([^)]*?) ON/.test(sql) || /\bclientId\b/.test(/BEFORE UPDATE OF (.*?) ON/s.exec(sql)![1]!)).map((g) => `${t.table}: ${g.name}`))
  expect(stopped, 'Neue Sperre: bitte in src/server/modules/system/mergeRules.ts unter locked oder lockedRows aufnehmen').toEqual([])
})

test('the rules name only tables and columns that exist', async () => {
  const tables = new Set((await clientTables(w.db)).map((t) => t.table))
  expect([...staying, ...Object.keys(united), ...Object.keys(prepared), ...Object.keys(named), ...locked.map((l) => l.table)].filter((t) => !tables.has(t))).toEqual([])
  for (const l of locked) expect(w.db.value(`SELECT COUNT(*) FROM "${l.table}" WHERE clientId = 0 AND (${l.where})`)).toBe(0)
})
