import { describe, expect, test } from 'bun:test'
import { judge, type TownActivity } from '../../src/core/public/activities.ts'

const limits = { regular: 45_000_00, unit: 130_000_00, competition: 17_500_00 }
const plain: TownActivity = { turnover: 0, sovereign: false, assets: false, lease: false, competition: false, vatRule: '' }
const vat = (a: Partial<TownActivity>, old = false) => judge({ ...plain, ...a }, limits, old).vat
const state = (a: Partial<TownActivity>) => judge({ ...plain, ...a }, limits, false).state

describe('Tätigkeiten der Gemeinde', () => {
  test('§ 4 KStG: Umsatz über 45.000 Euro, Verpachtung, Vermögensverwaltung, Hoheitsbetrieb', () => {
    expect([state({ turnover: 45_000_00 }), state({ turnover: 45_000_01 }), state({ lease: true }), state({ assets: true, turnover: 90_000_00 }), state({ sovereign: true, turnover: 900_000_00 })]).toEqual(['small', 'business', 'business', 'assets', 'sovereign'])
  })
  test('§ 2b Abs. 1 und 2 UStG: öffentliche Gewalt bis 17.500 Euro ohne Prüfung, darüber mit', () => {
    expect([vat({ sovereign: true, turnover: 17_500_00 }), vat({ sovereign: true, turnover: 17_500_01 }), vat({ sovereign: true, turnover: 60_000_00, vatRule: 'noCompetition' }), vat({ sovereign: true, turnover: 60_000_00, vatRule: 'cooperation' })]).toEqual(['free', 'check', 'free', 'free'])
  })
  test('§ 2b Abs. 1 UStG: auf privatrechtlicher Grundlage ist die Gemeinde Unternehmerin, auch unter der Grenze und mit eigenem Vermögen', () => {
    expect([vat({ turnover: 1_000_00 }), vat({ assets: true, turnover: 1_000_00 }), vat({ assets: true, vatRule: 'exempt' })]).toEqual(['taxed', 'taxed', 'exempt'])
  })
  test('§ 2b Abs. 4 Nr. 5 UStG: Wasserversorgung immer, auch mit Gebührensatzung', () => expect(vat({ sovereign: true, turnover: 5_000_00, vatRule: 'annex' })).toBe('taxed'))
  test('§ 2 Abs. 3 UStG alter Fassung: nur Betriebe gewerblicher Art', () => {
    expect([vat({ turnover: 60_000_00 }, true), vat({ turnover: 10_000_00 }, true), vat({ assets: true, turnover: 60_000_00 }, true), vat({ sovereign: true, turnover: 60_000_00 }, true), vat({ turnover: 60_000_00, vatRule: 'exempt' }, true)]).toEqual(['taxed', 'free', 'free', 'free', 'exempt'])
  })
})
