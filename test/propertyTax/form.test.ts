import { expect, test } from 'bun:test'
import type { State } from '../../src/core/tax/est.ts'
import { type Declaration, entryAid, type Place } from '../../src/core/tax/property/form.ts'
import { emptyFacts, type Facts } from '../../src/core/tax/property/types.ts'

const place: Place = { street: 'Industriestraße 8', zip: '74523', place: 'Schwäbisch Hall', taxOffice: 'Finanzamt', fileNumber: '1', ownership: 2, parcels: [], owners: [] }
const main: Declaration = { reason: 'main', date: '2022-01-01', changedOn: null, changes: [], text: '' }
const rows = (state: State, facts: Facts) => entryAid(state, place, facts, main).flatMap((p) => p.rows)

test('no state form says built and unbuilt at once', () => {
  for (const state of ['BW', 'BY', 'HH', 'HE', 'NI', 'NW'] as State[]) for (const kind of ['business', 'single', 'vacant'] as const) {
    const facts = { ...emptyFacts(kind), ...(state === 'BW' ? { buildings: [] } : {}) }
    const said = rows(state, facts).map((r) => `${r.label} ${r.value}`).filter((t) => /bebaut/i.test(t))
    const vacant = said.filter((t) => /unbebaut/i.test(t)).length
    expect([state, kind, vacant > 0 && vacant < said.length]).toEqual([state, kind, false])
    if (state !== 'BW') expect([state, kind, vacant > 0]).toEqual([state, kind, kind === 'vacant'])
  }
})

// ELSTER help "Grundsteuer für Baden-Württemberg": the main form knows only Grundstück and Betrieb; "so kreuzen Sie Zeile 6 an"
test('Baden-Württemberg asks for a plot, not for its buildings', () => {
  const r = rows('BW', { ...emptyFacts('business'), buildings: [] })
  expect(r.find((x) => x.label === 'Art der wirtschaftlichen Einheit')?.value).toBe('Grundstück')
  expect(r.find((x) => x.label.startsWith('Überwiegend zu Wohnzwecken'))).toMatchObject({ line: '6', value: 'Nein' })
  expect(rows('BW', emptyFacts('farm')).find((x) => x.label === 'Art der wirtschaftlichen Einheit')?.value).toBe('Betrieb der Land- und Forstwirtschaft')
})
