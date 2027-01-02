import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { signedDay } from '../../src/core/cash/tse/der.ts'
import { formatDate, localDay } from '../../src/core/dates.ts'
import { endOfDay } from '../../src/core/practice/ics.ts'
import { berlinDay } from '../../src/server/rows.ts'

const sql = new Database(':memory:')
const inSql = (at: string) => (sql.query(`SELECT ${berlinDay('at')} AS day FROM (SELECT ? AS at)`).get(at) as { day: string }).day

describe('the day of a stored moment', () => {
  test('is the one in Germany, in winter, in summer and when the clocks change', () => {
    const days: [string, string][] = [
      ['2026-12-31T22:59:59.999Z', '2026-12-31'], ['2026-12-31T23:00:00.000Z', '2027-01-01'], ['2026-12-31T23:10:00Z', '2027-01-01'],
      ['2026-07-14T21:59:59.999Z', '2026-07-14'], ['2026-07-14T22:00:00.000Z', '2026-07-15'],
      ['2026-03-28T22:30:00.000Z', '2026-03-28'], ['2026-03-29T22:30:00.000Z', '2026-03-30'],
      ['2026-10-24T22:30:00.000Z', '2026-10-25'], ['2026-10-25T22:30:00.000Z', '2026-10-25'],
      ['2028-02-28T23:30:00.000Z', '2028-02-29'],
    ]
    for (const [at, day] of days) expect([at, localDay(at), inSql(at)]).toEqual([at, day, day])
    expect(formatDate('2026-12-31T23:10:00.000Z')).toBe('01.01.2027')
  })

  test('a day and a time without a zone stay as they are', () => {
    for (const at of ['2026-12-31', '2026-12-31T23:30', '2026-12-31T23:30:00']) expect([localDay(at), inSql(at)]).toEqual(['2026-12-31', '2026-12-31'])
    expect(localDay('2026-12-31T23:30:00+01:00')).toBe('2026-12-31')
    expect(localDay('2026-12-31T18:30:00-05:00')).toBe('2027-01-01')
    expect([localDay(null), localDay(undefined), localDay(''), formatDate(null)]).toEqual([undefined, undefined, undefined, ''])
    expect(sql.query(`SELECT ${berlinDay('at')} AS day FROM (SELECT NULL AS at)`).get()).toEqual({ day: null })
    expect(localDay('2026-12-31T25:10:00Z')).toBe('2026-12-31')
  })

  test('a link lasts until the end of its day, and a till signs in UTC without saying so', () => {
    expect(['2027-01-14', '2027-07-14', '2027-03-28', '2027-10-31'].map((day) => [endOfDay(day), localDay(endOfDay(day))])).toEqual([
      ['2027-01-14T22:59:00.000Z', '2027-01-14'], ['2027-07-14T21:59:00.000Z', '2027-07-14'], ['2027-03-28T21:59:00.000Z', '2027-03-28'], ['2027-10-31T22:59:00.000Z', '2027-10-31'],
    ])
    expect([signedDay('2026-12-31T23:30:00'), signedDay('2026-12-31T22:30:00'), signedDay(null)]).toEqual(['2027-01-01', '2026-12-31', null])
  })

  test('the query and the program agree for every hour of three years', () => {
    const berlin = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' })
    const wrong: string[] = []
    for (let t = Date.UTC(2025, 11, 30); t < Date.UTC(2029, 0, 3); t += 3_600_000) {
      const at = new Date(t).toISOString()
      const day = berlin.format(t)
      if (localDay(at) !== day || inSql(at) !== day) wrong.push(at)
    }
    expect(wrong).toEqual([])
  })

  test('nobody cuts the day out of a stored moment', () => {
    const cut = /(At|\bat)[!)]*\??\.slice\(0, ?(7|10)\)|new Date\(\)\.toISOString\(\)\.slice\(0, ?(4|7|10)\)|new Date\(\)\.getFullYear\(\)/
    const query = /At\)*, ?1, ?(4|7|10)\)|date\('now'|strftime\('%Y'\)/
    // Sorting may take the stored time; what changed a table once stays as it ran.
    const fine = /ORDER BY COALESCE|const order = |^\s*["`]?(INSERT INTO|UPDATE|CREATE TRIGGER) /
    const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && f !== join('core', 'dates.ts'))
    const found = files.flatMap((f) => readFileSync(join('src', f), 'utf8').split('\n').flatMap((line, n) => ((cut.test(line.replace(/local(Day|Time)\([^()]*\)/g, 'day')) && !(f.startsWith('web') && line.includes('getFullYear'))) || (query.test(line) && !fine.test(line)) ? [`${f}:${n + 1}`] : [])))
    expect(found).toEqual([])
  })
})
