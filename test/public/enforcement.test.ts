import { describe, expect, test } from 'bun:test'
import { decodeText } from '../../src/core/bank/csv.ts'
import { readRequests } from '../../src/core/public/enforcement.ts'
import { world } from '../helpers.ts'
import { order, productIn, town, type Town } from './town.ts'

const w = await world()
const start = { opening: { '1891': 100_000_00, '2011': -100_000_00 } }
const bank = { name: 'Sparkasse Musterau', street: 'Markt 2', zip: '59999', city: 'Musterau' }
/** Claim that was not paid, reminded and handed over on 10 April. */
async function handed(t: Town, amount: number, account = '4311', state = 'NW') {
  const { clientId, cashA } = t
  const id = await order(t, { direction: 'in', date: '2026-02-01', amount, product: productIn(state, '111'), account, text: 'Baugenehmigung' })
  const { reference } = (await cashA.call('public.items', { clientId, direction: 'in', scope: 'all' })).find((i: { orderId: number }) => i.orderId === id)
  await cashA.call('public.remind', { clientId, references: [reference], date: '2026-03-02' })
  await cashA.call('public.enforce', { clientId, references: [reference], date: '2026-04-10' })
  return reference as string
}
const cases = (t: Town, date = '2026-04-10') => t.cashA.call('public.enforcementCases', { clientId: t.clientId, date })
const file = async (t: Town, documentId: number) => {
  const doc = await w.fetch(`files/${t.clientId}/${documentId}`)
  return doc.status
}

describe('Pfändung einer Forderung', () => {
  test('NRW: Gebühr aus der Hauptforderung, Zustellung, Erklärung nach zwei Wochen, Aufhebung nach Zahlung (§§ 40, 44, 45 VwVG NRW)', async () => {
    const t = await town(w, start)
    const { clientId, cashA } = t
    const reference = await handed(t, 2_000_00)
    const [found] = await cases(t)
    expect(found).toMatchObject({ reference, civil: false, base: 2_000_00, sums: { main: 2_000_00, penalty: 60_00 } })
    const seize = { clientId, reference, kind: 'bank', date: '2026-04-14', holder: bank, subject: 'DE75512108001245126199', fee: 44_00, expense: 4_11 }
    await expect(t.chief.call('public.seize', seize)).rejects.toThrow('Gemeindekasse')
    await expect(cashA.call('public.seize', { ...seize, subject: 'DE00512108001245126199' })).rejects.toThrow('IBAN')
    await expect(cashA.call('public.seize', { ...seize, holder: { ...bank, street: '' } })).rejects.toThrow('Anschrift')
    const { id } = await cashA.call('public.seize', seize)
    let [s] = await cashA.call('public.seizures', { clientId })
    expect(s.amount).toBe(found.sums.total + 44_00 + 4_11)
    expect([await file(t, s.documentId), await file(t, s.copyId)]).toEqual([200, 200])
    const declare = { clientId, id, date: '2026-04-24', accepted: true, amount: s.amount }
    await expect(cashA.call('public.declareSeizure', declare)).rejects.toThrow('Zustellung')
    // Two weeks end on Friday, 1 May: the first working day is Monday.
    expect(await cashA.call('public.serveSeizure', { clientId, id, servedOn: '2026-04-17' })).toEqual({ answerBy: '2026-05-04' })
    await cashA.call('public.declareSeizure', declare)
    await cashA.call('public.receive', { clientId, date: '2026-05-05', account: '1891', amount: s.amount, name: bank.name, reference })
    ;[s] = await cashA.call('public.seizures', { clientId, reference })
    expect([s.open, s.answerBy]).toEqual([0, null])
    await cashA.call('public.liftSeizure', { clientId, id, date: '2026-05-06', reason: 'Forderung beglichen' })
    await expect(cashA.call('public.liftSeizure', { clientId, id, date: '2026-05-06', reason: 'Forderung beglichen' })).rejects.toThrow('schon aufgehoben')
    expect(await cases(t, '2026-05-06')).toEqual([])
    expect((await cashA.call('public.balanceSheet', { clientId, year: 2026 })).gap).toBe(0)
  })
  test('eine Forderung des Privatrechts braucht einen Titel des Gerichts', async () => {
    const t = await town(w, start)
    const reference = await handed(t, 300_00, '4411')
    expect((await cases(t))[0].civil).toBe(true)
    await expect(t.cashA.call('public.seize', { clientId: t.clientId, reference, kind: 'wage', date: '2026-04-14', holder: bank, fee: 0 })).rejects.toThrow('Titel')
  })
  test('Hessen: ohne hinterlegtes Recht nennt die Gemeinde ihre Rechtsgrundlage selbst', async () => {
    const t = await town(w, { state: 'HE' })
    const { clientId, cashA } = t
    const reference = await handed(t, 300_00, '5100', 'HE')
    const seize = { clientId, reference, kind: 'wage', date: '2026-04-14', holder: { ...bank, name: 'Muster Bau GmbH' }, fee: 20_00 }
    await expect(cashA.call('public.seize', seize)).rejects.toThrow('nicht im Programm')
    await w.call('public.saveSettings', { clientId, fundsCheck: 'warn', remedy: '', office: '', enforcement: '', mayor: '', treasurer: '', enforcementLaw: 'Hessisches Verwaltungsvollstreckungsgesetz' })
    expect((await cashA.call('public.seize', seize)).nr).toBe(1)
  })
  test('Brandenburg: eine Grundgebühr je Schuldner mit der Übergabe (§ 5 BbgKostO)', async () => {
    const t = await town(w, { state: 'BB' })
    const reference = await handed(t, 400_00, '4311', 'BB')
    const list = await t.cashA.call('public.items', { clientId: t.clientId, direction: 'in', reference })
    expect(list.filter((i: { text: string }) => i.text.startsWith('Grundgebühr')).map((i: { amount: number }) => i.amount)).toEqual([50_00])
  })
})

test('Baden-Württemberg: mehrere Pfändungen wegen einer Forderung kosten eine Gebühr (§ 2 LVwVGKO)', async () => {
  const t = await town(w, { state: 'BW' })
  const { clientId, cashA } = t
  const reference = await handed(t, 400_00, '3311', 'BW')
  const numbers = () => cashA.call('public.caseNumbers', { clientId, reference, date: '2026-04-14' })
  expect(await numbers()).toMatchObject({ seizure: 15_00, visits: { seized: 15_00, nothing: 7_50, absent: 0 }, travel: [{ upTo: null, fee: 4_00 }] })
  await cashA.call('public.seize', { clientId, reference, kind: 'bank', date: '2026-04-14', holder: bank, fee: 15_00 })
  expect(await numbers()).toMatchObject({ seizure: 0, visits: { seized: 0, nothing: 7_50 } })
})

describe('Ratenzahlung', () => {
  test('solange sie läuft, wird nicht vollstreckt; Rückstand beendet die Kasse', async () => {
    const t = await town(w, start)
    const { clientId, cashA } = t
    const reference = await handed(t, 1_000_00)
    const { open, planFee: fee } = await cashA.call('public.caseNumbers', { clientId, reference, date: '2026-04-15' })
    expect(fee).toBe(0)
    const rates = [{ date: '2026-05-15', amount: 500_00 }, { date: '2026-06-15', amount: open - 500_00 }]
    await expect(cashA.call('public.savePlan', { clientId, reference, date: '2026-04-15', rates: [rates[0]] })).rejects.toThrow('zusammen')
    const { id } = await cashA.call('public.savePlan', { clientId, reference, date: '2026-04-15', rates })
    const send = { clientId, references: [reference], officer: 'Olaf Beispiel', date: '2026-05-20' }
    await cashA.call('public.receive', { clientId, date: '2026-05-10', account: '1891', amount: 500_00, reference })
    await expect(cashA.call('public.sendErrands', send)).rejects.toThrow('läuft eine Ratenzahlung')
    expect((await cases(t, '2026-06-20'))[0].plan).toMatchObject({ state: 'late', next: '2026-06-15', behind: open - 500_00 })
    await cashA.call('public.endPlan', { clientId, id, date: '2026-06-20', reason: 'Zweite Rate fehlt' })
    expect((await cashA.call('public.sendErrands', { ...send, date: '2026-06-22' })).ids).toHaveLength(1)
  })
  test('Niedersachsen: zehn Prozent Gebühr, und nach 14 Tagen Rückstand endet sie von selbst (§ 24 Abs. 2 NVwVG)', async () => {
    const t = await town(w, { state: 'NI' })
    const { clientId, cashA } = t
    const reference = await handed(t, 500_00, '3311', 'NI')
    const { open, planFee: fee } = await cashA.call('public.caseNumbers', { clientId, reference, date: '2026-04-15' })
    expect(fee).toBe(Math.round(open / 10))
    await cashA.call('public.savePlan', { clientId, reference, date: '2026-04-15', rates: [{ date: '2026-05-01', amount: open + fee }] })
    expect((await cases(t, '2026-05-15'))[0].plan.state).toBe('late')
    expect((await cases(t, '2026-05-16'))[0].plan.state).toBe('broken')
    expect((await cashA.call('public.sendErrands', { clientId, references: [reference], officer: 'Olaf Beispiel', date: '2026-05-18' })).ids).toHaveLength(1)
  })
})

describe('Außendienst', () => {
  test('Auftrag, Wegeliste, Ergebnis mit Gebühr, Wegegeld und Barzahlung (§§ 11, 12, 16, 17 VwVG NRW)', async () => {
    const t = await town(w, start)
    const { clientId, cashA } = t
    const reference = await handed(t, 100_00)
    const { ids: [id] } = await cashA.call('public.sendErrands', { clientId, references: [reference], officer: 'Olaf Beispiel', date: '2026-04-15' })
    await expect(cashA.call('public.sendErrands', { clientId, references: [reference], officer: 'Olaf Beispiel', date: '2026-04-15' })).rejects.toThrow('schon jemand unterwegs')
    expect((await cashA.fetch(`public/${clientId}/route/${id}`)).headers.get('content-type')).toBe('application/pdf')
    const total = (await cases(t, '2026-04-15'))[0].sums.total
    const done = { clientId, id, result: 'paid', date: '2026-04-19', time: '10:30', present: 'Anna Beispiel', km: 4, paid: total + 25_00 + 3_25, account: '1899', fee: 25_00, travel: 3_25 }
    // 19 April 2026 is a Sunday.
    await expect(cashA.call('public.finishErrand', done)).rejects.toThrow('Erlaubnis (§ 16 VwVG NRW)')
    await expect(cashA.call('public.finishErrand', { ...done, date: '2026-04-20', result: 'seized' })).rejects.toThrow('was gepfändet')
    await cashA.call('public.finishErrand', { ...done, date: '2026-04-20' })
    const [e] = await cashA.call('public.errands', { clientId, reference })
    expect([e.result, e.paid, await file(t, e.reportId)]).toEqual(['paid', total + 28_25, 200])
    expect(await cases(t, '2026-04-20')).toEqual([])
  })
})

describe('Vollstreckungsersuchen', () => {
  const office = { name: 'Stadt Nachbarau', street: 'Rathausplatz 1', zip: '59998', city: 'Nachbarau', iban: 'DE02120300000000202051', email: null }
  const row = { theirNr: 'V-17/26', name: 'Berta Beispiel', street: 'Am Bach 9', zip: '59999', city: 'Musterau', text: 'Grundsteuer 2025', noticeDate: '2025-01-15', due: '2025-02-15', remindedOn: '2025-03-20', amount: 200_00, extra: 15_00 }
  test('von einer anderen Behörde: fremdes Geld bleibt fremd, wird weitergeleitet, eigene Gebühren bleiben', async () => {
    const t = await town(w, start)
    const { clientId, cashA } = t
    const take = { clientId, office, date: '2026-04-01', product: '111', rows: [row] }
    const { ids: [id] } = await cashA.call('public.takeRequests', take)
    const officeId = (await cashA.call('public.requests', { clientId }))[0].officeId
    await expect(cashA.call('public.takeRequests', { ...take, office: null, officeId })).rejects.toThrow('schon erfasst')
    const sheet = async () => { const s = await cashA.call('public.balanceSheet', { clientId, year: 2026 }); return [s.total[0], s.gap] }
    expect(await sheet()).toEqual([100_000_00, 0])
    const [found] = await cases(t)
    expect(found).toMatchObject({ office: office.name, civil: false, sums: { main: 200_00, penalty: 15_00 } })
    expect((await cashA.call('public.dueReminders', { clientId, date: '2026-04-30' })).length).toBe(0)
    await cashA.call('public.seize', { clientId, reference: found.reference, kind: 'bank', date: '2026-04-14', holder: bank, fee: 26_00 })
    await cashA.call('public.receive', { clientId, date: '2026-04-20', account: '1891', amount: 241_00, reference: found.reference })
    expect(await sheet()).toEqual([100_241_00, 0])
    await expect(cashA.call('public.closeRequest', { clientId, id, date: '2026-04-21', result: 'Alles eingezogen.' })).rejects.toThrow('215,00')
    expect(await cashA.call('public.forwardRequest', { clientId, id, date: '2026-04-21' })).toEqual({ amount: 215_00 })
    await expect(cashA.call('public.forwardRequest', { clientId, id, date: '2026-04-21' })).rejects.toThrow('nichts weiterzuleiten')
    const [debt] = await cashA.call('public.dueItems', { clientId, direction: 'out', until: '2026-04-30' })
    expect(debt.open).toBe(215_00)
    const run = await cashA.call('public.prepareRun', { clientId, direction: 'out', date: '2026-04-27', account: '1891', itemIds: [debt.id] })
    await t.cashB.call('public.releaseRun', { clientId, id: run.id })
    // Only the fee of the town is left.
    expect(await sheet()).toEqual([100_026_00, 0])
    await cashA.call('public.closeRequest', { clientId, id, date: '2026-04-28', result: 'Alles eingezogen.' })
    const { checks } = await t.clerk.call('public.closing', { clientId, year: 2026 })
    expect(checks.find((c: { key: string }) => c.key === 'items').state).toBe('ok')
  })
  test('erfolglos zurück: die fremde Forderung verschwindet, die eigene Gebühr bleibt ein Fall', async () => {
    const t = await town(w, start)
    const { clientId, cashA } = t
    const { ids: [id] } = await cashA.call('public.takeRequests', { clientId, office, date: '2026-04-01', product: '111', rows: [row, { ...row, text: 'Hundesteuer 2025', amount: 60_00, extra: 0 }] })
    const [found] = await cases(t)
    expect(found.sums.total).toBe(275_00)
    await cashA.call('public.seize', { clientId, reference: found.reference, kind: 'bank', date: '2026-04-14', holder: bank, fee: 27_00 })
    await cashA.call('public.closeRequest', { clientId, id, date: '2026-04-28', result: 'Kein Guthaben, kein Arbeitgeber bekannt.' })
    expect((await cases(t, '2026-04-28'))[0]).toMatchObject({ civil: false, sums: { main: 0, cost: 27_00, total: 27_00 } })
  })
  test('an eine andere Behörde: Schreiben und Datei, die sich wieder einlesen lässt', async () => {
    const t = await town(w, start)
    const { clientId, cashA } = t
    const reference = await handed(t, 1_234_56)
    const { id } = await cashA.call('public.sendRequest', { clientId, reference, office, date: '2026-04-15', reason: 'Der Schuldner ist verzogen.' })
    const [r] = await cashA.call('public.requests', { clientId })
    expect(await file(t, r.documentId)).toBe(200)
    const table = await cashA.fetch(`public/${clientId}/request/${id}`)
    const { rows, problems } = readRequests(decodeText(new Uint8Array(await table.arrayBuffer())))
    expect(problems).toEqual([])
    expect(rows).toHaveLength(1)
    expect([rows[0]!.name, rows[0]!.amount, rows[0]!.amount + rows[0]!.extra, rows[0]!.remindedOn]).toEqual(['Anna Beispiel', 1_234_56, r.amount, '2026-03-02'])
  })
})
