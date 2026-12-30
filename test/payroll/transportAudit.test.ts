/** Files for the audit of the pension insurance on their way (euBP): Grundsätze from 1 January 2025, sections 6.3 and 6.6, Anlage 5, sections 4.1, 7.1 and 8.4. */
import { beforeEach, describe, expect, test } from 'bun:test'
import { today } from '../../src/core/dates.ts'
import { checkEubp } from '../../src/core/payroll/eubpFormat.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { person as user } from '../admin/actors.ts'
import { type World, world } from '../helpers.ts'
import { protocol, status } from './auditAnswers.ts'
import { approval, fresh, listen, make, ownOf, pension, ready, server, start } from './transportWorld.ts'

listen()
let w: World
beforeEach(async () => void (w = await world()))
type Sender = ReturnType<typeof make>
interface Row { id: number; procedure: string; number: number; part: string; result: string | null }
const list = async (p: Sender) => (await p.call('audit')).written as Row[]
const wages = (p: Sender) => p.call<number[]>('writeAuditWages', { from: '2026-02', to: '2026-02' })
const sent = (p: Sender, id: number) => p.call('sendSvFile', { id })
const control = (text: string) => Object.fromEntries(checkEubp(text).records.flatMap((r) => (r.name === 'VOSZ' ? [['dtnr', Number(r.values.dtnr)]] : r.name === 'DSST' ? Object.entries(r.values).filter(([k]) => ['zrvon', 'zrbis', 'gddue', 'kennzseko', 'kennzst', 'bbnras'].includes(k)) : [])))
const last = () => server.received.at(-1)!
/** The protocol of the pension insurance for the file that came last. */
const say = async (p: Sender, wrong: string[], sender = '12345671') => {
  const dsko = last().text.split('\r\n')[1]!
  const mark = last().text.slice(4, 9) as 'AGBPL' | 'AGBPF'
  server.answer(mark === 'AGBPL' ? 'EEBE0000001' : 'EEBF0000001', protocol(mark, { number: control(last().text).dtnr as number, stamp: dsko.slice(41, 61), sender }, [], wrong.length ? wrong : ['NCSZH10']), ownOf(w), pension)
  fresh(w)
  return p.call('fetchSvAnswers')
}
const told = async (p: Sender, code: string, number: number, company = '12345671', sender = company) => {
  server.answer('EEBE0000009', status({ sender, number, company, code, text: `Stand ${code}` }).replaceAll('20261231', today().replaceAll('-', '')), ownOf(w), pension)
  fresh(w)
  return p.call('fetchSvAnswers')
}
const payroll = async () => {
  const p = await start(w)
  p.lock('2026-02')
  return p
}

describe('Lohn', () => {
  test('geht an die Rentenversicherung, einmal, mit Protokoll und Eintrag', async () => {
    const p = await payroll()
    const [id] = await wages(p)
    expect(await list(p)).toMatchObject([{ id, procedure: 'auditWages', number: 1, part: 'Ganze Sendung', result: null }])
    expect((await p.call('svFiles', { month: '2026-02' })).stored).toEqual([])
    expect(await sent(p, id!)).toMatchObject({ state: 'accepted', test: false })
    expect(last()).toMatchObject({ name: 'EEBE0000001', code: 'EBE', receiver: '66667777', test: false, signer: '12345671' })
    expect(checkEubp(last().text).findings).toEqual([])
    expect(control(last().text)).toMatchObject({ dtnr: 1, zrvon: '20260201', zrbis: '20260228', kennzseko: 'J', kennzst: 'N' })
    expect(w.db.one("SELECT data FROM auditLog WHERE action = 'send' AND entity = 'svSending'")).toMatchObject({ data: expect.stringContaining('EEBE0000001') })
    await expect(sent(p, id!)).rejects.toThrow('schon am')
    await expect(wages(p)).rejects.toThrow('liegt schon eine vollständige Sendung')
    expect(await say(p, [])).toMatchObject({ added: 1, unread: 0, problems: [] })
    expect((await list(p))[0]!.result).toBe('accepted')
    expect((await p.call('answers'))[0]).toMatchObject({ title: expect.stringContaining('Betriebsprüfung') })
  })

  test('Stornierung: nur der Steuersatz derselben Sendung, mit der nächsten Nummer; danach ist Platz', async () => {
    const p = await payroll()
    await expect(p.call('cancelAudit', { procedure: 'auditWages' })).rejects.toThrow('liegt nichts')
    await sent(p, (await wages(p))[0]!)
    // The reason has changed since; the cancellation has to name the one of the shipment.
    const { settings } = await p.call('audit')
    await p.call('saveAudit', { settings: { ...settings, reason: 2 } })
    const id = await p.call<number>('cancelAudit', { procedure: 'auditWages' })
    expect((await list(p))[0]).toMatchObject({ id, number: 2, part: 'Stornierung' })
    expect(await sent(p, id)).toMatchObject({ state: 'accepted' })
    expect(checkEubp(last().text)).toMatchObject({ findings: [], records: ['VOSZ', 'DSKO', 'DSST', 'NCSZ'].map((name) => ({ name })) })
    expect(control(last().text)).toMatchObject({ dtnr: 2, zrvon: '20260201', zrbis: '20260228', gddue: '1', bbnras: '12345671', kennzseko: 'N', kennzst: 'J' })
    const [again] = await wages(p)
    expect((await list(p))[0]).toMatchObject({ id: again, number: 3 })
  })

  test('abgewiesen: die Sendung ist gelöscht, die Nummer verbraucht; bei falscher Nummer beginnt die Zählung neu', async () => {
    const p = await payroll()
    await sent(p, (await wages(p))[0]!)
    await say(p, ['DAFE202'])
    expect((await list(p))[0]!.result).toBe('rejected')
    const [second] = await wages(p)
    expect((await list(p))[0]!.number).toBe(2)
    await sent(p, second!)
    await say(p, ['VOSZv52 Dateifolgenummer'])
    await wages(p)
    expect((await list(p))[0]!.number).toBe(1)
  })

  test('nicht erwartet (DAFE253): was vorher dort lag, liegt noch dort', async () => {
    const p = await payroll()
    // Another program has sent one before.
    await sent(p, (await wages(p))[0]!)
    await say(p, ['DAFE253 Die Sendung wird nicht erwartet.'])
    const [again] = await wages(p)
    expect(await sent(p, again!)).toMatchObject({ state: 'accepted' })
  })

  test('nach dem Ende der Prüfung gelöscht: eine neue Sendung ist möglich', async () => {
    const p = await payroll()
    await sent(p, (await wages(p))[0]!)
    expect(await told(p, 'E60', 1)).toMatchObject({ added: 1 })
    await expect(wages(p)).rejects.toThrow('vollständige Sendung')
    expect(await told(p, 'E90', 1)).toMatchObject({ added: 1 })
    await wages(p)
    expect((await list(p))[0]!.number).toBe(2)
  })

  test('ungeklärt sperrt, ein Nein des Servers verbraucht keine Nummer, ein Test zählt nicht', async () => {
    const p = await payroll()
    const [id] = await wages(p)
    await w.call('payroll.saveSvTransport', { ...approval(), test: true })
    for (let i = 0; i < 2; i++) expect(await sent(p, id!)).toMatchObject({ state: 'accepted', test: true })
    expect(last().name).toBe('TEBE0000001')
    await w.call('payroll.saveSvTransport', approval())
    server.next = { code: 'E104', text: 'Der Empfänger ist unbekannt.' }
    expect(await sent(p, id!)).toMatchObject({ state: 'refused' })
    server.next = 'silence'
    expect(await sent(p, id!)).toMatchObject({ state: 'sending' })
    await expect(wages(p)).rejects.toThrow('noch ungeklärt')
    await expect(p.call('cancelAudit', { procedure: 'auditWages' })).rejects.toThrow('noch ungeklärt')
    await p.call('settleSvSending', { id: (await p.last()).id, arrived: false })
    expect(await sent(p, id!)).toMatchObject({ state: 'accepted' })
    expect(last().name).toBe('EEBE0000001')
  })

  test('jeder Mandant der Kanzlei zählt für sich', async () => {
    setSetting(w.db, 'firm', { name: 'Kanzlei Sommer', street: 'Marktplatz 3', zip: '70173', city: 'Stuttgart' })
    const [a, b] = [make(w, '12345671', '11111110'), make(w, '87654322', '11111110')]
    for (const p of [a, b]) p.lock('2026-02')
    await a.certify()
    await ready(w, a.clientId)
    for (const p of [a, b]) {
      await p.release()
      await sent(p, (await wages(p))[0]!)
      expect(last().name).toBe('EEBE0000001')
    }
    // The answer names our file, whoever fetches it.
    expect(await say(a, [], '11111110')).toMatchObject({ added: 0, others: 1, unread: 0 })
    expect([(await list(a))[0]!.result, (await list(b))[0]!.result]).toEqual([null, 'accepted'])
    await told(a, 'E95', 1, '87654322', '11111110')
    await wages(b)
    await expect(wages(a)).rejects.toThrow('vollständige Sendung')
  })
})

describe('Buchführung', () => {
  /** Two years with a booking each. */
  const books = async () => {
    const p = await payroll()
    addFiscalYear(w.db, p.clientId, '2025-01-01')
    const [from, to] = w.db.all<{ id: number }>('SELECT id FROM fiscalYears WHERE clientId = ? ORDER BY start', [p.clientId]).map((y) => y.id) as [number, number]
    await w.call('ledger.post', { clientId: p.clientId, entries: [{ date: '2025-01-02', account: '1200', contra: '0800', amount: 100_00, side: 'S', text: 'Einlage' }] })
    return { p, from, to, write: () => p.call<number[]>('writeAuditBooks', { from, to }) }
  }

  test('eine Datei je Jahr, alle eine Sendung, in ihrer Reihenfolge', async () => {
    const { p, write } = await books()
    const [first, second] = await write()
    expect((await list(p)).map((f) => [f.number, f.part])).toEqual([[2, 'Teil 2 von 2'], [1, 'Teil 1 von 2']])
    await expect(sent(p, second!)).rejects.toThrow('zuerst die Datei davor senden')
    server.next = 'silence'
    await sent(p, first!)
    await expect(sent(p, second!)).rejects.toThrow('noch ungeklärt')
    await p.call('settleSvSending', { id: (await p.last()).id, arrived: true })
    await expect(write()).rejects.toThrow('erst zum Teil')
    await sent(p, second!)
    expect(server.received.map((r) => [r.name, r.code, control(r.text).kennzseko])).toEqual([['EEBF0000001', 'EBF', 'N'], ['EEBF0000002', 'EBF', 'J']])
    // Both name the whole period (Anlage 5, section 4.1).
    expect(new Set(server.received.map((r) => `${control(r.text).zrvon} ${control(r.text).zrbis}`)).size).toBe(1)
    await expect(write()).rejects.toThrow('vollständige Sendung')
  })

  test('ein Teil ist abgewiesen: erst stornieren, dann von vorn', async () => {
    const { p, write } = await books()
    const [first, second] = await write()
    await sent(p, first!)
    await say(p, ['DAFE202'])
    await expect(sent(p, second!)).rejects.toThrow('zuerst stornieren')
    await sent(p, await p.call<number>('cancelAudit', { procedure: 'auditBooks' }))
    expect((await list(p)).map((f) => f.number)).toEqual([2, 1])
    await write()
    expect((await list(p)).map((f) => f.number)).toEqual([4, 3, 2, 1])
  })

  test('nur mit dem Recht an der Buchführung: schreiben, sehen, herunterladen, senden', async () => {
    const { p, from, to, write } = await books()
    const [id] = await write()
    const petra = await user(w, { email: 'petra@a.example', kind: 'client', role: 'client', clients: [{ clientId: p.clientId, perms: { lohn: 'commit' } }] })
    const call = (name: string, input: object) => petra.call(`payroll.${name}`, { clientId: p.clientId, ...input })
    expect((await call('audit', {})).written).toEqual([])
    for (const [name, input] of [['writeAuditBooks', { from, to }], ['cancelAudit', { procedure: 'auditBooks' }], ['sendSvFile', { id }], ['sentSvElsewhere', { id }]] as const) await expect(call(name, input)).rejects.toThrow('fehlt Ihnen das Recht')
    for (const path of ['', '/encrypted']) expect((await petra.fetch(`payroll/${p.clientId}/sv-file/${id}${path}`)).status).toBe(403)
    expect((await w.fetch(`payroll/${p.clientId}/sv-file/${id}`)).status).toBe(200)
    expect(server.received).toEqual([])
  })
})
