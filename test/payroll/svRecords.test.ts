import { describe, expect, test } from 'bun:test'
import type { DataRecord, FieldValues } from '../../src/core/payroll/recordFormat.ts'
import { checkSvFile, nameLines, needsTest, stamp, svFile, svLine, type SvProcedure } from '../../src/core/payroll/svRecords.ts'

// 15070649C103 is the example of the Verordnung (§ 2 VKVV); born in 1985 the products add up to 2+5+0+8+0+6+7+5+0+3+2+0 = 38, check digit 8. 12345671: 1+4+3+8+5+(12: 1+2)+7 = 31, check digit 1.
const [person, firm, office] = ['15070685C108', '12345671', '87654322']
const fund = '67450665'
const created = '2027-02-05T10:30:15'
const sender = { companyNumber: office, name: 'Kanzlei Beispiel Steuerberatungsgesellschaft mbH', zip: '10115', city: 'Berlin', street: 'Invalidenstr.', houseNumber: '1', contact: { sex: 'W' as const, name: 'Eva Muster', phone: '030 123456-0', fax: '', email: 'lohn@example.de' } }
const file = (procedure: SvProcedure, receiver: string, records: DataRecord[]) => svFile({ procedure, receiver, number: 7, created, sender }, records)
const codes = (text: string) => checkSvFile(text, '2027-02-05').findings.filter((f) => !needsTest(f)).map((f) => `${f.record} ${f.field} ${f.code}`)

const yearly = (me: FieldValues = {}, top: FieldValues = {}): DataRecord => ({ name: 'DSME', values: {
  vf: 'DEUEV', absn: office, epnr: fund, vernr: '11', ed: stamp(created), vsnr: person, bbnrvu: firm, 'az-vu': '1001', bbnrkk: fund, bbnras: office, persgr: '101', gd: '50', sasc: '000', mmsv: 'N', mmvr: 'N', mmrg: 'N', mmueb: '1', 'ds-id': 'A1', absnrv: office, habbnr: firm,
  DBME: [{ kennzst: 'N', kennzmidi: '0', zrbg: '2026-01-01', zren: '2026-12-31', wg: 'E', eg: 42000, bygr: '1111', ttsc: '714022112', ...me }], DBNA: [{ fmna: 'Müller', vona: 'Eva' }], ...top,
} })

describe('DEÜV', () => {
  test('every field stands where the description puts it', () => {
    const line = svLine(yearly())
    expect(line).toHaveLength(559 + 147 + 125)
    const at = (from: number, to: number) => line.slice(from - 1, to)
    expect(at(1, 9)).toBe('DSMEDEUEV')
    expect(at(10, 24)).toBe('87654322       ')
    expect(at(40, 61)).toBe('1120270205103015000000')
    expect(at(64, 75)).toBe(person)
    expect(at(163, 170)).toBe('10150000')
    // MMME MMNA MMGB MMAN, reserve, MMUV MMKS MMSV MMVR MMRG
    expect(at(171, 180)).toBe('JJNN NNNNN')
    expect(at(339, 353)).toBe('12345671       ')
    // DBME: EG at 26-31, BYGR at 32-35, TTSC at 36-44 of the block.
    expect(line.slice(559, 559 + 44)).toBe('DBMEN0202601012026123100E0420001111714022112')
    expect(line.slice(706, 716)).toBe('DBNAMüller')
  })
  test('a whole file only lacks the numbers of the ITSG', () => {
    const text = file('notices', '64672791', [yearly()])
    const lines = text.split('\n')
    expect(lines[0]).toBe(`VOSZAGDEU87654322       64672791       20270205000007${'Kanzlei Beispiel Steuerberatungsgesellschaft mbH'.padEnd(50)}01`)
    expect(lines[1]!.slice(0, 63)).toBe('DSKODEUEV87654322       64672791       042027020510301500000000')
    expect(lines[1]).toHaveLength(415)
    expect(lines[3]).toBe('NCSZAGDEU87654322       64672791       202702050000070000000201')
    expect(codes(text)).toEqual([])
    expect(checkSvFile(text, '2027-02-05').findings.map((f) => f.code)).toEqual(['DSKOv82', 'DSKOv84', 'DSME635', 'DSME640'])
  })
  test('two records must not have one id: the office takes the second for a repetition', () => {
    const two = (id: string) => checkSvFile(file('notices', '64672791', [yearly({}, { 'ds-id': 'A1' }), yearly({}, { 'ds-id': id })]), '2027-02-05').findings.filter((f) => f.field === 'DS-ID')
    expect(two('A2')).toEqual([])
    expect(two('A1')).toMatchObject([{ record: 'DSME', line: 4, text: 'steht schon in Zeile 3' }])
  })
  test('names the published error number of each breach', () => {
    const broken = (me: FieldValues, top: FieldValues = {}) => codes(file('notices', '64672791', [yearly(me, top)]))
    expect(broken({ zren: '2026-12-30' })).toEqual(['DSME ZREN DBME061'])
    expect(broken({ kennzmidi: '1' })).toEqual(['DSME EGRB DBME208'])
    expect(broken({ kennzmidi: '1', eg: 15000, egrb: 14000 })).toEqual(['DSME EGRB DBME214'])
    expect(broken({ bygr: '1211' })).toEqual(['DSME BYGR DBME106'])
    expect(broken({}, { vsnr: '15070685C109' })).toEqual(['DSME VSNR DSME088'])
    expect(broken({}, { vsnr: '' })).toEqual(['DSME VSNR DSME246', 'DSME GD DSME248'])
    expect(broken({}, { gd: '17' })).toContain('DSME GD DSME255')
    expect(broken({}, { DBNA: [{ fmna: 'Müller - Lüdenscheidt', vona: 'Eva' }] })).toEqual(['DSME FMNA DBNA012'])
    expect(broken({}, { bbnrkk: firm })).toEqual(['DSME BBNRKK DSME176'])
    // No occupation 71409, and the eighth digit knows 1 and 2 alone.
    expect(broken({ ttsc: '714092112' })).toEqual(['DSME TTSC DBME150'])
    expect(broken({ ttsc: '714022132' })).toEqual(['DSME TTSC DBME150'])
  })
  test('what the official check program found on 30.12.2026', () => {
    // Born on 07.06.1949: contributions against unemployment end with the month of the 67th birthday, June 2016.
    const old = (bygr: string) => codes(file('notices', '64672791', [yearly({ bygr }, { vsnr: '15070649C103' })]))
    expect(old('1111')).toEqual(['DSME BYGR DBME126'])
    expect(old('1121')).toEqual([])
    // The yearly notice of the accident insurance names no group and carries no name (Anlage 4).
    const accident = (top: FieldValues, me: FieldValues = {}) => codes(file('notices', '64672791', [yearly({ kennzmidi: '0', bygr: '0000', wg: '', eg: 0, ttsc: '', ...me }, { gd: '92', sasc: '', persgr: '000', DBUV: [{ list: [{ uvgd: '', bbnruv: '15250094', unrs: '123456789016001', bbnrgt: '15250094', gtst: '100', uveg: 42000 }] }], ...top })]))
    expect(accident({ DBNA: undefined })).toEqual([])
    expect(accident({ DBNA: undefined }, { ttsc: '714022112' })).toEqual(['DSME TTSC DBME148'])
    expect(accident({})).toEqual(['DSME GD DSME248'])
    expect(accident({ persgr: '101', DBNA: undefined })).toEqual(['DSME PERSGR DSME205'])
    // The sender of a file is a company with a right check digit.
    const text = file('notices', '64672791', [yearly()]).replaceAll('87654322', '87654325')
    expect(codes(text)).toContain('VOSZ ABSN VOSZv20')
  })
  test('a line cut short and a wrong count are found', () => {
    const lines = file('notices', '64672791', [yearly()]).split('\n')
    expect(codes([lines[0], lines[1], lines[2]!.slice(0, -1), lines[3], ''].join('\n'))).toContain('DSME SATZLAENGE DSME910')
    expect(codes([lines[0], lines[1], lines[3], ''].join('\n'))).toEqual(['NCSZ ZLSZ NCSZv60'])
  })
  test('parental leave goes with its own record', () => {
    const leave = (v: FieldValues): DataRecord => ({ name: 'DSFZ', values: { vf: 'DEUEV', kennzst: 'N', absn: office, epnr: fund, vernr: '01', ed: stamp(created), 'ds-id': 'F1', bbnrvu: firm, 'az-vu': '1001', vsnr: person, gd: '17', be: '2027-01-10', DBNA: [{ fmna: 'Müller', vona: 'Eva' }], DBAN: [{ plz: '10115', ort: 'Berlin', str: 'Invalidenstr.', nr: '1' }], ...v } })
    expect(codes(file('notices', '64672791', [leave({})]))).toEqual([])
    expect(codes(file('notices', '64672791', [leave({ gd: '37' })]))).toEqual(['DSFZ EE DSFZ142'])
  })
})

describe('contribution statement', () => {
  const statement = (v: FieldValues = {}): DataRecord => ({ name: 'BW02', values: { vf: 'BWNAC', absn: office, epnr: fund, vernr: '13', ed: stamp(created), habbnr: firm, zrbeg: '2027-01-01', zrend: '2027-01-31',
    // 146.00 + 186.00 + 26.00 + 25.00 (additional) + 36.00 + U1 16.00 + U2 2.20 + 1.50 = 438.70, less 8.70 from the month before
    kvbeitr1: 146_00, zbp: 25_00, pvbeitr: 36_00, rvbeitr1: 186_00, avbeitr1: 26_00, u1: 16_00, u2: 2_20, insgu: 1_50, zws: 438_70, sum: 438_70, name1: 'Beispiel GmbH', plz: '10115', ort: 'Berlin', beitrsa: 1729, wg: 'E', ...v } })
  test('678 positions with the sign before each amount', () => {
    const line = svLine(statement({ u1: -3_10 }))
    expect(line).toHaveLength(678)
    expect(line.slice(121, 149)).toBe('2027010120270131+00000014600')
    expect(line.slice(257, 269)).toBe('-00000000310')
    expect(line.slice(401, 413)).toBe('+00000043870')
  })
  test('sums and the groups of the Minijob-Zentrale are checked', () => {
    expect(codes(file('statement', '64672791', [statement()]))).toEqual([])
    expect(codes(file('statement', '64672791', [statement({ sum: 438_71 })]))).toEqual(['BW02 SUM '])
    expect(codes(file('statement', '64672791', [statement({ kvbeitr6: 13_00, zws: 451_70, sum: 451_70 })]))).toEqual(['BW02 KVBEITR6 BW02402'])
    expect(codes(file('statement', '64672791', [statement({ zrend: '2027-02-28' })]))).toEqual(['BW02 ZREND BW02146'])
  })
})

describe('refund of continued pay', () => {
  // 5 of 20 working days from 3,000.00: 750.00, of it 80 percent.
  const sick = { kennzv: '0', 'ezeit-vom': '2027-01-11', 'ezeit-bis': '2027-01-15', eg: 3000_00, arteg: '2', abtg: 'N', ausfallz: 500, artausfallz: '2', fbrutau: 750_00, esatz: 8000, 'eb-u': 600_00, urau: '0', autg: 'N', lat: '2027-01-08' }
  const claim = (v: FieldValues = {}): DataRecord => ({ name: 'DSER', values: { vf: 'AAGER', absn: office, epnr: fund, vernr: '06', ed: stamp(created), vsnr: person, gebda: '1949-06-07', bbnrvu: firm, 'az-vu': '1001', bbnrkk: fund, bbnras: office, gd: '01', 'besch-seit': '2020-01-01', 'art-vers': '0', ge: 'W', apro: '1', 'ds-id': 'E1',
    DBAU: [sick], DBBV: [{ übver: '0', iban: 'DE89370400440532013000', 'kto-inh': 'Beispiel GmbH' }], DBNA: [{ fmna: 'Müller', vona: 'Eva' }], DBAA: [{ 'name-aa': 'Eva Muster', 'tel-aa': '030 123456-0', 'email-aa': 'lohn@example.de' }], ...v } })
  test('fits the description', () => {
    const line = svLine(claim())
    expect(line).toHaveLength(455 + 202 + 174 + 125 + 321)
    expect(line.slice(348, 354)).toBe('JNNJJJ')
    // EZEIT-VOM to EB-U of the DBAU
    expect(line.slice(455, 455 + 79)).toBe(['DBAU', '0', '20270111', '20270115', ' ', '000300000', '2', 'N', '00500', '2', '0000', '0000', '000075000', '000000000', '08000', '000060000'].join(''))
    expect(codes(file('refund', '64672791', [claim()]))).toEqual([])
  })
  test('names what the catalogue rejects', () => {
    const with_ = (b: FieldValues) => codes(file('refund', '64672791', [claim({ DBAU: [{ ...sick, ...b }] })]))
    expect(with_({ lat: '2027-01-11' })).toEqual(['DSER LAT DBAU194'])
    expect(with_({ fagant: 150_00 })).toEqual(['DSER SVAE DBAU222'])
    expect(with_({ 'ezeit-vom': '2026-12-28', lat: '2026-12-23' })).toEqual(['DSER EZEIT-BIS DBAU036'])
    expect(codes(file('refund', '64672791', [claim({ gd: '03' })]))).toEqual(['DSER MMDBAU DSER132', 'DSER MMDBZU DSER202'])
  })
})

describe('pay certificate', () => {
  const accident = (v: FieldValues = {}, pay: FieldValues = {}): DataRecord => ({ name: 'DSLW', values: { verfahren: 'LEIST', absendernummer: office, empfaengernummer: fund, 'versions-nr': '13', 'datum-erstellung': stamp(created), vsnr: person, geburtsdat: '1949-06-07', 'bbnr-vu': firm, 'datensatz-id': '3f0a2c6e-9d8b-4a51-8c77-0b1f5e2d4a90', 'bbnr-kk': fund, rueckmeldung: 'N', abgabegrund: '21', abrechnungsprogramm: '1',
    DBNA: [{ fmna: 'Müller', vona: 'Eva' }], DBAL: [{ 'datum-ab': '2027-01-04', 'ae-ersttag': 'J', 'datum-egzbis': '2027-02-14', pflzuschlag: 'N', arbzeitmod: 'N' }], DBAE: [{ 'eaz-beginn-1': '2026-12-01', 'eaz-ende-1': '2026-12-31', 'brutto-1': 3000_00, 'netto-1': 2010_00, entgart: '2', ...pay }],
    DBUN: [{ unfallaz: 'U-2027-17', 'v-tag': '2027-01-04', ikuv: '120590356', 'zuschl-1': 84_00 }], DBAP: [{ 'name-ap': 'Eva Muster', 'tel-ap': '030 123456-0', 'email-ap': 'lohn@example.de', name1: 'Beispiel GmbH', plz: '10115', ort: 'Berlin' }], ...v } })
  test('accident benefit: head of 224 positions and the blocks in the order of the flags', () => {
    const line = svLine(accident())
    expect(line).toHaveLength(224 + 125 + 91 + 165 + 87 + 320)
    expect(line.slice(199, 224)).toBe('N210' + '01' + 'JNJJNNNNJNNNNNNNJNN')
    expect(codes(file('benefit', '64672791', [accident()]))).toEqual([])
  })
  test('what the reason needs is named', () => {
    expect(codes(file('benefit', '64672791', [accident({ DBUN: [] })]))).toEqual(['DSLW MM-UNFALL DSLW294'])
    expect(codes(file('benefit', '64672791', [accident({}, { 'netto-1': 3100_00 })]))).toEqual(['DSLW NETTO-1 DBAE081'])
    expect(codes(file('benefit', '64672791', [accident({}, { entgart: '1' })]))).toEqual(['DSLW MM-ZEITKG DSLW256'])
    expect(codes(file('benefit', '64672791', [accident({ abgabegrund: '22' })]))).toEqual(['DSLW EMPFAENGERNUMMER DSLW032', 'DSLW MM-UEGLTA DSLW352'])
  })
})

test('long names break between words', () => {
  expect(nameLines('Kanzlei Beispiel Steuerberatungsgesellschaft mbH')).toEqual(['Kanzlei Beispiel', 'Steuerberatungsgesellschaft', 'mbH'])
})
