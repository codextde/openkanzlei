import { expect, test } from 'bun:test'
import { isClear, readPaper } from '../../src/core/bank/paper/read.ts'
import type { PaperRow } from '../../src/core/bank/paper/tokens.ts'
import { addDays } from '../../src/core/dates.ts'
import { extract } from '../../src/server/modules/documents/read/extract.ts'
import { layout } from '../../src/server/modules/documents/read/layout.ts'
import { carried, columns, customer, headed, landlord, own, type PaperData, paperPdf, running, signed } from './paperSamples.ts'

/** Papers made by chance, then one amount on them is damaged as a scan or an odd print would: whatever still passes without a question has to be right. */
let seed = 2026
const chance = () => (seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff) / 0x7fffffff
const int = (a: number, b: number) => a + Math.floor(chance() * (b - a + 1))
const pick = <T>(list: readonly T[]): T => list[int(0, list.length - 1)]!
const texts = [['Rechnung 4711 vom 12.02.2026'], ['RE 88 ueber 1.190,00 EUR'], ['2 x 45,00 Stundenlohn'], ['EREF+8812', 'MREF+M-2024-17'], [], ['19 % USt 38,00 netto 200,00'], ['Karte 5 2026-03-04T12:11']]

function paper(): PaperData {
  const from = pick(['2026-01-01', '2025-12-15', '2026-06-01'])
  let day = from
  const bookings = Array.from({ length: int(1, 12) }, () => {
    day = addDays(day, int(0, 3))
    return { date: day, amount: pick([-1, 1]) * pick([int(1, 99), int(100, 99_999), int(100_000, 9_999_999), int(1, 50) * 1000]), type: pick(['Gutschrift', 'Lastschrift', 'Entgelt']), name: pick(['Holzhandel Muster GmbH', 'S. Haben', 'H. Soll KG']), text: pick(texts), ...(chance() < 0.5 ? { iban: pick([customer, landlord]) } : {}) }
  })
  return { number: int(1, 12), from, to: day, opening: pick([0, 100_000, int(-900_000, 900_000)]), bookings }
}
type Damage = (text: string, before: string) => string | null
const damages: Record<string, Damage> = {
  'andere Ziffer': (t) => t.replace(/\d/g, (d, at: number) => (at === t.search(/\d/) ? String((Number(d) + 1) % 10) : d)),
  'Zeichen fehlt': (t) => { const at = int(0, t.length - 1); return t.slice(0, at) + t.slice(at + 1) },
  'Vorzeichen fehlt': (t) => t.replace(/[-+]|\b[SH]\b/g, ''),
  'Vorzeichen falsch': (t) => (t.startsWith('-') ? t.slice(1) : `-${t}`),
  'Lücke im Betrag': (t) => t.replace(/(\d)([.,])/, '$1 $2'),
  'Buchstabe statt Ziffer': (t) => t.replace(/0/, 'O').replace(/1/, 'l'),
  'klebt am Text davor': (t, before) => before + t,
  'Zeile fehlt': () => null,
}
function damaged(rows: PaperRow[], at: number, how: Damage): PaperRow[] {
  const copy = structuredClone(rows)
  const places = copy.flatMap((row) => row.cells.flatMap((c, n) => c.items.filter((i) => /\d,\d\d/.test(i.text)).map((item) => ({ row, item, before: row.cells[n - 1]?.items.at(-1)?.text ?? '' }))))
  const { row, item, before } = places[at % places.length]!
  const text = how(item.text, before)
  if (text === null) return copy.filter((r) => r !== row)
  item.text = text
  row.text = row.cells.map((c) => c.items.map((i) => i.text).join(' ')).join(' ')
  return copy
}

test('Kein beschädigter Betrag geht ohne Frage durch', async () => {
  let [passed, asked] = [0, 0]
  for (let n = 0; n < 12; n++) {
    const data = paper()
    const right = data.bookings.map((b) => `${b.date} ${b.amount}`).sort()
    for (const make of [signed, carried, columns, headed, running]) {
      const { rows } = layout((await extract(await paperPdf(make(data)), 'application/pdf')).pages)
      for (const [name, how] of Object.entries(damages))
        for (let at = 0; at < 6; at++) {
          const list = readPaper(damaged(rows, at, how), { today: '2026-12-31', accounts: [{ iban: own, currency: 'EUR' }] })
          if (!list.length || !list.every(isClear)) {
            asked++
            continue
          }
          passed++
          expect({ make: make.name, name, at, lines: list.flatMap((p) => p.statement.lines.map((l) => `${l.date} ${l.amount}`)).sort() }).toEqual({ make: make.name, name, at, lines: right })
        }
    }
  }
  expect(passed).toBeGreaterThan(100)
  expect(asked).toBeGreaterThan(1000)
}, 60_000)
