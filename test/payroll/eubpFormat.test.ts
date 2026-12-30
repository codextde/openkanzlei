import { expect, test } from 'bun:test'
import { isCompanyNumber } from '../../src/core/payroll/checks.ts'
import { insurerList } from '../../src/core/payroll/params.ts'
import { checkEubp, type EubpRecord, eubpText, type EubpValues, writeRecord } from '../../src/core/payroll/eubpFormat.ts'

const stamp = '20261229143000001'
const head = { absn: '09169989', ed: stamp }
const mandant = '12345671'
const person = (extra: EubpValues = {}): EubpValues => ({ gltab: '2026-01-01', aenddat: stamp, eintr: '2024-03-01', name: 'Müller', voname: 'Eva', ge: 'W', kennzrk: '', kennzgv: 'N', kennzmfb: 'N', kennzzva: '0', kennzbau: 'N', kennzgle: 'N', kennzwg: 'N', kennzelt: 'J', kennzkg: 'N', kennzvbe: 'N', kennzrbz: 'N', kennzatz: 0, kennzatzalt: 'N', ...extra })
const slip = (extra: EubpValues = {}): EubpValues => ({ kj: 2026, km: 1, tagvon: 1, tagbis: 31, kjin: 2026, kmin: 1, kennzart: 'E', abrechdat: stamp, abrnr: 0, kennzmk: 'N', svtg: 30, sttg: 30, kennzpvz: 'N', kennzpvs: 'N', persgr: 101, bygrkv: 1, bygrrv: 1, bygrav: 1, bygrpv: 1, zbpsatz: '0299', bbnrezu: '67450665', kistpf: 'N', gesbrutto: 350000, netto: 230000, zahlbtrg: 230000, anla: [{ la: '1000', name: 'Gehalt', kennzherkunft: '1', kennzverw: '1', kennzbruttonetto: '0', kennzsv: '1', kennzuv: '1', kennzsteuer: '1', kennzstpfl: '1', labtrgges: 350000, labtrgst: 350000, labtrgsv: 350000 }], ...extra })
const records = (extra: EubpValues = {}): EubpRecord[] => [
  { name: 'VOSZ', values: { vfmm: 'AGBPL', absn: head.absn, ed: '2026-12-29', dtnr: 1, naab: 'Kanzlei' } },
  { name: 'DSKO', values: { ...head, ed: `${stamp.slice(0, 14)}000001`, absner: head.absn, 'prod-id': '1234567', 'mod-id': '12345678', name1: 'Kanzlei', plz: '74523', ort: 'Schwäbisch Hall', 'anr-ap': 'W', 'name-ap': 'Sommer', 'tel-ap': '0791 1234-0', 'email-ap': 'post@kanzlei.example' } },
  { name: 'DSST', values: { ...head, bbnrvu: mandant, bbnras: head.absn, bbnrms: head.absn, zrvon: '2026-01-01', zrbis: '2026-12-31', gddue: 1, kennzseko: 'J', kennzst: 'N' } },
  { name: 'DSAG', values: { ...head, mandant, anstag: [{ gltab: '2026-01-01', aenddat: stamp, namebb1: 'Muster GmbH', kennzum: '2', kennzui: '1' }] } },
  { name: 'DSAN', values: { ...head, mandant, azvu: '7', vsnr: '65170879J005', anstan: [person()] } },
  { name: 'DSLA', values: { ...head, mandant, azvu: '7', vsnr: '65170879J005', anabrech: [slip(extra)] } },
  { name: 'NCSZ', values: { vfmm: 'AGBPL', absn: head.absn, epnr: '66667777', ed: '2026-12-29', dtnr: 1, zlsz: 5 } },
]
const file = (list: EubpRecord[]) => `${list.map(writeRecord).join('\r\n')}\r\n`

test('§ 28p Abs. 6a SGB IV: records have the length of Anlage 1 and 2 (3.5.0)', () => {
  const of = (name: EubpRecord['name'], values: EubpValues = {}) => writeRecord({ name, values: { ...head, ...values } }).length
  const [a, b, c, d, e, f, g] = records().map(writeRecord).map((r) => r.length)
  expect([a, b, c, d, g]).toEqual([105, 415, 183, 163 + 231 + 1, 63])
  expect(e).toBe(195 + 582 + 1)
  expect(f).toBe(196 + 778 + 183 + 1)
  expect(of('DSFB')).toBe(184)
  expect(of('DSZE')).toBe(133)
  expect(of('DSEK', { ansatz: [{}, {}] })).toBe(177 + 2 * 27 + 1)
  expect(of('DSBN', { anbnw: [{}, { dbsc: [{}] }] })).toBe(179 + 2 * 350 + 232 + 1)
  expect(of('DSLA', { anabrech: [{ anla: [{}, {}], dbfz: [{ anfz: [{}, {}] }], dbkg: [{}], dbat: [{}] }] })).toBe(196 + 778 + 2 * 183 + 6 + 2 * 214 + 114 + 247 + 1)
  expect(of('DSKB', { anbuch: [{}, {}, {}] })).toBe(475 + 3 * 315 + 1)
})

test('fields stand at the positions of the description, with sign and leading zeros', () => {
  const r = writeRecord({ name: 'DSLA', values: { ...head, mandant, anabrech: [slip({ gesbrutto: -12345 })] } })
  const at = (from: number, to: number) => r.slice(196 + from - 1, 196 + to)
  expect(r.slice(0, 61)).toBe(`DSLAEUBP ${'09169989'.padEnd(15)}${'66667777'.padEnd(15)}08${stamp}001`)
  expect([at(1, 4), at(5, 6), at(17, 17), at(38, 39), at(60, 63), at(142, 152), at(153, 163), at(769, 771), at(772, 772)]).toEqual(['2026', '01', 'E', '30', '0299', '-0000012345', ' '.repeat(11), '001', 'N'])
})

test('a complete file passes, and every breach is named with the number of the Rentenversicherung', () => {
  expect(checkEubp(file(records())).findings).toEqual([])
  const codes = (list: EubpRecord[]) => checkEubp(file(list)).findings.map((f) => f.code)
  const change = (index: number, values: EubpValues) => records().map((r, i) => (i === index ? { ...r, values: { ...r.values, ...values } } : r))
  expect(codes(change(2, { bbnrvu: '12345678' }))).toEqual(['DSST080'])
  expect(codes(change(1, { 'prod-id': '' }))).toEqual(['DSKOv82'])
  expect(codes(change(1, { 'email-ap': 'keine' }))).toEqual(['DSKO605,DSKO610,DSKO612'])
  expect(codes(change(4, { anstan: [person({ austr: '2026-02-30' })] }))).toEqual(['DSAN182'])
  expect(codes(change(6, { zlsz: 4 }))).toEqual(['NCSZv60'])
  expect(codes(change(5, { azvu: '8' }))).toEqual(['DSLA090'])
  expect(codes(records().filter((r) => r.name !== 'DSAN' && r.name !== 'DSLA'))).toEqual(['DAFE221', 'NCSZv60'])
  expect(checkEubp(file(records()).replace('DSAGEUBP', 'DSXXEUBP')).findings.map((f) => f.code)).toContain('DAFE203')
  expect(checkEubp(file(records()).replace(/E\r\nDSAN/, 'EE\r\nDSAN')).findings.map((f) => f.code)).toEqual(['DSAG910'])
})

test('Betriebsnummer: the check digit fits the numbers in use', () => {
  for (const nr of ['66667777', '09169989', '98000006', '67450665']) expect(isCompanyNumber(nr)).toBe(true)
  expect(insurerList.filter((k) => !isCompanyNumber(k.id)).map((k) => k.name)).toEqual([])
  expect(isCompanyNumber('12345678')).toBe(false)
})

test('letters outside ISO 8859-1 are written out, one byte each', () => {
  expect(eubpText('Łukasz Šimić – Größe „M“')).toBe('Lukasz Simic - Größe "M"')
})
