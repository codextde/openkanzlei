import { describe, expect, test } from 'bun:test'
import { lateFine, mustDisclose, publicationDocuments, shortenMedium, withheldNote } from '../../src/core/closing/disclosure.ts'
import { entityOf, legalFormKeys } from '../../src/core/closing/entity.ts'
import { noteBlocks } from '../../src/core/closing/notes.ts'

const keys = (size: 'kleinst' | 'klein' | 'mittel' | 'gross', legalForm: 'gmbh' | 'ag' | 'eg' | 'gmbh_co_kg' = 'gmbh') => publicationDocuments(size, entityOf({ legalForm }), { board: legalForm === 'ag' || legalForm === 'eg' }).map((d) => d.key)

describe('Umfang der Offenlegung', () => {
  test('§§ 325, 264a, 339 HGB: Kapitalgesellschaften und GmbH & Co. KG, nicht aber Einzelunternehmen und GbR', () => {
    expect(legalFormKeys.filter(mustDisclose).sort()).toEqual(['ag', 'eg', 'gmbh', 'gmbh_co_kg', 'ug'])
  })
  test('§ 326 HGB: Kleinst nur die Bilanz, klein Bilanz und Anhang, nie die GuV', () => {
    expect(keys('kleinst')).toEqual(['bilanz', 'unterBilanz'])
    expect(keys('klein')).toEqual(['bilanz', 'anhang'])
  })
  test('§ 325 Abs. 1 HGB: ab mittelgroß auch GuV, Lagebericht und Bestätigungsvermerk', () => {
    expect(keys('mittel')).toEqual(['bilanz', 'guv', 'anhang', 'lage', 'pruefung', 'verwendung'])
    expect(keys('gross')).toEqual(keys('mittel'))
    expect(keys('mittel', 'ag')).toEqual(['bilanz', 'guv', 'anhang', 'lage', 'aufsichtsrat', 'pruefung', 'verwendung'])
    expect(keys('mittel', 'gmbh_co_kg')).toEqual(['bilanz', 'guv', 'anhang', 'lage', 'pruefung'])
  })
  test('§ 339 HGB, § 58 Abs. 2 GenG: ab mittelgroß der Bericht des Aufsichtsrats, Bestätigungsvermerk nur bei großen, kein Beschluss', () => {
    expect(keys('klein', 'eg')).toEqual(['bilanz', 'anhang'])
    expect(keys('mittel', 'eg')).toEqual(['bilanz', 'guv', 'anhang', 'lage', 'aufsichtsrat'])
    expect(keys('gross', 'eg')).toEqual(['bilanz', 'guv', 'anhang', 'lage', 'aufsichtsrat', 'pruefung'])
  })
  test('§ 327 Nr. 1 HGB: Forderungen aus Lieferungen fallen weg, Sachanlagen und Bankschulden bleiben', () => {
    interface Node { id: string; children: Node[] }
    const node = (id: string, children: Node[] = []): Node => ({ id, children })
    expect(shortenMedium([node('aktiva.B', [node('aktiva.B.II.1'), node('aktiva.B.II.2')])])).toEqual([node('aktiva.B', [node('aktiva.B.II.2')])])
    const list = ['aktiva.A.I.2', 'aktiva.A.I.3', 'aktiva.A.II.4', 'passiva.B.3', 'passiva.C.2', 'passiva.C.4'].map((id) => node(id))
    expect(shortenMedium(list).map((n) => n.id)).toEqual(['aktiva.A.I.3', 'aktiva.A.II.4', 'passiva.C.2'])
  })
  test('§ 326 Abs. 1 Satz 2, § 327 Nr. 2 HGB: Angaben zur GuV bleiben bei kleinen im Haus, § 285 Nr. 8 a und 12 bei mittelgroßen', () => {
    expect(noteBlocks.filter((b) => withheldNote('klein', b)).every((b) => b.section === 'guv')).toBe(true)
    expect(noteBlocks.filter((b) => b.sizes.includes('mittel') && withheldNote('mittel', b)).map((b) => b.id).sort()).toEqual(['bil.sonstige_rueckstellungen', 'guv.ukv_material'])
    expect(noteBlocks.some((b) => withheldNote('gross', b))).toBe(false)
  })
  test('§ 335 Abs. 4 HGB: 500 €, 1.000 € oder 2.500 € nach verspäteter Einreichung', () => {
    expect([lateFine('kleinst', 'deposit'), lateFine('kleinst', 'publish'), lateFine('klein', 'publish'), lateFine('gross', 'publish')].map((f) => f.reduced)).toEqual([500_00, 1_000_00, 1_000_00, 2_500_00])
  })
})
