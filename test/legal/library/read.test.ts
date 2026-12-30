import { expect, test } from 'bun:test'
import { findCitation, findFileNumber, withoutCitation } from '../../../src/core/legal/library/citation.ts'
import { normPath, officialUrl, readContents, readLaw } from '../../../src/core/legal/library/law.ts'
import { readBfhFeed, readRuling } from '../../../src/core/legal/library/ruling.ts'
import list from '../../../src/data/recht/gesetze.json'
import { feed, ruling, ustg } from './samples.ts'

test('a law of gesetze-im-internet.de: paragraphs, lists, tables, headings, last change and changes to come', () => {
  const law = readLaw(ustg())
  expect(law).toMatchObject({ abbr: 'UStG', title: 'Umsatzsteuergesetz', issued: '1979-11-26', state: 'zuletzt geändert durch Art. 5 G v. 29.6.2026 I Nr. 197', pending: ['Änderung durch Art. 14 G v. 21.12.2026 I Nr. 408 mWv 1.1.2027 noch nicht berücksichtigt'] })
  expect(law.norms.map((n) => n.key)).toEqual(['§ 15a', '§ 17', '§ 19', '§§ 20 und 21', 'Anlage 1'])
  const [, changed, small, , table] = law.norms
  expect(changed!.section).toBe('Fünfter Abschnitt: Besteuerung')
  expect(small!.section).toBe('Sechster Abschnitt: Sonderregelungen')
  expect(changed!.text.split('\n')).toEqual(['(1) Hat sich die Bemessungsgrundlage für einen steuerpflichtigen Umsatz geändert, hat der Unternehmer den Steuerbetrag zu berichtigen.', '(2) Absatz 1 gilt sinngemäß, wenn', '\t1. das vereinbarte Entgelt uneinbringlich geworden ist.', '\t2.', '\t\ta) eine Anzahlung & mehr,', '\tweiter'])
  expect(table!.text).toBe('1 | Kartoffeln, frisch\n2 | Oliven m²')
  expect(() => readLaw('<html>404</html>')).toThrow('kein Gesetz')
})
test('addresses: our own, the ministry, and the folders of the starting list', () => {
  expect(['§ 15a', 'Art 3', 'Anlage 1', '§§ 20 und 21'].map(normPath)).toEqual(['15a', 'art-3', 'anlage-1', '20-und-21'])
  expect(officialUrl('ustg_1980', '§ 15a')).toBe('https://www.gesetze-im-internet.de/ustg_1980/__15a.html')
  expect(officialUrl('gg', 'Art 3')).toBe('https://www.gesetze-im-internet.de/gg/art_3.html')
  expect(officialUrl('rvg', 'Anlage 1')).toBe('https://www.gesetze-im-internet.de/rvg/')
  expect(readContents('<items><item>\n<title>Umsatz&amp;steuergesetz</title>\n<link>http://www.gesetze-im-internet.de/ustg_1980/xml.zip</link>\n</item><item><title>x</title><link>http://example.org/y/xml.zip</link></item></items>')).toEqual([{ slug: 'ustg_1980', title: 'Umsatz&steuergesetz' }])
  const slugs = list.groups.flatMap((g) => g.laws.map((l) => l[0]!))
  expect(new Set(slugs).size).toBe(slugs.length)
  expect([...list.suggested, ...list.suggestedLegal].filter((s) => !slugs.includes(s))).toEqual([])
})
test.each([
  ['§ 17 Abs. 2 UStG', { law: 'UStG', key: '§ 17', part: '2' }],
  ['Uneinbringlich nach §17 II Nr. 1 UStG, was tun?', { law: 'UStG', key: '§ 17', part: '2' }],
  ['ustg § 15 a (3)', { law: 'UStG', key: '§ 15a', part: '3' }],
  ['§ 288 Absatz 5 Satz 1 BGB', { law: 'BGB', key: '§ 288', part: '5' }],
  ['§§ 15, 15a UStG', { law: 'UStG', key: '§ 15', part: null }],
  ['§ 7 SGB IV', { law: 'SGB IV', key: '§ 7', part: null }],
  ['§ 48 UStDV', { law: 'UStDV', key: '§ 48', part: null }],
  ['Art. 3 GG', { law: 'GG', key: 'Art 3', part: null }],
  ['§ 1 Unbekanntes Gesetz', null], ['17 UStG', null], ['Vorsteuer', null],
])('quotation %s', (text, found) => expect(findCitation(text, ['UStG', 'UStDV', 'BGB', 'SGB IV', 'SGB V', 'GG'])).toEqual(found))
test.each([
  ['Vorsteuer § 15 Abs. 1 Satz 1 Nr. 1 UStG', 'Vorsteuer'], ['§ 17 Abs. 2 UStG', ''], ['UStG § 15a (3) Berichtigung', 'Berichtigung'], ['§ 17 II Nr. 1 UStG uneinbringlich', 'uneinbringlich'], ['§ 4 Nr. 8 Buchst. a UStG Kredit', 'Kredit'],
])('without the quotation %s', (text, rest) => expect(withoutCitation(text, 'UStG').trim().replace(/\s+/g, ' ')).toBe(rest))
test('file numbers of the federal courts', () => {
  for (const no of ['V R 7/24', 'II ZB 23/22', '1 BvR 2742/09', '8 AZR 1/24', 'B 12 KR 3/20 R', 'XI ZR 100/20', 'VIII R 6/19']) expect(findFileNumber(`Was sagt ${no}?`)).toBe(no)
  expect(findFileNumber('Rechnung 12/24 vom Mai')).toBeNull()
})
test('a decision of rechtsprechung-im-internet.de with headnote, parts and margin numbers', () => {
  expect(readRuling(ruling())).toEqual({
    docNo: 'STRE202610088', fileNumber: 'V R 7/24', court: 'BFH', panel: '5. Senat', date: '2026-02-12', kind: 'Urteil', ecli: 'ECLI:DE:BFH:2026:U.120226.VR7.24.0', norms: '§ 233a AO, § 17 UStG 2005', title: 'Vollverzinsung nach § 233a AO', headnote: 'Zinsen nach § 233a AO sind keine Strafe.',
    text: '# Tenor\nDie Revision wird zurückgewiesen.\n# Gründe\n[1] Die Klägerin berichtigte ihre Umsatzsteuer.', url: 'https://www.rechtsprechung-im-internet.de/jportal/?quelle=jlink&docid=STRE202610088&psml=bsjrsprod.psml&max=true',
  })
  expect(() => readRuling('<rechnung/>')).toThrow('keine Entscheidung')
})
test('new decisions in the feed of the Bundesfinanzhof; entries that lead elsewhere are left out', () => {
  expect(readBfhFeed(feed)).toMatchObject([{ docNo: 'STRE202610088', fileNumber: 'V R 7/24', court: 'BFH', date: null, published: '2026-05-07', title: 'Vollverzinsung nach § 233a AO und Unionsrecht', text: '' }])
})
