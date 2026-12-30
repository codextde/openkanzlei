import { expect, test } from 'bun:test'
import { today } from '../../src/core/dates.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { currentClient, world } from '../helpers.ts'

test('GoBD Rz. 151 ff.: filled from the settings, versions stay as they were, the next one names its changes', async () => {
  const w = await world()
  const c = currentClient(w.db, { vatPeriod: 'quarter' })
  const doc = () => w.call('exchange.procedureDoc', { clientId: c.id })
  const first = await doc()
  expect(first.sections.find((s: any) => s.title === 'Buchen').text[0]).toContain('SKR03 mit 4-stelligen Sachkonten. Gewinnermittlung: Bilanz. Umsatzsteuer: nach vereinbarten Entgelten (Soll), Voranmeldung vierteljährlich.')
  expect(first.sections.some((s: any) => s.title === 'Kasse')).toBe(false)
  await expect(w.call('exchange.finishProcedure', { clientId: c.id, validFrom: today() })).rejects.toThrow('Bitte noch ausfüllen: Verantwortlich im Unternehmen')

  const answers = { responsible: 'Frau Blau', purpose: 'Möbelbau', paper: 'none', handover: 'weekly', invoiceTool: 'Zeichenwerk 3', invoiceNumbers: 'fortlaufend', operator: 'Kanzlei' }
  await w.call('exchange.saveProcedure', { clientId: c.id, answers })
  expect(await w.call('exchange.finishProcedure', { clientId: c.id, validFrom: today() })).toEqual({ version: 1 })
  await expect(w.call('exchange.finishProcedure', { clientId: c.id, validFrom: today() })).rejects.toThrow('nichts geändert')

  // A cash account in use opens a new section with its own questions.
  post(w.db, c.id, [{ date: today(), amount: 1_000, side: 'S', account: '1000', contra: '1200' }])
  const second = await doc()
  expect(second.changes).toEqual(expect.arrayContaining(['Kasse: neu']))
  expect(second.missing).toEqual(['Art der Kasse', 'Wer zählt die Kasse, und wann?'])
  await w.call('exchange.saveProcedure', { clientId: c.id, answers: { ...answers, cashKind: 'petty', cashCount: 'Frau Blau, freitags' } })
  await w.call('exchange.finishProcedure', { clientId: c.id, validFrom: today() })
  const { versions } = await doc()
  expect(versions.map((v: any) => [v.version, v.changes[0]])).toEqual([[2, expect.any(String)], [1, 'Erste Fassung']])
  expect(() => w.db.run("UPDATE procedureDocs SET answers = '{}' WHERE version = 1")).toThrow('festgeschrieben')
  expect((await w.fetch(`exchange/${c.id}/procedure/1`)).headers.get('content-type')).toBe('application/pdf')
  const other = currentClient(w.db)
  expect((await w.fetch(`exchange/${other.id}/procedure/1`)).status).toBe(404)
})
