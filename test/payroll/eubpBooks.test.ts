/** Books and periods for the audit of the pension insurance (euBP, Grundsätze 2.4 and Anlage 2): a client whose payroll is done elsewhere. */
import { afterAll, beforeAll, expect, setSystemTime, test } from 'bun:test'
import { checkEubp, type EubpRecord } from '../../src/core/payroll/eubpFormat.ts'
import { type AuditCase, booksSpan, wagesSpan } from '../../src/core/payroll/eubpPeriod.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { isCertificate, pieces } from '../../src/server/modules/payroll/eubp.ts'
import { testClient, type World, world } from '../helpers.ts'

type Row = Record<string, any>
const nothing: AuditCase = { reason: 1, announced: null, from: null, to: null, changed: null }
const settings = { sender: '', senderNumber: '', contact: { sex: 'W', name: 'Eva Sommer', phone: '0791 12340', email: 'lohn@test.example' }, reason: 1, announced: null as string | null, from: null as string | null, to: null as string | null, changed: null, questions: null, electronic: false as boolean | null, resultMail: '' }
let w: World
let clientId: number
let years: number[]
const save = (o: object, more: object = {}) => w.call('payroll.saveAudit', { clientId, settings: { ...settings, ...o }, ...more })
const read = async (from = years[0], to = years[1]) => {
  const response = await w.fetch(`payroll/${clientId}/audit-books?from=${from}&to=${to}`)
  return { status: response.status, bytes: new Uint8Array(await response.arrayBuffer()), type: response.headers.get('content-type') }
}
beforeAll(async () => {
  setSystemTime(new Date('2027-03-10T09:00:00Z'))
  w = await world()
  const client = testClient(w.db, { fiscalYearStart: '2025-01-01', name: 'Buch GmbH', street: 'Weg 1', zip: '74523', city: 'Schwäbisch Hall' })
  clientId = client.id
  for (const y of [2026, 2027, 2028]) addFiscalYear(w.db, clientId, `${y}-01-01`)
  years = w.db.all<{ id: number }>('SELECT id FROM fiscalYears WHERE clientId = ? ORDER BY start', [clientId]).map((y) => y.id)
  const entry = (date: string, account: string, amount: number) => ({ date, account, contra: '1200', side: 'S' as const, amount, text: 'Test' })
  post(w.db, clientId, [entry('2025-05-02', '4654', 100_00), entry('2025-06-02', '4120', 900_00), entry('2026-02-02', '4120', 950_00), entry('2026-11-02', '4120', 960_00)])
})
afterAll(() => void setSystemTime())

test('payroll data begin a year before the audited time, or five years before the letter (Grundsätze 2.4.1 and 2.4.3)', () => {
  expect(wagesSpan({ ...nothing, from: '2022-04-01', to: '2025-12-31' }, '2026-04-30', '2026-05-20')).toEqual({ from: '2021-01-01', to: '2026-04-30' })
  expect(wagesSpan({ ...nothing, announced: '2026-05-04' }, '2026-04-30', '2027-01-20')).toEqual({ from: '2021-01-01', to: '2026-04-30' })
  expect(wagesSpan({ ...nothing, reason: 3, changed: '2026-06-30' }, '2026-08-31', '2026-09-10')).toEqual({ from: '2021-01-01', to: '2026-06-30' })
})
test('the books cover the audited time itself, without one up to the month before the letter (Grundsätze 2.4.2)', () => {
  expect(booksSpan({ ...nothing, from: '2022-04-01', to: '2025-12-31' }, '2026-05-20')).toEqual({ from: '2022-04-01', to: '2025-12-31' })
  expect(booksSpan({ ...nothing, announced: '2026-05-04' }, '2027-01-20')).toEqual({ from: '2021-01-01', to: '2026-04-30' })
  expect(booksSpan({ ...nothing, reason: 2, changed: '2026-06-30' }, '2026-09-10')).toEqual({ from: '2021-01-01', to: '2026-06-30' })
})

test('a client without payroll here gets the books; the Betriebsnummer is entered with the audit', async () => {
  expect(await w.call('payroll.audit', { clientId })).toMatchObject({ first: null, companyNumber: '', wages: null, books: { from: years[0], to: years[2] } })
  await expect(w.call('payroll.auditBooks', { clientId, from: years[0], to: years[1] })).rejects.toThrow('Betriebsnummer')
  await expect(save({}, { companyNumber: '99000013' })).rejects.toThrow('Betriebsnummer')
  // 106 stands for paying offices: a right check digit does not make it a Betriebsnummer.
  await expect(save({}, { companyNumber: '10600002' })).rejects.toThrow('Betriebsnummer')
  await save({ from: '2025-01-01', to: '2026-12-31' }, { companyNumber: '99000014' })
  expect(await w.call('payroll.audit', { clientId })).toMatchObject({ companyNumber: '99000014', books: { from: years[0], to: years[1] } })
  expect((await w.call('payroll.auditBooks', { clientId, from: years[0], to: years[1] })).files.length).toBe(2)
})
test('an account of one year stands in the files of all years, at zero (§ 28p Abs. 6a SGB IV)', async () => {
  const { unzipSync } = await import('fflate')
  const files = Object.values(unzipSync((await read()).bytes)).map((b) => checkEubp(new TextDecoder('iso-8859-1').decode(b)))
  expect(files.flatMap((f) => f.findings.filter((x) => !isCertificate(x)))).toEqual([])
  const accounts = files.map((f) => f.records.filter((r) => r.name === 'DSKB').map((r) => String(r.values.ktonr)))
  expect(accounts[1]).toEqual(accounts[0]!)
  expect(accounts[0]).toEqual(['1200', '4120', '4654'])
  const zero = files[1]!.records.find((r) => r.values.ktonr === '4654')!.values
  expect([Number(zero.soll), Number(zero.haben), (zero.anbuch as Row[]).length, zero.gltab, zero.gltbis]).toEqual([0, 0, 0, '20260101', '20261231'])
})
test('bookings after the audited time stay out, the days of the fiscal year stay (Pflichtenheft FiBu, page 11)', async () => {
  await save({ from: '2025-01-01', to: '2026-06-30' })
  const { files, hints } = await w.call('payroll.auditBooks', { clientId, from: years[1], to: years[1] })
  expect([files.length, hints.some((h: string) => h.includes('30.06.2026'))]).toEqual([1, true])
  const { records } = checkEubp(new TextDecoder('iso-8859-1').decode((await read(years[1], years[1])).bytes))
  const wages = records.find((r) => r.values.ktonr === '4120')!.values
  expect([Number(wages.soll), (wages.anbuch as Row[]).length, wages.gltbis]).toEqual([950_00, 1, '20261231'])
  expect(records.find((r) => r.name === 'DSST')!.values.zrbis).toBe('20260630')
})
test('a fiscal year that has not begun is refused', async () => {
  await expect(w.call('payroll.auditBooks', { clientId, from: years[3], to: years[3] })).rejects.toThrow('noch nicht begonnen')
})
test('§ 18n Abs. 2 SGB IV: an Absendernummer of its own stands with the sender only', async () => {
  await expect(save({ senderNumber: 'A1234567' })).rejects.toThrow('Absendernummer')
  await save({ from: '2025-01-01', to: '2025-12-31', senderNumber: 'A1234564' })
  const { records, findings } = checkEubp(new TextDecoder('iso-8859-1').decode((await read(years[0], years[0])).bytes))
  const control = records.find((r) => r.name === 'DSST')!.values
  expect([records[0]!.values.absn, control.absn, control.bbnras, control.bbnrms]).toEqual(['A1234564', 'A1234564', '99000014', '99000014'])
  expect(findings.filter((f) => !isCertificate(f))).toEqual([])
})
test('the occasion and the wish for an electronic result have to be answered, neither is preset (Pflichtenheft, pages 234 and 241)', async () => {
  const fresh = testClient(w.db, { fiscalYearStart: '2026-01-01' })
  const { settings: s } = await w.call('payroll.audit', { clientId: fresh.id })
  expect([s.reason, s.electronic, s.questions]).toEqual([null, null, null])
  await save({ reason: null })
  expect((await w.call('payroll.auditBooks', { clientId, from: years[0], to: years[0] })).findings.map((f: Row) => f.label)).toEqual(['Anlass'])
  await expect(save({ electronic: true })).rejects.toThrow('E-Mail-Adresse')
})
test('files above 100 MB are split; an account that is too large alone goes without its bookings (Pflichtenheft FiBu, page 11)', () => {
  const account = (nr: string, count: number): EubpRecord[] => [{ name: 'DSKB', values: { 'org-id': '99000014', abschlart: '0', kontoart: '0', ktonr: nr, gltab: '2026-01-01', gltbis: '2026-12-31', ktoname: nr, soll: count, haben: 0, anbuch: Array.from({ length: count }, () => ({ belegdt: '2026-01-02', gktonr: '1200', beleg: '0', soll: 1 })) } }]
  const size = (list: EubpRecord[]) => pieces([{ head: [], groups: [list] }], { absn: '99000014', ed: '20260102120000001' })[0]![0]!.length
  const small = size(account('1', 2))
  const files = pieces([{ head: [], groups: [account('1', 2), account('2', 2), account('3', 2), account('4', 90)], small: ([r]) => [{ ...r!, values: { ...r!.values, anbuch: [] } }] }], { absn: '99000014', ed: '20260102120000001' }, 2 * (small + 2) + 10)
  expect(files.map((f) => f.map((l) => l.length))).toEqual([[small, small], [small, size(account('4', 0))]])
})
