import { beforeAll, expect, test } from 'bun:test'
import spec from '../../src/data/formats/dls.json'
import { kindKeys, type RecordInput } from '../../src/core/payroll/record.ts'
import type { Client } from '../../src/server/module.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { approveRun, lockRun } from '../../src/server/modules/payroll/run.ts'
import { addMovement, changeEmployee, createEmployee } from '../../src/server/modules/payroll/service.ts'
import { payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { testClient, type World, world } from '../helpers.ts'
import { complaints, download, records, text } from './help.ts'

let w: World
let c: Client
let files: Record<string, Uint8Array>
let id: number
const cents = (text: string) => Math.round(Number(text.replace(',', '.')) * 100)
const person = (record: Partial<RecordInput>): number => {
  const kind = record.kind ?? 'employee'
  return createEmployee(w.db, c.id, { firstName: 'Kim', lastName: 'Muster', birthDate: '1988-04-02', start: '2024-01-01', salary: 3_500_00, taxClass: 1, insurer: '67450665', sex: 'x', taxIdNumber: '40817264370', ...kindKeys[kind], ...record })
}
const rows = (name: string) => records(files, `lohn_dls_2026/${name}`)

beforeAll(async () => {
  w = await world()
  c = testClient(w.db, { name: 'Tischlerei Muster GmbH', state: 'BW', taxNumber: '84/081/50815', taxOffice: '2884', street: 'Am Markt 1', zip: '74523', city: 'Schwäbisch Hall' })
  saveClientSetting(w.db, c.id, 'payroll', { ...payrollSettings(c), companyNumber: '12345678', since: '2026-06' })
  c = { ...c, settings: w.db.value<string>('SELECT settings FROM clients WHERE id = ?', [c.id])! }
  const main = person({ church: 'rk' })
  const mini = person({ firstName: 'Mini', lastName: 'Job', kind: 'minijob', salary: 450_00, taxMode: 'flat2', contributionGroup: '6500', nationality: 'TR', taxIdNumber: null })
  const boss = person({ firstName: 'Chefin', lastName: 'Privat', kind: 'owner', salary: 6_000_00, privateHealth: 600_00, privateCare: 50_00, car: { listPrice: 40_000_00, km: 20, flat15: true } })
  void mini
  const pay = (month: string) => lockRun(w.db, c, approveRun(w.db, c, month).id)
  pay('2026-06')
  addMovement(w.db, c.id, { employeeId: main, month: '2026-07', nr: '7000', quantity: 3 })
  pay('2026-07')
  // Known in August only: a rise from July.
  changeEmployee(w.db, c.id, main, { salary: 3_600_00 }, { validFrom: '2026-07-01' })
  addMovement(w.db, c.id, { employeeId: boss, month: '2026-08', nr: '2030', amount: 1_000_00 })
  pay('2026-08')
  id = (await w.call('exchange.runDls', { clientId: c.id, years: [2026] })).id
  files = await download(w, `exchange/${c.id}/export/${id}`)
}, 60_000)

test.skipIf(!Bun.which('xmllint'))('DLS 2027.1: seven tables in the order of the description, valid against the DTD', () => {
  expect(complaints(files, 'lohn_dls_2026/index.xml')).toEqual([])
  const index = text(files['lohn_dls_2026/index.xml'])
  expect(index).toContain('<Version>2027.1</Version>')
  expect([...index.matchAll(/<URL>(.*?)<\/URL>/g)].map((m) => m[1])).toEqual(spec.groups.map((g) => g.file))
  for (const g of spec.groups) expect(text(files[`lohn_dls_2026/${g.file}`]).split('\r\n')[0]!.split(';')).toEqual(g.fields.map((f) => f.name))
})

test('employer and program say who they are', () => {
  expect(rows('programminfo.csv')[0]).toMatchObject({ Softwarebezeichnung: 'OpenKanzlei', DLS_Version: '2027.1' })
  expect(rows('arbeitgeberstammdaten.csv')).toEqual([expect.objectContaining({ AG_ST_Nr: '2884008150815', AG_Name: 'Tischlerei Muster GmbH', AG_Plz: '74523', BUFA_Nr_BFA: '2884', Betr_FA_Name: 'Finanzamt Schwäbisch Hall', Org_Einh_1: '' })])
})

test('the wage account shows the figures of the official wage tax calculator', () => {
  // Class I, 3,500 EUR, church in Baden-Württemberg: bmf-steuerrechner.de, see test/payroll/run.test.ts.
  const june = rows('lohnkontendaten.csv').find((r) => r.Pers_Nr === '1' && r.Abr_Mon === '6')!
  expect(june).toMatchObject({ St_Brutto: '3500,00', LSt_vor_JA: '405,00', LSt_nach_JA: '405,00', SolZ: '0,00', KiSt_AN: '32,40', KV_AN: '307,83', PV_AN: '84,00', RV_AN_ges: '325,50', AV_AN: '45,50', Ausz_Betr: '2299,77', St_Tage: '30', Abr_Zahl: '1' })
  const mini = rows('lohnkontendaten.csv').find((r) => r.Pers_Nr === '2')!
  expect(mini).toMatchObject({ St_Brutto: '0,00', LSt_nach_JA: '0,00', BMG_Knapp: '450,00', P_LSt_Knapp: '9,00' })
  expect(rows('sozialversicherungsdaten.csv').find((r) => r.Pers_Nr === '2')).toMatchObject({ PGRS: '109', BGRS: '6500', StaatAngSchl: '163', Betr_Nr_KK: '98000006', Betr_Nr_AG: '12345678' })
  const boss = rows('lohnkontendaten.csv').find((r) => r.Pers_Nr === '3')!
  // § 40 Abs. 2 Satz 2 EStG: the commute by car at 15 percent; private health insurance after § 39 Abs. 4 Nr. 4 EStG.
  expect(cents(boss.P_LSt!)).toBe(Math.floor(cents(boss.BMG_p_St!) * 0.15))
  expect([boss.p_AGL_FWA, boss.priv_KV_PV_Pflicht]).toEqual([boss.BMG_p_St, '650,00'])
})

test('wage types explain every account: tax gross and payout can be recalculated', () => {
  const types = new Map(rows('lohnartenstammdaten.csv').map((t) => [t.LA_Nr!, t]))
  const lines = rows('lohnartenabrechnungsdaten.csv')
  expect(types.get('7000')).toMatchObject({ NBA_Schl: '1', Nr_e_LSt_Besch: '20', Ges_Brutto: 'nein', pausch_stfr_Grund: '§ 3 Nr. 16 EStG', GL_3b: 'nein' })
  expect(types.get('8000')).toMatchObject({ KZ_LSt_Anm: '42', Nr_e_LSt_Besch: '4', NBA_Schl: '0' })
  expect(types.get('8002')).toMatchObject({ KZ_LSt_Anm: '62' })
  expect(new Set(lines.map((l) => l.LA_Nr!))).toEqual(new Set(types.keys()))
  for (const account of rows('lohnkontendaten.csv')) {
    const own = lines.filter((l) => l.Pers_Nr === account.Pers_Nr && l.Abr_Mon === account.Abr_Mon && l.Abr_Zahl === account.Abr_Zahl)
    const sum = (test: (t: Record<string, string>, nr: string) => boolean) => own.filter((l) => test(types.get(l.LA_Nr!)!, l.LA_Nr!)).reduce((n, l) => n + cents(l.Betrag!), 0)
    expect(sum((t) => t.St_Brutto === 'ja')).toBe(cents(account.St_Brutto!))
    const statutory = sum((_, nr) => /^80[01]/.test(nr))
    expect(sum((t) => t.Ges_Brutto === 'ja') - statutory + sum((t) => t.NBA_Schl === '1') - sum((t) => t.NBA_Schl === '2')).toBe(cents(account.Ausz_Betr!))
  }
})

test('a late rise comes as a difference with its own counters', () => {
  const july = rows('lohnartenabrechnungsdaten.csv').filter((l) => l.Pers_Nr === '1' && l.Abr_Mon === '7' && l.LA_Nr === '1000')
  expect(july.map((l) => [l.Anm_Ztr, l.Abr_Zahl, l.Betrag])).toEqual([['7', '1', '3500,00'], ['8', '2', '100,00']])
  expect(rows('lohnkontendaten.csv').filter((l) => l.Pers_Nr === '1').map((l) => [l.Abr_Mon, l.Anm_Ztr, l.Abr_Zahl, l.St_Brutto])).toEqual([['6', '6', '1', '3500,00'], ['7', '7', '1', '3500,00'], ['7', '8', '2', '100,00'], ['8', '8', '1', '3600,00']])
  // One line for each month, the last that counts.
  expect(rows('sozialversicherungsdaten.csv').filter((l) => l.Pers_Nr === '1').map((l) => [l.Abr_Mon, l.Anm_Ztr])).toEqual([['6', '6'], ['7', '8'], ['8', '8']])
})

test('part of the GoBD package, only with the right for payroll', async () => {
  const year = w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])!
  const span = { clientId: c.id, fiscalYearId: year, from: '2026-01-01', to: '2026-12-31', areas: ['books', 'payroll'] }
  const { tables, notes } = await w.call('exchange.auditPreview', span)
  expect(tables.map((t: any) => t.name)).toContain('Digitale LohnSchnittstelle 2026')
  expect(notes.map((n: any) => n.text).join(' ')).toContain('Ohne Steuer-Identifikationsnummer: Mini Job.')
  const pack = await download(w, `exchange/${c.id}/export/${(await w.call('exchange.runAudit', span)).id}`)
  expect(Object.keys(pack)).toEqual(expect.arrayContaining(['index.xml', 'lohnabrechnungen.csv', 'lohn_dls_2026/index.xml', 'lohn_dls_2026/gdpdu-01-09-2004.dtd', 'lohn_dls_2026/lohnkontendaten.csv']))

  const user = w.db.insert('users', { email: 'rewe@test.example', name: 'Nur Rewe', kind: 'staff', role: 'staff', allClients: 1, perms: JSON.stringify({ rewe: 'commit' }), createdAt: new Date().toISOString() })
  const { createSession } = await import('../../src/server/modules/system/auth.ts')
  const headers = { cookie: `ok_session=${createSession(w.db, user)}`, 'content-type': 'application/json' }
  expect((await w.fetch(`exchange/${c.id}/export/${id}`, { headers })).status).toBe(403)
  for (const name of ['dlsPreview', 'runDls']) expect((await w.fetch(`exchange.${name}`, { method: 'POST', headers, body: JSON.stringify({ clientId: c.id, years: [2026] }) })).status).toBe(403)
  await expect(w.call('exchange.runDls', { clientId: testClient(w.db).id, years: [2026] })).rejects.toThrow('keine festgeschriebene Lohnabrechnung')
})
