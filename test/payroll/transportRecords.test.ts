/** What happens to notices, statements and requests between sending and answer: one copy of each, taken when it goes out, decides what counts as handed in. */
import { beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import { localDay, today } from '../../src/core/dates.ts'
import { checkSvFile, svLine } from '../../src/core/payroll/svRecords.ts'
import { getClient } from '../../src/server/access.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { refreshNotices } from '../../src/server/modules/payroll/notices.ts'
import { createEmployee, removeAbsence, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { type World, world } from '../helpers.ts'
import { answerFile, frame, name } from './answerFiles.ts'
import { fresh, listen, make, noticeOf, office, ownOf, ready, server, start } from './transportWorld.ts'

listen()
let w: World
beforeEach(async () => void (w = await world()))
type Sender = Awaited<ReturnType<typeof start>>
const change = (p: Sender, patch: string) => w.db.run(`UPDATE employeeChanges SET patch = json_set(patch, ${patch}) WHERE employeeId = ?`, [p.employeeId])
const notices = (p: Sender) => {
  refreshNotices(w.db, p.client)
  return w.db.all<{ key: string; state: string; cancels: number | null; ticket: string | null; grp: string }>("SELECT key, state, cancels, ticket, json_extract(data, '$.personGroup') AS grp FROM payNotices WHERE clientId = ? ORDER BY id", [p.clientId])
}
/** The answer to a file is lost; somebody asks the office and notes that it is there. */
const unclear = async (p: Sender, id: number) => {
  server.next = 'silence'
  expect(await p.call('sendSvFile', { id })).toMatchObject({ state: 'sending' })
  return async () => p.call('settleSvSending', { id: (await p.last()).id, arrived: true })
}
const broken = async (p: Sender, name: string, id = '20270104090510520009999', code = 'E410') => {
  server.waiting.push({ id, code, text: 'nicht entschlüsselt', name, receiver: office })
  fresh(w)
  return p.call('fetchSvAnswers')
}
const karla = { lastName: 'Heide', birthDate: '1985-06-07', sex: 'w', activityKey: '714022112', street: 'Hauptstr. 12 a', zip: '70173', city: 'Stuttgart', hazardClass: '100', start: '2026-02-01', salary: 3_000_00, taxClass: 1 } as const
const groupsOf = async (p: Sender, procedure: string, month = '2026-02') => (await p.call('svFiles', { month })).groups.filter((g: { procedure: string }) => g.procedure === procedure) as { receiver: string; items: { who: string; title: string }[] }[]

describe('Als abgegeben gilt genau das, was hinausging', () => {
  test('viele Personen mit demselben Augenblick: nur wer in der Datei steht', async () => {
    const p = await start(w)
    for (let n = 0; n < 12; n++) createEmployee(w.db, p.clientId, { ...karla, firstName: `P${'abcdefghijkl'[n]}`, birthPlace: 'Ulm', birthCountry: 'DE', nationality: 'DE', insurer: n % 2 ? '67450665' : '15027365' } as never)
    refreshNotices(w.db, p.client)
    w.db.run("UPDATE payNotices SET createdAt = '2026-02-01T08:00:00.000Z' WHERE clientId = ?", [p.clientId])
    const [group] = (await groupsOf(p, 'notices')).filter((g) => g.receiver === office)
    await p.call('sendSvFile', { id: await p.write() })
    const marked = w.db.all<{ name: string }>("SELECT e.firstName || ' ' || e.lastName AS name FROM payNotices n JOIN employees e ON e.id = n.employeeId WHERE n.state = 'submitted'").map((r) => r.name)
    expect(marked.sort()).toEqual(group!.items.map((i) => i.who).sort())
    expect(marked).toHaveLength(7)
  })

  test('Beitragsnachweis: gespeichert wird der gesendete Betrag, der Unterschied geht in den nächsten Monat', async () => {
    const p = await start(w)
    const id = await p.write('statement')
    const [sent] = (await p.call('statements', { month: '2026-02' })).list
    const arrived = await unclear(p, id)
    change(p, "'$.salary', 500000")
    expect(await groupsOf(p, 'statement')).toEqual([])
    await arrived()
    p.lock('2026-02')
    const [now] = (await p.call('statements', { month: '2026-02' })).list
    expect(now).toMatchObject({ total: sent.total, submittedAt: localDay((await p.last()).createdAt), open: expect.any(Number) })
    expect(now.open).toBeGreaterThan(0)
    expect((await p.call('statements', { month: '2026-03' })).list[0].carried).toBe(now.open)
  })

  test('Meldung: spätere Änderungen werden Stornierung und neue Meldung, auch wenn der Beginn wandert', async () => {
    const p = await start(w)
    const arrived = await unclear(p, await p.write())
    change(p, "'$.personGroup', '106'")
    expect(notices(p)).toMatchObject([{ state: 'open', grp: '106' }])
    await arrived()
    expect(notices(p)).toMatchObject([{ state: 'replaced', grp: '101' }, { key: expect.stringMatching(/^x/), state: 'open', grp: '101' }, { key: '10:2026-02-01', state: 'open', grp: '106' }])

    w = await world()
    const q = await start(w)
    const there = await unclear(q, await q.write())
    w.db.run("UPDATE employeeChanges SET validFrom = '2026-03-01', patch = json_set(patch, '$.start', '2026-03-01') WHERE employeeId = ?", [q.employeeId])
    expect(notices(q)).toMatchObject([{ key: '10:2026-03-01', state: 'open' }])
    await there()
    expect(notices(q).map((n) => [n.key.replace(/^x\d+/, 'x'), n.state])).toEqual([['10:2026-03-01', 'open'], ['10:2026-02-01', 'replaced'], ['x', 'open']])
  })
})

describe('Die Stelle nimmt die ganze Datei nicht an', () => {
  test('erst von Hand als angekommen vermerkt, dann nicht lesbar: alles wieder offen', async () => {
    const p = await start(w)
    await (await unclear(p, await p.write()))()
    expect(noticeOf(w, p.clientId)).toEqual({ state: 'submitted', ticket: null })
    expect((await broken(p, 'EDUA0000001')).refused).toEqual([])
    expect((await p.last()).state).toBe('refused')
    expect(noticeOf(w, p.clientId)).toEqual({ state: 'open', ticket: null })
  })

  test('von Hand im Meldeportal nachgeholt, während die Datei ungeklärt war: das bleibt abgegeben', async () => {
    const p = await start(w)
    await unclear(p, await p.write())
    await p.call('submitNotice', { ids: [w.db.value('SELECT id FROM payNotices')], date: today(), ticket: null })
    await broken(p, 'EDUA0000001')
    expect((await p.last()).state).toBe('refused')
    expect(noticeOf(w, p.clientId)?.state).toBe('submitted')
  })

  test('nach dem Senden geändert: die Stornierung verschwindet, die neue Meldung bleibt', async () => {
    const p = await start(w)
    await p.call('sendSvFile', { id: await p.write() })
    change(p, "'$.personGroup', '106'")
    expect(notices(p)).toHaveLength(3)
    await broken(p, 'EDUA0000001', (await p.last()).trackingId!, 'E433')
    expect(notices(p)).toMatchObject([{ key: '10:2026-02-01', state: 'open', cancels: null, grp: '106' }])
  })

  test('Beitragsnachweis Februar, nachdem der für März hinaus ist: wieder zu senden, mit denselben Beträgen', async () => {
    const p = await start(w)
    p.lock('2026-02')
    await p.call('sendSvFile', { id: await p.write('statement') })
    const february = await p.last()
    const [{ total }] = (await p.call('statements', { month: '2026-02' })).list
    await p.call('sendSvFile', { id: await p.write('statement', office, '2026-03') })
    await broken(p, 'EBNA0000001', february.trackingId!, 'E433')
    expect((await p.call('statements', { month: '2026-02' })).list[0]).toMatchObject({ submittedAt: null, ticket: null, total })
    expect(await p.call('sendSvFile', { id: await p.write('statement') })).toMatchObject({ state: 'accepted' })
    expect((await p.call('statements', { month: '2026-02' })).list[0]).toMatchObject({ submittedAt: expect.any(String), total })
  })

  test('Fehler am Vorlaufsatz: die Datei gilt als abgelehnt, nur bei dem Mandanten, dem sie gehört', async () => {
    setSetting(w.db, 'firm', { name: 'Kanzlei Sommer', street: 'Marktplatz 3', zip: '70173', city: 'Stuttgart' })
    const [a, b] = [make(w, '12345671', '11111110'), make(w, '87654322', '11111110')]
    await a.certify()
    await ready(w, a.clientId)
    await a.release()
    await b.release()
    await a.call('sendSvFile', { id: await a.write() })
    await b.call('sendSvFile', { id: await b.write('statement') })
    expect(server.received.map((r) => r.name)).toEqual(['EDUA0000001', 'EBNA0000001'])
    const head = svLine({ name: 'VOSZ', values: { vfmm: 'AGDEU', absn: office, epnr: '11111110', ed: '2027-01-04', dtnr: 1, naab: 'X', vernr: '01' } })
    server.answer('EDUA0000010', `${head}DBFEVOSZv50 Dateifolgenummer falsch\n`, ownOf(w))
    fresh(w)
    expect(await b.call('fetchSvAnswers')).toMatchObject({ added: 0, others: 1, unread: 0 })
    expect(await b.call('answers')).toEqual([])
    expect(await a.call('answers')).toMatchObject([{ title: 'Datei Nummer 1 abgelehnt', facts: [['VOSZv50', 'Dateifolgenummer falsch']] }])
    expect([(await a.last()).state, (await b.last()).state]).toEqual(['refused', 'accepted'])
    expect(noticeOf(w, a.clientId)?.state).toBe('open')
    expect(await a.call('sendSvFile', { id: await a.write() })).toMatchObject({ state: 'accepted' })
  })
})

describe('Unterwegs oder erledigt steht nicht mehr unter dem Offenen', () => {
  const sick = (p: Sender, employeeId: number, start: string, end: string) => setAbsence(w.db, p.clientId, { employeeId, kind: 'sick', start, end })

  test('ein Abruf ohne Antwort hält den nächsten nicht auf; noch einmal nur auf Wunsch, mit neuer Kennung', async () => {
    const p = await start(w)
    sick(p, p.employeeId, '2026-12-07', '2026-12-18')
    await p.call('sendSvFile', { id: await p.write('sickNote', office, '2026-12') })
    const berta = createEmployee(w.db, p.clientId, { ...karla, firstName: 'Berta', svNumber: '15070685C108', insurer: '67450665' } as never)
    sick(p, berta, '2026-12-14', '2026-12-22')
    expect((await groupsOf(p, 'sickNote', '2026-12')).map((g) => g.items.map((i) => i.who))).toEqual([['Berta Heide']])
    expect(await p.call('sendSvFile', { id: await p.write('sickNote', office, '2026-12') })).toMatchObject({ state: 'accepted' })
    expect(await groupsOf(p, 'sickNote', '2026-12')).toEqual([])

    const first = (await p.call('svTransport')).sendings.at(-1)
    const rows = await p.call('svSentRows', { id: first.id })
    expect(rows).toMatchObject([{ who: 'Karla Heide', title: 'Krank ab 07.12.2026' }])
    // Five days have to pass without an answer (Verfahrensbeschreibung eAU 3.2.2.5).
    await expect(p.call('askSvAgain', { id: first.id, records: [rows[0].id] })).rejects.toThrow('erst ab dem')
    setSystemTime(new Date(Date.now() + 5 * 86_400_000))
    await p.call('askSvAgain', { id: first.id, records: [rows[0].id] })
    expect(await p.call('svSentRows', { id: first.id })).toEqual([])
    expect((await groupsOf(p, 'sickNote', '2026-12')).map((g) => g.items.map((i) => i.who))).toEqual([['Karla Heide']])
    await p.call('sendSvFile', { id: await p.write('sickNote', office, '2026-12') })
    const ids = server.received.map((r) => /Datensatz_ID>([^<]+)</.exec(r.text)![1])
    expect(new Set(ids).size).toBe(3)
    setSystemTime()
  })

  test('ein bewilligter Erstattungsantrag geht kein zweites Mal hinaus, ein abgelehnter wieder', async () => {
    const p = await start(w)
    saveClientSetting(w.db, p.clientId, 'payroll', { ...payrollSettings(getClient(w.db, p.clientId)), insurers: { '67450665': { u1: 80 } } })
    const berta = createEmployee(w.db, p.clientId, { ...karla, firstName: 'Berta', start: '2025-01-01', insurer: '67450665', svNumber: '15070685C108' } as never)
    sick(p, berta, '2026-01-12', '2026-01-16')
    p.lock('2026-01')
    const claim = async () => p.call('sendSvFile', { id: await p.write('refund', office, '2026-01') })
    await claim()
    const [{ id }] = JSON.parse(w.db.value<string>("SELECT content FROM payFiles WHERE procedure = 'refund'")!)
    const refund = (reference: string) => svLine({ name: 'DSRA', values: { ...frame('AAGER'), bbnrag: '12345671', gd: 1, kennzst: 'N', 'ds-id': reference, DBRA: [{ 'ezeit-vom': '2026-01-12', 'ezeit-bis': '2026-01-16', 'beb-u': 600_00, 'feb-u': 600_00, gab: '01', kennf: 1 }], DBNA: [name('Heide', 'Berta')] } })
    server.answer('EAAG0000004', answerFile('KKSAG', [refund(id)]), ownOf(w))
    fresh(w)
    expect(await p.call('fetchSvAnswers')).toMatchObject({ added: 1 })
    expect(await groupsOf(p, 'refund', '2026-01')).toEqual([])

    server.answer('EAAG0000005', answerFile('KKSAG', [`${refund(id)}DBFEDSRA100 Betrag falsch`], 2), ownOf(w))
    fresh(w)
    await p.call('fetchSvAnswers')
    expect(await groupsOf(p, 'refund', '2026-01')).toHaveLength(1)
    await claim()
    const sent = server.received.map((r) => checkSvFile(r.text, today()).records.find((x) => x.name === 'DSER')!.values['ds-id'])
    expect(sent[0]).toBe(id)
    expect(sent[1]).not.toBe(id)
  })

  test('abgelehnt, nur getestet oder nie gesendet: dafür gibt es nichts zurückzuziehen', async () => {
    const p = await start(w)
    sick(p, p.employeeId, '2026-12-07', '2026-12-18')
    const id = await p.write('sickNote', office, '2026-12')
    server.next = { code: 'E104', text: 'Der Empfänger ist unbekannt.' }
    await p.call('sendSvFile', { id })
    const absence = w.db.value<number>('SELECT id FROM payAbsences')!
    removeAbsence(w.db, p.clientId, { id: absence })
    expect(await groupsOf(p, 'sickNote', '2026-12')).toEqual([])
    sick(p, p.employeeId, '2026-12-07', '2026-12-18')
    // Handed over by another program: that counts, once somebody says so.
    await p.call('sentSvElsewhere', { id })
    expect(await p.last()).toMatchObject({ state: 'accepted', text: 'Auf anderem Weg übermittelt' })
    await expect(p.call('sendSvFile', { id })).rejects.toThrow('schon am')
    removeAbsence(w.db, p.clientId, { id: w.db.value<number>('SELECT id FROM payAbsences')! })
    expect((await groupsOf(p, 'sickNote', '2026-12')).map((g) => g.items.map((i) => i.title))).toEqual([['Abruf zurückziehen, krank ab 07.12.2026']])
  })
})

describe('Ungeklärt bleibt ungeklärt', () => {
  test('ein Fehler des Servers ohne Kennung sagt nicht, dass nichts ankam; ein Fehler der Nachricht schon', async () => {
    const p = await start(w)
    const id = await p.write()
    server.fault = 'Server'
    expect(await p.call('sendSvFile', { id })).toMatchObject({ state: 'sending', text: expect.stringContaining('Read timed out') })
    await p.call('settleSvSending', { id: (await p.last()).id, arrived: false })
    server.fault = 'Client'
    expect(await p.call('sendSvFile', { id })).toMatchObject({ state: 'refused' })
  })

  test('während der Übertragung lässt sich nichts klären, und nichts geht ein zweites Mal hinaus', async () => {
    const p = await start(w)
    const id = await p.write()
    const said: string[] = []
    server.meanwhile = async () => {
      const said1 = await p.call('settleSvSending', { id: (await p.last()).id, arrived: false }).catch((e: Error) => e.message)
      const said2 = await p.call('sendSvFile', { id }).catch((e: Error) => e.message)
      said.push(said1, said2)
    }
    expect(await p.call('sendSvFile', { id })).toMatchObject({ state: 'accepted' })
    expect(said).toEqual([expect.stringContaining('wird gerade noch übertragen'), expect.stringContaining('unterwegs')])
    expect(server.received).toHaveLength(1)
  })

  test('nach einem Absturz: erst nach fünf Minuten', async () => {
    const p = await start(w)
    const id = await p.write()
    const row = w.db.insert('svSendings', { clientId: p.clientId, fileId: id, test: 0, server: 'gkv', name: 'EDUA0000001', request: 'r', createdAt: (await import('../../src/core/dates.ts')).localTime() })
    await expect(p.call('settleSvSending', { id: row, arrived: false })).rejects.toThrow('wird gerade noch übertragen')
    w.db.update('svSendings', row, { createdAt: '2026-01-01T08:00:00' })
    await p.call('settleSvSending', { id: row, arrived: false })
    expect((await p.last()).state).toBe('refused')
  })

  test('nach dem Einspielen einer Sicherung: erst die letzten Nummern bestätigen, dann weiter dahinter', async () => {
    const p = await start(w)
    const id = await p.write()
    setSetting(w.db, 'system.restoredFrom', '2026-12-29T22:00:00.000Z')
    await expect(p.call('sendSvFile', { id })).rejects.toThrow('aus der Sicherung vom 29.12.2026')
    expect((await p.call('svTransport')).backup).toBe('2026-12-29')
    const { list } = await w.call('payroll.svNumbers', {})
    expect(list).toMatchObject([{ sender: '12345671', procedure: 'notices', receiver: office, number: 1, title: 'Meldungen zur Sozialversicherung (DEÜV)' }])
    const row = { sender: '12345671', procedure: 'notices', receiver: office, clientId: null }
    await expect(w.call('payroll.confirmSvNumbers', { list: [{ ...row, number: 0 }] })).rejects.toThrow('Nummer 1 ist hier schon vergeben')
    await w.call('payroll.confirmSvNumbers', { list: [{ ...row, number: 41 }] })
    await p.call('sendSvFile', { id: await p.write() })
    expect(server.received.map((r) => r.name)).toEqual(['EDUA0000042'])
  })
})
