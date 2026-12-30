import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { deflateSync } from 'node:zlib'
import { zipSync } from 'fflate'
import type { Client, Permissions, User } from '../../src/server/module.ts'
import { today } from '../../src/core/dates.ts'
import { bankDay } from '../../src/core/bank/target.ts'
import { zipBudget } from '../../src/core/zip.ts'
import { camtStatement } from '../../src/server/modules/bank/demoStatement.ts'
import { decryptData, encryptData, post } from '../../src/server/modules/bank/ebics/protocol.ts'
import { type Input, unpacked } from '../../src/server/modules/bank/look.ts'
import { addPayments } from '../../src/server/modules/bank/service.ts'
import { createSession } from '../../src/server/modules/system/auth.ts'
import { currentClient, type World, world } from '../helpers.ts'

const own = 'DE89370400440532013000'
const theirs = 'DE02120300000000202051'
const day = bankDay(today())
const password = 'chef-passwort-1'
const hash = Bun.password.hashSync(password, { algorithm: 'argon2id', memoryCost: 1024, timeCost: 1 })

let w: World
let client: Client
let accountId: number

type Call = <T = any>(name: string, input?: Record<string, unknown>) => Promise<T>
interface Person { id: number; call: Call; get: (path: string) => Promise<Response> }
function person(perms: Permissions, o: { kind?: User['kind']; approve?: boolean } = {}): Person {
  const kind = o.kind ?? 'staff'
  const id = w.db.insert('users', { email: `${crypto.randomUUID()}@test.example`, name: `Person ${kind}`, kind, role: kind, allClients: 0, perms: '{}', active: 1, createdAt: new Date().toISOString(), passwordHash: hash })
  w.db.insert('clientAccess', { userId: id, clientId: client.id, perms: JSON.stringify({ stammdaten: 'read', ...perms }), approve: o.approve ? 1 : 0, manage: 0 })
  const headers = { cookie: `ok_session=${createSession(w.db, id)}` }
  return {
    id,
    get: (path) => w.fetch(path, { headers }),
    async call(name, input = {}) {
      const response = await w.fetch(name.includes('.') ? name : `bank.${name}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ clientId: client.id, ...input }) })
      const body = (await response.json()) as any
      if (!response.ok) throw new Error(body.error)
      return body
    },
  }
}
const row = (id: number) => w.db.one<any>('SELECT * FROM bankPayments WHERE id = ?', [id])!
const settings = { booking: 'statement', collective: true }
const transfer = { kind: 'transfer', purpose: 'supplier', name: 'Holzhandel Kocher GmbH', iban: own, amount: 10_000, text: 'RE-1', date: day }

beforeEach(async () => {
  w = await world()
  client = currentClient(w.db, { name: 'Test GmbH' })
  accountId = (await w.call('bank.saveAccount', { clientId: client.id, kind: 'giro', name: 'Girokonto', account: '1200', iban: own })).id
})

describe('Freigabe gilt nur für das, was freigegeben wurde', () => {
  let clerk: Person
  let boss: Person
  let sender: Person
  beforeEach(() => {
    clerk = person({ bank: 'write' })
    boss = person({ bank: 'read' }, { kind: 'client', approve: true })
    sender = person({ bank: 'commit' })
  })
  const enter = async (by = clerk, more = {}) => (await by.call('savePayment', { ...transfer, ...more })).id as number
  const request = async () => (await boss.call('portal.approvals')).find((a: any) => a.ref.startsWith('payments:'))
  const answer = (id: number, decision = 'approved', more = {}) => boss.call('portal.answerApproval', { id, decision, password, ...more })

  test('Änderung nach der Anfrage zieht sie für alle Zahlungen zurück', async () => {
    const [a, b] = [await enter(), await enter(clerk, { text: 'RE-2', amount: 20_000 })]
    await clerk.call('requestRelease', { ids: [a, b] })
    const { id } = await request()
    await clerk.call('savePayment', { ...transfer, id: a, name: 'Mallory', iban: theirs, amount: 9_000_000 })
    expect([row(a).releaseRef, row(b).releaseRef]).toEqual([null, null])
    await expect(answer(id)).rejects.toThrow('zurückgezogen')
    await expect(sender.call('exportPayments', { ids: [a], bankAccountId: accountId })).rejects.toThrow('noch nicht freigegeben')
    await expect(sender.call('exportPayments', { ids: [b], bankAccountId: accountId })).rejects.toThrow('noch nicht freigegeben')
  })

  test('Löschen und Zurücknehmen ziehen die Anfrage ebenso zurück', async () => {
    const [a, b] = [await enter(), await enter(clerk, { text: 'RE-2', amount: 20_000 })]
    await clerk.call('requestRelease', { ids: [a, b] })
    await clerk.call('removePayments', { ids: [a] })
    expect(row(b).releaseRef).toBeNull()
    expect(await request()).toBeUndefined()
  })

  test('Auch auf anderem Weg geänderte Zahlungen fallen auf: bei der Antwort und bei der Datei', async () => {
    const a = await enter()
    await clerk.call('requestRelease', { ids: [a] })
    const { id } = await request()
    w.db.run('UPDATE bankPayments SET amount = 9000000 WHERE id = ?', [a])
    await expect(answer(id)).rejects.toThrow('inzwischen geändert')
    w.db.run('UPDATE bankPayments SET amount = 10000 WHERE id = ?', [a])
    await answer(id)
    expect(row(a).status).toBe('approved')
    for (const [field, value] of [['iban', theirs], ['name', 'Mallory'], ['amount', 9_000_000], ['text', 'anders']] as const) {
      const before = row(a)[field]
      w.db.run(`UPDATE bankPayments SET ${field} = ? WHERE id = ?`, [value, a])
      await expect(sender.call('exportPayments', { ids: [a], bankAccountId: accountId }), field).rejects.toThrow('nach der Freigabe geändert')
      w.db.run(`UPDATE bankPayments SET ${field} = ? WHERE id = ?`, [before, a])
    }
    expect((await sender.call('exportPayments', { ids: [a], bankAccountId: accountId })).runs[0].amount).toBe(10_000)
  })

  test('Änderung, während die Liste für den Mandanten entsteht', async () => {
    const a = await enter()
    const tx = w.db.tx.bind(w.db)
    let changed = false
    w.db.tx = ((fn: () => unknown) => {
      if (!changed && new Error().stack!.includes('requestRelease')) {
        changed = true
        w.db.run('UPDATE bankPayments SET amount = 9000000 WHERE id = ?', [a])
      }
      return tx(fn)
    }) as typeof w.db.tx
    await expect(clerk.call('requestRelease', { ids: [a] })).rejects.toThrow('inzwischen geändert')
    expect(changed).toBeTrue()
    expect(await request()).toBeUndefined()
  })

  test('Lehnt der Mandant ab, ist auch eine Freigabe der Kanzlei hinfällig', async () => {
    const a = await enter()
    await clerk.call('requestRelease', { ids: [a] })
    await sender.call('approve', { ids: [a] })
    await answer((await request()).id, 'rejected', { comment: 'Rechnung stimmt nicht' })
    expect(row(a)).toMatchObject({ status: 'open', releaseRef: null, note: 'Abgelehnt von Person client: Rechnung stimmt nicht' })
  })

  test('Vier Augen gelten auch für die Freigabe im Portal', async () => {
    await w.call('bank.saveSettings', { clientId: client.id, ...settings, fourEyes: true })
    const both = person({ bank: 'write' }, { kind: 'client', approve: true })
    const a = await enter(both)
    await both.call('requestRelease', { ids: [a] })
    const { id } = await request()
    await expect(both.call('portal.answerApproval', { id, decision: 'approved', password })).rejects.toThrow('zweite Person')
    await answer(id)
    expect(row(a).status).toBe('approved')
  })
})

describe('Vier Augen', () => {
  const both = () => person({ bank: 'commit' })
  test('Ausschalten kann sie nur die Kanzleileitung', async () => {
    const clerk = both()
    await clerk.call('saveSettings', { ...settings, fourEyes: true })
    await expect(clerk.call('saveSettings', { ...settings, fourEyes: false })).rejects.toThrow('Kanzleileitung')
    await clerk.call('saveSettings', { ...settings, booking: 'transit', fourEyes: true })
    expect((await clerk.call('settings')).fourEyes).toBe(true)
    await w.call('bank.saveSettings', { clientId: client.id, ...settings, fourEyes: false })
    expect((await clerk.call('settings')).fourEyes).toBe(false)
  })

  test('Was unter vier Augen erfasst wurde, behält die Regel', async () => {
    const clerk = both()
    await clerk.call('saveSettings', { ...settings, fourEyes: true })
    const { id } = await clerk.call('savePayment', transfer)
    await w.call('bank.saveSettings', { clientId: client.id, ...settings, fourEyes: false })
    await expect(clerk.call('approve', { ids: [id] })).rejects.toThrow('zweite Person')
    await clerk.call('savePayment', { ...transfer, id, amount: 5 })
    await expect(clerk.call('approve', { ids: [id] })).rejects.toThrow('zweite Person')
    expect(await both().call('approve', { ids: [id] })).toEqual({ count: 1 })
    const { id: later } = await clerk.call('savePayment', { ...transfer, text: 'RE-3' })
    expect(await clerk.call('approve', { ids: [later] })).toEqual({ count: 1 })
  })
})

describe('Löhne sieht nur, wer Lohn sehen darf', () => {
  let ids: number[]
  const all = 231_455 + 498_012 + 90_000 + 4_000
  const secrets = ['Beispiel', 'Muster', 'Kasse', 'Pfändung', own, theirs, '231455', '498012']
  const quiet = (value: unknown) => { for (const s of secrets) expect(JSON.stringify(value)).not.toContain(s) }
  beforeEach(() => {
    const wage = { kind: 'transfer', purpose: 'salary', iban: own, text: 'Gehalt 12/2026', date: day } as const
    ids = addPayments(w.db, client.id, [
      { ...wage, name: 'Erika Beispiel', amount: 231_455, ref: 'payroll:x:net:1' },
      { ...wage, name: 'Max Muster', iban: theirs, amount: 498_012, ref: 'payroll:x:net:2' },
      { ...wage, name: 'Kasse Nord', purpose: 'social', amount: 90_000, text: 'Beiträge', ref: 'payroll:1:sv:2026-12:1' },
      { ...wage, name: 'Stadtkasse', purpose: 'other', amount: 4_000, text: 'Pfändung Muster', account: '1746', ref: 'payroll:x:to:2:1' },
    ])
  })
  const approve = () => w.call('bank.approve', { clientId: client.id, ids })
  const send = async (by: Call) => (await by('exportPayments', { ids, bankAccountId: accountId })).runs[0]

  test('Liste: nur Summe und Anzahl', async () => {
    await w.call('bank.savePayment', { clientId: client.id, ...transfer, name: 'Holz AG' })
    for (const kind of ['staff', 'client'] as const) {
      const list = await person({ bank: 'read' }, { kind }).call('payments')
      expect(list.rows.map((r: any) => r.name)).toEqual(['Holz AG'])
      expect(list.wages).toEqual([{ ids, count: 4, amount: all, date: day, status: 'open' }])
      quiet(list.wages)
    }
    const list = await person({ bank: 'read', lohn: 'read' }).call('payments')
    expect(list.rows).toHaveLength(5)
    expect(list.wages).toEqual([])
  })

  test('Ansehen heißt auch: nicht ändern, löschen, freigeben oder anlegen', async () => {
    const p = person({ bank: 'commit' })
    for (const [name, input] of [['approve', { ids }], ['unapprove', { ids }], ['removePayments', { ids }], ['requestRelease', { ids }], ['savePayment', { ...transfer, id: ids[0] }], ['savePayment', { ...transfer, purpose: 'salary' }]] as const)
      await expect(p.call(name, input), name).rejects.toThrow('Recht für Lohn')
  })

  test('Datei: Summe für die Bank, Einzelheiten nur mit Lohnrecht', async () => {
    const p = person({ bank: 'commit', belege: 'read' })
    await expect(send(p.call)).rejects.toThrow(/^Eine Lohnzahlung/)
    await approve()
    expect((await p.call('payments')).wages).toMatchObject([{ status: 'approved', count: 4 }])
    const run = await send(p.call)
    const seen = await p.call('run', { id: run.id })
    expect(seen).toMatchObject({ run: { amount: all, count: 4 }, payments: [], wages: { count: 4, amount: all } })
    quiet(seen)
    expect((await p.get(`files/${client.id}/${run.documentId}`)).status).toBe(404)
    expect((await p.get(`bank/${client.id}/runs/${run.id}/file`)).status).toBe(403)
    expect(await pdfText(await p.get(`bank/${client.id}/runs/${run.id}/list`))).toContain('Löhne')
    quiet(await pdfText(await p.get(`bank/${client.id}/runs/${run.id}/list`)))
    const payroll = person({ bank: 'read', lohn: 'read' })
    expect((await payroll.call('run', { id: run.id })).payments).toHaveLength(4)
    expect(await (await payroll.get(`bank/${client.id}/runs/${run.id}/file`)).text()).toContain('Erika Beispiel')
    expect(await pdfText(await payroll.get(`bank/${client.id}/runs/${run.id}/list`))).toContain('Beispiel')
  })

  test('Löhne und Rechnungen kommen in getrennte Dateien', async () => {
    const { id } = await w.call('bank.savePayment', { clientId: client.id, ...transfer })
    await w.call('bank.approve', { clientId: client.id, ids: [...ids, id] })
    const { runs } = await w.call('bank.exportPayments', { clientId: client.id, ids: [...ids, id], bankAccountId: accountId })
    expect(runs.map((r: any) => r.count).sort()).toEqual([1, 4])
    const p = person({ bank: 'read' })
    const open = await Promise.all(runs.map(async (r: any) => (await p.get(`bank/${client.id}/runs/${r.id}/file`)).status))
    expect(open.sort()).toEqual([200, 403])
  })

  test('Vorschlag und Buchung zum Kontoauszug nennen nur Summen', async () => {
    await approve()
    const run = await send(person({ bank: 'commit' }).call)
    const form = new FormData()
    form.append('file', new File([camtStatement({ iban: own, owner: 'Test GmbH', number: 1, from: day, to: day, opening: 0, lines: [{ date: day, amount: -all, text: 'Sammler', batchId: w.db.value<string>('SELECT groupId FROM bankPayments WHERE id = ?', [ids[0]!])! }] })], 'a.xml'))
    w.db.run('UPDATE bankPayments SET groupId = (SELECT groupId FROM bankPayments WHERE id = ?) WHERE runId = ?', [ids[0]!, run.id])
    await w.fetch(`bank/${client.id}/import`, { method: 'POST', body: form })
    const clerk = person({ bank: 'write', rewe: 'write' })
    const { rows: [line] } = await clerk.call('transactions', { accountId, from: day, to: day })
    expect(line.proposal).toMatchObject({ kind: 'payment', paymentIds: ids })
    quiet(line.proposal)
    await clerk.call('book', { items: [{ id: line.id, lines: line.proposal.lines, paymentIds: ids }] })
    quiet(w.db.all('SELECT text, amount FROM entries WHERE clientId = ?', [client.id]))
  })

  test('Geldtransit bucht Löhne als Summe; eine abgelehnte Zahlung geht heraus', async () => {
    await w.call('bank.saveSettings', { clientId: client.id, fourEyes: false, booking: 'transit', collective: true })
    await approve()
    await send(person({ bank: 'commit' }).call)
    const entries = () => w.db.all<{ text: string; amount: number }>('SELECT text, amount FROM entries WHERE clientId = ? ORDER BY amount DESC', [client.id])
    quiet(entries())
    expect(entries().map((e) => e.amount)).toEqual([231_455 + 498_012, 90_000, 4_000])
    await w.call('bank.reopen', { clientId: client.id, ids: [ids[1]!] })
    expect(entries().map((e) => e.amount)).toEqual([231_455, 90_000, 4_000])
  })

  test('Freigabe durch den Mandanten: Lohn nur an Personen mit Lohnrecht', async () => {
    person({ bank: 'read' }, { kind: 'client', approve: true })
    await expect(w.call('bank.requestRelease', { clientId: client.id, ids })).rejects.toThrow('Lohnzahlungen freigeben')
    const boss = person({ bank: 'read', lohn: 'read' }, { kind: 'client', approve: true })
    const { id } = await w.call('bank.savePayment', { clientId: client.id, ...transfer })
    await w.call('bank.requestRelease', { clientId: client.id, ids: [...ids, id] })
    expect(w.db.all('SELECT area FROM approvals ORDER BY area')).toEqual([{ area: 'bank' }, { area: 'lohn' }])
    expect(await boss.call('portal.approvals')).toHaveLength(2)
  })
})

describe('Archive', () => {
  const big = (mb: number) => new Uint8Array(mb * 1024 * 1024)
  const unpack = (file: Input) => [...unpacked(file, zipBudget(100, 2000))]
  test('Eine Grenze für alle Archive ineinander', () => {
    const inner = zipSync({ 'a.xml': big(19), 'b.xml': big(19) }, { level: 1 })
    expect(unpack({ name: 'x.zip', bytes: zipSync({ '1.zip': inner, '2.zip': inner }) })).toHaveLength(4)
    expect(() => unpack({ name: 'x.zip', bytes: zipSync({ '1.zip': inner, '2.zip': inner, '3.zip': inner }) })).toThrow('entpackt größer als 100 MB')
  })
  test('Die angegebene Größe zählt nicht', () => {
    const zip = zipSync({ 'a.xml': big(25) }, { level: 1 })
    const v = new DataView(zip.buffer, zip.byteOffset)
    for (let i = zip.length - 40; i > 0; i--) if (v.getUint32(i, true) === 0x02014b50) { v.setUint32(i + 24, 10, true); break }
    expect(() => unpack({ name: 'x.zip', bytes: zip })).toThrow('entpackt größer als 20 MB')
  })
  test('Tiefer als zwei Ebenen wird nicht ausgepackt', () => {
    const wrap = (bytes: Uint8Array) => zipSync({ 'x.zip': bytes })
    expect(unpack({ name: 'x.zip', bytes: wrap(zipSync({ 'a.xml': big(0) })) }).map((f) => f.name)).toEqual(['a.xml'])
    expect(() => unpack({ name: 'x.zip', bytes: wrap(wrap(zipSync({ 'a.xml': big(0) }))) })).toThrow('ineinander')
  })
  test('Tabellen haben eine kleine Grenze, gepackt und ungepackt', async () => {
    const table = new TextEncoder().encode('29.12.2026;x;1,00\n'.repeat(700_000))
    expect(() => unpack({ name: 'x.zip', bytes: zipSync({ 'a.csv': table }, { level: 1 }) })).toThrow('10 MB')
    const rows = zipSync({ 'a.csv': new TextEncoder().encode('Datum;Name;Betrag\n'.repeat(120_000)) })
    const form = new FormData()
    form.append('file', new File([table], 'a.csv'))
    form.append('file', new File([rows], 'b.zip'))
    const body = (await (await w.fetch(`bank/${client.id}/import`, { method: 'POST', body: form })).json()) as any
    expect(body[0]).toMatchObject({ state: 'error', error: expect.stringContaining('10 MB') })
    expect(body[1]).toMatchObject({ state: 'error', error: expect.stringContaining('100.000 Zeilen') })
  })
})

describe('EBICS spricht nur mit öffentlichen Rechnern und nicht endlos', () => {
  const access = { bankName: 'X', hostId: 'H', partnerId: 'P', userId: 'U', daily: false, transport: false }
  const server = Bun.serve({ port: 0, fetch: (r) => (new URL(r.url).pathname === '/huge' ? new Response(new Uint8Array(20 * 1024 * 1024)) : new Response('<ok/>')) })
  afterAll(() => void server.stop(true))

  test('Adresse im eigenen Netz wird schon beim Speichern abgelehnt', async () => {
    for (const url of ['https://169.254.169.254/', 'https://192.168.178.1/', 'https://127.0.0.1:8443/', 'https://bank.internal/', 'https://[::1]/', 'http://bank.example/', 'https://user:pw@bank.example/'])
      await expect(w.call('bank.saveEbics', { clientId: client.id, ...access, url }), url).rejects.toThrow(/eigenen Netz|https:\/\/|Zugangsdaten/)
    expect((await w.call('bank.saveEbics', { clientId: client.id, ...access, url: 'https://ebics.bank.example/' })).id).toBeNumber()
  })
  test('und beim Verbinden, auch wenn sie gespeichert ist', async () => {
    await expect(post('https://127.0.0.1:1/', 'x')).rejects.toThrow('eigenen Netz')
    expect(await post(`http://localhost:${server.port}/`, 'x')).toBe('<ok/>')
  })
  test('Antworten und entpackte Daten haben eine Grenze', async () => {
    await expect(post(`http://localhost:${server.port}/huge`, 'x')).rejects.toThrow('zu groß')
    const key = Buffer.alloc(16, 7)
    expect(decryptData(encryptData(new Uint8Array(1000), key), key)).toHaveLength(1000)
    expect(deflateSync(big(140)).length).toBeLessThan(200_000)
    expect(() => decryptData(encryptData(big(140), key), key)).toThrow('zu groß')
  })
  const big = (mb: number) => new Uint8Array(mb * 1024 * 1024)
})

async function pdfText(response: Response): Promise<string> {
  expect(response.status).toBe(200)
  await import('pdfjs-dist/legacy/build/pdf.worker.mjs' as string)
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs' as string)) as typeof import('pdfjs-dist')
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await response.arrayBuffer()), verbosity: 0 }).promise
  const pages = await Promise.all(Array.from({ length: doc.numPages }, async (_, i) => (await (await doc.getPage(i + 1)).getTextContent()).items.map((t) => ('str' in t ? t.str : '')).join(' ')))
  return pages.join(' ').replace(/\s+/g, ' ')
}
