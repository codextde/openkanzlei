import { describe, expect, test } from 'bun:test'
import { world } from '../helpers.ts'
import { anna, order, town, type Town } from './town.ts'

const w = await world()
const start = { opening: { '1891': 100_000_00, '2011': -100_000_00 } }
const claim = async (t: Town, amount: number, date = '2026-02-01', due = date) => {
  const id = await order(t, { direction: 'in', date, due, amount, product: '111', account: '4311', text: 'Baugenehmigung' })
  return (await t.cashA.call('public.items', { clientId: t.clientId, direction: 'in', scope: 'all' })).find((i: { orderId: number }) => i.orderId === id)
}
const balance = async (t: Town, day = '2026-12-31') => (await t.cashA.call('public.balanceSheet', { clientId: t.clientId, year: 2026, to: day })).assets.find((p: { id: string }) => p.id === '2.4').value

describe('Trennung von Anordnung und Kasse', () => {
  test('Feststeller, Anordner und Kasse sind verschiedene Personen', async () => {
    const t = await town(w, start)
    const { clientId } = t
    const { id } = await t.chief.call('public.saveOrder', { clientId, direction: 'out', date: '2026-02-01', due: '2026-02-10', person: anna, amount: 100_00, text: 'Rechnung', product: '111', account: '5431' })
    await expect(t.chief.call('public.approveOrder', { clientId, id })).rejects.toThrow('Richtigkeit')
    await t.chief.call('public.determineOrder', { clientId, id })
    await expect(t.chief.call('public.approveOrder', { clientId, id })).rejects.toThrow('zweite Person')
    await expect(t.cashA.call('public.approveOrder', { clientId, id })).rejects.toThrow('Anordnungsbefugnis')
    await expect(t.chief.call('public.receive', { clientId, date: '2026-02-01', account: '1891', amount: 100 })).rejects.toThrow('Gemeindekasse')
    // Changing hands takes the first role away.
    await w.call('public.saveOfficer', { clientId, userId: t.clerk.id, role: 'order', payLimit: 99_99 })
    await expect(t.clerk.call('public.approveOrder', { clientId, id })).rejects.toThrow('über Ihrer Anordnungsbefugnis')
    await w.call('public.saveOfficer', { clientId, userId: t.clerk.id, role: 'order', payLimit: 100_00 })
    await t.clerk.call('public.approveOrder', { clientId, id })
    const pdf = await t.clerk.fetch(`public/${clientId}/order/${id}`)
    expect([pdf.status, pdf.headers.get('content-type')]).toEqual([200, 'application/pdf'])
  })
  test('ein fremder Mandant bleibt verschlossen, eine GmbH hat den Bereich nicht', async () => {
    const [a, b] = [await town(w, start), await town(w, start)]
    w.db.run('DELETE FROM clientAccess WHERE userId = ? AND clientId = ?', [a.clerk.id, b.clientId])
    for (const call of ['public.info', 'public.officers']) await expect(a.clerk.call(call, { clientId: b.clientId })).rejects.toThrow()
    expect((await a.clerk.fetch(`public/${b.clientId}/annual/2026`)).status).toBe(403)
    const item = await claim(a, 50_00)
    await expect(b.cashA.call('public.payBack', { clientId: b.clientId, paymentId: 1, partnerId: item.partnerId, date: '2026-02-01' })).rejects.toThrow('gibt es nicht')
    const { testClient } = await import('../helpers.ts')
    await expect(w.call('public.info', { clientId: testClient(w.db).id })).rejects.toThrow('Rechtsform')
  })
})

describe('Zahlungen', () => {
  test('Zahlung ohne Kassenzeichen wartet als fremdes Geld und findet dann ihre Forderung', async () => {
    const t = await town(w, start)
    const { clientId } = t
    const item = await claim(t, 80_00)
    const { id, assigned } = await t.cashA.call('public.receive', { clientId, date: '2026-02-20', account: '1891', amount: 100_00, name: 'Beispiel, Anna' })
    expect(assigned).toBe(0)
    const finance = async () => (await t.cashA.call('public.report', { clientId, year: 2026, kind: 'finance' })) as { rows: { nr: string; values: number[] }[]; notes: { nr: string; values: number[] }[] }
    expect((await finance()).notes.map((n) => n.values[3])).toEqual([100_000_00, 100_00, 100_100_00])
    const [payment] = await t.cashA.call('public.payments', { clientId, from: '2026-01-01', to: '2026-12-31', unclear: true })
    expect(payment.ideas.map((i: { id: number }) => i.id)).toEqual([item.id])
    await t.cashA.call('public.assignPayment', { clientId, paymentId: id, itemIds: [item.id], date: '2026-02-21' })
    let f = await finance()
    expect([f.rows.find((r) => r.nr === '4')!.values[3], f.notes[1]!.values[3], f.notes[2]!.values[3]]).toEqual([80_00, 20_00, 100_100_00])
    // The rest goes back with a payment run.
    await t.cashA.call('public.payBack', { clientId, paymentId: id, partnerId: item.partnerId, date: '2026-02-22' })
    const [debt] = await t.cashA.call('public.dueItems', { clientId, direction: 'out', until: '2026-02-28' })
    const run = await t.cashA.call('public.prepareRun', { clientId, direction: 'out', date: '2026-02-27', account: '1891', itemIds: [debt.id] })
    expect((await t.cashA.fetch(`public/${clientId}/paymentrun/${run.id}`)).status).toBe(400)
    await t.cashB.call('public.releaseRun', { clientId, id: run.id })
    const xml = await (await t.cashA.fetch(`public/${clientId}/paymentrun/${run.id}`)).text()
    expect(xml).toContain('<InstdAmt Ccy="EUR">20.00</InstdAmt>')
    f = await finance()
    expect([f.notes[1]!.values[3], f.notes[2]!.values[3]]).toEqual([0, 100_080_00])
    expect((await t.cashA.call('public.balanceSheet', { clientId, year: 2026 })).gap).toBe(0)
  })
  test('Kontoauszug: Kassenzeichen im Text, zweites Einlesen ändert nichts, Bestand kommt in den Tagesabschluss', async () => {
    const t = await town(w, start)
    const { clientId } = t
    const item = await claim(t, 80_00)
    const statement = [':20:STARTUMS', ':25:12030000/0000202051', ':28C:00005/001', ':60F:C260220EUR100000,00', ':61:2602200220C80,00N051NONREF', `:86:166?00GUTSCHRIFT?20SVWZ+KZ ${item.reference.slice(0, 5)} ${item.reference.slice(5)}?32ANNA BEISPIEL`, ':61:2602200220D12,50N012NONREF', ':86:177?00LASTSCHRIFT?20SVWZ+Unbekannt?32STADTWERKE', ':62F:C260220EUR100067,50', '-'].join('\r\n')
    const load = async () => {
      const form = new FormData()
      form.append('file', new File([statement], 'auszug.sta'))
      form.append('account', '1891')
      return (await t.cashA.fetch(`public/${clientId}/bank`, { method: 'POST', body: form })).json()
    }
    expect(await load()).toMatchObject({ lines: 2, known: 0, assigned: 1, unclear: 1 })
    expect(await load()).toMatchObject({ lines: 2, known: 2, assigned: 0, unclear: 0 })
    expect(await t.cashA.call('public.items', { clientId, direction: 'in' })).toEqual([])
    const day = await t.cashA.call('public.day', { clientId, date: '2026-02-20' })
    expect(day.accounts).toEqual([{ account: '1891', name: 'Bank, laufendes Konto', opening: 100_000_00, in: 80_00, out: 12_50, closing: 100_067_50, actual: 100_067_50 }])
  })
  test('nach dem Tagesabschluss gibt es keine Zahlung mehr an diesem Tag; eine Abweichung braucht eine Erklärung', async () => {
    const t = await town(w, start)
    const { clientId } = t
    const item = await claim(t, 80_00)
    await t.cashA.call('public.receive', { clientId, date: '2026-02-20', account: '1891', amount: 80_00, reference: item.reference })
    await expect(t.chief.call('public.closeDay', { clientId, date: '2026-02-20', actual: { 1891: 100_080_00 } })).rejects.toThrow('Gemeindekasse')
    await expect(t.cashA.call('public.closeDay', { clientId, date: '2026-02-20', actual: { 1891: 100_000_00 } })).rejects.toThrow('erklären')
    await t.cashA.call('public.closeDay', { clientId, date: '2026-02-20', actual: { 1891: 100_080_00 } })
    await expect(t.cashA.call('public.receive', { clientId, date: '2026-02-20', account: '1891', amount: 5_00 })).rejects.toThrow('abgeschlossen')
    const { post } = await import('../../src/server/modules/ledger/service.ts')
    expect(() => post(w.db, clientId, [{ date: '2026-02-19', amount: 100, side: 'S', account: '1891', contra: '3719' }])).toThrow('abgeschlossen')
    const [day] = await t.cashA.call('public.days', { clientId })
    expect(day).toMatchObject({ date: '2026-02-20', difference: 0, closing: 100_080_00 })
    await t.cashA.call('public.receive', { clientId, date: '2026-02-23', account: '1891', amount: 5_00 })
    expect((await t.cashA.call('public.day', { clientId, date: '2026-02-23' })).accounts[0]).toMatchObject({ opening: 100_080_00, in: 5_00, closing: 100_085_00 })
  })
  test('Buchungen der Kasse lassen sich nicht im Journal stornieren', async () => {
    const t = await town(w, start)
    const item = await claim(t, 80_00)
    const { reverseEntry } = await import('../../src/server/modules/ledger/service.ts')
    expect(() => reverseEntry(w.db, t.clientId, item.entryId)).toThrow('gehört zu einer Anordnung')
    expect(await balance(t)).toBe(100_000_00)
  })
})

describe('Mahnung und Nachlässe', () => {
  test('Mahnung mit Gebühr und Säumniszuschlag, danach Vollstreckung', async () => {
    const t = await town(w, start)
    const { clientId } = t
    // 1,234.56 euros due on Tuesday, 10 March; reminded on 15 April: two months begun on 1,200 euros.
    const item = await claim(t, 1_234_56, '2026-02-10', '2026-03-10')
    expect(await t.cashA.call('public.dueReminders', { clientId, date: '2026-03-13' })).toEqual([])
    const [due] = await t.cashA.call('public.dueReminders', { clientId, date: '2026-04-15' })
    expect(due).toMatchObject({ amount: 1_234_56, surcharge: 24_00, fee: 17_00 })
    const { ids } = await t.cashA.call('public.remind', { clientId, references: [item.reference], date: '2026-04-15' })
    const pdf = await t.cashA.fetch(`public/${clientId}/reminders/${ids.join(',')}`)
    expect(pdf.headers.get('content-type')).toBe('application/pdf')
    const open = await t.cashA.call('public.items', { clientId, direction: 'in' })
    expect(open.map((i: { kind: string; open: number }) => [i.kind, i.open])).toEqual([['main', 1_234_56], ['surcharge', 24_00], ['cost', 17_00]])
    // Notice on the fourth day (Sunday, so Monday the 20th), then one week.
    expect(open[1].due).toBe('2026-04-27')
    expect(await t.cashA.call('public.enforcement', { clientId, date: '2026-04-27' })).toEqual([])
    const [list] = await t.cashA.call('public.enforcement', { clientId, date: '2026-05-04' })
    expect(list).toMatchObject({ main: 1_234_56, extra: 41_00, penalty: 0 })
    await t.cashA.call('public.enforce', { clientId, references: [item.reference], date: '2026-05-12' })
    expect((await t.cashA.call('public.enforcement', { clientId, date: '2026-05-12' }))[0]).toMatchObject({ enforcedOn: '2026-05-12', extra: 53_00 })
    expect((await t.cashA.fetch(`public/${clientId}/enforcement?date=2026-05-12&format=csv`)).status).toBe(200)
    // Part payment: the tax first, then costs, then penalties.
    await t.cashA.call('public.receive', { clientId, date: '2026-05-20', account: '1891', amount: 1_240_00, reference: item.reference })
    const rest = await t.cashA.call('public.items', { clientId, direction: 'in' })
    expect(rest.reduce((n: number, i: { open: number }) => n + i.open, 0)).toBe(1_234_56 + 53_00 - 1_240_00)
    expect(rest.find((i: { kind: string }) => i.kind === 'cost').open).toBe(17_00 - 5_44)
  })
  test('Stundung in Raten mit Zinsen, entschieden von einer zweiten Person', async () => {
    const t = await town(w, start)
    const { clientId } = t
    const item = await claim(t, 3_000_00, '2026-02-01', '2026-02-16')
    const plan = ['2026-05-16', '2026-08-16', '2026-11-16'].map((date) => ({ date, amount: 1_000_00 }))
    const { id } = await t.cashA.call('public.requestRelief', { clientId, kind: 'deferral', itemIds: [item.id], date: '2026-02-10', plan, reason: 'Vorübergehende Zahlungsschwierigkeiten' })
    await expect(t.cashB.call('public.decideRelief', { clientId, id, approved: true })).rejects.toThrow('Anordnungsbefugnis')
    await t.chief.call('public.decideRelief', { clientId, id, approved: true })
    const open = await t.cashA.call('public.items', { clientId, direction: 'in' })
    // 1,000 euros over 3, 6 and 9 full months at 0.5 percent: 15 + 30 + 45.
    expect(open.map((i: { due: string; open: number; kind: string }) => [i.due, i.open, i.kind])).toEqual([['2026-05-16', 1_000_00, 'main'], ['2026-08-16', 1_000_00, 'main'], ['2026-11-16', 1_000_00, 'main'], ['2026-11-16', 90_00, 'interest']])
    expect(await t.cashA.call('public.dueReminders', { clientId, date: '2026-04-15' })).toEqual([])
    const [relief] = await t.cashA.call('public.reliefs', { clientId })
    expect(relief.documentId).toBeGreaterThan(0)
  })
  test('Niederschlagung stoppt die Mahnung, Erlass nimmt die Forderung aus den Büchern', async () => {
    const t = await town(w, start)
    const { clientId } = t
    const [a, b] = [await claim(t, 100_00), await claim(t, 60_00)]
    const ask = async (kind: string, item: { id: number }) => {
      const { id } = await t.cashA.call('public.requestRelief', { clientId, kind, itemIds: [item.id], date: '2026-03-01', reason: 'Einziehung hat keine Aussicht' })
      await t.chief.call('public.decideRelief', { clientId, id, approved: true })
    }
    await ask('suspension', a)
    await ask('waiver', b)
    expect(await t.cashA.call('public.dueReminders', { clientId, date: '2026-04-15' })).toEqual([])
    const open = await t.cashA.call('public.items', { clientId, direction: 'in' })
    expect(open.map((i: { id: number; hold: string }) => [i.id, i.hold])).toEqual([[a.id, 'suspension']])
    const result = await t.cashA.call('public.report', { clientId, year: 2026, kind: 'result' })
    expect(result.rows.find((r: { nr: string }) => r.nr === '16').values[3]).toBe(60_00)
    expect(await balance(t)).toBe(100_000_00)
  })
})
