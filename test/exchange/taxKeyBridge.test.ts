import { expect, test } from 'bun:test'
import { type ChartView, keyOut } from '../../src/core/exchange/taxKeyBridge.ts'
import type { Account, ChartName } from '../../src/core/ledger/types.ts'

const view = (chart: ChartName): ChartView => ({ chart, std: (nr) => nr, account: (nr): Account => ({ nr, name: nr, kind: /^[48]/.test(nr) ? 'revenue' : 'customer' }) })
const account = (where: { country?: string; vatId?: string }, chart: ChartName = 'skr03') =>
  keyOut({ account: '10001', contra: chart === 'skr03' ? '8200' : '4200', taxKey: '49', ...where }, view(chart)).contra

// § 3a Abs. 2 and § 18b UStG: only services taxable in another member state belong to the EU account.
test('services taxable abroad: member states and the rest of the world have their own accounts', () => {
  for (const country of ['FR', 'AT', 'GR', 'EL', 'HR']) expect([country, account({ country })]).toEqual([country, '8339'])
  for (const country of ['JP', 'TR', 'CH', 'GB', 'US', 'UA', 'RS']) expect([country, account({ country })]).toEqual([country, '8338'])
  expect(account({ country: 'JP' }, 'skr04')).toBe('4338')
  expect(account({ country: 'IT' }, 'skr04')).toBe('4339')
})
test('without a country the VAT number says it; Northern Ireland is in the EU for goods only', () => {
  expect(account({ vatId: 'EL123456789' })).toBe('8339')
  expect(account({ vatId: 'NL123456789B13' })).toBe('8339')
  expect(account({ vatId: 'XI123456789' })).toBe('8338')
  expect(account({ country: 'XI' })).toBe('8338')
  expect(account({})).toBe('8338')
})
