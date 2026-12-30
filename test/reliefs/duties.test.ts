import { describe, expect, test } from 'bun:test'
import { type DutyFacts, dutyIds, dutyInfo, duties, type DutyId, questionsOf } from '../../src/core/tax/reliefs/duties.ts'

const euro = (n: number) => Math.round(n * 100)
const million = (n: number) => euro(n * 1_000_000)
const base = { year: 2026, fyEnd: '2026-12-31', legalForm: 'gmbh' as const, today: '2026-12-29' }
const duty = (id: DutyId, answers: DutyFacts, over: Partial<typeof base> = {}) => duties({ ...base, ...over, answers }).find((d) => d.id === id)!
const dates = (id: DutyId, answers: DutyFacts, over: Partial<typeof base> = {}) => duty(id, answers, over).dates.map((d) => d.due)

describe('Konzerne', () => {
  test('§ 138a AO: ab 750 Mio. € im Vorjahr, ein Jahr nach dem Wirtschaftsjahr', () => {
    const parent = { group: 'parent', foreignUnit: true, groupTurnover: million(750) }
    expect(duty('cbcr', parent)).toMatchObject({ state: 'duty', dates: [{ due: '2027-12-31' }] })
    expect(duty('cbcr', { ...parent, groupTurnover: million(750) - 1 }).state).toBe('none')
    expect(duty('cbcr', { ...parent, foreignUnit: false }).state).toBe('none')
    expect(duty('cbcr', { group: 'none' }).state).toBe('none')
    expect(duty('cbcr', { group: 'parent', foreignUnit: true }).state).toBe('ask')
    expect(duty('cbcr', { ...parent, group: 'member' }).state).toBe('light')
    expect(dates('cbcr', parent, { fyEnd: '2026-06-30' })).toEqual(['2027-06-30'])
  })
  test('MinStG: Mitteilung nach zwei Monaten, Bericht nach 15 Monaten, beim ersten Mal nach 18', () => {
    expect(dates('mintax', { group: 'parent', groupTwoYears: true, minTaxFirst: false })).toEqual(['2027-02-28', '2028-03-31', '2028-03-31'])
    expect(dates('mintax', { group: 'parent', groupTwoYears: true, minTaxFirst: true })).toEqual(['2027-02-28', '2028-06-30', '2028-06-30'])
    expect(dates('mintax', { group: 'parent', groupTwoYears: true, minTaxFirst: false }, { year: 2024, fyEnd: '2024-12-31' })).toEqual(['2025-02-28', '2026-06-30', '2026-06-30'])
    expect(duty('mintax', { group: 'parent', groupTwoYears: false }).state).toBe('none')
  })
  test('§ 90 Abs. 3 AO: vereinfacht bis 6 Mio. € Waren und 600.000 € Leistungen, Stammdokumentation ab 100 Mio. €', () => {
    const small = { relatedAbroad: true, relatedGoods: million(6), relatedServices: euro(600_000), group: 'member', turnoverBefore: million(20) }
    expect(duty('pricing', small).state).toBe('light')
    expect(duty('pricing', { ...small, relatedGoods: million(6) + 1 }).state).toBe('duty')
    expect(duty('pricing', { ...small, relatedServices: euro(600_000) + 1 }).why).not.toContain('Stammdokumentation')
    expect(duty('pricing', { ...small, relatedServices: euro(600_001), turnoverBefore: million(100) }).why).toContain('Stammdokumentation')
    expect(dates('pricing', { ...small, relatedGoods: million(7), auditOrder: '2026-11-10' })).toEqual(['2026-12-10'])
    expect(duty('pricing', { relatedAbroad: false }).state).toBe('none')
  })
})

describe('Ausland', () => {
  test('DAC6: 30 Tage, Kennzeichen des § 138e Abs. 1 nur mit steuerlichem Hauptvorteil', () => {
    const a = { arrangement: true, hallmark: 'a', mainBenefit: true, arrangementOn: '2026-12-10' }
    expect(duty('dac6', a)).toMatchObject({ state: 'duty', dates: [{ due: '2027-01-09' }] })
    expect(duty('dac6', { ...a, mainBenefit: false }).state).toBe('none')
    expect(duty('dac6', { ...a, hallmark: 'b', mainBenefit: null }).state).toBe('duty')
    expect(duty('dac6', { ...a, hallmark: 'none' }).state).toBe('none')
    expect(duty('dac6', { arrangement: true }).state).toBe('ask')
  })
  test('§ 138 Abs. 2 AO: 10 % oder mehr als 150.000 €, spätestens nach 14 Monaten', () => {
    expect(duty('foreign', { foreign: 'business' })).toMatchObject({ state: 'duty', dates: [{ due: '2028-02-29' }] })
    const shares = { foreign: 'corporation', foreignShare: 5, foreignCost: euro(150_000), foreignListed: false }
    expect(duty('foreign', shares).state).toBe('none')
    expect(duty('foreign', { ...shares, foreignShare: 10 }).state).toBe('duty')
    expect(duty('foreign', { ...shares, foreignCost: euro(150_000) + 1 }).state).toBe('duty')
    expect(duty('foreign', { ...shares, foreignCost: euro(500_000), foreignShare: 0.5, foreignListed: true }).state).toBe('none')
    expect(duty('foreign', { ...shares, foreignCost: euro(500_000), foreignShare: 1, foreignListed: true }).state).toBe('duty')
    expect(duty('foreign', { foreign: 'none' }).state).toBe('none')
  })
  test('Intrastat je Richtung, zehnter Arbeitstag des Folgemonats', () => {
    // January 2027: New Year is a holiday, so working days run 4.–8., 11.–15.
    expect(duty('intrastat', { arrivals: million(3) + 1, dispatches: 0 })).toMatchObject({ state: 'duty', dates: [{ due: '2027-01-15' }] })
    expect(duty('intrastat', { arrivals: million(3), arrivalsBefore: million(3), dispatches: million(1), dispatchesBefore: million(1) }).state).toBe('none')
    expect(duty('intrastat', { arrivals: 0, dispatches: 0, dispatchesBefore: million(1) + 1 }).why).toContain('Versendungen')
    expect(duty('intrastat', {}).state).toBe('ask')
  })
})

describe('Register und Umwelt', () => {
  test('Plattform: 31. Januar', () => {
    expect(dates('platform', { platform: true })).toEqual(['2027-01-31'])
    expect(duty('platform', { platform: false }).state).toBe('none')
  })
  test('Verpackungen: Vollständigkeitserklärung ab 80, 50 oder 30 Tonnen, darunter Jahresmeldung unter 10 Tonnen', () => {
    expect(dates('packaging', { packaging: 'system', packGlass: 0, packPaper: 50, packOther: 0 })).toEqual(['2027-05-15'])
    expect(dates('packaging', { packaging: 'system', packGlass: 79, packPaper: 49, packOther: 29 })).toEqual([])
    expect(dates('packaging', { packaging: 'system', packGlass: 0, packPaper: 9.9, packOther: 0 })).toEqual(['2027-06-01'])
    expect(duty('packaging', { packaging: 'other' })).toMatchObject({ state: 'duty', dates: [] })
    expect(duty('packaging', { packaging: 'none' }).state).toBe('none')
  })
  test('Einwegkunststoff: Prüfung ab 100 kg', () => {
    expect(duty('plastic', { plastic: true, plasticKg: 99 })).toMatchObject({ state: 'duty', dates: [{ due: '2027-05-15' }] })
    expect(duty('plastic', { plastic: true, plasticKg: 99 }).why).toContain('ohne Prüfung')
    expect(duty('plastic', { plastic: true, plasticKg: 100 }).why).toContain('geprüft')
  })
  test('Transparenzregister nach Rechtsform', () => {
    expect(duty('owners', {}).state).toBe('duty')
    expect(duty('owners', { ownersReported: true }).state).toBe('light')
    expect(duty('owners', {}, { legalForm: 'einzelunternehmen' as never }).state).toBe('none')
    expect(duty('owners', {}, { legalForm: 'gbr' as never }).state).toBe('ask')
    expect(duty('owners', { registered: true }, { legalForm: 'gbr' as never }).state).toBe('duty')
    expect(duty('owners', {}, { legalForm: 'verein' as never }).state).toBe('light')
  })
})

test('jede Pflicht nennt Schwelle, Paragraf, Behörde, Form und Fassung', () => {
  for (const id of dutyIds) {
    const d = dutyInfo(id)
    for (const text of [d.title, d.law, d.version, d.threshold, d.authority, d.form]) expect(text.length).toBeGreaterThan(3)
    expect(questionsOf(id, 'gmbh').length).toBeGreaterThan(0)
  }
})
