import { describe, expect, test } from 'bun:test'
import { abroadFindings, decreeCheck, socialCheck, treatyCheck } from '../../src/core/payroll/abroadCheck.ts'
import { abroadLaw, countryName, hasTreaty, newAbroad, newStay, type Stay, stateRules } from '../../src/core/payroll/abroadKinds.ts'
import { zRecord } from '../../src/core/payroll/record.ts'

const stay = (country: string, start: string, end: string, more: Partial<Stay> = {}): Stay => ({ ...newStay(start, end), country, bears: 'home', establishment: 'no', ...more })
const check = (stays: Stay[], n = 0) => treatyCheck(stays, stays[n]!)!

describe('183-Tage-Regel, BMF 12.12.2023, BStBl I S. 2179', () => {
  test('Rn. 126: Spanien, jeder Zeitraum von zwölf Monaten', () => {
    const stays = [stay('ES', '2001-04-01', '2001-04-20'), stay('ES', '2001-08-01', '2001-10-29'), stay('ES', '2002-04-25', '2002-07-31', { away: 1 })]
    expect(check(stays, 0)).toMatchObject({ result: 'home', days: 110 })
    expect(check(stays, 1)).toMatchObject({ result: 'abroad', days: 187, from: '2001-08-01', to: '2002-07-31' })
    expect(check(stays, 2)).toMatchObject({ result: 'abroad', days: 187 })
  })
  test('Rn. 131: Schweden, das Kalenderjahr', () => expect(check([stay('SE', '2001-10-01', '2002-05-31')])).toMatchObject({ result: 'home', days: 151 }))
  test('Ägypten (BGBl. 1990 II S. 278) und Ukraine (BGBl. 1996 II S. 498), Art. 15 Abs. 2: „während des betreffenden Kalenderjahrs“', () => {
    for (const land of ['EG', 'UA']) expect(check([stay(land, '2025-10-01', '2026-05-31')])).toMatchObject({ result: 'home', days: 151 })
  })
  test('Rn. 132: Indien, das Steuerjahr ab April', () => expect(check([stay('IN', '2002-01-01', '2002-07-31')])).toMatchObject({ result: 'home', days: 122, from: '2002-04-01', to: '2003-03-31' }))
  test('Rn. 113, 114: Wochenenden zählen nur bei Anwesenheit, in Belgien immer, in Dänemark nie (Rn. 117 bis 123)', () => {
    // Four weeks from Monday to Friday.
    const four = (country: string, weekendsHome: boolean) => check([stay(country, '2026-03-02', '2026-03-27', { weekendsHome })]).days
    expect([four('ES', false), four('ES', true), four('BE', true), four('DK', false)]).toEqual([26, 20, 26, 20])
  })
  test('Rn. 101: Arbeitslohn aus dem Einsatzland oder eine Betriebsstätte dort genügt ab dem ersten Tag', () => {
    expect(check([stay('ES', '2026-03-02', '2026-03-27', { bears: 'host' })]).result).toBe('abroad')
    expect(check([stay('ES', '2026-03-02', '2026-03-27', { establishment: 'yes' })]).result).toBe('abroad')
    expect(check([stay('ES', '2026-03-02', '2026-03-27', { bears: 'unknown' })]).result).toBe('open')
  })
  test('nicht geprüfter Zeitraum, Anrechnung statt Freistellung, eigene Grenze', () => {
    expect(check([stay('BY', '2026-01-01', '2026-03-27')]).reasons.join()).toContain('nicht geprüft')
    // The agreement with Jersey leaves wages out (Art. 3, 6 to 8).
    expect(treatyCheck([stay('JE', '2026-01-01', '2026-03-27')], stay('JE', '2026-01-01', '2026-03-27'))).toBeNull()
    expect(check([stay('NO', '2026-01-01', '2026-11-30')])).toMatchObject({ result: 'abroad', credit: true })
    expect(check([stay('EC', '2026-01-01', '2026-06-30')])).toMatchObject({ result: 'abroad', days: 181 })
    expect(treatyCheck([stay('BR', '2026-01-01', '2026-06-30')], stay('BR', '2026-01-01', '2026-06-30'))).toBeNull()
  })
  test('Staatenliste: Stand der Abkommen am 1. Januar 2026', () => {
    expect(['CH', 'US', 'TR', 'CN'].map(hasTreaty)).toEqual([true, true, true, true])
    expect(['AE', 'BR', 'HK', 'SA', 'CL', 'NG'].map(hasTreaty)).toEqual([false, false, false, false, false, false])
    for (const code of Object.keys(abroadLaw.staaten)) expect(countryName(code)).not.toBe(code)
    for (const r of Object.values(abroadLaw.staaten)) if (r.steuerjahrAb) expect(r.frist).toBe('steuerjahr')
    expect(stateRules('IR').steuerjahrAb).toBe('03-21')
  })
})

describe('Auslandstätigkeitserlass, BMF 10.06.2022, BStBl I S. 997', () => {
  const plant = (more: Partial<Stay> = {}) => stay('BR', '2026-02-01', '2026-05-15', { activity: 'plant', foreignTax: true, ...more })
  const ok = (stays: Stay[]) => decreeCheck(stays, stays[0]!).result
  test('drei Monate, begünstigte Tätigkeit, Steuer von mindestens 10 %', () => {
    expect(ok([plant()])).toBe('yes')
    expect(ok([plant({ end: '2026-04-20' })])).toBe('no')
    expect(ok([plant({ activity: 'none' })])).toBe('no')
    expect(ok([plant({ foreignTax: false })])).toBe('no')
    expect(ok([plant({ country: 'ES' })])).toBe('no')
  })
  test('eine Rückkehr bis zu zehn Tagen unterbricht die Frist nicht', () => {
    const back = (days: string) => [plant({ end: '2026-03-20' }), plant({ start: days, end: '2026-05-10' })]
    expect(ok(back('2026-03-31'))).toBe('yes')
    expect(ok(back('2026-04-01'))).toBe('no')
  })
})

describe('Sozialversicherung', () => {
  test('EU bis 24 Monate, Abkommen nach seiner Frist, sonst nur § 4 SGB IV', () => {
    expect(socialCheck(stay('FR', '2026-01-01', '2027-12-31'))).toMatchObject({ over: false, proof: 'A1-Bescheinigung' })
    expect(socialCheck(stay('FR', '2026-01-01', '2028-01-01'))).toMatchObject({ over: true })
    expect(socialCheck(stay('KR', '2026-01-01', '2028-01-31'))).toMatchObject({ over: true, proof: 'Entsendebescheinigung nach dem Abkommen' })
    expect(socialCheck(stay('TR', '2026-01-01', '2030-12-31')).over).toBe(false)
    expect(socialCheck(stay('AE', '2026-01-01', '2026-12-31'))).toMatchObject({ over: false, proof: null })
  })
})

test('Hinweise im Stammblatt', () => {
  const texts = (s: Partial<Stay>) => abroadFindings(zRecord.parse({ firstName: 'A', lastName: 'B', start: '2025-01-01', abroad: newAbroad([stay('ES', '2026-03-02', '2026-03-27', { proof: true, ...s })]) }), '2026-06').map((f) => `${f.level}: ${f.text}`)
  expect(texts({})).toEqual([])
  expect(texts({ tax: 'treaty', establishment: 'yes' })[0]).toContain('Freistellungsbescheinigung')
  expect(texts({ tax: 'treaty' })[0]).toContain('bleibt der Lohn in Deutschland steuerpflichtig')
  expect(texts({ proof: false })[0]).toContain('A1-Bescheinigung')
  expect(texts({ end: '2026-02-01' })[0]).toStartWith('stop')
  expect(texts({ end: '2026-10-31' })[0]).toContain('183')
})
