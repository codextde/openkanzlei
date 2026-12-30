import { describe, expect, test } from 'bun:test'
import { checkRecord, makeSvNumber } from '../../src/core/payroll/checks.ts'
import { readPeople } from '../../src/core/payroll/imports.ts'
import { minijobHints } from '../../src/core/payroll/jobChecks.ts'
import { type RecordInput, zRecord } from '../../src/core/payroll/record.ts'

/** What the program says about somebody, "stop" or "hint" and the field; nothing about a record without gaps. */
const about = (change: Partial<RecordInput>, month = '2026-07') =>
  checkRecord(zRecord.parse({ firstName: 'Kim', lastName: 'Muster', birthDate: '1988-04-02', street: 'Weg 1', zip: '70173', city: 'Stuttgart', start: '2024-01-01', salary: 4_000_00, taxClass: 1, taxIdNumber: '40817264370', iban: 'DE02120300000000202051', insurer: '67450665', svNumber: makeSvNumber('65', '1988-04-02', 'M', '00'), activityKey: '713022314', hazardClass: '10', elstamDate: '2026-01-01', ...change }), month, 40)
const found = (change: Partial<RecordInput>, month?: string) => about(change, month).map((f) => `${f.level} ${f.field}`)

describe('master data before the run', () => {
  test('nothing to say about a complete record', () => expect(about({})).toEqual([]))
  test('the nationality is never guessed', () => {
    expect(found({ nationality: '' })).toEqual(['stop nationality'])
    const rows = readPeople('Nachname;Vorname;Eintritt;Nationalität\nA;B;01.01.2024;\nA;B;01.01.2024;pl\nA;B;01.01.2024;Österreich\nA;B;01.01.2024;deutsch\nA;B;01.01.2024;Mars', []).rows
    expect(rows.map((r) => [r.record.nationality, r.problems.length])).toEqual([['', 0], ['PL', 0], ['AT', 0], ['DE', 0], ['', 1]])
  })
  test('an insurer that has been taken over by another one', () => {
    expect(about({ insurer: '97352653' }, '2025-12')).toEqual([])
    expect(about({ insurer: '97352653' }, '2026-01')[0]!.text).toContain('ist aufgegangen in')
  })
  test('the contributions and notices of mining firms follow rules of their own (§ 133 SGB VI): the run stops', () => {
    expect(found({ insurer: '98094032' })).toEqual(['stop insurer'])
    // Everybody else insured with the Knappschaft.
    expect(found({ insurer: '98000006' })).toEqual([])
  })
  test('an occupation that does not exist: the hint says where the first five digits come from and what waits for them', () => {
    const say = (activityKey: string) => about({ activityKey }).find((f) => f.field === 'activityKey')?.text
    expect(say('541012112')).toBeUndefined()
    expect(say('000002112')).toContain('Die ersten fünf Stellen')
    expect(say('541012110')).toContain('Die letzten vier Stellen')
    for (const key of ['000002112', '541012110']) expect(say(key)).toContain('Meldungen')
  })
  test('an insurance number with an area that does not exist', () => {
    // 05 is no area; the check digit is right for both.
    expect(found({ svNumber: makeSvNumber('05', '1988-04-02', 'M', '00') })).toEqual(['stop svNumber'])
  })
  test('unemployment insurance ends for the employee at the Regelaltersgrenze: born 1960, 66 years and 4 months', () => {
    const born = { birthDate: '1960-02-10', svNumber: null }
    expect(found({ ...born }, '2026-06')).toEqual(['hint svNumber'])
    expect(found({ ...born }, '2026-07')).toEqual(['hint svNumber', 'stop contributionGroup'])
    expect(found({ ...born, contributionGroup: '3321', personGroup: '119', kind: 'pensioner', oldAge: { kind: 'full', start: '2026-07-01', waiver: false } }, '2026-07')).toEqual(['hint svNumber'])
  })
  test('a short-term job needs the health insurance of the person', () => {
    const short = { kind: 'shortterm', personGroup: '110', contributionGroup: '0000', insurer: null } as const
    expect(found({ ...short })).toContain('stop healthCover')
    expect(found({ ...short, healthCover: 'statutory' })).not.toContain('stop healthCover')
  })
  test('care insurance without health insurance only for members who pay themselves', () => {
    expect(found({ contributionGroup: '0111' })).toContain('stop contributionGroup')
    expect(found({ contributionGroup: '0111', voluntary: { selfPays: true } })).toEqual([])
  })
  test('partial retirement: the leave phase has no claim to Krankengeld, the age limit is a hint', () => {
    const agreed = { birthDate: '1961-08-10', svNumber: null, personGroup: '103', partialRetirement: { model: 'block', start: '2025-01-01', leave: '2026-07-01', end: '2027-12-31', hours: 40, topUp: 20, net: null, pension: 80, all: false, moreCredit: 0, further: false, carried: null, security: 'Bürgschaft', shown: '2026-06-01' } } as const
    expect(found({ ...agreed, contributionGroup: '1111' }, '2026-06')).toEqual(['hint svNumber'])
    expect(found({ ...agreed, contributionGroup: '1111' }, '2026-07')).toEqual(['hint contributionGroup', 'hint svNumber'])
    expect(found({ ...agreed, contributionGroup: '0110', privateHealth: 700_00 }, '2026-07')).toContain('hint privateSickPay')
    expect(found({ ...agreed, birthDate: '1960-08-10', contributionGroup: '1111' }, '2026-06')).toContain('hint partialRetirement')
  })
})

describe('a Minijob above its limit (§ 8 Abs. 1b SGB IV)', () => {
  const months = (pay: number[]) => pay.map((p, n) => ({ month: `2026-${String(n + 1).padStart(2, '0')}`, pay: p }))
  const hints = (pay: number[]) => minijobHints(months(pay), () => 603_00).length
  test('twice in twelve months up to double is fine, a third time, more than double, or more than fourteen times in the year is not', () => {
    expect(hints([603_00, 1_206_00])).toBe(0)
    expect(hints([700_00, 603_00, 700_00])).toBe(0)
    expect(hints([700_00, 700_00, 700_00])).toBe(1)
    expect(hints([603_00, 1_206_01])).toBe(1)
    // 10 x 603 + 2 x 1,206 = 8,442 = 14 x 603.
    expect(hints([...Array(10).fill(603_00), 1_206_00, 1_206_00])).toBe(0)
    expect(hints([...Array(9).fill(603_00), 603_01, 1_206_00, 1_206_00])).toBe(2)
  })
})
