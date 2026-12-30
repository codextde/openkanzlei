import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addDays, today } from '../../src/core/dates.ts'
import { liabilityLimits, type OfferLine, offerLine, offerTotals } from '../../src/core/practice/offer.ts'
import { requestApproval } from '../../src/server/modules/portal/service.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import type { Client } from '../../src/server/module.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
const books: OfferLine = { title: 'Laufende Buchführung', kind: 'bookkeeping', billing: 'stbvv', rhythm: 'month', fee: null, hourlyRate: null, minutes: 180, services: [{ service: '33.1', value: 95_000_000, rate: 5, quantity: 1 }] }
const advice: OfferLine = { title: 'Beratung zur Nachfolge', kind: 'advice', billing: 'hours', rhythm: 'once', fee: null, hourlyRate: 15_000, minutes: 90, services: [] }
const payroll: OfferLine = { title: 'Lohnabrechnung', kind: 'payroll', billing: 'monthly', rhythm: 'month', fee: 12_000, hourlyRate: null, minutes: 0, services: [] }

describe('what an offer costs', () => {
  test('table C of July 2025: value 950,000 at 5/10 is 418.00 a month', () => {
    expect(offerLine(books, '2026-03-01').each).toBe(41_800)
    expect(offerLine(advice, '2026-03-01').each).toBe(22_500)
  })
  test('running and single fees stay apart', () => {
    expect(offerTotals([books, advice, payroll], '2026-03-01', 19)).toEqual({ yearly: 645_600, once: 22_500, monthly: 53_800, yearlyGross: 768_264, onceGross: 26_775 })
  })
  test('§ 67a Abs. 1 StBerG: the minimum cover by agreement, four times as much in general terms', () => {
    expect([liabilityLimits('single'), liabilityLimits('partners'), liabilityLimits('limited')]).toEqual([{ agreed: 25_000_000, terms: 100_000_000 }, { agreed: 50_000_000, terms: 200_000_000 }, { agreed: 100_000_000, terms: 400_000_000 }])
  })
})

let w: World
let client: Client
let anna: Actor
let clerk: Actor
const offer = (extra: object = {}) => ({ clientId: null, recipient: { name: 'Bäckerei Sommer', city: 'Ulm' }, email: 'info@sommer.example', date: today(), validUntil: addDays(today(), 30), title: 'Angebot über steuerliche Beratung', intro: 'vielen Dank.', closing: 'Bis bald.', lines: [books, advice], ...extra })
beforeAll(async () => {
  w = await world()
  client = testClient(w.db, { street: 'Hauptstr. 1', zip: '89073', city: 'Ulm' })
  setSetting(w.db, 'firm', { name: 'Testkanzlei', street: 'Marktplatz 2', zip: '89073', city: 'Ulm' })
  anna = await person(w, { email: 'anna@test.example', clients: [{ clientId: client.id, perms: { stammdaten: 'read' } }] })
  clerk = await person(w, { kind: 'staff', role: 'staff', allClients: false, name: 'Mia Klein', email: 'mia@test.example', perms: { kanzlei: 'write' } })
})

describe('offers', () => {
  test('someone who is no client yet: sent, accepted, then orders and papers', async () => {
    const { id } = await w.call('practice.saveOffer', offer())
    const year = Number(today().slice(0, 4))
    const start = today()
    const order = { id, clientId: client.id, year, start, papers: ['mandatsvereinbarung', 'vollmacht'], userId: null }
    await expect(w.call('practice.decideOffer', { id, accepted: true })).rejects.toThrow('noch nicht verschickt')
    await expect(w.call('practice.sendOffer', { id, channel: 'portal' })).rejects.toThrow('Portal')
    await w.call('practice.sendOffer', { id, channel: 'post' })
    await expect(w.call('practice.saveOffer', { ...offer(), id })).rejects.toThrow('verschickt')
    expect(() => w.db.update('offers', id, { title: 'Anders' })).toThrow('verschickt')
    await expect(w.call('practice.removeOffer', { id })).rejects.toThrow('erhalten')
    await expect(w.call('practice.orderOffer', order)).rejects.toThrow('Annahme')
    await w.call('practice.decideOffer', { id, accepted: true })
    const made = await w.call('practice.orderOffer', order)
    expect(made).toMatchObject({ orders: 2 })
    expect(w.db.all<object>('SELECT title, billing, budgetMinutes, renews FROM engagements WHERE clientId = ? ORDER BY id', [client.id])).toEqual([
      { title: `Laufende Buchführung ${year}`, billing: 'stbvv', budgetMinutes: 2160, renews: 1 },
      { title: `Beratung zur Nachfolge ${year}`, billing: 'hours', budgetMinutes: 90, renews: 0 },
    ])
    const letter = await w.call('practice.postItem', { id: made.letters[0] })
    expect(letter.body).toContain('Laufende Buchführung')
    expect(letter.missing).toEqual([])
    await expect(w.call('practice.orderOffer', order)).rejects.toThrow('schon Aufträge')
    // The offer and its file now belong to the client.
    const row = await w.call('practice.offer', { id })
    expect(row.clientId).toBe(client.id)
    expect(w.db.value<number>('SELECT clientId FROM documents WHERE id = ?', [row.documentId])).toBe(client.id)
    expect((await w.fetch(`practice/offers/${id}/file`)).headers.get('content-type')).toBe('application/pdf')
  })
  test('a client accepts in the portal', async () => {
    const { id } = await w.call('practice.saveOffer', offer({ clientId: client.id }))
    await w.call('practice.sendOffer', { id, channel: 'portal' })
    const ask = w.db.value<number>('SELECT id FROM approvals WHERE ref = ?', [`offer:${id}`])!
    await anna.call('portal.answerApproval', { clientId: client.id, id: ask, decision: 'approved', password: 'sehr-geheim-1' })
    expect(await w.call('practice.offer', { id })).toMatchObject({ status: 'accepted', reason: 'anna', orderedAt: null })
  })
  test('a line without a price does not leave the house', async () => {
    const { id } = await w.call('practice.saveOffer', offer({ lines: [{ ...payroll, fee: null }] }))
    await expect(w.call('practice.sendOffer', { id, channel: 'post' })).rejects.toThrow('Pauschale fehlt')
    expect(await w.call('practice.removeOffer', { id })).toBe(true)
  })
  test('a colleague sees only the offers of the own clients', async () => {
    expect((await clerk.call('practice.offers')).some((o: { clientId: number | null }) => o.clientId === client.id)).toBe(false)
    const id = w.db.value<number>('SELECT id FROM offers WHERE clientId = ?', [client.id])
    await expect(clerk.call('practice.offer', { id })).rejects.toThrow('gibt es nicht')
    expect((await clerk.fetch(`practice/offers/${id}/file`)).status).toBe(404)
  })
})

describe('engagement papers', () => {
  const papers = (extra: object) => w.call('practice.createPapers', { clientId: client.id, beginn: '01.03.2026', services: 'Buchführung', limit: null, ...extra })
  test('general terms limit the liability only when the insurance covers four times the minimum', async () => {
    await expect(papers({ keys: ['auftragsbedingungen'] })).rejects.toThrow('Versicherung')
    await expect(clerk.call('practice.saveLiability', { form: 'single', insured: 100_000_000, terms: 100_000_000 })).rejects.toThrow('Kanzleileitung')
    await expect(w.call('practice.saveLiability', { form: 'single', insured: 20_000_000, terms: 100_000_000 })).rejects.toThrow('250.000')
    await expect(w.call('practice.saveLiability', { form: 'partners', insured: 100_000_000, terms: 100_000_000 })).rejects.toThrow('2.000.000')
    await w.call('practice.saveLiability', { form: 'single', insured: 100_000_000, terms: 100_000_000 })
    const { ids } = await papers({ keys: ['auftragsbedingungen'] })
    expect((await w.call('practice.postItem', { id: ids[0] })).body).toContain('1.000.000,00 €')
  })
  test('an agreement for one case never goes below the minimum cover', async () => {
    await expect(papers({ keys: ['haftung'] })).rejects.toThrow('Höchstbetrag')
    await expect(papers({ keys: ['haftung'], limit: 24_999_999 })).rejects.toThrow('250.000')
    const { ids } = await papers({ keys: ['haftung'], limit: 25_000_000 })
    const letter = await w.call('practice.postItem', { id: ids[0] })
    expect(letter.missing).toEqual([])
    expect(letter.body).toContain('250.000,00 €')
  })
  test('sent papers are filed and the client confirms in the portal', async () => {
    const { ids } = await papers({ keys: ['mandatsvereinbarung'] })
    await w.call('practice.issueLetters', { ids, channel: 'post' })
    const paper = (await w.call('practice.clientFile', { clientId: client.id })).papers[0]
    expect(paper).toMatchObject({ kind: 'engagement', status: 'sent' })
    await w.call('practice.askForPaper', { id: paper.id })
    const ask = w.db.value<number>('SELECT id FROM approvals WHERE ref = ?', [`paper:${paper.id}`])!
    await anna.call('portal.answerApproval', { clientId: client.id, id: ask, decision: 'approved', password: 'sehr-geheim-1' })
    expect((await w.call('practice.clientFile', { clientId: client.id })).papers[0]).toMatchObject({ status: 'signed', signedAt: today() })
  })
  test('an answer to another client\'s request changes nothing', async () => {
    const other = testClient(w.db, { name: 'Beta GmbH' })
    const { id } = await w.call('practice.saveOffer', offer({ clientId: client.id }))
    await w.call('practice.sendOffer', { id, channel: 'post' })
    requestApproval(w.db, { clientId: other.id, ref: `offer:${id}`, title: 'Falsch', area: 'stammdaten' })
    const bob = await person(w, { email: 'bob@test.example', clients: [{ clientId: other.id, perms: { stammdaten: 'read' } }] })
    await bob.call('portal.answerApproval', { clientId: other.id, id: w.db.value<number>('SELECT MAX(id) FROM approvals')!, decision: 'approved', password: 'sehr-geheim-1' })
    expect((await w.call('practice.offer', { id })).status).toBe('sent')
  })
})
