import { describe, expect, test } from 'bun:test'
import { arrestDeadlines, type ArrestRule } from '../../src/core/public/arrest.ts'
import { enforcementRules } from '../../src/core/public/enforcement.ts'
import { chargeOf, landRank } from '../../src/core/public/landCase.ts'
import { landSaleFee } from '../../src/core/public/measures.ts'
import { world } from '../helpers.ts'
import { order, productIn, town, type Town } from './town.ts'

const w = await world()
const bank = { name: 'Volksbank Musterau eG', street: 'Kirchplatz 2', zip: '59999', city: 'Musterau' }
const court = { name: 'Amtsgericht Musterau', street: 'Gerichtsweg 1', zip: '59999', city: 'Musterau' }
const reason = 'Der Schuldner löst seinen Betrieb auf und überträgt sein Haus auf seine Schwester.'
async function claim(t: Town, amount: number, state = 'NW', text = 'Gewerbesteuer 2025', account = '4311', due = '2026-02-20') {
  const { clientId, cashA } = t
  const id = await order(t, { direction: 'in', date: '2026-02-01', due, amount, product: productIn(state, '111'), account, text })
  const { reference, partnerId } = (await cashA.call('public.items', { clientId, direction: 'in', scope: 'all' })).find((i: { orderId: number }) => i.orderId === id)
  return { reference: reference as string, partnerId: partnerId as number }
}
async function handOver(t: Town, reference: string) {
  await t.cashA.call('public.remind', { clientId: t.clientId, references: [reference], date: '2026-03-24' })
  await t.cashA.call('public.enforce', { clientId: t.clientId, references: [reference], date: '2026-04-10' })
}
const files = async (t: Town, ...ids: number[]) => Promise.all(ids.map(async (id) => (await w.fetch(`files/${t.clientId}/${id}`)).status))
const open = async (t: Town, reference: string) => (await t.cashA.call('public.items', { clientId: t.clientId, direction: 'in', scope: 'all' })).filter((i: { reference: string }) => i.reference === reference).reduce((n: number, i: { open: number }) => n + i.open, 0)

describe('Fristen des Arrests', () => {
  const day = { signedOn: '2026-03-10', receivedOn: '2026-03-12', servedOn: null, actedOn: null }
  const at = (rule: ArrestRule, d: Partial<Record<keyof typeof day, string>>) => arrestDeadlines(rule, { ...day, ...d }, 'NW')
  const rule = (state: string) => enforcementRules[state]!.arrest!
  test('ein Monat ab Unterschrift, Zustellung oder Eingang (§ 324 Abs. 3 AO, § 53 Abs. 4 VwVG NRW, § 929 Abs. 2 ZPO)', () => {
    expect(at(rule('SN'), {}).actBy).toBe('2026-04-10')
    expect(at(rule('NW'), {})).toEqual({ actBy: null, serveBy: null, void: false })
    // 16 May 2026 is a Saturday.
    expect(at(rule('NW'), { servedOn: '2026-04-16' }).actBy).toBe('2026-05-18')
    expect(at(rule('NI'), {}).actBy).toBe('2026-04-13')
  })
  test('vor der Zustellung vollzogen: binnen einer Woche und im Monat zustellen (§ 324 Abs. 3 Satz 2 AO, § 929 Abs. 3 ZPO)', () => {
    expect(at(rule('BW'), { actedOn: '2026-03-11' }).serveBy).toBe('2026-03-18')
    expect(at(rule('BW'), { actedOn: '2026-04-08' }).serveBy).toBe('2026-04-10')
    expect(at(rule('BW'), { actedOn: '2026-03-11', servedOn: '2026-03-18' }).void).toBe(false)
    expect(at(rule('BW'), { actedOn: '2026-03-11', servedOn: '2026-03-19' }).void).toBe(true)
    expect(at(rule('BW'), { actedOn: '2026-03-20', servedOn: '2026-03-19' }).void).toBe(false)
  })
})

describe('Arrest', () => {
  test('NRW: anordnen, zustellen, Konto pfänden und nach der Vollstreckbarkeit mit altem Rang einziehen (§ 53 VwVG NRW, § 930 ZPO)', async () => {
    const t = await town(w)
    const { clientId, cashA } = t
    const { reference, partnerId } = await claim(t, 4_000_00)
    const terms = await cashA.call('public.arrestTerms', { clientId, partnerId })
    expect(terms).toMatchObject({ by: ['office', 'court'], claims: [{ reference, claims: [{ text: 'Gewerbesteuer 2025', amount: 4_000_00 }] }] })
    const ask = { clientId, partnerId, reference, date: '2026-02-10', by: 'office', claims: terms.claims[0].claims, deposit: 4_500_00, reason }
    await expect(t.chief.call('public.orderArrest', ask)).rejects.toThrow('Gemeindekasse')
    await expect(cashA.call('public.orderArrest', { ...ask, deposit: 3_000_00 })).rejects.toThrow('4.000,00')
    await expect(cashA.call('public.orderArrest', { ...ask, reason: 'Zahlt nie.' })).rejects.toThrow('Tatsachen')
    const { id } = await cashA.call('public.orderArrest', ask)
    const act = { clientId, id, kind: 'bank', date: '2026-02-12', holder: bank, subject: '', fee: 64_50 }
    await expect(cashA.call('public.actArrest', act)).rejects.toThrow('zuerst zustellen')
    await cashA.call('public.serveArrest', { clientId, id, date: '2026-02-12' })
    await expect(cashA.call('public.actArrest', { ...act, date: '2026-03-13' })).rejects.toThrow('nur bis zum 12.03.2026')
    const { id: seized } = await cashA.call('public.actArrest', act)
    expect(await open(t, reference)).toBe(4_064_50)
    await cashA.call('public.actArrest', { ...act, kind: 'land', holder: { ...court, name: 'Amtsgericht Musterau, Grundbuchamt' }, subject: 'Musterau, Blatt 12, Flur 3, Flurstück 7', fee: 0 })
    await expect(cashA.call('public.collectArrest', { clientId, id, reference, date: '2026-04-14' })).rejects.toThrow('noch nicht an die Vollstreckung')
    await handOver(t, reference)
    await expect(cashA.call('public.collectArrest', { clientId, id, reference, date: '2026-04-14' })).rejects.toThrow('Volksbank Musterau eG zugestellt')
    await cashA.call('public.serveArrest', { clientId, id, act: seized, date: '2026-02-16' })
    expect(await cashA.call('public.collectArrest', { clientId, id, reference, date: '2026-04-14' })).toEqual({ count: 1 })
    const [s] = await cashA.call('public.seizures', { clientId, reference })
    // Never more than the arrest secured.
    expect(s).toMatchObject({ kind: 'bank', holder: bank, fee: 0, servedOn: null, amount: Math.min(4_500_00, await open(t, reference)) })
    const [a] = await cashA.call('public.arrests', { clientId })
    expect(a).toMatchObject({ endedOn: '2026-04-14', acts: [{ endedOn: '2026-04-14', seizureId: s.id }, { kind: 'land', endedOn: null, servedOn: '2026-02-12' }] })
    expect(await files(t, a.documentId, a.acts[0].documentId, a.acts[0].copyId, a.acts[1].documentId, a.acts[1].copyId, s.documentId, s.copyId)).toEqual([200, 200, 200, 200, 200, 200, 200])
  })
  test('nach dem Übergang in die Vollstreckung enden Sachen und Hypothek einzeln (§§ 930 und 932 ZPO)', async () => {
    const t = await town(w)
    const { clientId, cashA } = t
    const { reference, partnerId } = await claim(t, 4_000_00)
    const { id } = await cashA.call('public.orderArrest', { clientId, partnerId, reference, date: '2026-02-10', by: 'office', claims: [{ text: 'Gewerbesteuer 2025', amount: 4_000_00 }], deposit: 4_500_00, reason })
    await cashA.call('public.serveArrest', { clientId, id, date: '2026-02-12' })
    const act = { clientId, id, date: '2026-02-12', fee: 0 }
    const { id: goods } = await cashA.call('public.actArrest', { ...act, kind: 'goods', holder: { name: 'Olaf Beispiel' }, subject: 'Lieferwagen' })
    const { id: land } = await cashA.call('public.actArrest', { ...act, kind: 'land', holder: { ...court, name: 'Amtsgericht Musterau, Grundbuchamt' }, subject: 'Musterau, Blatt 12, Flur 3, Flurstück 7' })
    await expect(cashA.call('public.endArrestAct', { clientId, id: goods, date: '2026-03-01', result: 'lifted' })).rejects.toThrow('als Ganzes')
    await handOver(t, reference)
    expect(await cashA.call('public.collectArrest', { clientId, id, reference, date: '2026-04-14' })).toEqual({ count: 0 })
    await expect(cashA.call('public.endArrestAct', { clientId, id: land, date: '2026-04-13', result: 'lifted' })).rejects.toThrow('zwischen dem 14.04.2026')
    await expect(t.chief.call('public.endArrestAct', { clientId, id: land, date: '2026-04-20', result: 'lifted' })).rejects.toThrow('Gemeindekasse')
    await cashA.call('public.endArrestAct', { clientId, id: goods, date: '2026-04-20', result: 'passed' })
    await cashA.call('public.endArrestAct', { clientId, id: land, date: '2026-05-04', result: 'lifted' })
    await expect(cashA.call('public.endArrestAct', { clientId, id: land, date: '2026-05-05', result: 'lifted' })).rejects.toThrow('beendet')
    const [a] = await cashA.call('public.arrests', { clientId })
    expect(a.acts).toMatchObject([{ endedOn: '2026-04-20', liftId: null }, { endedOn: '2026-05-04', liftId: expect.any(Number) }])
    expect(await files(t, a.acts[1].liftId)).toEqual([200])
  })
  test('NRW: der Grund fällt weg, der Arrest wird mit allem aufgehoben (§ 53 Abs. 5 VwVG NRW)', async () => {
    const t = await town(w)
    const { clientId, cashA } = t
    const person = { name: 'Petra Umzug', street: 'Am Bach 1', zip: '59999', city: 'Musterau' }
    // A claim nobody has assessed yet has no reference.
    const { id } = await cashA.call('public.orderArrest', { clientId, person, date: '2026-03-02', by: 'office', claims: [{ text: 'Vergnügungssteuer 2026, geschätzt', amount: 900_00 }], deposit: 1_000_00, reason })
    await cashA.call('public.serveArrest', { clientId, id, date: '2026-03-04' })
    await cashA.call('public.actArrest', { clientId, id, kind: 'goods', date: '2026-03-05', holder: { name: 'Olaf Beispiel' }, subject: 'Spielgeräte in der Halle', fee: 0 })
    await cashA.call('public.actArrest', { clientId, id, kind: 'bank', date: '2026-03-05', holder: bank, fee: 0 })
    await cashA.call('public.liftArrest', { clientId, id, date: '2026-03-20', reason: 'Die Person hat 1.000 € hinterlegt.' })
    const [a] = await cashA.call('public.arrests', { clientId })
    expect(a).toMatchObject({ liftedOn: '2026-03-20', acts: [{ endedOn: '2026-03-20', liftId: expect.any(Number), holder: { name: 'Olaf Beispiel' } }, { endedOn: '2026-03-20', liftId: expect.any(Number) }] })
    expect(await files(t, a.liftId, a.acts[0].liftId, a.acts[1].liftId)).toEqual([200, 200, 200])
    await expect(cashA.call('public.liftArrest', { clientId, id, date: '2026-03-21', reason: 'Noch einmal' })).rejects.toThrow('schon beendet')
  })
  test('Baden-Württemberg: zu spät zugestellt wirkt nicht, die Gebühr folgt der Hinterlegungssumme (§ 324 Abs. 3 AO, § 2 Abs. 2 LVwVGKO)', async () => {
    const t = await town(w, { state: 'BW' })
    const { clientId, cashA } = t
    const { reference, partnerId } = await claim(t, 900_00, 'BW', 'Vergnügungssteuer', '3032')
    const { id } = await cashA.call('public.orderArrest', { clientId, partnerId, reference, date: '2026-03-10', by: 'office', claims: [{ text: 'Vergnügungssteuer', amount: 900_00 }], deposit: 1_400_00, reason })
    await expect(cashA.call('public.orderArrest', { clientId, partnerId, date: '2026-03-10', by: 'court', court, claims: [{ text: 'Vergnügungssteuer', amount: 900_00 }], deposit: 1_400_00, reason })).rejects.toThrow('selbst an')
    expect((await cashA.call('public.arrests', { clientId }))[0].fees.claim).toBe(25_00)
    const { id: act } = await cashA.call('public.actArrest', { clientId, id, kind: 'bank', date: '2026-03-11', holder: bank, fee: 0 })
    await cashA.call('public.serveArrest', { clientId, id, act, date: '2026-03-12' })
    expect((await cashA.call('public.arrests', { clientId }))[0]).toMatchObject({ serveBy: '2026-03-18', void: false })
    await cashA.call('public.serveArrest', { clientId, id, date: '2026-03-23' })
    expect((await cashA.call('public.arrests', { clientId }))[0].void).toBe(true)
    await handOver(t, reference)
    await expect(cashA.call('public.collectArrest', { clientId, id, reference, date: '2026-04-14' })).rejects.toThrow('nicht rechtzeitig')
  })
  test('Niedersachsen: das Amtsgericht ordnet an, der Monat läuft ab dem Eingang (§ 64 NVwVG, § 929 Abs. 2 ZPO)', async () => {
    const t = await town(w, { state: 'NI' })
    const { clientId, cashA } = t
    const { partnerId } = await claim(t, 5_000_00, 'NI', 'Gewerbesteuer', '3013')
    const ask = { clientId, partnerId, date: '2026-03-02', by: 'court', court, claims: [{ text: 'Gewerbesteuer', amount: 5_000_00 }], deposit: 6_000_00, reason }
    await expect(cashA.call('public.orderArrest', { ...ask, by: 'office' })).rejects.toThrow('nur das Amtsgericht')
    const { id } = await cashA.call('public.orderArrest', ask)
    const act = { clientId, id, kind: 'bank', date: '2026-03-13', holder: bank, fee: 0 }
    await expect(cashA.call('public.actArrest', act)).rejects.toThrow('was das Gericht entschieden hat')
    await cashA.call('public.answerArrest', { clientId, id, granted: true, signedOn: '2026-03-10', receivedOn: '2026-03-12', deposit: 5_500_00 })
    await cashA.call('public.actArrest', act)
    const [a] = await cashA.call('public.arrests', { clientId })
    expect(a).toMatchObject({ deposit: 5_500_00, actBy: '2026-04-13', serveBy: '2026-03-20' })
    const other = await cashA.call('public.orderArrest', ask)
    await expect(cashA.call('public.answerArrest', { clientId, id: other.id, granted: false, signedOn: '2026-03-10', receivedOn: '2026-03-12' })).rejects.toThrow('abgelehnt')
    await cashA.call('public.answerArrest', { clientId, id: other.id, granted: false, signedOn: '2026-03-10', receivedOn: '2026-03-12', note: 'Arrestgrund nicht glaubhaft' })
    await expect(cashA.call('public.actArrest', { ...act, id: other.id })).rejects.toThrow('schon beendet')
  })
  test('Bayern: ohne eingetragene Rechtsgrundlage kein Arrest', async () => {
    const t = await town(w, { state: 'BY' })
    const { clientId, cashA } = t
    const { partnerId } = await claim(t, 900_00, 'BY')
    const ask = { clientId, partnerId, date: '2026-03-02', by: 'office', claims: [{ text: 'Gewerbesteuer', amount: 900_00 }], deposit: 1_000_00, reason }
    await expect(cashA.call('public.orderArrest', ask)).rejects.toThrow('nicht im Programm')
    const { config } = await t.chief.call('public.info', { clientId })
    await t.chief.call('public.saveSettings', { ...config, clientId, arrestLaw: '§ 324 der Abgabenordnung' })
    expect((await cashA.call('public.orderArrest', ask)).nr).toBe(1)
  })
})

describe('Rang im Zwangsversteigerungsgesetz', () => {
  const rank = (charge: 'yearly' | 'once' | null, due: string, pursuing = true, seizedOn = '2026-12-20', last: string | null = '2026-11-15') => landRank(charge, due, seizedOn, last, pursuing)
  test('Grundsteuer: die letzte Rate vor der Beschlagnahme und zwei Jahre davor (§ 10 Abs. 1 Nr. 3 und § 13 ZVG)', () => {
    expect(rank('yearly', '2026-11-15')).toBe(3)
    expect(rank('yearly', '2027-02-15')).toBe(3)
    expect(rank('yearly', '2024-11-15')).toBe(3)
    expect(rank('yearly', '2024-08-15')).toBe(5)
    expect(rank('yearly', '2024-08-15', false)).toBe(7)
    // No due date in the last two years: the seizure itself decides (§ 13 Abs. 3 ZVG).
    expect(rank('yearly', '2024-12-20', true, '2026-12-20', '2024-08-15')).toBe(3)
    expect(rank('yearly', '2024-12-19', true, '2026-12-20', '2024-08-15')).toBe(5)
  })
  test('Beiträge vier Jahre, andere Forderungen nur für den, der betreibt (§ 10 Abs. 1 Nr. 3, 5 und 7 ZVG)', () => {
    expect(rank('once', '2022-12-20')).toBe(3)
    expect(rank('once', '2022-12-19')).toBe(5)
    expect(rank('once', '2022-12-19', false)).toBe(7)
    expect([rank(null, '2026-11-15'), rank(null, '2026-11-15', false)]).toEqual([5, null])
    expect([chargeOf('Grundsteuer B 2026'), chargeOf('Erschließungsbeitrag Am Bach'), chargeOf('Hundesteuer')]).toEqual(['yearly', 'once', null])
  })
  test('Gebühr des Antrags (§ 12 Abs. 1a Nr. 3 VO VwVG NRW, § 5a Abs. 1 VwVKostVO)', () => {
    expect(landSaleFee(enforcementRules.NW!, 2_000_50)).toBe(90_00)
    expect([landSaleFee(enforcementRules.NI!, 199_99), landSaleFee(enforcementRules.NI!, 200_00)]).toEqual([0, 80_00])
    expect(landSaleFee(null, 200_00)).toBeNull()
  })
})

describe('Zwangsversteigerung und Zwangsverwaltung', () => {
  const plots = [{ register: 'Musterau', sheet: '0417', number: '2', parcel: 'Flur 5, Flurstück 88' }]
  test('beantragen, Beschlagnahme eintragen, zum Termin anmelden, zurücknehmen (§§ 15, 27, 29 und 37 ZVG, § 322 AO)', async () => {
    const t = await town(w)
    const { clientId, cashA } = t
    const { reference } = await claim(t, 2_000_00, 'NW', 'Grundsteuer B 2026')
    const ask = { clientId, reference, date: '2026-04-20', kind: 'both', court, plots, tried: 'Konto ohne Guthaben, Besuch am 17. April ohne Ergebnis', confirmed: true, fee: 90_00 }
    await expect(cashA.call('public.applyLand', ask)).rejects.toThrow('noch nicht an die Vollstreckung')
    await handOver(t, reference)
    await expect(cashA.call('public.applyLand', { ...ask, tried: '' })).rejects.toThrow('bewegliche Sachen')
    await expect(cashA.call('public.applyLand', { ...ask, confirmed: false })).rejects.toThrow('prüft es nicht')
    const terms = await cashA.call('public.landTerms', { clientId, reference, date: '2026-04-20', kind: 'both' })
    expect(terms).toMatchObject({ fee: 90_00, feeLaw: '§ 12 Abs. 1a Nr. 3 VO VwVG NRW' })
    // The penalty shares the class of the tax, the reminder fee stands in class 5.
    expect(terms.claims.map((c: { text: string; rank: number }) => [/Mahn/.test(c.text), c.rank]).sort()).toEqual([[false, 3], [false, 3], [true, 5]])
    const before = await open(t, reference)
    const { id } = await cashA.call('public.applyLand', ask)
    const at = async () => (await cashA.call('public.landCases', { clientId, reference }))[0]
    expect(await open(t, reference)).toBe(before + 90_00)
    expect((await at()).claims.map((c: { rank: number }) => c.rank)).toEqual([3, 3, 5])
    await expect(cashA.call('public.applyLand', ask)).rejects.toThrow('läuft schon')
    await expect(cashA.call('public.registerLand', { clientId, id, date: '2026-05-20' })).rejects.toThrow('Aktenzeichen')
    await cashA.call('public.updateLand', { clientId, id, courtNr: '12 K 34/26', seizedOn: '2026-05-04', hearingOn: '2027-03-09' })
    await cashA.call('public.registerLand', { clientId, id, date: '2026-05-20' })
    await cashA.call('public.endLand', { clientId, id, date: '2026-06-01', result: 'withdrawn', note: 'Raten vereinbart', dropFee: true })
    const l = await at()
    expect(l).toMatchObject({ courtNr: '12 K 34/26', endedOn: '2026-06-01', result: 'withdrawn' })
    expect(await files(t, l.documentId, l.copyId, l.claimId, l.endId)).toEqual([200, 200, 200, 200])
  })
  test('in einem Verfahren anderer nur öffentliche Lasten anmelden (§ 10 Abs. 1 Nr. 3 und § 45 ZVG)', async () => {
    const t = await town(w)
    const { clientId, cashA } = t
    const [land, dog] = [await claim(t, 480_00, 'NW', 'Grundsteuer B 2026'), await claim(t, 96_00, 'NW', 'Hundesteuer 2026')]
    const ask = { clientId, date: '2026-03-02', kind: 'claim', court, plots, courtNr: '7 K 2/26', seizedOn: '2026-01-12', hearingOn: '2026-12-01' }
    await expect(cashA.call('public.applyLand', { ...ask, reference: dog.reference })).rejects.toThrow('nur öffentliche Lasten')
    await expect(cashA.call('public.applyLand', { ...ask, reference: land.reference, courtNr: '' })).rejects.toThrow('Aktenzeichen')
    const { id } = await cashA.call('public.applyLand', { ...ask, reference: land.reference })
    const [l] = await cashA.call('public.landCases', { clientId, reference: land.reference })
    expect(l).toMatchObject({ id, amount: 480_00, fee: 0, claims: [{ rank: 3 }] })
    await cashA.call('public.endLand', { clientId, id, date: '2026-12-01', result: 'sold' })
    expect((await cashA.call('public.landCases', { clientId, reference: land.reference }))[0]).toMatchObject({ result: 'sold', endId: null })
  })
})
