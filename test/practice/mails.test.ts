import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { AddressInfo } from 'node:net'
import { strFromU8, unzipSync } from 'fflate'
import { addDays, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { mimeMessage } from '../../src/server/mail.ts'
import { mailHead } from '../../src/server/modules/documents/mime.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { keepSent, readOwnBox, readOwnBoxes } from '../../src/server/modules/practice/mails.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { seal } from '../../src/server/secrets.ts'
import { type Actor, person } from '../admin/actors.ts'
import { imapServer } from '../documents/fakeImap.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
const at = (days: number) => new Date(Date.parse(`${addDays(today(), days)}T10:00:00Z`)).toUTCString()
interface Letter { from: string; to: string; subject: string; days?: number; id?: string; more?: string[]; text?: string }
const letter = (m: Letter) => [`From: ${m.from}`, `To: ${m.to}`, `Subject: ${m.subject}`, `Date: ${at(m.days ?? -1)}`, `Message-ID: <${m.id ?? `${m.subject.replace(/\W/g, '')}@test`}>`, ...(m.more ?? []), 'Content-Type: text/plain; charset=utf-8', '', m.text ?? `Text zu ${m.subject}`, ''].join('\r\n')

/** A mailbox with INBOX and a folder for sent mail, marked as RFC 6154 says. */
class FakeBox {
  folders: Record<string, { validity: number; mails: Map<number, string> }> = { INBOX: { validity: 7, mails: new Map() }, 'Gesendete Objekte': { validity: 9, mails: new Map() } }
  open = ''
  log: string[] = []
  server = imapServer((tag, command) => this.answer(tag, command))
  put(folder: string, id: number, m: Letter) {
    this.folders[folder]!.mails.set(id, letter(m))
  }
  answer(tag: string, command: string): (string | Buffer)[] {
    this.log.push(command)
    const ok = `${tag} OK\r\n`
    if (command.startsWith('LOGIN')) return [command.endsWith('"geheim"') ? ok : `${tag} NO\r\n`]
    if (command.startsWith('LIST')) return [`* LIST (\\HasNoChildren) "/" INBOX\r\n* LIST (\\HasNoChildren \\Sent) "/" "Gesendete Objekte"\r\n${ok}`]
    const folder = /^EXAMINE "(.+)"$/.exec(command)?.[1]
    if (folder) {
      this.open = folder
      return [this.folders[folder] ? `* 3 EXISTS\r\n* OK [UIDVALIDITY ${this.folders[folder].validity}] gilt\r\n${tag} OK [READ-ONLY]\r\n` : `${tag} NO\r\n`]
    }
    const { mails } = this.folders[this.open] ?? { mails: new Map<number, string>() }
    const from = Number(/^UID SEARCH UID (\d+):\*/.exec(command)?.[1])
    // The newest is always among them (RFC 3501, 6.4.8).
    if (from) return [`* SEARCH ${[...mails.keys()].filter((id, n, all) => id >= from || n === all.length - 1).join(' ')}\r\n${ok}`]
    const ids = /^UID FETCH ([\d,]+)/.exec(command)?.[1]!.split(',').map(Number) ?? []
    return [...ids.flatMap((id) => {
      const mail = mails.get(id)!
      const bytes = Buffer.from(command.includes('HEADER') ? `${mail.split('\r\n\r\n')[0]}\r\n\r\n` : mail, 'utf8')
      return [`* 1 FETCH (UID ${id} RFC822.SIZE ${mail.length} BODY[] {${bytes.length}}\r\n`, bytes, ')\r\n']
    }), ok]
  }
  whole = () => this.log.filter((l) => l.includes('BODY.PEEK[]')).map((l) => `${/\d+/.exec(l)![0]}`)
}

let w: World
let anna: Actor
let ben: Actor
let a: Client
let b: Client
const box = new FakeBox()
const row = () => w.db.one<any>('SELECT * FROM userMailboxes WHERE userId = ?', [anna.id])
const read = () => readOwnBox(w.db, row(), true)
const history = async (who: { call: World['call'] }, clientId = a.id) => (await who.call('practice.clientHistory', { clientId })).filter((r: { source: string }) => r.source === 'mail')
const titles = async (who: { call: World['call'] }, clientId = a.id) => (await history(who, clientId)).map((r: { title: string; detail: string }) => `${r.detail.split(':')[0]} ${r.title}`)

beforeAll(async () => {
  w = await world()
  await new Promise<void>((resolve) => box.server.listen(0, '127.0.0.1', resolve))
  a = testClient(w.db, { name: 'Alpha GmbH', email: 'Info@alpha.example' })
  b = testClient(w.db, { name: 'Beta GmbH', email: 'post@beta.example' })
  w.db.insert('clientContacts', { clientId: a.id, role: 'contact', name: 'Eva Alt', email: 'eva@alpha.example', createdAt: new Date().toISOString() })
  setSetting(w.db, 'firm', { name: 'Testkanzlei', email: 'kanzlei@test.example' })
  const staff = (email: string, clients: Client[]) => person(w, { kind: 'staff', role: 'staff', email, clients: clients.map((c) => ({ clientId: c.id, perms: {} })), perms: { kanzlei: 'write', belege: 'read' } })
  anna = await staff('anna@test.example', [a])
  ben = await staff('ben@test.example', [a, b])
  w.db.insert('userMailboxes', { userId: anna.id, host: '127.0.0.1', port: (box.server.address() as AddressInfo).port, user: 'anna@test.example', password: seal(w.db, 'geheim'), since: addDays(today(), -30) })
})
afterAll(() => void box.server.close())

test('the head of a mail tells who wrote to whom', () => {
  const head = mailHead(new TextEncoder().encode(letter({ from: '"eva@falsch.example, Eva" <Eva@Alpha.example>', to: 'anna@test.example, "Kanzlei" <kanzlei@test.example>', subject: '=?UTF-8?Q?R=C3=BCckfrage?=', id: 'x1@alpha', more: ['Cc: post@beta.example', 'Sensitivity: Private'] })))
  expect(head).toMatchObject({ senders: ['eva@alpha.example'], receivers: ['anna@test.example', 'kanzlei@test.example', 'post@beta.example'], subject: 'Rückfrage', id: 'x1@alpha', personal: true, day: addDays(today(), -1) })
})

/** Seconds of the processor, because the machine may be busy with other tests. */
async function seconds(run: () => unknown): Promise<number> {
  const before = process.cpuUsage()
  await run()
  const { user, system } = process.cpuUsage(before)
  return (user + system) / 1e6
}
test('a mail made to keep the program busy costs next to nothing', async () => {
  const heads = ['a'.repeat(200_000), `${'\\"'.repeat(100_000)}\\`, `${'\\"'.repeat(100_000)}\\\rx`, 'a@'.repeat(100_000), '"'.repeat(199_999), '<'.repeat(200_000)]
  for (const text of heads) for (const field of ['To', 'From', 'Subject', 'Message-ID']) expect(await seconds(() => mailHead(new TextEncoder().encode(`${field}: ${text}\r\n\r\n`)))).toBeLessThan(0.2)
  // An open quote ends the search, what stands before it counts.
  expect(mailHead(new TextEncoder().encode('To: a@b.example, "x\\"y@z.example" <q@r.example>; "offen c@d.example\r\n\r\n')).receivers).toEqual(['a@b.example', 'q@r.example'])
  // A head has room for thousands of receivers, not for more.
  expect(mailHead(new TextEncoder().encode(`X: ${'x '.repeat(200_000)}\r\nTo: a@b.example\r\n\r\n`)).receivers).toEqual([])
  const c = testClient(w.db, { name: 'Gamma GmbH', email: 'gamma@gamma.example' })
  const paper = (from: string) => saveDocument(w.db, { clientId: c.id, name: 'r.pdf', mime: 'application/pdf', bytes: new TextEncoder().encode('%PDF-1.4'), kind: 'invoice_in', source: 'mail', data: { mail: { from, subject: 'Rechnung', date: '2026-12-30T10:00:00.000Z' } } })
  paper('a'.repeat(200_000))
  paper('"Gamma, Buchhaltung" <Gamma@gamma.example>')
  expect(await seconds(async () => expect(await titles(w, c.id)).toEqual(['Eingang Rechnung']))).toBeLessThan(1)
})

test('mail with a client or contact appears with direction, everything else is never fetched', async () => {
  box.put('INBOX', 3, { from: 'Eva Alt <eva@alpha.example>', to: 'anna@test.example', subject: 'Frage zur Rechnung' })
  box.put('INBOX', 4, { from: 'Mama <mama@familie.example>', to: 'anna@test.example', subject: 'Sonntag' })
  box.put('INBOX', 5, { from: 'eva@alpha.example', to: 'anna@test.example', subject: 'Feier', more: ['Sensitivity: Personal'] })
  // Anna may not see Beta.
  box.put('INBOX', 6, { from: 'post@beta.example', to: 'anna@test.example', subject: 'Geheim' })
  // From a colleague, a copy to the client: it went out.
  box.put('INBOX', 8, { from: 'ben@test.example', to: 'info@alpha.example, anna@test.example', subject: 'Abschluss fertig', days: -3 })
  box.put('Gesendete Objekte', 2, { from: 'anna@test.example', to: 'info@alpha.example', subject: 'Antwort', days: -2 })
  expect(await read()).toBe(3)
  expect(await titles(anna)).toEqual(['Eingang Frage zur Rechnung', 'Ausgang Antwort', 'Ausgang Abschluss fertig'])
  expect(box.whole()).toEqual(['3', '8', '2'])
  // Nothing in the mailbox is changed.
  expect(box.log.some((l) => /STORE|SELECT/.test(l))).toBe(false)
  expect(row()).toMatchObject({ inboxLast: 8, sentLast: 2, found: 3, lastError: null })
})

test('the next run goes on where it stopped; new numbers in the mailbox bring nothing twice', async () => {
  box.log = []
  expect(await read()).toBe(0)
  expect(box.whole()).toEqual([])
  box.folders.INBOX!.validity = 8
  expect(await read()).toBe(0)
  expect(await titles(anna)).toHaveLength(3)
})

test('the mail is stored with the client, for the firm only', async () => {
  const [first] = await history(anna)
  const mail = await ben.call('practice.mail', { id: first.id })
  expect(mail).toMatchObject({ subject: 'Frage zur Rechnung', text: 'Text zu Frage zur Rechnung', mine: false, private: false, partner: 'Eva Alt <eva@alpha.example>' })
  const doc = w.db.one<any>("SELECT * FROM documents WHERE title = 'Frage zur Rechnung'")
  expect(mail.document).toBe(`/m/${a.id}/belege/${doc.id}`)
  expect([doc.clientId, doc.internal, doc.status, doc.folder, JSON.parse(doc.data).confidential]).toEqual([a.id, 1, 'filed', 'E-Mails', true])
  const eva = await person(w, { kind: 'client', email: 'eva2@alpha.example', clients: [{ clientId: a.id, perms: { belege: 'read' } }] })
  await expect(eva.call('practice.clientHistory', { clientId: a.id })).rejects.toThrow()
  await expect(eva.call('practice.mail', { id: first.id })).rejects.toThrow()
})

test('somebody shut out of the office matters of this client finds nothing in the search over all clients either', async () => {
  const dana = await person(w, { kind: 'staff', role: 'staff', email: 'dana@test.example', clients: [{ clientId: a.id, perms: { kanzlei: 'none', belege: 'read' } }], perms: { kanzlei: 'write', belege: 'read' } })
  await expect(history(dana)).rejects.toThrow('fehlt das Recht')
  const found = async (who: { call: World['call'] }) => (await who.call('documents.searchAll', { search: 'Rechnung' })).rows.filter((r: { clientId: number }) => r.clientId === a.id).length
  expect([await found(ben), await found(dana)]).toEqual([1, 0])
  const id = w.db.value<number>("SELECT id FROM documents WHERE title = 'Frage zur Rechnung'")!
  await expect(dana.call('documents.get', { clientId: a.id, id })).rejects.toThrow('gibt es nicht')
})

test('only the owner of the mailbox can hide a mail, and then nobody else sees it', async () => {
  const id = (await history(anna)).find((r: { title: string }) => r.title === 'Antwort').id
  const documents = async () => (await ben.call('documents.searchAll', { search: 'Antwort' })).rows.length
  expect(await documents()).toBe(1)
  await expect(ben.call('practice.hideMail', { id, private: true })).rejects.toThrow('eigenen Postfach')
  await anna.call('practice.hideMail', { id, private: true })
  expect(await titles(ben)).not.toContain('Ausgang Antwort')
  expect(await titles(w)).not.toContain('Ausgang Antwort')
  expect((await history(anna)).find((r: { title: string }) => r.title === 'Antwort')).toMatchObject({ private: true })
  await expect(ben.call('practice.mail', { id })).rejects.toThrow('gibt es nicht')
  expect(await documents()).toBe(0)
  await anna.call('practice.hideMail', { id, private: false })
  expect(await titles(ben)).toContain('Ausgang Antwort')
})

test('an address in the files of two clients: seen only by who may see where it is filed', async () => {
  w.db.insert('clientContacts', { clientId: a.id, role: 'contact', name: 'Bea', email: 'bea@holding.example', createdAt: new Date().toISOString() })
  w.db.insert('clientContacts', { clientId: b.id, role: 'contact', name: 'Bea', email: 'bea@holding.example', createdAt: new Date().toISOString() })
  const onlyB = await person(w, { kind: 'staff', role: 'staff', email: 'cem@test.example', clients: [{ clientId: b.id, perms: {} }], perms: { kanzlei: 'write' } })
  w.db.insert('userMailboxes', { ...row(), userId: ben.id, user: 'ben@test.example', skip: 'info@alpha.example', inboxLast: 0, sentLast: 0 })
  box.put('INBOX', 10, { from: 'bea@holding.example', to: 'ben@test.example', subject: 'Beide Firmen' })
  await readOwnBox(w.db, w.db.one<any>('SELECT * FROM userMailboxes WHERE userId = ?', [ben.id]), true)
  expect(await titles(ben, b.id)).toEqual(['Eingang Beide Firmen', 'Eingang Geheim'])
  // Filed at the first of them.
  expect(await titles(onlyB, b.id)).toEqual(['Eingang Geheim'])
  expect(await titles(anna)).toContain('Eingang Beide Firmen')
  await expect(anna.call('practice.clientHistory', { clientId: b.id })).rejects.toThrow('fehlt das Recht')
  const other = (await history(ben, b.id))[1].id
  await expect(anna.call('practice.mail', { id: other })).rejects.toThrow('gibt es nicht')
})

test('the same mail in two mailboxes: nobody can hide what a colleague has filed, and nobody hides a mail others got too', async () => {
  const both = { from: 'bea@holding.example', to: 'anna@test.example, ben@test.example', subject: 'Verkauf der Anteile', days: 0 }
  const readBen = () => readOwnBox(w.db, w.db.one<any>('SELECT * FROM userMailboxes WHERE userId = ?', [ben.id]), true)
  box.put('INBOX', 12, both)
  await read()
  const lineOf = async (who: Actor, clientId: number) => (await history(who, clientId)).find((r: { title: string }) => r.title === both.subject)
  const [hers, hisBefore] = [await lineOf(anna, a.id), await lineOf(ben, b.id)]
  expect(hisBefore).toBeUndefined()
  await readBen()
  const his = await lineOf(ben, b.id)
  // His line leads to the mail Anna has filed.
  expect(await ben.call('practice.mail', { id: his.id })).toMatchObject({ mine: false })
  await expect(ben.call('practice.hideMail', { id: his.id, private: true })).rejects.toThrow('eigenen Postfach')
  await expect(anna.call('practice.hideMail', { id: hers.id, private: true })).rejects.toThrow('auch jemand anders bekommen')
  expect(await anna.call('practice.mail', { id: hers.id })).toMatchObject({ mine: false, private: false })
  for (const who of [anna, w]) expect(await titles(who)).toContain(`Eingang ${both.subject}`)
  // Hidden before his mailbox was read: it stays hidden, and his copy does not bring it back.
  box.put('INBOX', 13, { ...both, subject: 'Vertraulich' })
  await read()
  const { id } = (await history(anna)).find((r: { title: string }) => r.title === 'Vertraulich')
  await anna.call('practice.hideMail', { id, private: true })
  await readBen()
  expect([await titles(ben), await titles(ben, b.id)].flat().filter((t) => t.includes('Vertraulich'))).toEqual([])
})

test('the data export of the head of the firm says nothing about a mail that only its owner sees', async () => {
  const names = async (who: { fetch: World['fetch'] }) => {
    const files = unzipSync(new Uint8Array(await (await who.fetch(`system/export/${a.id}`)).arrayBuffer()))
    return Object.entries(files).filter(([, bytes]) => strFromU8(bytes).includes('Vertraulich')).map(([name]) => name).sort()
  }
  expect(await names(w)).toEqual([])
  const id = w.db.value<number>("SELECT id FROM clientMails WHERE subject = 'Vertraulich'")!
  await anna.call('practice.hideMail', { id, private: false })
  expect(await names(w)).toEqual(expect.arrayContaining(['daten/clientMails.csv', 'einlesen/clientMails.jsonl']))
  // Limited by hand in the archive: the line in the history goes with it.
  await w.call('documents.setLimit', { clientId: a.id, ids: [w.db.value('SELECT documentId FROM clientMails WHERE id = ?', [id])], people: [anna.id], groups: [] })
  expect(await names(w)).toEqual([])
})

test('switched off or left: nothing more is read; the password stays on the server', async () => {
  const shown = await anna.call('practice.ownMailbox')
  expect(shown).toMatchObject({ user: 'anna@test.example', active: true, found: 5 })
  expect(shown).not.toHaveProperty('password')
  // Another server never gets the stored password.
  await expect(anna.call('practice.saveOwnMailbox', { ...shown, host: 'imap.fremd.example' })).rejects.toThrow('Passwort')
  await anna.call('practice.saveOwnMailbox', { host: shown.host, port: shown.port, user: shown.user, since: shown.since, skip: ['EVA@alpha.example'], active: false })
  expect(row()).toMatchObject({ active: 0, skip: 'eva@alpha.example', inboxLast: 13 })
  box.put('INBOX', 14, { from: 'eva@alpha.example', to: 'anna@test.example', subject: 'Noch eine' })
  expect(await read()).toBe(0)
  w.db.run("UPDATE userMailboxes SET lastRun = 'vorher' WHERE userId = ?", [anna.id])
  await readOwnBoxes(w.db)
  expect(row().lastRun).toBe('vorher')
  await anna.call('practice.removeOwnMailbox')
  expect(await anna.call('practice.ownMailbox')).toBeNull()
  expect(await titles(anna)).toContain('Eingang Frage zur Rechnung')
})

test('the password goes with the account or the right, and everybody can take it back', async () => {
  const eve = await person(w, { kind: 'staff', role: 'staff', email: 'eve@test.example', clients: [{ clientId: a.id, perms: {} }], perms: { kanzlei: 'write' } })
  const connect = () => w.db.insert('userMailboxes', { userId: eve.id, host: '127.0.0.1', port: 1, user: 'eve@test.example', password: seal(w.db, 'geheim'), since: today(), active: 0 })
  const stored = () => w.db.value<number>('SELECT COUNT(*) FROM userMailboxes WHERE userId = ?', [eve.id])
  const rights = (perms: object) => w.db.update('users', eve.id, { perms: JSON.stringify(perms) })
  connect()
  await readOwnBoxes(w.db)
  expect(stored()).toBe(1)
  rights({ kanzlei: 'read' })
  expect(await eve.call('practice.ownMailbox')).toMatchObject({ user: 'eve@test.example' })
  await eve.call('practice.removeOwnMailbox')
  expect(stored()).toBe(0)
  connect()
  await readOwnBoxes(w.db)
  expect(stored()).toBe(0)
  expect(w.db.one("SELECT userId, action FROM auditLog WHERE entity = 'mailbox' ORDER BY id DESC")).toEqual({ userId: null, action: 'delete' })
  rights({ kanzlei: 'write' })
  connect()
  await w.call('system.saveUser', { id: eve.id, email: 'eve@test.example', name: 'Eve', kind: 'staff', role: 'staff', allClients: false, perms: { kanzlei: 'write' }, active: false })
  expect(stored()).toBe(0)
})

test('mail the program sends to the client stands there too, to others not', async () => {
  const message = (to: string, subject: string) => mimeMessage({ to, subject, text: 'Bitte schicken Sie uns die Kontoauszüge.' }, 'Testkanzlei <kanzlei@test.example>')
  keepSent(w.db, message('Info@alpha.example', 'Unterlagen fehlen'), { clientId: a.id, to: 'Info@alpha.example', userId: anna.id })
  keepSent(w.db, message('bank@bank.example', 'Für die Bank'), { clientId: a.id, to: 'bank@bank.example', userId: anna.id })
  const [first] = await history(ben)
  expect(first).toMatchObject({ title: 'Unterlagen fehlen', detail: 'Ausgang: Info@alpha.example, anna' })
  expect((await ben.call('practice.mail', { id: first.id })).text).toContain('Kontoauszüge')
  expect(await titles(ben)).not.toContain('Ausgang Für die Bank')
})
