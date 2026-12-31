import { beforeEach, describe, expect, test } from 'bun:test'
import { isVatId } from '../../src/core/checks.ts'
import { addDays } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { createClient } from '../../src/server/modules/clients/index.ts'
import { camtStatement, type DemoLine } from '../../src/server/modules/bank/demoStatement.ts'
import { firmAccount } from '../../src/server/modules/bank/firmRules.ts'
import { getClient } from '../../src/server/access.ts'
import { createSession } from '../../src/server/modules/system/auth.ts'
import type { Reading } from '../../src/server/modules/documents/read/types.ts'
import { applyReading } from '../../src/server/modules/documents/reader.ts'
import type { Doc } from '../../src/server/modules/documents/store.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { forgetChart } from '../../src/server/modules/ledger/chart.ts'
import { savePartner } from '../../src/server/modules/ledger/service.ts'
import { currentClient, type World, world } from '../helpers.ts'

const [own, second, third, supplier] = ['DE02120300000000202051', 'DE02500105170137075030', 'DE02100500000054540402', 'DE02700100800030876808']
const vatId = 'DE136695976'
let w: World
let a: Client
let b: Client
let c: Client
const call = <T = any>(client: Client, name: string, input: Record<string, unknown> = {}) => w.call<T>(`bank.${name}`, { clientId: client.id, ...input })
const asUser = async (userId: number, client: Client, name: string, input: Record<string, unknown> = {}) => {
  const response = await w.fetch(`bank.${name}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `ok_session=${createSession(w.db, userId)}` }, body: JSON.stringify({ clientId: client.id, ...input }) })
  const body = (await response.json()) as any
  if (!response.ok) throw new Error(body.error)
  return body
}
const firms = new Map<number, string>()
let number = 0
const lines = async (client: Client, list: Partial<DemoLine>[]) => {
  const date = addDays('2026-05-04', number)
  const form = new FormData()
  form.append('file', new File([camtStatement({ iban: firms.get(client.id)!, owner: client.name, number: ++number, from: date, to: date, opening: 0, lines: list.map((l) => ({ date, amount: -11_900, ...l })) })], `${number}.xml`))
  await w.fetch(`bank/${client.id}/import`, { method: 'POST', body: form })
  const { rows } = await call(client, 'transactions', { accountId: w.db.value('SELECT id FROM bankAccounts WHERE clientId = ?', [client.id]), from: '2026-01-01', to: '2026-12-31', state: 'open' })
  return rows
}
const rule = { iban: supplier, vatId: null, text: null, direction: 'out', account: '4920', taxKey: '9', bookingText: null, groupId: null }

beforeEach(async () => {
  w = await world()
  a = currentClient(w.db, { name: 'Alpha Bau GmbH' })
  const make = (nr: number, name: string, chart: 'skr03' | 'skr04') => getClient(w.db, createClient(w.db, { number: nr, name, legalForm: 'gmbh', chart, profitMethod: 'bilanz', vatMethod: 'soll', vatPeriod: 'month', state: 'BW', country: 'DE', fiscalYearStart: '2026-01-01' } as never))
  b = make(501, 'Beta Handel GmbH', 'skr03')
  c = make(502, 'Gamma Design GmbH', 'skr04')
  for (const [client, iban, account] of [[a, own, '1200'], [b, second, '1200'], [c, third, '1800']] as const) {
    firms.set(client.id, iban)
    await call(client, 'saveAccount', { kind: 'giro', name: 'Giro', account, iban })
  }
})

describe('Regeln der Kanzlei', () => {
  test('Gelernt bei einem, geteilt für alle mit demselben Kontenrahmen; SKR04 bekommt sie nicht', async () => {
    const [row] = await lines(a, [{ name: 'Hallnet GmbH', iban: supplier, text: 'Kd 4711 Alpha Bau' }])
    await call(a, 'book', { items: [{ id: row.id, lines: [{ amount: -11_900, contra: '4920', taxKey: '9' }] }] })
    expect((await lines(b, [{ name: 'Hallnet GmbH', iban: supplier, text: 'Kd 99' }]))[0].proposal?.lines[0]?.contra).not.toBe('4920')

    await call(a, 'saveFirmRule', rule)
    const [other] = await call(b, 'transactions', { accountId: 2, from: '2026-01-01', to: '2026-12-31', state: 'open' }).then((r) => r.rows)
    expect(other.proposal).toMatchObject({ kind: 'rule', confidence: 0.9, reason: 'Regel der Kanzlei', lines: [{ amount: -11_900, contra: '4920', taxKey: '9', text: 'Hallnet GmbH Kd 99' }] })
    expect((await lines(c, [{ name: 'Hallnet GmbH', iban: supplier, text: 'Kd 5' }]))[0].proposal?.reason).not.toBe('Regel der Kanzlei')
    expect(await call(c, 'firmRules')).toEqual([])
    // What Alpha wrote or how often it booked is nowhere to be seen at Beta.
    expect(JSON.stringify(await call(b, 'firmRules'))).not.toMatch(/Alpha|4711|hits/)
  })

  test('Die eigene Regel des Mandanten geht vor, auch die gelernte', async () => {
    await call(a, 'saveFirmRule', rule)
    const [row] = await lines(b, [{ name: 'Hallnet GmbH', iban: supplier, text: 'x' }])
    await call(b, 'book', { items: [{ id: row.id, lines: [{ amount: -11_900, contra: '4930', taxKey: '9' }] }] })
    expect((await lines(b, [{ name: 'Hallnet GmbH', iban: supplier, text: 'y' }]))[0].proposal).toMatchObject({ lines: [{ contra: '4930' }], reason: 'Einmal so gebucht' })
  })

  test('Nur für eine Gruppe von Mandanten; ein Text allein ist noch nicht sicher', async () => {
    const group = w.db.insert('clientGroups', { name: 'Fuhrpark', createdAt: '2026-01-01' })
    for (const clientId of [b.id, c.id]) w.db.insert('clientGroupMembers', { groupId: group, clientId })
    expect(await call(a, 'firmRuleGroups')).toEqual([{ id: group, name: 'Fuhrpark' }])
    await expect(call(a, 'saveFirmRule', { ...rule, groupId: 99 })).rejects.toThrow('Gruppe')
    await call(a, 'saveFirmRule', { ...rule, iban: null, text: 'Autohof Kupfertal', account: '4530', groupId: group })
    expect((await lines(b, [{ name: 'AUTOHOF KUPFERTAL', text: 'Kartenzahlung' }]))[0].proposal).toMatchObject({ lines: [{ contra: '4530' }], confidence: 0.8, reason: 'Regel der Kanzlei' })
    expect((await lines(a, [{ name: 'AUTOHOF KUPFERTAL', text: 'Kartenzahlung' }]))[0].proposal?.reason).not.toBe('Regel der Kanzlei')
    // Gamma is in the group, but works with SKR04.
    expect([await call(a, 'firmRules'), await call(c, 'firmRules')]).toEqual([[], []])
    expect(await call(b, 'firmRules')).toMatchObject([{ text: 'Autohof Kupfertal', account: '4530', group: 'Fuhrpark' }])
    // Without its group nobody has the rule, not everybody.
    w.db.run('DELETE FROM clientGroups WHERE id = ?', [group])
    expect(await call(b, 'firmRules')).toEqual([])
  })

  test('Was nur ein Mandant hat, lässt sich nicht teilen', async () => {
    savePartner(w.db, a, { kind: 'supplier', name: 'Hallnet GmbH', account: '70001', iban: supplier, vatId })
    for (const [over, text] of [[{ account: '70001' }, 'Kreditor'], [{ account: '1200' }, 'Bankkonto'], [{ iban: null }, 'IBAN'], [{ iban: null, text: 'ab' }, 'mindestens'], [{ iban: own }, 'eigenes Konto'], [{ iban: null, text: 'Miete Alpha Bau GmbH' }, 'Name eines Mandanten'], [{ vatId: 'DE123' }, 'USt-IdNr']] as const)
      await expect(call(a, 'saveFirmRule', { ...rule, ...over })).rejects.toThrow(text)
    w.db.insert('accountOverrides', { clientId: a.id, nr: '4929', name: 'Telefon Alpha', basedOn: '4920', props: '{}' })
    forgetChart(w.db, a.id)
    await expect(call(a, 'saveFirmRule', { ...rule, account: '4929' })).rejects.toThrow('nur bei diesem Mandanten')
    // The dialog knows what the master data say about the IBAN.
    expect(await call(a, 'firmRuleDraft', { iban: supplier })).toEqual({ vatId, iban: supplier })
  })

  test('Belege: die USt-IdNr. des Lieferanten führt zum selben Konto', async () => {
    expect(isVatId(vatId)).toBe(true)
    await call(a, 'saveFirmRule', { ...rule, iban: null, vatId })
    expect(firmAccount(w.db, b, { vatId: 'DE 136 695 976', iban: null })).toBe('4920')
    // An invoice of a supplier Beta never had: 119,00 with 19 % VAT.
    const id = saveDocument(w.db, { clientId: b.id, name: 'r.pdf', mime: 'application/pdf', bytes: new Uint8Array([1]), kind: 'invoice_in', data: { autoKind: true } })
    const fields = Object.fromEntries(Object.entries({ partner: 'Hallnet GmbH', number: 'H-1', date: '2026-05-04', gross: 11_900, currency: 'EUR', country: 'DE', vatId }).map(([k, value]) => [k, { value, sure: 1, from: 'text' }]))
    applyReading(w.db, w.db.one<Doc>('SELECT * FROM documents WHERE id = ?', [id])!, { source: 'text', kind: 'invoice_in', credit: false, partnerId: null, lines: [], skonto: null, paid: null, messages: [], pages: 1, taxes: [{ category: 'S', rate: 19, net: 10_000, tax: 1_900 }], fields } as unknown as Reading, 'Hallnet GmbH')
    const { proposal } = await w.call<any>('documents.propose', { clientId: b.id, id })
    expect(proposal.lines).toMatchObject([{ account: '4920', amount: 11_900, taxKey: '9', reason: 'Regel der Kanzlei' }])
    expect([firmAccount(w.db, c, { vatId, iban: null }), firmAccount(w.db, b, { vatId: 'DE811128135', iban: null })]).toEqual([null, null])
  })

  test('Teilen, ändern und löschen kann nur, wer zur Kanzlei gehört', async () => {
    const person = (kind: string, siteId: number | null, name: string) => {
      const id = w.db.insert('users', { name, email: `${name}@test.example`, kind, role: kind, allClients: kind === 'staff' ? 1 : 0, perms: JSON.stringify({ bank: 'commit', rewe: 'commit' }), siteId, createdAt: '2026-01-01', passwordHash: 'x' })
      if (kind === 'client') w.db.insert('clientAccess', { userId: id, clientId: b.id, perms: JSON.stringify({ bank: 'write', rewe: 'write' }) })
      return id
    }
    const { id } = await call(a, 'saveFirmRule', rule)
    const guest = person('client', null, 'gast')
    await expect(asUser(guest, b, 'saveFirmRule', rule)).rejects.toThrow('Kanzlei')
    await expect(asUser(guest, b, 'removeFirmRule', { id })).rejects.toThrow('Kanzlei')
    expect(await asUser(guest, b, 'firmRules')).toEqual([])

    // A site shares with its own clients and leaves the rules of the whole firm alone.
    const [hall, ulm] = ['Hall', 'Ulm'].map((name) => w.db.insert('sites', { name, createdAt: '2026-01-01' })) as [number, number]
    w.db.run('UPDATE clients SET siteId = CASE id WHEN ? THEN ? ELSE ? END', [a.id, hall, ulm])
    const anke = person('staff', hall, 'anke')
    await expect(asUser(anke, a, 'removeFirmRule', { id })).rejects.toThrow('ganze Kanzlei')
    await asUser(anke, a, 'saveFirmRule', { ...rule, iban: null, text: 'Hallnet' })
    expect([(await call(a, 'firmRules')).length, (await call(b, 'firmRules')).length]).toEqual([2, 1])
    expect(await call(a, 'removeFirmRule', { id })).toBe(true)
    expect((await call(b, 'firmRules')).length).toBe(0)
  })

  /** Staff with rights client by client. */
  const staff = (name: string, access: [Client, string][]) => {
    const id = w.db.insert('users', { name, email: `${name}@test.example`, kind: 'staff', role: 'staff', allClients: 0, perms: '{}', createdAt: '2026-01-01', passwordHash: 'x' })
    for (const [client, bank] of access) w.db.insert('clientAccess', { userId: id, clientId: client.id, perms: JSON.stringify({ bank }) })
    return id
  }
  const groupOf = (name: string, ...members: Client[]) => {
    const id = w.db.insert('clientGroups', { name, createdAt: '2026-01-01' })
    for (const m of members) w.db.insert('clientGroupMembers', { groupId: id, clientId: m.id })
    return id
  }

  test('Wer bei einem Mandanten nicht arbeiten darf, macht, ändert und löscht dort auch keine Regel', async () => {
    const carl = staff('carl', [[a, 'write'], [b, 'none']])
    const reader = staff('rita', [[a, 'write'], [b, 'read']])
    const { id } = await call(a, 'saveFirmRule', { ...rule, iban: null, text: 'Hallnet', account: '4930' })
    const theirs = groupOf('Beta und Töchter', a, b)
    const mine = groupOf('Nur Alpha', a)
    for (const user of [carl, reader]) {
      await expect(asUser(user, a, 'saveFirmRule', { ...rule, id, account: '4650' })).rejects.toThrow('auch für Mandanten')
      await expect(asUser(user, a, 'saveFirmRule', rule)).rejects.toThrow('auch für Mandanten')
      await expect(asUser(user, a, 'removeFirmRule', { id })).rejects.toThrow('auch für Mandanten')
      await expect(asUser(user, a, 'saveFirmRule', { ...rule, groupId: theirs })).rejects.toThrow('Gruppe')
      expect(await asUser(user, a, 'firmRuleGroups')).toEqual([{ id: mine, name: 'Nur Alpha' }])
    }
    expect(await call(b, 'firmRules')).toMatchObject([{ id, account: '4930' }])
    // For clients of his own he may.
    const own = await asUser(carl, a, 'saveFirmRule', { ...rule, groupId: mine })
    await call(a, 'saveFirmRule', { ...rule, text: 'Tankstelle', groupId: theirs })
    expect((await asUser(carl, a, 'firmRules')).map((r: any) => [r.mayChange, r.groupId !== null, r.group])).toEqual([[false, false, null], [true, true, 'Nur Alpha'], [false, true, null]])
    // Moving it to everybody would reach the others too.
    await expect(asUser(carl, a, 'saveFirmRule', { ...rule, id: own.id, groupId: null })).rejects.toThrow('auch für Mandanten')
    await asUser(carl, a, 'removeFirmRule', { id: own.id })
  })
  test('Wer heute alle Mandanten einzeln hat, bekommt morgen neue dazu, für die er kein Recht hat', async () => {
    const dora = staff('dora', [[a, 'write'], [b, 'write'], [c, 'write']])
    await expect(asUser(dora, a, 'saveFirmRule', rule)).rejects.toThrow('auch für Mandanten')
    await asUser(dora, a, 'saveFirmRule', { ...rule, groupId: groupOf('Handel', a, b) })
  })

  test('Kein Name eines Mandanten und keine Kundennummer in einer Regel für alle', async () => {
    const texts = ['Alpha Bau Kd 4711', 'ALPHA-BAU', 'alphabau', 'Miete Beta Handel', 'Kd 4711', 'Vertrag 20260815']
    for (const text of texts) await expect(call(a, 'saveFirmRule', { ...rule, iban: null, text })).rejects.toThrow(/Name eines Mandanten|Kundennummer/)
    for (const bookingText of ['Alpha Bau, Baustelle Meier', 'Kd 4711']) await expect(call(a, 'saveFirmRule', { ...rule, bookingText })).rejects.toThrow(/Name eines Mandanten|Kundennummer/)
    for (const text of ['Baumarkt Nord', 'Handel24', 'Shell 247']) await call(a, 'saveFirmRule', { ...rule, iban: null, text })
    expect(JSON.stringify(await call(b, 'firmRules'))).not.toMatch(/created/)
  })

  test('Der eigene Lieferant des Mandanten geht vor: der Kreditor, nicht gleich der Aufwand', async () => {
    await call(a, 'saveFirmRule', rule)
    savePartner(w.db, b, { kind: 'supplier', name: 'Hallnet GmbH', account: '70001', iban: supplier })
    expect((await lines(b, [{ name: 'Hallnet GmbH', iban: supplier, text: 'Kd 1' }]))[0].proposal).toMatchObject({ kind: 'account', lines: [{ contra: '70001' }], confidence: 0.55 })
  })

  test('Steuerschlüssel muss es geben; ein Konto, das beim Mandanten etwas anderes heißt, zählt nicht', async () => {
    await expect(call(a, 'saveFirmRule', { ...rule, taxKey: 'zz' })).rejects.toThrow('Steuerschlüssel')
    await call(a, 'saveFirmRule', { ...rule, iban: null, text: 'Hallnet', vatId, account: '4650' })
    w.db.insert('accountOverrides', { clientId: b.id, nr: '4650', name: 'Eigene Bedeutung bei Beta', basedOn: null, props: JSON.stringify({ kind: 'expense' }) })
    forgetChart(w.db, b.id)
    expect((await call(b, 'firmRules'))[0].accountName).toBeNull()
    expect((await lines(b, [{ name: 'Hallnet GmbH', text: 'x' }]))[0].proposal?.reason).not.toBe('Regel der Kanzlei')
    expect(firmAccount(w.db, b, { vatId, iban: null })).toBeNull()
  })
})
