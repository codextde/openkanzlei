/** Refunds after the AAG: amounts, periods and causes worked out by hand (§ 1 AAG, § 4 EFZG, Verfahrensbeschreibung AAG 2.4). */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import type { AbsenceKind, SickCause } from '../../src/core/payroll/kinds.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { levyClaims } from '../../src/server/modules/payroll/levies.ts'
import { removeAbsence, setAbsence } from '../../src/server/modules/payroll/service.ts'
import type { PayrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { svFileSettings } from '../../src/server/modules/payroll/settings.ts'
import { svGroups, svItems } from '../../src/server/modules/payroll/svFiles.ts'
import { getClient } from '../../src/server/access.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'
import { contact, listen, office, start } from './transportWorld.ts'

listen()
let w: World
beforeAll(async () => void (w = await world()))
const make = (record: Partial<RecordInput> = {}, settings: Partial<PayrollSettings> = {}) => {
  const p = person(w.db, { record: { salary: 3_100_00, sex: 'w', svNumber: '15070685C108', street: 'Hauptstr. 12', zip: '70173', city: 'Stuttgart', ...record }, settings: { partial: 'calendar', companyNumber: '12345671', since: '2026-01', ...settings } })
  w.db.update('clients', p.client.id, { street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender: '', contact, reason: 1, questions: null, resultMail: '' })
  const client = () => getClient(w.db, p.client.id)
  return {
    ...p, client,
    away: (kind: AbsenceKind, start: string, end: string, cause?: SickCause) => setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind, start, end, cause, ref: `leave:${start}` }),
    claims: () => levyClaims(w.db, client(), 2026).sort((a, b) => a.from.localeCompare(b.from)),
    items: (month: string) => svItems(w.db, client(), month, '2026-07-15T10:00:00').filter((i) => i.procedure === 'refund'),
    findings: (month: string) => svGroups(w.db, client(), svItems(w.db, client(), month, '2026-07-15T10:00:00'), '2026-07-15T10:00:00').filter((g) => g.procedure === 'refund').flatMap((g) => g.findings),
    note: (kind: string, start: string, note: object) => w.call('payroll.saveClaimNote', { clientId: p.client.id, employeeId: p.employeeId, month: start.slice(0, 7), kind, start, note: { workedFirstDay: false, cause: 'illness', ban: 'doctor', ...note } }),
  }
}

describe('continued pay (U1)', () => {
  test('without overtime (§ 4 Abs. 1a EFZG), one claim for each illness', () => {
    const p = make({ salary: 3_000_00 }, { partial: 'workdays' })
    p.away('sick', '2026-03-02', '2026-03-03')
    p.away('sick', '2026-03-26', '2026-03-27')
    p.lock('2026-03', [{ nr: '1100', quantity: 40, rate: 25_00 }])
    // 3,000 × 2 / 22 working days; AOK Baden-Württemberg refunds 70 %.
    expect(p.claims()).toMatchObject([['2026-03-02', '2026-03-03'], ['2026-03-26', '2026-03-27']].map(([from, to]) => ({ kind: 'U1', from, to, days: 2, unit: 'workdays', pay: 272_73, refund: 190_91 })))
  })
  test('by calendar days where the pay is worked out like that, with the employer’s contributions named', () => {
    const p = make()
    p.away('sick', '2026-03-02', '2026-03-11')
    p.lock('2026-03')
    // 3,100 × 10 / 31. KV 7.3 + 1.495, PV 1.8, RV 9.3, ALV 1.3: 21.195 % (§§ 249, 249a SGB V, § 168 SGB VI). The refund rate covers them.
    expect(p.claims()).toMatchObject([{ from: '2026-03-02', to: '2026-03-11', days: 10, unit: 'calendar', pay: 1_000_00, shares: 211_95, charged: 1_000_00, refund: 700_00 }])
    expect(p.items('2026-03')[0]!.record).toMatchObject({ values: { DBAU: [{ fbrutau: 1_000_00, fagant: 211_95, svae: 1_000_00, ausfallz: 10_00, artausfallz: 1, 'eb-u': 700_00, lat: '2026-02-27' }] } })
    expect(p.findings('2026-03')).toEqual([])
  })
  test('the employer’s contributions to a company pension went on too: a figure of their own, never in the pay (§ 1 Abs. 1 AAG)', () => {
    const plan = (p: ReturnType<typeof make>, employer: number, more: object = {}) => w.db.insert('payPlans', { employeeId: p.employeeId, clientId: p.client().id, kind: 'insurance', provider: 'Alster Leben', employee: 0, employer, start: '2026-01-01', ...more })
    const p = make()
    plan(p, 310_00)
    p.away('sick', '2026-03-02', '2026-03-11')
    p.lock('2026-03')
    // 3,100 and 310 × 10 / 31, both at 70 %.
    expect(p.claims()).toMatchObject([{ pay: 1_000_00, pension: 100_00, shares: 211_95, refund: 770_00 }])
    expect(p.items('2026-03')[0]!.record).toMatchObject({ values: { DBAU: [{ fbrutau: 1_000_00, fagant: 211_95, ezb: 100_00, 'eb-u': 770_00 }] } })
    expect(p.findings('2026-03')).toEqual([])
    // In a second job the contribution is contributable, still it is no pay that went on.
    const second = make({ mainJob: false, taxClass: 6 })
    plan(second, 310_00)
    second.away('ban', '2026-03-02', '2026-03-11')
    second.lock('2026-03')
    expect(second.claims()).toMatchObject([{ kind: 'U2', pay: 1_000_00, pension: 100_00, shares: 211_95, refund: 1_311_95 }])
    // What the firm keeps for itself, or pays to a Unterstützungskasse, is no pay of the person.
    const support = make()
    plan(support, 310_00, { kind: 'support' })
    support.away('sick', '2026-03-02', '2026-03-11')
    support.lock('2026-03')
    expect(support.claims()[0]!.pension).toBeUndefined()
  })
  test('the pay stands there as it went on, the refund goes to the ceiling where the insurer says so', () => {
    // KARL MAYER BKK, 60 % up to the ceiling of 8,450; ill the whole of April.
    const p = make({ salary: 9_000_00, insurer: '48063096' })
    p.away('sick', '2026-04-01', '2026-04-30')
    p.lock('2026-04')
    expect(p.claims()).toMatchObject([{ pay: 9_000_00, charged: 8_450_00, refund: 5_070_00 }])
  })
  test('an accident at work marks the claim, a donation makes none (§ 3a EFZG)', () => {
    const p = make()
    p.away('sick', '2026-03-02', '2026-03-06', 'accident')
    p.away('sick', '2026-03-16', '2026-03-20', 'donation')
    p.lock('2026-03')
    expect(p.claims()).toMatchObject([{ from: '2026-03-02', to: '2026-03-06', note: { cause: 'workAccident' } }])
    expect(p.items('2026-03')[0]!.record).toMatchObject({ values: { DBAU: [{ urau: 2, abtg: 'N' }] } })
  })
  test('a first day that was worked is taken out once, the cause holds for the whole illness', async () => {
    const p = make()
    p.away('sick', '2026-03-23', '2026-04-10')
    p.lock('2026-03')
    p.lock('2026-04')
    await p.note('sick', '2026-03-23', { workedFirstDay: true, cause: 'thirdParty' })
    // 24 to 31 March: 3,100 × 8 / 31. 1 to 10 April: 3,100 × 10 / 30.
    expect(p.claims()).toMatchObject([{ from: '2026-03-24', days: 8, pay: 800_00, lastWorked: '2026-03-23', note: { cause: 'thirdParty' } }, { from: '2026-04-01', days: 10, pay: 1_033_33, lastWorked: '2026-03-20', note: { cause: 'thirdParty' } }])
  })
  describe('in a month with short-time work only the hours that were paid count (§ 4 Abs. 3 EFZG)', () => {
    const gap = 'Ausfallstunden durch Kurzarbeit an den Krankheitstagen'
    test('by the hour: the claim asks how many hours of the illness were lost', async () => {
      const p = make({ payKind: 'hourly', salary: 20_00 })
      p.away('sick', '2026-03-16', '2026-03-27')
      p.lock('2026-03', [{ nr: '6000', quantity: 40 }])
      expect(p.items('2026-03')[0]!.gaps).toEqual([gap])
      await expect(w.call('payroll.submitLevyClaims', { clientId: p.client().id, keys: [{ employeeId: p.employeeId, month: '2026-03', kind: 'sick', start: '2026-03-16' }], ticket: null, date: '2026-04-10' })).rejects.toThrow('Ausfallstunden')
      await p.note('sick', '2026-03-16', { offHours: { '2026-03': 40 } })
      // Ten days of eight hours, forty of them lost: 40 × 20.00. The employer's part on it is 21.195 %, without the contributions for the lost pay.
      expect(p.claims()).toMatchObject([{ days: 40, unit: 'hours', pay: 800_00, charged: 800_00, shares: 169_56, refund: 560_00 }])
      expect(p.items('2026-03')[0]!.gaps).toEqual([])
      expect(p.findings('2026-03')).toEqual([])
      await p.note('sick', '2026-03-16', { offHours: { '2026-03': 0 } })
      expect(p.claims()).toMatchObject([{ days: 80, pay: 1_600_00 }])
    })
    test('nothing was paid on the days of the illness: nothing is claimed, and nothing waits', async () => {
      const p = make({ payKind: 'hourly', salary: 20_00 })
      p.away('sick', '2026-03-16', '2026-03-27')
      p.lock('2026-03', [{ nr: '6000', quantity: 72 }])
      expect(p.items('2026-03')).toHaveLength(1)
      // Worked on the first day, and the other nine are lost altogether.
      await p.note('sick', '2026-03-16', { workedFirstDay: true, offHours: { '2026-03': 72 } })
      expect([p.claims(), p.items('2026-03')]).toEqual([[], []])
    })
    test('a salary: the cut for the lost hours lowers the pay of the days they fall on', async () => {
      const p = make()
      p.away('sick', '2026-03-02', '2026-03-11')
      p.lock('2026-03', [{ nr: '6000', quantity: 44 }])
      await p.note('sick', '2026-03-02', { offHours: { '2026-03': 32 } })
      // 44 of 176 hours cost 775.00. 3,100 × 10 / 31 less 775 × 32 / 44.
      expect(p.claims()).toMatchObject([{ days: 10, unit: 'calendar', pay: 436_36 }])
    })
    test('ill since the time before: the hours at the level of Kurzarbeitergeld are those of the illness', async () => {
      const p = make({ payKind: 'hourly', salary: 20_00 })
      await w.call('payroll.saveShortTime', { clientId: p.client().id, id: null, data: { kind: 'normal', department: null, companyNumber: '12345671', kugNumber: null, caseNumber: null, agency: null, council: false, start: '2026-03-01', end: '2026-05-31', note: null } })
      p.away('sick', '2026-02-23', '2026-03-13')
      p.lock('2026-02')
      p.lock('2026-03', [{ nr: '6000', quantity: 40 }, { nr: '6002', quantity: 40 }])
      // 2 to 13 March are 80 hours, 40 of them without pay.
      expect(p.claims().at(-1)).toMatchObject({ from: '2026-03-01', days: 40, pay: 800_00 })
      expect(p.items('2026-03')[0]!.gaps).toEqual([])
    })
  })
  test('privately insured: the record leaves the insurer empty and goes out', () => {
    const p = make({ contributionGroup: '0110', privateHealth: 600_00, privateCare: 60_00 })
    p.away('sick', '2026-03-02', '2026-03-11')
    p.lock('2026-03')
    expect(p.items('2026-03')[0]).toMatchObject({ gaps: [], record: { values: { bbnrkk: null, 'art-vers': 1 } } })
    expect(p.findings('2026-03')).toEqual([])
  })
})

describe('ban on work (U2)', () => {
  const ban = (insurer: string, salary = 3_100_00) => {
    const p = make({ insurer, salary })
    p.away('ban', '2026-03-09', '2026-05-31')
    p.away('maternity', '2026-06-10', '2026-09-16')
    p.lock('2026-03')
    return p
  }
  test('from its first day, with the contributions as each insurer refunds them', () => {
    // 3,100 × 23 / 31 = 2,300.
    const expected = { kind: 'U2', type: 'ban', from: '2026-03-09', to: '2026-03-31', pay: 2_300_00, percent: 100 }
    // Techniker: the real ones, KV 7.3 + 1.345, PV 1.8, RV 9.3, ALV 1.3 = 21.045 %.
    expect(ban('15027365').claims()).toMatchObject([{ ...expected, shares: 484_04, refund: 2_784_04 }])
    // AOK NordWest: 20 % of the pay.
    expect(ban('33526082').claims()).toMatchObject([{ ...expected, refund: 2_760_00 }])
    // DAK: 21.5 % of the pay, at most the real ones.
    const [dak] = ban('48698890').claims()
    expect(dak!.refund).toBe(2_300_00 + Math.min(494_50, dak!.shares))
  })
  test('the pay typed in as wage type 1083 without the days: the claim waits for beginning and end', () => {
    const p = make()
    p.lock('2026-03', [{ nr: '1083', amount: 500_00 }])
    expect(p.claims()).toMatchObject([{ type: 'ban', pay: 500_00, noPeriod: true }])
    expect(p.items('2026-03')[0]!.gaps).toContain('Fehlzeit „Beschäftigungsverbot“, sie nennt Beginn und Ende')
  })
})

test('how the insurer pays: to an account, against the next contributions, as a credit', () => {
  const p = make()
  p.away('sick', '2026-03-02', '2026-03-11')
  p.lock('2026-03')
  const pays = (bank: object) => {
    saveClientSetting(w.db, p.client().id, 'svFiles', { ...svFileSettings(p.client()), bank: { iban: '', bic: '', holder: '', ...bank } })
    expect(p.findings('2026-03')).toEqual([])
    return (p.items('2026-03')[0]!.record as { values: { DBBV: object[] } }).values.DBBV[0]
  }
  expect(pays({})).toEqual({ übver: 2 })
  expect(pays({ iban: 'DE02 1203 0000 0000 2020 51' })).toMatchObject({ übver: 0, iban: 'DE02120300000000202051' })
  expect(pays({ iban: 'DE02 1203 0000 0000 2020 51', way: 'offset' })).toEqual({ übver: 1, vermo: 202607 })
  expect(pays({ iban: 'DE02 1203 0000 0000 2020 51', way: 'credit' })).toEqual({ übver: 2 })
})

describe('a claim that is out stays as it was (Verfahrensbeschreibung AAG 2.1.4)', () => {
  const rows = (clientId: number) => w.call<any[]>('payroll.levyClaims', { clientId, year: 2026 })
  test('noted by hand: a change of period or amount is shown, the user decides', async () => {
    const p = make()
    const { id: clientId } = p.client()
    p.away('sick', '2026-03-02', '2026-03-11')
    p.lock('2026-03')
    const key = { employeeId: p.employeeId, month: '2026-03', kind: 'sick', start: '2026-03-02' }
    await w.call('payroll.submitLevyClaims', { clientId, keys: [key], ticket: 'T1', date: '2026-04-02' })
    expect(await rows(clientId)).toMatchObject([{ state: 'submitted', refund: 700_00, filed: { submittedAt: '2026-04-02', ticket: 'T1', byFile: false } }])
    expect(p.items('2026-03')).toEqual([])
    await expect(w.call('payroll.submitLevyClaims', { clientId, keys: [key], ticket: null, date: '2026-04-03' })).rejects.toThrow('nicht mehr offen')
    // The cause alone changes neither period nor amount.
    await p.note('sick', '2026-03-02', { cause: 'workAccident' })
    expect(await rows(clientId)).toMatchObject([{ state: 'submitted' }])

    p.away('sick', '2026-03-02', '2026-03-13')
    const [changed] = await rows(clientId)
    expect(changed).toMatchObject({ state: 'changed', to: '2026-03-13', refund: 840_00, filed: { to: '2026-03-11', refund: 700_00 } })
    await w.call('payroll.keepLevyClaim', { clientId, id: changed.filed.id })
    expect(await rows(clientId)).toMatchObject([{ state: 'submitted' }])
    p.away('sick', '2026-03-02', '2026-03-12')
    await w.call('payroll.cancelLevyClaim', { clientId, id: changed.filed.id })
    expect((await rows(clientId)).map((r) => [r.state, r.refund])).toEqual([['open', 770_00], ['cancelling', 700_00]])
    await w.call('payroll.submitLevyClaims', { clientId, keys: [key], ticket: null, date: '2026-04-20' })
    await expect(w.call('payroll.reopenLevyClaim', { clientId, id: changed.filed.id })).rejects.toThrow('gehört dazu')
    await w.call('payroll.closeLevyCancellation', { clientId, id: changed.filed.id, ticket: 'S1', date: '2026-04-20' })
    expect((await rows(clientId)).map((r) => [r.state, r.refund])).toEqual([['submitted', 770_00]])
    // Not ill after all: the claim does not just disappear.
    removeAbsence(w.db, clientId, { ref: 'leave:2026-03-02' })
    expect((await rows(clientId)).map((r) => [r.state, r.refund])).toEqual([['gone', 770_00]])
  })
  test('sent as a file: the cancellation repeats it with the id of the original, the new claim has an id of its own', async () => {
    const p = await start(w, '87654322')
    const { clientId, employeeId } = p
    setAbsence(w.db, clientId, { employeeId, kind: 'sick', start: '2026-03-02', end: '2026-03-06', ref: 'leave:1' })
    p.lock('2026-03')
    const items = () => svItems(w.db, getClient(w.db, clientId), '2026-03', '2026-07-15T10:00:00').filter((i) => i.procedure === 'refund')
    const [first] = items()
    expect(await p.call('sendSvFile', { id: await p.write('refund', office, '2026-03') })).toMatchObject({ state: 'accepted' })
    const [sent] = await rows(clientId)
    expect(sent).toMatchObject({ state: 'submitted', filed: { byFile: true, ticket: expect.any(String) } })
    expect(items()).toEqual([])
    await expect(p.call('reopenLevyClaim', { id: sent.filed.id })).rejects.toThrow('stornieren')

    setAbsence(w.db, clientId, { employeeId, kind: 'sick', start: '2026-03-02', end: '2026-03-04', ref: 'leave:1' })
    await p.call('cancelLevyClaim', { id: sent.filed.id })
    const [cancellation, again] = items()
    expect(cancellation).toMatchObject({ gaps: [], about: { of: first!.id, cancels: true }, record: { values: { dsid_ur: first!.id, DBAU: [{ kennzv: 1, 'eb-u': String(sent.refund).padStart(9, '0'), 'ezeit-bis': '20260306' }] } } })
    expect(again).toMatchObject({ gaps: [], record: { values: { DBAU: [{ kennzv: 0, 'ezeit-bis': '2026-03-04' }] } } })
    expect(new Set([first!.id, cancellation!.id, again!.id]).size).toBe(3)
    expect(await p.call('sendSvFile', { id: await p.write('refund', office, '2026-03') })).toMatchObject({ state: 'accepted' })
    expect(await rows(clientId)).toMatchObject([{ state: 'submitted', to: '2026-03-04' }])
    expect(items()).toEqual([])
  })
  test('claims from before the program kept a record of them are noted in one step, up to a month', async () => {
    const p = make()
    const clientId = p.client().id
    p.away('sick', '2026-01-12', '2026-01-16')
    p.away('sick', '2026-02-09', '2026-02-13')
    p.away('sick', '2026-03-02', '2026-03-06')
    for (const m of ['2026-01', '2026-02', '2026-03']) p.lock(m)
    const old = () => w.call('payroll.oldLevyClaims', { clientId })
    // 5 of 31, 28 and 31 days of 3,100, and 70 percent of it.
    expect(await old()).toEqual([{ month: '2026-01', count: 1, refund: 350_00 }, { month: '2026-02', count: 1, refund: 387_50 }, { month: '2026-03', count: 1, refund: 350_00 }])
    await w.call('payroll.noteOldLevyClaims', { clientId, until: '2026-02' })
    expect((await rows(clientId)).map((r) => [r.month, r.state, r.filed?.ticket ?? null])).toEqual([['2026-03', 'open', null], ['2026-02', 'submitted', 'nachträglich vermerkt'], ['2026-01', 'submitted', 'nachträglich vermerkt']])
    // Only asked while nothing is noted.
    expect(await old()).toEqual([])
  })
  test('the first month alone is nothing old', async () => {
    const p = make()
    p.away('sick', '2026-01-12', '2026-01-16')
    p.lock('2026-01')
    expect(await w.call('payroll.oldLevyClaims', { clientId: p.client().id })).toEqual([])
  })
})
