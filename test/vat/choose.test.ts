import { expect, test } from 'bun:test'
import { chooseItem } from '../../src/web/pages/vat/choose.ts'

const year = (september: 'changed' | 'filed', november: 'ready' | 'prepared' | 'filed') => [{ period: '2026-09', state: september }, { period: '2026-10', state: 'filed' as const }, { period: '2026-11', state: november }, { period: '2026-12', state: 'open' as const }]

test('the page opens with the period that needs something and stays there when its state changes', () => {
  expect(chooseItem(year('changed', 'ready'), null, null)).toBe('2026-11')
  expect(chooseItem(year('changed', 'prepared'), null, '2026-11')).toBe('2026-11')
  expect(chooseItem(year('changed', 'filed'), null, '2026-11')).toBe('2026-11')
})

test('the bar on top goes first, and a period of another year is forgotten', () => {
  expect(chooseItem(year('changed', 'ready'), '2026-10', '2026-11')).toBe('2026-10')
  expect(chooseItem(year('changed', 'prepared'), null, '2025-11')).toBe('2026-09')
  expect(chooseItem(year('filed', 'filed'), null, null)).toBe('2026-11')
  expect(chooseItem([], null, null)).toBeNull()
})
