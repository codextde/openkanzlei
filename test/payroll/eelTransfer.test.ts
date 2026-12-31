/** Certificates for social benefits in a transfer company: mark 3 and the block DBTK (Verfahrensbeschreibung EEL 13.4, 3.4.10, 3.5.3 and 3.17; Anlage 1, DBAE072 and DBTK020 to DBTK070). */
import { beforeAll, expect, test } from 'bun:test'
import { saveCase } from '../../src/server/modules/payroll/shortTime.ts'
import { type World, world } from '../helpers.ts'
import { eelPerson, only } from './eel.ts'

let w: World
beforeAll(async () => void (w = await world()))
const transfer = { start: '2026-09-01', end: '2027-08-31', registered: '2026-08-20', profiled: '2026-08-25', holidays: 'full' as const }
const unit = { kind: 'transfer' as const, department: 'beE Musterwerk', companyNumber: '12345671', kugNumber: 'TK-123456', caseNumber: null, agency: null, council: false, start: '2026-09-01', end: '2027-06-30', note: null }
const make = (record = {}, withUnit = true) => {
  const p = eelPerson(w, { salary: 4_000_00, start: '2026-08-01', transfer, ...record })
  if (withUnit) saveCase(w.db, p.client.id, null, unit, 1)
  return p
}
const fixed = { payType: '2' }

test('ill in the transfer company: the last settled month, with what it brought and what it would have', async () => {
  const p = make()
  p.lock('2026-08')
  p.lock('2026-09', [{ nr: '6010', amount: 1_800_00 }])
  p.absence('sick', '2026-10-05', '2027-01-31')
  p.lock('2026-10')
  const s = await p.sheet('sick', '2026-10-05', '2027-01-31', fixed)
  expect([s.gaps, s.cells('Beginn'), s.value('Kurzarbeit von'), s.value('Kurzarbeit bis')]).toEqual([[], ['01.09.2026'], '01.09.2026', '30.06.2027'])
  expect([s.cells('Laufendes SV-Brutto'), s.value('Vereinbartes Brutto im Monat')]).toEqual([[], undefined])
  // Table of the Bundesagentur 2026, tax class I, 60 %: 1,600.90 for 4,000. Free of the supplement: 3,200.00 less that.
  expect([s.cells('Soll-Entgelt'), s.cells('Ausgezahltes Transfer-Kurzarbeitergeld'), s.cells('Ist-Entgelt'), s.cells('Beitragsfreier Zuschuss des Arbeitgebers')]).toEqual([['4.000,00 €'], ['1.600,90 €'], ['200,90 €'], ['1.599,10 €']])
  // The same pay without lost hours has the same net.
  const q = eelPerson(w, { salary: 4_000_00, start: '2026-08-01' })
  q.lock('2026-09')
  q.absence('sick', '2026-10-05', '2027-01-31')
  expect((await q.sheet('sick', '2026-10-05', '2027-01-31', fixed)).cells('Netto daraus')).toEqual(s.cells('Netto-Soll'))
  expect((await p.group('2026-10'))!.findings).toEqual([])
  const [r] = await p.written('2026-10')
  expect(only(r!, 'DBAL')).toMatchObject({ 'mm-kug': '3', 'kug-beginn': '20260901', 'kug-ende': '20270630' })
  expect(only(r!, 'DBAE')).toMatchObject({ 'eaz-beginn-1': '20260901', 'eaz-ende-1': '20260930' })
  expect([Number(only(r!, 'DBAE')['brutto-1'] || 0), Number(only(r!, 'DBAE')['netto-1'] || 0)]).toEqual([0, 0])
  const block = only(r!, 'DBTK')
  expect(['brutto-soll', 'transfer-kug', 'brutto-ist', 'auf-stockungs-betrag'].map((k) => Number(block[k]))).toEqual([4_000_00, 1_600_90, 200_90, 1_599_10])
  expect(Number(block['netto-soll'])).toBeGreaterThan(2_500_00)
})
test('the last month before the illness has none yet: the amounts come from the month of the illness', async () => {
  const p = make({}, false)
  p.lock('2026-08')
  p.absence('sick', '2026-09-14', '2026-12-31')
  p.lock('2026-09')
  const s = await p.sheet('sick', '2026-09-14', '2026-12-31', fixed)
  // Without an entry under „Kurzarbeit“ the end of the person's own time counts.
  expect([s.cells('Beginn'), s.cells('Ausgezahltes Transfer-Kurzarbeitergeld'), s.value('Kurzarbeit bis'), s.gaps]).toEqual([['01.08.2026'], ['1.600,90 €'], '31.08.2027', []])
  expect((await p.group('2026-09'))!.findings).toEqual([])
})
test('the job in the transfer company is so young that no month was settled: its first days, with their part of the amounts', async () => {
  const p = make({ start: '2026-09-01' })
  p.absence('sick', '2026-09-14', '2026-12-31')
  p.lock('2026-09')
  const s = await p.sheet('sick', '2026-09-14', '2026-12-31', fixed)
  // Sick pay begins after four weeks only (§ 3 Abs. 3 EFZG): 11 of 22 working days are paid, nine of them before the illness. 9 / 11 of 2,000.00 and of 1,600.90 less 905.35.
  expect([s.cells('Beginn'), s.cells('Ende'), s.cells('Soll-Entgelt'), s.cells('Ausgezahltes Transfer-Kurzarbeitergeld')]).toEqual([['01.09.2026'], ['13.09.2026'], ['1.636,36 €'], ['569,09 €']])
  expect(s.gaps).toEqual([])
})
test('the allowances for the lost hours belong to the Soll-Entgelt, with their net', async () => {
  const p = make()
  p.lock('2026-08')
  p.lock('2026-09', [{ nr: '6005', amount: 500_00 }])
  p.absence('sick', '2026-10-05', '2027-01-31')
  p.lock('2026-10')
  const s = await p.sheet('sick', '2026-10-05', '2027-01-31', fixed)
  expect(s.cells('Soll-Entgelt')).toEqual(['4.500,00 €'])
  const q = eelPerson(w, { salary: 4_500_00, start: '2026-08-01' })
  q.lock('2026-09')
  q.absence('sick', '2026-10-05', '2027-01-31')
  expect((await q.sheet('sick', '2026-10-05', '2027-01-31', fixed)).cells('Netto daraus')).toEqual(s.cells('Netto-Soll'))
})
test('hourly pay without a worked hour cannot go out as such; a measure of the pension insurance can', async () => {
  const p = make({ payKind: 'hourly', salary: 25_00 })
  p.lock('2026-08')
  p.lock('2026-09')
  p.absence('sick', '2026-10-05', '2027-01-31')
  p.lock('2026-10')
  const byHour = await p.sheet('sick', '2026-10-05', '2027-01-31', { payType: '1' })
  expect([byHour.cells('Soll-Entgelt'), byHour.gaps.length]).toEqual([['4.400,00 €'], 1])
  expect(byHour.gaps[0]).toContain('gearbeitete Stunden')
  const q = make()
  q.lock('2026-08')
  q.lock('2026-09')
  q.absence('sick', '2026-10-05', '2026-11-02', { cause: 'cure' })
  const s = await q.sheet('rehab', '2026-10-05', '2026-11-02', { ...fixed, job: '71402' })
  // Pay by the month: the last period before the short-time work.
  expect([s.cells('Beginn'), s.cells('Soll-Entgelt')]).toEqual([['01.08.2026'], ['4.000,00 €']])
  q.lock('2026-10')
  expect((await q.group('2026-10'))!.findings).toEqual([])
})
test('unemployment benefit is worked out from the pay without the lost hours (§ 151 Abs. 3 Nr. 1 SGB III)', async () => {
  const p = make({ start: '2026-09-01', end: '2026-10-31', endReason: 'employee', endGiven: '2026-10-05' })
  p.lock('2026-09')
  p.lock('2026-10')
  const answers = { endedBy: '2', givenOn: '2026-10-05', notice: 4, noticeUnit: '3', noticeTo: '7', limited: 'N', settled: true, benefits: 'N', severance: 'N', paidOn: 'N', vacationPaid: 'N' }
  const s = await p.sheet('work', '2026-10-31', '2026-10-31', answers)
  // The pay agreed with the transfer company, for months in which nothing was earned (Verfahrensbeschreibung BEA 4.6, FIBGR 2).
  expect([s.gaps, s.tables[0]!.rows]).toEqual([[], [['01.09.2026 bis 30.09.2026', '0,00 €', '0,00 €', '4.000,00 €, Kurzarbeit'], ['01.10.2026 bis 31.10.2026', '0,00 €', '0,00 €', '4.000,00 €, Kurzarbeit']]])
  const { groups } = await w.call('payroll.svFiles', { clientId: p.client.id, month: '2026-10' })
  expect(groups.find((g: { procedure: string }) => g.procedure === 'agency').findings).toEqual([])
})
test('a public holiday paid at the level of the benefit counts there with what was paid', async () => {
  const p = make({ start: '2026-04-01', end: '2026-04-30', endReason: 'employee', endGiven: '2026-04-05', transfer: { ...transfer, start: '2026-04-01', end: '2027-03-31', registered: '2026-03-20', profiled: '2026-03-20', holidays: 'benefit' as const } }, false)
  p.lock('2026-04')
  const s = await p.sheet('work', '2026-04-30', '2026-04-30', { settled: true })
  // 4,000.00 less two of 22 working days (363.64), and the 172.80 paid for them.
  expect(s.tables[0]!.rows).toEqual([['01.04.2026 bis 30.04.2026', '172,80 €', '0,00 €', '3.809,16 €, Kurzarbeit']])
})
