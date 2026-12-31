import { describe, expect, test } from 'bun:test'
import type { Content, TableCell } from 'pdfmake/interfaces'
import { type PaperStatement, readPaper } from '../../src/core/bank/paper/read.ts'
import { extract } from '../../src/server/modules/documents/read/extract.ts'
import { layout } from '../../src/server/modules/documents/read/layout.ts'
import { customer, landlord, own, paperPdf } from './paperSamples.ts'

/** A statement is taken without a question only when every part of it was understood. */
const other = customer
const accounts = [{ iban: own, currency: 'EUR' }]
type Accounts = { iban: string | null; currency: string }[]
const grouped = (iban: string) => iban.replace(/(.{4})(?=.)/g, '$1 ')
const right = (text: string): TableCell => ({ text, alignment: 'right', noWrap: true })
const table = (widths: (number | string)[], body: TableCell[][]): Content => ({ layout: 'noBorders', table: { widths, body } })
const read = async (parts: Content[][], known: { accounts?: Accounts } = { accounts }) => readPaper(layout((await extract(await paperPdf(...parts), 'application/pdf')).pages).rows, { today: '2026-12-31', ...known })
const asks = (p: PaperStatement) => p.problem !== null || p.unclear.length > 0 || p.doubts.some(Boolean)
const lines = (p: PaperStatement) => p.statement.lines.map((l) => [l.date, l.amount])
const said = (p: PaperStatement) => [p.problem, ...p.unclear, ...p.doubts].filter(Boolean).join('\n')

const head = (iban: string | null = own, extra = ''): Content[] => [{ text: 'Musterbank Nordwald', fontSize: 16 }, { text: `${iban ? `IBAN ${grouped(iban)}` : 'Girokonto'} ${extra}`, margin: [0, 6, 0, 10] }]
const month = 'Kontoauszug Nr. 3 vom 01.03.2026 bis 31.03.2026'
interface Form {
  iban?: string | null
  extra?: string
  title?: string
  /** The words above the amounts. */
  amount?: string
  open?: [string, string] | null
  close?: [string, string] | null
  foot?: string
}
/** Old balance, bookings, new balance below each other. */
const plain = (rows: [string, string, string][], { iban = own, extra = '', title = month, amount = 'Betrag EUR', open = ['Alter Kontostand', '1.000,00'], close = null, foot }: Form = {}): Content[] => [
  ...head(iban, extra), { text: title },
  table([62, '*', 90], [['Datum', 'Vorgang', right(amount)], ...(open ? [['', open[0], right(open[1])]] : []), ...rows.map(([d, t, a]) => [d, t, right(a)]), ...(close ? [['', close[0], right(close[1])]] : [])]),
  ...(foot ? [{ text: foot, margin: [0, 40, 0, 0] } as Content] : []),
]
const running = (rows: [string, string, string, string][], open?: string): Content[] => [
  ...head(), { text: 'Auszugsnummer 3   Zeitraum 01.03.2026 - 31.03.2026' },
  table([64, '*', 70, 70], [['Buchung', 'Verwendungszweck', right('Betrag (EUR)'), right('Saldo (EUR)')], ...(open ? [['', 'Alter Kontostand', '', right(open)]] : []), ...rows.map(([d, t, a, s]) => [d, t, right(a), right(s)])]),
]

test('Ein klarer Auszug kommt ohne Frage', async () => {
  const [s] = await read([plain([['02.03.2026', 'Gutschrift Musterbau', '+190,00'], ['05.03.2026', 'Miete', '-90,00']], { close: ['Neuer Kontostand', '1.100,00'] })])
  expect(said(s!)).toBe('')
  expect(lines(s!)).toEqual([['2026-03-02', 19_000], ['2026-03-05', -9_000]])
})

describe('Beträge', () => {
  const columns = (blank: string): Content[] => [...head(), { text: month }, table([62, '*', 90, 90], [
    ['Datum', 'Vorgang', right('Soll EUR'), right('Haben EUR')], ['', 'Alter Kontostand', '', right(`5${blank}200,00`)],
    ['02.03.2026', 'Gutschrift Musterbau', '', right(`1${blank}190,00`)], ['05.03.2026', 'Überweisung Lieferant', right(`1${blank}002${blank}380,00`), ''],
    ['', 'Neuer Kontostand', right(`995${blank}990,00`), '']])]
  for (const [name, blank] of [['Leerzeichen', ' '], ['geschütztes Leerzeichen', '\u00A0']] as const)
    test(`Tausender mit ${name}`, async () => {
      const [s] = await read([columns(blank)])
      expect(said(s!)).toBe('')
      expect(lines(s!)).toEqual([['2026-03-02', 119_000], ['2026-03-05', -100_238_000]])
      expect([s!.statement.opening, s!.statement.closing]).toEqual([520_000, -99_599_000])
    })
  test('Steht vor dem Betrag noch eine Ziffer mit Abstand, wird gefragt', async () => {
    const [s] = await read([plain([['02.03.2026', 'Gutschrift', '+1   190,00']], { close: ['Neuer Kontostand', '1.190,00'] })])
    expect(said(s!)).toContain('Ziffer')
  })
  test('Eine Buchung ohne lesbaren Betrag wird genannt', async () => {
    const [s] = await read([plain([['02.03.2026', 'Gutschrift', '+190,00'], ['03.03.2026', 'Lastschrift Strom', '12O,5O'], ['05.03.2026', 'Miete', '-90,00']], { close: ['Neuer Kontostand', '1.100,00'] })])
    expect(said(s!)).toContain('Lastschrift Strom')
  })
  test('Ist der alte Bestand nicht lesbar, wird nicht der erste Umsatz dafür genommen', async () => {
    const [p] = await read([plain([['02.03.2026', 'Miete', '-300,00'], ['05.03.2026', 'Kunde', '+500,00']], { open: ['', 'Alter Kontostand0,00'], close: ['Neuer Kontostand', '200,00'] })])
    expect(lines(p!)).toEqual([['2026-03-02', -30_000], ['2026-03-05', 50_000]])
    expect(asks(p!)).toBeTrue()
  })
  test('Ein Betrag außerhalb der Tabelle wird genannt, Limit und Zinssatz nicht', async () => {
    const rows: [string, string, string][] = [['02.03.2026', 'Gutschrift', '+190,00']]
    const known = 'Eingeräumte Kontoüberziehung 5.000,00 EUR. Sollzins 9,90 % ab 01.04.2026.'
    expect(said((await read([plain(rows, { close: ['Neuer Kontostand', '1.190,00'], foot: known })]))[0]!)).toBe('')
    expect(said((await read([plain(rows, { close: ['Neuer Kontostand', '1.190,00'], foot: 'Zahlung an Lieferant -5.000,00' })]))[0]!)).toContain('Lieferant -5.000,00')
  })
})

describe('Jahr', () => {
  const december = (foot: string) => plain([['04.12.', 'Gutschrift A', '100,00 H'], ['18.12.', 'Lastschrift B', '50,00 S']], { title: 'Kontoauszug 1/2025', open: ['alter Kontostand vom 29.11.2024', '1.000,00 H'], close: ['neuer Kontostand vom 31.12.2024', '1.050,00 H'], foot })
  for (const foot of ['Kreditlinie befristet bis 30.12.2025 gemäß Vertrag', 'Zweitschrift vom 05.12.2026 um 08:12 Uhr'])
    test(`Kleingedrucktes ändert es nicht: ${foot}`, async () => {
      const [s] = await read([december(foot)])
      expect(lines(s!)).toEqual([['2024-12-04', 10_000], ['2024-12-18', -5_000]])
      expect(said(s!)).toBe('')
    })
  for (const title of ['Kontoauszug 1/2025', 'Kontoauszug vom 31.12.2024 bis 30.09.2025'])
    test(`Neun Monate ohne Jahr am Tag, ${title}`, async () => {
      const [s] = await read([plain([['15.01.', 'Miete', '100,00 H'], ['15.04.', 'Miete', '100,00 H'], ['15.09.', 'Miete', '100,00 H']], { title, open: ['Kontostand am 31.12.2024', '10.000,00 H'], close: ['Kontostand am 30.09.2025', '10.300,00 H'] })])
      expect(s!.statement.lines.map((l) => l.date)).toEqual(['2025-01-15', '2025-04-15', '2025-09-15'])
      expect(said(s!)).toBe('')
    })
  test('Nur der alte Bestand hat ein Datum', async () => {
    const [s] = await read([plain([['02.01.', 'Miete', '100,00 H'], ['20.01.', 'Miete', '100,00 H']], { title: 'Kontoauszug', open: ['Alter Kontostand vom 31.12.2025', '10.000,00 H'], close: ['Neuer Kontostand', '10.200,00 H'] })])
    expect(s!.statement).toMatchObject({ from: '2025-12-31', lines: [{ date: '2026-01-02' }, { date: '2026-01-20' }] })
    expect(said(s!)).toBe('')
  })
  test('Ein Tag außerhalb der Bestände und ein Auszug ohne Jahr fragen', async () => {
    const outside = await read([plain([['02.11.', 'Miete', '100,00 H'], ['20.12.', 'Miete', '100,00 H']], { title: 'Kontoauszug', open: ['Alter Kontostand vom 29.11.2024', '10.000,00 H'], close: ['Neuer Kontostand vom 31.12.2024', '10.200,00 H'] })])
    expect(outside[0]!.doubts).toEqual([expect.stringContaining('nicht zwischen 29.11.2024 und 31.12.2024'), null])
    const none = await read([plain([['02.11.', 'Miete', '100,00 H']], { title: 'Kontoauszug Zweitschrift vom 05.12.2026', open: ['Alter Kontostand', '10.000,00 H'], close: ['Neuer Kontostand', '10.100,00 H'] })])
    expect(none[0]!.doubts).toEqual(['Das Jahr steht nicht im Auszug.'])
  })
  test('Zeitraum und Tage der Bestände widersprechen sich', async () => {
    const [s] = await read([plain([['04.12.', 'Gutschrift', '100,00 H']], { title: 'Zinsen vom 01.01.2025 bis 31.12.2025. Kontoauszug 1/2025', open: ['alter Kontostand vom 29.11.2024', '1.000,00 H'], close: ['neuer Kontostand vom 31.12.2024', '1.100,00 H'] })])
    expect(lines(s!)).toEqual([['2024-12-04', 10_000]])
    expect(said(s!)).toContain('Zeitraum')
  })
})

describe('Vorzeichen', () => {
  const letters = (open: [string, string], close: [string, string], rows: [string, string, string, string][], gap = 60): Content[] => [...head(), { text: month }, table([62, '*', 90, gap], [
    ['Datum', 'Vorgang', right('Betrag EUR'), right('S/H')], ['', 'Alter Kontostand', right(open[0]), right(open[1])], ...rows.map(([d, t, a, s]) => [d, t, right(a), right(s)]), ['', 'Neuer Kontostand', right(close[0]), right(close[1])]])]
  test('S und H in einer eigenen Spalte', async () => {
    const [s] = await read([letters(['1.000,00', 'S'], ['700,00', 'S'], [['05.03.2026', 'Zahlung Musterbau', '300,00', 'H']])])
    expect([s!.statement.opening, s!.statement.closing, ...lines(s!)[0]!]).toEqual([-100_000, -70_000, '2026-03-05', 30_000])
    expect(said(s!)).toBe('')
    const [both] = await read([letters(['1.000,00', 'H'], ['1.000,00', 'H'], [['05.03.2026', 'Zahlung Kunde Meier', '500,00', 'H'], ['06.03.2026', 'Erstattung Reisekosten Huber', '500,00', 'S']])])
    expect(lines(both!)).toEqual([['2026-03-05', 50_000], ['2026-03-06', -50_000]])
    expect(said(both!)).toBe('')
  })
  test('Ohne jedes Zeichen geht die Summe in beiden Richtungen auf', async () => {
    const [one] = await read([letters(['1.000,00', ''], ['700,00', ''], [['05.03.2026', 'Zahlung Musterbau', '300,00', '']])])
    expect(one!.doubts).toEqual([expect.stringContaining('Vorzeichen')])
    const [two] = await read([letters(['1.000,00', ''], ['1.000,00', ''], [['05.03.2026', 'Zahlung Kunde Meier', '500,00', ''], ['06.03.2026', 'Erstattung Reisekosten Huber', '500,00', '']])])
    expect(two!.doubts).toEqual([expect.stringContaining('Vorzeichen'), expect.stringContaining('Vorzeichen')])
  })
  test('Ein einziger Umsatz ohne Zeichen neben dem Saldo', async () => {
    const [s] = await read([running([['05.03.2026', 'Echtzeitüberweisung Musterbau GmbH', '1.190,00', '5.190,00']])])
    expect(s!.doubts).toEqual([expect.stringContaining('kein')])
  })
  test('Vor der ersten Zeile nennt der Auszug keinen Bestand: sie wird gefragt, die anderen beweist der Saldo', async () => {
    const [s] = await read([running([['05.03.2026', 'Überweisung A', '-9.999,00', '5.190,00'], ['06.03.2026', 'Überweisung B', '-90,00', '5.100,00']])])
    expect(s!.doubts).toEqual([expect.stringContaining('keinen Bestand'), null])
  })
  test('Der Saldo dahinter sagt das Vorzeichen, wo keines steht', async () => {
    const [s] = await read([running([['05.03.2026', 'Zahlung A', '1.190,00', '5.190,00'], ['06.03.2026', 'Zahlung B', '90,00', '5.100,00']], '4.000,00')])
    expect(lines(s!)).toEqual([['2026-03-05', 119_000], ['2026-03-06', -9_000]])
    expect([said(s!), s!.statement.closing]).toEqual(['', 510_000])
  })
})

describe('Bestände', () => {
  test('Überträge, die nicht passen, auch wenn die Summe aufgeht', async () => {
    const [s] = await read([
      plain([['02.03.2026', 'Gutschrift A', '+110,00']], { close: ['Übertrag', '1.100,00'] }),
      [table([62, '*', 90], [['Datum', 'Vorgang', right('Betrag EUR')], ['', 'Übertrag', right('1.100,00')], ['05.03.2026', 'Gutschrift B', right('+190,00')], ['', 'Neuer Kontostand', right('1.300,00')]])],
    ])
    expect(s!.doubts.every(Boolean)).toBeTrue()
    expect(said(s!)).toContain('1.100,00')
  })
  test('Der Saldo hinter dem Umsatz widerspricht, die Summe geht auf', async () => {
    const page = running([['02.03.2026', 'Gutschrift A', '+110,00', '1.100,00'], ['05.03.2026', 'Gutschrift B', '+190,00', '1.300,00']], '1.000,00')
    expect((await read([page]))[0]!.doubts.every(Boolean)).toBeTrue()
  })
  test('Ein Umsatz unter dem letzten Bestand wird genannt', async () => {
    const [s] = await read([plain([['05.03.2026', 'Gutschrift A', '50,00+'], ['', 'Kontostand am 31.03.2026', '150,00+'], ['02.04.2026', 'Lastschrift B', '70,00-']], { title: 'Kontoauszug 3/2026', open: ['Kontostand am 28.02.2026', '100,00+'] })])
    expect(said(s!)).toContain('Lastschrift B')
  })
})

describe('Konto', () => {
  const two: Accounts = [{ iban: other, currency: 'EUR' }, { iban: own, currency: 'EUR' }]
  const one = { open: ['Alter Kontostand', '0,00'], close: ['Neuer Kontostand', '1.000,00'] } satisfies Form
  const row: [string, string, string][] = [['02.03.2026', 'Gutschrift Kunde', '+1.000,00']]
  test('Ein anderes eigenes Konto im Kleingedruckten zählt nicht', async () => {
    const [s] = await read([plain(row, { ...one, foot: `Entgelte buchen wir von Ihrem Konto ${grouped(other)} ab.` })], { accounts: two })
    expect([s!.statement.iban, said(s!)]).toEqual([own, ''])
  })
  test('Zwei Konten über der Tabelle, keines oder nur eins darunter: gefragt', async () => {
    for (const s of [
      plain(row, { ...one, extra: `Verrechnungskonto ${grouped(other)}` }),
      plain(row, { ...one, iban: null }),
      plain(row, { ...one, iban: null, foot: `Entgelte buchen wir von Ihrem Konto ${grouped(other)} ab.` }),
    ]) {
      const [p] = await read([s], { accounts: two })
      expect([p!.statement.iban, /Kont/.test(said(p!))]).toEqual([null, true])
    }
  })
  test('Zwei Konten in einer Datei sind zwei Auszüge, auch wenn die Bestände aneinander passen', async () => {
    const swept = await read([
      plain([['02.03.2026', 'Gutschrift Kunde', '+1.000,00'], ['02.03.2026', 'Umbuchung', '-1.000,00']], { open: ['Alter Kontostand', '0,00'], close: ['Neuer Kontostand', '0,00'] }),
      plain([['05.03.2026', 'Gutschrift Treugeber', '+700,00']], { iban: other, open: ['Alter Kontostand', '0,00'], close: ['Neuer Kontostand', '700,00'] }),
    ], { accounts: two })
    expect(swept.map((p) => [p.statement.iban, p.statement.lines.length, said(p)])).toEqual([[own, 2, ''], [other, 1, '']])
    const named = await read(([[own, 'Kunde A', '500,00 H', '0,00', '500,00 H'], [other, 'Kunde B', '20,00 H', '500,00 H', '520,00 H']] as const).map(([iban, text, amount, a, b]) =>
      plain([['05.03.2026', text, amount]], { iban, title: 'Kontoauszug 3/2026', open: ['Kontostand am 28.02.2026', a], close: ['Kontostand am 31.03.2026', b] })), { accounts: two })
    expect(named.map((p) => [p.statement.iban, p.statement.lines.length, p.statement.closing, said(p)])).toEqual([[own, 1, 50_000, ''], [other, 1, 52_000, '']])
  })
  test('Zwei Konten ohne Bestände, nur mit Saldo: die Zeilen bleiben beim richtigen Konto', async () => {
    const b = running([['06.03.2026', 'Kunde B', '+20,00', '520,00']]).map((c) => JSON.parse(JSON.stringify(c).replace(grouped(own), grouped(other))) as Content)
    const list = await read([running([['05.03.2026', 'Kunde A', '+500,00', '500,00']]), b], { accounts: two })
    expect(list.map((p) => [p.statement.iban, p.statement.lines.length])).toEqual([[own, 1], [other, 1]])
  })
})

describe('Währung', () => {
  const page = (extra: string, amount = 'Betrag') => plain([['02.03.2026', 'Gutschrift Customer Inc.', '+1.000,00']], { extra, amount, open: ['Alter Kontostand', '0,00'], close: ['Neuer Kontostand', '1.000,00'] })
  test('Sie steht oft nur im Kopf', async () => {
    for (const list of [[{ iban: own, currency: 'EUR' }, { iban: own, currency: 'USD' }], accounts]) {
      const [s] = await read([page('  Kontowährung: USD')], { accounts: list })
      expect([s!.statement.currency, said(s!)]).toEqual(['USD', ''])
    }
  })
  test('Keine oder zwei: gefragt, und bei zwei Konten mit einer IBAN entscheidet der Mensch', async () => {
    const [none] = await read([page('')])
    expect([none!.statement.currency, said(none!)]).toEqual(['EUR', expect.stringContaining('Währung')])
    const [open] = await read([page('')], { accounts: [{ iban: own, currency: 'EUR' }, { iban: own, currency: 'USD' }] })
    expect([open!.statement.iban, open!.statement.currency]).toEqual([null, ''])
    expect(asks(open!)).toBeTrue()
    expect(said((await read([page('  Kontowährung: USD', 'Betrag EUR')]))[0]!)).toContain('EUR und USD')
  })
})

// A single amount is proved by the sum; two of them could make up for each other.
for (const [name, poor, expected] of [['einen', 0.95, [null, null, 'Der Tag ist schlecht lesbar.']], ['zwei', 0.3, ['Der Betrag ist schlecht lesbar.', 'Der Betrag ist schlecht lesbar.', 'Der Tag ist schlecht lesbar.']]] as const) test(`Im Scan fragt ein schlecht lesbarer Tag immer, bei Beträgen beweist die Summe nur ${name === 'einen' ? 'einen' : 'einen und nicht zwei'}`, () => {
  const items: { text: string; x: number; y: number; w: number; h: number; sure: number }[] = []
  const put = (y: number, x: number, text: string, sure = 0.95) => items.push({ text, x: x < 0 ? -x - text.length * 5 : x, y, w: text.length * 5, h: 9, sure })
  put(40, 40, `IBAN ${grouped(own)}`), put(60, 40, month), put(80, 40, 'Datum'), put(80, 120, 'Vorgang'), put(80, -500, 'Betrag EUR')
  put(100, 120, 'Alter Kontostand'), put(100, -500, '1.000,00')
  put(120, 40, '02.03.2026'), put(120, 120, 'Kunde'), put(120, -500, '+100,00', poor)
  put(140, 40, '05.03.2026'), put(140, 120, 'Miete'), put(140, -500, '-50,00', 0.2)
  put(160, 40, '29.03.2026', 0.6), put(160, 120, 'Strom'), put(160, -500, '-20,00')
  put(180, 120, 'Neuer Kontostand'), put(180, -500, '1.030,00')
  const [s] = readPaper(layout([{ width: 595, height: 842, items }]).rows, { today: '2026-12-31', accounts })
  expect(s!.problem).toBeNull()
  expect(s!.doubts).toEqual([...expected])
})

test('Ein drittes Konto, das hier niemand kennt, zwischen den Seiten', async () => {
  const pages = [plain([['02.03.2026', 'A', '+100,00']], { close: ['Übertrag', '1.100,00'] }), [{ text: `Auszug zu IBAN ${grouped(landlord)}` }, table([62, '*', 90], [['Datum', 'Vorgang', right('Betrag EUR')], ['', 'Übertrag', right('1.100,00')], ['05.03.2026', 'B', right('+100,00')], ['', 'Neuer Kontostand', right('1.200,00')]])] as Content[]]
  const list = await read(pages)
  expect(list.some(asks)).toBeTrue()
})
