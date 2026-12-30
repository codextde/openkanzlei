import { describe, expect, test } from 'bun:test'
import { guessAccount } from '../../src/server/modules/documents/keywords.ts'
import { join } from 'node:path'
import { extract } from '../../src/server/modules/documents/read/extract.ts'
import { readText } from '../../src/server/modules/documents/read/heuristics.ts'
import { sureEnough } from '../../src/server/modules/documents/read/types.ts'

interface Expected {
  number: string
  issueDate: string
  dueDate: string
  stated: { gross: string; taxes: { rate: string; amount: string }[] }
  seller: { name: string; vatId: string }
  buyer: { name: string }
  payment: { iban: string }
}
const file = (name: string) => Bun.file(join(import.meta.dir, 'files', name))
const cents = (text: string) => Math.abs(Math.round(Number(text) * 100))
async function read(name: string, mime: string, partners: Parameters<typeof readText>[1]['partners'] = []) {
  const { expect: want } = (await file(`${name.split('.')[0]}.json`).json()) as { expect: Expected }
  const source = await extract(new Uint8Array(await file(name).arrayBuffer()), mime)
  return { want, source, ...readText(source, { self: { name: want.buyer.name, vatId: null, iban: null, taxNumber: null }, partners }) }
}

describe('text PDFs', () => {
  for (const name of ['kfz', 'bau13b', 'eu-english', 'restaurant', 'gutschrift']) {
    test(name, async () => {
      const { want, reading } = await read(`${name}.pdf`, 'application/pdf')
      const f = reading.fields
      expect({ kind: reading.kind, number: f.number?.value ?? '', date: f.date?.value, gross: f.gross?.value, partner: f.partner?.value, iban: f.iban?.value ?? '', vatId: f.vatId?.value ?? '', dueDate: f.dueDate?.value ?? '' }).toEqual({
        kind: 'invoice_in', number: want.number, date: want.issueDate, gross: cents(want.stated.gross), partner: want.seller.name, iban: want.payment.iban, vatId: want.seller.vatId, dueDate: want.dueDate,
      })
      expect(reading.taxes.filter((t) => t.tax > 0).map((t) => [t.rate, t.tax]).sort()).toEqual(want.stated.taxes.filter((t) => cents(t.amount)).map((t) => [Number(t.rate), cents(t.amount)]).sort())
    })
  }
  test('§ 13b UStG: an invoice without tax is recognised as reverse charge', async () => {
    const { reading } = await read('bau13b.pdf', 'application/pdf')
    expect(reading.taxes.map((t) => t.category)).toEqual(['AE'])
  })
  test('a credit note is one', async () => {
    expect((await read('gutschrift.pdf', 'application/pdf')).reading.credit).toBe(true)
  })
  test('every field says where it stands', async () => {
    const { reading, source } = await read('kfz.pdf', 'application/pdf')
    expect(source.ocr).toBe(false)
    for (const name of ['number', 'date', 'gross', 'partner'] as const) {
      const place = reading.fields[name]!.place!
      expect(place.page).toBeLessThan(source.count)
      expect(place.box.every((v) => v >= 0 && v <= 1)).toBe(true)
    }
  })
})

test('a photo goes through the recognition; what is wrong is marked as unsure', async () => {
  const { want, source, reading } = await read('kanzlei.jpg', 'image/jpeg')
  expect(source.ocr).toBe(true)
  expect(reading.fields.gross?.value).toBe(cents(want.stated.gross))
  const facts = { number: want.number, date: want.issueDate, iban: want.payment.iban, vatId: want.seller.vatId } as const
  for (const [name, value] of Object.entries(facts)) {
    const field = reading.fields[name as keyof typeof facts]
    if (field && field.sure >= sureEnough) expect([name, field.value]).toEqual([name, value])
  }
}, 60_000)

test('a broken file is an error, not a crash', async () => {
  await expect(extract(new TextEncoder().encode('%PDF-1.7 kaputt'), 'application/pdf')).rejects.toThrow()
  // The reader is still alive.
  expect((await read('kfz.pdf', 'application/pdf')).reading.fields.gross?.value).toBeGreaterThan(0)
})

describe('erste Vermutung für das Konto', () => {
  test.each([
    ['Wartung und Reparatur Formatkreissäge', '4805', '6470'], ['Wartung Absauganlage', '4805', '6470'], ['EDV-Support Dezember', '4806', '6495'], ['Softwarewartung Kasse', '4806', '6495'],
    ['Router bits, carbide, set of 12', '4985', '6845'], ['Annual license fee', '4964', '6837'],
  ])('%s', (text, skr03, skr04) => {
    expect(guessAccount('skr03', text)?.account).toBe(skr03)
    expect(guessAccount('skr04', text)?.account).toBe(skr04)
  })
})
