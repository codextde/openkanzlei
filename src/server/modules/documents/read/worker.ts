/** Runs in its own thread: takes text, pictures and attachments out of a file, so that the server never waits. */
import { dirname, join } from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import type { PDFPageProxy } from 'pdfjs-dist'
import { EInvoiceError } from '../../../../core/einvoice/parse.ts'
import type { WorkKind } from '../../../../core/legal/library/paper.ts'
import { splitComments } from '../../../../core/legal/library/comments.ts'
import { type BookWish, readBook } from './book.ts'
import type { Answer, Order, Quotable, Tasks } from './extract.ts'
import { invoiceOf, read } from './file.ts'
import type { Context } from './heuristics.ts'
import { layout, longest } from './layout.ts'
import { type PdfCheck, readMessages } from './message.ts'
import { openText, readPaper, readRulings, unpackFiles } from './paper.ts'
import { paragraphsOf } from './paragraphs.ts'
import { type Extract, type PageText, ReadError, type TextItem } from './types.ts'
import { unpacksTooMuch } from './unpacked.ts'

declare const self: Worker

const pdfjsDir = join(dirname(Bun.resolveSync('pdfjs-dist/package.json', import.meta.dir)))
const languageDir = join(dirname(Bun.resolveSync('@tesseract.js-data/deu/package.json', import.meta.dir)), '4.0.0_best_int')
const maxPages = 80
const maxOcrPages = 12
/** More than any letter carries. What lies behind is not looked at. */
const maxItems = 20_000
const maxLetters = 400_000
const maxPixels = 100_000_000
/** Around 200 dpi on A4, where Tesseract reads best. */
const ocrWidth = 1700

type Pdfjs = typeof import('pdfjs-dist')
let pdfjs: Promise<Pdfjs> | null = null
const library = () =>
  (pdfjs ??= (async () => {
    // Importing the worker file makes pdf.js run in this thread instead of starting another one.
    await import('pdfjs-dist/legacy/build/pdf.worker.mjs' as string)
    return (await import('pdfjs-dist/legacy/build/pdf.mjs' as string)) as Pdfjs
  })())

interface Most {
  pages: number
  items: number
  letters: number
  scans: number
  /** Everything or nothing: what is left out would be missing in the books. Also ends after this many milliseconds. */
  all?: number
}
/** A decree has a thousand pages; whoever reads one wants all of it. */
const whole: Most = { pages: 2000, items: 2_000_000, letters: 12_000_000, scans: 0 }
/** A year of daily statements in one file. */
const statements: Most = { pages: 400, items: 300_000, letters: 6_000_000, scans: maxOcrPages, all: 90_000 }

const open = async (bytes: Uint8Array) => {
  if (unpacksTooMuch(bytes)) throw new ReadError('Die PDF-Datei ist ausgepackt viel größer, als ein Schriftstück sein kann. Bitte neu drucken oder neu scannen.')
  const lib = await library()
  return { lib, task: lib.getDocument({ data: bytes, verbosity: 0, useSystemFonts: false, maxImageSize: maxPixels, standardFontDataUrl: `${join(pdfjsDir, 'standard_fonts')}/`, cMapUrl: `${join(pdfjsDir, 'cmaps')}/`, wasmUrl: `${join(pdfjsDir, 'wasm')}/` }) }
}

async function readPdf(bytes: Uint8Array, most: Most = { pages: maxPages, items: maxItems, letters: maxLetters, scans: maxOcrPages }): Promise<Extract> {
  const start = performance.now()
  const left = (why: string) => {
    if (most.all) throw new ReadError(`${why} Bitte teilen und nacheinander einlesen.`)
  }
  const { lib, task } = await open(bytes)
  const doc = await task.promise
  try {
    if (doc.numPages > most.pages) left(`Die Datei hat ${doc.numPages} Seiten, gelesen werden höchstens ${most.pages}.`)
    const attachments: Extract['attachments'] = []
    for (const [id, file] of (await doc.getAttachments()) ?? []) {
      const bytes = await doc.getAttachmentContent(id)
      if (bytes) attachments.push({ name: file.filename, bytes })
    }
    const pages: PageText[] = []
    let ocr = false
    let scans = 0
    let [room, letters] = [most.items, most.letters]
    for (let n = 1; n <= Math.min(doc.numPages, most.pages) && room > 0 && letters > 0; n++) {
      const page = await doc.getPage(n)
      const viewport = page.getViewport({ scale: 1 })
      const content = await page.getTextContent()
      const items = content.items.flatMap((item): TextItem[] => {
        if (!('str' in item) || !item.str.trim() || room <= 0 || letters <= 0) return []
        room--
        letters -= item.str.length
        const t = lib.Util.transform(viewport.transform, item.transform) as number[]
        const h = Math.hypot(t[2]!, t[3]!) || item.height
        // Text on its side is a margin note, not part of the lines.
        return Math.abs(t[1]!) > Math.abs(t[0]!) ? [] : [{ text: item.str.slice(0, longest), x: t[4]!, y: t[5]! - h, w: item.width, h, sure: 1 }]
      })
      if (readable(items) || (items.length === 0 && (await isBlank(lib, page)))) pages.push({ width: viewport.width, height: viewport.height, items })
      else if (scans >= most.scans) {
        // A last page with two words on it is no scan.
        if (items.length === 0 || (await hasPicture(lib, page))) left(most.scans ? `Die Datei hat mehr als ${most.scans} eingescannte Seiten.` : 'Die Datei enthält eingescannte Seiten.')
        pages.push({ width: viewport.width, height: viewport.height, items })
      } else {
        scans++
        pages.push(await recognise(await draw(page), viewport.width))
        ocr = true
      }
      page.cleanup()
      if (room <= 0 || letters <= 0) left('Die Datei enthält mehr Text, als sich auf einmal lesen lässt.')
      if (most.all && performance.now() - start > most.all && n < doc.numPages) left(`Das Lesen dauert zu lange, nach ${n} von ${doc.numPages} Seiten war Schluss.`)
    }
    return { pages, count: doc.numPages, attachments, ocr, ...(most === whole && { labels: (await doc.getPageLabels()) ?? undefined }) }
  } finally {
    await task.destroy()
  }
}

async function checkPdf(bytes: Uint8Array): Promise<PdfCheck> {
  const { lib, task } = await open(bytes)
  const doc = await task.promise.catch((cause: Error) => cause)
  if (doc instanceof Error) return { broken: doc.name !== 'PasswordException', locked: doc.name === 'PasswordException', script: false, embedded: [], pages: 0, scans: 0 }
  try {
    let scans = 0
    for (let n = 1; n <= Math.min(doc.numPages, 300); n++) {
      const page = await doc.getPage(n)
      const written = (await page.getTextContent()).items.some((item) => 'str' in item && item.str.trim())
      if (!written && !(await isBlank(lib, page))) scans++
      page.cleanup()
    }
    return { broken: false, locked: (await doc.getPermissions()) !== null, script: await doc.hasJSActions(), embedded: [...((await doc.getAttachments()) ?? new Map<string, { filename: string }>()).values()].slice(0, 20).map((f) => f.filename.slice(0, 80)), pages: doc.numPages, scans }
  } finally {
    await task.destroy()
  }
}

/** False for scans and for fonts without a character map. */
function readable(items: TextItem[]): boolean {
  const text = items.map((i) => i.text).join(' ')
  const letters = text.match(/[\p{L}\p{N}]/gu)?.length ?? 0
  const junk = text.match(/[\p{Co}\p{Cn}\p{Cc}\uFFFD]/gu)?.length ?? 0
  return letters >= 25 && junk < letters * 0.05
}

async function isBlank(lib: Pdfjs, page: PDFPageProxy): Promise<boolean> {
  const { fnArray } = await page.getOperatorList()
  return !fnArray.some((fn) => fn === lib.OPS.paintImageXObject || fn === lib.OPS.paintInlineImageXObject || fn === lib.OPS.paintImageMaskXObject || fn === lib.OPS.constructPath)
}

async function hasPicture(lib: Pdfjs, page: PDFPageProxy): Promise<boolean> {
  const { fnArray } = await page.getOperatorList()
  return fnArray.some((fn) => fn === lib.OPS.paintImageXObject || fn === lib.OPS.paintInlineImageXObject || fn === lib.OPS.paintImageMaskXObject)
}

async function draw(page: PDFPageProxy): Promise<Uint8Array> {
  const viewport = page.getViewport({ scale: ocrWidth / page.getViewport({ scale: 1 }).width })
  const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height))
  await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise
  return canvas.toBuffer('image/png')
}

type Tesseract = Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>>
let tesseract: Promise<Tesseract> | null = null
const reader = () =>
  (tesseract ??= import('tesseract.js').then(({ createWorker }) => createWorker('deu', 1, { langPath: languageDir, gzip: true, cacheMethod: 'none' })))

async function recognise(png: Uint8Array, width: number): Promise<PageText> {
  const image = await loadImage(png)
  const { data } = await (await reader()).recognize(Buffer.from(png), { rotateAuto: true }, { blocks: true, text: false })
  const scale = width / image.width
  const middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!
  const items = (data.blocks ?? []).flatMap((b) => b.paragraphs).flatMap((p) => p.lines).flatMap((line): TextItem[] => {
    // Boxes of single words can be off; the line knows better how high it is.
    const top = middle(line.words.map((w) => w.bbox.y0)) * scale
    const h = middle(line.words.map((w) => w.bbox.y1 - w.bbox.y0)) * scale
    return line.words.filter((w) => w.text.trim()).map((w) => ({ text: w.text, x: w.bbox.x0 * scale, y: Math.abs(w.bbox.y0 * scale - top) > 2 * h ? w.bbox.y0 * scale : top, w: (w.bbox.x1 - w.bbox.x0) * scale, h, sure: w.confidence / 100 }))
  })
  return { width, height: image.height * scale, items }
}

async function readImage(bytes: Uint8Array): Promise<Extract> {
  if (pixelsOf(bytes) > maxPixels) throw new ReadError('Das Bild ist zu groß. Bitte kleiner als 100 Megapixel speichern.')
  const image = await loadImage(bytes)
  // Small pictures read badly, huge ones only cost time.
  const factor = Math.min(3, Math.max(0.3, (image.width > image.height ? 2400 : ocrWidth) / image.width))
  const canvas = createCanvas(Math.round(image.width * factor), Math.round(image.height * factor))
  const context = canvas.getContext('2d')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return { pages: [await recognise(canvas.toBuffer('image/png'), 595)], count: 1, attachments: [], ocr: true }
}

/** Read from the head of the file, before anything is unpacked. */
function pixelsOf(bytes: Uint8Array): number {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (v.getUint32(0) === 0x89504e47) return v.getUint32(16) * v.getUint32(20)
  if (v.getUint16(0) !== 0xffd8) return 0
  for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff; at += 2 + v.getUint16(at + 2)) {
    const marker = bytes[at + 1]!
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return v.getUint16(at + 5) * v.getUint16(at + 7)
  }
  return 0
}

const longText = async (bytes: Uint8Array) => paragraphsOf(layout((await readPdf(bytes, whole)).pages))
const extract = (bytes: Uint8Array, mime: string) => (mime === 'application/pdf' ? readPdf(bytes) : readImage(bytes))

self.onmessage = async ({ data: { task, bytes, mime, input } }: MessageEvent<Order>) => {
  const answer = (message: Answer) => self.postMessage(message)
  try {
    if (task === 'extract') answer({ result: await extract(bytes, mime) })
    else if (task === 'long') answer({ result: await longText(bytes) })
    else if (task === 'paper') answer({ result: await readPaper(bytes, input as WorkKind, longText) })
    else if (task === 'comments') answer({ result: splitComments((await openText(bytes, longText)).text ?? '', (input as Quotable).works, (input as Quotable).laws) })
    else if (task === 'book') answer({ result: await readBook(bytes, input as BookWish, async (b) => readPdf(b, whole)) })
    else if (task === 'rulings') answer({ result: readRulings(bytes, input as string) })
    else if (task === 'unpack') answer({ result: unpackFiles(bytes, input as string) })
    else if (task === 'messages') answer({ result: readMessages(bytes) })
    // Loaded when somebody sends one: they bring half the program along.
    else if (task === 'list') answer({ result: (await import('./lists.ts')).readList(bytes, input as Tasks['list']['input']) })
    else if (task === 'upload') answer({ result: (await import('./lists.ts')).readUpload(input as Tasks['upload']['input']) })
    else if (task === 'statements') answer({ result: await (await import('./lists.ts')).readStatements(input as Tasks['statements']['input'], (file, recognise) => readPdf(file, { ...statements, scans: recognise ? maxOcrPages : 0 })) })
    else if (task === 'filing') answer({ result: await checkPdf(bytes) })
    else if (task === 'read') answer({ result: await read(bytes, mime, input as Context, extract) })
    else answer({ result: await invoiceOf(bytes, mime, extract) })
  } catch (error) {
    const known = error instanceof ReadError || error instanceof EInvoiceError
    answer({ error: known ? error.message : error instanceof Error ? `${error.name}: ${error.message}` : String(error), known })
  }
}
