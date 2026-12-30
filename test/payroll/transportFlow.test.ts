/** Sending and fetching against a counterpart of our own on this machine: nothing here has seen the real servers. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { createPublicKey } from 'node:crypto'
import { createServer } from 'node:https'
import { unzipSync } from 'fflate'
import { latin1Bytes } from '../../src/core/payroll/recordFormat.ts'
import { checkSvFile } from '../../src/core/payroll/svRecords.ts'
import { roots } from '../../src/core/payroll/transport/certificates.ts'
import { pack } from '../../src/core/payroll/transport/cms.ts'
import { addDays, today } from '../../src/core/dates.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/payroll/transport/post.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { type World, world } from '../helpers.ts'
import { type Actor, person as user } from '../admin/actors.ts'
import { answerFile } from './answerFiles.ts'
import { approval, center, contact, keys, listen, make, member, noticeOf, office, offices, ownOf, pension, ready, send, server } from './transportWorld.ts'
import { issue, newKey, trustCenter } from './trustCenter.ts'

listen()

describe('Von der Einrichtung bis zur Rückmeldung', () => {
  let w: World
  let p: ReturnType<typeof make>
  beforeAll(async () => {
    w = await world()
    p = make(w, '12345671')
  })

  test('ohne Zulassung und Zertifikat: was fehlt, und nichts geht hinaus', async () => {
    const state = await p.call('svTransport')
    expect(state.missing).toEqual(['Zulassung der ITSG mit Produkt- und Modifikationsnummer', 'gültiges Zertifikat für den Absender 12345671', 'Liste der Annahmestellen'])
    expect(state).toMatchObject({ settings: { product: '', modification: '', test: true }, certificate: null, offices: null })
    const id = await p.write()
    await expect(p.call('sendSvFile', { id })).rejects.toThrow('Senden geht noch nicht. Es fehlt: Zulassung der ITSG')
    await expect(p.call('fetchSvAnswers')).rejects.toThrow('Abholen geht noch nicht')
    expect((await w.fetch(`payroll/${p.clientId}/sv-file/${id}/encrypted`)).status).toBe(400)
    expect(w.db.value('SELECT COUNT(*) FROM svSendings')).toBe(0)
    w.db.run('DELETE FROM payFiles')
  })

  test('Antrag, Hashcode, Zertifikat', async () => {
    const id = await p.call<number>('createSvRequest', { firm: 'Größe & Co. KG', person: 'Eva Muster' })
    await expect(p.call('createSvRequest', { firm: 'X', person: 'Y' })).rejects.toThrow('läuft noch')
    expect(w.db.value<string>('SELECT key FROM svKeys')).toStartWith('v1.')
    const state = await p.call('svTransport')
    expect(state.request).toMatchObject({ firm: 'Groesse und Co. KG', person: 'Eva Muster', hash: expect.stringMatching(/^[0-9A-F]{64}$/) })
    expect(JSON.stringify(state)).not.toContain('PRIVATE')
    const file = await w.fetch(`payroll/${p.clientId}/sv-request/${id}`)
    expect(file.headers.get('content-disposition')).toContain('12345671.p10')
    const request = new Uint8Array(await file.arrayBuffer())
    expect(new TextDecoder().decode((await (await w.fetch(`payroll/${p.clientId}/sv-request/${id}/hash`)).arrayBuffer()).slice(0, 5))).toBe('%PDF-')

    const stranger = center.answer(request)
    const other = await trustCenter()
    roots.delete(other.pca.fingerprint)
    await expect(send(w, `${p.clientId}/import/sv-certificate`, other.answer(request))).rejects.toThrow('führt zu keiner Zertifizierungsstelle')
    await expect(send(w, `${p.clientId}/import/sv-certificate`, Buffer.from('nichts'))).rejects.toThrow('enthält kein Zertifikat')
    await expect(send(w, `${p.clientId}/import/sv-certificate`, center.issue('12345671', await newKey()).der)).rejects.toThrow('gehört zu keinem Schlüssel')
    await send(w, `${p.clientId}/import/sv-certificate`, stranger)
    const after = await p.call('svTransport')
    expect(after).toMatchObject({ request: null, certificate: { firm: 'Groesse und Co. KG', to: addDays(today(), 335), days: 335 } })
    expect(after.missing).toHaveLength(2)
    await expect(p.call('discardSvRequest', { id })).rejects.toThrow('schon ein Zertifikat')
  })

  test('Zulassung und Liste der Annahmestellen', async () => {
    await expect(w.call('payroll.saveSvTransport', { ...approval(), modification: '' })).rejects.toThrow('beide Nummern')
    await expect(w.call('payroll.saveSvTransport', { ...approval(), gkv: 'http://server.example/' })).rejects.toThrow('öffentliche Adressen mit https')
    await expect(w.call('payroll.saveSvTransport', { ...approval(), gkv: 'https://192.168.1.5/extra' })).rejects.toThrow('öffentliche Adressen')
    await expect(send(w, `${p.clientId}/import/sv-offices`, keys.certificate.der)).rejects.toThrow('kein gültiges Zertifikat einer Annahmestelle')
    await ready(w, p.clientId)
    const state = await p.call('svTransport')
    expect(state.missing).toEqual([])
    expect(state.offices).toMatchObject({ count: 4, until: addDays(today(), 335) })
  })

  test('Senden: signiert, verschlüsselt, mit den Nummern der ITSG, genau einmal', async () => {
    const id = await p.write()
    expect(await p.call('sendSvFile', { id })).toEqual({ state: 'accepted', test: false, text: 'Angenommen vom GKV-Kommunikationsserver' })
    const [got] = server.received
    expect(got).toMatchObject({ name: 'EDUA0000001', code: 'DUA', receiver: office, test: false, zipped: true, signer: '12345671' })
    const { records, findings } = checkSvFile(got!.text, today())
    expect(findings).toEqual([])
    expect(records.find((r) => r.name === 'DSME')!.values).toMatchObject({ 'prod-id': '7654321', 'mod-id': '12345678', gd: '10' })
    const [row] = (await p.call('svTransport')).sendings
    expect(row).toMatchObject({ fileId: id, state: 'accepted', name: 'EDUA0000001', trackingId: expect.stringMatching(/^\d{23}$/) })
    expect(noticeOf(w, p.clientId)).toEqual({ state: 'submitted', ticket: row.trackingId })
    expect(w.db.all<{ action: string }>("SELECT action FROM auditLog WHERE entity = 'svSending' ORDER BY id").map((a) => a.action)).toEqual(['send', 'accepted'])
    await expect(p.call('sendSvFile', { id })).rejects.toThrow('schon am')
    expect(server.received).toHaveLength(1)
    // The database refuses a second one as well.
    expect(() => w.db.run('INSERT INTO svSendings (clientId, fileId, test, server, name, request, createdAt) SELECT clientId, fileId, test, server, name, request, createdAt FROM svSendings')).toThrow('UNIQUE')
  })

  test('Abholen: jede Rückmeldung einmal, gespeichert vor der Quittung', async () => {
    const own = ownOf(w)
    server.answer('EDUA0000007', answerFile('KKSAG', [member('kk-1')]), own)
    // A kind nobody has described yet, and one that is not signed by the trust centre.
    server.answer('EAKA0000001', 'Unbekannte Anlage', own)
    const bad = server.answer('EDUA0000009', 'x', own, { ...keys, certificate: issueByItself(), path: [] })
    server.more = true
    const got = await p.call('fetchSvAnswers')
    expect(got).toMatchObject({ added: 1, others: 0, unread: 2, later: null })
    expect(got.problems).toEqual([expect.stringContaining('nicht von der Annahmestelle signiert')])
    // What does not open is kept as it came, and stands in nobody's way.
    expect(server.acknowledged).toHaveLength(3)
    expect(w.db.one<{ code: string; plain: number }>('SELECT name, unread, substr(data, 1, 1) = x\'30\' AS sealed FROM svInbox WHERE trackingId = ?', [bad])).toEqual({ name: 'EDUA0000009', unread: 1, sealed: 1 } as never)
    expect(server.asked).toEqual([null, null, 'EAS', null])
    expect((await p.call('answers')).map((a: { title: string }) => a.title)).toEqual(['Mitgliedschaft'])
    expect(w.db.value('SELECT COUNT(*) FROM svInbox WHERE acknowledgedAt IS NULL')).toBe(0)
    const { unread } = await p.call('svTransport')
    expect(await (await w.fetch(`payroll/${p.clientId}/sv-answer/${unread.find((u: { name: string }) => u.name === 'EAKA0000001').id}`)).text()).toBe('Unbekannte Anlage')
    for (const u of unread) await p.call('doneSvAnswer', { id: u.id })
    expect((await p.call('svTransport')).unread).toEqual([])
  })

  test('echte Daten höchstens alle 15 Minuten; was ohne Quittung wiederkommt, zählt nicht doppelt', async () => {
    const asked = server.asked.length
    expect((await p.call('fetchSvAnswers')).later).toMatch(/^\d\d:\d\d$/)
    expect(server.asked).toHaveLength(asked)
    w.db.run("DELETE FROM settings WHERE key = 'payroll.svAsked'")
    // The receipt got lost: the server hands out the same package again.
    const seen = w.db.one<{ trackingId: string }>("SELECT trackingId FROM svInbox WHERE name = 'EDUA0000007'")!
    server.answer('EDUA0000007', answerFile('KKSAG', [member('kk-1')]), ownOf(w))
    server.waiting[0]!.id = seen.trackingId
    expect(await p.call('fetchSvAnswers')).toMatchObject({ added: 0, unread: 0, problems: [] })
    expect(server.acknowledged).toEqual([seen.trackingId])
    expect(w.db.value("SELECT COUNT(*) FROM svInbox WHERE name = 'EDUA0000007'")).toBe(1)
  })

  test('Verschlüsselte Rückmeldung von Hand einlesen', async () => {
    const file = pack(latin1Bytes(answerFile('KKSAG', [member('kk-2')])), pension, ownOf(w))
    expect(await send(w, `${p.clientId}/import/answers`, file)).toMatchObject({ added: 1 })
    await expect(send(w, `${p.clientId}/import/answers`, pack(Buffer.from('x'), keys, keys.certificate))).rejects.toThrow('für ein anderes Zertifikat verschlüsselt')
  })
})
/** Not from the trust centre. */
const issueByItself = () => issue({ subject: keys.certificate.subject, spki: createPublicKey(keys.key).export({ type: 'spki', format: 'der' }), issuer: { subject: keys.certificate.subject, key: keys.key } })

describe('Nichts geht zweimal hinaus', () => {
  let w: World
  beforeAll(async () => void (w = await world()))
  const start = async (companyNumber: string) => {
    const p = make(w, companyNumber)
    await p.certify()
    await ready(w, p.clientId)
    return p
  }
  const fresh = () => w.db.run("DELETE FROM settings WHERE key = 'payroll.svAsked'")

  test('abgelehnt vom Server: Grund steht da, die Datei darf noch einmal hinaus', async () => {
    const p = await start('12345671')
    const id = await p.write()
    server.next = { code: 'E104', text: 'Der Empfänger ist unbekannt.' }
    expect(await p.call('sendSvFile', { id })).toMatchObject({ state: 'refused', text: 'Der Empfänger ist unbekannt. (E104)' })
    expect(noticeOf(w, p.clientId)?.state).toBe('open')
    expect(await p.call('sendSvFile', { id })).toMatchObject({ state: 'accepted' })
  })

  test('verlorene Antwort: ungeklärt, bis jemand nachfragt oder der Fehler kommt', async () => {
    const p = await start('87654322')
    const id = await p.write()
    server.next = 'silence'
    expect(await p.call('sendSvFile', { id })).toMatchObject({ state: 'sending', text: 'Der Kommunikationsserver antwortet mit Fehler 502.' })
    expect(server.received).toHaveLength(1)
    await expect(p.call('sendSvFile', { id })).rejects.toThrow('Diese Datei ist unterwegs')
    // Its records are no longer among the open ones.
    await expect(p.write()).rejects.toThrow('nichts zu schreiben')
    // The office tells later that it could not read the file.
    server.waiting.push({ id: '20270104090510520009999', code: 'E410', text: 'Die Datei konnte nicht entschlüsselt werden', name: 'EDUA0000001', receiver: office })
    fresh()
    await p.call('fetchSvAnswers')
    expect((await p.call('svTransport')).sendings[0]).toMatchObject({ state: 'refused', text: 'Die Datei konnte nicht entschlüsselt werden (E410)' })
    server.next = 'silence'
    expect(await p.call('sendSvFile', { id })).toMatchObject({ state: 'sending' })
    const [open] = (await p.call('svTransport')).sendings
    await p.call('settleSvSending', { id: open.id, arrived: true })
    await expect(p.call('settleSvSending', { id: open.id, arrived: false })).rejects.toThrow('nicht ungeklärt')
    await expect(p.call('sendSvFile', { id })).rejects.toThrow('schon am')
    expect(noticeOf(w, p.clientId)?.state).toBe('submitted')
    expect(server.received).toHaveLength(2)
  })

  test('Absturz während der Übertragung: die Zeile von vorher hält die Datei fest', async () => {
    const p = await start('11100004')
    const id = await p.write()
    w.db.insert('svSendings', { clientId: p.clientId, fileId: id, test: 0, server: 'gkv', name: 'EDUA0000001', request: 'r', createdAt: '2026-12-30T10:00:00' })
    await expect(p.call('sendSvFile', { id })).rejects.toThrow('zuerst klären')
    expect(server.received).toEqual([])
  })

  test('nach einem technischen Fehler der Annahmestelle sind die Meldungen wieder offen', async () => {
    const p = await start('11100010')
    const id = await p.write()
    await p.call('sendSvFile', { id })
    const { trackingId } = (await p.call('svTransport')).sendings[0]
    server.waiting.push({ id: trackingId, code: 'E433', text: 'Dateistruktur nicht erkennbar', name: 'EDUA0000001', receiver: office })
    fresh()
    await p.call('fetchSvAnswers')
    expect(server.acknowledged).toEqual([trackingId])
    expect(noticeOf(w, p.clientId)).toEqual({ state: 'open', ticket: null })
  })

  test('inzwischen von Hand abgegeben oder geändert: erst neu schreiben', async () => {
    const p = await start('11100021')
    const id = await p.write()
    w.db.run("UPDATE payNotices SET state = 'submitted' WHERE clientId = ?", [p.clientId])
    await expect(p.call('sendSvFile', { id })).rejects.toThrow('inzwischen abgegeben')
    w.db.run("UPDATE payNotices SET state = 'open' WHERE clientId = ?", [p.clientId])
    saveClientSetting(w.db, p.clientId, 'eubp', { sender: '', contact: { ...contact, name: 'Neu Hier' }, reason: 1, questions: null, resultMail: '' })
    await expect(p.call('sendSvFile', { id })).rejects.toThrow('Angaben haben sich geändert')
    expect(server.received).toEqual([])
  })

  test('Testbetrieb: Kennung T, nichts gilt als abgegeben, Antworten bleiben außen vor', async () => {
    const p = await start('11100032')
    await w.call('payroll.saveSvTransport', { ...approval(), test: true })
    const id = await p.write()
    expect(await p.call('sendSvFile', { id })).toMatchObject({ state: 'accepted', test: true })
    expect(await p.call('sendSvFile', { id })).toMatchObject({ state: 'accepted', test: true })
    expect(server.received.map((r) => [r.name, r.test])).toEqual([['TDUA0000001', true], ['TDUA0000001', true]])
    expect(noticeOf(w, p.clientId)?.state).toBe('open')
    server.answer('TDUA0000003', answerFile('KKSAG', [member('kk-t', '11100032')]), ownOf(w))
    fresh()
    expect(await p.call('fetchSvAnswers')).toMatchObject({ added: 0, tests: 1, unread: 0 })
    expect(await p.call('answers')).toEqual([])
    await w.call('payroll.saveSvTransport', approval())
  })

  test('kein Server da: nichts ist hinausgegangen', async () => {
    const p = await start('11100043')
    await w.call('payroll.saveSvTransport', { ...approval(), gkv: 'http://localhost:9/' })
    const id = await p.write()
    expect(await p.call('sendSvFile', { id })).toMatchObject({ state: 'refused', text: 'Der Server localhost antwortet nicht.' })
    await w.call('payroll.saveSvTransport', approval())
  })

  test('verschlüsselte Datei mit Auftragssatz zum Herunterladen', async () => {
    const p = await start('11100054')
    const id = await p.write()
    const zip = unzipSync(new Uint8Array(await (await w.fetch(`payroll/${p.clientId}/sv-file/${id}/encrypted`)).arrayBuffer()))
    expect(Object.keys(zip)).toEqual(['EDUA0001', 'EDUA0001.AUF'])
    expect(zip['EDUA0001.AUF']).toHaveLength(348)
    expect(Number(Buffer.from(zip['EDUA0001.AUF']!).toString('latin1').slice(190, 202))).toBe(zip.EDUA0001!.length)
  })
})

describe('Die Kanzlei sendet für mehrere Mandanten', () => {
  let w: World
  let a: ReturnType<typeof make>
  let b: ReturnType<typeof make>
  let clerk: Actor
  beforeAll(async () => {
    w = await world()
    setSetting(w.db, 'firm', { name: 'Kanzlei Sommer', street: 'Marktplatz 3', zip: '70173', city: 'Stuttgart' })
    a = make(w, '12345671', '11111110')
    b = make(w, '87654322', '11111110')
    clerk = await user(w, { email: 'lohn@kanzlei.example', kind: 'staff', role: 'staff', perms: { lohn: 'commit' }, clients: [{ clientId: a.clientId, perms: {} }] })
    await a.certify()
    await ready(w, a.clientId)
  })

  test('nur Mandanten, die ein Administrator freigegeben hat', async () => {
    expect((await b.call('svTransport')).missing).toEqual(['Freigabe dieses Mandanten durch einen Administrator'])
    await expect(b.call('sendSvFile', { id: await b.write() })).rejects.toThrow('Freigabe dieses Mandanten')
    w.db.run('DELETE FROM payFiles')
    await a.release()
    await b.release()
  })

  test('ein Zertifikat für beide, Dateinummern laufen weiter', async () => {
    expect((await b.call('svTransport')).missing).toEqual([])
    for (const c of [a, b]) await c.call('sendSvFile', { id: await c.write() })
    expect(server.received.map((r) => [r.name, r.signer])).toEqual([['EDUA0000001', '11111110'], ['EDUA0000002', '11111110']])
  })

  test('eine Abholung bringt jedem das Seine und sagt es ihm', async () => {
    server.answer('EDUA0000010', answerFile('KKSAG', [member('kk-a'), member('kk-b', '87654322')]), ownOf(w))
    expect(await a.call('fetchSvAnswers')).toMatchObject({ added: 1, others: 1, unread: 0 })
    expect([await a.call('answers'), await b.call('answers')].map((x) => x.length)).toEqual([1, 1])
    expect(w.db.all<{ title: string; clientId: number }>("SELECT title, clientId FROM notices WHERE title LIKE 'Neue Rückmeldung%'")).toEqual([{ title: 'Neue Rückmeldung zu Meldungen der Sozialversicherung', clientId: b.clientId }])
  })

  test('Rechte: Zertifikat und Zulassung nur für Administratoren, fremde Mandanten gar nicht', async () => {
    const call = (proc: string, input: Record<string, unknown>) => clerk.call(`payroll.${proc}`, input)
    const state = await call('svTransport', { clientId: a.clientId })
    expect(state).toMatchObject({ manage: false, admin: false, unread: [], certificate: { days: 335 } })
    await expect(call('createSvRequest', { clientId: a.clientId, firm: 'X', person: 'Y' })).rejects.toThrow('verwaltet ein Administrator')
    await expect(call('saveSvTransport', approval())).rejects.toThrow()
    await expect(send(w, `${a.clientId}/import/sv-offices`, offices, 'x', clerk.cookie)).rejects.toThrow('Administrator')
    for (const [proc, input] of [['svTransport', {}], ['sendSvFile', { id: 1 }], ['settleSvSending', { id: 1, arrived: true }], ['fetchSvAnswers', {}]] as const) await expect(call(proc, { clientId: b.clientId, ...input })).rejects.toThrow()
    const theirs = w.db.value<number>('SELECT id FROM payFiles WHERE clientId = ?', [b.clientId])!
    await expect(a.call('sendSvFile', { id: theirs })).rejects.toThrow('gibt es nicht')
    await expect(a.call('settleSvSending', { id: w.db.value('SELECT id FROM svSendings WHERE clientId = ?', [b.clientId]), arrived: true })).rejects.toThrow('gibt es nicht')
    expect((await w.fetch(`payroll/${a.clientId}/sv-file/${theirs}/encrypted`)).status).toBe(404)
  })
})

test('Verbindung mit TLS: der Absender weist sich mit seinem Zertifikat aus', async () => {
  const key = await newKey()
  const pem = (der: Uint8Array) => `-----BEGIN CERTIFICATE-----\n${Buffer.from(der).toString('base64')}\n-----END CERTIFICATE-----\n`
  const own = center.identity('12345671', await newKey())
  const cert = pem(center.host('localhost', key).der)
  const seen: string[] = []
  const https = createServer({ key, cert, ca: [center.ca, center.pca].map((c) => pem(c.der)), requestCert: true, rejectUnauthorized: true }, (req, res) => {
    seen.push(JSON.stringify((req.socket as unknown as { getPeerCertificate(): { subject: unknown } }).getPeerCertificate().subject))
    res.setHeader('content-type', 'text/xml')
    res.end('<a/>')
  })
  await new Promise<void>((done) => https.listen(0, () => done()))
  try {
    const url = `https://localhost:${(https.address() as { port: number }).port}/extra`
    const message = { type: 'text/xml', body: Buffer.from('<x/>') }
    expect(Buffer.from((await post(url, message, own, pem(center.pca.der) + pem(center.ca.der))).body).toString()).toBe('<a/>')
    expect(seen[0]).toContain('BN12345671')
    await expect(post(url, message, own)).rejects.toThrow('keine sichere Verbindung')
  } finally {
    https.close()
  }
})
