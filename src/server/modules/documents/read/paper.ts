import { type Law, type LawNorm, mostText, readLaw, tooLong } from '../../../../core/legal/library/law.ts'
import { type PaperFacts, readFacts, splitPaper, type WorkKind } from '../../../../core/legal/library/paper.ts'
import { readRuling, type Ruling } from '../../../../core/legal/library/ruling.ts'
import { textOfDocx, textOfHtml } from '../../../../core/legal/library/upload.ts'
import { isZip, openZip, unzipLimited, zipBudget, ZipError } from '../../../../core/zip.ts'
import { ReadError } from './types.ts'

export interface Paper {
  norms: LawNorm[]
  facts: PaperFacts
  /** The first lines, where a law has its name. */
  head: string
  /** Read from the format of gesetze-im-internet.de */
  law: Law | null
}
const decode = (bytes: Uint8Array): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}
/** The text of the file, or its XML when it comes from gesetze-im-internet.de. */
export async function openText(bytes: Uint8Array, readPdf: (bytes: Uint8Array) => Promise<string>): Promise<{ text?: string; xml?: string }> {
  if (Buffer.from(bytes.subarray(0, 1024)).includes('%PDF-')) return { text: await readPdf(bytes) }
  if (isZip(bytes)) {
    const files = unzipLimited(bytes, { budget: zipBudget(80, 3000), accept: (n) => n === 'word/document.xml' || /^[^/]+\.xml$/i.test(n) })
    const word = files.find((f) => f.name === 'word/document.xml')
    return word ? { text: textOfDocx(decode(word.bytes)) } : { xml: files.map((f) => decode(f.bytes)).find((t) => t.includes('<jurabk>')) }
  }
  const raw = decode(bytes)
  if (raw.includes('<jurabk>')) return { xml: raw }
  return { text: /<(?:!doctype html|html|body|main|p)[\s>]/i.test(raw.slice(0, 20_000)) ? textOfHtml(raw) : raw }
}
/** PDF, Word, HTML, plain text or the XML of gesetze-im-internet.de, taken apart at the places people quote. */
export async function readPaper(bytes: Uint8Array, kind: WorkKind, readPdf: (bytes: Uint8Array) => Promise<string>): Promise<Paper> {
  try {
    const { text = '', xml } = await openText(bytes, readPdf)
    const law = xml ? readLaw(xml) : null
    if (!law && text.replace(/[^\p{L}]/gu, '').length < 40) throw new ReadError('Darin steht kein lesbarer Text. Ein Scan braucht zuerst eine Texterkennung.')
    if (text.length > mostText.letters) throw new ReadError(tooLong)
    const norms = law?.norms ?? splitPaper(text, kind)
    if (norms.length > mostText.places) throw new ReadError(tooLong)
    return { norms, law, head: text.slice(0, 20_000), facts: law ? { issuer: '', title: law.title, fileNumber: '', date: law.issued || null, stand: null } : readFacts(text) }
  } catch (cause) {
    throw cause instanceof ZipError || cause instanceof RangeError ? new ReadError(cause.message) : cause
  }
}

/** The files of an upload: what is in a ZIP, or the file itself. Word files and the XML of gesetze-im-internet.de are ZIPs too and stay whole. */
export function unpackFiles(bytes: Uint8Array, name: string): { name: string; bytes: Uint8Array }[] {
  if (!isZip(bytes)) return [{ name, bytes }]
  try {
    const names = openZip(bytes, { budget: zipBudget(1, 20_000) }).map((f) => f.name)
    if (names.includes('word/document.xml')) return [{ name, bytes }]
    return unzipLimited(bytes, { budget: zipBudget(120, mostFiles), perFile: 40 * 1024 * 1024, accept: (n) => /\.(?:pdf|docx|html?|txt|xml)$/i.test(n) })
  } catch (cause) {
    throw cause instanceof ZipError ? new ReadError(cause.message) : cause
  }
}
/** Files of one upload that become texts of the library. */
export const mostFiles = 60

export interface Rulings {
  rulings: Ruling[]
  /** Names of files that hold no decision */
  failed: string[]
}
/** Decisions in the XML format of rechtsprechung-im-internet.de: one, a ZIP with many, or a ZIP around the ZIPs of the portal. */
export function readRulings(bytes: Uint8Array, name: string): Rulings {
  const found: Rulings = { rulings: [], failed: [] }
  const budget = zipBudget(200, 4000)
  const take = (bytes: Uint8Array, name: string, deep: number) => {
    if (isZip(bytes)) {
      for (const f of openZip(bytes, { budget, perFile: 5 * 1024 * 1024, accept: (n) => (deep ? /\.(?:xml|zip)$/i : /\.xml$/i).test(n) })) take(f.bytes(), f.name, deep - 1)
      return
    }
    try {
      found.rulings.push(readRuling(new TextDecoder().decode(bytes)))
    } catch (cause) {
      if (!(cause instanceof RangeError)) throw cause
      found.failed.push(name)
    }
  }
  try {
    take(bytes, name, 1)
  } catch (cause) {
    throw cause instanceof ZipError ? new ReadError(cause.message) : cause
  }
  return found
}
