import { expect, test } from 'bun:test'
import { getClient } from '../../src/server/access.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { addMovement, createEmployee, linkUser, socialCertificateFile, socialCertificates } from '../../src/server/modules/payroll/service.ts'
import { payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { approveRun, lockRun } from '../../src/server/modules/payroll/run.ts'
import { certificateFields, certificateNotices } from '../../src/server/modules/payroll/socialCertificate.ts'
import { testClient, world } from '../helpers.ts'

const facts = { birthDate: '1988-04-02', salary: 4_000_00, taxClass: 1, insurer: '67450665', sex: 'w' as const, svNumber: '15070649C103', activityKey: '713021112', street: 'Weg 1', zip: '74523', city: 'Schwäbisch Hall', hazardClass: '100' }

async function year() {
  const w = await world()
  const { id } = testClient(w.db, { fiscalYearStart: '2025-01-01' })
  saveClientSetting(w.db, id, 'payroll', { ...payrollSettings(getClient(w.db, id)), companyNumber: '99000014', since: '2025-01', booking: false, bg: { name: 'VBG', member: '1', pin: '', classes: [] } })
  const add = (lastName: string, more = {}) => createEmployee(w.db, id, { firstName: 'Kim', lastName, start: '2025-10-01', ...facts, ...more })
  const lock = (month: string) => lockRun(w.db, getClient(w.db, id), approveRun(w.db, getClient(w.db, id), month, { userId: 1 }).id, 1, true)
  const submit = async (which: (n: any) => boolean, date: string) => {
    const list = (await w.call<any[]>('payroll.notices', { clientId: id })).filter((n) => n.state === 'open' && which(n))
    if (list.length) await w.call('payroll.submitNotice', { clientId: id, ids: list.map((n) => n.id), date, ticket: 'T1' })
    return list.map((n) => n.reason).sort()
  }
  return { ...w, clientId: id, add, lock, submit }
}

// § 28a Abs. 5 SGB IV: the content of the notices once a year by 30 April, at once when the job ends; not for reason 92.
test('all notices of a year on one certificate, without the one for the accident insurance', async () => {
  const w = await year()
  const stays = w.add('Aas')
  const leaves = w.add('Bach', { end: '2025-11-30' })
  for (const month of ['2025-10', '2025-11', '2025-12']) w.lock(month)
  const of = (id: number) => socialCertificates(w.db, w.clientId, id).map(({ year, notices, open, complete, due }) => ({ year, notices, open, complete, due }))
  expect(of(stays)).toEqual([])

  await w.submit((n) => n.reason === '10', '2025-10-05')
  expect(of(stays)).toEqual([{ year: 2025, notices: 1, open: 1, complete: false, due: '2026-04-30' }])
  await w.submit((n) => n.employeeId === leaves, '2025-12-10')
  expect(of(leaves)).toEqual([{ year: 2025, notices: 2, open: 0, complete: true, due: '2025-12-10' }])
  await w.submit(() => true, '2026-02-01')
  expect(of(stays)).toEqual([{ year: 2025, notices: 2, open: 0, complete: true, due: '2026-04-30' }])

  const client = getClient(w.db, w.clientId)
  const [sheet] = certificateNotices(w.db, client, 2025, stays)
  expect(sheet!.notices.map((n) => n.reason)).toEqual(['10', '50'])
  // Three months with 4,000: 12,000 EUR.
  expect(Object.fromEntries(sheet!.notices[1]!.fields)).toMatchObject({ 'Zeitraum': '01.10.2025 bis 31.12.2025', 'Beitragspflichtiges Bruttoentgelt': '12000 EUR' })
  expect(certificateNotices(w.db, client, 2025, null).map((p) => p.name)).toEqual(['Kim Aas', 'Kim Bach'])

  const { name, bytes } = await socialCertificateFile(w.db, w.clientId, stays, 2025)
  expect(name).toBe('Meldebescheinigung 2025 Aas Kim.pdf')
  expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('%PDF')
  expect((await w.fetch(`payroll/${w.clientId}/social-certificates?year=2025`)).status).toBe(200)
})

test('a corrected notice stays on it with its cancellation', async () => {
  const w = await year()
  const id = w.add('Aas')
  for (const month of ['2025-10', '2025-11', '2025-12']) w.lock(month)
  await w.submit(() => true, '2026-02-01')
  addMovement(w.db, w.clientId, { employeeId: id, month: '2025-12', nr: '2000', amount: 500_00 })
  w.lock('2026-01')
  expect(await w.submit((n) => n.start < '2026-01-01', '2026-02-20')).toContain('50')
  const [sheet] = certificateNotices(w.db, getClient(w.db, w.clientId), 2025, id)
  expect(sheet!.notices.filter((n) => n.reason === '50').map((n) => [n.state, n.cancels !== null])).toEqual([['replaced', false], ['submitted', true], ['submitted', false]])
})

test('the employee sees only the own certificates, and only complete ones', async () => {
  const w = await year()
  const mine = w.add('Aas')
  const other = w.add('Bach')
  for (const month of ['2025-10', '2025-11', '2025-12']) w.lock(month)
  await w.submit((n) => n.reason === '10', '2025-10-05')
  linkUser(w.db, w.clientId, mine, 1)
  expect((await w.call('hr.myPay', {})).socialYears).toEqual([])
  expect((await w.fetch(`hr/me/social/${mine}/2025`)).status).toBe(404)
  await w.submit(() => true, '2026-02-01')
  expect((await w.call('hr.myPay', {})).socialYears).toEqual([2025])
  const response = await w.fetch(`hr/me/social/${mine}/2025`)
  expect(response.headers.get('content-type')).toBe('application/pdf')
  expect((await w.fetch(`hr/me/social/${other}/2025`)).status).toBe(403)
  expect((await w.fetch(`hr/me/social/${mine}/2024`)).status).toBe(404)
})

test('another client\'s person is refused', async () => {
  const w = await year()
  const id = w.add('Aas')
  const other = testClient(w.db)
  expect(() => socialCertificates(w.db, other.id, id)).toThrow('Diesen Mitarbeiter gibt es nicht.')
  expect((await w.fetch(`payroll/${other.id}/social-certificates?year=2025&employee=${id}`)).status).toBe(404)
})

// § 28a Abs. 5 SGB IV; Gemeinsames Rundschreiben Meldeverfahren 1.2.10: no tax data of a Minijob, no kind of the health insurance of short-term workers, keys in words.
test('the employee reads the keys in words, and nothing about taxes', async () => {
  const w = await year()
  const id = w.add('Aas', { kind: 'minijob', personGroup: '109', contributionGroup: '6500', taxMode: 'flat2', salary: 500_00, taxIdNumber: '40817264309', activityKey: '541012112', jobTitle: 'Reinigungskraft' })
  for (const month of ['2025-10', '2025-11', '2025-12']) w.lock(month)
  await w.submit(() => true, '2026-02-01')
  const [sheet] = certificateNotices(w.db, getClient(w.db, w.clientId), 2025, id)
  const fields = Object.fromEntries(certificateFields(sheet!.notices.find((n) => n.reason === '50')!, 'Reinigungskraft'))
  expect(Object.keys(fields).filter((k) => /Steuer/.test(k))).toEqual([])
  expect(fields).toMatchObject({
    Personengruppe: '109, Minijob',
    'Beitragsgruppe KV, RV, ALV, PV': '6500: Krankenversicherung Pauschalbeitrag für Minijobs, Rentenversicherung Pauschalbeitrag für Minijobs, Arbeitslosenversicherung kein Beitrag, Pflegeversicherung kein Beitrag',
    Tätigkeitsschlüssel: '541012112: Beruf 54101 (Reinigungskraft), Haupt- oder Volksschulabschluss, ohne Berufsausbildung, Teilzeit, unbefristet',
  })
})
