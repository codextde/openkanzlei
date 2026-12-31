import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createServer } from 'node:net'
import { networkInterfaces } from 'node:os'
import { today } from '../../src/core/dates.ts'
import { seal } from '../../src/server/secrets.ts'
import { collect } from '../../src/server/modules/documents/imap.ts'
import { fetchMail } from '../../src/server/modules/documents/mailbox.ts'
import { parseMail } from '../../src/server/modules/documents/mime.ts'
import { mailServer } from '../../src/server/modules/system/outside.ts'
import { testClient, type World, world } from '../helpers.ts'
import { imapServer } from './fakeImap.ts'
import { send } from './paper.ts'

const receipt = `Quittung Nr. 77 über 12,00 €`
const mail = (subject: string, attachment = true) =>
  [
    'From: =?UTF-8?Q?B=C3=BCrobedarf?= <rechnung@lieferant.example>', 'To: belege@kanzlei.example', `Subject: ${subject}`, 'Date: Tue, 01 Dec 2026 08:15:00 +0100', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="abc"', '',
    '--abc', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', 'Anbei die Rechnung f=C3=BCr Dezember.',
    ...(attachment ? ['--abc', "Content-Type: application/octet-stream; name*=UTF-8''Rechnung%20Dezember.csv", 'Content-Transfer-Encoding: base64', "Content-Disposition: attachment; filename*=UTF-8''Rechnung%20Dezember.csv", '', Buffer.from(`${receipt} ${subject}`).toString('base64')] : []),
    '--abc--', '',
  ].join('\r\n')

/** Speaks as much IMAP as a mailbox has to. */
class FakeMailbox {
  mails = new Map([[4, mail('Dezember')], [7, mail('=?UTF-8?B?R3LDvMOfZQ==?=', false)], [9, mail('Januar')]])
  seen = new Set<number>()
  log: string[] = []
  server = imapServer((tag, command) => this.answer(tag, command))
  answer(tag: string, command: string): (string | Buffer)[] {
    this.log.push(command)
    const id = Number(/UID \w+ (\d+)/.exec(command)?.[1])
    if (command.startsWith('LOGIN')) return [command === 'LOGIN "belege" "ge\\"heim ü"' ? `${tag} OK\r\n` : `${tag} NO falsch\r\n`]
    if (command.startsWith('SELECT')) return [command.includes('INBOX') ? `* 3 EXISTS\r\n${tag} OK\r\n` : `${tag} NO gibt es nicht\r\n`]
    if (command === 'UID SEARCH UNSEEN') return [`* SEARCH ${[...this.mails.keys()].filter((k) => !this.seen.has(k)).join(' ')}\r\n${tag} OK\r\n`]
    if (command.includes('RFC822.SIZE')) return [`* 1 FETCH (UID ${id} RFC822.SIZE ${this.mails.get(id)!.length})\r\n${tag} OK\r\n`]
    if (command.includes('BODY.PEEK[]')) {
      const bytes = Buffer.from(this.mails.get(id)!, 'utf8')
      return [`* 1 FETCH (UID ${id} BODY[] {${bytes.length}}\r\n`, bytes.subarray(0, 50), bytes.subarray(50), `)\r\n${tag} OK\r\n`]
    }
    if (command.includes('STORE')) this.seen.add(id)
    return [`${tag} OK\r\n`]
  }
}

const box = new FakeMailbox()
let w: World
let port = 0
beforeAll(async () => {
  w = await world()
  await new Promise<void>((resolve) => box.server.listen(0, '127.0.0.1', resolve))
  port = (box.server.address() as { port: number }).port
})
afterAll(() => void box.server.close())
const account = () => ({ host: '127.0.0.1', port, user: 'belege', password: 'ge"heim ü', folder: 'INBOX', plain: true })

test('mail with umlauts and attachments is taken apart', () => {
  const m = parseMail(new TextEncoder().encode(mail('=?UTF-8?Q?Rechnung_f=C3=BCr_M=C3=A4rz?=')))
  expect(m.subject).toBe('Rechnung für März')
  expect(m.from).toContain('rechnung@lieferant.example')
  expect(m.text).toContain('Rechnung für Dezember.')
  expect(m.attachments.map((a) => a.name)).toEqual(['Rechnung Dezember.csv'])
})

test('unread mail with attachments lands in the inbox and is marked as read', async () => {
  const c = testClient(w.db)
  const { plain: _, password, ...rest } = account()
  w.db.insert('documentMailboxes', { clientId: c.id, ...rest, password: seal(w.db, password) })
  const row = () => w.db.one<any>('SELECT * FROM documentMailboxes WHERE clientId = ?', [c.id])
  expect(await fetchMail(w.db, row(), true)).toBe(2)
  expect([...box.seen]).toEqual([4, 7, 9])
  const docs = w.db.all<any>('SELECT name, source, data FROM documents WHERE clientId = ?', [c.id])
  expect(docs.map((d) => [d.name, d.source, JSON.parse(d.data).mail.subject])).toEqual([['Rechnung Dezember.csv', 'mail', 'Dezember'], ['Rechnung Dezember.csv', 'mail', 'Januar']])
  expect(await fetchMail(w.db, row(), true)).toBe(0)
  expect(row()).toMatchObject({ imported: 2, lastError: null })
  // The password never leaves the server.
  expect(await w.call('documents.mailbox', { clientId: c.id })).not.toHaveProperty('password')
})

test('a sender of any length holds nothing up, and a name in quotes is no address', async () => {
  const c = testClient(w.db, { email: 'chef@kunde.example' })
  const { plain: _, password, ...rest } = account()
  w.db.insert('documentMailboxes', { clientId: c.id, ...rest, password: seal(w.db, password) })
  const from = (sender: string) => mail('Ohne Anhang', false).replace(/From: .*/, () => `From: ${sender}`)
  box.mails = new Map([[21, from('a'.repeat(200_000))], [22, from('"chef@kunde.example" <fremd@werbung.example>')], [23, from('"Chef, Kunde" <Chef@kunde.example>')]])
  const start = process.cpuUsage()
  expect(await fetchMail(w.db, w.db.one<any>('SELECT * FROM documentMailboxes WHERE clientId = ?', [c.id]), true)).toBe(1)
  expect(process.cpuUsage(start).user).toBeLessThan(2_000_000)
})

test('wrong password, folder and server are told apart', async () => {
  await expect(collect({ ...account(), password: 'falsch' }, () => {})).rejects.toThrow('Name oder Passwort')
  await expect(collect({ ...account(), folder: 'Ablage' }, () => {})).rejects.toThrow('Den Ordner „Ablage“ gibt es')
  await expect(collect({ ...account(), port: 1 }, () => {})).rejects.toThrow('nicht verschlüsselt erreichbar')
})

test('a saved .eml file does the same by hand', async () => {
  const c = testClient(w.db)
  const { body } = await send(w, c.id, [{ name: 'post.eml', bytes: new TextEncoder().encode(mail('Dezember')) }])
  expect(body.taken.map((t) => t.name)).toEqual(['Rechnung Dezember.csv'])
})

test('the mail server is never this machine or a neighbour on the cable; one in the own network is fine', async () => {
  const at = (...addresses: string[]) => mailServer('imap.firma.example', async () => addresses.map((address) => ({ address })))
  for (const address of ['127.0.0.1', '127.8.8.8', '0.0.0.0', '::1', '::', '::ffff:127.0.0.1', '::ffff:7f00:1', '169.254.169.254', 'fe80::1']) await expect(at(address)).rejects.toThrow('auf diesem Rechner')
  // One bad address among good ones is enough.
  await expect(at('192.168.1.20', '127.0.0.1')).rejects.toThrow('auf diesem Rechner')
  for (const own of Object.values(networkInterfaces()).flatMap((list) => list!.map((n) => n.address.split('%')[0]!))) await expect(at(own)).rejects.toThrow('auf diesem Rechner')
  expect(await at('192.0.2.20')).toBe('192.0.2.20')
  expect(await at('10.99.99.99')).toBe('10.99.99.99')
  // Not every machine gets out over IPv6.
  expect(await at('2001:db8::25', '192.0.2.20')).toBe('192.0.2.20')
  const c = testClient(w.db)
  for (const host of ['localhost', '127.0.0.1', '127.1', '169.254.169.254']) {
    await expect(w.call('documents.saveMailbox', { clientId: c.id, host, port, user: 'belege', password: 'x' })).rejects.toThrow('auf diesem Rechner')
    await expect(w.call('practice.saveOwnMailbox', { host, port, user: 'belege', password: 'x', since: today() })).rejects.toThrow('auf diesem Rechner')
  }
})

test('the name of a folder carries no second command', async () => {
  const c = testClient(w.db)
  for (const folder of ['INBOX\r\na9 DELETE INBOX', 'INBOX\n', 'IN\0BOX']) {
    await expect(w.call('documents.saveMailbox', { clientId: c.id, host: 'imap.firma.example', user: 'belege', password: 'x', folder: `${folder}x`, active: false })).rejects.toThrow()
    await expect(w.call('practice.saveOwnMailbox', { host: 'imap.firma.example', user: 'belege', password: 'x', since: today(), sentFolder: `${folder}x`, active: false })).rejects.toThrow()
    await expect(collect({ ...account(), folder }, () => {})).rejects.toThrow('gibt es')
  }
})

/** A server that keeps to no rule: `talk` writes whatever it wants. */
async function rude(talk: (write: (text: string | Buffer) => void) => void) {
  const server = createServer((socket) => {
    socket.on('error', () => {})
    talk((text) => socket.writable && socket.write(text))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { box: { ...account(), port: (server.address() as { port: number }).port }, close: () => server.close() }
}
test('a server that never comes to an end is left after a fixed time, whatever it says meanwhile', async () => {
  let clock: ReturnType<typeof setInterval> | undefined
  const { box: slow, close } = await rude((write) => (write('* OK\r\n'), (clock = setInterval(() => write('* noch nicht\r\n'), 20))))
  const start = Date.now()
  await expect(collect({ ...slow, seconds: 0.4 }, () => {})).rejects.toThrow('abgebrochen')
  expect(Date.now() - start).toBeLessThan(5_000)
  clearInterval(clock)
  close()
})
test('news between the lines are no refusal', async () => {
  const { box: chatty, close } = await rude((write) => {
    write('* OK\r\n')
    // One answer to each part of the sign-in, each with news in front.
    for (const line of ['* CAPABILITY IMAP4rev1\r\n+ weiter', '* 0 RECENT\r\n+ weiter', '* CAPABILITY IDLE\r\na1 OK', '* FLAGS ()\r\na2 OK', '* SEARCH\r\na3 OK', 'a4 OK']) write(`${line}\r\n`)
  })
  expect(await collect(chatty, () => {})).toBe(0)
  close()
})
test('an answer larger than any mail is not waited for', async () => {
  for (const flood of ['* 1 FETCH (BODY[] {99999999999}\r\n', `* ${'x'.repeat(80_000_000)}`, '*\r\n'.repeat(1_000_000)]) {
    const { box: huge, close } = await rude((write) => (write('* OK\r\n'), write(flood)))
    const start = Date.now()
    await expect(collect(huge, () => {})).rejects.toThrow('abgebrochen')
    expect(Date.now() - start).toBeLessThan(5_000)
    close()
  }
})
