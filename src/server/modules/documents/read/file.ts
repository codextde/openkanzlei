import { checkInvoice } from '../../../../core/einvoice/legal.ts'
import { looksLikeEInvoice, parseEInvoice } from '../../../../core/einvoice/parse.ts'
import { type Finding, validate } from '../../../../core/einvoice/validate.ts'
import { compareWithPicture, readEInvoice, xmlIn, xmlText } from './einvoice.ts'
import type { Tasks } from './extract.ts'
import { type Context, readText } from './heuristics.ts'
import type { Extract, Reading } from './types.ts'

type Extractor = (bytes: Uint8Array, mime: string) => Promise<Extract>
const maxText = 200_000
const mostRules = 100

/** Reads one file: data of an e-invoice first, then the text, then the picture. */
export async function read(bytes: Uint8Array, mime: string, context: Context, extract: Extractor): Promise<{ reading: Reading; text: string }> {
  if (mime === 'application/xml') {
    const xml = xmlText(bytes)
    if (!looksLikeEInvoice(xml)) return { reading: nothing(), text: withoutTags(xml).slice(0, maxText) }
    const { reading, invoice } = readEInvoice(xml, context, 1)
    addRules(reading, xml)
    return { reading, text: [invoice.seller.name, invoice.buyer.name, invoice.number, invoice.orderNumber, ...invoice.lines.flatMap((l) => [l.name, l.details]), ...invoice.notes].filter(Boolean).join('\n').slice(0, maxText) }
  }
  if (mime === 'text/plain') return { reading: nothing(), text: new TextDecoder().decode(bytes.subarray(0, 4 * maxText)).slice(0, maxText) }
  const source = await extract(bytes, mime)
  const picture = readText(source, context)
  const xml = xmlIn(source.attachments)
  if (!xml) return picture
  const { reading } = readEInvoice(xml, context, source.count)
  addRules(reading, xml)
  compareWithPicture(reading, picture.reading)
  return { reading, text: picture.text }
}
const nothing = (): Reading => ({ source: 'none', kind: 'other', credit: false, partnerId: null, fields: {}, taxes: [], lines: [], skonto: null, paid: null, messages: [], pages: 1 })

/** Rules of EN 16931 and XRechnung the file breaks. When the file itself is wrong, a program may read something else than was meant. */
function addRules(reading: Reading, xml: string): void {
  const broken = validate(xml).filter((f) => f.severity === 'error')
  if (broken.length === 0) return
  const format = broken.find((f: Finding) => ['XML', 'XSD', 'PROFIL'].includes(f.rule))
  const first = format ?? broken[0]!
  reading.messages.push({ level: format ? 'error' : 'warning', text: `Die Rechnungsdaten verletzen ${broken.length === 1 ? 'eine Regel' : `${broken.length} Regeln`} der EN 16931, ${broken.length === 1 ? 'und zwar' : 'zuerst'} ${first.rule}: ${first.message}`.slice(0, 400) })
}

/** Walks from bracket to bracket: a pattern would start again at every "<" that never closes. */
function withoutTags(xml: string): string {
  const parts: string[] = []
  let at = 0
  for (let open = xml.indexOf('<'); open >= 0; open = xml.indexOf('<', at)) {
    const close = xml.indexOf('>', open)
    if (close < 0) break
    parts.push(xml.slice(at, open))
    at = close + 1
  }
  parts.push(xml.slice(at))
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}

export async function invoiceOf(bytes: Uint8Array, mime: string, extract: Extractor): Promise<Tasks['invoice']['result']> {
  const xml = mime === 'application/xml' ? xmlText(bytes) : mime === 'application/pdf' ? xmlIn((await extract(bytes, mime)).attachments) : null
  if (!xml || !looksLikeEInvoice(xml)) return null
  const invoice = parseEInvoice(xml)
  const all = validate(xml)
  return { xml, invoice, findings: checkInvoice(invoice), rules: all.slice(0, mostRules), ruleCount: all.length }
}
