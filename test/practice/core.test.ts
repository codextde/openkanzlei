import { describe, expect, test } from 'bun:test'
import { computeLine, postage, totals } from '../../src/core/practice/fee.ts'
import { blocks, fill, gaps, salutation, standardLetters, unknownPlaceholders } from '../../src/core/practice/letters.ts'
import { standardProcedures, stepsFor } from '../../src/core/practice/procedures.ts'
import { nextDue, nextPeriod, parseMinutes, spreadBudget, workMinutes } from '../../src/core/practice/schedule.ts'

describe('fees', () => {
  test('§ 33 Abs. 1 StBVV, Anlage 3: 5/10 of 512 euros for a value of 500,000 euros', () => {
    expect(computeLine({ kind: 'stbvv', service: '33.1', text: 'Buchführung', value: 50_000_000, rate: 5, quantity: 1 })).toMatchObject({ amount: 25_600, fullFee: 51_200, table: 'C', law: '§ 33 Abs. 1 StBVV', warnings: [] })
  })
  test('§ 13 StBVV: every started quarter of an hour counts', () => {
    expect(computeLine({ kind: 'stbvv', service: '28', text: 'Bescheid geprüft', rate: 4_100, minutes: 46, quantity: 1 }).amount).toBe(16_400)
  })
  test('agreed hours are billed to the minute', () => expect(computeLine({ kind: 'hours', text: 'Beratung', minutes: 100, rate: 16_500, quantity: 1 }).amount).toBe(27_500))
  test('a value fee without a value says so, also where the least value steps in (§ 24 Abs. 1 Nr. 3 StBVV: 16,000 euros)', () => {
    expect(computeLine({ kind: 'stbvv', service: '33.1', text: '', quantity: 1 }).warnings.join()).toContain('Gegenstandswert')
    expect(computeLine({ kind: 'stbvv', service: '24.1.3', text: '', rate: 5, quantity: 1 })).toMatchObject({ amount: 35_250, value: null, warnings: ['Der Gegenstandswert fehlt, gerechnet ist mit dem Mindestwert.'] })
    expect(computeLine({ kind: 'stbvv', service: '24.1.3', text: '', value: 0, rate: 5, quantity: 1 })).toMatchObject({ value: 1_600_000, warnings: [] })
  })
  test('§ 14 StBVV ended on 30 June 2025: a flat monthly fee is an agreement under § 4 since then', () => {
    const flat = (period: string) => computeLine({ kind: 'flat', text: 'Buchführung', quantity: 1, rate: 24_500, period, ordered: '2025-01-01' }).law
    expect([flat('2025-12'), flat('2026-01')]).toEqual(['§ 14 StBVV', 'Vergütungsvereinbarung, § 4 StBVV'])
  })
  test('§ 41 StBVV: a fee the older version does not have asks for another', () => expect(computeLine({ kind: 'stbvv', service: '23.2.1', text: '', quantity: 1, ordered: '2025-06-01' })).toMatchObject({ amount: 0, warnings: [expect.stringContaining('1. Juli 2025')] }))
  test('§ 16 StBVV: 20 percent, at most 20 euros in each matter, nothing on flat fees', () => {
    const line = (amount: number, engagementId: number, kind: 'stbvv' | 'flat' = 'stbvv') => ({ kind, amount, engagementId })
    expect(postage([line(25_600, 1), line(3_000, 1), line(5_000, 2), line(90_000, 3, 'flat')])).toEqual({ amount: 3_000, matters: 2 })
  })
  test('§ 14 Abs. 4 UStG: VAT on the sum, not line by line', () => expect(totals([3_333, 3_333, 3_333], 19)).toEqual({ net: 9_999, vat: 1_900, gross: 11_899 }))
})

describe('time', () => {
  test('durations as people type them', () => {
    expect(['1:30', '1,5', '90m', '90', '1h30', ':45', '8', '0'].map(parseMinutes)).toEqual([90, 90, 90, 90, 90, 45, 480, null])
    expect(['1:75', 'abc', '', '25h'].map(parseMinutes)).toEqual([null, null, null, null])
  })
  test('working time leaves out holidays and absences, half days count half', () => {
    // 21 to 31 December 2026: Monday to Thursday, Christmas Day on Friday, then Monday to Thursday.
    const week = [480, 480, 480, 480, 480, 0, 0]
    expect(workMinutes('2026-12-21', '2026-12-31', week, (d) => d === '2026-12-25', [{ start: '2026-12-28', end: '2026-12-28' }, { start: '2026-12-29', end: '2026-12-29', half: true }])).toEqual({ plan: 8 * 480, absent: 720 })
  })
  test('repeats keep the end of the month', () => {
    expect([nextDue('2026-01-31', 'month'), nextDue('2026-02-28', 'month'), nextDue('2026-01-15', 'quarter'), nextDue('2026-12-30', 'week')]).toEqual(['2026-02-28', '2026-03-31', '2026-04-15', '2027-01-06'])
    expect([nextPeriod('2026-12', 'month'), nextPeriod('2026', 'year')]).toEqual(['2027-01', '2027'])
  })
  test('a budget spread over months loses no minute', () => {
    const months = spreadBudget(1_000, '2026-01-01', '2026-03-31')
    expect([...months.keys()]).toEqual(['2026-01', '2026-02', '2026-03'])
    expect([...months.values()].reduce((a, b) => a + b)).toBe(1_000)
  })
})

describe('letters', () => {
  test('what is unknown stays visible, so nobody sends a gap', () => {
    const text = fill('{{anrede}}, bitte bis {{frist}}: {{grund}}', { anrede: 'Guten Tag', frist: '10.12.2026' })
    expect(text).toBe('Guten Tag, bitte bis 10.12.2026: [Begründung]')
    expect(gaps(`${text} [Anlage 1]`)).toEqual(['Begründung'])
  })
  test('our own letters use only placeholders that exist', () => {
    for (const t of standardLetters) expect(unknownPlaceholders(`${t.subject}\n${t.body}`)).toEqual([])
  })
  test('nobody is addressed wrongly when the salutation is not known', () => {
    expect(salutation({ name: 'Dr. Anke Weber', form: 'frau' })).toBe('Sehr geehrte Frau Dr. Weber')
    expect(salutation({ name: 'Jonas Brandt', form: 'herr' })).toBe('Sehr geehrter Herr Brandt')
    expect([salutation({ name: 'Anke Weber' }), salutation({ name: 'Brandt GmbH', form: 'herr' }), salutation(null)]).toEqual(Array(3).fill('Sehr geehrte Damen und Herren'))
  })
  test('lists, headings and signature lines', () => {
    expect(blocks('Guten Tag,\n\n- Inventur\n- Verträge\n\n1. Umfang\nWir beraten.\n\n[Unterschriftszeilen]').map((b) => b.kind)).toEqual(['text', 'list', 'head', 'text', 'signature'])
  })
})

test('the manual: procedures have unique keys, steps and nothing for the wrong legal form', () => {
  expect(new Set(standardProcedures.map((p) => p.key)).size).toBe(standardProcedures.length)
  for (const p of standardProcedures) expect(p.steps.length).toBeGreaterThan(3)
  const steps = [{ title: 'Alle' }, { title: 'Nur GmbH', forms: ['gmbh' as const] }]
  expect(stepsFor({ steps }, 'gbr').map((s) => s.title)).toEqual(['Alle'])
  expect(stepsFor({ steps }, 'gmbh')).toHaveLength(2)
})

test('every link of the manual leads to a page that exists', async () => {
  const known: string[] = []
  for (const file of new Bun.Glob('src/web/pages/*/index.tsx').scanSync('.')) known.push(...[...(await Bun.file(file).text()).matchAll(/path: '\/?([^':]+)'/g)].map((m) => m[1]!))
  for (const { link } of standardProcedures.flatMap((p) => p.steps)) if (link) expect(known).toContain(link.replace(/^\/m\/:clientId/, '').slice(1).split('?')[0]!)
})
