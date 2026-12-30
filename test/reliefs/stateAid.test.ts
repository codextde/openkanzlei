import { describe, expect, test } from 'bun:test'
import { type AidFacts, aidQuestions, aidState, besideCapital } from '../../src/core/tax/reliefs/stateAid.ts'

const facts = (p: Partial<AidFacts> = {}): AidFacts => ({ legal: 'kapges', size: 'small', young: false, covered: false, answers: { insolvency: false, halfLost: false, rescue: false, recovery: false }, ...p })
const keys = (p: Partial<AidFacts>) => aidQuestions(facts(p)).map((q) => q.key)

describe('Selbsterklärung zu staatlichen Beihilfen (Art. 2 Nr. 18 AGVO, Merkblatt 1139a)', () => {
  test('Fragen nach Rechtsform, Größe und Alter (Nr. 3.1)', () => {
    expect(keys({})).toEqual(['insolvency', 'halfLost', 'rescue', 'recovery'])
    expect(keys({ size: 'large' })).toContain('ratios')
    expect(keys({ young: true })).not.toContain('halfLost')
    expect(keys({ young: true, size: 'large' })).toContain('halfLost')
    expect(keys({ legal: 'einzel' })).not.toContain('halfLost')
  })
  test('offene Fragen und Ausschlussgründe', () => {
    expect(aidState(facts())).toEqual({ missing: [], reasons: [] })
    expect(aidState(facts({ size: null, answers: {} })).missing).toHaveLength(5)
    expect(aidState(facts({ answers: { insolvency: false, halfLost: true, rescue: false, recovery: false } })).reasons).toHaveLength(1)
  })
  test('Verlustübernahme hebt die Schwierigkeiten auf, nicht die Rückforderung (Nr. 3.3)', () => {
    const answers = { insolvency: false, halfLost: true, rescue: false, recovery: true }
    expect(aidState(facts({ covered: true, answers })).reasons).toEqual([expect.stringContaining('zurückgefordert')])
  })
  test('verlorenes Stammkapital nach der Rechnung in Nr. 3.2', () => {
    // Stammkapital 50.000, Rücklage 5.000, Verlustvortrag 22.000, Jahresfehlbetrag 9.000: Zwischensumme −26.000, mehr als die Hälfte von 50.000
    expect(besideCapital({ capital: 5_000_000, equity: 2_400_000 })).toEqual({ rest: -2_600_000, lost: true })
    expect(besideCapital({ capital: 5_000_000, equity: 2_500_000 })).toEqual({ rest: -2_500_000, lost: false })
  })
})
