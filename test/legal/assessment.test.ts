import { beforeAll, expect, test } from 'bun:test'
import { addDays, today } from '../../src/core/dates.ts'
import { allRefused, type LegalWorld, legalWorld } from './setup.ts'

let l: LegalWorld
beforeAll(async () => {
  l = await legalWorld()
})
const court = { kind: 'opponent', credit: false, vat: false, court: [{ text: 'Gerichtskosten', amount: 100_000 }], quota: 100, others: 0, paid: 0, consent: false, basis: { kind: 'judgment', date: '2026-11-20', ref: null } }
const pdfOf = async (path: string) => (await l.clerk.fetch(`legal/matters/${l.id}/${path}`)).headers.get('content-type')

test('frame fees: saved, printed and billed with one line for each number', async () => {
  const { clerk, id, w } = l
  const input = { area: 'criminal', appointed: false, clients: 1, vatPercent: 19, positions: [{ no: 4100 }, { no: 4104 }, { no: 7002 }] }
  const fee = await clerk.call('legal.saveFee', { matterId: id, title: 'Verteidigung', calculation: { kind: 'frame', input } })
  expect((await clerk.call('legal.fees', { matterId: id }))[0].total).toBe(54_502)
  expect(await pdfOf(`fees/${fee.id}/pdf`)).toBe('application/pdf')
  const { invoiceId } = await clerk.call('legal.invoiceFee', { id: fee.id, advance: false, date: today() })
  expect(w.db.all('SELECT law, amount FROM feeLines WHERE invoiceId = ? ORDER BY position', [invoiceId])).toEqual([{ law: null, amount: 24_000 }, { law: null, amount: 19_800 }, { law: null, amount: 2_000 }])
  await expect(clerk.call('legal.saveFee', { matterId: id, title: 'x y', calculation: { kind: 'frame', input: { ...input, positions: [{ no: 4141 }] } } })).rejects.toThrow('Verfahrensgebühr')
  const appointed = await clerk.call('legal.saveFee', { matterId: id, title: 'Pflichtverteidigung', calculation: { kind: 'frame', input: { ...input, appointed: true } } })
  await expect(clerk.call('legal.invoiceFee', { id: appointed.id, advance: false, date: today() })).rejects.toThrow('Staatskasse')
})

test('cost assessment: application, filing, order, claim account with interest from the day of receipt', async () => {
  const { clerk, id } = l
  const fee = await clerk.call('legal.saveFee', { matterId: id, title: 'Erste Instanz', calculation: { kind: 'rvg', input: { value: 1_864_000, positions: [{ no: 2300, rate: 1.3 }, { no: 3100 }, { no: 3104 }, { no: 7002 }], vatPercent: 0 } } })
  await expect(clerk.call('legal.saveAssessment', { matterId: id, feeId: fee.id, ...court, basis: null })).rejects.toThrow('Entscheidung')
  const a = await clerk.call('legal.saveAssessment', { matterId: id, feeId: fee.id, ...court })
  const [row] = await clerk.call('legal.assessments', { matterId: id })
  expect(row.result.claim).toBe(306_250)
  for (const part of ['§§ 103, 104 ZPO', 'Urteil vom 20.11.2026', '3.062,50', 'fünf Prozentpunkten über dem Basiszinssatz', 'Vorsteuerabzug berechtigt', '§ 15a Abs. 3 RVG', '3 O 1/26']) expect(row.text).toContain(part)
  for (const part of ['antrag', 'berechnung']) expect(await pdfOf(`assessments/${a.id}/${part}`)).toBe('application/pdf')
  await expect(clerk.call('legal.decideAssessment', { id: a.id, decidedOn: today(), amount: 1, ref: null })).rejects.toThrow('eingegangen')
  const filedOn = addDays(today(), -20)
  await clerk.call('legal.fileAssessment', { id: a.id, filedOn })
  expect((await clerk.call('legal.matter', { id })).documents.map((d: { title: string }) => d.title)).toContain('Kostenberechnung')
  const { claimId } = await clerk.call('legal.decideAssessment', { id: a.id, decidedOn: today(), amount: 306_250, ref: null })
  expect(await clerk.call('legal.claim', { id: claimId })).toMatchObject({ titleKind: 'costOrder', limitation: 'titled', titleRef: '3 O 1/26', entries: [{ amount: 306_250, interest: 'consumer', interestFrom: filedOn }] })
  await expect(clerk.call('legal.removeAssessment', { id: a.id })).rejects.toThrow('gestellt')
})

test('assessments of other clients are closed', async () => {
  const { w, clerk, id, foreign, foreignFee } = l
  const a = await w.call('legal.saveAssessment', { matterId: foreign, feeId: foreignFee, ...court })
  expect(await allRefused(clerk, [['legal.assessments', { matterId: foreign }], ['legal.saveAssessment', { matterId: foreign, feeId: foreignFee, ...court }], ['legal.saveAssessment', { matterId: id, feeId: foreignFee, ...court }], ['legal.removeAssessment', { id: a.id }], ['legal.fileAssessment', { id: a.id, filedOn: today() }], ['legal.decideAssessment', { id: a.id, decidedOn: today(), amount: 1, ref: null }]])).toEqual([])
  expect((await clerk.fetch(`legal/matters/${foreign}/assessments/${a.id}/antrag`)).status).toBe(404)
  expect((await clerk.fetch(`legal/matters/${id}/assessments/${a.id}/antrag`)).status).toBe(404)
})

test('hearings reach the calendar subscription, without names when asked, never those of hidden clients', async () => {
  const { w, clerk, id, foreign } = l
  const at = `${addDays(today(), 12)}T10:30`
  await clerk.call('legal.saveHearing', { matterId: id, at, kind: 'settlement', place: 'Saal 104', userId: null, note: 'Zeugen mitbringen' })
  await w.call('legal.saveHearing', { matterId: foreign, at, kind: 'evidence', place: 'Saal 9', userId: null, note: null })
  await clerk.call('legal.addDate', { matterId: id, title: 'Stellungnahme', due: addDays(today(), 8), strict: true, userId: null })
  const read = async (names: boolean) => (await w.fetch((await clerk.call('practice.renewCalendar', { scope: 'all', names })).path.replace('/api/', ''))).text()
  const full = (await read(true)).replace(/\r\n /g, '')
  for (const part of ['Güteverhandlung', 'Meine GmbH\\, Kaufpreis', 'LOCATION:Saal 104', 'Stellungnahme']) expect(full).toContain(part)
  expect(full).not.toContain('Saal 9')
  const short = (await read(false)).replace(/\r\n /g, '')
  expect(short).toContain('Güteverhandlung')
  for (const part of ['Meine GmbH', 'Kaufpreis', 'Zeugen']) expect(short).not.toContain(part)
})
