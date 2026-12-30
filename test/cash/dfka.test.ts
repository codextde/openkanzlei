import { describe, expect, test } from 'bun:test'
import { isDfka, openDfka } from '../../src/core/cash/dfka.ts'
import { dfkaOf, twoDays, unit } from './tills.ts'

const file = (content: unknown) => () => Buffer.from(JSON.stringify(content))
const days = twoDays()

// The schema of the DFKA is not public; the files follow the official table in annex G of the DSFinV-K.
describe('DFKA taxonomy', () => {
  test.each([['after the table in annex G', false], ['nested as in the examples to the DSFinV-K', true]])('gives the same as the DSFinV-K: %s', (_, nested) => {
    const e = openDfka(dfkaOf(days, nested).map(file))
    expect(e.closings.map((c) => [c.register, c.number, c.date, c.version, c.total, c.cash, c.problems])).toEqual([['K1', '7', '2026-12-01', '2.3', 37_30, 26_80, []], ['K1', '8', '2026-12-02', '2.3', 31_50, 31_50, []]])
    const empty = (r: { register: string; closing: string }) => ({ ...r, register: '', closing: '' })
    expect([...e.receipts()].flatMap((b) => b.receipts)).toEqual(days.closings.flatMap((c) => c.receipts.map((r) => ({ ...r, references: r.references.map(empty) }))) as never)
    expect(e).toMatchObject({ format: 'dfka', units: [unit], registers: [{ id: 'K1', serial: 'SN-0815', software: 'Theke 1.0' }] })
  })
  test('one file with all closings, one closing without the outer name', () => {
    const [first, second] = dfkaOf(days) as { cash_point_closing: object }[]
    expect(openDfka([file([first, second])]).closings).toHaveLength(2)
    expect(openDfka([file(second!.cash_point_closing)]).closings.map((c) => c.number)).toEqual(['8'])
  })
  test('gross prices without net and tax: the tax follows from the rate', () => {
    const [closing] = dfkaOf(days) as [{ cash_point_closing: { cash_statement: { business_cases: { type: string; amounts_per_vat_id: object[] }[] } } }]
    closing.cash_point_closing.cash_statement.business_cases[0]!.amounts_per_vat_id = [{ id: 1, incl_vat: 30.4 }]
    expect(openDfka([file(closing)]).closings[0]!.cases[0]).toMatchObject({ type: 'Umsatz', rate: 19, gross: 30_40, net: 25_55, tax: 4_85 })
  })
  test('knows its files and refuses others', () => {
    expect([isDfka(file(dfkaOf(days))()), isDfka(Buffer.from('{"a":1}'))]).toEqual([true, false])
    expect(() => openDfka([() => Buffer.from('{')])).toThrow('nicht lesbar')
    expect(() => openDfka([file({ a: 1 })])).toThrow('keinen Kassenabschluss')
  })
})
