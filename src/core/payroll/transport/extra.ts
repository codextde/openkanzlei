import { parseXml, type XmlElement, XmlError } from '../../einvoice/rules/xml.ts'
import { el, xml, type XmlNode } from '../../xml.ts'
import { type Server, servers } from './procedures.ts'

/** Messages to the communication servers of the insurers and the pension insurance: eXTra 1.5 in the common profile "SV/1.0", schema 1.0.2 (Gemeinsame Grundsätze Technik, Anlage 3, 13 and 17), as SOAP 1.1 with MTOM. */
const space = 'http://www.extra-standard.de/namespace'
const word = 'http://www.extra-standard.de'
const envelopeSpace = 'http://schemas.xmlsoap.org/soap/envelope/'
const xop = 'http://www.w3.org/2004/08/xop/include'

export interface Head {
  server: Server
  sender: string
  /** Up to 50 characters, new for every request. */
  request: string
  /** German time, ISO with seconds. */
  created: string
  test: boolean
  product: string
}
export interface Parcel {
  receiver: string
  request: string
  /** "DUA". */
  code: string
  /** "EDUA0000001". */
  name: string
  mail: string
  plainSize: number
  zipped: boolean
  data: Uint8Array
}
export interface Message {
  type: string
  body: Uint8Array
}

const c = (name: string, ...children: Parameters<typeof el>[2][]) => el(`xcpt:${name}`, null, ...children)
const indicator = (test: boolean) => c('TestIndicator', `${word}/test/${test ? 'PROCESS' : 'NONE'}`)
const party = (sender: string, receiver: string) => [c('Sender', c('SenderID', sender)), c('Receiver', c('ReceiverID', receiver))]

function envelope(h: Head, purpose: 'Abholung_MTOM' | 'Quittung' | null, body: XmlNode | XmlNode[], files: { id: string; data: Uint8Array }[] = []): Message {
  const document = xml(
    el('soapenv:Envelope', { 'xmlns:soapenv': envelopeSpace, 'xmlns:xreq': `${space}/request/1`, 'xmlns:xcpt': `${space}/components/1`, 'xmlns:xplg': `${space}/plugins/1`, 'xmlns:xmsg': `${space}/message/1`, 'xmlns:inc': xop }, el('soapenv:Header'), el('soapenv:Body', null,
      el('xreq:Transport', { profile: `${word}/profile/SV/1.0`, version: '1.5' },
        el('xreq:TransportHeader', null,
          purpose === 'Abholung_MTOM' && indicator(h.test), ...party(h.sender, servers[h.server].number),
          c('RequestDetails', c('RequestID', h.request), c('TimeStamp', h.created), c('Application', c('Product', h.product), c('Manufacturer', 'OpenKanzlei')), (purpose || h.server === 'dsrv') && [c('Procedure', 'Arbeitgeberservice'), c('DataType', `${word}/datatype/${purpose ?? 'Sendung'}`)])),
        el('xreq:TransportBody', null, body)))), 'ISO-8859-1')
  const boundary = `----openkanzlei-${h.request.replace(/[^A-Za-z0-9]/g, '')}`
  const part = (id: string, type: string) => Buffer.from(`--${boundary}\r\nContent-Type: ${type}\r\nContent-Transfer-Encoding: binary\r\nContent-ID: <${id}>\r\n\r\n`)
  const body8 = Buffer.concat([
    part('request', 'application/xop+xml; charset=ISO-8859-1; type="text/xml"'), Buffer.from(document, 'latin1'), Buffer.from('\r\n'),
    ...files.flatMap((f) => [part(f.id, 'application/octet-stream'), f.data, Buffer.from('\r\n')]), Buffer.from(`--${boundary}--\r\n`),
  ])
  return { type: `multipart/related; type="application/xop+xml"; start="<request>"; start-info="text/xml"; boundary="${boundary}"`, body: body8 }
}

/** Hands over one file. */
export function sendMessage(h: Head, p: Parcel): Message {
  const id = `file-${p.request}`
  const g = (name: string, attrs: XmlNode['attrs'] | null, ...children: XmlNode[]) => el(`xplg:${name}`, attrs, ...children)
  return envelope(h, null, el('xreq:Package', null,
    el('xreq:PackageHeader', null, indicator(h.test), ...party(h.sender, p.receiver), c('RequestDetails', c('RequestID', p.request), c('TimeStamp', h.created), c('Procedure', p.code), c('DataType', `${word}/datatype/Sendung`))),
    el('xreq:PackagePlugIns', null,
      g('Contacts', null, g('SenderContact', null, el('xplg:Endpoint', { type: 'SMTP' }, p.mail))),
      g('DataTransforms', null,
        g('Compression', { order: 1 }, g('Algorithm', { id: `${word}/transforms/compression/${p.zipped ? 'GZIP' : 'NONE'}` }), g('InputData', { bytes: p.plainSize })),
        g('Encryption', { order: 2 }, g('Algorithm', { id: `${word}/transforms/encryption/PKCS7` }), g('OutputData', { bytes: p.data.length }))),
      g('DataSource', null, g('DataContainer', { type: `${word}/container/FILE`, name: p.name, created: h.created, encoding: 'I1' }))),
    el('xreq:PackageBody', null, c('Data', c('Base64CharSequence', el('inc:Include', { href: `cid:${id}` })))),
  ), [{ id, data: p.data }])
}
/** Asks for everything that waits for the sender; sick notes come only when asked for by their group "EAS" (Anlage 13, section 3.2.10). */
export const askMessage = (h: Head, procedure: string | null): Message =>
  envelope(h, 'Abholung_MTOM', c('Data', c('ElementSequence', el('xmsg:DataRequest', { version: '1.3' }, el('xmsg:Query', null, procedure ? el('xmsg:Argument', { property: `${word}/property/Procedure` }, el('xmsg:EQ', null, procedure)) : null)))))
/** Says what arrived; the server hands out everything else again. */
export const receiptMessage = (h: Head, trackingIds: string[]): Message =>
  envelope(h, 'Quittung', c('Data', c('ElementSequence', el('xmsg:ConfirmationOfReceipt', { version: '1.3' }, el('xmsg:PropertySet', { name: `${word}/property/ResponseID` }, ...trackingIds.map((id) => el('xmsg:Value', null, id)))))))
export const receiptSize = 1000

export interface Flag {
  code: string
  text: string
}
export interface AnswerPackage {
  /** Names the sending it belongs to. */
  trackingId: string
  /** What a receipt names (Anlage 13, section 2.3; Anlage 17, section 1.4.1). */
  responseId: string
  flags: Flag[]
  receiver: string
  /** "EDUA0000001": of the answer, or of our own file when it could not be read. */
  name: string
  data: Uint8Array | null
}
export interface ExtraAnswer {
  flags: Flag[]
  packages: AnswerPackage[]
}
/** `code`: of the server that turned the message away. `refused`: it says itself that it took nothing; everything else leaves open what it has. */
export class ExtraError extends Error {
  constructor(text: string, readonly code = '', readonly refused = false) {
    super(text)
  }
}
export const isError = (flags: Flag[]): boolean => flags.some((f) => f.code.startsWith('E'))

const strange = 'Die Antwort des Kommunikationsservers ist nicht lesbar.'
/** The servers hand out a hundred files at a time at most, and the head of a part has a few lines. */
const mostParts = 1000
const longestHead = 10_000
/** The parts of a multipart answer by their Content-ID, the message itself under "" (RFC 2387); a plain XML answer is one part. */
export function parts(contentType: string, body: Uint8Array): Map<string, Uint8Array> {
  const said = (name: string) => new RegExp(`;\\s*${name}=(?:"([^"]+)"|([^\\s;]+))`, 'i').exec(contentType)?.slice(1).find(Boolean)
  const bare = (id: string | undefined) => id?.trim().replace(/^<|>$/g, '')
  const boundary = /^multipart\/related\b/i.test(contentType) && said('boundary')
  if (!boundary) return new Map([['', body]])
  const found = new Map<string, Uint8Array>()
  const b = Buffer.from(body.buffer, body.byteOffset, body.length)
  const line = `--${boundary}`
  for (let at = b.indexOf(line), count = 0; at >= 0; count++) {
    if (count > mostParts) throw new ExtraError(strange)
    const from = at + line.length
    const next = b.indexOf(`\r\n${line}`, from)
    if (next < 0) break
    const head = b.subarray(from, Math.min(next, from + longestHead)).indexOf('\r\n\r\n') + from
    if (head >= from) found.set(bare(/^content-id:([^\r\n]+)/im.exec(b.subarray(from, head).toString('latin1'))?.[1]) ?? `${found.size}`, b.subarray(head + 4, next))
    at = next + 2
  }
  const main = found.get(bare(said('start')) ?? '') ?? [...found.values()][0]
  return main ? found.set('', main) : found
}

const child = (e: XmlElement | undefined, ...path: string[]): XmlElement | undefined => path.reduce<XmlElement | undefined>((at, name) => at?.children.find((x) => x.name === name), e)
const value = (e: XmlElement | undefined, ...path: string[]): string => child(e, ...path)?.text.trim() ?? ''
const flagsOf = (report: XmlElement | undefined): Flag[] => (report?.children ?? []).filter((f) => f.name === 'Flag').map((f) => ({ code: value(f, 'Code'), text: value(f, 'Text') }))

export function readExtra(contentType: string, body: Uint8Array): ExtraAnswer {
  const all = parts(contentType, body)
  const main = all.get('')
  let root: XmlElement
  try {
    const bytes = Buffer.from(main!)
    root = parseXml(new TextDecoder(/^[^>]*encoding=["']utf-8/i.test(bytes.subarray(0, 100).toString('latin1')) ? 'utf-8' : 'iso-8859-1').decode(bytes))
  } catch (error) {
    if (error instanceof XmlError || !main) throw new ExtraError(strange)
    throw error
  }
  const inside = child(root, 'Body')?.children[0]
  if (root.name !== 'Envelope' || root.space !== envelopeSpace || !inside) throw new ExtraError(strange)
  if (inside.name === 'Fault' || inside.name === 'ExtraError') {
    const report = inside.name === 'ExtraError' ? inside : child(inside, 'detail', 'ExtraError')
    const [first] = flagsOf(child(report, 'Report'))
    throw new ExtraError(`Der Kommunikationsserver hat die Nachricht abgelehnt: ${first ? `${first.text} (${first.code})` : value(inside, 'faultstring') || 'ohne Angabe von Gründen'}`, first?.code ?? '', first?.code.startsWith('E') || /(^|:)Client$/.test(value(inside, 'faultcode')))
  }
  const head = child(inside, 'TransportHeader', 'ResponseDetails')
  if (inside.name !== 'Transport' || inside.space !== `${space}/response/1` || !head) throw new ExtraError(strange)
  const packages = (child(inside, 'TransportBody')?.children ?? []).filter((p) => p.name === 'Package').map((p): AnswerPackage => {
    const sequence = child(p, 'PackageBody', 'Data', 'Base64CharSequence')
    const reference = child(sequence, 'Include')?.attrs.href
    const data = reference ? all.get(decodeURIComponent(reference.replace(/^cid:/, ''))) : sequence && sequence.text.trim() ? Buffer.from(sequence.text, 'base64') : null
    if (data === undefined) throw new ExtraError('In der Antwort des Kommunikationsservers fehlt eine Datei.')
    const responseId = value(p, 'PackageHeader', 'ResponseDetails', 'ResponseID')
    return { trackingId: value(p, 'PackagePlugIns', 'BusinessProcess', 'Id') || responseId, responseId, flags: flagsOf(child(p, 'PackageHeader', 'ResponseDetails', 'Report')), receiver: value(p, 'PackageHeader', 'Receiver', 'ReceiverID'), name: child(p, 'PackagePlugIns', 'DataSource', 'DataContainer')?.attrs.name ?? '', data }
  })
  return { flags: flagsOf(child(head, 'Report')), packages }
}
