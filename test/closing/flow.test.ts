import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { type FiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { pictures } from '../../src/server/modules/closing/pictures.ts'
import { type Batch, commitBatch, post } from '../../src/server/modules/ledger/service.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let c: Client
let fy: FiscalYear
let stranger: Client
let clerk: Actor
let mandant: Actor
const key = () => ({ clientId: c.id, fiscalYearId: fy.id })

beforeAll(async () => {
  w = await world()
  c = testClient(w.db, { name: 'Muster GmbH', city: 'Ulm', registerCourt: 'Ulm', registerNumber: 'HRB 1', taxNumber: '88/001/00001', taxOffice: '2888', industry: 'Handel' })
  stranger = testClient(w.db, { name: 'Fremd GmbH' })
  fy = fiscalYears(w.db, c.id)[0]!
  post(w.db, c.id, [
    { date: '2026-01-01', amount: 25_000_00, side: 'S', account: '1200', contra: '0800', phase: 'open' },
    { date: '2026-05-01', amount: 50_000_00, side: 'S', account: '1200', contra: '8200', taxKey: '40' },
    { date: '2026-06-01', amount: 10_000_00, side: 'S', account: '4900', contra: '1200', taxKey: '40' },
  ], { userId: 1 })
  clerk = await person(w, { email: 'clerk@test.example', kind: 'staff', role: 'staff', allClients: false, perms: { abschluss: 'read' } })
  w.db.run('INSERT OR REPLACE INTO clientAccess (userId, clientId, perms) VALUES (?, ?, ?)', [clerk.id, c.id, JSON.stringify({ abschluss: 'commit', rewe: 'commit' })])
  mandant = await person(w, { email: 'mandant@test.example' })
  w.db.run('INSERT OR REPLACE INTO clientAccess (userId, clientId, perms) VALUES (?, ?, ?)', [mandant.id, c.id, JSON.stringify({ abschluss: 'read' })])
})

describe('Jahresabschluss von der Checkliste bis zum abgeschlossenen Jahr', () => {
  test('Übersicht legt die Schritte an und kennt Größe und Ergebnis', async () => {
    const o = await clerk.call('closing.overview', key())
    expect(o.steps.length).toBeGreaterThan(30)
    expect([o.total, o.profit, o.difference, o.size.size]).toEqual([65_000_00, 40_000_00, 0, 'kleinst'])
    await clerk.call('closing.setStep', { ...key(), id: o.steps[0].id, status: 'done' })
    expect((await clerk.call('closing.overview', key())).progress.done).toBe(1)
  })

  test('Arbeitspapier: prüfen darf nur jemand anderes, eine Änderung hebt die Prüfung auf', async () => {
    const id = await clerk.call('closing.savePaper', { ...key(), position: 'aktiva.B.IV', title: 'Bank', text: 'Stimmt', documentId: null })
    await expect(clerk.call('closing.reviewPaper', { ...key(), id, reviewed: true })).rejects.toThrow('jemand anderes')
    await w.call('closing.reviewPaper', { ...key(), id, reviewed: true })
    const row = async () => (await clerk.call('closing.lead', key())).papers[0]
    expect((await row()).reviewedAt).not.toBeNull()
    await clerk.call('closing.savePaper', { ...key(), id, position: 'aktiva.B.IV', title: 'Bank', text: 'Geändert', documentId: null })
    expect((await row()).reviewedAt).toBeNull()
  })

  test('Endgültige Fassung ist ein PDF, spätere Buchungen erscheinen als Änderung', async () => {
    const version = { ...key(), kind: 'accounts', draft: false, note: null }
    await expect(clerk.call('closing.createVersion', version)).rejects.toThrow('Name des Berufsträgers')
    setSetting(w.db, 'firm', { name: 'Testkanzlei', owner: 'Test Admin', city: 'Ulm' })
    const { documentId } = await clerk.call('closing.createVersion', version)
    const file = await w.fetch(`files/${c.id}/${documentId}`)
    expect(new TextDecoder().decode((await file.arrayBuffer()).slice(0, 5))).toBe('%PDF-')
    expect((await clerk.call('closing.changes', key())).rows).toEqual([])
    post(w.db, c.id, [{ date: '2026-07-01', amount: 500_00, side: 'S', account: '4900', contra: '1200', taxKey: '40' }])
    expect((await clerk.call('closing.changes', key())).rows).toMatchObject([{ nr: '1200', before: 65_000_00, now: 64_500_00 }, { nr: '4900', before: 10_000_00, now: 10_500_00 }])
  })

  test('Zahlen im Bild: Umsatz, Aufwand und Bilanz mit den Werten der Bilanz, ohne erfundenes Vorjahr', async () => {
    const charts = pictures(w.db, c, fy)
    expect(charts.map((x) => [x.title, x.labels, x.series.map((s) => s.values)])).toEqual([
      ['Umsatz und Jahresergebnis', ['2026'], [[50_000_00], [39_500_00]]], ['Aufwendungen', ['Sonstige Aufwendungen'], [[10_500_00]]], ['Vermögen', ['Flüssige Mittel'], [[64_500_00], [25_000_00]]], ['Kapital', ['Eigenkapital'], [[64_500_00], [25_000_00]]],
    ])
    expect((await clerk.call('closing.report', key())).parts).toContainEqual(expect.objectContaining({ key: 'grafik', name: 'Zahlen im Bild', on: true }))
  })

  test('Abschließen verlangt festgeschriebene Stapel und geklärte Punkte, danach ist das Jahr gesperrt', async () => {
    const id = await clerk.call('closing.savePoint', { ...key(), position: null, title: 'Vertrag fehlt', userId: null })
    await expect(clerk.call('closing.close', key())).rejects.toThrow('1 Punkt ist offen')
    await clerk.call('closing.closePoint', { ...key(), id, answer: 'liegt vor', done: true })
    await expect(clerk.call('closing.close', key())).rejects.toThrow('noch offen')
    for (const b of w.db.all<Batch>("SELECT * FROM batches WHERE clientId = ? AND status = 'open'", [c.id])) commitBatch(w.db, c.id, b.id)
    await clerk.call('closing.close', key())
    expect(() => post(w.db, c.id, [{ date: '2026-08-01', amount: 100, side: 'S', account: '4900', contra: '1200', taxKey: '40' }])).toThrow('abgeschlossen')
    await expect(clerk.call('closing.bookHelper', { ...key(), key: 'taxes' })).rejects.toThrow('abgeschlossen')
    expect(fiscalYears(w.db, c.id).map((y) => y.name)).toEqual(['2027', '2026'])
  })

  test('Wieder öffnen darf nur die Kanzleileitung, mit Grund', async () => {
    await expect(clerk.call('closing.reopen', { ...key(), reason: 'Nachträgliche Rechnung' })).rejects.toThrow('Kanzleileitung')
    await expect(w.call('closing.reopen', { ...key(), reason: '' })).rejects.toThrow('Grund')
    await w.call('closing.reopen', { ...key(), reason: 'Nachträgliche Rechnung' })
    const { events, year } = await w.call('closing.closing', key())
    expect(year.status).toBe('open')
    expect(events.slice(0, 2)).toMatchObject([{ action: 'reopened', reason: 'Nachträgliche Rechnung' }, { action: 'closed' }])
  })
})

describe('Offenlegung, §§ 325 bis 329 HGB', () => {
  test('Kleinstkapitalgesellschaft: Bilanz mit Buchstaben, Frist ein Jahr, Hinterlegung, Nachweis erledigt die Frist', async () => {
    const d = await clerk.call('closing.disclosure', key())
    expect([d.size, d.due, d.way, d.fee]).toEqual(['kleinst', '2027-12-31', 'deposit', 21_50])
    expect(d.values.map((t: any) => t.title)).toEqual(['Aktiva', 'Passiva'])
    expect(d.values[0].rows.map((r: any) => r.no)).toEqual(['A.', ''])
    const input = { way: 'deposit', approvedOn: '2027-04-01', sentOn: '2027-04-10', orderNumber: '4711', publishedOn: '2027-04-12', proofId: null, note: null }
    await expect(clerk.call('closing.saveDisclosure', { ...key(), ...input, approvedOn: '2026-12-31' })).rejects.toThrow('nach dem Stichtag')
    await clerk.call('closing.saveDisclosure', { ...key(), ...input })
    expect(w.db.value<string>('SELECT status FROM deadlines WHERE ref = ?', [`publication:${c.id}:2026`])).toBe('done')
  })

  test('Die Datei ist wohlgeformtes XHTML mit denselben Beträgen', async () => {
    const text = await (await clerk.fetch(`closing/${c.id}/${fy.id}/publication.xhtml`)).text()
    expect(text).toContain('<html xmlns="http://www.w3.org/1999/xhtml"')
    expect(text).toContain('64.500,00')
    expect(text).not.toContain('Gewinn- und Verlustrechnung</h2>')
    const open = [...text.matchAll(/<([a-z0-9]+)(?:\s[^>]*)?(?<!\/)>/g)].length
    expect([...text.matchAll(/<\/[a-z0-9]+>/g)].length).toBe(open)
  })
})

describe('Rechte', () => {
  test('ein fremder Mandant und fremde Jahre werden abgewiesen', async () => {
    const other = fiscalYears(w.db, stranger.id)[0]!
    for (const name of ['overview', 'lead', 'helpers', 'report', 'disclosure', 'closing', 'carry', 'ebilanz']) {
      await expect(clerk.call(`closing.${name}`, { clientId: stranger.id, fiscalYearId: other.id })).rejects.toThrow()
      await expect(clerk.call(`closing.${name}`, { clientId: c.id, fiscalYearId: other.id })).rejects.toThrow()
    }
    for (const path of ['pdf/accounts', 'ebilanz.pdf', 'ebilanz.xbrl', 'publication.xhtml', 'publication.csv']) {
      expect((await clerk.fetch(`closing/${stranger.id}/${other.id}/${path}`)).status).toBe(403)
      expect((await clerk.fetch(`closing/${c.id}/${other.id}/${path}`)).status).toBeGreaterThanOrEqual(400)
    }
    expect((await clerk.call('closing.progress', { year: 2026 })).map((r: { clientId: number }) => r.clientId)).toEqual([c.id])
  })

  test('Einträge und Dokumente eines anderen Mandanten lassen sich nicht unterschieben', async () => {
    const theirs = { clientId: stranger.id, fiscalYearId: fiscalYears(w.db, stranger.id)[0]!.id }
    const paper = await w.call('closing.savePaper', { ...theirs, position: 'aktiva.B', title: 'Fremd', text: null, documentId: null })
    const point = await w.call('closing.savePoint', { ...theirs, position: null, title: 'Fremder Punkt', userId: null })
    const holder = await w.call('closing.saveShareholder', { clientId: stranger.id, name: 'Fremd', firstName: null, role: 'shareholder', person: 'natural', manager: false, numerator: 1, denominator: 1, nominal: null, capitalAccount: null, loanAccount: null, taxNumber: null, taxId: null, street: null, zip: null, city: null, since: null, until: null })
    const { documentId } = await w.call('closing.createVersion', { ...theirs, kind: 'declaration', draft: false, note: null })
    await expect(clerk.call('closing.removePaper', { ...key(), id: paper })).rejects.toThrow('gibt es nicht')
    await expect(clerk.call('closing.closePoint', { ...key(), id: point, answer: null, done: true })).rejects.toThrow('gibt es nicht')
    await expect(clerk.call('closing.removeShareholder', { clientId: c.id, id: holder })).rejects.toThrow('gibt es nicht')
    await expect(clerk.call('closing.savePaper', { ...key(), position: 'aktiva.B', title: 'Fremdes Dokument', text: null, documentId })).rejects.toThrow('gibt es nicht')
    await expect(clerk.call('closing.saveDisclosure', { ...key(), way: 'deposit', approvedOn: null, sentOn: null, orderNumber: null, publishedOn: null, proofId: documentId, note: null })).rejects.toThrow('gibt es nicht')
  })

  test('Mandanten sehen die Arbeitspapiere der Kanzlei nicht, auch mit Leserecht für den Abschluss', async () => {
    for (const name of ['overview', 'lead', 'report', 'closing']) await expect(mandant.call(`closing.${name}`, key())).rejects.toThrow('Kanzlei')
    await expect(mandant.call('closing.shareholders', { clientId: c.id })).rejects.toThrow('Kanzlei')
    expect((await mandant.fetch(`closing/${c.id}/${fy.id}/pdf/accounts`)).status).toBe(403)
  })
})
