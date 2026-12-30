/** What a file of answers may cost: somebody with the right to write wages can upload any file, and the whole firm works on one server. */
import { beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { today } from '../../src/core/dates.ts'
import { readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeEach(async () => void (w = await world()))
const latin = (text: string) => new TextEncoder().encode(text)
const make = () => {
  const p = person(w.db, { record: { firstName: 'Karla', lastName: 'Heide', svNumber: '15070685C108', birthDate: '1985-06-07', street: 'H 1', zip: '70173', city: 'Stuttgart', start: '2025-01-01' }, settings: { companyNumber: '12345671', since: '2026-01' } })
  const clientId = p.client.id
  const call = <T = any>(proc: string, input: object = {}) => w.call<T>(`payroll.${proc}`, { clientId, ...input })
  const upload = async (text: string) => {
    const body = new FormData()
    body.set('file', new File([Buffer.from(text, 'latin1')], 'x'))
    const r = await w.fetch(`payroll/${clientId}/import/answers`, { method: 'POST', body })
    const result = (await r.json()) as { added: number; error?: string }
    if (!r.ok) throw new Error(result.error)
    return result
  }
  return { ...p, clientId, call, upload }
}
const envelope = (mark: string, body: string) => `<?xml version="1.0" encoding="ISO-8859-1"?><SVTOAG xmlns:anf="http://www.rvbea.de/XMLSchema/RVBEA_Anforderung" xmlns:rvb="http://www.rvbea.de/XMLSchema/RVBEA_Basis"><Kopf><Verfahrensmerkmal>${mark}</Verfahrensmerkmal><Absendernummer>66667777</Absendernummer><Empfaengernummer>12345671</Empfaengernummer><Datum_Erstellung>2026-05-11T09:30:27</Datum_Erstellung></Kopf>${body}</SVTOAG>`
const dxar = (id: string, month: string) => `<anf:DXAR><rvb:Ds_Id>${id}</rvb:Ds_Id><rvb:Bbnrvu>12345671</rvb:Bbnrvu><rvb:Vsnr>15070685C108</rvb:Vsnr><rvb:Anfgr>GML57</rvb:Anfgr><rvb:Anfgr_Vers>1.0.0</rvb:Anfgr_Vers><anf:Ebdaten_Kalendermonat><rvb:Eb_Jahr>${month.slice(0, 4)}</rvb:Eb_Jahr><rvb:Eb_Monat>${month.slice(5)}</rvb:Eb_Monat></anf:Ebdaten_Kalendermonat></anf:DXAR>`
const monthsBefore = (n: number) => Array.from({ length: n }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}`)

describe('Anforderungen von Entgeltdaten', () => {
  test('eine Datei rechnet die Meldungen einmal nach, nicht je Anforderung', async () => {
    const p = make()
    const all = spyOn(w.db, 'all')
    await p.upload(envelope('RVA', monthsBefore(12).map((m, i) => dxar(`a${i}`, m)).join('')))
    const times = all.mock.calls.filter(([sql]) => sql.includes('FROM payRequests') && sql.includes("kind = 'pension'") && sql.includes('ORDER BY "end"')).length
    all.mockRestore()
    expect(w.db.value<number>("SELECT COUNT(*) FROM payRequests WHERE kind = 'pension'")).toBe(12)
    expect(times).toBe(1)
  })
  test('für Monate, die noch kommen, gibt es keine Meldung', async () => {
    const p = make()
    const next = `${Number(today().slice(0, 4)) + 1}-12`
    await expect(p.upload(envelope('RVA', dxar('a', next)))).rejects.toThrow('liegt in der Zukunft')
    expect(w.db.value<number>('SELECT COUNT(*) FROM payRequests')).toBe(0)
  })
  test('mehr als 500 auf einmal nimmt ein Mandant nicht an', async () => {
    const p = make()
    await expect(p.upload(envelope('RVA', Array.from({ length: 501 }, (_, i) => dxar(`a${i}`, '2025-01')).join('')))).rejects.toThrow('mehr als 500 Anforderungen')
    expect(w.db.value<number>('SELECT COUNT(*) FROM payAnswers')).toBe(0)
  })
})

describe('Das Lesen', () => {
  const time = (text: string) => {
    const start = performance.now()
    readAnswers(latin(text))
    return performance.now() - start
  }
  // Without a day of its own a record takes that of the head; looked up for each it took the time of the square.
  test('dauert bei vielen Datensätzen ohne Datum nicht im Quadrat länger', () => {
    const file = (n: number) => envelope('RVA', Array.from({ length: n }, (_, i) => dxar(`a${i}`, '2025-01')).join(''))
    time(file(100))
    expect(time(file(4000))).toBeLessThan(6_000)
  }, 60_000)
  test('auch nicht bei vielen Fehlermeldungen', () => {
    const file = (n: number) => envelope('RVA', '<Fehlermeldungen><Kernpruefung><Datensatz_ID>x</Datensatz_ID></Kernpruefung></Fehlermeldungen>'.repeat(n))
    time(file(100))
    expect(time(file(8000))).toBeLessThan(6_000)
  }, 60_000)
})
