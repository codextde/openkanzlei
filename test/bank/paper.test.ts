import { describe, expect, test } from 'bun:test'
import { createCanvas } from '@napi-rs/canvas'
import type { Content } from 'pdfmake/interfaces'
import { isClear, readPaper } from '../../src/core/bank/paper/read.ts'
import { lineSum } from '../../src/core/bank/statement.ts'
import { extract } from '../../src/server/modules/documents/read/extract.ts'
import { layout } from '../../src/server/modules/documents/read/layout.ts'
import { carried, columns, customer, headed, landlord, own, type PaperBooking, type PaperData, paperPdf, running, signed } from './paperSamples.ts'

const bookings: PaperBooking[] = [
  { date: '2025-12-29', valueDate: '2025-12-30', amount: 119_000, type: 'SEPA-Gutschrift', name: 'Musterbau Nordlicht GmbH', text: ['RE-2025-0815 abzüglich nichts', 'EREF: NL-0815'], iban: customer },
  { date: '2025-12-29', amount: -2_350, type: 'Kartenzahlung', name: 'Tankstelle Beispiel', text: ['Karte 1234 vom 27.12.2025, Betrag 23,50'] },
  { date: '2025-12-30', amount: -150_000, type: 'SEPA-Lastschrift', name: 'Muster Immobilien KG', text: ['Miete Januar', 'MREF: M-0042', 'CRED: DE98ZZZ09999999999'], iban: landlord },
  { date: '2025-12-31', valueDate: '2025-12-31', amount: -1_290, type: 'Entgeltabschluss' },
  { date: '2026-01-02', amount: 50_000, type: 'SEPA-Gutschrift', name: 'Kunz, Eva', text: ['Anzahlung'] },
  { date: '2026-01-02', valueDate: '2026-01-05', amount: -53_800, type: 'Rücklastschrift', name: 'Erika Mustermann', text: ['RE-2025-0777'] },
]
const data: PaperData = { number: 7, from: '2025-12-28', to: '2026-01-05', opening: 80_000, bookings }
const read = async (content: Content[][], today = '2026-02-01') => readPaper(layout((await extract(await paperPdf(...content), 'application/pdf')).pages).rows, { today })
const inPeriod = async (style: (d: PaperData) => Content[], d = data) => {
  const list = await read([style(d)])
  expect(list).toHaveLength(1)
  return list[0]!
}

describe('Fünf Arten, einen Kontoauszug zu drucken', () => {
  for (const [name, style] of Object.entries({ signed, carried, columns, headed, running }))
    test(name, async () => {
      const { statement: s, doubts, problem, unclear } = await inPeriod(style)
      expect([problem, unclear]).toEqual([null, []])
      // Without an old balance nothing checks the first booking.
      expect(doubts.map(Boolean)).toEqual(bookings.map((_, i) => style === running && i === 0))
      expect(s.lines.map((l) => [l.date, l.valueDate, l.amount])).toEqual(bookings.map((b) => [b.date, b.valueDate ?? b.date, b.amount]))
      expect([s.iban, s.number, s.opening, s.closing, s.currency]).toEqual([own, '7', 80_000, 41_560, 'EUR'])
      expect(s.opening! + lineSum(s.lines)).toBe(s.closing!)
      expect(s.lines[0]!.name).toContain('Musterbau Nordlicht GmbH')
      expect(s.lines[0]).toMatchObject({ iban: customer, endToEndId: 'NL-0815', text: expect.stringContaining('RE-2025-0815') })
      expect(s.lines[2]).toMatchObject({ iban: landlord, mandateRef: 'M-0042', creditorId: 'DE98ZZZ09999999999', text: expect.stringContaining('Miete Januar') })
      expect(s.lines[3]).toMatchObject({ type: 'Entgeltabschluss', text: 'Entgeltabschluss' })
      expect(s.lines[5]!.returned).toBeTrue()
      expect(s.lines.at(-1)!.text).not.toMatch(/Kreditlinie|Vorstand|Übertrag/)
    })
})

test('Bestand im Minus, mit S und als Spalte', async () => {
  for (const style of [carried, columns, headed, running]) {
    const { statement: s, problem, unclear } = await inPeriod(style, { ...data, opening: -300_000 })
    expect([s.opening, s.closing, problem, unclear]).toEqual([-300_000, -338_440, null, []])
  }
})

test('Mehrere Auszüge in einer Datei', async () => {
  const next = { number: 8, from: '2026-01-05', to: '2026-01-31', opening: 41_560, bookings: [{ date: '2026-01-15', amount: -1_000, type: 'Überweisung', name: 'A' }] }
  const list = await read([signed(data), signed(next)])
  expect(list.map((p) => [p.statement.number, p.statement.lines.length, p.statement.closing, isClear(p)])).toEqual([['7', 6, 41_560, true], ['8', 1, 40_560, true]])
})

test('Geht die Summe nicht auf, sagt der Leser um wie viel und welche Zeilen es sein können', async () => {
  // The bank prints a sum that none of the lines below explain: one amount is a cent off.
  const wrong = columns(data).map((c) => JSON.parse(JSON.stringify(c).replaceAll('1.500,00', '1.500,10')) as Content)
  const { problem, doubts } = (await read([wrong]))[0]!
  expect(problem).toContain('Der Unterschied ist 0,10.')
  expect(doubts.some(Boolean)).toBeFalse()
  // With a balance behind every line the wrong one is known.
  const at = (await read([running(data).map((c) => JSON.parse(JSON.stringify(c).replaceAll('-1.500,00', '-1.500,10')) as Content)]))[0]!
  expect(at.doubts.map((d, i) => (d ? i : -1)).filter((i) => i >= 0)).toEqual([0, 2])
})

test('Ein Umsatz mit verdrehtem Vorzeichen wird benannt', async () => {
  const wrong = signed(data).map((c) => JSON.parse(JSON.stringify(c).replaceAll('+500,00', '-500,00')) as Content)
  const { problem, doubts } = (await read([wrong]))[0]!
  expect(problem).toContain('1.000,00')
  expect(doubts.map((d, i) => (d ? i : -1)).filter((i) => i >= 0)).toEqual([4])
})

test('Ohne Bestände bleibt die Frage offen, ohne Umsätze gibt es keinen Auszug', async () => {
  const bare = signed(data).map((c) => JSON.parse(JSON.stringify(c).replaceAll('Alter Kontostand', 'Text').replaceAll('Neuer Kontostand', 'Text').replaceAll('"800,00"', '""').replaceAll('"415,60"', '""')) as Content)
  const [first] = await read([bare])
  expect(first!.problem).toContain('Anfangs- und Endbestand')
  expect(first!.statement).toMatchObject({ opening: null, closing: null })
  expect(first!.statement.lines).toHaveLength(6)
  expect(await read([[{ text: 'Sehr geehrte Damen und Herren, Ihr Beitrag steigt zum 01.02.2026 auf 12,00 EUR.' }]])).toEqual([])
})

test('Ein Scan geht durch die Texterkennung; Beträge und Tage stimmen, weil die Summe stimmt', async () => {
  const { getDocument } = (await import('pdfjs-dist/legacy/build/pdf.mjs' as string)) as typeof import('pdfjs-dist')
  const page = await (await getDocument({ data: await paperPdf(signed(data)), verbosity: 0 }).promise).getPage(1)
  const viewport = page.getViewport({ scale: 2.8 })
  const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height))
  await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise
  const [first] = await read([[{ image: `data:image/png;base64,${canvas.toBuffer('image/png').toString('base64')}`, width: 500 }]])
  expect(first).toMatchObject({ problem: null, unclear: [], doubts: bookings.map(() => null) })
  expect(first!.statement).toMatchObject({ iban: own, opening: 80_000, closing: 41_560 })
  expect(first!.statement.lines.map((l) => [l.date, l.amount])).toEqual(bookings.map((b) => [b.date, b.amount]))
}, 180_000)
