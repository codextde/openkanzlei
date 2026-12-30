import { describe, expect, test } from 'bun:test'
import { servedWithoutProof, serviceLaw } from '../../src/core/public/service.ts'
import { unzipLimited, zipBudget } from '../../src/core/zip.ts'
import { world } from '../helpers.ts'
import { order, productIn, town, type Town } from './town.ts'

const w = await world()
/** A claim in enforcement and a summons for it. */
async function summoned(t: Town) {
  const { clientId, cashA } = t
  const id = await order(t, { direction: 'in', date: '2026-02-01', amount: 2_000_00, product: productIn('NW', '111'), account: '4311', text: 'Baugenehmigung' })
  const { reference } = (await cashA.call('public.items', { clientId, direction: 'in', scope: 'all' })).find((i: { orderId: number }) => i.orderId === id)
  await cashA.call('public.remind', { clientId, references: [reference], date: '2026-03-02' })
  await cashA.call('public.enforce', { clientId, references: [reference], date: '2026-04-10' })
  const summons = await cashA.call('public.summon', { clientId, reference, date: '2026-04-14', checkedOn: '2026-04-14', day: '2026-05-26', time: '10:00', place: 'Rathaus, Zimmer 12', fee: 36_30 })
  return { reference: reference as string, id: summons.id as number }
}
const disclosure = async (t: Town, day = '2026-12-01') => (await t.cashA.call('public.disclosures', { clientId: t.clientId, day }))[0]
const services = (t: Town) => t.cashA.call('public.services', { clientId: t.clientId })

describe('Zustellung mit Nachweis', () => {
  test('ohne Nachweis: vierter Tag nach der Aufgabe, zwei Wochen nach der Bekanntmachung (§ 4 Abs. 2 und § 10 Abs. 2 VwZG)', () => {
    // 18 April 2026 is a Saturday.
    expect(servedWithoutProof('registered', '2026-04-14', 'NW')).toBe('2026-04-20')
    expect(servedWithoutProof('public', '2026-06-01', 'NW')).toBe('2026-06-16')
    expect(servedWithoutProof('deed', '2026-06-01', 'NW')).toBeNull()
    expect([serviceLaw('BY', 'public'), serviceLaw('BW', 'public'), serviceLaw('SN', 'public')].map((l) => /\d+/.exec(l)![0])).toEqual(['15', '11', '10'])
  })
  test('Einschreiben: der Tag der Zustellung geht in die Ladung, die Gebühr entsteht', async () => {
    const t = await town(w)
    const { clientId, cashA } = t
    await summoned(t)
    const d = await disclosure(t)
    const letters = await cashA.call('public.servable', { clientId })
    expect(letters.find((l: { id: number }) => l.id === d.documentId)).toMatchObject({ receiver: { name: 'Anna Beispiel', street: 'Am Bach 3' } })
    const send = { clientId, subjectId: d.documentId, receiver: { name: 'Anna Beispiel', street: 'Am Bach 3', zip: '59999', city: 'Musterau' }, way: 'registered', date: '2026-04-14', note: 'RT 1234 5678 9DE' }
    await expect(t.clerk.call('public.sendService', send)).rejects.toThrow('Gemeindekasse')
    await expect(cashA.call('public.sendService', { ...send, date: '2026-04-13' })).rejects.toThrow('14.04.2026')
    const { id, documentId } = await cashA.call('public.sendService', send)
    expect((await w.fetch(`files/${clientId}/${documentId}`)).status).toBe(200)
    await expect(cashA.call('public.sendService', send)).rejects.toThrow('schon unterwegs')
    expect((await cashA.call('public.servable', { clientId })).some((l: { id: number }) => l.id === d.documentId || l.id === documentId)).toBe(false)
    await expect(cashA.call('public.proveService', { clientId, id, servedOn: '2026-04-16' })).rejects.toThrow('frühestens am 20.04.2026')
    expect(await cashA.call('public.proveService', { clientId, id, servedOn: '2026-04-20' })).toEqual({ steps: 1 })
    expect(await disclosure(t)).toMatchObject({ servedOn: '2026-04-20', feeItemId: expect.any(Number) })
    // The scan stays with it.
    const form = new FormData()
    form.append('file', new File([new TextEncoder().encode('%PDF-1.4 x')], 'rueckschein.pdf', { type: 'application/pdf' }))
    expect([(await w.fetch(`public/${clientId}/proof/${id}`, { method: 'POST', body: form })).status, (await services(t))[0].proofId]).toEqual([403, null])
    expect((await cashA.fetch(`public/${clientId}/proof/${id}`, { method: 'POST', body: form })).status).toBe(200)
    expect((await services(t))[0].proofId).toBeNumber()
  })
  test('kommt zurück, dann öffentlich mit Hinweis auf den Termin', async () => {
    const t = await town(w)
    const { clientId, cashA } = t
    await summoned(t)
    const d = await disclosure(t)
    const receiver = { name: 'Anna Beispiel', street: 'Am Bach 3', zip: '59999', city: 'Musterau' }
    const first = await cashA.call('public.sendService', { clientId, subjectId: d.documentId, receiver, way: 'deed', date: '2026-04-14' })
    expect(first.documentId).toBeNull()
    await cashA.call('public.failService', { clientId, id: first.id, date: '2026-04-20', note: 'Unbekannt verzogen' })
    const send = { clientId, subjectId: d.documentId, receiver, way: 'public', date: '2026-04-27' }
    await expect(cashA.call('public.sendService', send)).rejects.toThrow('nur die öffentliche')
    await expect(cashA.call('public.sendService', { ...send, reason: 'unknown' })).rejects.toThrow('einsehen')
    const { id, documentId } = await cashA.call('public.sendService', { ...send, reason: 'unknown', place: 'Rathaus, Marktplatz 1, Zimmer 12' })
    expect(documentId).toBeNumber()
    await expect(cashA.call('public.proveService', { clientId, id, servedOn: '2026-05-11' })).rejects.toThrow('12.05.2026')
    await cashA.call('public.proveService', { clientId, id, servedOn: '2026-05-12' })
    expect(await disclosure(t)).toMatchObject({ servedOn: '2026-05-12', tooEarly: true })
    expect((await services(t)).map((s: { failedOn: string | null; servedOn: string | null }) => [s.failedOn, s.servedOn])).toEqual([[null, '2026-05-12'], ['2026-04-20', null]])
  })
  test('elektronisch nur mit Zugang in der Akte, an die Bank die Pfändung', async () => {
    const t = await town(w)
    const { clientId, cashA } = t
    const { reference } = await summoned(t)
    const holder = { name: 'Volksbank Musterau eG', street: 'Kirchplatz 2', zip: '59999', city: 'Musterau' }
    await cashA.call('public.seize', { clientId, reference, kind: 'bank', date: '2026-04-15', holder, fee: 0 })
    const [s] = await cashA.call('public.seizures', { clientId, reference })
    expect((await cashA.call('public.servable', { clientId })).find((l: { id: number }) => l.id === s.documentId).receiver).toEqual(holder)
    const send = { clientId, subjectId: s.documentId, receiver: holder, way: 'electronic', date: '2026-04-15' }
    await expect(cashA.call('public.sendService', send)).rejects.toThrow('Zugang')
    const { id } = await cashA.call('public.sendService', { ...send, note: 'post@volksbank-musterau.de-mail.example' })
    await cashA.call('public.proveService', { clientId, id, servedOn: '2026-04-16' })
    expect((await cashA.call('public.seizures', { clientId, reference }))[0].servedOn).toBe('2026-04-16')
  })
})

describe('Datei für das zentrale Vollstreckungsgericht', () => {
  const identity = { person: true, firstName: 'Anna', lastName: 'Beispiel', birthDate: '1980-05-17', birthPlace: 'Musterau', gender: 2, street: 'Am Bach', house: '3', zip: '59999', city: 'Musterau' }
  const answer = (key: string, tag: string, code: string) => `<?xml version="1.0" encoding="UTF-8"?><tns:nachricht.vstr.vermoegensverzeichnis.uebermittlungsbestaetigung.portal.${tag} xmlns:tns="http://www.xjustiz.de"><tns:nachrichtenkopf><tns:erstellungszeitpunkt>2026-06-02T08:00:00</tns:erstellungszeitpunkt><tns:empfaenger><tns:fremdeNachrichtenID>${key}</tns:fremdeNachrichtenID></tns:empfaenger></tns:nachrichtenkopf><tns:grunddaten><tns:verfahrensdaten><tns:verfahrensnummer>R2602R00001468036</tns:verfahrensnummer></tns:verfahrensdaten></tns:grunddaten><tns:fachdaten><tns:ergebnisDerVerarbeitung><tns:ergebnis.code><code>${code}</code></tns:ergebnis.code></tns:ergebnisDerVerarbeitung></tns:fachdaten></tns:nachricht.vstr.vermoegensverzeichnis.uebermittlungsbestaetigung.portal.${tag}>`
  test('Verzeichnis und Eintragung: ZIP mit Nachricht und PDF, die Antwort setzt Nummer und Tag', async () => {
    const t = await town(w)
    const { clientId, cashA } = t
    const { id } = await summoned(t)
    await cashA.call('public.serveSummons', { clientId, id, servedOn: '2026-04-17' })
    const make = { clientId, id, kind: 'assets', identity }
    await expect(cashA.call('public.makeCourtFile', make)).rejects.toThrow('wenn die Auskunft abgegeben ist')
    await cashA.call('public.finishDisclosure', { clientId, id, result: 'given', date: '2026-05-26', assets: 'Girokonto bei der Volksbank Musterau, 120 €. Kein Fahrzeug.', fee: 36_30 })
    expect(await cashA.call('public.courtFiles', { clientId, id })).toMatchObject({ court: 'Zentrales Vollstreckungsgericht Nordrhein-Westfalen', identity: { person: true, firstName: 'Anna', lastName: 'Beispiel', street: 'Am Bach', house: '3' }, kinds: { assets: true, entry: false }, files: [] })
    await expect(cashA.call('public.makeCourtFile', { ...make, identity: { ...identity, birthDate: null } })).rejects.toThrow('das Geburtsdatum')
    // Two new files would enter the person twice.
    const { id: never } = await cashA.call('public.makeCourtFile', make)
    await expect(cashA.call('public.makeCourtFile', make)).rejects.toThrow('fehlt noch die Antwort')
    await expect(t.chief.call('public.dropCourtFile', { clientId, id: never })).rejects.toThrow('Gemeindekasse')
    await cashA.call('public.dropCourtFile', { clientId, id: never })
    const { id: file } = await cashA.call('public.makeCourtFile', make)
    const reply = await cashA.fetch(`public/${clientId}/court/${file}`)
    expect(reply.status).toBe(200)
    const files = Object.fromEntries(unzipLimited(new Uint8Array(await reply.arrayBuffer()), { budget: zipBudget() }).map((f: { name: string; bytes: Uint8Array }) => [f.name, f.bytes]))
    expect(Object.keys(files).sort()).toEqual(['vermoegensverzeichnis.pdf', 'xjustiz_nachricht.xml'])
    const xml = new TextDecoder().decode(files['xjustiz_nachricht.xml'])
    expect(xml).toContain('<tns:datumDesVermoegensverzeichnisses>2026-05-26</tns:datumDesVermoegensverzeichnisses>')
    // What the person owns stands only in the PDF.
    expect(xml).not.toContain('Volksbank')
    const key = /<tns:eigeneNachrichtenID>([^<]+)/.exec(xml)![1]!
    await expect(cashA.call('public.readCourtAnswer', { clientId, xml: answer('0f0e0d0c-0000-4000-8000-000000000000', '0900007', '001 ok') })).rejects.toThrow('zu keiner Datei')
    expect(await cashA.call('public.readCourtAnswer', { clientId, xml: answer(key, '0900007', '010 PDF fehlt') })).toMatchObject({ state: 'refused' })
    expect((await disclosure(t)).depositedOn).toBeNull()
    expect(await cashA.call('public.readCourtAnswer', { clientId, xml: answer(key, '0900007', '001 erfolgreich') })).toMatchObject({ state: 'entered', number: 'R2602R00001468036' })
    expect((await disclosure(t)).depositedOn).toBe('2026-06-02')
    await expect(cashA.call('public.makeCourtFile', make)).rejects.toThrow('schon unter R2602R00001468036')
    await expect(cashA.call('public.dropCourtFile', { clientId, id: file })).rejects.toThrow('schon bearbeitet')
    await cashA.call('public.makeCourtFile', { ...make, change: 'correct' })
    // Three months after the entry the own file has to go (§ 5 Abs. 2 VermVV).
    expect((await cashA.fetch(`public/${clientId}/court/${file}`)).status).toBe(400)

    await expect(cashA.call('public.makeCourtFile', { ...make, kind: 'entry' })).rejects.toThrow('ordnen Sie zuerst')
    await cashA.call('public.orderEntry', { clientId, id, reason: 'unpaid', date: '2026-06-29' })
    await expect(cashA.call('public.makeCourtFile', { ...make, kind: 'entry' })).rejects.toThrow('zugestellt')
    await cashA.call('public.followEntry', { clientId, id, step: 'served', date: '2026-07-02' })
    await cashA.call('public.makeCourtFile', { ...make, kind: 'entry' })
    await expect(cashA.call('public.makeCourtFile', { ...make, kind: 'entry', change: 'remove' })).rejects.toThrow('Verfahrensnummer')
    expect((await cashA.call('public.courtFiles', { clientId, id })).files.map((f: { kind: string; change: string | null; state: string }) => [f.kind, f.change, f.state])).toEqual([['entry', null, 'ready'], ['assets', 'correct', 'ready'], ['assets', null, 'entered'], ['assets', null, 'dropped']])
    // The person has objected: the court decides later, the file is with it.
    const entry = w.db.value<string>("SELECT key FROM publicCourtFiles WHERE kind = 'entry' AND clientId = ?", [clientId])!
    expect(await cashA.call('public.readCourtAnswer', { clientId, xml: answer(entry, '0900004', '008 Widerspruch') })).toMatchObject({ state: 'held' })
    await expect(cashA.call('public.makeCourtFile', { ...make, kind: 'entry' })).rejects.toThrow('zurückgestellt')
  })
})
