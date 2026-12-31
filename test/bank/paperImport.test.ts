import { beforeEach, describe, expect, test } from 'bun:test'
import { zipSync } from 'fflate'
import type { Client } from '../../src/server/module.ts'
import { camtStatement } from '../../src/server/modules/bank/demoStatement.ts'
import { storeFile } from '../../src/server/modules/bank/importer.ts'
import { look } from '../../src/server/modules/bank/look.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { currentClient, type World, world } from '../helpers.ts'
import { carried, columns, own, type PaperBooking, type PaperData, paperPdf, signed } from './paperSamples.ts'

let w: World
let client: Client
let accountId: number
const call = <T = any>(name: string, input: Record<string, unknown> = {}) => w.call<T>(`bank.${name}`, { clientId: client.id, ...input })
const send = async (path: string, files: { name: string; body: Uint8Array | string }[], fields: Record<string, string> = {}, clientId = client.id) => {
  const form = new FormData()
  for (const f of files) form.append('file', new File([f.body as BlobPart], f.name))
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  return (await (await w.fetch(`bank/${clientId}/${path}`, { method: 'POST', body: form })).json()) as any
}
const upload = async (name: string, body: Uint8Array | string, fields?: Record<string, string>) => (await send('import', [{ name, body }], fields))[0]
const stored = async () => (await call('transactions', { accountId, state: 'all', from: '2026-01-01', to: '2026-12-31', limit: 500 })).rows.map((t: any) => [t.date, t.amount, t.name, t.iban]).sort()
const gaps = async () => (await call('statements', { accountId })).flatMap((s: any) => s.gap ?? [])

const customer = 'DE02120300000000202051'
const bookings: PaperBooking[] = [
  { date: '2026-03-02', amount: 119_000, type: 'SEPA-Gutschrift', name: 'Musterbau Nordlicht GmbH', text: ['RE-2026-0815'] },
  { date: '2026-03-02', amount: -5_000, type: 'Kartenzahlung', name: 'Tankstelle Beispiel', text: ['Beleg 17'] },
  { date: '2026-03-02', amount: -5_000, type: 'Kartenzahlung', name: 'Baumarkt Muster', text: ['Beleg 18'] },
  { date: '2026-03-16', amount: -150_000, type: 'SEPA-Lastschrift', name: 'Muster Immobilien KG', text: ['Miete März'] },
  { date: '2026-03-31', amount: -1_290, type: 'Entgeltabschluss' },
]
const march: PaperData = { number: 3, from: '2026-03-01', to: '2026-03-31', opening: 80_000, bookings }
/** The same month as the files of its days, with what only the bank knows. */
const days = [...Map.groupBy(bookings, (b) => b.date)].map(([day, list], i, all) => ({
  name: `${day}.xml`,
  body: camtStatement({ iban: own, owner: 'Test GmbH', number: 41 + i, from: day, to: day, opening: 80_000 + all.slice(0, i).flatMap(([, l]) => l).reduce((n, b) => n + b.amount, 0), lines: list.map((b) => ({ date: day, amount: b.amount, name: b.name, text: b.text?.join(' ') ?? b.type, iban: b.amount > 0 ? customer : undefined })) }),
}))

beforeEach(async () => {
  w = await world()
  client = currentClient(w.db, { name: 'Test GmbH' })
  accountId = (await call('saveAccount', { kind: 'giro', name: 'Girokonto', account: '1200', iban: own })).id
})

describe('Kontoauszug als PDF', () => {
  test('Geht die Summe auf, kommen die Umsätze ohne Frage; die PDF-Datei liegt bei den Belegen', async () => {
    const pdf = await paperPdf(signed(march))
    expect((await upload('maerz.pdf', pdf)).statements[0]).toMatchObject({ added: 5, duplicates: 0, number: '3', from: '2026-03-01', to: '2026-03-31', problems: [] })
    expect(w.db.one('SELECT mime, kind, status, folder, title FROM documents WHERE id = (SELECT documentId FROM bankStatements)')).toEqual({ mime: 'application/pdf', kind: 'bank', status: 'filed', folder: 'Kontoauszüge', title: 'Kontoauszug Girokonto Nr. 3 vom 31.03.2026' })
    expect((await upload('noch einmal.pdf', pdf)).error).toContain('schon eingelesen')
    // The bank makes the file anew for every download.
    expect((await upload('neu.pdf', await paperPdf([...signed(march), { text: 'Zweitschrift' }]))).statements[0]).toMatchObject({ added: 0, duplicates: 5 })
    const [open] = (await call('transactions', { accountId, state: 'open', from: '2026-03-16', to: '2026-03-16' })).rows
    expect(open.proposal).toMatchObject({ kind: 'hint', reason: expect.stringContaining('Miete') })
  })

  for (const first of ['PDF', 'CAMT'] as const)
    test(`Derselbe Monat als PDF und als CAMT, zuerst ${first}: kein Umsatz doppelt`, async () => {
      const pdf = async () => (await upload('maerz.pdf', await paperPdf(columns(march)))).statements[0]
      const camt = async () => (await send('import', days)).flatMap((r: any) => r.statements)
      if (first === 'PDF') {
        expect(await pdf()).toMatchObject({ added: 5 })
        expect((await camt()).map((s: any) => [s.added, s.duplicates, s.problems])).toEqual([[0, 3, []], [0, 1, []], [0, 1, []]])
      } else {
        expect((await camt()).map((s: any) => s.added)).toEqual([3, 1, 1])
        expect(await pdf()).toMatchObject({ added: 0, duplicates: 5, problems: [] })
      }
      expect(await stored()).toEqual(bookings.map((b) => [b.date, b.amount, b.name ?? null, b.amount > 0 ? customer : null]).sort())
      expect(await gaps()).toEqual([])
      // April goes on from both.
      expect((await upload('april.xml', camtStatement({ iban: own, owner: 'Test GmbH', number: 44, from: '2026-04-01', to: '2026-04-01', opening: 37_710, lines: [{ date: '2026-04-01', amount: 100 }] }))).statements[0]).toMatchObject({ added: 1, problems: [] })
      expect(await gaps()).toEqual([])
    })

  test('Von zwei gleichen Beträgen an einem Tag fehlt genau der, den die Datei nicht hatte', async () => {
    await upload('teil.xml', camtStatement({ iban: own, owner: 'Test GmbH', number: 41, from: '2026-03-02', to: '2026-03-02', opening: 199_000, lines: [{ date: '2026-03-02', amount: -5_000, name: 'Baumarkt Muster', text: 'Beleg 18' }] }))
    expect((await upload('maerz.pdf', await paperPdf(carried(march)))).statements[0]).toMatchObject({ added: 4, duplicates: 1 })
    expect((await stored()).filter((r: any) => r[1] === -5_000).map((r: any) => r[2])).toEqual(['Baumarkt Muster', 'Tankstelle Beispiel'])
  })

  test('Ein gebuchter Umsatz bleibt, wie er war, wenn die Datei der Bank mehr weiß', async () => {
    await upload('maerz.pdf', await paperPdf(signed(march)))
    const [t] = (await call('transactions', { accountId, state: 'open', from: '2026-03-16', to: '2026-03-16' })).rows
    await call('book', { items: [{ id: t.id, lines: [{ amount: t.amount, contra: '4210' }] }] })
    await send('import', days.map((d) => ({ ...d, body: d.body.replaceAll('Muster Immobilien KG', 'Anderer Name') })))
    expect((await stored()).map((r: any) => r[2])).toContain('Muster Immobilien KG')
    expect(await stored()).toHaveLength(5)
  })

  test('Geht sie nicht auf, wird nichts gespeichert, bis jemand die Zeile berichtigt', async () => {
    const pdf = await paperPdf(signed(march).map((c) => JSON.parse(JSON.stringify(c).replaceAll('-1.500,00', '-1.560,00'))))
    const question = await upload('maerz.pdf', pdf)
    expect(question).toMatchObject({ state: 'paper', accountIds: [accountId], papers: [{ problem: expect.stringContaining('Der Unterschied ist 60,00.') }] })
    expect(w.db.value('SELECT COUNT(*) FROM bankStatements')).toBe(0)
    const statement = question.papers[0].statement
    const answer = (s: any) => send('import', [{ name: 'maerz.pdf', body: pdf }], { accountId: String(accountId), paper: JSON.stringify({ sha: question.sha, statements: [s] }) })
    expect((await answer(statement)).error).toContain('der Auszug nennt 377,10')
    const lines = statement.lines.map((l: any) => (l.amount === -156_000 ? { ...l, amount: -150_000 } : l))
    expect((await answer({ ...statement, lines }))[0].statements[0]).toMatchObject({ added: 5, problems: [] })
    expect((await stored()).map((r: any) => r[1])).toContain(-150_000)
    const [log] = w.db.all<{ data: string }>("SELECT data FROM auditLog WHERE action = 'import' AND entity = 'bankStatement'")
    expect(JSON.parse(log!.data)).toEqual({ file: 'maerz.pdf', statements: 1, changes: '16.03.2026, -1.560,00, Muster Immobilien KG: Betrag -1.500,00 statt -1.560,00' })
  })

  test('Ohne IBAN wird nach dem Konto gefragt, eine fremde IBAN ist ein neues Konto', async () => {
    const bare = await paperPdf(signed(march).map((c) => JSON.parse(JSON.stringify(c).replace(/Girokonto {2}IBAN [^"]*/, 'Girokonto'))))
    // Also when an account was open while the file came in.
    for (const fields of [undefined, { accountId: String(accountId) }]) {
      const question = await upload('ohne.pdf', bare, fields)
      expect(question).toMatchObject({ state: 'paper', accountIds: [accountId], papers: [{ problem: null, unclear: ['Der Auszug nennt kein Konto.'] }] })
      if (fields) expect((await upload('ohne.pdf', bare, { paper: JSON.stringify({ sha: question.sha, statements: [question.papers[0].statement], accountIds: question.accountIds }) })).statements[0]).toMatchObject({ added: 5, accountId })
    }
    const other = await paperPdf(signed(march).map((c) => JSON.parse(JSON.stringify(c).replace(/IBAN DE89[\d ]*/, 'IBAN DE02 1203 0000 0000 2020 51 '))))
    expect(await upload('fremd.pdf', other)).toMatchObject({ state: 'account', iban: customer })
  })

  test('Der Auszug gehört zu einem anderen Konto als dem gewählten: gefragt, dann beim richtigen gespeichert', async () => {
    const second = (await call('saveAccount', { kind: 'giro', name: 'Zweitkonto', account: '1210', iban: customer })).id
    const pdf = await paperPdf(signed(march))
    const question = await upload('maerz.pdf', pdf, { accountId: String(second) })
    expect(question).toMatchObject({ state: 'paper', accountIds: [accountId], papers: [{ unclear: [expect.stringContaining('Gewählt ist Zweitkonto')] }] })
    const answer = (accountIds: number[]) => upload('maerz.pdf', pdf, { paper: JSON.stringify({ sha: question.sha, statements: [question.papers[0].statement], accountIds }) })
    expect((await answer([second])).error).toContain('nicht zu Zweitkonto')
    expect((await answer([accountId])).statements[0]).toMatchObject({ added: 5, accountId })
  })

  test('Zwei Konten in einer Datei und Dollar im Kopf: jeder Auszug kommt auf sein Konto', async () => {
    const second = (await call('saveAccount', { kind: 'giro', name: 'Zweitkonto', account: '1210', iban: customer })).id
    const dollars = (await call('saveAccount', { kind: 'giro', name: 'Dollarkonto', account: '1220', iban: own, currency: 'USD' })).id
    const page = (iban: string, extra: string, amount: string) => signed({ ...march, number: 5, opening: 0, bookings: [{ date: '2026-03-02', amount: 200_000, type: 'Gutschrift', name: 'Kunde' }] }).map((c) => JSON.parse(JSON.stringify(c).replace(/IBAN DE89[\d ]*/, `IBAN ${iban}  ${extra} `).replace('Betrag in EUR', amount)))
    const done = await upload('alle.pdf', await paperPdf(page(own, '', 'Betrag in EUR'), page(customer, '', 'Betrag in EUR'), page(own, 'Kontowährung: USD', 'Betrag')))
    expect(done.statements.map((s: any) => [s.accountId, s.added])).toEqual([[accountId, 1], [second, 1], [dollars, 1]])
  })

  test('Was kein Auszug ist, sagt es; eine Datei beim Beleg wird nicht noch einmal abgelegt', async () => {
    expect((await upload('brief.pdf', await paperPdf([{ text: 'Sehr geehrte Damen und Herren, anbei unser Angebot über 1.190,00 EUR vom 02.03.2026.' }]))).error).toContain('kein Kontoauszug')
    expect((await upload('kaputt.pdf', '%PDF-1.7 kaputt')).error).toContain('beschädigt')
    const pdf = await paperPdf(signed(march))
    const id = saveDocument(w.db, { clientId: client.id, name: 'post.pdf', mime: 'application/pdf', bytes: pdf, kind: 'bank' })
    await upload('maerz.pdf', pdf)
    expect(w.db.value('SELECT documentId FROM bankStatements')).toBe(id)
    expect(w.db.value('SELECT COUNT(*) FROM documents WHERE clientId = ?', [client.id])).toBe(1)
  })

  test('Im Archiv werden klare Auszüge gelesen, unklare nur abgelegt', async () => {
    const wrong = await paperPdf(signed({ ...march, number: 4 }).map((c) => JSON.parse(JSON.stringify(c).replaceAll('-1.500,00', '-1.560,00'))))
    const zip = zipSync({ '2026/maerz.pdf': await paperPdf(signed(march)), '2026/unklar.pdf': wrong, '2026/tag.xml': new TextEncoder().encode(days[0]!.body) })
    expect(await send('archive', [{ name: 'archiv.zip', body: zip }])).toMatchObject({ accounts: [{ iban: own, statements: 2, lines: 8 }], documents: 1 })
    expect(await send('archive', [{ name: 'archiv.zip', body: zip }], { plan: JSON.stringify({ from: '2026-03-10', create: [] }) })).toMatchObject({ accounts: [{ lines: 5 }], documents: 1, problems: [] })
    expect(await stored()).toHaveLength(5)
    expect(w.db.value('SELECT COUNT(*) FROM documents WHERE clientId = ? AND mime = ?', [client.id, 'application/pdf'])).toBe(2)
  })

  const one = (over: Partial<PaperBooking>[], opening = 100_000, number = 3): PaperData => ({ number, from: '2026-03-01', to: '2026-03-31', opening, bookings: over.map((b) => ({ date: '2026-03-31', amount: -5_000, type: 'Kartenzahlung', ...b })) })
  const rows = async () => (await call('transactions', { accountId, state: 'all', from: '2026-01-01', to: '2026-12-31' })).rows.map((t: any) => [t.date, t.amount, `${t.name ?? ''} ${t.text}`.trim()]).sort()
  const csv = (...list: [string, string, string, string][]) => ['Buchungstag;Verwendungszweck;Zahlungspflichtiger;Betrag', ...list.map((l) => l.join(';')), ''].join('\n')
  const mapping = JSON.stringify({ date: 'Buchungstag', amount: 'Betrag', text: ['Verwendungszweck'], name: 'Zahlungspflichtiger', decimal: ',' })

  // Printed in the evening; what the shop sent later that day stands in the file of April only.
  test('Gleicher Tag und Betrag, anderer Text: das Programm fragt und überschreibt nichts', async () => {
    await upload('maerz.pdf', await paperPdf(signed(one([{ name: 'Tankstelle Beispiel' }]))))
    const before = await rows()
    const file = csv(['31.03.2026', 'Reifen Rechnung 99', 'Autohaus Muster', '-50,00'], ['01.04.2026', 'Miete', 'Vermieter', '-100,00'])
    const fields = { accountId: String(accountId), mapping }
    const question = await upload('april.csv', file, fields)
    expect(question).toMatchObject({ state: 'twins', twins: [{ at: '0:0', line: { date: '2026-03-31', amount: -5_000, name: 'Autohaus Muster' }, stored: { date: '2026-03-31', amount: -5_000, name: 'Tankstelle Beispiel' } }] })
    expect(await rows()).toEqual(before)
    const answer = (same: Record<string, boolean>) => upload('april.csv', file, { ...fields, twins: JSON.stringify({ sha: question.sha, same }) })
    expect((await answer({})).state).toBe('twins')
    expect((await answer({ '0:0': false })).statements[0]).toMatchObject({ added: 2, duplicates: 0, problems: [] })
    expect(await rows()).toHaveLength(3)
    expect(await rows()).toContainEqual(before[0])
  })
  test('Sagt der Mensch, es ist derselbe, kommt er nicht dazu, und der Text bleibt', async () => {
    await upload('maerz.pdf', await paperPdf(signed(one([{ name: 'Tankstelle Beispiel' }]))))
    const before = await rows()
    const file = csv(['31.03.2026', '', '', '-50,00'])
    const question = await upload('april.csv', file, { accountId: String(accountId), mapping })
    expect(question.state).toBe('twins')
    expect((await upload('april.csv', file, { accountId: String(accountId), mapping, twins: JSON.stringify({ sha: question.sha, same: { '0:0': true } }) })).statements[0]).toMatchObject({ added: 0, duplicates: 1 })
    expect(await rows()).toEqual(before)
  })
  test('Andere Rechnungsnummer beim selben Kunden ist ein anderer Umsatz, dieselbe derselbe', async () => {
    await upload('maerz.pdf', await paperPdf(signed(one([{ amount: 5_000, type: 'Gutschrift', name: 'Musterbau GmbH', text: ['Rechnung 4711'] }]))))
    expect((await upload('b.csv', csv(['31.03.2026', 'Rechnung 4712', 'Musterbau GmbH', '50,00']), { accountId: String(accountId), mapping })).state).toBe('twins')
    expect((await upload('a.csv', csv(['31.03.2026', 'Rechnung 4711', 'Musterbau GmbH', '50,00']), { accountId: String(accountId), mapping })).statements[0]).toMatchObject({ added: 0, duplicates: 1 })
  })
  test('Das Papier nach der Datei: auch dann entscheidet der Text', async () => {
    await upload('a.csv', csv(['31.03.2026', 'Reifen Rechnung 99', 'Autohaus Muster', '-50,00']), { accountId: String(accountId), mapping })
    const pdf = await paperPdf(signed(one([{ name: 'Tankstelle Beispiel' }])))
    const question = await upload('maerz.pdf', pdf)
    expect(question).toMatchObject({ state: 'twins', twins: [{ line: { name: 'Tankstelle Beispiel' }, stored: { name: 'Autohaus Muster' } }] })
    expect((await upload('maerz.pdf', pdf, { twins: JSON.stringify({ sha: question.sha, same: { '0:0': false } }) })).statements[0]).toMatchObject({ added: 1 })
  })
  test('Der Abruf bei der Bank kann niemanden fragen: der Umsatz kommt dazu, und es steht da', async () => {
    const paper = one([{ name: 'Tankstelle Beispiel' }])
    await upload('maerz.pdf', await paperPdf(signed(paper)))
    // Without balances nothing else says that it is another one.
    const body = camtStatement({ iban: own, owner: 'Test GmbH', number: 9, from: '2026-03-31', to: '2026-03-31', opening: 500, lines: [{ date: '2026-03-31', amount: -5_000, name: 'Autohaus Muster', text: 'Reifen' }] })
    const [file] = [...look({ files: [{ name: 'c.xml', bytes: new TextEncoder().encode(body) }], tables: null })]
    expect(storeFile(w.db, client, file!, { source: 'ebics' })).toMatchObject({ state: 'done', statements: [{ added: 1, unsure: 1, problems: expect.arrayContaining([expect.stringContaining('Autohaus Muster')]) }] })
  })

  // The bank books by the 16th what the paper dates to the 13th.
  for (const number of [3, 41]) for (const first of ['PDF', 'CAMT'] as const)
    test(`Derselbe Auszug mit einem Tag Unterschied, CAMT mit Nummer ${number}, zuerst ${first}: nichts doppelt`, async () => {
      const paper = one([{ date: '2026-03-13', name: 'Tankstelle Beispiel' }, { date: '2026-03-20', amount: -10_000, type: 'Überweisung', name: 'Vermieter Muster', text: ['Miete'] }])
      const camt = camtStatement({ iban: own, owner: 'Test GmbH', number, from: '2026-03-01', to: '2026-03-31', opening: 100_000, lines: [{ date: '2026-03-16', amount: -5_000, name: 'Tankstelle Beispiel', text: 'Kartenzahlung' }, { date: '2026-03-20', amount: -10_000, name: 'Vermieter Muster', text: 'Miete' }] })
      const [a, b] = [['m.pdf', await paperPdf(signed(paper))], ['m.xml', camt]] as [string, Uint8Array | string][]
      const order = first === 'PDF' ? [a!, b!] : [b!, a!]
      expect((await upload(...order[0]!)).statements[0]).toMatchObject({ added: 2 })
      expect((await upload(...order[1]!)).statements[0]).toMatchObject({ added: 0, duplicates: 2, problems: [] })
      expect([await rows().then((r) => r.length), await gaps()]).toEqual([2, []])
    })
  test('Derselbe Auszug, aber ein Betrag ist anders aufgeteilt: gefragt, nicht doppelt', async () => {
    await upload('m.pdf', await paperPdf(signed(one([{ date: '2026-03-13', name: 'Sammler Beispiel', amount: -15_000 }]))))
    const camt = camtStatement({ iban: own, owner: 'Test GmbH', number: 41, from: '2026-03-01', to: '2026-03-31', opening: 100_000, lines: [{ date: '2026-03-13', amount: -5_000, name: 'Eins', text: 'x' }, { date: '2026-03-13', amount: -10_000, name: 'Zwei', text: 'y' }] })
    expect(await upload('m.xml', camt)).toMatchObject({ state: 'twins', twins: [{ at: '0:0', stored: null }, { at: '0:1', stored: null }] })
  })

  test('Was die Datei mehr weiß, kommt dazu und steht im Ergebnis; was das Papier sagt, bleibt', async () => {
    await upload('maerz.pdf', await paperPdf(signed(one([{ amount: 5_000, type: 'Überweisung', name: 'Kunde Meier', text: ['Rechnung 4711'] }]))))
    const [[, , text]] = await rows()
    const body = camtStatement({ iban: own, owner: 'Test GmbH', number: 90, from: '2026-03-31', to: '2026-03-31', opening: 100_000, lines: [{ date: '2026-03-31', amount: 5_000, name: 'Kunde Meier', iban: customer, endToEndId: 'E-1' }] })
    expect((await upload('tag.xml', body)).statements[0]).toMatchObject({ added: 0, duplicates: 1, completed: 1 })
    const [row] = (await call('transactions', { accountId, state: 'all', from: '2026-01-01', to: '2026-12-31' })).rows
    expect(row).toMatchObject({ iban: customer, endToEndId: 'E-1', text: expect.stringContaining('4711') })
    expect(text).toContain('Rechnung 4711')
  })

  test('Im Archiv wird auch nicht gefragt, sondern dazugeschrieben und genannt', async () => {
    await upload('maerz.pdf', await paperPdf(signed(one([{ name: 'Tankstelle Beispiel' }]))))
    const tag = camtStatement({ iban: own, owner: 'Test GmbH', number: 9, from: '2026-03-31', to: '2026-03-31', opening: 500, lines: [{ date: '2026-03-31', amount: -5_000, name: 'Autohaus Muster', text: 'Reifen' }] })
    const done = await send('archive', [{ name: 'a.zip', body: zipSync({ 'tag.xml': new TextEncoder().encode(tag) }) }], { plan: JSON.stringify({ from: '2026-01-01', create: [] }) })
    expect(done).toMatchObject({ accounts: [{ lines: 1 }], problems: expect.arrayContaining([{ file: 'tag.xml', error: expect.stringContaining('Autohaus Muster') }]) })
  })
})
