import { type Law, type LawNorm, mostText, readLaw, tooLong } from '../../../../core/legal/library/law.ts'
import { type PaperFacts, readFacts, splitPaper, type WorkKind } from '../../../../core/legal/library/paper.ts'
import { readRuling, type Ruling } from '../../../../core/legal/library/ruling.ts'
import { textOfDocx, textOfHtml } from '../../../../core/legal/library/upload.ts'
import { isZip, unzipLimited, zipBudget, ZipError } from '../../../../core/zip.ts'
import { ReadError } from './types.ts'

export interface Paper {
  norms: LawNorm[]
  facts: PaperFacts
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
async function open(bytes: Uint8Array, readPdf: (bytes: Uint8Array) => Promise<string>): Promise<{ text?: string; xml?: string }> {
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
    const { text = '', xml } = await open(bytes, readPdf)
    const law = xml ? readLaw(xml) : null
    if (!law && text.replace(/[^\p{L}]/gu, '').length < 40) throw new ReadError('Darin steht kein lesbarer Text. Ein Scan braucht zuerst eine Texterkennung.')
    if (text.length > mostText.letters) throw new ReadError(tooLong)
    const norms = law?.norms ?? splitPaper(text, kind)
    if (norms.length > mostText.places) throw new ReadError(tooLong)
    return { norms, law, facts: law ? { issuer: '', title: law.title, fileNumber: '', date: law.issued || null, stand: null } : readFacts(text) }
  } catch (cause) {
    throw cause instanceof ZipError || cause instanceof RangeError ? new ReadError(cause.message) : cause
  }
}

export interface Rulings {
  rulings: Ruling[]
  /** Names of files that hold no decision */
  failed: string[]
}
/** Decisions in the XML format of rechtsprechung-im-internet.de, one or a ZIP with many. */
export function readRulings(bytes: Uint8Array, name: string): Rulings {
  const found: Rulings = { rulings: [], failed: [] }
  try {
    const files = isZip(bytes) ? unzipLimited(bytes, { budget: zipBudget(60, 2000), perFile: 5 * 1024 * 1024, accept: (n) => /\.xml$/i.test(n) }) : [{ name, bytes }]
    for (const f of files) {
      try {
        found.rulings.push(readRuling(new TextDecoder().decode(f.bytes)))
      } catch (cause) {
        if (!(cause instanceof RangeError)) throw cause
        found.failed.push(f.name)
      }
    }
  } catch (cause) {
    throw cause instanceof ZipError ? new ReadError(cause.message) : cause
  }
  return found
}
