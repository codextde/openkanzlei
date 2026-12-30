import type { Finding } from '../../../../core/einvoice/legal.ts'
import type { EInvoice } from '../../../../core/einvoice/parse.ts'
import type { Finding as BrokenRule } from '../../../../core/einvoice/validate.ts'
import type { WorkKind } from '../../../../core/legal/library/paper.ts'
import type { Context } from './heuristics.ts'
import type { Paper, Rulings } from './paper.ts'
import { type Extract, ReadError, type Reading } from './types.ts'

const timeLimit = 180_000
const idleLimit = 120_000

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
    this.#now = this.#queue.shift() ?? null
    if (!this.#now) {
      // The recognition keeps a few hundred megabytes; give them back when nothing comes in.
      if (this.#worker) (this.#timer = setTimeout(() => this.#stop(), idleLimit)).unref()
      return
    }
    this.#timer = setTimeout(() => this.#stop('Das Lesen hat zu lange gedauert.'), this.limit)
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

export const extract = (bytes: Uint8Array, mime: string): Promise<Extract> => viewing.run({ task: 'extract', bytes, mime, input: undefined })
export const readLong = (bytes: Uint8Array): Promise<string> => reading.run({ task: 'long', bytes, mime: 'application/pdf', input: undefined })
export const readPaper = (bytes: Uint8Array, kind: WorkKind): Promise<Paper> => library.run({ task: 'paper', bytes, mime: '', input: kind })
export const readRulings = (bytes: Uint8Array, name: string): Promise<Rulings> => library.run({ task: 'rulings', bytes, mime: '', input: name })
export const readFile = (bytes: Uint8Array, mime: string, context: Context): Promise<{ reading: Reading; text: string }> => reading.run({ task: 'read', bytes, mime, input: context })
export const invoiceIn = (bytes: Uint8Array, mime: string): Promise<Tasks['invoice']['result']> => viewing.run({ task: 'invoice', bytes, mime, input: undefined })
