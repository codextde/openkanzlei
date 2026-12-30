import { describe, expect, test } from 'bun:test'
import { emptyRow, matrixDue, rowGaps, subjectOf, takeOver } from '../../src/core/tax/reliefs/matrix.ts'

describe('Transaktionsmatrix, § 90 Abs. 3 Satz 2 Nr. 1 AO', () => {
  test('30 Tage nach Bekanntgabe der Prüfungsanordnung, Beispiel im Merkblatt des BMF vom 2.4.2025', () => {
    expect(matrixDue('2025-03-10', { state: 'NW' })).toBe('2025-04-09')
    // 30 days after 2025-04-02 is the first of May after a holiday weekend: 2 May 2025, a Friday.
    expect(matrixDue('2025-04-01', { state: 'NW' })).toBe('2025-05-02')
  })
  test('nennt, was nach dem Merkblatt noch fehlt', () => {
    const row = { ...emptyRow('a'), partner: 'Muster AG', state: 'CH', price: 100_00 }
    expect(rowGaps(row)).toEqual(['Vertragsgrundlage', 'Methode'])
    expect(rowGaps({ ...row, contract: 'Rahmenvertrag 2024', method: 'cost' })).toEqual([])
    expect(rowGaps({ ...row, contract: 'Rahmenvertrag 2024', method: 'cost', special: true })).toEqual(['Erläuterung zur Besteuerung'])
  })
  test('ein zweites Übernehmen ändert nur die Beträge', () => {
    const found = [{ partnerId: 7, account: '3100', subject: 'service' as const, detail: 'Fremdleistungen', partner: 'Muster AG', state: 'CH', side: 'receives' as const, price: 100_00 }]
    let n = 0
    const id = () => `n${++n}`
    const once = takeOver([], found, id).map((r) => ({ ...r, contract: 'Rahmenvertrag', detail: 'Montage' }))
    const twice = takeOver(once, [{ ...found[0]!, price: 150_00 }, { ...found[0]!, account: '8400', side: 'renders' }], id)
    expect(twice).toMatchObject([{ id: 'n1', price: 150_00, contract: 'Rahmenvertrag', detail: 'Montage' }, { id: 'n2', account: '8400', side: 'renders' }])
  })
  test('errät die Art aus dem Namen des Kontos', () => {
    expect(['Zinsaufwendungen', 'Lizenzgebühren', 'Miete unbeweglich', 'Wareneingang 19 %', 'Fremdleistungen'].map(subjectOf)).toEqual(['loan', 'licence', 'lease', 'goods', 'service'])
  })
})
