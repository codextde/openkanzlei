import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { readWaiting } from '../../src/server/modules/documents/reader.ts'
import { testClient, type World, world } from '../helpers.ts'
import { paper, send } from './paper.ts'
import { person } from './person.ts'
import { rules } from './rules.ts'

/** What the people of the client may do with a document, by the depth the firm has set. */
let w: World
let c: Client
let user: ReturnType<typeof person>
let id = 0
let number = 0
const firm = <T = any>(name: string, input: object = {}) => w.call<T>(`documents.${name}`, { clientId: c.id, ...input })
const outside = (name: string, input: object = {}) => user.call(`documents.${name}`, { clientId: c.id, ...input })
const depth = (value: 'upload' | 'data' | 'proposal') => firm('saveClientWork', { depth: value })
const fresh = async () => {
  const nr = `R-${++number}`
  const bytes = await paper({ from: 'Papierhaus Winter GmbH', number: nr, date: '03.12.2026', items: [['Kopierpapier A4', '100,00 €']], sums: [['Nettobetrag', '100,00 €'], ['zzgl. 19 % USt', '19,00 €'], ['Gesamtbetrag', '119,00 €']] })
  const { body } = await send(w, c.id, [{ name: `${nr}.pdf`, bytes }], {}, user.cookie)
  await readWaiting(w.db)
  return body.taken[0]!.id
}
beforeAll(async () => {
  w = await world()
  c = testClient(w.db)
  user = person(w, 'client', [[c.id, { belege: 'write' }]])
  id = await fresh()
})

test('at first the client only hands in', async () => {
  expect(await outside('clientWork')).toMatchObject({ depth: 'upload' })
  await expect(outside('save', { id, amount: 12_000 })).rejects.toThrow('übernimmt Ihre Kanzlei')
  await expect(outside('clientProposal', { id })).rejects.toThrow('übernimmt Ihre Kanzlei')
  await expect(outside('saveClientWork', { depth: 'proposal' })).rejects.toThrow('nur Ihre Kanzlei')
  expect(await outside('counts')).toMatchObject({ toCheck: 0 })
})

describe('basic data', () => {
  beforeAll(() => depth('data'))
  test('what waits for the client is counted for the client, not for the firm, until it is handed over', async () => {
    const one = await fresh()
    expect(await outside('counts')).toMatchObject({ toCheck: 2 })
    expect(await firm('counts')).toMatchObject({ toCheck: 0 })
    await outside('handOver', { ids: [one] })
    expect(await outside('counts')).toMatchObject({ toCheck: 1 })
  })
  test('type, partner, number, date, amount and payment can be corrected, and the firm sees what was changed', async () => {
    await outside('save', { id, amount: 12_900, partnerName: 'Papierhaus Winter GmbH', payment: { state: 'transfer', date: '2026-12-05' } })
    const doc = await firm('get', { id })
    expect(doc).toMatchObject({ amount: 12_900, status: 'new', payment: { state: 'transfer', date: '2026-12-05', by: 'client' } })
    expect(doc.reading.fields.gross).toMatchObject({ value: 12_900, from: 'client', before: 11_900 })
    // The name is the one that was read: nothing to look at.
    expect(doc.reading.fields.partner.before).toBeUndefined()
    const { proposal, payment } = await firm('propose', { id })
    expect(proposal.light).toBe('yellow')
    expect(proposal.hints.join(' ')).toContain('Vom Mandanten geändert: Betrag (gelesen 119,00 €)')
    expect(payment.why).toBe('Laut Mandant am 05.12.2026 überwiesen.')
  })
  test('back to what was read takes the hint away', async () => {
    await outside('save', { id, amount: 11_900 })
    expect((await firm('propose', { id })).proposal.hints.join(' ')).not.toContain('geändert')
  })
  test('nothing but the basic data', async () => {
    for (const change of [{ internal: false }, { folder: 'x' }, { taxes: [] }, { iban: 'DE02120300000000202051' }, { partnerId: 1 }, { tags: ['x'] }]) await expect(outside('save', { id, ...change }), JSON.stringify(change)).rejects.toThrow('übernimmt Ihre Kanzlei')
    await expect(outside('save', { id, kind: 'contract' })).rejects.toThrow('Rechnung oder Quittung')
    await expect(outside('clientProposal', { id })).rejects.toThrow('übernimmt Ihre Kanzlei')
  })
  test('handing over is noted, and the list shows what is still open', async () => {
    const open = async () => (await outside('list')).rows.find((r: any) => r.id === id).clientDone
    expect(await open()).toBeNull()
    await outside('handOver', { ids: [id] })
    expect(await open()).toStartWith('20')
  })
  test('once the firm worked on it the client only reads', async () => {
    await firm('save', { id, number: 'R-1a' })
    await expect(outside('save', { id, amount: 100 })).rejects.toThrow('bearbeitet schon Ihre Kanzlei')
  })
  test('without the right to write there is nothing to correct', async () => {
    const reader = person(w, 'client', [[c.id, { belege: 'read' }]])
    await expect(reader.call('documents.save', { clientId: c.id, id, amount: 1 })).rejects.toThrow('fehlt das Recht')
  })
})

describe('basic data and proposal', () => {
  beforeAll(async () => {
    await depth('proposal')
    id = await fresh()
  })
  test('the client sees the proposal in words, without the books', async () => {
    const p = await outside('clientProposal', { id })
    expect(p.lines).toHaveLength(1)
    expect(p.lines[0]).toMatchObject({ account: '4930', name: 'Bürobedarf', amount: 11_900, tax: '19 % Umsatzsteuer' })
    expect(p.choices.map((a: any) => a.nr)).toContain('4250')
    expect(p.choices.every((a: any) => !['1200', '1576', '1600'].includes(a.nr))).toBe(true)
    await expect(outside('propose', { id })).rejects.toThrow('nur Ihre Kanzlei')
  })
  test('another account reaches the proposal of the firm, with the tax that belongs to it', async () => {
    await expect(outside('checkProposal', { id, accounts: ['1200'], note: null })).rejects.toThrow('steht nicht zur Auswahl')
    await outside('checkProposal', { id, accounts: ['4250'], note: 'War für die Putzaktion' })
    const { proposal } = await firm('propose', { id })
    expect(proposal.lines[0]).toMatchObject({ account: '4250', reason: 'Vorschlag des Mandanten', known: false })
    expect(rules(c, w.db, proposal.lines[0])).toBe('VST19')
    expect(proposal.hints.join(' ')).toContain('Mandant schlägt ein anderes Konto vor: „War für die Putzaktion“')
    expect((await outside('clientProposal', { id })).checked).toMatchObject({ accounts: ['4250'], note: 'War für die Putzaktion' })
  })
  test('agreeing changes nothing but is noted', async () => {
    await outside('checkProposal', { id, accounts: ['4930'], note: null })
    const { proposal } = await firm('propose', { id })
    expect(proposal.lines[0].account).toBe('4930')
    expect(proposal.hints.join(' ')).not.toContain('Mandant')
    expect((await firm('get', { id })).suggestion).toMatchObject({ by: user.id })
  })
})
