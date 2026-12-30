/** Files for the audit of the pension insurance, read back by their positions and compared with the locked payslips. */
import { beforeAll, expect, setSystemTime, test } from 'bun:test'
import { makeSvNumber } from '../../src/core/payroll/checks.ts'
import { checkEubp } from '../../src/core/payroll/eubpFormat.ts'
import type { Slip } from '../../src/core/payroll/slip.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { isCertificate } from '../../src/server/modules/payroll/eubp.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { testClient, type World, world } from '../helpers.ts'

const IBAN = 'DE89370400440532013000'
let w: World
let clientId: number
let ids: number[]
const settings = { sender: '67450665', contact: { sex: 'W' as const, name: 'Eva Sommer', phone: '0791 12340', email: 'lohn@test.example' }, reason: 1 as const, questions: { wageTaxAudit: false, family: true }, resultMail: 'lohn@test.example' }
const person = (o: object) => ({ firstName: 'Jürgen', lastName: 'Groß', birthDate: '1988-04-02', street: 'Weg 1', zip: '74523', city: 'Schwäbisch Hall', start: '2024-01-01', salary: 3_500_00, taxClass: 1, taxIdNumber: '40817264370', insurer: '67450665', svNumber: makeSvNumber('15', '1988-04-02', 'M', '01'), activityKey: '223422211', hazardClass: '310', iban: IBAN, ...o })
const read = async (path: string) => {
  const response = await w.fetch(`payroll/${clientId}/${path}`)
  return { status: response.status, text: new TextDecoder('iso-8859-1').decode(await response.arrayBuffer()) }
}
type Row = Record<string, any>
const amount = (r: Row, k: string) => Number(r[k] || 0) * (r[`v${k}`] === '-' ? -1 : 1)
const total = (list: Row[], k: string) => list.reduce((n, r) => n + amount(r, k), 0)

beforeAll(async () => {
  w = await world()
  setSetting(w.db, 'firm', { name: 'Kanzlei Sommer', street: 'Markt 1', zip: '74523', city: 'Schwäbisch Hall' })
  const client = testClient(w.db, { taxNumber: '84/081/50815', taxOffice: '2884' })
  clientId = client.id
  saveClientSetting(w.db, clientId, 'payroll', { ...payrollSettings(client), companyNumber: '99000014', since: '2026-01', taxAccount: { iban: IBAN, debit: false } })
  await w.call('payroll.saveAudit', { clientId, settings })
  const add = async (o: object) => (await w.call<{ id: number }>('payroll.createPerson', { clientId, record: person(o) })).id
  ids = [
    await add({ church: 'rk' }),
    await add({ firstName: 'Lea', lastName: 'Midi', salary: 1_400_00, insurer: '15027365', taxIdNumber: '43928377114' }),
    await add({ firstName: 'Uwe', lastName: 'Klein', kind: 'minijob', salary: 450_00, personGroup: '109', contributionGroup: '6500', taxMode: 'flat2', taxClass: null, taxIdNumber: '47039488351' }),
  ]
  await w.call('payroll.setCell', { clientId, month: '2026-11', employeeId: ids[0], nr: '2000', value: 1_800_00 })
  setAbsence(w.db, clientId, { employeeId: ids[1]!, kind: 'sick', start: '2026-10-05', end: '2026-10-07' })
  const lock = async (month: string) => w.call('payroll.lock', { clientId, id: (await w.call('payroll.approve', { clientId, month })).id })
  await lock('2026-10')
  await lock('2026-11')
  await w.call('payroll.changePerson', { clientId, id: ids[0], validFrom: '2026-10-01', patch: { salary: 3_700_00 } })
  await lock('2026-12')
}, 60_000)

test('§ 28p Abs. 6a SGB IV: every payslip of the period is in the file, corrections with full values beside the first', async () => {
  const { status, text } = await read('audit-wages?from=2026-10&to=2026-12')
  expect(status).toBe(200)
  const { records, findings } = checkEubp(text)
  expect(findings.filter((f) => !isCertificate(f))).toEqual([])
  expect(findings.map((f) => f.field)).toEqual(['PROD-ID', 'MOD-ID'])
  expect(records.map((r) => r.name)).toEqual(['VOSZ', 'DSKO', 'DSST', 'DSZE', 'DSFB', 'DSAG', 'DSEK', 'DSEK', 'DSEK', 'DSBN', 'DSBN', 'DSBN', 'DSAN', 'DSLA', 'DSAN', 'DSLA', 'DSAN', 'DSLA', 'NCSZ'])

  const stored = w.db.all<{ employeeId: number; month: string; payMonth: string; replaces: number | null; data: string }>('SELECT employeeId, month, payMonth, replaces, data FROM payslips WHERE clientId = ? ORDER BY employeeId, id', [clientId]).map((s) => ({ ...s, slip: JSON.parse(s.data) as Slip }))
  const rows = records.filter((r) => r.name === 'DSLA').flatMap((r) => r.values.anabrech as Row[])
  expect(rows.length).toBe(stored.length)
  expect(rows.map((r) => [`${r.kj}-${r.km}`, `${r.kjin}-${r.kmin}`, r.kennzart])).toEqual(stored.map((s) => [s.month, s.payMonth, s.replaces === null ? 'E' : 'K']))
  expect(rows.filter((r) => r.kennzart === 'K').map((r) => [r.km, amount(r, 'gesbrutto')])).toEqual([['10', 3_700_00], ['11', 3_700_00 + 1_800_00]])
  rows.forEach((r, i) => {
    const { slip } = stored[i]!
    expect([amount(r, 'gesbrutto'), amount(r, 'netto'), amount(r, 'zahlbtrg')]).toEqual([slip.gross, slip.net, slip.payout])
    const taxes = total([r], 'lohnsteuer') + amount(r, 'soli') + amount(r, 'kirchenst') + amount(r, 'lohnsteuerega') + amount(r, 'soliega') + amount(r, 'kirchenstega')
    const social = ['kvbyan', 'kvbyanzusatz', 'rvbyan', 'avbyan', 'pvbyan', 'kvbyanega', 'kvbyanegazusatz', 'rvbyanega', 'avbyanega', 'pvbyanega'].reduce((n, k) => n + amount(r, k), 0)
    expect(amount(r, 'gesbrutto') - taxes - social).toBe(amount(r, 'netto'))
    expect(total((r.anla as Row[]).filter((l) => l.kennzbruttonetto === '0'), 'labtrgges')).toBe(slip.gross)
  })
  // Christmas bonus: one-time pay apart from the salary.
  const november = rows.find((r) => r.km === '11' && r.kennzart === 'E')!
  expect([amount(november, 'svbrutto'), amount(november, 'svbruttoega')]).toEqual([3_500_00, 1_800_00])
}, 60_000)

test('contribution statements in the file are the ones of the months', async () => {
  const { records } = checkEubp((await read('audit-wages?from=2026-10&to=2026-12')).text)
  for (const r of records.filter((x) => x.name === 'DSBN')) for (const s of r.values.anbnw as Row[]) {
    const { list } = await w.call('payroll.statements', { clientId, month: `${String(s.zrbeg).slice(0, 4)}-${String(s.zrbeg).slice(4, 6)}` })
    expect(amount(s, 'sum')).toBe(list.find((x: any) => x.insurer === String(r.values.bbnrezu).trim()).total)
  }
}, 60_000)

test('books go into a file of their own, account by account, and only with the right for the books', async () => {
  const fy = w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [clientId])!
  const { status, text } = await read(`audit-books?from=${fy}&to=${fy}`)
  expect(status).toBe(200)
  const { records, findings } = checkEubp(text)
  expect(findings.filter((f) => !isCertificate(f))).toEqual([])
  const accounts = records.filter((r) => r.name === 'DSKB')
  expect(new Set(records.map((r) => r.name))).toEqual(new Set(['VOSZ', 'DSKO', 'DSST', 'DSKB', 'NCSZ']))
  for (const a of accounts) expect([amount(a.values, 'soll'), amount(a.values, 'haben')]).toEqual([total(a.values.anbuch as Row[], 'soll'), total(a.values.anbuch as Row[], 'haben')])
  const wages = accounts.find((a) => String(a.values.ktonr).trim() === '4120')!
  expect(amount(wages.values, 'soll')).toBe(w.db.value<number>("SELECT SUM(debit) FROM postings WHERE clientId = ? AND account = '4120'", [clientId])!)

  const { invite } = await w.call('system.saveUser', { email: 'buch@test.example', name: 'Eva Buch', kind: 'client', role: 'client', clients: [{ clientId, perms: { rewe: 'read' } }] })
  const accepted = await w.fetch('system.acceptInvite', { method: 'POST', headers: { cookie: '', 'content-type': 'application/json' }, body: JSON.stringify({ token: invite, password: 'noch-geheimer-2' }) })
  const cookie = accepted.headers.get('set-cookie')!.split(';')[0]!
  const as = async (path: string) => (await w.fetch(`payroll/${clientId}/${path}`, { headers: { cookie } })).status
  expect([await as('audit-wages?from=2026-10&to=2026-12'), await as(`audit-books?from=${fy}&to=${fy}`)]).toEqual([403, 200])
}, 60_000)

test('the page names what is missing, and nothing of another client or an empty period', async () => {
  const page = await w.call('payroll.auditWages', { clientId, from: '2026-10', to: '2026-12' })
  expect([page.people, page.slips, page.total, page.files.length]).toEqual([3, 11, 0, 1])
  await w.call('payroll.saveAudit', { clientId, settings: { ...settings, contact: { ...settings.contact, phone: '' } } })
  expect((await w.call('payroll.auditWages', { clientId, from: '2026-10', to: '2026-12' })).findings.map((f: any) => f.field)).toContain('TEL-AP')
  await expect(w.call('payroll.saveAudit', { clientId, settings: { ...settings, sender: '12345678' } })).rejects.toThrow('Betriebsnummer')
  await expect(w.call('payroll.auditWages', { clientId, from: '2025-01', to: '2025-12' })).rejects.toThrow('keine Abrechnung festgeschrieben')
  const fy = w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [testClient(w.db).id])!
  await expect(w.call('payroll.auditBooks', { clientId, from: fy, to: fy })).rejects.toThrow()
}, 60_000)

test('stamps are German time: half past midnight on 4 January is not the evening before', async () => {
  setSystemTime(new Date('2027-01-03T23:30:15.250Z'))
  try {
    const { records } = checkEubp((await read('audit-wages?from=2026-10&to=2026-12')).text)
    expect([records[0]!.values.ed, records[1]!.values.ed]).toEqual(['20270104', expect.stringMatching(/^20270104003015/)])
    // Locked in the last hour of the old year, by the clock in Germany.
    w.db.run("UPDATE payRuns SET lockedAt = '2026-12-31T22:59:59.000Z' WHERE clientId = ? AND month = '2026-12'", [clientId])
    const again = checkEubp((await read('audit-wages?from=2026-12&to=2026-12')).text).records
    expect(JSON.stringify(again.filter((r) => r.name === 'DSLA'))).toContain('20261231235959001')
  } finally {
    setSystemTime()
  }
})
