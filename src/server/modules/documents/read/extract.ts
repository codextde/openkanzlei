import type { Finding } from '../../../../core/einvoice/legal.ts'
import type { EInvoice } from '../../../../core/einvoice/parse.ts'
import type { Finding as BrokenRule } from '../../../../core/einvoice/validate.ts'
import type { WorkKind } from '../../../../core/legal/library/paper.ts'
import type { splitComments } from '../../../../core/legal/library/comments.ts'
import type { Work } from '../../../../core/legal/library/place.ts'
import { AppError } from '../../../module.ts'
import type { Book, BookWish } from './book.ts'
import type { Seen, Upload } from '../../bank/look.ts'
import type { Incoming, Looked } from '../../exchange/look.ts'
import type { Context } from './heuristics.ts'
import type { ListInput, ListKind, ListResult, Portion, Wish } from './lists.ts'
import type { PdfCheck, ReceivedMessage } from './message.ts'
import type { Paper, Rulings } from './paper.ts'
import { type Extract, ReadError, type Reading } from './types.ts'

type Comments = ReturnType<typeof splitComments>
/** What a note can be about: the texts the firm has, and the short names of laws it could load. */
export interface Quotable {
  works: Work[]
  laws: string[]
}

const timeLimit = 180_000
const idleLimit = 120_000
/** How much the program may grow while a file is read. One page scanned with 600 dpi takes 670 MB with the recognition, a notice with 12 MB of papers inside 40 times its size. */
const memoryLimit = (size: number) => Math.min(2000, 900 + 40 * (size / 1024 / 1024)) * 1024 * 1024

/** What the thread can do with a file. Files come from strangers: nothing of them is taken apart in the server's own thread. */
export interface Tasks {
  /** Text with places, attachments, OCR where there is no text. */
  extract: { input: undefined; result: Extract }
  /** A long PDF such as a decree as running text, whole and without OCR. */
  long: { input: undefined; result: string }
  /** State law, a decree or a letter in any format, taken apart at the places people quote. */
  paper: { input: WorkKind; result: Paper }
  /** Court decisions out of an XML file or a ZIP; the input is the name of the file. */
  rulings: { input: string; result: Rulings }
  /** The files in a ZIP, or the file itself. The input is its name. */
  unpack: { input: string; result: { name: string; bytes: Uint8Array }[] }
  /** Notes of the firm out of any file, taken apart at the lines that name a place in one of the works. */
  comments: { input: Quotable; result: Comments }
  /** A licensed work in pieces small enough to quote. */
  book: { input: BookWish; result: Book }
  /** Messages exported from the beA. */
  messages: { input: undefined; result: ReceivedMessage[] }
  /** A list from Excel or another program, as what it is a list of. */
  list: { input: { kind: ListKind; input: ListInput<ListKind> }; result: ListResult<ListKind> }
  /** The books of another program: files and archives, with the tables found in them. */
  upload: { input: Incoming[]; result: Looked }
  /** Bank statements, some files at a time. */
  statements: { input: Wish; result: Portion }
  /** Whether a court takes the PDF. */
  filing: { input: undefined; result: PdfCheck }
  /** What the file says, ready for the document. */
  read: { input: Context; result: { reading: Reading; text: string } }
  /** The data of an e-invoice, also out of a PDF. Null when it is none. */
  invoice: { input: undefined; result: { xml: string; invoice: EInvoice; findings: Finding[]; /** Broken rules of EN 16931 and XRechnung, the worst first; `ruleCount` when there are more. */ rules: BrokenRule[]; ruleCount: number } | null }
}
export interface Order<K extends keyof Tasks = keyof Tasks> {
  task: K
  bytes: Uint8Array
  mime: string
  input: Tasks[K]['input']
}
/** `known` errors carry a sentence for the user. */
export type Answer = { result: Tasks[keyof Tasks]['result'] } | { error: string; known: boolean }

interface Job {
  order: Order
  resolve: (result: never) => void
  reject: (error: Error) => void
}
/** One worker with a queue. A file that takes too long costs only itself. */
class Thread {
  #worker: Worker | null = null
  #queue: Job[] = []
  #now: Job | null = null
  #timer: ReturnType<typeof setTimeout> | undefined
  #watch: ReturnType<typeof setInterval> | undefined

  constructor(readonly limit = timeLimit) {}

  run<K extends keyof Tasks>(order: Order<K>): Promise<Tasks[K]['result']> {
    return new Promise((resolve, reject) => {
      this.#queue.push({ order, resolve, reject })
      this.#next()
    })
  }
  #next() {
    if (this.#now) return
    clearTimeout(this.#timer)
    clearInterval(this.#watch)
    this.#now = this.#queue.shift() ?? null
    if (!this.#now) {
      // The recognition keeps a few hundred megabytes; give them back when nothing comes in.
      if (this.#worker) (this.#timer = setTimeout(() => this.#stop(), idleLimit)).unref()
      return
    }
    this.#timer = setTimeout(() => this.#stop('Das Lesen hat zu lange gedauert.'), this.limit)
    // The thread shares the memory of the server, and a small file can be made to fill it.
    const most = process.memoryUsage.rss() + memoryLimit(this.#now.order.bytes.length)
    this.#watch = setInterval(() => process.memoryUsage.rss() > most && this.#stop('Die Datei braucht zu viel Speicher zum Lesen. Bitte teilen oder in kleinerer Auflösung speichern.'), 40)
    this.#start().postMessage({ ...this.#now.order, bytes: this.#now.order.bytes.slice() })
  }
  #done(finish: (job: Job) => void) {
    const job = this.#now
    this.#now = null
    if (job) finish(job)
    this.#next()
  }
  #stop(reason = '') {
    this.#worker?.terminate()
    this.#worker = null
    if (this.#now) this.#done((job) => job.reject(new ReadError(reason)))
  }
  #start(): Worker {
    if (this.#worker) return this.#worker
    const worker = new Worker(new URL('./worker.ts', import.meta.url).href)
    // Bun knows it, the browser's type does not: the thread must not keep the process alive.
    ;(worker as Worker & { unref(): void }).unref()
    worker.onmessage = ({ data }: MessageEvent<Answer>) => worker === this.#worker && this.#done((job) => ('result' in data ? job.resolve(data.result as never) : job.reject(data.known ? new ReadError(data.error) : new Error(data.error))))
    worker.onerror = (event) => {
      console.error('documents.worker', event.message)
      this.#stop('Das Lesen ist abgebrochen.')
    }
    return (this.#worker = worker)
  }
}
const reading = new Thread()
/** People who wait for an answer do not queue behind a stack of scans. */
const viewing = new Thread()
/** Texts for the library, some from addresses on the web: nobody else waits behind them, and the browser gets its answer before it gives up. */
const library = new Thread(60_000)
/** Somebody waits for the preview of a list; one that takes longer was made to. */
const listing = new Thread(30_000)
/** What the offices of the social insurance send: one bad file costs half a minute, and nobody waits for a preview behind it. */
const opening = new Thread(30_000)
/** Ten years of books in one archive may take their time. */
const moving = new Thread(120_000)
/** The time is for some megabytes of statements, not for the whole upload; a scan may take most of it. Who reads those of the day does not wait behind an archive. */
const banking = { day: new Thread(120_000), archive: new Thread(60_000) }
/** For all files of an upload together. */
const uploadLimit = { day: 180_000, archive: 900_000 }
let uploads = 0

export const extract = (bytes: Uint8Array, mime: string): Promise<Extract> => viewing.run({ task: 'extract', bytes, mime, input: undefined })
export const readLong = (bytes: Uint8Array): Promise<string> => reading.run({ task: 'long', bytes, mime: 'application/pdf', input: undefined })
export const readPaper = (bytes: Uint8Array, kind: WorkKind): Promise<Paper> => library.run({ task: 'paper', bytes, mime: '', input: kind })
export const readRulings = (bytes: Uint8Array, name: string): Promise<Rulings> => library.run({ task: 'rulings', bytes, mime: '', input: name })
export const unpackFiles = (bytes: Uint8Array, name: string): Promise<{ name: string; bytes: Uint8Array }[]> => library.run({ task: 'unpack', bytes, mime: '', input: name })
export const readComments = (bytes: Uint8Array, input: Quotable): Promise<Comments> => library.run({ task: 'comments', bytes, mime: '', input })
export const readBook = (bytes: Uint8Array, wish: BookWish): Promise<Book> => library.run({ task: 'book', bytes, mime: '', input: wish })
export const readMessages = (bytes: Uint8Array): Promise<ReceivedMessage[]> => library.run({ task: 'messages', bytes, mime: '', input: undefined })
export const readList = <K extends ListKind>(bytes: Uint8Array, kind: K, ...[input]: undefined extends ListInput<K> ? [] : [ListInput<K>]): Promise<ListResult<K>> =>
  (listing.run({ task: 'list', bytes, mime: '', input: { kind, input: input as ListInput<ListKind> } }) as Promise<ListResult<K>>).catch(refused)
export const openSealed = (bytes: Uint8Array, input: ListInput<'sealed'>): Promise<ListResult<'sealed'>> => (opening.run({ task: 'list', bytes, mime: '', input: { kind: 'sealed', input } }) as Promise<ListResult<'sealed'>>).catch(refused)
export const readReply = (bytes: Uint8Array, type: string): Promise<ListResult<'reply'>> => (opening.run({ task: 'list', bytes, mime: '', input: { kind: 'reply', input: type } }) as Promise<ListResult<'reply'>>).catch(refused)
export const readUpload = (files: Incoming[]): Promise<Looked> => moving.run({ task: 'upload', bytes: new Uint8Array(), mime: '', input: files }).catch(refused)
/** The files of an upload of statements, each as soon as it is read. Uploads take turns, and one bad file costs only itself. */
export async function* readStatements(upload: Upload): AsyncGenerator<Seen> {
  const kind = upload.tables ? 'day' : 'archive'
  const id = ++uploads
  const ask = (wish: Omit<Wish, 'id'>) => banking[kind].run({ task: 'statements', bytes: new Uint8Array(), mime: '', input: { id, ...wish } })
  const failed = (skip: number, error: string): Seen => ({ name: (upload.files[skip] ?? upload.files.at(-1)!).name, bytes: new Uint8Array(), sha: '', content: { error } })
  let [skip, spent, more] = [0, 0, true]
  let next: Omit<Wish, 'id'> = { upload }
  try {
    while (more) {
      if (spent > uploadLimit[kind]) {
        yield failed(skip, 'Das Lesen hat zu lange gedauert. Was fehlt, bitte in einer kleineren Datei noch einmal einlesen.')
        return
      }
      const start = performance.now()
      try {
        const portion = await ask(next)
        yield* portion.files
        skip += portion.files.length
        spent += portion.ms
        more = portion.more
        next = portion.lost ? { upload, skip } : {}
      } catch (error) {
        if (!(error instanceof ReadError)) throw error
        spent += performance.now() - start
        if (next.one) yield failed(skip++, error.message)
        next = { upload, skip, one: !next.one }
      }
    }
  } finally {
    if (more) void ask({ end: true }).catch(() => {})
  }
}
const refused = (error: unknown): never => {
  throw error instanceof ReadError ? new AppError(error.message, 'file') : error
}
export const checkPdf = (bytes: Uint8Array): Promise<PdfCheck> => library.run({ task: 'filing', bytes, mime: 'application/pdf', input: undefined })
export const readFile = (bytes: Uint8Array, mime: string, context: Context): Promise<{ reading: Reading; text: string }> => reading.run({ task: 'read', bytes, mime, input: context })
export const invoiceIn = (bytes: Uint8Array, mime: string): Promise<Tasks['invoice']['result']> => viewing.run({ task: 'invoice', bytes, mime, input: undefined })
