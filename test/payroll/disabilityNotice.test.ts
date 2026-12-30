import { expect, test } from 'bun:test'
import { strFromU8, unzipSync } from 'fflate'
import { insurerList, yearParams } from '../../src/core/payroll/params.ts'
import { type EmployeeRecord, zRecord } from '../../src/core/payroll/record.ts'
import { getClient } from '../../src/server/access.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { disabilityYear, saveProof, saveYear } from '../../src/server/modules/payroll/disabilityNotice.ts'
import { type IwElanPerson, iwElanFiles } from '../../src/server/modules/payroll/disabilityNoticeFiles.ts'
import { isCompanyNumber, levy, noProof, type Proof, workplace } from '../../src/core/payroll/disabilityNotice.ts'
import { approveRun, lockRun } from '../../src/server/modules/payroll/run.ts'
import { createEmployee } from '../../src/server/modules/payroll/service.ts'
import { payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { testClient, world } from '../helpers.ts'

const card = { ...noProof, office: 'VA', reference: '123-xyz', from: '2020-01-01' } as Proof
const someone = (hours: number, more: Partial<EmployeeRecord> = {}): EmployeeRecord => zRecord.parse({ firstName: 'Kim', lastName: 'Muster', start: '2015-01-01', week: [hours / 5, hours / 5, hours / 5, hours / 5, hours / 5, 0, 0], disability: { degree: 50 }, ...more })
/** Columns 1 to 5 of the form for one person. */
const columns = (e: EmployeeRecord, proof: Partial<Proof> = {}, month = '2026-06') => {
  const p = workplace(e, { ...card, ...proof }, `${month}-01`)
  return { except: p.column === 'except', job: p.column === 'job' ? 1 : 0, filled: p.units }
}
const no = { except: true, job: 0, filled: 0 }
const full = { except: false, job: 1, filled: 1 }
const filledOnly = { except: true, job: 0, filled: 1 }

// The table "Behandlung von ruhenden Arbeitsverhältnissen in der c-Datei" of the interface description IW-Elan 2026, page 32.
test('the cases of the official table', () => {
  expect(columns(someone(40))).toEqual(full)
  expect(columns(someone(18))).toEqual(full)
  expect(columns(someone(15))).toEqual(no)
  expect(columns(someone(15), { hours: 'approved' })).toEqual(filledOnly)
  expect(columns(someone(15), { hours: 'applied' })).toEqual(no)
  // Dormant, with somebody hired in the meantime.
  const replaced = { replaced: { from: '2026-03-01', to: null } }
  expect(columns(someone(40), replaced)).toEqual(no)
  expect(columns(someone(18), replaced)).toEqual(no)
  expect(columns(someone(15), { ...replaced, hours: 'approved' })).toEqual(no)
  expect(columns(someone(40), replaced, '2026-02')).toEqual(full)
})

test('partial retirement in the official table', () => {
  const block = (hours: number) => someone(hours, { partialRetirement: { model: 'block', start: '2024-07-01', leave: '2026-01-01', end: '2027-06-30', hours, topUp: 20, net: null, pension: 80, all: false, moreCredit: 0, further: false, carried: null, security: null, shown: null }, week: [0, 0, 0, 0, 0, 0, 0] })
  const replaced = { replaced: { from: '2026-01-01', to: null } }
  expect(columns(block(40))).toEqual(full)
  expect(columns(block(18))).toEqual(full)
  expect(columns(block(15))).toEqual(no)
  expect(columns(block(15), { hours: 'approved' })).toEqual(filledOnly)
  expect(columns(block(40), replaced)).toEqual(filledOnly)
  expect(columns(block(15), replaced)).toEqual(no)
  expect(columns(block(15), { ...replaced, hours: 'approved' })).toEqual(filledOnly)
  const continuous = (before: number) => ({ ...block(before), partialRetirement: { ...block(before).partialRetirement!, model: 'continuous' as const, leave: null }, week: [before / 10, before / 10, before / 10, before / 10, before / 10, 0, 0] })
  expect(columns(continuous(40))).toEqual(full)
  expect(columns(continuous(36))).toEqual(full)
  // Under 18 hours because of the partial retirement: no job, but the person counts.
  expect(columns(continuous(30))).toEqual(filledOnly)
})

test('trainees, short jobs and people who are no job at all (§§ 156, 157, 159 SGB IX)', () => {
  const at = (e: EmployeeRecord, proof: Partial<Proof> = {}, day = '2026-06-01') => {
    const p = workplace(e, { ...card, ...proof }, day)
    return [p.column, p.units, p.group]
  }
  expect(at(someone(40, { kind: 'trainee' }))).toEqual(['training', 2, 'SBA2'])
  expect(at(someone(40, { kind: 'trainee', disability: { degree: 30, equal: true, until: null } }))).toEqual(['training', 2, 'GLA2'])
  expect(at(someone(40, { kind: 'intern', disability: null }))).toEqual(['training', 0, null])
  // In the first year after the training the person still fills two places (§ 159 Abs. 2 Satz 4).
  expect(at(someone(40), { trainingEnd: '2025-08-15' })).toEqual(['job', 2, 'SBAF2'])
  expect(at(someone(40), { trainingEnd: '2025-08-15' }, '2026-09-01')).toEqual(['job', 1, 'SB1'])
  expect(at(someone(40), { group: 'MSB3' })).toEqual(['job', 3, 'MSB3'])
  // Out of a workshop: two places for two years (§ 159 Abs. 2a).
  expect(at(someone(40, { start: '2025-02-01' }), { group: 'SBWF2', trainingEnd: '2025-01-31' })).toEqual(['job', 2, 'SBWF2'])
  expect(at(someone(40, { start: '2024-02-01' }), { group: 'SBWF2', trainingEnd: '2024-01-31' })).toEqual(['job', 1, 'SB1'])
  expect(at(someone(40, { limitedUntil: '2015-02-20' }), {}, '2015-02-01')).toEqual(['except', 0, null])
  expect(at(someone(40, { limitedUntil: '2015-02-26' }), {}, '2015-02-01')).toEqual(['job', 0, 'SB1'])
  expect(at(someone(40, { kind: 'owner' }))).toEqual(['none', 0, null])
  expect(at(someone(40, { disability: { degree: 40, equal: false, until: null } }))).toEqual(['job', 0, null])
  // A card counts from its first to its last day.
  expect(at(someone(40, { disability: { degree: 50, equal: false, until: '2026-05-31' } }))[1]).toBe(0)
  expect(at(someone(40), { from: '2026-06-15' })[1]).toBe(1)
  expect(at(someone(40), { from: '2026-07-01' })[1]).toBe(0)
  expect(at(someone(40), { except: 'none' })).toEqual(['except', 0, null])
  expect(at(someone(40), { except: 'counted' })).toEqual(['except', 1, 'SB1'])
  expect(at(someone(40, { kind: 'director' }))).toEqual(['job', 0, null])
})

// Erläuterungen zum Anzeigeverfahren 2026 of the Bundesagentur, steps 2 to 7. Amounts: BAnz AT 11.12.2024 B2.
test('the levy from the sums of the year', () => {
  const amounts = yearParams(2026).ausgleichsabgabe
  const year = (jobs: number[], filled: number[]) => levy(jobs.map((j, i) => ({ jobs: j, filled: filled[i]! })), amounts)
  const twelve = (n: number) => Array.from({ length: 12 }, () => n)
  // 30 jobs, nobody: 12 × 1 place × 235.
  expect(year(twelve(30), twelve(0))).toMatchObject({ average: 30, group: 1, required: 12, missing: 12, amount: 235_00, total: 2_820_00 })
  // Two people for six months fill the whole year: the sums count, not each month.
  expect(year(twelve(30), [2, 2, 2, 2, 2, 2, 0, 0, 0, 0, 0, 0])).toMatchObject({ required: 12, missing: 0, total: 0 })
  // 0.25 on average: 9 open places × 155.
  expect(year(twelve(30), [1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toMatchObject({ missing: 9, amount: 155_00, total: 1_395_00 })
  // 45 jobs, one person: 24 − 12 = 12 × 155. Half a person: 18 × 275. Nobody: 24 × 465.
  expect(year(twelve(45), twelve(1))).toMatchObject({ group: 2, required: 24, missing: 12, amount: 155_00, total: 1_860_00 })
  expect(year(twelve(45), [1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0])).toMatchObject({ missing: 18, amount: 275_00, total: 4_950_00 })
  expect(year(twelve(45), twelve(0))).toMatchObject({ missing: 24, amount: 465_00, total: 11_160_00 })
  // 70 jobs: 840 × 5 % = 42; 24 filled = 2.857 %: 18 × 275.
  expect(year(twelve(70), twelve(2))).toMatchObject({ group: 3, required: 42, missing: 18, rate: 2.85, amount: 275_00, total: 4_950_00 })
  // 61 jobs: 732 × 5 % = 36.6, rounded up to 37. 36 filled = 4.918 %: one place × 155.
  expect(year(twelve(61), twelve(3))).toMatchObject({ required: 37, missing: 1, amount: 155_00, total: 155_00 })
  // All steps from 60 jobs on, at their edges. 100 jobs: 60 places a year; 36 filled are 3 %, 24 are 2 %, 12 are 1 %.
  const rows = [[60, 0, 0], [36, 155_00, 3_720_00], [35, 275_00, 6_875_00], [24, 275_00, 9_900_00], [23, 405_00, 14_985_00], [1, 405_00, 23_895_00], [0, 815_00, 48_900_00]] as const
  for (const [filled, amount, total] of rows) expect(year(twelve(100), [filled, ...Array.from({ length: 11 }, () => 0)])).toMatchObject({ required: 60, amount, total })
  // Edges of the groups: 39.92, 40, 59.92 and 60 jobs on average, nobody employed. 720 × 5 % = 36.
  expect([[...twelve(40).slice(1), 39], twelve(40), [...twelve(60).slice(1), 59], twelve(60)].map((jobs) => year(jobs, twelve(0)).total)).toEqual([12 * 235_00, 24 * 465_00, 24 * 465_00, 36 * 815_00])
  // The average decides about the group: eleven months with 21 and one with 8 jobs are 19.92.
  expect(year([...Array.from({ length: 11 }, () => 21), 8], twelve(0))).toMatchObject({ average: 19.91, group: 0, required: 0, total: 0 })
  // Only the months with a business: opened in July.
  expect(year([25, 25, 25, 25, 25, 25], [0, 0, 0, 0, 0, 0])).toMatchObject({ average: 25, required: 6, total: 1_410_00 })
})

test('the check digit of a Betriebsnummer holds for every health insurer', () => {
  expect(insurerList.filter((k) => !isCompanyNumber(k.id))).toEqual([])
  expect(isCompanyNumber('12345678')).toBe(false)
})

// Example files of the interface description IW-Elan 2026, chapters 2.0, 4.0 and 5.0.
test('the files for IW-Elan as in the official examples', () => {
  const employer = { number: '12345678', id: '100', art: '0', names: ['Musterfirma GmbH', '', ''] as [string, string, string], form: '02', street: 'Bahnstraße 5', zip: '10125', city: 'Berlin' }
  const base: IwElanPerson = { no: 1, sex: 'm', number: '145', lastName: 'Müller', firstName: 'Hans', city: '', birthDate: '1967-06-01', activity: '000', time: 1, start: '1999-01-01', end: null, group: 'SB1', office: 'VA', place: 'Bonn', reference: '123-xyz', from: '1998-01-01', until: '2026-12-31', trainingStart: null, trainingEnd: null }
  const files = iwElanFiles({
    employer, contact: null, iban: 'DE24370800409887766101',
    months: [{ month: '2026-01', all: 2050, training: 20, except: 36 }, { month: '2026-04', all: 2045, training: 15, except: 0 }],
    people: [base, { ...base, no: 2, sex: 'w', number: '122', lastName: 'Meier', firstName: 'Doris', city: 'Köln', birthDate: '2000-01-01', start: '2026-08-01', group: 'SBA2', place: 'Köln', reference: 'xyxy', from: '2020-06-01', until: '2030-12-31', trainingStart: '2026-08-01', trainingEnd: '2029-07-31' }],
  })
  expect(files['12345678a.txt']!.split('\r\n')).toEqual(['Betriebsnummer;Hauptbetriebsnummer;InterneID;Art;Name1;Name2;Name3;Rechtsform;Strasse;PLZ;Ort;AnzNebenbetriebe;', '12345678;12345678;100;0;Musterfirma GmbH;;;02;Bahnstraße 5;10125;Berlin;;', ''])
  expect(files['12345678c.txt']!.split('\r\n')).toEqual(['Betriebsnummer;Jahr;Monat;Spalte1;Spalte2;Spalte3', '12345678;2026;01;2050;20;36', '12345678;2026;04;2045;15;0', ''])
  expect(files['12345678d.txt']!.split('\r\n')).toEqual([
    'PersonLfN;Betriebsnummer;Geschlecht;Personalnummer;Nachname;Vorname;Wohnort;GebDat;TaetSchl;TaetBez;Arbeitszeit;EintrDat;AustrDat;Personengruppe;Dienststelle;Sitz;Aktenzeichen;Gueltigab;Gueltigbis;WegfallDat;Ausbildungsbeginn;AusbildungsWfbMEnde;Name1;Name2;Name3;InterneID;Strasse;PLZ;Ort',
    '1;12345678;2;145;Müller;Hans;;01061967;000;;1;01011999;;SB1;VA;Bonn;123-xyz;01011998;31122026;;;;Musterfirma GmbH;;;100;Bahnstraße 5;10125;Berlin',
    '2;12345678;1;122;Meier;Doris;Köln;01012000;000;;1;01082026;;SBA2;VA;Köln;xyxy;01062020;31122030;;01082026;31072029;Musterfirma GmbH;;;100;Bahnstraße 5;10125;Berlin', ''])
  expect(files['12345678g.txt']!.split('\r\n')[1]).toBe('12345678;DE24370800409887766101;')
  expect(files['12345678b.txt']).toBeUndefined()
  // A semicolon or a line break in a name must not move the columns.
  expect(iwElanFiles({ employer: { ...employer, names: ['A;B\r\n"C"', '', ''] }, contact: null, iban: null, months: [], people: [] })['12345678a.txt']!.split('\r\n')[1]).toBe('12345678;12345678;100;0;A, B C;;;02;Bahnstraße 5;10125;Berlin;;')
})

test('a year out of the payroll: people, months, files and rights', async () => {
  const w = await world()
  const { id } = testClient(w.db, { name: 'Muster Maschinenbau und Anlagentechnik GmbH', street: 'Werkstraße 1', zip: '74523', city: 'Schwäbisch Hall' })
  saveClientSetting(w.db, id, 'payroll', { ...payrollSettings(getClient(w.db, id)), companyNumber: '99000014', contact: 'Petra Muster', phone: '0791 / 555 01' })
  const add = (lastName: string, more = {}) => createEmployee(w.db, id, { firstName: 'Kim', lastName, start: '2024-01-01', birthDate: '1980-05-04', salary: 3_000_00, taxClass: 1, insurer: '67450665', sex: 'w', svNumber: '65040580A001', ...more })
  const disabled = add('Aas', { disability: { degree: 60 } })
  add('Bach', { end: '2026-02-15' })
  add('Cron', { start: '2026-02-16' })
  add('Dorn', { week: [3, 3, 3, 3, 3, 0, 0] })
  add('Egli', { kind: 'trainee', salary: 1_100_00 })
  for (const month of ['2026-01', '2026-02', '2026-03']) lockRun(w.db, getClient(w.db, id), approveRun(w.db, getClient(w.db, id), month, { userId: 1 }).id, 1, true)

  const first = disabilityYear(w.db, getClient(w.db, id), 2026)
  // One place that changed hands in February is one place: the day with the most people counts.
  expect(first.months.slice(0, 4)).toMatchObject([{ all: 4, training: 1, except: 1, jobs: 2, filled: 0 }, { all: 4, training: 1, except: 1, jobs: 2 }, { all: 4 }, { all: null }])
  expect(first.people.map((p) => p.name)).toEqual(['Aas, Kim'])
  expect(first.people[0]!.gaps).toEqual(['Dienststelle des Nachweises', 'Aktenzeichen des Nachweises', 'Beginn der Gültigkeit'])
  expect(first.gaps.some((g) => g.includes('April'))).toBe(true)

  saveProof(w.db, id, disabled, { ...noProof, office: 'VA', reference: 'SH-77', from: '2023-02-10' })
  saveYear(w.db, id, 2026, { months: Object.fromEntries(['04', '05', '06', '07', '08', '09', '10', '11', '12'].map((m) => [`2026-${m}`, { all: 30, training: 1, except: 1, filled: 1 }])), reference: 'AG 12' })
  const ready = disabilityYear(w.db, getClient(w.db, id), 2026)
  expect(ready.gaps).toEqual([])
  // 3 × 2 + 9 × 28 = 258 ÷ 12 = 21.5; twelve places asked, 3 + 9 filled.
  expect(ready.levy).toMatchObject({ average: 21.5, required: 12, filled: 12, missing: 0, total: 0 })

  const zip = unzipSync(new Uint8Array(await (await w.fetch(`payroll/${id}/disability?year=2026&format=elan`)).arrayBuffer()))
  expect(Object.keys(zip).sort()).toEqual(['99000014a.txt', '99000014b.txt', '99000014c.txt', '99000014d.txt'])
  for (const bytes of Object.values(zip)) expect(new Set(strFromU8(bytes).split('\r\n').filter(Boolean).map((l) => l.split(';').length)).size).toBe(1)
  expect(strFromU8(zip['99000014a.txt']!).split('\r\n')[1]).toBe('99000014;99000014;;0;Muster Maschinenbau und;Anlagentechnik GmbH;;02;Werkstraße 1;74523;Schwäbisch Hall;;')
  expect(strFromU8(zip['99000014b.txt']!)).toContain('99000014;;;;;AG 12;A;Petra Muster;0791/55501;')
  expect(strFromU8(zip['99000014c.txt']!).split('\r\n').slice(1, 5)).toEqual(['99000014;2026;01;4;1;1', '99000014;2026;02;4;1;1', '99000014;2026;03;4;1;1', '99000014;2026;04;30;1;1'])
  expect(strFromU8(zip['99000014d.txt']!).split('\r\n')[1]).toBe('1;99000014;1;1;Aas;Kim;;04051980;000;;1;01012024;;SB1;VA;;SH-77;10022023;31129999;;;;Muster Maschinenbau und;Anlagentechnik GmbH;;;Werkstraße 1;74523;Schwäbisch Hall')
  expect(new Uint8Array(await (await w.fetch(`payroll/${id}/disability?year=2026`)).arrayBuffer()).slice(0, 4)).toEqual(new TextEncoder().encode('%PDF'))
  expect((await w.fetch(`payroll/${id}/disability?year=2026&format=xlsx`)).status).toBe(200)

  const other = testClient(w.db)
  expect(w.call('payroll.saveDisabilityProof', { clientId: other.id, employeeId: disabled, proof: noProof })).rejects.toThrow('Diesen Mitarbeiter gibt es nicht.')
  expect((await w.fetch('payroll/9999/disability?year=2026')).ok).toBe(false)
})

test('a change of hours in the year becomes leaving and coming back', async () => {
  const w = await world()
  const client = testClient(w.db, { zip: '74523', city: 'Hall' })
  const id = createEmployee(w.db, client.id, { firstName: 'Kim', lastName: 'Aas', start: '2024-01-01', birthDate: '1980-05-04', salary: 2_000_00, taxClass: 1, insurer: '67450665', disability: { degree: 80 }, week: [7, 7, 7, 7, 7, 0, 0] })
  saveProof(w.db, client.id, id, { ...noProof, hours: 'approved', office: 'AA', reference: 'Z 1', from: '2023-01-01' })
  await w.call('payroll.changePerson', { clientId: client.id, id, validFrom: '2026-03-16', patch: { week: [3, 3, 3, 3, 3, 0, 0] } })
  const { records } = disabilityYear(w.db, client, 2026)
  expect(records.map((r) => [r.time, r.start, r.end])).toEqual([[1, '2024-01-01', '2026-03-31'], [2, '2026-04-01', null]])
})
