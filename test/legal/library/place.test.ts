import { expect, test } from 'bun:test'
import { findPeriod } from '../../../src/core/legal/library/period.ts'
import { findLetterDate, findPlace, quotedAt, type Work, withoutPlace } from '../../../src/core/legal/library/place.ts'

const work = (w: Partial<Work> & Pick<Work, 'slug' | 'abbr' | 'kind'>): Work => ({ issuer: '', issued: null, fileNumber: '', ...w })
const ustg = work({ slug: 'ustg_1980', abbr: 'UStG', kind: 'federal' })
const ao = work({ slug: 'ao_1977', abbr: 'AO', kind: 'federal' })
const kag = work({ slug: 'kag-nrw', abbr: 'KAG NRW', kind: 'state' })
const ustae = work({ slug: 'ustae', abbr: 'UStAE', kind: 'decree', issuer: 'BMF' })
const aeao = work({ slug: 'aeao', abbr: 'AEAO', kind: 'decree', issuer: 'BMF' })
const lstr = work({ slug: 'lstr', abbr: 'LStR', kind: 'decree' })
const invoice = work({ slug: 'bmf-1', abbr: 'BMF v. 15.10.2024', kind: 'letter', issuer: 'BMF', issued: '2024-10-15', fileNumber: 'III C 2 - S 7287-a/23/10001 :007' })
const gobd = work({ slug: 'gobd', abbr: 'GoBD', kind: 'letter', issuer: 'BMF', issued: '2019-11-28', fileNumber: 'IV A 4 - S 0316/19/10003 :001' })
const ofd = work({ slug: 'ofd', abbr: 'OFD Frankfurt am Main v. 3.2.2025', kind: 'letter', issuer: 'OFD Frankfurt am Main', issued: '2025-02-03' })
const all = [ustg, ao, kag, ustae, aeao, lstr, invoice, gobd, ofd]
const place = (text: string) => {
  const p = findPlace(text, all)
  return p && [p.works.map((w) => w.slug).join('+'), p.key, p.part]
}

test('laws, decrees and letters are found the way people quote them', () => {
  expect(place('§ 17 Abs. 2 UStG')).toEqual(['ustg_1980', '§ 17', '2'])
  expect(place('Beitragspflicht nach § 8 Abs. 1 KAG NRW')).toEqual(['kag-nrw', '§ 8', '1'])
  expect(place('Abschn. 15.2a Abs. 2 UStAE')).toEqual(['ustae', 'Abschn. 15.2a', '2'])
  expect(place('Abschnitt 4.14.1 UStAE')).toEqual(['ustae', 'Abschn. 4.14.1', null])
  expect(place('A 15.2a UStAE')).toEqual(['ustae', 'Abschn. 15.2a', null])
  expect(place('AEAO zu § 122 Nr. 1.7')).toEqual(['aeao', 'zu § 122', '1.7'])
  expect(place('AEAO zu § 122 AO, Nr. 1.7')).toEqual(['aeao', 'zu § 122', '1.7'])
  expect(place('R 8.1 Abs. 5 LStR')).toEqual(['lstr', 'R 8.1', '5'])
  expect(place('§ 122 AO')).toEqual(['ao_1977', '§ 122', null])
})
test('a letter is found by issuer and date, by its file number and by its short name', () => {
  for (const text of ['BMF v. 15.10.2024, Rz. 12', 'BMF-Schreiben vom 15. Oktober 2024, Rn. 12 zu § 14 UStG', 'BMF, Schreiben v. 15.10.24, III C 2, Tz. 12', 'III C 2 - S 7287-a/23/10001, Rz. 12']) expect(place(text)).toEqual(['bmf-1', 'Rz. 12', null])
  expect(place('GoBD Rz. 100')).toEqual(['gobd', 'Rz. 100', null])
  expect(place('Rz. 100 der GoBD')).toEqual(['gobd', 'Rz. 100', null])
  expect(place('OFD Frankfurt, Vfg. v. 3.2.2025')).toEqual(['ofd', null, null])
  // Another day, another authority.
  expect(place('BMF v. 16.10.2024')).toBeNull()
  expect(place('OFD Karlsruhe v. 15.10.2024')).toBeNull()
  expect(findLetterDate('BMF v. 16.10.2024, Rz. 3')).toBe('BMF v. 16.10.2024')
  expect(findPlace('BMF v. 15.10.2024', [invoice, { ...invoice, slug: 'bmf-2' }])!.works).toHaveLength(2)
})
test('the rest of a search is what remains after the quotation', () => {
  expect(withoutPlace('Dauerrechnung BMF v. 15.10.2024, Rz. 45', [invoice]).trim().replace(/^[\s,]+|[\s,]+$/g, '')).toBe('Dauerrechnung')
  expect(withoutPlace('Scheinfirma Abschn. 15.2a Abs. 2 UStAE', [ustae]).trim()).toBe('Scheinfirma')
})
test('the period a question is about; the date of a judgement or letter is none', () => {
  expect(findPeriod('§ 19 UStG 2024')).toEqual({ day: '2024-12-31', label: '2024' })
  expect(findPeriod('§ 9 EStG VZ 2023 Homeoffice')).toMatchObject({ day: '2023-12-31' })
  expect(findPeriod('§ 19 UStG Stand 1.7.2023')).toEqual({ day: '2023-07-01', label: '1.7.2023' })
  expect(findPeriod('§ 13b UStG 02/2024')).toMatchObject({ day: '2024-02-29' })
  expect(findPeriod('BFH v. 12.2.2026 V R 7/24')).toBeNull()
  expect(findPeriod('BMF v. 15.10.2024, Rz. 12')).toBeNull()
  expect(findPeriod('§ 17 UStG')).toBeNull()
})
test('which notes quote a place: lists, ranges and other laws in the same sentence', () => {
  const quotes = (text: string, w: Work, key: string | null) => quotedAt(text, w, key) >= 0
  expect(quotes('Nach § 17 Abs. 2 Nr. 1 UStG ist zu berichtigen.', ustg, '§ 17')).toBe(true)
  expect(quotes('Rechnung nach §§ 14, 14a UStG liegt vor.', ustg, '§ 14a')).toBe(true)
  expect(quotes('Es gelten §§ 13 bis 18 UStG.', ustg, '§ 17')).toBe(true)
  expect(quotes('§ 15 Abs. 1 Satz 1 Nr. 17 UStG', ustg, '§ 17')).toBe(false)
  expect(quotes('§ 170 AO und § 15 UStG', ustg, '§ 17')).toBe(false)
  expect(quotes('§ 17 EStG geht vor, siehe auch § 15 UStG', ustg, '§ 17')).toBe(false)
  expect(quotes('Hier gilt das UStG.', ustg, null)).toBe(true)
  expect(quotes('vgl. Abschn. 15.2a Abs. 7 UStAE', ustae, 'Abschn. 15.2a')).toBe(true)
  expect(quotes('vgl. Abschn. 15.2 UStAE', ustae, 'Abschn. 15.2a')).toBe(false)
  expect(quotes('vgl. Abschn. 15.2a UStAE', ustae, 'Abschn. 15.2')).toBe(false)
  expect(quotes('Bekanntgabe nach AEAO zu § 122, Nr. 1.7', aeao, 'zu § 122')).toBe(true)
  expect(quotes('Das BMF-Schreiben vom 15. Oktober 2024, Rn. 45, lässt das zu.', invoice, 'Rz. 45')).toBe(true)
  expect(quotes('Das BMF-Schreiben vom 15. Oktober 2024, Rn. 4, lässt das zu.', invoice, 'Rz. 45')).toBe(false)
  expect(quotes('Das BMF-Schreiben vom 15. Oktober 2024 lässt das zu.', invoice, null)).toBe(true)
})
