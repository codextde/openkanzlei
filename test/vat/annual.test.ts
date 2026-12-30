import { afterAll, describe, expect, setSystemTime, test } from 'bun:test'
import { today } from '../../src/core/dates.ts'
import { adjustment, adjustPeriod, deductibleShare } from '../../src/core/vat/adjust.ts'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { fileByHand } from '../../src/server/modules/elster/sending.ts'
import { getFiling } from '../../src/server/modules/elster/service.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { testClient, world } from '../helpers.ts'

setSystemTime(new Date('2027-01-05T09:00:00Z'))
afterAll(() => void setSystemTime())
const w = await world()
const { db, call } = w
setSetting(db, 'firm', { name: 'Testkanzlei', street: 'Hauptstr. 1', zip: '74523', city: 'Schwäbisch Hall' })
const number = { taxNumber: '2884081508157', taxOffice: '2884', street: 'Hauptstr. 1', zip: '74523', city: 'Schwäbisch Hall' }
const line = (date: string, euro: number, side: 'S' | 'H', account: string, contra: string, extra: Partial<EntryInput> = {}): EntryInput => ({ date, amount: Math.round(euro * 100), side, account, contra, ...extra })

describe('annual return (§ 18 Abs. 3 UStG)', () => {
  const c = testClient(db, number)
  // Net 10,000.60 and 1,000.60. The advance returns cut both months: 1,900 + 190. The year cuts once: 11,001 x 19 % = 2,090.19
  post(db, c.id, [line('2026-01-10', 11_900.71, 'S', '10001', '8400'), line('2026-02-10', 1_190.71, 'S', '10001', '8400'), line('2026-02-11', 595, 'H', '70001', '3400')])

  test('the cents cut every month come back once a year', async () => {
    for (const period of ['2026-01', '2026-02']) fileByHand(db, c.id, (await call('vat.prepare', { clientId: c.id, period })).filingId, { date: '2027-01-04' }, null)
    const view = await call('vat.annual', { clientId: c.id, year: 2026 })
    expect([view.tax, view.prepaid, view.balance]).toEqual([199_519, 199_500, 19])
    expect(view.compare.map((r: { kz: string; declared: number; books: number; difference: number; tax: number }) => [r.kz, r.declared, r.books, r.difference, r.tax])).toEqual([['81', 1_100_000, 1_100_100, 100, 19], ['66', 9_500, 9_500, 0, 0]])
    expect(view.due).toBe('2028-02-29')
    const { filingId } = await call('vat.prepareAnnual', { clientId: c.id, year: 2026 })
    expect(getFiling(db, c.id, filingId)).toMatchObject({ type: 'USt', period: '2026', amount: 19 })
    expect((await call('elster.check', { clientId: c.id, id: filingId })).problems).toEqual([])
  })

  test('a typed-in amount replaces the one from the books, computed lines cannot be typed in', async () => {
    const { fields } = await call('vat.annual', { clientId: c.id, year: 2026 })
    const input = fields.find((f: { kz: string }) => f.kz === '320')
    expect((await call('vat.annual', { clientId: c.id, year: 2026, overrides: { [input.id]: 10_000 } })).tax).toBe(199_019)
    await expect(call('vat.prepareAnnual', { clientId: c.id, year: 2026, overrides: { E3011101: 1 } })).rejects.toThrow('rechnet der Vordruck selbst')
  })

  test('Verprobung: revenue booked without a tax code stands out', async () => {
    post(db, c.id, [line('2026-03-10', 1_000, 'S', '1200', '8400', { taxKey: '40' })])
    const { accounts } = await call('vat.annual', { clientId: c.id, year: 2026 })
    expect(accounts.map((a: { account: string; code: string | null; balance: number; difference: number }) => [a.account, a.code, a.balance, a.difference])).toEqual([['8400', 'UST19', 1_100_120, 0], ['8400', null, 100_000, 100_000]])
    const pdf = await w.fetch(`vat/${c.id}/annual/2026/pdf`)
    expect([pdf.status, (await pdf.text()).slice(0, 5)]).toEqual([200, '%PDF-'])
  })

  test('only a finished year can be filed', async () => {
    const next = Number(today().slice(0, 4)) + 1
    addFiscalYear(db, c.id, `${next}-01-01`)
    await expect(call('vat.prepareAnnual', { clientId: c.id, year: next })).rejects.toThrow('noch nicht vorbei')
  })
})

describe('splitting input tax (§ 15 Abs. 4 UStG)', () => {
  test('share by turnover is rounded up to a whole percent', () => {
    expect([deductibleShare(66_600, 33_400), deductibleShare(60_100, 39_900), deductibleShare(0, 100), deductibleShare(0, 0)]).toEqual([67, 61, 0, 100])
  })
  test('books by share; a new share corrects the months before', async () => {
    const c = testClient(db, number)
    post(db, c.id, [line('2026-04-02', 190, 'S', '1566', '1200'), line('2026-04-03', 1_190, 'S', '10001', '8400'), line('2026-04-04', 1_000, 'S', '10002', '8100')])
    const april = { clientId: c.id, period: '2026-04' }
    expect(await call('vat.split', april)).toMatchObject({ share: null, suggested: { share: 50, withDeduction: 100_000, without: 100_000 } })
    await call('vat.bookSplit', { ...april, share: 60 })
    expect((await call('vat.period', april)).figures.values['66']).toBe(11_400)
    await expect(call('vat.bookSplit', { ...april, share: 60 })).rejects.toThrow('nichts aufzuteilen')
    // June with 50 %: 95 deductible in all, so 19 go back
    await call('vat.bookSplit', { clientId: c.id, period: '2026-06', share: 50 })
    expect((await call('vat.period', { clientId: c.id, period: '2026-06' })).figures.values['66']).toBe(-1_900)
    expect(db.value<number>("SELECT SUM(debit - credit) FROM postings WHERE clientId = ? AND account = '1566'", [c.id])).toBe(0)
    expect(db.value<number>("SELECT SUM(debit - credit) FROM postings WHERE clientId = ? AND account = '4306'", [c.id])).toBe(9_500)
  })
})

describe('correction of input tax (§ 15a UStG)', () => {
  const building = { inputTax: 10_000_000, start: '2024-01-01', years: 10 as const, deducted: 100 }
  test('one tenth a year for land, by the change in use', () => {
    // 100,000 / 10 x (40 % - 100 %) = -6,000; not over 6,000, so annual return (§ 44 Abs. 3 UStDV)
    expect(adjustment(building, 2026, 40)).toEqual({ months: 12, amount: -600_000, reason: null, advance: false })
    expect(adjustment(building, 2026, 30)).toMatchObject({ amount: -700_000, advance: true })
  })
  test('whole months from the 16th on (§ 45 UStDV), small cases stay out (§ 44 Abs. 1 and 2 UStDV)', () => {
    expect(adjustPeriod({ start: '2024-03-15', years: 5 })).toEqual({ from: '2024-03-01', to: '2029-03-01' })
    expect(adjustPeriod({ start: '2024-03-16', years: 5 })).toEqual({ from: '2024-04-01', to: '2029-04-01' })
    const machine = { inputTax: 100_000, start: '2024-01-01', years: 5 as const, deducted: 100 }
    expect(adjustment(machine, 2026, 0).reason).toBe('small')
    expect(adjustment({ ...building, inputTax: 5_000_000 }, 2026, 91).reason).toBe('minor')
    expect(adjustment(building, 2034, 0).reason).toBe('over')
  })
  test('booked in December, only in the annual return up to 6,000 euros, and can be taken back', async () => {
    const c = testClient(db, number)
    const { id } = await call('vat.saveAsset', { clientId: c.id, name: 'Halle', land: true, start: '2024-01-01', inputTax: 10_000_000, deducted: 100 })
    await call('vat.setUse', { clientId: c.id, id, year: 2026, used: 40 })
    await call('vat.bookAdjustment', { clientId: c.id, id, year: 2026 })
    expect((await call('vat.period', { clientId: c.id, period: '2026-12' })).figures.values['64']).toBeUndefined()
    expect((await call('vat.annual', { clientId: c.id, year: 2026 })).tax).toBe(600_000)
    await expect(call('vat.removeAsset', { clientId: c.id, id })).rejects.toThrow('schon eine Berichtigung')
    await call('vat.undoAdjustment', { clientId: c.id, id, year: 2026 })
    await call('vat.setUse', { clientId: c.id, id, year: 2026, used: 30 })
    await call('vat.bookAdjustment', { clientId: c.id, id, year: 2026 })
    expect((await call('vat.period', { clientId: c.id, period: '2026-12' })).figures.values['64']).toBe(-700_000)
  })
})
