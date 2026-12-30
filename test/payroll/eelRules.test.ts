/** Who gets which certificate and what triggers it: Verfahrensbeschreibung EEL 13.4, 2.2.2.3, 3.1.18, 3.10, 3.12, 3.15; §§ 44, 45 SGB V, § 45 SGB VII, § 20 SGB VI, § 3a EFZG. */
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import type { FieldValues } from '../../src/core/payroll/recordFormat.ts'
import { type World, world } from '../helpers.ts'
import { eelPerson, only } from './eel.ts'

let w: World
beforeAll(async () => {
  setSystemTime(new Date('2026-07-01T09:00:00Z'))
  w = await world()
})
afterAll(() => void setSystemTime())
const make = (...a: Parameters<typeof eelPerson> extends [World, ...infer R] ? R : never) => eelPerson(w, ...a)
const fixed = { workedFirstDay: false, payType: '2' }
const accident = { direct: false, accident: '2026-04-13', fileNumber: 'A 12/26', institution: '120390887' }
const privately = { contributionGroup: '0110', privateHealth: 500_00, privateCare: 80_00 } as const
const small = { salary: 500_00, kind: 'minijob', personGroup: '109', contributionGroup: '6100', taxMode: 'flat2' } as const
const until = (p: ReturnType<typeof make>, last: number) => { for (let m = 1; m <= last; m++) p.lock(`2026-0${m}`) }
const suggested = async (p: ReturnType<typeof make>) => (await p.page()).suggestions.map((s: { kind: string; start: string }) => [s.kind, s.start])

describe('who has a claim (3.1.18)', () => {
  test('the privately insured and small jobs get nothing from the health insurer', async () => {
    for (const record of [privately, small]) {
      const p = make(record)
      until(p, 3)
      p.absence('sick', '2026-04-13', '2026-06-30')
      const gaps = async (kind: 'sick' | 'prior' | 'childSick') => (await p.sheet(kind, '2026-04-13', '2026-06-30', { ...fixed, paidLeave: '3', paidDaysYear: 0 })).gaps.join()
      const words = record === small ? 'Anspruch auf Krankengeld' : 'Gesetzliche Krankenkasse'
      expect(await gaps('sick')).toContain(words)
      expect(await gaps('prior')).toContain(words)
      expect(await gaps('childSick')).toContain(words)
      expect(await suggested(p)).toEqual([])
    }
    // Maternity pay does not depend on Krankengeld: a small job is no hindrance, private insurance is.
    const [mini, other] = [make(small), make(privately)]
    for (const p of [mini, other]) until(p, 3)
    expect((await mini.sheet('maternity', '2026-04-20', '2026-08-01', { payType: '2' })).gaps).toEqual([])
    expect((await other.sheet('maternity', '2026-04-20', '2026-08-01', { payType: '2' })).gaps.join()).toContain('Gesetzliche Krankenkasse')
  })
  test('after an accident at work the accident insurance pays them itself; the file goes to an office of a health insurer all the same (2.2.2.3)', async () => {
    const p = make(privately)
    until(p, 3)
    p.absence('sick', '2026-04-13', '2026-06-30', { cause: 'accident' })
    expect(await suggested(p)).toEqual([['injury', '2026-04-13']])
    const s = await p.sheet('injury', '2026-04-13', '2026-06-30', { ...fixed, ...accident })
    expect([s.gaps, s.value('Empfänger')]).toEqual([[], 'Unfallversicherung'])
    expect(await p.group('2026-05')).toMatchObject({ receiver: '64672791', findings: [] })
    expect((await p.written('2026-05'))[0]).toMatchObject({ abgabegrund: '21', empfaengernummer: '22672327' })
  })
  test('Übergangsgeld needs insurance in the pension insurance', async () => {
    const p = make({ contributionGroup: '1011' })
    until(p, 3)
    p.absence('sick', '2026-04-13', '2026-05-03', { cause: 'cure' })
    expect(await suggested(p)).toEqual([])
    expect((await p.sheet('rehab', '2026-04-13', '2026-05-03', fixed)).gaps.join()).toContain('Pflichtversicherung in der Rentenversicherung')
  })
  test('the number of the accident insurance comes from the published list', async () => {
    const p = make()
    until(p, 3)
    p.absence('sick', '2026-04-13', '2026-06-30', { cause: 'accident' })
    expect((await p.sheet('injury', '2026-04-13', '2026-06-30', { ...fixed, ...accident, institution: '123456789' })).gaps).toEqual(['Unfallversicherungsträger'])
  })
})

describe('what triggers a certificate', () => {
  test('one for a chain of sick notes, for its first day and once the pay ends', async () => {
    const p = make()
    until(p, 3)
    p.absence('sick', '2026-04-13', '2026-05-22')
    expect(await suggested(p)).toEqual([])
    p.absence('sick', '2026-05-23', '2026-06-12')
    p.absence('sick', '2026-06-13', '2026-07-31')
    expect(await suggested(p)).toEqual([['sick', '2026-04-13']])
    // Six weeks from 13 April: 24 May (§ 3 Abs. 1 EFZG).
    expect((await p.sheet('sick', '2026-04-13', '2026-07-31', fixed)).value('Entgelt fortgezahlt bis')).toBe('24.05.2026')
    expect(await suggested(p)).toEqual([])
  })
  test('the cause decides: accident, cure, donor, escort', async () => {
    const of = async (kind: 'sick' | 'escort', cause?: 'accident' | 'cure' | 'donation') => {
      const p = make()
      until(p, 3)
      p.absence(kind, '2026-04-13', '2026-06-30', cause ? { cause } : {})
      return (await suggested(p))[0]?.[0]
    }
    expect([await of('sick'), await of('sick', 'accident'), await of('sick', 'cure'), await of('sick', 'donation'), await of('escort')]).toEqual(['sick', 'injury', 'rehab', undefined, 'companion'])
  })
  test('a benefit that runs at the change of program: one message 99', async () => {
    const p = make({ start: '2019-01-01' }, { since: '2026-06' })
    p.absence('sick', '2026-03-02', '2026-08-31')
    expect(await suggested(p)).toEqual([['changeover', '2026-03-02']])
    await p.sheet('changeover', '2026-03-02', '2026-08-31', { payer: 'insurer' })
    expect((await p.group('2026-06'))!.findings).toEqual([])
    const [v] = await p.written('2026-06')
    expect([v!.abgabegrund, v!.DBAL, v!.empfaengernummer]).toEqual(['99', [], '67450665'])
    expect(await suggested(p)).toEqual([])
  })
})

describe('41 and earlier illnesses (3.12)', () => {
  const note = (p: ReturnType<typeof make>, start: string, end: string, certificate: 'none' | 'received') => {
    const { id } = w.db.run("INSERT INTO hrAbsences (clientId, employeeId, kind, start, \"end\", days, status, certificate, createdAt) VALUES (?, ?, 'sick', ?, ?, 1, 'approved', ?, '2026-06-01T08:00:00Z')", [p.client.id, p.employeeId, start, end, certificate])
    p.absence('sick', start, end, { ref: `leave:${id}` })
  }
  test('only with sick notes, at most six months between two illnesses, together at least 30 days', async () => {
    const p = make({ start: '2025-01-01' })
    note(p, '2025-08-04', '2025-08-08', 'received') // more than six months before the next one
    note(p, '2026-03-02', '2026-03-17', 'received')
    note(p, '2026-04-07', '2026-04-08', 'none')
    note(p, '2026-05-04', '2026-05-10', 'received')
    const short = await p.sheet('prior', '2026-05-04', '2026-05-10', {})
    expect(short.gaps.join()).toContain('mindestens 30 bescheinigte Tage')
    w.db.run("UPDATE payAbsences SET \"end\" = '2026-05-17' WHERE employeeId = ? AND start = '2026-05-04'", [p.employeeId])
    const s = await p.sheet('prior', '2026-05-04', '2026-05-17', {})
    // 5 + 16 + 14 days in twelve months; asked about is only March.
    expect([s.gaps, s.value('Bescheinigte Tage in zwölf Monaten'), s.tables[0]!.rows]).toEqual([[], '35', [['1', '02.03.2026', '17.03.2026']]])
    const open = make({ start: '2025-01-01' })
    note(open, '2026-03-02', '2026-03-31', 'received')
    note(open, '2026-05-04', '2026-05-10', 'none')
    expect((await open.sheet('prior', '2026-05-04', '2026-05-10', {})).gaps.join()).toContain('Krankschreibung zur aktuellen Krankheit')
  })
  test('the page reminds of it, unless both are known to be the same illness', async () => {
    const wanted = async (p: ReturnType<typeof make>) => (await w.call('payroll.requests', { clientId: p.client.id })).suggestions.filter((s: { kind: string }) => s.kind === 'prior').map((s: { start: string; reason: string }) => [s.start, s.reason])
    const p = make({ start: '2025-01-01' })
    note(p, '2026-03-02', '2026-03-21', 'received')
    note(p, '2026-05-04', '2026-05-12', 'received')
    // 20 + 9 days.
    expect(await wanted(p)).toEqual([])
    w.db.run("UPDATE payAbsences SET \"end\" = '2026-05-13' WHERE employeeId = ? AND start = '2026-05-04'", [p.employeeId])
    expect(await wanted(p)).toEqual([['2026-05-04', 'Krank seit 04.05.2026. Frühere Krankheit vom 02.03.2026 bis 21.03.2026: dieselbe Ursache würde die sechs Wochen verkürzen']])
    w.db.run("UPDATE payAbsences SET sameRef = 'leave:x' WHERE employeeId = ?", [p.employeeId])
    expect(await wanted(p)).toEqual([])
    const own = make({ start: '2025-01-01', contributionGroup: '0110' })
    note(own, '2026-03-02', '2026-03-21', 'received')
    note(own, '2026-05-04', '2026-05-22', 'received')
    expect(await wanted(own)).toEqual([])
  })
  test('11 names only what an answer of the insurer counts (3.12, reason 3)', async () => {
    const p = make({ salary: 3_600_00 })
    until(p, 5)
    p.absence('sick', '2026-02-02', '2026-02-06')
    p.absence('sick', '2026-03-02', '2026-03-20')
    p.absence('sick', '2026-06-08', '2026-06-28', { cause: 'cure' })
    const plain = await p.sheet('rehab', '2026-06-08', '2026-06-28', fixed)
    expect([plain.value('Kürzere Entgeltfortzahlung wegen Vorerkrankungen'), plain.tables.length]).toEqual(['Nein', 1])
    const counted = { kind: 'benefit', reason: '61', wrongReason: null, of: null, end: null, amount: null, created: '2026-06-20', earlier: { current: null, list: [{ from: '2026-02-02', to: '2026-02-06', proof: '1', counts: '2', partFrom: null, partTo: null }, { from: '2026-03-02', to: '2026-03-20', proof: '1', counts: '1', partFrom: null, partTo: null }] } }
    w.db.insert('payAnswers', { clientId: p.client.id, employeeId: p.employeeId, kind: 'benefit', key: 'k1', data: JSON.stringify(counted), createdAt: '2026-06-20T08:00:00Z' })
    const s = await p.sheet('rehab', '2026-06-08', '2026-06-28', fixed)
    expect(s.gaps).toEqual([])
    expect((await p.group('2026-06'))!.findings).toEqual([])
    const v = (await p.written('2026-06')).at(-1)!
    expect(only(v, 'DBVO')).toMatchObject({ grundav: '3', 'anzahl-au': '01' })
    expect((only(v, 'DBVO').list as FieldValues[])[0]).toMatchObject({ 'beginn-au': '20260302', 'ende-au': '20260320' })
    expect(only(v, 'DBLT').vorer).toBe('J')
  })
})

describe('beside the benefit', () => {
  test('what the firm goes on paying during a measure comes from the last pay (3.15.7 to 3.15.9)', async () => {
    const p = make({ salary: 3_600_00 })
    await w.call('payroll.savePlan', { clientId: p.client.id, row: { employeeId: p.employeeId, kind: 'vwl', provider: 'Bausparkasse', contract: '1', employee: 13_00, employer: 27_00, start: '2026-01-01', end: null, iban: null, bic: null } })
    until(p, 3)
    const s = await p.sheet('retraining', '2026-04-13', '2026-12-31', { ...fixed, job: 'Buchhalterin' })
    expect(s.value('Weitergezahlte vermögenswirksame Leistungen im Monat')).toBe('27,00 €')
    expect((await p.sheet('retraining', '2026-04-13', '2026-12-31', { ...fixed, job: 'Buchhalterin', savings: 0 })).value('Weitergezahlte vermögenswirksame Leistungen im Monat')).toBeUndefined()
  })
  test('the amount is asked for when the firm tops it up, or on a tick (3.1.17)', async () => {
    const p = make()
    until(p, 3)
    p.absence('sick', '2026-04-13', '2026-08-31')
    const mark = async (more: Record<string, boolean | number>) => {
      await p.sheet('sick', '2026-04-13', '2026-08-31', { ...fixed, ...more })
      return (await p.written('2026-05')).at(-1)!.rueckmeldung
    }
    expect([await mark({}), await mark({ amount: true }), await mark({ during: 200_00 })]).toEqual(['N', 'J', 'J'])
    const person = async () => (await p.page()).people.find((x: { id: number }) => x.id === p.employeeId).amount
    expect(await person()).toBe(false)
    w.db.insert('payRecurring', { clientId: p.client.id, employeeId: p.employeeId, nr: '6031', rate: 40_00, start: '2026-05-25' })
    expect(await person()).toBe(true)
  })
  test('pay up to 50 € a month beside the benefit is not named (3.5.1)', async () => {
    const p = make()
    until(p, 3)
    p.absence('sick', '2026-04-13', '2026-08-31')
    expect((await p.sheet('sick', '2026-04-13', '2026-08-31', { ...fixed, during: 50_00 })).value('Brutto im Monat während des Krankengelds')).toBeUndefined()
    expect((await p.sheet('sick', '2026-04-13', '2026-08-31', { ...fixed, during: 50_01 })).value('Brutto im Monat während des Krankengelds')).toBe('50,01 €')
  })
  test('42 asks for the end, 51 tells the pay the contributions take (§ 23c SGB IV)', async () => {
    const p = make()
    until(p, 3)
    p.absence('sick', '2026-04-13', '2026-08-31')
    await p.sheet('benefitEnd', '2026-04-13', '2026-08-31', { payer: 'insurer' })
    await p.sheet('contributable', '2026-06-01', '2026-08-31', { payer: 'insurer', gross: 120_00, net: 95_00 })
    expect((await p.group('2026-06'))!.findings).toEqual([])
    const [end, pay] = await p.written('2026-06')
    expect([end!.abgabegrund, only(end!, 'DBEE')['eel-abag']]).toEqual(['42', '20260413'])
    expect([pay!.abgabegrund, only(pay!, 'DBBE')]).toEqual(['51', expect.objectContaining({ 'zahl-beginn': '20260601', 'beitrpfl-brutto': '00012000', 'beitrpfl-netto': '00009500' })])
    expect((await p.sheet('contributable', '2026-06-01', '2026-08-31', { payer: 'pension', gross: 120_00, net: 95_00 })).gaps.join()).toContain('Rentenversicherung nimmt diese Meldung nicht an')
  })
})
