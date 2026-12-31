import { connect as connectTcp, isIP, type Socket } from 'node:net'
import { connect as connectTls } from 'node:tls'
import { z } from 'zod'
import { AppError } from '../../module.ts'
import { mailServer } from '../system/outside.ts'
import { longestHead } from './mime.ts'

export interface Mailbox {
  host: string
  port: number
  user: string
  password: string
  folder: string
  /** Only for tests: a server without encryption. */
  plain?: boolean
  /** End of the whole visit, however much the server still says. */
  seconds?: number
}
export const zFolder = z.string().trim().max(200).regex(/^\P{Cc}*$/u, 'Bitte nur den Namen des Ordners eintragen')
interface Reply {
  text: string
  literals: Buffer[]
}

const largest = 60 * 1024 * 1024
/** One mail, or a long list of numbers, or the heads of a group. */
const mostAtOnce = largest + 10 * 1024 * 1024
/** Lines in one answer. The longest is the list of folders. */
const mostReplies = 50_000
/** The few commands of IMAP4rev1 (RFC 3501) it takes to collect new mail. */
class Connection {
  #socket: Socket
  #bytes = Buffer.alloc(65_536)
  /** What has come in and is not read yet. */
  #from = 0
  #to = 0
  /** What the server may still send until the end of this command. */
  #room = mostAtOnce
  #wake: (() => void) | null = null
  #failed: Error | null = null
  #late: ReturnType<typeof setTimeout>
  #tag = 0

  constructor(box: Mailbox, address: string) {
    const options = { host: address, port: box.port }
    this.#socket = box.plain ? connectTcp(options) : connectTls(isIP(box.host) ? options : { ...options, servername: box.host })
    this.#socket.setTimeout(30_000, () => this.#fail(new Error('timeout')))
    this.#late = setTimeout(() => this.#fail(new Error('too late')), (box.seconds ?? 300) * 1000)
    this.#socket.on('data', (chunk: Buffer) => this.#add(chunk))
    this.#socket.on('error', (error) => this.#fail(error))
    this.#socket.on('close', () => this.#fail(new Error('closed')))
  }
  #add(chunk: Buffer) {
    this.#room -= chunk.length
    if (this.#room < 0) return this.#fail(new Error('too much'))
    if (this.#to + chunk.length > this.#bytes.length) {
      const [length, target] = [this.#to - this.#from, this.#to - this.#from + chunk.length]
      const wider = target * 2 > this.#bytes.length ? Buffer.alloc(target * 2) : this.#bytes
      this.#bytes.copy(wider, 0, this.#from, this.#to)
      ;[this.#bytes, this.#from, this.#to] = [wider, 0, length]
    }
    chunk.copy(this.#bytes, this.#to)
    this.#to += chunk.length
    this.#wake?.()
  }
  #fail(error: Error) {
    this.#failed ??= error
    this.#socket.destroy()
    this.#wake?.()
  }
  close() {
    clearTimeout(this.#late)
    this.#socket.destroy()
  }

  async #until(ready: () => boolean) {
    while (!ready()) {
      if (this.#failed) throw this.#failed
      await new Promise<void>((resolve) => (this.#wake = resolve))
      this.#wake = null
    }
  }
  /** The next bytes, without the end of the line behind them when `line` is set. */
  #take(length: number, line = false): Buffer {
    const part = Buffer.from(this.#bytes.subarray(this.#from, this.#from + length))
    this.#from += length + (line ? 2 : 0)
    return part
  }
  /** One response; literals ({1234} and that many bytes) are cut out of the line. */
  async reply(): Promise<Reply> {
    let text = ''
    const literals: Buffer[] = []
    for (;;) {
      let [end, seen] = [-1, 0]
      await this.#until(() => {
        const unread = this.#bytes.subarray(this.#from, this.#to)
        end = unread.indexOf('\r\n', seen)
        // Every byte is looked at once, however small the packets are.
        seen = Math.max(0, unread.length - 1)
        return end >= 0
      })
      const line = this.#take(end, true).toString('latin1')
      const size = /\{(\d+)\}$/.exec(line)
      text += line
      if (!size) return { text, literals }
      const length = Number(size[1])
      if (length > largest) throw new Error('too much')
      await this.#until(() => this.#to - this.#from >= length)
      literals.push(this.#take(length))
    }
  }
  /** Texts among the parts travel as literals, so any character is allowed in them. */
  async command(name: string, ...literals: string[]): Promise<Reply[]> {
    const tag = `a${++this.#tag}`
    this.#room = mostAtOnce
    const replies: Reply[] = []
    // The server may tell news at any time, also before it is ready for a text (RFC 3501, 7).
    const until = async (start: string): Promise<string> => {
      for (;;) {
        const reply = await this.reply()
        if (reply.text.startsWith(start) || reply.text.startsWith(`${tag} `)) return reply.text
        if (replies.push(reply) > mostReplies) throw new Error('too much')
      }
    }
    let line = `${tag} ${name}`
    for (const literal of literals) {
      const bytes = Buffer.from(literal, 'utf8')
      this.#socket.write(`${line} {${bytes.length}}\r\n`)
      const go = await until('+')
      if (!go.startsWith('+')) throw new Refused(go)
      this.#socket.write(bytes)
      line = ''
    }
    this.#socket.write(`${line}\r\n`)
    const end = await until(`${tag} `)
    if (/^\S+ OK/i.test(end)) return replies
    throw new Refused(end)
  }
}
class Refused extends Error {}

const quote = (text: string) => `"${text.replace(/[\\"]/g, '\\$&')}"`

/** Signs in, works, signs off; what goes wrong is told apart for people. */
async function session<T>(box: Mailbox, work: (connection: Connection) => Promise<T>): Promise<T> {
  let connection: Connection | null = null
  let step = 'connect'
  try {
    // The address is checked and then used, so that the name cannot point elsewhere in between.
    connection = new Connection(box, box.plain ? box.host : await mailServer(box.host))
    await connection.reply()
    step = 'login'
    await connection.command('LOGIN', box.user, box.password)
    step = 'work'
    const result = await work(connection)
    await connection.command('LOGOUT').catch(() => {})
    return result
  } catch (error) {
    if (error instanceof AppError) throw error
    if (step === 'login' && error instanceof Refused) throw new AppError('Das Postfach nimmt Name oder Passwort nicht an.', 'password')
    if (step === 'connect') throw new AppError(`${box.host} ist auf Port ${box.port} nicht verschlüsselt erreichbar.`, 'host')
    throw new AppError('Die Verbindung zum Postfach ist abgebrochen.')
  } finally {
    connection?.close()
  }
}
/** EXAMINE opens a folder without the right to change anything in it. */
const enter = async (connection: Connection, how: 'SELECT' | 'EXAMINE', folder: string): Promise<Reply[]> => {
  const missing = () => new AppError(`Den Ordner „${folder}“ gibt es im Postfach nicht.`, 'folder')
  // A line break would end the command and begin the next.
  if (/[\r\n\0]/.test(folder)) throw missing()
  return connection.command(`${how} ${quote(folder)}`).catch((error) => {
    throw error instanceof Refused ? missing() : error
  })
}
const numbersIn = (replies: Reply[]): number[] => (replies.find((r) => /^\* SEARCH/i.test(r.text))?.text.match(/\d+/g) ?? []).map(Number)
const sizeIn = (text: string) => Number(/RFC822\.SIZE (\d+)/i.exec(text)?.[1] ?? 0)
const fetchWhole = async (connection: Connection, id: number): Promise<Buffer | undefined> => (await connection.command(`UID FETCH ${id} (BODY.PEEK[])`)).find((r) => r.literals.length > 0)?.literals[0]

/** Collects unread mail. `take` stores one message; only then it is marked as read. Null: too large to fetch. */
export const collect = (box: Mailbox, take: (mail: Uint8Array | null) => void, most = 100): Promise<number> =>
  session(box, async (connection) => {
    await enter(connection, 'SELECT', box.folder)
    const ids = numbersIn(await connection.command('UID SEARCH UNSEEN')).slice(0, most)
    for (const id of ids) {
      if (sizeIn((await connection.command(`UID FETCH ${id} (RFC822.SIZE)`)).map((r) => r.text).join(' ')) > largest) take(null)
      else {
        const mail = await fetchWhole(connection, id)
        if (!mail) continue
        take(new Uint8Array(mail))
      }
      await connection.command(`UID STORE ${id} +FLAGS (\\Seen)`)
    }
    return ids.length
  })

/** How far a folder was read. When its validity changes, its numbers begin anew (RFC 3501, 2.3.1.1). */
export interface Place {
  kind: 'inbox' | 'sent'
  /** Empty: the usual one. */
  folder: string
  validity: number
  last: number
}
export interface Follower {
  since: string
  /** Sees only the head of a mail. What it does not want is never fetched as a whole. */
  wants: (head: Uint8Array, kind: Place['kind']) => boolean
  /** Null: too large to fetch. */
  take: (mail: Uint8Array | null, head: Uint8Array, kind: Place['kind']) => void
  reached: (place: Place) => void
}
const bearable = 25 * 1024 * 1024
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const imapDay = (date: string) => `${Number(date.slice(8))}-${months[Number(date.slice(5, 7)) - 1]}-${date.slice(0, 4)}`

/** The folder marked as \Sent (RFC 6154), otherwise one with a usual name. */
async function sentFolder(connection: Connection): Promise<string | null> {
  const folders = (await connection.command('LIST "" "*"')).flatMap((r) => {
    const m = /^\* LIST \(([^)]*)\) (?:"(?:[^"\\]|\\.)*"|NIL) (.+)$/i.exec(r.text)
    return m ? [{ flags: m[1]!, name: r.literals[0]?.toString('utf8') ?? m[2]!.replace(/^"|"$/g, '').replace(/\\(.)/g, '$1') }] : []
  })
  return (folders.find((f) => /\\Sent\b/i.test(f.flags)) ?? folders.find((f) => /(^|[./])(sent( items| messages)?|gesendet(e (objekte|elemente))?)$/i.test(f.name)))?.name ?? null
}

/** Reads on from where it stopped and leaves no trace in the mailbox. False: there is no folder for sent mail. */
export const follow = (box: Mailbox, places: Place[], { since, wants, take, reached }: Follower, most = 2000): Promise<boolean> =>
  session(box, async (connection) => {
    let complete = true
    for (const place of places) {
      const folder = place.folder || (place.kind === 'inbox' ? 'INBOX' : await sentFolder(connection))
      if (!folder) {
        complete = false
        continue
      }
      const validity = Number(/UIDVALIDITY (\d+)/i.exec((await enter(connection, 'EXAMINE', folder)).map((r) => r.text).join(' '))?.[1] ?? 0)
      let last = validity === place.validity ? place.last : 0
      // "n:*" always names the newest mail, also when it is older than n.
      const ids = numbersIn(await connection.command(`UID SEARCH UID ${last + 1}:* SINCE ${imapDay(since)}`)).filter((id) => id > last).sort((a, b) => a - b).slice(0, most)
      for (let n = 0; n < ids.length; n += 50) {
        const part = ids.slice(n, n + 50)
        const heads = (await connection.command(`UID FETCH ${part.join(',')} (UID RFC822.SIZE BODY.PEEK[HEADER]<0.${longestHead}>)`))
          .map(({ text, literals }) => ({ id: Number(/\bUID (\d+)/i.exec(text)?.[1]), head: literals[0], size: sizeIn(text) })).filter((m) => m.id > last).sort((a, b) => a.id - b.id)
        for (const { id, head, size } of heads) {
          if (!head || !wants(new Uint8Array(head), place.kind)) continue
          const mail = size > bearable ? null : await fetchWhole(connection, id)
          if (mail !== undefined) take(mail && new Uint8Array(mail), new Uint8Array(head), place.kind)
          // When the time runs out, the next visit goes on behind this one.
          reached({ ...place, validity, last: id })
        }
        last = part.at(-1)!
        reached({ ...place, validity, last })
      }
      reached({ ...place, validity, last })
    }
    return complete
  })
