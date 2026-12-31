import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { escapeXml } from '../../src/core/xml.ts'
import { type HandoverLine, handoverCsv } from '../../src/server/modules/opos/lists.ts'
import { order, town } from '../public/town.ts'
import { type World, world } from '../helpers.ts'

/** Text of another firm or of a debtor on its way into a file. */
setDefaultTimeout(60_000)
let w: World
beforeAll(async () => {
  w = await world()
})
afterAll(() => rmSync(w.db.dir, { recursive: true, force: true }))

test('a name is no formula in the list for the enforcement', async () => {
  const t = await town(w, { opening: { '1891': 100_000_00, '2011': -100_000_00 } })
  const { clientId } = t
  await order(t, { direction: 'in', date: '2026-02-10', due: '2026-03-10', amount: 80_00, product: '611', account: '4031', person: { name: '=HYPERLINK("https://boese.example";"Rechnung")' } })
  const [due] = await t.cashA.call('public.dueReminders', { clientId, date: '2026-04-15' })
  await t.cashA.call('public.remind', { clientId, references: [due.reference], date: '2026-04-15' })
  const text = await (await t.cashA.fetch(`public/${clientId}/enforcement?date=2026-05-12&format=csv`)).text()
  expect(text).toContain(`;"'=HYPERLINK(""https://boese.example"";""Rechnung"")";`)
})

test('a name is no formula in the list for the collection agency, however it starts', () => {
  const line = (name: string) => ({ item: { doc1: 'R1', date: '2026-01-01', dueDate: '2026-01-15', text: 'Ware', amount: 100, open: 100, dunningLevel: 1 }, partner: { account: '10000', name }, consumer: false, interest: 0, interestFrom: null, lastLetter: null }) as unknown as HandoverLine
  for (const start of ['=', '+', '-', '@', '\t', '\r', '\n', '＝', '＋']) expect(handoverCsv([line(`${start}1+1`)], '2026-05-01')).toContain(`"10000";"'${start}1+1";`)
})

test('what XML does not know is left out', () => {
  expect(escapeXml('A\u0000\u0007B\ufffe\uffff<script>')).toBe('AB&lt;script&gt;')
})
