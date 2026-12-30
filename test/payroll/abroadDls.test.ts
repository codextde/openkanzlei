import { expect, test } from 'bun:test'
import { entriesOf } from '../../src/core/exchange/dlsLines.ts'
import { type DlsInput, dlsTables, type PaidSlip } from '../../src/core/exchange/dls.ts'
import { tableCsv } from '../../src/core/exchange/gdpdu.ts'
import { readCsv } from '../../src/core/exchange/text.ts'
import { newAbroad, newStay } from '../../src/core/payroll/abroadKinds.ts'
import { changes, recordAt } from '../../src/server/modules/payroll/service.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

const employer: DlsInput['employer'] = { taxNumber: '2884081508155', name: 'Muster GmbH', street: 'Weg 1', zip: '74523', city: 'Schwäbisch Hall', state: 'BW', office: { name: 'Finanzamt Schwäbisch Hall', nr: '2884' }, companyNumber: '99000014' }

// Fields 30, 31, 205 and 206 of the DLS: DBA, ATE, stfr_AL_DBA, stfr_AL_ATE.
test('DLS: exempt pay of seconded staff under its law, with the flags in the master data', async () => {
  const w = await world()
  const stay = { ...newStay('2026-02-02', '2026-03-31'), country: 'ES', bears: 'home' as const, establishment: 'yes' as const, proof: true, tax: 'treaty' as const, certificate: { received: true, office: null, issued: null, from: null, until: null } }
  const p = person(w.db, { record: { salary: 5_000_00, parent: true, abroad: newAbroad([stay]) } })
  const slips = ['2026-01', '2026-02'].map((m) => p.lock(m).slip)
  expect(entriesOf(slips[0]!).some((e) => e.nr === '1091')).toBe(false)
  expect(entriesOf(slips[1]!).find((e) => e.nr === '1091')).toMatchObject({ amount: 5_000_00, tax: 'frei', lstb: '16a' })
  const history = changes(w.db, p.employeeId)
  const rows = slips.map((slip): PaidSlip => ({ employeeId: p.employeeId, number: 1, month: slip.month, payMonth: slip.month, payDate: `${slip.month}-28`, slip, before: null, record: recordAt(history, `${slip.month}-28`) }))
  const tables = dlsTables({ year: 2026, rows, rhythm: 'month', employer, version: '1.0' })
  const read = (name: string, ...keys: string[]) => {
    const [head, ...body] = readCsv(new TextDecoder().decode(tableCsv(tables.find((t) => t.name === name)!)), ';')
    return body.filter((r) => r.length > 1).map((r) => keys.map((k) => r[head!.indexOf(k)]))
  }
  expect(read('Arbeitnehmerstammdaten', 'DBA', 'ATE')).toEqual([['nein', 'nein'], ['ja', 'nein']])
  expect(read('Lohnkontendaten', 'St_Brutto', 'stfr_AL_DBA', 'stfr_AL_ATE').map((r) => r.slice(0, 2))).toEqual([['5000,00', '0,00'], ['0,00', '5000,00']])
})
