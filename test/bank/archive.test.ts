import { beforeEach, describe, expect, test } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import type { Client } from '../../src/server/module.ts'
import { nameDate, nameAccount } from '../../src/core/bank/archive.ts'
import { camtStatement, type DemoLine } from '../../src/server/modules/bank/demoStatement.ts'
import { ledgerBalance } from '../../src/server/modules/bank/accounts.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { currentClient, type World, world } from '../helpers.ts'

const one = 'DE89370400440532013000'
const two = 'DE02120300000000202051'
const old = 'DE02500105170137075030'

test('Tag und Konto aus dem Namen einer Datei', () => {
  const days = { 'Kontoauszug_1234567890_Nr_003_vom_31.03.2024.pdf': '2024-03-31', '2024-03-31_Auszug.pdf': '2024-03-31', 'Auszug 20240331.pdf': '2024-03-31', '2024_03_Kontoauszug.pdf': '2024-03-31', 'Kontoauszug 02-2024.pdf': '2024-02-29', 'Auszug.pdf': null, 'Vertrag 99999999.pdf': null }
  for (const [name, day] of Object.entries(days)) expect(nameDate(name), name).toBe(day)
  const accounts = [{ id: 1, iban: one }, { id: 2, iban: two }]
  expect(nameAccount(`Auszug DE89 3704 0044 0532 0130 00.pdf`, accounts)?.id).toBe(1)
  expect(nameAccount('532013000_2024_Nr.003.pdf', accounts)?.id).toBe(1)
  expect(nameAccount('Konto 202051 Auszug.pdf', accounts)?.id).toBe(2)
  expect(nameAccount('Auszug 2024.pdf', accounts)).toBeNull()
})

describe('Archiv alter Auszüge', () => {
  let w: World
  let client: Client
  const call = <T = any>(name: string, input: Record<string, unknown> = {}) => w.call<T>(`bank.${name}`, { clientId: client.id, ...input })
  const send = async (files: Record<string, Uint8Array>, plan?: unknown, cookie?: string) => {
    const form = new FormData()
    form.append('file', new File([zipSync(files) as BlobPart], 'archiv.zip'))
    if (plan) form.append('plan', JSON.stringify(plan))
    const response = await w.fetch(`bank/${client.id}/archive`, { method: 'POST', body: form, ...(cookie !== undefined && { headers: { cookie } }) })
    return { status: response.status, body: (await response.json()) as any }
  }
  const xml = (iban: string, number: number, opening: number, lines: DemoLine[]) => strToU8(camtStatement({ iban, owner: 'Test GmbH', number, from: lines[0]!.date, to: lines.at(-1)!.date, opening, lines }))
  const files = () => ({
    '2025/Giro/01.xml': xml(one, 1, 100_000, [{ date: '2025-11-03', amount: 5_000, text: 'A' }, { date: '2025-11-28', amount: -1_000, text: 'B' }]),
    '2025/Giro/02.xml': xml(one, 2, 104_000, [{ date: '2025-12-15', amount: 2_000, text: 'C' }, { date: '2026-01-05', amount: 700, text: 'D' }]),
    'Spar/01.sta': strToU8(':20:X\n:25:12030000/0000202051\n:28C:7\n:60F:C250601EUR10,00\n:61:2506150615C5,00NTRFNONREF\n:86:Zinsen\n:62F:C250615EUR15,00\n-'),
    'Alt/x.xml': xml(old, 9, 0, [{ date: '2024-02-01', amount: 1, text: 'zu' }]),
    'pdf/532013000_Nr_011_vom_30.11.2025.pdf': strToU8('%PDF-1.4 a'),
    'pdf/Sonstiges.pdf': strToU8('%PDF-1.4 b'),
    'kaputt.xml': strToU8('<Document><Falsch/></Document>'),
    'liste.csv': strToU8('Datum;Name;Betrag\n01.01.2025;A;1,00\n'),
    'readme.docx': strToU8('x'),
  })
  const plan = { from: '2026-01-01', create: [{ iban: one, currency: 'EUR', name: 'Girokonto', account: '1200', kind: 'giro' }, { iban: two, currency: 'EUR', name: 'Sparkonto', account: '1210', kind: 'savings' }] }

  beforeEach(async () => {
    w = await world()
    client = currentClient(w.db, { name: 'Test GmbH' })
  })

  test('Übersicht: Konten, Zeitraum, Zahl der Umsätze; gespeichert wird noch nichts', async () => {
    const { body } = await send(files())
    expect(body.accounts).toMatchObject([
      { iban: one, currency: 'EUR', knownId: null, statements: 2, lines: 4, from: '2025-11-03', to: '2026-01-05' },
      { iban: two, statements: 1, lines: 1, bankName: 'Deutsche Kreditbank Berlin' },
      { iban: old, statements: 1, lines: 1 },
    ])
    expect(new Set(body.accounts.map((a: any) => a.suggestion)).size).toBe(3)
    expect(body.documents).toBe(2)
    expect(body.problems.map((p: any) => p.file)).toEqual(['kaputt.xml', 'liste.csv', 'readme.docx'])
    expect(w.db.value('SELECT COUNT(*) FROM bankAccounts')).toBe(0)
  })

  test('Einlesen: Konten anlegen, Altes nur ablegen, ab dem gewählten Tag zum Buchen', async () => {
    const { body } = await send(files(), plan)
    expect(body.accounts).toMatchObject([{ name: 'Girokonto', statements: 2, lines: 4, archived: 3 }, { name: 'Sparkonto', statements: 1, lines: 1, archived: 1 }])
    expect(body).toMatchObject({ documents: 2, skipped: 1 })
    const [giro, savings] = await call('accounts')
    expect([giro.open, savings.open]).toEqual([1, 0])
    const range = { from: '2024-01-01', to: '2026-12-31' }
    const list = await call('transactions', { accountId: giro.id, state: 'open', ...range })
    expect(list.counts).toMatchObject({ open: 1, archived: 3 })
    expect(list.rows).toMatchObject([{ date: '2026-01-05', amount: 700 }])
    expect((await call('transactions', { accountId: giro.id, state: 'archived', ...range })).rows).toHaveLength(3)
    // Evening before 1 January: 104.000 + 2.000.
    expect(giro).toMatchObject({ startDate: '2026-01-01', startBalance: 106_000, balance: 106_700 })
    expect(savings).toMatchObject({ startDate: '2025-06-16', startBalance: 1_500, balance: 1_500 })
    const docs = w.db.all("SELECT title, date, folder, kind FROM documents WHERE mime = 'application/pdf' ORDER BY id")
    expect(docs).toEqual([{ title: 'Kontoauszug Girokonto vom 30.11.2025', date: '2025-11-30', folder: 'Kontoauszüge', kind: 'bank' }, { title: 'Sonstiges', date: null, folder: 'Kontoauszüge', kind: 'bank' }])
    post(w.db, client.id, [{ date: '2026-01-01', amount: 106_000, side: 'S', account: '1200', contra: '0800' }])
    expect(ledgerBalance(w.db, client.id, '1200', '2026-12-31')).toBe(106_000)
    expect(await call('reconcile', { accountId: giro.id, until: '2026-12-31' })).toMatchObject({ bank: 106_700, difference: 700, open: { count: 1, amount: 700 } })
  })

  test('Noch einmal dasselbe Archiv: nichts doppelt', async () => {
    await send(files(), plan)
    const before = w.db.one('SELECT (SELECT COUNT(*) FROM bankTransactions) AS lines, (SELECT COUNT(*) FROM bankStatements) AS statements, (SELECT COUNT(*) FROM documents) AS documents')
    const { body } = await send(files(), { ...plan, create: [] })
    expect(body.accounts.map((a: any) => a.statements)).toEqual([])
    expect(body.documents).toBe(0)
    expect(w.db.one('SELECT (SELECT COUNT(*) FROM bankTransactions) AS lines, (SELECT COUNT(*) FROM bankStatements) AS statements, (SELECT COUNT(*) FROM documents) AS documents')).toEqual(before)
  })

  test('Ein Auszug lässt sich nachträglich zum Buchen anbieten und wieder ablegen', async () => {
    await send(files(), plan)
    const [giro] = await call('accounts')
    const first = (await call('statements', { accountId: giro.id })).find((s: any) => s.number === '1')
    expect(first.archived).toBe(1)
    await call('archiveStatement', { id: first.id, archived: false })
    expect((await call('accounts'))[0].open).toBe(3)
    await call('archiveStatement', { id: first.id, archived: true })
    expect((await call('accounts'))[0].open).toBe(1)
    client = currentClient(w.db, { name: 'Andere GmbH' })
    await expect(call('archiveStatement', { id: first.id, archived: false })).rejects.toThrow('gibt es nicht')
  })

  test('Der Abgleich bleibt erklärt: zurückgeholte Auszüge verschieben den Beginn, abgelegte stehen als eigener Grund da', async () => {
    await send(files(), plan)
    const [giro] = await call('accounts')
    const list = await call('statements', { accountId: giro.id })
    const [second, first] = [list.find((s: any) => s.number === '2'), list.find((s: any) => s.number === '1')]
    const state = () => call('reconcile', { accountId: giro.id, until: '2026-12-31' })
    await call('archiveStatement', { id: first.id, archived: false })
    // C stays in the archive, but its money is on the account.
    expect(await state()).toMatchObject({ startDate: '2025-11-03', bank: 106_700, difference: 106_700, start: 100_000, open: { count: 3, amount: 4_700 }, archived: { count: 1, amount: 2_000 }, shifted: 0 })
    await call('archiveStatement', { id: second.id, archived: true })
    expect(await state()).toMatchObject({ open: { count: 2, amount: 4_000 }, archived: { count: 2, amount: 2_700 }, shifted: 0 })
  })

  test('Ältere Auszüge für ein Konto, das schon läuft: der Abgleich beginnt beim ersten, der zu buchen ist', async () => {
    const account = (await call('saveAccount', { kind: 'giro', name: 'Giro', account: '1200', iban: one })).id
    const upload = async (body: Uint8Array) => {
      const form = new FormData()
      form.append('file', new File([body as BlobPart], 'a.xml'))
      return ((await (await w.fetch(`bank/${client.id}/import`, { method: 'POST', body: form })).json()) as any)[0]
    }
    expect((await upload(xml(one, 5, 200_000, [{ date: '2026-03-02', amount: 100, text: 'E' }]))).state).toBe('done')
    const state = () => call('reconcile', { accountId: account, until: '2026-12-31' })
    expect(await state()).toMatchObject({ startDate: '2026-03-02', start: 200_000, shifted: 0 })
    await send(files(), { from: '2026-01-01', create: [] })
    // 1.060,00 on the evening before, 7,00 to book; the jump to 2.000,00 is a missing statement.
    expect(await state()).toMatchObject({ startDate: '2026-01-01', start: 106_000, open: { count: 2, amount: 800 } })
    const february = strToU8([1, 2].map((n) => `:20:X\n:25:37040044/532013000\n:28C:${n + 1}\n:60F:C26020${n}EUR1067,00\n:62F:C26020${n}EUR1067,00\n-`).join('\n'))
    w.db.run('UPDATE bankAccounts SET startDate = NULL, startBalance = NULL WHERE id = ?', [account])
    expect((await upload(february)).statements).toHaveLength(2)
    expect((await state()).startDate).toBe('2026-02-01')
  })

  test('Falscher Plan und fehlende Rechte', async () => {
    expect((await send(files(), { from: 'gestern', create: [] })).status).toBe(400)
    expect((await send(files(), undefined, '')).status).toBe(401)
  })
})
