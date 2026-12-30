import { expect, test } from 'bun:test'
import type { ClaimEntry } from '../../src/core/legal/claim.ts'
import { type CourtOrder, courtOrderFile } from '../../src/core/legal/eda.ts'

const entry = (e: Partial<ClaimEntry>): ClaimEntry => ({ id: 1, date: '2026-03-20', kind: 'principal', text: 'Rechnung 2026-087, Ladenausbau', amount: 1_864_050, interest: 'business', rate: null, interestFrom: '2026-04-20', credit: 'law', costKind: null, ...e })
const order: CourtOrder = {
  key: '12350001', fileId: 'mb0001', date: '2026-12-29', version: '1.0', ref: '0001/26', court: { zip: '70190', city: 'Stuttgart' }, catalogue: 44, dependsOnService: true, contested: true, instructedOn: '2026-06-08', noInputTax: false,
  creditor: { kind: 'company', name: 'Tischlerei Brandt GmbH', firstName: '', street: 'Industriestraße 8', zip: '74523', city: 'Schwäbisch Hall', representative: 'Jonas Brandt' },
  debtor: { kind: 'mr', name: 'Winkler', firstName: 'Bernd', street: 'Marktstraße 14', zip: '74613', city: 'Öhringen', representative: '' },
  trial: { zip: '74072', city: 'Heilbronn' }, creditOrder: 'law',
  entries: [entry({}), entry({ id: 2, kind: 'cost', text: 'Mahnkosten', amount: 750, interest: 'none', interestFrom: null, date: '2026-04-20' })],
}
/** Fields by the positions of the record description, first position 1. */
const part = (record: string, from: number, length: number) => record.slice(from - 1, from - 1 + length)

test('file for the Mahngericht: records, positions and control sums of the published description, format 4.0.00', () => {
  const { bytes, name } = courtOrderFile(order)
  // The courts take nothing but files of the type EDA (Justiz NRW, Hinweise April 2019, II 2 a and b).
  expect(name).toBe('MB0001.EDA')
  expect(bytes.length % 128).toBe(0)
  const records = Array.from({ length: bytes.length / 128 }, (_, n) => new TextDecoder('latin1').decode(bytes.slice(n * 128, (n + 1) * 128)))
  const kind = (r: string) => r.slice(0, 9)
  expect(records.map(kind)).toEqual(['AA1235000', '01KS   00', '01AS   01', '01AS   03', '01ASGV 01', '01ASPVA00', '01AG   01', '01AG   03', '01AG   04', '01ASPK 00', '01ZINS 00', '01MAHNK00', 'BB1235000'])
  // Last three positions stay free for the end of a record.
  for (const r of records) expect(r.slice(125)).toBe(' \r\n')
  const by = (k: string) => records.find((r) => r.startsWith(k))!
  const head = records[0]!
  // C-A: code of the participant, day, kind, format, name of the file.
  expect([part(head, 3, 8), part(head, 11, 6), part(head, 17, 2), part(head, 27, 4), part(head, 31, 6)]).toEqual(['12350001', '261229', '01', '4000', 'MB0001'])
  const ks = by('01KS')
  // C01: reference, code of the lawyer in field 6, court, statement on the consideration, trial wanted.
  expect([part(ks, 10, 35).trim(), part(ks, 45, 8), part(ks, 53, 8), part(ks, 61, 5), part(ks, 66, 30).trim(), part(ks, 109, 1), part(ks, 110, 1), part(ks, 115, 1)]).toEqual(['0001/26', '        ', '12350001', '70190', 'Stuttgart', 'X', ' ', 'X'])
  const as = by('01AS   01')
  // C02: company with its legal form instead of a form of address.
  expect([part(as, 10, 1), part(as, 11, 35).trim(), part(as, 46, 35).trim()]).toEqual([' ', 'GmbH', 'Tischlerei Brandt GmbH'])
  // C13: Mr, first and last name.
  const ag = by('01AG   01')
  expect([part(ag, 10, 1), part(ag, 46, 35).trim(), part(ag, 81, 35).trim()]).toEqual(['1', 'Bernd', 'Winkler'])
  // C16: over 10,000 euro the Landgericht.
  expect([part(by('01AG   04'), 10, 1), part(by('01AG   04'), 11, 5)]).toEqual(['2', '74072'])
  const claim = by('01ASPK')
  expect([part(claim, 10, 2), part(claim, 22, 35).trim(), part(claim, 57, 35).trim(), part(claim, 92, 6), part(claim, 104, 10)]).toEqual(['44', 'Rechnung', '2026-087', '260320', '0001864050'])
  const interest = by('01ZINS')
  // 9.000 points above the base rate a year.
  expect([part(interest, 10, 5), part(interest, 15, 1), part(interest, 16, 1), part(interest, 17, 6), part(interest, 23, 6)]).toEqual(['09000', 'B', '1', '260420', '      '])
  expect(part(by('01MAHNK'), 10, 7)).toBe('0000750')
  const end = records.at(-1)!
  // B: applications, records without head and end, catalogue numbers, amounts, court numbers, claims.
  expect([part(end, 11, 7), part(end, 18, 7), part(end, 25, 7), part(end, 32, 14), part(end, 46, 15), part(end, 61, 7)]).toEqual(['0000001', '0000011', '0000044', '00000001864050', '000000000000000', '0000001'])
})
test('letters stand in code page 850, other signs are refused', () => {
  const { bytes } = courtOrderFile(order)
  // ß is E1, ä is 84, Ö is 99.
  for (const code of [0xe1, 0x84, 0x99]) expect(bytes.includes(code)).toBe(true)
  expect(() => courtOrderFile({ ...order, debtor: { ...order.debtor, name: 'Čapek' } })).toThrow('Č')
})
test('part payments: rest of the debt, old interest as a sum before the claim', () => {
  // 18,640.50 at 9 + 1.27 % for 3 days is about 15.73; one euro of it paid.
  const { bytes } = courtOrderFile({ ...order, entries: [entry({ interest: 'fixed', rate: 10, interestFrom: '2026-04-20', amount: 365_000 }), entry({ id: 3, kind: 'payment', text: 'Zahlung', date: '2026-04-29', amount: 400 })] })
  const text = new TextDecoder('latin1').decode(bytes)
  const at = text.indexOf('01ZIAUS00')
  // Ten days at one euro, four paid.
  expect([part(text.slice(at), 10, 6), part(text.slice(at), 16, 6), part(text.slice(at), 22, 10)]).toEqual(['260420', '260429', '0000000600'])
  expect(at).toBeLessThan(text.indexOf('01ASPK'))
})
test('claims the file has no room for are refused with a reason', () => {
  expect(() => courtOrderFile({ ...order, catalogue: 19 })).toThrow('Wohnung')
  expect(() => courtOrderFile({ ...order, catalogue: 38 })).toThrow('Familiengericht')
  expect(() => courtOrderFile({ ...order, catalogue: null })).toThrow('Katalognummer')
  expect(() => courtOrderFile({ ...order, key: '123' })).toThrow('Kennziffer')
})

/** Examples the courts print in "Die maschinelle Bearbeitung der gerichtlichen Mahnverfahren", February 2021. */
const recordsOf = (o: CourtOrder) => {
  const { bytes } = courtOrderFile(o)
  return Array.from({ length: bytes.length / 128 }, (_, n) => new TextDecoder('latin1').decode(bytes.slice(n * 128, (n + 1) * 128)))
}
const muster: CourtOrder = {
  ...order, catalogue: 43, date: '2018-03-27', instructedOn: '2018-03-20', trial: { zip: '70190', city: 'Stuttgart' },
  creditor: { kind: 'mr', name: 'Muster', firstName: 'Max', street: 'Oberes Wasser 5', zip: '70173', city: 'Stuttgart', representative: '' }, debtor: { kind: 'mr', name: 'Lustlos', firstName: 'Ludger', street: 'In der Klemme 1', zip: '70173', city: 'Stuttgart', representative: '' },
  entries: [entry({ date: '2018-02-02', text: 'Rechnung', amount: 123_45, interest: 'consumer', interestFrom: '2018-03-02' })],
}
test('the application the courts print as an example: the same names, claim and interest', () => {
  const by = (k: string) => recordsOf(muster).find((r) => r.startsWith(k))!
  const ag = [by('01AG   01'), by('01AG   03'), by('01AG   04')]
  expect([part(ag[0]!, 10, 1), part(ag[0]!, 46, 35).trim(), part(ag[0]!, 81, 35).trim(), part(ag[1]!, 10, 35).trim(), part(ag[1]!, 45, 5), part(ag[1]!, 50, 27).trim(), part(ag[2]!, 10, 6)]).toEqual(['1', 'Ludger', 'Lustlos', 'In der Klemme 1', '70173', 'Stuttgart', '170190'])
  // Warenlieferung 43 of 2 February 2018 over 123.45, five points above the base rate a year from 2 March 2018.
  expect([part(by('01ASPK'), 10, 2), part(by('01ASPK'), 92, 6), part(by('01ASPK'), 104, 10)]).toEqual(['43', '180202', '0000012345'])
  expect([part(by('01ZINS'), 10, 5), part(by('01ZINS'), 15, 2), part(by('01ZINS'), 17, 6)]).toEqual(['05000', 'B1', '180302'])
})
test('the receipt the courts print: 1 application, 9 records, catalogue numbers 11, amounts 125.00, 1 claim', () => {
  const records = recordsOf({ ...muster, catalogue: 11, entries: [{ ...muster.entries[0]!, amount: 125_00 }] })
  const end = records.at(-1)!
  expect([part(end, 11, 7), part(end, 18, 7), part(end, 25, 7), part(end, 32, 14), part(end, 61, 7)].map(Number)).toEqual([1, 9, 11, 125_00, 1])
  expect(records).toHaveLength(11)
})
test('representatives by the legal form, as in the printed examples 2 and 3', () => {
  const company = (name: string, representative: string) => recordsOf({ ...order, debtor: { ...order.debtor, kind: 'company', name, representative } }).find((r) => r.startsWith('01AGGV'))!
  expect([part(company('ESW Eisenwerke GmbH', 'Peter Knoll'), 10, 35).trim(), part(company('ESW Eisenwerke GmbH', 'Peter Knoll'), 45, 35).trim()]).toEqual(['Geschäftsführer', 'Peter Knoll'].map((t) => t.replace('ä', '\u201e').replace('ü', '\u0081')))
  expect(part(company('Schuster und Bauer KG', 'Franz Schuster'), 10, 35).trim()).toBe('Komplement\u201er')
  // Without its GmbH a GmbH & Co. KG is one of the most frequent faults of applications.
  expect(() => company('Reder Bau GmbH & Co. KG', 'Emil Schade')).toThrow('Komplementärin')
})
