import { beforeAll, describe, expect, test } from 'bun:test'
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { importFile, marksOf, type PoaValues, scopeOf } from '../../src/core/practice/poa.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => {
  w = await world()
  await w.call('system.saveFirm', { firm: { name: 'Sommer & Partner Steuerberatung', street: 'Am Markt 3', zip: '74523', city: 'Schwäbisch Hall' } })
})
const eva: PoaValues = {
  who: 'A', person: 'natural', name: '', title: '', lastName: 'Müller', firstName: 'Eva', birthDate: '1980-05-25', taxId: '86095742719', without: [], sub: true, notices: true, reminders: false,
  from: null, only: null, keepOthers: false, data: 'limited', place: 'Schwäbisch Hall',
}
/** What stands on the page, as [page, text], from top to bottom. */
async function written(bytes: Uint8Array): Promise<[number, string][]> {
  const task = getDocument({ data: bytes, verbosity: VerbosityLevel.ERRORS })
  const doc = await task.promise
  const all: [number, string, number][] = []
  for (let n = 1; n <= doc.numPages; n++) for (const a of await (await doc.getPage(n)).getAnnotations()) if (a.subtype === 'FreeText') all.push([n, a.contentsObj.str, -a.rect[3]])
  await task.destroy()
  return all.sort((a, b) => a[0] - b[0] || a[2] - b[2]).map(([n, s]) => [n, s])
}

describe('Vollmacht zur Vertretung in Steuersachen', () => {
  test('das amtliche Formular wird ausgefüllt und in der Akte abgelegt', async () => {
    const c = testClient(w.db, { name: 'Müller, Eva', legalForm: 'privat' })
    const { id } = await w.call('practice.createPoa', { clientId: c.id, ...eva, without: ['gewst'], from: '2025' })
    const [paper] = (await w.call('practice.clientFile', { clientId: c.id })).papers
    expect(paper).toMatchObject({ id, kind: 'poa', status: 'draft', title: 'Vollmacht in Steuersachen, Eva Müller', scope: 'Ohne Gewerbesteuer; ab 2025; mit Bekanntgabe von Bescheiden' })
    const file = await w.fetch(`practice/papers/paper/${id}`)
    expect(await written(new Uint8Array(await file.arrayBuffer()))).toEqual([
      [1, 'Eva Müller'], [1, '25.05.1980'], [1, '86095742719'], [1, 'Sommer & Partner Steuerberatung, Am Markt 3, 74523 Schwäbisch Hall'], [1, 'X'], [1, 'X'], [1, 'X'], [1, '2025'], [1, 'X'], [2, 'Schwäbisch Hall'],
    ])
  })
  test('eine Gesellschaft hat kein Geburtsdatum, und die Einschränkung auf Jahre schließt den Beginn aus', () => {
    const firm: PoaValues = { ...eva, person: 'legal', name: 'Test GmbH', birthDate: null, taxId: null, only: '2025, 2026', from: '2024', data: 'full' }
    const marks = marksOf(firm, 'Kanzlei')
    expect(marks.map((m) => m.text)).not.toContain('2024')
    expect(marks.map((m) => m.text)).toContain('2025, 2026')
    expect(marks.filter((m) => m.page === 2 && m.text === 'X')).toHaveLength(1)
    expect(scopeOf(firm)).toBe('Alle Steuern; nur für 2025, 2026; mit Bekanntgabe von Bescheiden')
  })
  test('Ehegatten bekommen je eine eigene', async () => {
    const c = testClient(w.db, { name: 'Kern, Thomas und Lena', legalForm: 'privat', city: 'Kocherau' })
    const { id } = await w.call('taxes.open', { clientId: c.id, year: 2025, kind: 'est' })
    const person = (p: string, firstName: string, birthDate: string) => [['firstName', firstName], ['lastName', 'Kern'], ['birthDate', birthDate]].map(([f, value]) => ({ path: `person:${p}/1/${f}`, value }))
    await w.call('taxes.save', { clientId: c.id, id, changes: [...person('A', 'Thomas', '1979-01-02'), ...person('B', 'Lena', '1981-03-04')] })
    expect((await w.call('practice.poaForm', { clientId: c.id })).people).toMatchObject([
      { who: 'A', person: 'natural', firstName: 'Thomas', lastName: 'Kern', birthDate: '1979-01-02', place: 'Kocherau' }, { who: 'B', firstName: 'Lena', birthDate: '1981-03-04' },
    ])
  })
  test('eine falsche Identifikationsnummer wird abgelehnt', async () => {
    const c = testClient(w.db, { name: 'Müller, Eva', legalForm: 'privat' })
    expect(w.call('practice.createPoa', { clientId: c.id, ...eva, taxId: '12345678901' })).rejects.toThrow('Identifikationsnummer')
  })
})

describe('Importdatei der Vollmachtsdatenbank', () => {
  test('Spalten der Version 2.1, durch Tabulator getrennt, in Windows-1252', () => {
    const bytes = importFile([
      { id: '7-A', number: 1007, values: eva, office: '2867', taxNumber: '123/123/12345', vatId: null },
      { id: '8-A', number: 1008, values: { ...eva, person: 'legal', name: 'Bäcker GmbH', taxId: null }, office: '2867', taxNumber: '99/1', vatId: 'DE123456788' },
    ])
    const lines = new TextDecoder('windows-1252').decode(bytes).split('\r\n')
    expect(lines[0]).toBe('Typ\tAenderungstyp\tSteuerID\tWID\tFinanzamtsnummer1\tSteuernummer1\tTechnischerIdentifikator\tOrdnungsbegriffZentralerMandant\tNachnameVollmachtgeber\tVornameVollmachtgeber\tTitelVollmachtgeber\tGeburtsdatumVollmachtgeber\tNameUnternehmen\tUStIDUnternehmen\tVersion:2.1\tPrüfzeichen:ÄÖÜäöüß')
    expect(lines[1]).toBe('1\tN\t86095742719\t\t2867\t123/123/12345\t7-A\t1007\tMüller\tEva\t\t25.05.1980\t\t\t\t')
    expect(lines[2]).toBe('2\tN\t\t\t2867\t99/1\t8-A\t1008\t\t\t\t\tBäcker GmbH\tDE123456788\t\t')
    expect(lines).toHaveLength(4)
  })
  test('nur unterschriebene, die noch nicht eingetragen sind; was fehlt, steht dabei', async () => {
    const good = testClient(w.db, { name: 'Müller, Eva', legalForm: 'privat', taxOffice: '2867', taxNumber: '67/123/12345' })
    const bare = testClient(w.db, { name: 'Ohne Nummer GmbH' })
    const sign = async (c: { id: number }, values: PoaValues) => {
      const { id } = await w.call('practice.createPoa', { clientId: c.id, ...values })
      await w.call('practice.savePaper', { id, clientId: c.id, kind: 'poa', title: 'Vollmacht', status: 'signed', signedAt: '2026-11-02', database: false })
      return id
    }
    const id = await sign(good, eva)
    const missing = await sign(bare, { ...eva, person: 'legal', name: 'Ohne Nummer GmbH', birthDate: null, taxId: null })
    const list = await w.call('practice.poaImport')
    expect(list.ready.map((r: any) => r.id)).toEqual([id])
    expect(list.missing).toMatchObject([{ id: missing, fields: ['Finanzamt', 'Steuernummer'] }])
    const file = new TextDecoder('windows-1252').decode(await (await w.fetch('practice/poa-import.txt')).arrayBuffer())
    expect(file.split('\r\n')).toHaveLength(3)
    await w.call('practice.markPoa', { ids: [id] })
    expect((await w.call('practice.poaImport')).ready).toEqual([])
  })
})
