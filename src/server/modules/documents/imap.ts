import { connect as connectTcp, type Socket } from 'node:net'
import { connect as connectTls } from 'node:tls'
import { AppError } from '../../module.ts'

export interface Mailbox {
  host: string
  port: number
  user: string
  password: string
  folder: string
  /** Only for tests: a server without encryption. */
  plain?: boolean
}
interface Reply {
  text: string
  literals: Buffer[]
}

/** The few commands of IMAP4rev1 (RFC 3501) it takes to collect new mail. */
class Connection {
  #socket: Socket
  #data = Buffer.alloc(0)
  #wake: (() => void) | null = null
  #failed: Error | null = null
  #tag = 0

  constructor(box: Mailbox) {
    const options = { host: box.host, port: box.port }
    this.#socket = box.plain ? connectTcp(options) : connectTls({ ...options, servername: box.host })
    this.#socket.setTimeout(30_000, () => this.#fail(new Error('timeout')))
    this.#socket.on('data', (chunk: Buffer) => {
      this.#data = Buffer.concat([this.#data, chunk])
      this.#wake?.()
    })
    this.#socket.on('error', (error) => this.#fail(error))
    this.#socket.on('close', () => this.#fail(new Error('closed')))
  }
  #fail(error: Error) {
    this.#failed ??= error
    this.#wake?.()
  }
  close() {
    this.#socket.destroy()
  }

  async #until(ready: () => boolean) {
    while (!ready()) {
      if (this.#failed) throw this.#failed
      await new Promise<void>((resolve) => (this.#wake = resolve))
      this.#wake = null
    }
  }
  /** One response; literals ({1234} and that many bytes) are cut out of the line. */
  async reply(): Promise<Reply> {
    let text = ''
    const literals: Buffer[] = []
    for (;;) {
      await this.#until(() => this.#data.includes('\r\n'))
      const end = this.#data.indexOf('\r\n')
      const line = this.#data.subarray(0, end).toString('latin1')
      this.#data = this.#data.subarray(end + 2)
      const size = /\{(\d+)\}$/.exec(line)
      text += line
      if (!size) return { text, literals }
      const length = Number(size[1])
      await this.#until(() => this.#data.length >= length)
      literals.push(Buffer.from(this.#data.subarray(0, length)))
      this.#data = this.#data.subarray(length)
    }
  }
  /** Texts among the parts travel as literals, so any character is allowed in them. */
  async command(name: string, ...literals: string[]): Promise<Reply[]> {
    const tag = `a${++this.#tag}`
    const replies: Reply[] = []
    let line = `${tag} ${name}`
    for (const literal of literals) {
      const bytes = Buffer.from(literal, 'utf8')
      this.#socket.write(`${line} {${bytes.length}}\r\n`)
      const go = await this.reply()
      if (!go.text.startsWith('+')) throw new Refused(go.text)
      this.#socket.write(bytes)
      line = ''
    }
    this.#socket.write(`${line}\r\n`)
    for (;;) {
      const reply = await this.reply()
      if (!reply.text.startsWith(`${tag} `)) {
        replies.push(reply)
        continue
      }
      if (/^\S+ OK/i.test(reply.text)) return replies
      throw new Refused(reply.text)
    }
  }
}
class Refused extends Error {}

const quote = (text: string) => `"${text.replace(/[\\"]/g, '\\$&')}"`
const largest = 60 * 1024 * 1024

/** Collects unread mail. `take` stores one message; only then it is marked as read. Null: too large to fetch. */
export async function collect(box: Mailbox, take: (mail: Uint8Array | null) => void, most = 100): Promise<number> {
  const connection = new Connection(box)
  let step = 'connect'
  try {
    await connection.reply()
    step = 'login'
    await connection.command('LOGIN', box.user, box.password)
    step = 'folder'
    await connection.command(`SELECT ${quote(box.folder)}`)
    step = 'fetch'
    const found = (await connection.command('UID SEARCH UNSEEN')).find((r) => /^\* SEARCH/i.test(r.text))
    const ids = (found?.text.match(/\d+/g) ?? []).slice(0, most)
    for (const id of ids) {
      const size = Number(/RFC822\.SIZE (\d+)/i.exec((await connection.command(`UID FETCH ${id} (RFC822.SIZE)`)).map((r) => r.text).join(' '))?.[1] ?? 0)
      if (size > largest) take(null)
      else {
        const mail = (await connection.command(`UID FETCH ${id} (BODY.PEEK[])`)).find((r) => r.literals.length > 0)?.literals[0]
        if (!mail) continue
        take(new Uint8Array(mail))
      }
      await connection.command(`UID STORE ${id} +FLAGS (\\Seen)`)
    }
    await connection.command('LOGOUT').catch(() => {})
    return ids.length
  } catch (error) {
    if (error instanceof AppError) throw error
    if (step === 'login' && error instanceof Refused) throw new AppError('Das Postfach nimmt Name oder Passwort nicht an.', 'password')
    if (step === 'folder' && error instanceof Refused) throw new AppError(`Den Ordner „${box.folder}“ gibt es im Postfach nicht.`, 'folder')
    if (step === 'connect') throw new AppError(`${box.host} ist auf Port ${box.port} nicht verschlüsselt erreichbar.`, 'host')
    throw new AppError('Die Verbindung zum Postfach ist abgebrochen.')
  } finally {
    connection.close()
  }
}
