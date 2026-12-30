import { describe, expect, test } from 'bun:test'
import { allowances, countries, expiredDays, kmRate, rateFor, tripDays, type TripDay } from '../../src/core/hr/travel.ts'
import { eachDay } from '../../src/core/hr/days.ts'
import { weekday } from '../../src/core/dates.ts'

const total = (trip: Parameters<typeof allowances>[0]) => allowances(trip).map((d) => d.amount)
const de = (dates: string[], more: Record<string, Partial<TripDay>> = {}): TripDay[] => dates.map((date) => ({ date, country: 'Deutschland', ...more[date] }))

describe('§ 9 Abs. 4a EStG, BMF-Schreiben vom 22.12.2026', () => {
  test('Rn. 78 Beispiel 1: three days with two breakfasts, lunch and dinner given leave 22.40', () => {
    const days = de(['2026-03-02', '2026-03-03', '2026-03-04'], { '2026-03-03': { breakfast: true, lunch: true, dinner: true }, '2026-03-04': { breakfast: true } })
    expect(total({ start: '2026-03-02T09:00', end: '2026-03-04T17:00', days })).toEqual([1400, 0, 840])
  })
  test('Rn. 78 Beispiel 1, Abwandlung 1: the employee pays 6 euros for breakfast and 7 for lunch and dinner: 47.60', () => {
    const paid = { breakfast: 600, lunch: 700, dinner: 700 }
    const days = de(['2026-03-02', '2026-03-03', '2026-03-04'], { '2026-03-03': { breakfast: true, lunch: true, dinner: true, paidForMeals: paid }, '2026-03-04': { breakfast: true, paidForMeals: paid } })
    expect(total({ start: '2026-03-02T09:00', end: '2026-03-04T17:00', days })).toEqual([1400, 1960, 1400])
  })
  test('Rn. 78 Beispiel 2: one day from 5 to 22 with lunch and dinner given leaves nothing', () => {
    expect(total({ start: '2026-03-02T05:00', end: '2026-03-02T22:00', days: de(['2026-03-02'], { '2026-03-02': { lunch: true, dinner: true } }) })).toEqual([0])
  })
  test('Rn. 48 Beispiel 4: 17:00 to 1:30 without a bed counts for the first day', () => {
    expect(total({ start: '2026-03-02T17:00', end: '2026-03-03T01:30', overnight: false, days: de(['2026-03-02', '2026-03-03']) })).toEqual([1400, 0])
  })
  test('Rn. 48 Beispiel 2: 19:30 to 6:00 on the road counts for the second day', () => {
    expect(total({ start: '2026-03-02T19:30', end: '2026-03-03T06:00', overnight: false, days: de(['2026-03-02', '2026-03-03']) })).toEqual([0, 1400])
  })
  test('eight hours sharp are not enough', () => {
    expect(total({ start: '2026-03-02T08:00', end: '2026-03-02T16:00', days: de(['2026-03-02']) })).toEqual([0])
    expect(total({ start: '2026-03-02T08:00', end: '2026-03-02T16:01', days: de(['2026-03-02']) })).toEqual([1400])
  })
  test('Rn. 53 Beispiel 1: Berlin, Brussels, Amsterdam', () => {
    const days: TripDay[] = [
      { date: '2026-03-02', country: 'Deutschland' }, { date: '2026-03-03', country: 'Belgien' }, { date: '2026-03-04', country: 'Niederlande' }, { date: '2026-03-05', country: 'Niederlande' },
    ]
    const belgium = rateFor('2026-03-03', 'Belgien')
    const netherlands = rateFor('2026-03-04', 'Niederlande')
    expect(total({ start: '2026-03-02T20:00', end: '2026-03-05T22:30', days })).toEqual([1400, belgium.full, netherlands.full, netherlands.part])
  })
  test('letter on trips abroad 2027: Copenhagen on arrival with breakfast given leaves 37 euros', () => {
    const days: TripDay[] = [{ date: '2027-03-02', country: 'Dänemark', breakfast: true }, { date: '2027-03-03', country: 'Dänemark' }]
    expect(total({ start: '2027-03-02T10:00', end: '2027-03-03T20:00', days })[0]).toBe(3700)
  })
  test('Rn. 56 Beispiel 1: work on a site from 1 April, three months end on 30 June', () => {
    const work = [...eachDay('2026-04-01', '2026-08-31')].filter((d) => weekday(d) < 6)
    expect([...expiredDays(work)][0]).toBe('2026-07-01')
    // One day a week never starts the three months.
    expect(expiredDays(work.filter((d) => weekday(d) === 2)).size).toBe(0)
  })
  test('Satz 7: four weeks away start the three months again', () => {
    const work = [...eachDay('2026-04-01', '2026-09-30')].filter((d) => weekday(d) < 6 && (d < '2026-06-15' || d > '2026-07-13'))
    expect(expiredDays(work).size).toBe(0)
  })
})

describe('Sätze', () => {
  test('letters for 2025, 2026 and 2027', () => {
    expect(rateFor('2025-05-01', 'Schweiz', 'Genf')).toMatchObject({ full: 6600, part: 4400, night: 18600 })
    expect(rateFor('2026-05-01', 'Frankreich', 'Paris (auch Départements 77, 78, 91 bis 95)')).toMatchObject({ full: 5800, part: 3900, night: 15900 })
    expect(rateFor('2027-05-01', 'Frankreich')).toMatchObject({ full: 6600, part: 4400, night: 21400 })
    expect(rateFor('2027-05-01', 'Vereinigte Staaten von Amerika', 'Boston').full).toBe(10_400)
  })
  test('countries not in the letter take the rate of Luxembourg, small ones their neighbour', () => {
    expect(rateFor('2027-05-01', 'Haiti').full).toBe(5000)
    expect(rateFor('2027-05-01', 'Grenada').full).toBe(6600)
  })
  test('the next year uses the last letter and says so', () => {
    expect(rateFor('2028-05-01', 'Belgien')).toMatchObject({ provisional: true, full: 3600 })
    expect(rateFor('2026-05-01', 'Deutschland')).toMatchObject({ full: 2800, part: 1400, night: 2000, source: null, provisional: false })
  })
  test('kilometres', () => {
    expect([kmRate('2026-05-01', 'car'), kmRate('2026-05-01', 'other')]).toEqual([30, 20])
    expect(countries(2027)[0]!.country).toBe('Deutschland')
    expect(tripDays('2026-03-02T08:00', '2026-03-04T18:00')).toHaveLength(3)
  })
})
