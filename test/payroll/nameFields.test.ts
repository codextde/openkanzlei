/** Parts of a name and an address with fields of their own: DBNA, DBGB and DBAN of the Gemeinsames Rundschreiben (Vorsatzwort, Namenszusatz, Adresszusatz). */
import { expect, test } from 'bun:test'
import { isAreaNumber, isSvNumber } from '../../src/core/payroll/checks.ts'
import { personName } from '../../src/core/payroll/a1Records.ts'
import { type RecordInput, zRecord } from '../../src/core/payroll/record.ts'
import { numberQuery } from '../../src/core/payroll/svBuild.ts'
import { checkSvFile, svFile } from '../../src/core/payroll/svRecords.ts'
import { employee } from '../../src/server/modules/payroll/service.ts'
import { world } from '../helpers.ts'
import { person as inFirm } from './locked.ts'

const person = (more: Partial<RecordInput>) => zRecord.parse({ firstName: 'Clara', lastName: 'von Hohenstein', birthDate: '1985-06-07', birthPlace: 'Ulm', birthCountry: 'DE', sex: 'w', street: 'Weg 1', zip: '89073', city: 'Ulm', start: '2026-02-01', salary: 3_000_00, ...more } as RecordInput)
const x = { sender: '12345671', company: '12345671', created: '2026-02-03T10:00:00' }
const sender = { companyNumber: '12345671', name: 'Muster GmbH', zip: '89073', city: 'Ulm', street: 'Weg', houseNumber: '1', contact: { sex: 'W' as const, name: 'Eva Muster', phone: '0711 123', fax: '', email: 'lohn@example.de' } }

test('a title of nobility, a birth name with one, and where the letter box hangs', () => {
  const e = person({ nameAddition: 'Freifrau', birthName: 'van der Berg', birthNameAddition: 'Gräfin', addressExtra: 'bei Meier' })
  const { records, findings } = checkSvFile(svFile({ procedure: 'numberQuery', receiver: '66667777', number: 1, created: x.created, sender }, [numberQuery(x, e, 7, 'a1')]), '2026-02-03')
  expect(findings.filter((f) => !/^(PROD|MOD)-ID/.test(f.field) && f.code !== 'VOSZv44')).toEqual([])
  const v = records.find((r) => r.name === 'DSVV')!.values as Record<string, Record<string, string>[]>
  expect([v.DBNA![0], v.DBGB![0], v.DBAN![0]]).toMatchObject([{ fmna: 'Hohenstein', vosa: 'von', nazu: 'Freifrau' }, { gbna: 'Berg', gbvosa: 'van der', gbnazu: 'Gräfin' }, { str: 'Weg', nr: '1', adrzu: 'bei Meier' }])
  expect(personName(e).Grundangaben_Name).toMatchObject({ Familienname: 'Hohenstein', Vorsatzwort: 'von', Namenszusatz: 'Freifrau' })
})
test('people entered before the fields were there', () => {
  const { nameAddition: _, birthNameAddition: __, addressExtra: ___, ...old } = person({})
  expect(personName(old as ReturnType<typeof person>).Grundangaben_Name.Namenszusatz).toBeNull()
})
test('a wrong insurance number is refused at the form: check digit and area number (§§ 2, 3 VKVV)', async () => {
  const w = await world()
  const p = inFirm(w.db, { record: { svNumber: null } })
  const change = (svNumber: string | null) => w.call('payroll.changePerson', { clientId: p.client.id, id: p.employeeId, validFrom: '2026-02-01', note: null, patch: { svNumber } })
  // 15070649C103 is the example of the form; another last digit is wrong. No pension insurer has the area 99, whose digit is right here.
  expect([isSvNumber('15070649C103'), isSvNumber('15070649C104'), isSvNumber('99070649C104'), isAreaNumber('99070649C104')]).toEqual([true, false, true, false])
  await expect(change('15070649C104')).rejects.toThrow('gibt es nicht')
  await expect(change('99070649C104')).rejects.toThrow('gibt es nicht')
  await change('15070649C103')
  expect(employee(w.db, p.client.id, p.employeeId, '2026-02-01').svNumber).toBe('15070649C103')
  await change(null)
})
