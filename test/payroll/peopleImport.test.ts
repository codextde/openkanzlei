import { expect, test } from 'bun:test'
import { readPeople } from '../../src/core/payroll/imports.ts'
import { insurerList } from '../../src/core/payroll/params.ts'
import { importPeople } from '../../src/server/modules/payroll/inputApi.ts'
import { getClient } from '../../src/server/access.ts'
import { testClient, world } from '../helpers.ts'

const setup = async () => {
  const { db } = await world()
  const client = getClient(db, testClient(db, { state: 'BW' }).id)
  const load = (header: string, rows: string[], commit = false) => importPeople(db, client, readPeople([header, ...rows].join('\n'), insurerList), commit, null)
  return { db, load }
}

test('the preview names a wrong IBAN, tax ID and insurance number, and the person can still be stored', async () => {
  const { load } = await setup()
  const header = 'Personalnummer;Nachname;Vorname;Eintritt;Geburtsdatum;Wochenstunden;IBAN;Steuer-ID;SV-Nummer'
  const [wrong, right] = load(header, ['1;Muster;Kim;01.01.2024;02.04.1988;38;DE00123;12345678901;12020488M001', '2;Probe;Uli;01.01.2024;02.04.1988;38;DE02120300000000202051;;']).rows
  expect(wrong!.problems).toEqual([])
  expect(wrong!.hints).toEqual(['Die IBAN stimmt nicht.', 'Die Steuer-Identifikationsnummer stimmt nicht (Prüfziffer).', 'Die Versicherungsnummer stimmt nicht (Prüfziffer).'])
  expect([right!.problems, right!.hints]).toEqual([[], []])
})

test('a value out of range is named once, with its column', async () => {
  const { load } = await setup()
  expect(load('Nachname;Vorname;Eintritt;Wochenstunden', ['Muster;Kim;01.01.2024;400']).rows[0]!.problems).toEqual([expect.stringMatching(/^Wochenstunden: /)])
})

test('yearly sums: with new people and for those who are here', async () => {
  const { db, load } = await setup()
  const sums = () => db.all<{ year: number; data: string }>('SELECT year, data FROM payCarry ORDER BY year').map((r) => [r.year, JSON.parse(r.data).svDays, JSON.parse(r.data).counted])
  const header = 'Personalnummer;Nachname;Vorname;Eintritt;SV-Tage 2025;KV-Brutto 2025;RV-Brutto 2025'
  expect(load(header, ['1;Muster;Kim;01.01.2024;360;64.800,00;'], true)).toMatchObject({ unknown: [], stored: 0, rows: [{ problems: ['Zu den Jahreswerten fehlt „RV-Brutto 2025“'] }] })
  expect(load(header, ['1;Muster;Kim;01.01.2024;360;64.800,00;64.800,00'], true)).toMatchObject({ stored: 1, rows: [{ problems: [], years: [2025], sumsOnly: false }] })
  expect(sums()).toEqual([[2025, 360, { kv: 64_800_00, pv: 64_800_00, rvAlv: 64_800_00 }]])
  expect(load(header, ['1;Muster;Kim;01.01.2024;300;50000;60000'], true)).toMatchObject({ stored: 1, rows: [{ problems: [], sumsOnly: true }] })
  expect(sums()).toEqual([[2025, 300, { kv: 50_000_00, pv: 50_000_00, rvAlv: 60_000_00 }]])
  // Unemployment insurance in a column of its own, only where it is not the pay of the pension insurance.
  load(`${header};ALV-Brutto 2025`, ['1;Muster;Kim;01.01.2024;300;50000;60000;45000'], true)
  expect(sums()).toEqual([[2025, 300, { kv: 50_000_00, pv: 50_000_00, rvAlv: 60_000_00, alv: 45_000_00 }]])
  // Another person with the number of somebody else.
  expect(load(header, ['1;Probe;Uli;01.01.2024;300;50000;60000']).rows[0]!.problems).toEqual(['Personalnummer 1 ist schon vergeben'])
  expect(db.value('SELECT COUNT(*) FROM employees')).toBe(1)
})
test('a file with thousands of columns is no list of people', () => {
  expect(() => readPeople(`Nachname;Vorname;Eintritt${';'.repeat(3000)}\nProbe;Uli;01.01.2024`, [])).toThrow('mehr als 2.000 Spalten')
})

test('one row with a person group of jobs by the day and no such kind of employment is named, the others are stored', async () => {
  const { load } = await setup()
  const header = 'Personalnummer;Nachname;Vorname;Eintritt;Personengruppe;Beitragsgruppen'
  const rows = ['1;Muster;Kim;01.01.2024;101;1111', '2;Probe;Uli;01.01.2024;118;3101', '3;Beispiel;Ada;01.01.2024;101;1111']
  expect(load(header, rows).rows.map((r) => r.problems.length)).toEqual([0, 1, 0])
  expect(load(header, rows, true)).toMatchObject({ stored: 2, rows: [{ problems: [] }, { problems: [expect.stringContaining('unständig')] }, { problems: [] }] })
})
