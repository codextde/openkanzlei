import { describe, expect, test } from 'bun:test'
import { type ForeignItem, emptyForeign, emptyForeignItem, foreignProblems, foreignState } from '../../src/core/tax/reliefs/foreignHoldings.ts'
import { beneficialOwners, emptyHolder, emptyOwners, emptyPerson, type OwnerPerson, ownerProblems } from '../../src/core/tax/reliefs/beneficialOwners.ts'

const euro = (n: number) => n * 100

describe('§ 138 Abs. 2 AO, Mitteilung über das Ausland', () => {
  const item = (change: Partial<ForeignItem>): ForeignItem => ({ ...emptyForeignItem('1'), kind: 'corporation', name: 'Nord ApS', country: 'DK', city: 'Aarhus', date: '2026-03-01', activity: 'Handel', share: 5, cost: euro(100_000), ...change })
  const states = (...items: ForeignItem[]) => foreignState({ ...emptyForeign(), items }).map((x) => x.report)
  test('Nr. 1 und 2: Betriebe und Personengesellschaften immer', () => {
    expect(states(item({ kind: 'business' }), item({ kind: 'partnership', share: 1 }))).toEqual([true, true])
  })
  test('Nr. 3 Buchst. a: ab 10 Prozent, unmittelbar und mittelbar zusammen', () => {
    expect(states(item({ share: 9.99 }))).toEqual([false])
    expect(states(item({ share: 10 }))).toEqual([true])
    expect(states(item({ share: 6, indirect: 4 }))).toEqual([true])
    // Verkauf: es zählt der Anteil vor der Veräußerung
    expect(states(item({ event: 'end', before: 12, share: 0 }))).toEqual([true])
  })
  test('Nr. 3 Buchst. b: Anschaffungskosten aller Beteiligungen über 150.000 €', () => {
    expect(states(item({ cost: euro(75_000) }), item({ cost: euro(75_000) }))).toEqual([false, false])
    expect(states(item({ cost: euro(75_000) }), item({ cost: euro(75_000) + 1 }))).toEqual([true, true])
    expect(foreignState({ ...emptyForeign(), other: euro(60_000), items: [item({ cost: euro(100_000) })] })[0]!.report).toBe(true)
  })
  test('Satz 2: börsengehandelte Anteile unter 1 Prozent zählen nicht, auch nicht bei den Kosten', () => {
    expect(states(item({ share: 0.5, listed: true, cost: euro(500_000) }), item({ cost: euro(100_000) }))).toEqual([false, false])
  })
  test('Nr. 4 und Abs. 3: nur außerhalb von EU und EFTA', () => {
    expect(states(item({ kind: 'control', country: 'US' }), item({ kind: 'control', country: 'CH' }), item({ kind: 'control', country: 'FR' }))).toEqual([true, false, false])
  })
  test('die Art der wirtschaftlichen Tätigkeit gehört dazu', () => {
    expect(foreignProblems({ ...emptyForeign(), items: [item({ share: 25, activity: '' })] })).toEqual(['Nord ApS: Art der wirtschaftlichen Tätigkeit'])
  })
})

describe('§§ 3, 19 GwG, wirtschaftlich Berechtigte', () => {
  const person = (id: string, capital: number, change: Partial<OwnerPerson> = {}): OwnerPerson => ({ ...emptyPerson(id), first: id, name: 'Beispiel', birthDate: '1980-02-03', city: 'Kiel', nationalities: ['DE'], capital, ...change })
  const found = (o: Partial<ReturnType<typeof emptyOwners>>, foundation = false) => beneficialOwners({ ...emptyOwners(), ...o }, foundation).map((x) => [x.person.id, x.grounds.join('; ')])
  test('Abs. 2 Nr. 1 und 2: mehr als 25 Prozent, genau 25 genügen nicht', () => {
    expect(found({ persons: [person('A', 50), person('B', 25), person('C', 25, { votes: 25.1 })] })).toEqual([['A', '50 % der Kapitalanteile'], ['C', '25,1 % der Stimmrechte']])
  })
  test('mittelbar: Anteile einer Gesellschaft zählen ganz bei dem, der sie beherrscht', () => {
    // A hält 20 % selbst und 80 % an der Holding, die 10 % hält: 20 + 10 = 30 %
    expect(found({ persons: [person('A', 20), person('B', 20)], holders: [{ ...emptyHolder('h'), name: 'Holding GmbH', capital: 10, by: 'A' }] })).toEqual([['A', '30 % der Kapitalanteile, davon 10 % über Holding GmbH']])
  })
  test('Nr. 3: Kontrolle auf andere Weise', () => {
    expect(found({ persons: [person('A', 10, { control: 'Darf den Geschäftsführer bestellen' }), person('B', 90)] }).map(([id]) => id)).toEqual(['A', 'B'])
  })
  test('Satz 5: findet sich niemand, gelten die gesetzlichen Vertreter, mit Begründung', () => {
    const o = { ...emptyOwners(), persons: [person('A', 20, { manager: true }), person('B', 20)] }
    expect(beneficialOwners(o, false)).toMatchObject([{ person: { id: 'A' }, fictive: true }])
    expect(ownerProblems(o, false, '2026-12-31')).toEqual(['Warum niemand sonst wirtschaftlich berechtigt ist'])
    expect(ownerProblems({ ...o, why: 'none' }, false, '2026-12-31')).toEqual([])
  })
  test('hinter einer Gesellschaft mit mehr als 25 Prozent muss jemand gesucht werden', () => {
    const o = { ...emptyOwners(), persons: [person('A', 70)], holders: [{ ...emptyHolder('h'), name: 'Holding GmbH', capital: 30 }] }
    expect(ownerProblems(o, false, '2026-12-31')).toEqual(['Holding GmbH: Wer sie beherrscht'])
  })
  test('Abs. 3: bei Stiftungen zählt die Funktion, nicht der Anteil', () => {
    expect(found({ persons: [person('A', 0, { role: 'board' }), person('B', 0, { role: 'beneficiary' }), person('C', 0)] }, true)).toEqual([['A', 'Mitglied des Vorstands'], ['B', 'Begünstigter']])
  })
  test('§ 19 Abs. 1: Name, Geburtsdatum, Wohnort und Staatsangehörigkeiten', () => {
    expect(ownerProblems({ ...emptyOwners(), persons: [person('A', 100, { birthDate: null, nationalities: [] })] }, false, '2026-12-31')).toEqual(['A Beispiel: Geburtsdatum, Staatsangehörigkeiten'])
  })
  test('§ 19 Abs. 1 Nr. 2, § 59 Abs. 16: der Geburtsort ist ab 10. Juli 2027 Pflicht, vorher freiwillig', () => {
    const without = { ...emptyOwners(), persons: [person('A', 100)] }
    expect(ownerProblems(without, false, '2027-07-09')).toEqual([])
    expect(ownerProblems(without, false, '2027-07-10')).toEqual(['A Beispiel: Geburtsort'])
    expect(ownerProblems({ ...emptyOwners(), persons: [person('A', 100, { birthPlace: 'Husum' })] }, false, '2027-07-10')).toEqual([])
  })
})
