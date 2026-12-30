import { describe, expect, test } from 'bun:test'
import { hardshipsOf, keyDate, noticeDue, payments, remission, remissionDue, remissionKinds, remissionLaw, rhythmAllowed, splitBase, usualRhythm } from '../../src/core/tax/property/procedure.ts'

test('§ 222 Abs. 4 BewG: a change counts from the next 1 January', () => {
  expect([keyDate('2026-01-01'), keyDate('2026-12-31')]).toEqual(['2027-01-01', '2027-01-01'])
})
test('§ 228 Abs. 2 BewG and the state laws: report until 31 March', () => {
  expect(noticeDue('2026-06-10', 'NW')).toEqual({ due: '2027-03-31', law: '§ 228 Abs. 2 BewG' })
  expect(noticeDue('2026-06-10', 'BW')).toEqual({ due: '2027-03-31', law: '§ 22 Abs. 2 LGrStG' })
  expect(noticeDue('2026-06-10', 'BY').law).toBe('Art. 6 Abs. 5 BayGrStG')
  // 31 March 2029 is the Saturday before Easter, so the time ends on Tuesday after (§ 108 Abs. 3 AO)
  expect(noticeDue('2028-06-10', 'HE').due).toBe('2029-04-03')
})
test('§ 28 Abs. 1 GrStG: four payments, weekend moved to the next workday', () => {
  expect(payments(31_850, 2026, 'quarter', 'BW')).toEqual([
    { due: '2026-02-16', amount: 7963 }, { due: '2026-05-15', amount: 7963 }, { due: '2026-08-17', amount: 7962 }, { due: '2026-11-16', amount: 7962 },
  ])
  expect(payments(0, 2026, 'quarter', 'BW')).toEqual([])
})
test('§ 28 Abs. 2 and 3 GrStG: small amounts and one payment on 1 July', () => {
  expect(payments(1500, 2027, 'single', 'NW')).toEqual([{ due: '2027-08-16', amount: 1500 }])
  expect(payments(3000, 2027, 'half', 'NW').map((p) => p.amount)).toEqual([1500, 1500])
  expect(payments(80_000, 2026, 'yearly', 'NW')).toEqual([{ due: '2026-07-01', amount: 80_000 }])
  expect([rhythmAllowed('single', 1500), rhythmAllowed('single', 1501), rhythmAllowed('half', 3000), rhythmAllowed('half', 3001)]).toEqual([true, false, true, false])
  // § 10 HmbGrStG: by law in Hamburg, elsewhere only when the municipality says so
  expect([usualRhythm('HH', 1500), usualRhythm('HH', 3000), usualRhythm('HH', 3001), usualRhythm('NW', 1000)]).toEqual(['single', 'half', 'quarter', 'quarter'])
})
const input = { normal: 0, actual: 0, idle: 0, ownShare: 0 }
// A 34.3 AEGrStG: 20.000 € usual rent, 5.000 € received: 75 % less, 25 % of the tax
test('§ 34 Abs. 1 GrStG: 25 % above a loss of 50 %, 50 % at a full loss', () => {
  const at = (actual: number) => remission({ ...input, kind: 'rent', normal: 2_000_000, actual }, 100_000)
  expect(at(500_000)).toEqual({ loss: 75, percent: 25, amount: 25_000 })
  expect(at(1_000_000)).toEqual({ loss: 50, percent: 0, amount: 0 })
  expect(at(999_800)).toEqual({ loss: 50.01, percent: 25, amount: 25_000 })
  expect(at(0)).toEqual({ loss: 100, percent: 50, amount: 50_000 })
  expect(at(2_100_000).loss).toBe(0)
})
// A 34.3 Abs. 3 AEGrStG: flats 45 % less at 40 % of the value, shop 55 % less at 60 %: 18 + 33 = 51 %
test('§ 34 Abs. 2 and 3 GrStG: own business and mixed use', () => {
  expect(remission({ kind: 'mixed', normal: 2_000_000, actual: 1_100_000, idle: 55, ownShare: 60 }, 80_000)).toEqual({ loss: 51, percent: 25, amount: 20_000 })
  expect(remission({ ...input, kind: 'own', idle: 50 }, 80_000).percent).toBe(0)
})
test('§ 32 GrStG: full remission when the costs exceed the yield', () => {
  expect(remission({ ...input, kind: 'culture', normal: 500_000, actual: 200_000 }, 80_000).amount).toBe(80_000)
  expect(remission({ ...input, kind: 'culture', normal: 500_000, actual: 500_000 }, 80_000).amount).toBe(0)
})
test('§ 35 Abs. 2 GrStG: request until 31 March of the next year; Baden-Württemberg has no § 34', () => {
  expect(remissionDue(2026, 'NW')).toBe('2027-03-31')
  expect(remissionKinds('BW', false)).toEqual(['culture'])
  expect(remissionKinds('NW', false)).toContain('rent')
  expect(remissionKinds('BW', true)).toContain('farm')
})

describe('§ 22 GrStG: Zerlegung auf mehrere Gemeinden', () => {
  const split = (full: number, ...sizes: number[]) => splitBase(full, sizes.map((size) => ({ place: '', size })))
  test('nach der Fläche, ohne einen Cent zu verlieren', () => {
    expect(split(100_00, 6000, 4000)).toEqual([60_00, 40_00])
    expect(split(100_00, 1, 1, 1)).toEqual([33_34, 33_33, 33_33])
  })
  test('Anteile unter 25 € gehen an die Gemeinde mit dem größten Anteil (Abs. 4)', () => {
    expect(split(100_00, 7000, 2000, 1000)).toEqual([100_00, 0, 0])
    expect(split(120_00, 30, 50, 20)).toEqual([36_00, 84_00, 0])
    expect(split(100_00, 75, 25)).toEqual([75_00, 25_00])
  })
})

describe('Erweiterter Erlass in Bayern und Hamburg', () => {
  const input = { kind: 'hardship' as const, normal: 0, actual: 0, ownShare: 0 }
  test('§ 8 Abs. 1 HmbGrStG, Beispiel 1 in A H 8 Abs. 3 Nr. 4 AEHmbGrStG: 20 % von 1.000 € Messbetrag des Gebäudes', () => {
    // Messbetrag 1.200 € with 200 € for the land, rate 975 %: tax 11.700 €, waived is the tax on 200 €, 1.950 €.
    expect(remission({ ...input, idle: 20, hardship: 'barred' }, 11_700_00, { base: 1_000_00, full: 1_200_00 })).toEqual({ loss: 20, percent: 20, amount: 1_950_00 })
  })
  test('Art. 8 BayGrStG: die ganze Steuer, der Satz liegt im Ermessen der Gemeinde', () => {
    expect(remission({ ...input, idle: 40, hardship: 'life' }, 800_00).amount).toBe(320_00)
  })
  test('nur in diesen beiden Ländern', () => {
    expect((['BY', 'HH', 'NW', 'BW'] as const).map((s) => remissionKinds(s, false).includes('hardship'))).toEqual([true, true, false, false])
    expect(hardshipsOf('BY')).not.toContain('barred')
    expect([remissionLaw('BY', 'hardship'), remissionLaw('HH', 'hardship')]).toEqual(['Art. 8 BayGrStG', '§ 8 HmbGrStG'])
  })
})
