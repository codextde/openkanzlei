/** Whose data it is: who may use the certificate of the firm, whom an answer goes to, and what files of strangers can do. */
import { beforeEach, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { latin1Bytes } from '../../src/core/payroll/recordFormat.ts'
import { readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { der, integer, objectId, sequence, set } from '../../src/core/payroll/transport/asn1.ts'
import { enveloped, pack, signed } from '../../src/core/payroll/transport/cms.ts'
import { getClient } from '../../src/server/access.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { forgetUnread } from '../../src/server/modules/payroll/transport/fetch.ts'
import { reaches, receiverCertificate } from '../../src/server/modules/payroll/transport/setup.ts'
import { deleteClient } from '../../src/server/modules/system/deletion.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { type Actor, person as user } from '../admin/actors.ts'
import { type World, world } from '../helpers.ts'
import { answerFile } from './answerFiles.ts'
import { center, fresh, keys, listen, make, member, office, offices, ownOf, pension, ready, send, server, start } from './transportWorld.ts'
import { newKey } from './trustCenter.ts'

listen()
let w: World
type Sender = ReturnType<typeof make>
beforeEach(async () => void (w = await world()))
/** A firm that sends for two clients, and a person of the second one with the right to write wages. */
const firm = async () => {
  setSetting(w.db, 'firm', { name: 'Kanzlei Sommer', street: 'Marktplatz 3', zip: '70173', city: 'Stuttgart' })
  const [a, b] = [make(w, '12345671', '11111110'), make(w, '87654322', '11111110')]
  await a.certify()
  await ready(w, a.clientId)
  await a.release()
  await b.release()
  const petra = await user(w, { email: 'petra@b.example', kind: 'client', role: 'client', clients: [{ clientId: b.clientId, perms: { lohn: 'commit' } }] })
  return { a, b, petra }
}
const of = (who: Actor, p: Sender) => (proc: string, input: Record<string, unknown> = {}) => who.call(`payroll.${proc}`, { clientId: p.clientId, ...input })
const settingsOf = (p: Sender) => payrollSettings(getClient(w.db, p.clientId))

describe('Das Zertifikat der Kanzlei', () => {
  test('gilt für die Nummern, die ein Administrator freigegeben hat', async () => {
    const { b, petra } = await firm()
    const id = await b.write()
    await of(petra, b)('saveSettings', { settings: { ...settingsOf(b), companyNumber: '11100004' } })
    expect((await b.call('svTransport')).missing).toEqual(['Freigabe dieses Mandanten durch einen Administrator'])
    await expect(of(petra, b)('sendSvFile', { id })).rejects.toThrow('Freigabe dieses Mandanten')
    await expect(of(petra, b)('releaseSvClient', { on: true })).rejects.toThrow('Administrator')
    expect(w.db.one("SELECT data FROM auditLog WHERE entity = 'payrollSettings' ORDER BY id DESC")).toMatchObject({ data: expect.stringContaining('"before":"87654322","after":"11100004"') })
    await b.release(false)
    expect((await b.call('svTransport')).release).toBeNull()
    expect(server.received).toEqual([])
  })

  test('eine Nummer steht nur für einen Mandanten', async () => {
    const { a, b, petra } = await firm()
    await expect(of(petra, b)('saveSettings', { settings: { ...settingsOf(b), companyNumber: '12345671' } })).rejects.toThrow('Die Nummer 12345671 ist hier schon vergeben')
    await a.call('saveSettings', { settings: { ...settingsOf(a), payerNumber: '10612345' } })
    await expect(b.call('saveSettings', { settings: { ...settingsOf(b), payerNumber: '10612345' } })).rejects.toThrow(`hat schon der Mandant ${a.client.number}`)
    await a.call('saveSettings', { settings: settingsOf(a) })
  })

  test('Antworten holt und öffnet die Kanzlei, und jede geht nur an den, für den sie sicher ist', async () => {
    const { a, b, petra } = await firm()
    await expect(of(petra, b)('fetchSvAnswers')).rejects.toThrow('holt und liest die Kanzlei ein')
    await expect(send(w, `${b.clientId}/import/answers`, pack(latin1Bytes(answerFile('KKSAG', [member('kk-9')])), pension, ownOf(w)), 'x', petra.cookie)).rejects.toThrow('holt und liest die Kanzlei ein')
    // An older installation may hold the same number twice, and one that nobody has released.
    saveClientSetting(w.db, b.clientId, 'payroll', { ...settingsOf(b), companyNumber: '12345671' })
    server.answer('EDUA0000010', answerFile('KKSAG', [member('kk-a')]), ownOf(w))
    expect(await a.call('fetchSvAnswers')).toMatchObject({ added: 1, others: 0, unread: 0 })
    w.db.run("UPDATE svReleases SET company = '12345671', numbers = replace(numbers, '87654322', '12345671')")
    server.answer('EDUA0000011', answerFile('KKSAG', [member('kk-b')]), ownOf(w))
    fresh(w)
    expect(await a.call('fetchSvAnswers')).toMatchObject({ added: 0, others: 0, unread: 1 })
    expect((await a.call('svTransport')).unread).toMatchObject([{ name: 'EDUA0000011' }])
    expect([await a.call('answers'), await b.call('answers')].map((x) => x.length)).toEqual([1, 0])
  })

  test('eine eingelesene Datei bringt nur, was für diesen Mandanten ist', async () => {
    const { a } = await firm()
    const file = pack(latin1Bytes(answerFile('KKSAG', [member('kk-a'), member('kk-b', '87654322'), member('kk-c', '99999999')])), pension, ownOf(w))
    expect(await send(w, `${a.clientId}/import/answers`, file)).toMatchObject({ added: 1, others: 2 })
  })

  test('die signierte Datei zum Herunterladen verlangt dasselbe wie das Senden', async () => {
    const { b } = await firm()
    const reader = await user(w, { email: 'lese@b.example', kind: 'client', role: 'client', clients: [{ clientId: b.clientId, perms: { lohn: 'write' } }] })
    const id = await b.write()
    const path = `payroll/${b.clientId}/sv-file/${id}/encrypted`
    expect((await reader.fetch(path)).status).toBe(403)
    expect((await w.fetch(path)).status).toBe(200)
    expect(w.db.one("SELECT entityId, data FROM auditLog WHERE action = 'export' AND entity = 'svFile'")).toMatchObject({ entityId: String(id), data: expect.stringContaining('EDUA0001') })
    await b.call('sendSvFile', { id })
    expect(await (await w.fetch(path)).json()).toMatchObject({ error: expect.stringContaining('schon am') })
  })
})

describe('Dateien von Fremden', () => {
  test('nur eine Annahmestelle aus der Liste, und nur im eigenen Namen', async () => {
    const p = await start(w)
    const employer = center.identity('55555555', await newKey())
    const text = latin1Bytes(answerFile('KKSAG', [member('kk-1')]))
    for (const by of [employer, keys]) await expect(send(w, `${p.clientId}/import/answers`, pack(text, by, ownOf(w)))).rejects.toThrow('nicht von der Annahmestelle signiert')
    expect(await send(w, `${p.clientId}/import/answers`, pack(text, pension, ownOf(w)))).toMatchObject({ added: 1 })
  })

  test('eine Werteliste nennt keinen Absender: Es ist, wer sie signiert hat', async () => {
    const p = await start(w)
    const list = '<Werteliste_AG><Metadaten><Datentyp>Info_A1</Datentyp><Ds_Id>rv-1</Ds_Id><Datum_Weiterleitung>2026-01-15T09:00:00Z</Datum_Weiterleitung><Bbnrvu>12345671</Bbnrvu></Metadaten><Gruppe name="Weiterleitung"><Datensatz><Wert name="RV_Traeger">DRV Bund</Wert></Datensatz></Gruppe></Werteliste_AG>'
    await expect(send(w, `${p.clientId}/import/answers`, pack(latin1Bytes(list), center.identity('55555555', await newKey()), ownOf(w)))).rejects.toThrow('nicht von der Annahmestelle signiert')
    expect(await send(w, `${p.clientId}/import/answers`, pack(latin1Bytes(list), pension, ownOf(w)))).toMatchObject({ added: 1 })
    expect(JSON.parse(w.db.value<string>("SELECT data FROM payAnswers WHERE clientId = ? AND key LIKE '%rv-1%'", [p.clientId])!)).toMatchObject({ kind: 'office', sender: pension.certificate.number })
  })

  test('nach dem Entschlüsseln klingt jeder Fehler gleich', async () => {
    const p = await start(w)
    const own = ownOf(w)
    const wrong = [enveloped(randomBytes(500), own), enveloped(signed(latin1Bytes('x'), center.identity('55555555', await newKey())), own), pack(latin1Bytes(answerFile('KKSAG', [member('kk-1')])), keys, own)]
    const broken = Buffer.from(wrong[2]!)
    broken[broken.length - 1]! ^= 1
    const said = await Promise.all([...wrong, broken].map((file) => send(w, `${p.clientId}/import/answers`, file).catch((e: Error) => e.message)))
    expect([...new Set(said)]).toEqual([expect.stringContaining('beschädigt')])
  })

  test('eine kaputte Datei hält die anderen nicht auf, auch nicht eine ganze Seite davon', async () => {
    const p = await start(w)
    const own = ownOf(w)
    const push = (name: string, data: Uint8Array) => server.waiting.push({ id: server.id(), code: 'I000', text: 'ok', name, data, receiver: office })
    // A recipient that is nothing but a version, and an octet string inside an octet string inside an octet string.
    push('EDUA0000001', sequence(objectId('1.2.840.113549.1.7.3'), der(0xa0, sequence(integer(0), set(sequence(integer(0))), sequence()))))
    push('EDUA0000002', sequence(objectId('1.2.840.113549.1.7.3'), der(0xa0, sequence(integer(0), set(sequence(integer(0), own.id, sequence(), der(0x24, der(0x24, der(4, randomBytes(9)))))), sequence()))))
    server.more = true
    const page = server.waiting
    server.waiting = []
    const later = server.answer('EDUA0000003', answerFile('KKSAG', [member('kk-1')]), own)
    const good = server.waiting
    server.waiting = page
    const first = p.call('fetchSvAnswers')
    server.waiting.push(...good)
    expect(await first).toMatchObject({ added: 1, unread: 2, problems: [expect.any(String), expect.any(String)] })
    expect(server.acknowledged).toContain(later)
    expect(server.acknowledged).toHaveLength(3)
    expect(server.asked).toContain('EAS')
  })

  test('ein Server, der nicht antwortet, hält den anderen nicht auf; was er sagt, steht da', async () => {
    const p = await start(w)
    setSetting(w.db, 'payroll.svTransport', { product: '7654321', modification: '12345678', test: false, gkv: (await p.call('svTransport')).settings.gkv, dsrv: 'http://localhost:9/' })
    server.answer('EDUA0000003', answerFile('KKSAG', [member('kk-1')]), ownOf(w))
    server.remark = { code: 'I005', text: 'Die Annahmestelle ist zurzeit nicht erreichbar.' }
    expect(await p.call('fetchSvAnswers')).toMatchObject({ added: 1, problems: ['Kommunikationsserver der Rentenversicherung: Der Server localhost antwortet nicht.'], notes: ['GKV-Kommunikationsserver: Die Annahmestelle ist zurzeit nicht erreichbar. (I005)'] })
  })

  test('von einer Datei bleibt nur, was niemandem zuzuordnen ist, und nichts davon überlebt den Mandanten, den es nennt', async () => {
    const { a, b } = await firm()
    const text = (id: string, company: string, last: string) => member(id, company).replaceAll('Heide', last)
    server.answer('EDUA0000010', answerFile('KKSAG', [text('kk-a', '12345671', 'Adler'), text('kk-b', '87654322', 'Bauer'), text('kk-c', '99999999', 'Conny')]), ownOf(w))
    await a.call('fetchSvAnswers')
    const [row] = (await a.call('svTransport')).unread
    const left = await (await w.fetch(`payroll/${a.clientId}/sv-answer/${row.id}`)).text()
    expect(['Adler', 'Bauer', 'Conny'].filter((n) => left.includes(n))).toEqual(['Conny'])
    // What is left can still be read in.
    expect(readAnswers(latin1Bytes(left)).answers.map((x) => x.company)).toEqual(['99999999'])
    // Without a release nobody can say whether this one is for A. When A goes, it goes too.
    await a.call('releaseSvClient', { on: false })
    server.answer('EDUA0000011', answerFile('KKSAG', [text('kk-d', '12345671', 'Adler').replaceAll('15070685C108', '15070685K101')]), ownOf(w))
    // The heads of these name the firm.
    const forFirm = (line: string) => answerFile('KKSAG', [line]).replaceAll('12345671', '11111110')
    server.answer('EDUA0000012', forFirm(text('kk-e', '99999999', 'Adler')), ownOf(w))
    server.answer('EDUA0000013', forFirm(text('kk-f', '99999999', 'Conny').replaceAll('15070685C108', '15070685K101')), ownOf(w))
    fresh(w)
    await b.call('fetchSvAnswers')
    w.db.run("UPDATE svInbox SET data = NULL, unread = 0 WHERE name = 'EDUA0000010'")
    const kept = () => w.db.all<{ name: string }>('SELECT name FROM svInbox WHERE data IS NOT NULL ORDER BY name').map((r) => r.name)
    expect(kept()).toEqual(['EDUA0000011', 'EDUA0000012', 'EDUA0000013'])
    w.db.run("UPDATE clients SET until = '2010-12-31' WHERE id = ?", [a.clientId])
    await deleteClient(w.db, getClient(w.db, a.clientId), 1)
    // By the Betriebsnummer of the client, and by the insurance number of somebody who works there.
    expect(kept()).toEqual(['EDUA0000013'])
  })

  test('ein gelöschter Mandant nimmt nur seine eigenen Rückmeldungen mit', async () => {
    const { a, b } = await firm()
    await a.call('releaseSvClient', { on: false })
    const text = (id: string, company: string, last: string, sv = '15070685K101') => member(id, company).replaceAll('Heide', last).replaceAll('15070685C108', sv)
    const forFirm = (...lines: string[]) => answerFile('KKSAG', lines).replaceAll('12345671', '11111110').replaceAll('77777777', '12345671')
    // One names the client by its Betriebsnummer, one a person of it by the insurance number.
    server.answer('EDUA0000020', forFirm(text('kk-a', '77777777', 'Adler'), text('kk-b', '99999999', 'Conny'), text('kk-c', '88888888', 'Adler', '15070685C108')), ownOf(w))
    await b.call('fetchSvAnswers')
    w.db.run("UPDATE clients SET until = '2010-12-31' WHERE id = ?", [a.clientId])
    const row = () => w.db.one<{ unread: number; data: Uint8Array | null }>("SELECT unread, data FROM svInbox WHERE name = 'EDUA0000020'")!
    expect(readAnswers(new Uint8Array(row().data!)).answers.map((x) => x.company)).toEqual(['12345671', '99999999', '88888888'])
    await deleteClient(w.db, getClient(w.db, a.clientId), 1)
    expect(row().unread).toBe(1)
    expect(readAnswers(new Uint8Array(row().data!)).answers.map((x) => x.company)).toEqual(['99999999'])
    expect(Buffer.from(row().data!).toString('latin1')).not.toContain('Adler')
  })

  test('nichts wird größer als das, was gelesen wird', async () => {
    const p = await start(w)
    const bomb = enveloped(signed(gzipSync(Buffer.alloc(40_000_000)), pension), ownOf(w))
    expect(bomb.length).toBeLessThan(100_000)
    await expect(send(w, `${p.clientId}/import/answers`, bomb)).rejects.toThrow('beschädigt')
  })

  test('der Klartext geht, sobald alles zugeordnet ist; der Rest nach 90 Tagen, und nichts überlebt den Mandanten', async () => {
    const { a, b } = await firm()
    server.answer('EDUA0000010', answerFile('KKSAG', [member('kk-a'), member('kk-b', '87654322')]), ownOf(w))
    server.answer('EDUA0000011', answerFile('KKSAG', [member('kk-c', '99999999')]), ownOf(w))
    await a.call('fetchSvAnswers')
    const left = () => w.db.all<{ name: string }>('SELECT name FROM svInbox WHERE data IS NOT NULL').map((r) => r.name)
    expect(left()).toEqual(['EDUA0000011'])
    forgetUnread(w.db)
    expect(left()).toHaveLength(1)
    w.db.run("UPDATE svInbox SET fetchedAt = '2026-01-01T00:00:00.000Z'")
    forgetUnread(w.db)
    expect(left()).toEqual([])
    expect((await a.call('svTransport')).unread).toEqual([])
    w.db.run("UPDATE clients SET until = '2010-12-31' WHERE id = ?", [b.clientId])
    await b.call('sendSvFile', { id: await b.write() })
    await deleteClient(w.db, getClient(w.db, b.clientId), 1)
    for (const table of ['svSent', 'svSendings', 'svReleases', 'payAnswers']) expect(w.db.value(`SELECT COUNT(*) FROM ${table} WHERE clientId = ?`, [b.clientId])).toBe(0)
  })
})

describe('Listen des Trust Centers', () => {
  test('Sperrliste: ein gesperrtes Zertifikat gilt nicht mehr, weder als Absender noch als Empfänger', async () => {
    const p = await start(w)
    const id = await p.write()
    const file = pack(latin1Bytes(answerFile('KKSAG', [member('kk-1')])), pension, ownOf(w))
    await expect(send(w, `${p.clientId}/import/sv-revoked`, Buffer.from('nichts'))).rejects.toThrow('keine Sperrliste')
    await expect(send(w, `${p.clientId}/import/sv-revoked`, center.revoke([keys.certificate], await newKey()))).rejects.toThrow('keine Sperrliste')
    await send(w, `${p.clientId}/import/sv-revoked`, center.revoke([keys.certificate, pension.certificate]))
    expect((await p.call('svTransport')).revoked).toMatchObject({ from: expect.any(String) })
    await expect(p.call('sendSvFile', { id })).rejects.toThrow('ist gesperrt')
    await expect(send(w, `${p.clientId}/import/answers`, file)).rejects.toThrow('beschädigt')
    await send(w, `${p.clientId}/import/sv-revoked`, center.revoke([]))
    expect(await send(w, `${p.clientId}/import/answers`, file)).toMatchObject({ added: 1 })
  })

  test('Stellen ohne Zertifikat sind nicht zu erreichen, und die Seite weiß das vorher', async () => {
    // The two the published list lacks: DGUV and Bundesagentur (benefits).
    expect(['22672327', '76641777', office, '99999999'].map(reaches(w.db))).toEqual([false, false, true, true])
    const p = await start(w)
    expect(['22672327', '76641777', office, '99999999'].map(reaches(w.db))).toEqual([false, false, true, false])
    expect((await p.call('svFiles', { month: '2026-02' })).groups[0]).toMatchObject({ receiver: office, reached: true })
    expect(() => receiverCertificate(w.db, '22672327')).toThrow('auf diesem Weg nicht zu erreichen')
  })

  test('eine ältere Liste ersetzt keine neuere, und eine riesige wird nicht erst geprüft', async () => {
    const p = await start(w)
    const older = center.issue(office, keys.key, { from: '2026-01-01' })
    await expect(send(w, `${p.clientId}/import/sv-offices`, center.list(older, pension.certificate))).rejects.toThrow('älter als die gespeicherte')
    await send(w, `${p.clientId}/import/sv-offices`, offices)
    await expect(send(w, `${p.clientId}/import/sv-offices`, center.list(...Array.from({ length: 300 }, () => keys.certificate)))).rejects.toThrow('weniger als 200')
  })
})
