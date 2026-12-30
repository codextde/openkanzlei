import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createServer, type Server } from 'node:net'
import { seal } from '../../src/server/secrets.ts'
import { collect } from '../../src/server/modules/documents/imap.ts'
import { fetchMail } from '../../src/server/modules/documents/mailbox.ts'
import { parseMail } from '../../src/server/modules/documents/mime.ts'
import { testClient, type World, world } from '../helpers.ts'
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
  server: Server = createServer((socket) => {
    let data = Buffer.alloc(0)
    let line = ''
    let need = 0
    socket.on('error', () => {})
    socket.write('* OK bereit\r\n')
    socket.on('data', (chunk: Buffer) => {
      data = Buffer.concat([data, chunk])
      for (;;) {
        if (need > 0) {
          if (data.length < need) return
          line += JSON.stringify(data.subarray(0, need).toString('utf8'))
          data = data.subarray(need)
          need = 0
        }
        const end = data.indexOf('\r\n')
        if (end < 0) return
        line += data.subarray(0, end).toString('utf8')
        data = data.subarray(end + 2)
        const literal = /\{(\d+)\}$/.exec(line)
        if (literal) {
          line = line.slice(0, literal.index)
          need = Number(literal[1])
          socket.write('+ weiter\r\n')
          continue
        }
        const [tag, ...rest] = line.split(' ')
        line = ''
        for (const part of this.answer(tag!, rest.join(' '))) socket.write(part)
      }
    })
  })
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
