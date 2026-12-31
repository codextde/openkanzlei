import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import type { ChartName, VatMethod } from '../../src/core/ledger/types.ts'
import { getClient } from '../../src/server/access.ts'
import { clientDuty } from '../../src/server/modules/cash/duty.ts'
import { turnoverLimit } from '../../src/server/modules/industry/farming/vat.ts'
import { standardChart } from '../../src/server/modules/ledger/chart.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { smallBusiness } from '../../src/server/modules/vat/overview.ts'
import { totalTurnover } from '../../src/server/modules/vat/turnover.ts'
import { testClient, type World, world } from '../helpers.ts'

setSystemTime(new Date('2027-02-01T09:00:00Z'))
afterAll(() => void setSystemTime())
let w: World
beforeAll(async () => void (w = await world()))
type Options = Parameters<typeof testClient>[1]
const start = (o: Options = {}) => testClient(w.db, { legalForm: 'einzelunternehmen', ...o })
const sell = (clientId: number, euro: number, contra: string, account = '1200', more = {}) => post(w.db, clientId, [{ date: '2026-04-01', amount: Math.round(euro * 100), side: 'S', account, contra, ...more }])
const total = (id: number, year = 2026) => totalTurnover(w.db, getClient(w.db, id), year) / 100
const duty = (id: number) => clientDuty(w.db, getClient(w.db, id))

/**
 * What 1,190 euros on each revenue account of the standard charts are worth under § 19 Abs. 2 UStG. An account that stands nowhere here counts nothing.
 * Taxed ones count without the tax (§ 10 Abs. 1 UStG). Written from the law and the names of the accounts, not from the program.
 */
const law: Record<ChartName, Record<string, string>> = {
  skr03: {
    'taxed 19': '2752 8191 8196 8315 8400 8410 8449 8519 8579 8595 8611 8613 8640 8720 8726 8736 8748 8760 8790 8850',
    'taxed 16': '8340 8649 8735 8749',
    'taxed 7': '8300 8310 8334 8516 8576 8591 8630 8710 8725 8731 8746 8750 8780',
    'taxed 5': '8333 8732 8747',
    // § 4 Nr. 1 to 7, § 12 Abs. 3, § 13b, § 25 Abs. 2 UStG, the untaxed part of a margin, § 19 itself.
    'without tax': '8120 8125 8135 8140 8150 8193 8194 8195 8290 8335 8337 8515 8575 8625 8702 8704 8705 8719 8724 8734 8738 8741 8743',
    // § 4 Nr. 8 a to h, 9 a, 10 when it is more than an ancillary sale: accounts named "zum Gesamtumsatz gehörend".
    'main business': '8160 8165',
    // § 24 UStG: 7.8 % of 2026 are in the price.
    farm: '8190',
    // § 3 Abs. 1b Satz 2, Abs. 9a Nr. 1: only after input tax, which a small business has none of.
    'goods taken 19': '8910 8920 8921 8922 8935 8940', 'goods taken 7': '8915 8930 8945',
    // § 3 Abs. 9a Nr. 2 knows no such condition.
    'free service 19': '8925', 'free service 7': '8932',
    // The account does not say how the sale is taxed. Without tax at all it is a sale like any other.
    unsaid: '8200 8499 8510 8520 8540 8570 8600 8603 8605 8606 8607 8610 8700 8730 8745 8769 8770',
  },
  skr04: {
    'taxed 19': '4862 4136 4186 4315 4400 4410 4449 4569 4579 4945 4947 4948 4836 4720 4726 4736 4748 4760 4790 4865',
    'taxed 16': '4340 4834 4735 4749',
    'taxed 7': '4300 4310 4334 4566 4576 4941 4710 4725 4731 4746 4750 4780',
    'taxed 5': '4333 4732 4747',
    'without tax': '4120 4125 4135 4138 4139 4140 4150 4185 4290 4335 4337 4565 4575 4702 4704 4705 4719 4724 4734 4738 4741 4743 4842',
    'main business': '4160 4165',
    farm: '4180',
    'goods taken 19': '4620 4640 4645 4646 4680 4686', 'goods taken 7': '4610 4630 4670',
    'free service 19': '4660', 'free service 7': '4650',
    unsaid: '4200 4499 4510 4520 4560 4570 4700 4730 4745 4769 4770 4830 4832 4833 4835 4946',
  },
}
const net: Record<string, number> = { 19: 1000, 16: 1025.86, 7: 1112.15, 5: 1133.33 }
function worth(chart: ChartName, nr: string, method: VatMethod): number {
  const kind = Object.entries(law[chart]).find(([, list]) => list.split(' ').includes(nr))?.[0]
  if (!kind) return 0
  if (kind === 'farm') return 1103.9
  if (kind === 'unsaid' || kind.startsWith('goods')) return method === 'none' ? (kind === 'unsaid' ? 1190 : 0) : (net[kind.split(' ').at(-1)!] ?? 0)
  return method === 'none' ? 1190 : (net[kind.split(' ').at(-1)!] ?? 1190)
}

describe('§ 19 Abs. 2 UStG, every revenue account with its automatic code', () => {
  for (const chart of ['skr03', 'skr04'] as const) {
    const accounts = standardChart(chart).filter((a) => a.kind === 'revenue')
    test(`${chart}: the table names only accounts that exist, each once`, () => {
      const named = Object.values(law[chart]).flatMap((list) => list.split(' '))
      expect(named.filter((nr) => !accounts.some((a) => a.nr === nr))).toEqual([])
      expect(new Set(named).size).toBe(named.length)
      // Whatever is taxed after its name has to be in the table, or be the sale of a fixed asset (Satz 2).
      expect(accounts.filter((a) => /% USt/.test(a.name) && !named.includes(a.nr)).map((a) => a.name.replace(/ (steuer|19|\().*/, ''))).toEqual(Array(2).fill('Erlöse aus Verkäufen Sachanlagevermögen'))
    })
    for (const vatMethod of ['soll', 'ist', 'none'] as const)
      test(`${chart}, ${vatMethod}`, () => {
        const off = accounts.flatMap(({ nr, name }) => {
          const c = start({ chart, vatMethod })
          sell(c.id, 1190, nr, chart === 'skr03' ? '1200' : '1800')
          const [is, should] = [total(c.id), worth(chart, nr, vatMethod)]
          return is === should ? [] : [`${nr} ${name}: ${is}, law ${should}`]
        })
        expect(off).toEqual([])
      }, 60_000)
    test(`${chart}, taxed when paid (§ 20 UStG): nothing on invoice, the same with the money, and no fixed asset`, () => {
      const taxed = accounts.filter((a) => a.auto && /[1-9] % USt/.test(a.name))
      const off = taxed.flatMap(({ nr, name }) => {
        const c = start({ chart, vatMethod: 'ist' })
        sell(c.id, 1190, nr, '10001', { doc1: '7' })
        const before = total(c.id)
        sell(c.id, 1190, '10001', chart === 'skr03' ? '1200' : '1800', { date: '2026-05-01', doc1: '7' })
        const [is, should] = [total(c.id), worth(chart, nr, 'ist')]
        return before === 0 && Math.abs(is - should) < 0.02 ? [] : [`${nr} ${name}: ${before}, ${is}, law ${should}`]
      })
      expect(off).toEqual([])
    }, 60_000)
  }
})

describe('§ 19 Abs. 2 UStG in whole cases', () => {
  test('taxed when paid: 200,000 by bank on invoice and 20,000 into the till are 220,000', () => {
    const c = start({ vatMethod: 'ist' })
    sell(c.id, 238_000, '8400', '10001', { doc1: '1' })
    sell(c.id, 238_000, '10001', '1200', { doc1: '1' })
    sell(c.id, 23_800, '8400', '1000')
    expect(total(c.id)).toBe(220_000)
    expect(duty(c.id)).toMatchObject({ from: '2028-01-01', cause: { turnover: 220_000_00, cash: 20_000_00 } })
  })
  test('taxed when paid: an invoice of 2026 paid in 2027 counts in 2027', async () => {
    const c = start({ vatMethod: 'ist' })
    w.db.run("INSERT INTO fiscalYears (clientId, name, start, \"end\") VALUES (?, '2027', '2027-01-01', '2027-12-31')", [c.id])
    for (const [nr, doc1] of [['8400', '1'], ['8820', '2']] as const) sell(c.id, 119_000, nr, '10001', { date: '2026-12-10', doc1 })
    await w.call('closing.carry', { clientId: c.id, fiscalYearId: w.db.value('SELECT id FROM fiscalYears WHERE clientId = ? ORDER BY start', [c.id]) }).catch(() => null)
    for (const doc1 of ['1', '2']) sell(c.id, 119_000, '10001', '1200', { date: '2027-01-10', doc1 })
    expect([total(c.id), total(c.id, 2027)]).toEqual([0, 100_000])
  })
  test('a small business that also lets a house: the rent does not end the exemption (§ 4 Nr. 12 UStG)', () => {
    const c = start({ vatMethod: 'none' })
    sell(c.id, 20_000, '8195')
    sell(c.id, 30_000, '8105')
    expect(smallBusiness(w.db, getClient(w.db, c.id), 2027)).toMatchObject({ before: 20_000_00, exempt: 30_000_00 })
  })
  test('a doctor with 200,000 exempt after § 4 Nr. 14, 15,000 of it in cash, has no duty to use a till', () => {
    const c = start({ vatMethod: 'none' })
    sell(c.id, 185_000, '8100')
    sell(c.id, 15_000, '8100', '1000')
    expect([total(c.id), duty(c.id)]).toEqual([0, null])
  })
  test('a triangle: 80,000 of the first buyer and 40,000 at home are 40,000 (§ 25b UStG)', () => {
    const c = start()
    sell(c.id, 80_000, '8130')
    sell(c.id, 47_600, '8400', '1000')
    expect([total(c.id), duty(c.id)]).toEqual([40_000, null])
  })
  test('flats of a developer count when they stand on the account for a main business (§ 4 Nr. 9 a UStG)', () => {
    const c = start()
    sell(c.id, 398_000, '8160')
    expect(total(c.id)).toBe(398_000)
  })
  test('an account with a name of its own stays a fixed asset (Satz 2)', async () => {
    const c = start()
    await w.call('ledger.saveAccount', { clientId: c.id, nr: '8820', name: 'Verkauf Fahrzeuge' })
    await w.call('ledger.saveAccount', { clientId: c.id, nr: '8821', name: 'Verkauf Maschinen 19 %', basedOn: '8820' })
    sell(c.id, 119_000, '8820')
    sell(c.id, 11_900, '8821')
    expect(total(c.id)).toBe(0)
  })
  test('a farm: 96,170 gross at 7.8 % are 89,211.50, exempt rent of 40,000 does not count, in duty and limit alike', async () => {
    const c = start()
    await w.call('industry.activatePack', { clientId: c.id, pack: 'farming' })
    const account = w.db.value<string>("SELECT nr FROM accountOverrides WHERE clientId = ? AND name LIKE '%Getreide%' ORDER BY nr LIMIT 1", [c.id])!
    sell(c.id, 80_000, account)
    sell(c.id, 16_170, account, '1000')
    sell(c.id, 40_000, '8105')
    expect(total(c.id)).toBe(89_211.5)
    expect(turnoverLimit(w.db, getClient(w.db, c.id), 2027)).toMatchObject({ turnover: 89_211_50, over: false })
    expect(duty(c.id)).toBeNull()
  })
  test('a farm that books the flat tax next to the net price', () => {
    const c = start()
    sell(c.id, 100_000, '8190')
    sell(c.id, 7_800, '8955')
    expect(total(c.id)).toBe(100_000)
  })
})
