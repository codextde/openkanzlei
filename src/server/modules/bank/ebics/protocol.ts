import { constants, createCipheriv, createDecipheriv, createHash, privateDecrypt, publicEncrypt, randomBytes, sign, verify } from 'node:crypto'
import { request as plain } from 'node:http'
import { request as secure } from 'node:https'
import { deflateSync, inflateSync } from 'node:zlib'
import { XMLParser } from 'fast-xml-parser'
import { escapeXml } from '../../../../core/xml.ts'
import { AppError } from '../../../module.ts'
import { checkTarget, publicAddress } from '../../system/outside.ts'
import { canonical } from './c14n.ts'
import { type BankKeys, certificateDigest, keyDigest, publicKeyFrom, publicKeyOf, type UserKeys } from './keys.ts'

/** EBICS 3.0, protocol version H005. */
export interface Access {
  url: string
  hostId: string
  partnerId: string
  userId: string
}
export interface Service {
  /** Order type of the older versions; banks still print it. */
  label: string
  name: string
  scope?: string
  option?: string
  container?: 'ZIP'
  message: string
  version?: string
}
/** Business transactions of the DK (Anlage 3 DFÜ-Abkommen, chapters 2.3.5, 3.1, 9.2 and 11). */
export const services = {
  C53: { label: 'C53', name: 'EOP', scope: 'DE', container: 'ZIP', message: 'camt.053', version: '08' },
  Z53: { label: 'Z53', name: 'EOP', scope: 'CH', container: 'ZIP', message: 'camt.053', version: '08' },
  C52: { label: 'C52', name: 'STM', scope: 'DE', container: 'ZIP', message: 'camt.052', version: '08' },
  CRZ: { label: 'CRZ', name: 'REP', scope: 'DE', option: 'SCT', container: 'ZIP', message: 'pain.002', version: '10' },
  CDZ: { label: 'CDZ', name: 'REP', scope: 'DE', option: 'SDD', container: 'ZIP', message: 'pain.002', version: '10' },
  CCT: { label: 'CCT', name: 'SCT', option: 'VOO', message: 'pain.001', version: '09' },
  CTV: { label: 'CTV', name: 'SCT', option: 'VOI', message: 'pain.001', version: '09' },
  AXZ: { label: 'AXZ', name: 'XCT', scope: 'DE', message: 'pain.001', version: '09' },
  CDD: { label: 'CDD', name: 'SDD', option: 'COR', message: 'pain.008', version: '08' },
  CDB: { label: 'CDB', name: 'SDD', option: 'B2B', message: 'pain.008', version: '08' },
  C07: { label: 'C07', name: 'SDD', message: 'pain.007', version: '09' },
  C55: { label: 'C55', name: 'SDD', scope: 'DE', message: 'camt.055', version: '05' },
} as const satisfies Record<string, Service>

const codes: Record<string, string> = {
  '090003': 'Der Teilnehmer darf diesen Auftrag nicht senden.', '090004': 'Das Datenformat wird nicht angenommen.', '091002': 'Der Teilnehmer ist unbekannt oder noch nicht freigeschaltet. Bitte den Initialisierungsbrief an die Bank schicken und die Freischaltung abwarten.',
  '091003': 'Der Teilnehmer ist in einem falschen Zustand, zum Beispiel gesperrt.', '091004': 'Der Teilnehmer hat in diesem Zustand noch keine Rechte.', '091005': 'Die Bank kennt diese Auftragsart nicht.', '091006': 'Die Bank bietet diese Auftragsart nicht an.',
  '091008': 'Die Schlüssel der Bank haben sich geändert. Bitte neu abholen und vergleichen.', '091010': 'Die Bank kann die Nachricht nicht lesen.', '091011': 'Die Host-ID ist falsch.', '091103': 'Die Uhrzeit weicht ab oder die Nachricht kam doppelt an. Bitte die Uhr des Servers prüfen.',
  '091112': 'Die Angaben zum Auftrag sind falsch.', '091116': 'Die Bank kann den Auftrag nicht verarbeiten.', '091201': 'Der Schlüssel ist zu kurz oder zu lang.', '091202': 'Der Schlüssel ist zu kurz oder zu lang.', '091203': 'Der Schlüssel ist zu kurz oder zu lang.', '091301': 'Die Unterschrift ist ungültig.',
  '091302': 'Die Unterschriften reichen für diesen Auftrag nicht.', '091219': 'Die Schlüssel sind schon übertragen.', '061099': 'Interner Fehler bei der Bank.', '061001': 'Die Bank erkennt den Teilnehmer nicht. Schlüssel und Kennungen passen nicht zusammen.', '061002': 'Ungültige Anfrage.',
}
export class EbicsError extends AppError {
  constructor(readonly code: string, text: string) {
    super(`${codes[code] ?? (text || 'Die Bank hat den Auftrag abgelehnt.')} (EBICS ${code})`)
  }
}
export const noData = '090005'

export type Send = (url: string, body: string) => Promise<string>
const silent = 'Der Bankrechner antwortet nicht. Bitte die Adresse prüfen.'
/** Segments have 1 MB (EBICS 3.0, 7.1); the envelope is small. */
const maxAnswer = 8 * 1024 * 1024
/** The tests talk to a bank on this machine. */
const testBank = (url: string) => process.env.NODE_ENV === 'test' && url.startsWith('http://localhost')
export const bankAddress = (url: string): URL => (testBank(url) ? new URL(url) : checkTarget(url))

/** Connects to exactly the public address that was checked, follows no redirects and stops reading at the limit. */
export const post: Send = async (url, body) => {
  const target = bankAddress(url)
  const address = testBank(url)
    ? null
    : await publicAddress(target.hostname).catch((error: NodeJS.ErrnoException) => {
        throw new AppError(error.code ? silent : error.message)
      })
  const family = address?.includes(':') ? 6 : 4
  return new Promise<string>((done, fail) => {
    const call = (target.protocol === 'https:' ? secure : plain)(
      target,
      {
        method: 'POST', agent: false, signal: AbortSignal.timeout(60_000), headers: { 'content-type': 'text/xml; charset=UTF-8', 'content-length': Buffer.byteLength(body) },
        ...(address && { lookup: (_host, options, found) => (options.all ? found(null, [{ address, family }]) : found(null, address, family)) }),
      },
      (response) => {
        const stop = (text: string) => (response.destroy(), fail(new AppError(text)))
        if (response.statusCode !== 200) return stop(`Der Bankrechner antwortet mit Fehler ${response.statusCode}.`)
        const parts: Buffer[] = []
        let size = 0
        response.on('data', (part: Buffer) => ((size += part.length) > maxAnswer ? stop('Die Antwort des Bankrechners ist zu groß.') : parts.push(part)))
        response.on('end', () => done(Buffer.concat(parts).toString('utf8')))
        response.on('error', () => stop(silent))
      },
    )
    call.on('error', () => fail(new AppError(silent)))
    call.end(body)
  })
}

const H005 = 'urn:org:ebics:H005'
const dsig = 'http://www.w3.org/2000/09/xmldsig#'
const sha256Uri = 'http://www.w3.org/2001/04/xmlenc#sha256'
const c14nUri = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315'
const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest()
const e = (tag: string, content: string | number, attributes = '') => `<${tag}${attributes}>${content}</${tag}>`
const t = (tag: string, text: string) => e(tag, escapeXml(text))
const marked = ' authenticate="true"'

/** The document is written in canonical form, so that its parts can be hashed as they are. */
const document = (root: string, content: string) => `<?xml version="1.0" encoding="UTF-8"?><${root} xmlns="${H005}" xmlns:ds="${dsig}" Revision="1" Version="H005">${content}</${root}>`
/** An element cut out of the document carries the namespaces in scope. */
const apex = (element: string) => element.replace(/^<([\w:]+)/, `<$1 xmlns="${H005}" xmlns:ds="${dsig}"`)

function signature(parts: string[], keys: UserKeys): string {
  const info = e('ds:SignedInfo', [
    e('ds:CanonicalizationMethod', '', ` Algorithm="${c14nUri}"`), e('ds:SignatureMethod', '', ' Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"'),
    e('ds:Reference', e('ds:Transforms', e('ds:Transform', '', ` Algorithm="${c14nUri}"`)) + e('ds:DigestMethod', '', ` Algorithm="${sha256Uri}"`) + e('ds:DigestValue', sha256(parts.map(apex).join('')).toString('base64')), ` URI="#xpointer(//*[@authenticate='true'])"`),
  ].join(''))
  return e('AuthSignature', info + e('ds:SignatureValue', sign('sha256', Buffer.from(apex(info)), keys.X002.key).toString('base64')))
}

const identity = (a: Access) => t('PartnerID', a.partnerId) + t('UserID', a.userId) + e('Product', 'OpenKanzlei', ' Language="de"')
const fresh = () => t('Nonce', randomBytes(16).toString('hex').toUpperCase()) + t('Timestamp', new Date().toISOString())

/** INI and HIA hand over our public keys; they are not signed, the letter on paper proves them. */
export function keyRequest(a: Access, order: 'INI' | 'HIA', keys: UserKeys): string {
  const certificate = (value: string) => e('ds:X509Data', e('ds:X509Certificate', value))
  const data =
    order === 'INI'
      ? e('SignaturePubKeyOrderData', e('SignaturePubKeyInfo', certificate(keys.A006.certificate) + t('SignatureVersion', 'A006')) + t('PartnerID', a.partnerId) + t('UserID', a.userId), ` xmlns="http://www.ebics.org/S002" xmlns:ds="${dsig}"`)
      : e('HIARequestOrderData', e('AuthenticationPubKeyInfo', certificate(keys.X002.certificate) + t('AuthenticationVersion', 'X002')) + e('EncryptionPubKeyInfo', certificate(keys.E002.certificate) + t('EncryptionVersion', 'E002')) + t('PartnerID', a.partnerId) + t('UserID', a.userId), ` xmlns="${H005}" xmlns:ds="${dsig}"`)
  const header = e('header', e('static', t('HostID', a.hostId) + identity(a) + e('OrderDetails', t('AdminOrderType', order)) + t('SecurityMedium', '0000')) + e('mutable', ''), marked)
  return document('ebicsUnsecuredRequest', header + e('body', e('DataTransfer', e('OrderData', deflateSync(Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>${data}`)).toString('base64')))))
}

export function bankKeysRequest(a: Access, keys: UserKeys): string {
  const header = e('header', e('static', t('HostID', a.hostId) + fresh() + identity(a) + e('OrderDetails', t('AdminOrderType', 'HPB')) + t('SecurityMedium', '0000')) + e('mutable', ''), marked)
  return document('ebicsNoPubKeyDigestsRequest', header + signature([header], keys) + e('body', ''))
}

export type DigestOf = 'key' | 'certificate'
const digestOf = (key: BankKeys['X002'], how: DigestOf) => (how === 'certificate' && key.certificate ? certificateDigest(key.certificate) : keyDigest(key.key)).toString('base64')
const digest = (tag: string, key: BankKeys['X002'], version: string, how: DigestOf) => e(tag, digestOf(key, how), ` Algorithm="${sha256Uri}" Version="${version}"`)
const service = (s: Service) =>
  e('Service', t('ServiceName', s.name) + (s.scope ? t('Scope', s.scope) : '') + (s.option ? t('ServiceOption', s.option) : '') + (s.container ? e('Container', '', ` containerType="${s.container}"`) : '') + e('MsgName', s.message, s.version ? ` version="${s.version}"` : ''))

function initHeader(a: Access, bank: BankKeys, order: string, how: DigestOf, segments?: number): string {
  const digests = e('BankPubKeyDigests', digest('Authentication', bank.X002, 'X002', how) + digest('Encryption', bank.E002, 'E002', how))
  return e('header', e('static', t('HostID', a.hostId) + fresh() + identity(a) + e('OrderDetails', order) + digests + t('SecurityMedium', '0000') + (segments ? e('NumSegments', segments) : '')) + e('mutable', t('TransactionPhase', 'Initialisation')), marked)
}

export function downloadRequest(a: Access, keys: UserKeys, bank: BankKeys, s: Service, how: DigestOf, range?: { from: string; to: string }): string {
  const dates = range ? e('DateRange', t('Start', range.from) + t('End', range.to)) : ''
  const header = initHeader(a, bank, t('AdminOrderType', 'BTD') + e('BTDOrderParams', service(s) + dates), how)
  return document('ebicsRequest', header + signature([header], keys) + e('body', ''))
}

export function transferRequest(a: Access, keys: UserKeys, transactionId: string, segment: number, last: boolean, data?: string): string {
  const header = e('header', e('static', t('HostID', a.hostId) + t('TransactionID', transactionId)) + e('mutable', t('TransactionPhase', 'Transfer') + e('SegmentNumber', segment, ` lastSegment="${last}"`)), marked)
  return document('ebicsRequest', header + signature([header], keys) + e('body', data === undefined ? '' : e('DataTransfer', e('OrderData', data))))
}

/** 0: we have it. 1: please keep it, it did not work. */
export function receiptRequest(a: Access, keys: UserKeys, transactionId: string, code: 0 | 1): string {
  const header = e('header', e('static', t('HostID', a.hostId) + t('TransactionID', transactionId)) + e('mutable', t('TransactionPhase', 'Receipt')), marked)
  const receipt = e('TransferReceipt', e('ReceiptCode', code), marked)
  return document('ebicsRequest', header + signature([header, receipt], keys) + e('body', receipt))
}

const iv = Buffer.alloc(16)
/** Unpacked data of one order. */
export const maxData = 100 * 1024 * 1024
export const tooMuch = 'Die Bank schickt zu große Daten. Bitte einen kürzeren Zeitraum abrufen.'
/** E002: AES-128-CBC, ANSI X9.23 padding, deflated before. */
export function encryptData(data: Uint8Array, key: Uint8Array): string {
  const packed = deflateSync(data)
  const pad = 16 - (packed.length % 16)
  const cipher = createCipheriv('aes-128-cbc', key, iv).setAutoPadding(false)
  return Buffer.concat([cipher.update(Buffer.concat([packed, Buffer.alloc(pad - 1), Buffer.from([pad])])), cipher.final()]).toString('base64')
}
export function decryptData(base64: string, key: Uint8Array): Buffer {
  const decipher = createDecipheriv('aes-128-cbc', key, iv).setAutoPadding(false)
  const packed = Buffer.concat([decipher.update(Buffer.from(base64, 'base64')), decipher.final()])
  try {
    return inflateSync(packed, { maxOutputLength: maxData })
  } catch (error) {
    throw new AppError((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? tooMuch : 'Die Daten der Bank sind beschädigt.')
  }
}

export const maxSegment = 1024 * 1024
export interface Upload {
  first: string
  segments: string[]
}
/** Signed (A006: RSASSA-PSS over the hash of the order) and encrypted for the bank. Without `release` the signature only transports; people release in the bank's own app. */
export function uploadRequest(a: Access, keys: UserKeys, bank: BankKeys, s: Service, how: DigestOf, xml: string, release: boolean): Upload {
  // Line ends do not count for the hash, so none are sent.
  const data = Buffer.from(xml.replace(/[\r\n\x1a]/g, ''), 'utf8')
  const hash = sha256(data)
  const key = randomBytes(16)
  const signed = sign('sha256', hash, { key: keys.A006.key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 })
  const signatureData = `<?xml version="1.0" encoding="UTF-8"?>${e('UserSignatureData', e('OrderSignatureData', t('SignatureVersion', 'A006') + e('SignatureValue', signed.toString('base64')) + t('PartnerID', a.partnerId) + t('UserID', a.userId)), ' xmlns="http://www.ebics.org/S002"')}`
  const order = encryptData(data, key)
  const segments = Array.from({ length: Math.ceil(order.length / maxSegment) }, (_, i) => order.slice(i * maxSegment, (i + 1) * maxSegment))
  const header = initHeader(a, bank, t('AdminOrderType', 'BTU') + e('BTUOrderParams', service(s) + (release ? e('SignatureFlag', '') : '')), how, segments.length)
  const wrapped = publicEncrypt({ key: bank.E002.key, padding: constants.RSA_PKCS1_PADDING }, key).toString('base64')
  const encryption = e('DataEncryptionInfo', digest('EncryptionPubKeyDigest', bank.E002, 'E002', how) + e('TransactionKey', wrapped), marked)
  const attached = e('SignatureData', encryptData(Buffer.from(signatureData), key), marked)
  return { first: document('ebicsRequest', header + signature([header, encryption, attached], keys) + e('body', e('DataTransfer', encryption + attached + e('DataDigest', hash.toString('base64'), ' SignatureVersion="A006"')))), segments }
}

const parser = new XMLParser({ removeNSPrefix: true, parseTagValue: false, ignoreAttributes: false, attributeNamePrefix: '@' })
const valueOf = (node: unknown): string => String((node !== null && typeof node === 'object' ? (node as Record<string, unknown>)['#text'] : node) ?? '')

export interface Answer {
  code: string
  text: string
  transactionId: string
  orderId: string
  segments: number
  last: boolean
  data: string
  transactionKey: string
}

/** Reads an answer. Everything except key management must carry the bank's own signature. */
export function readAnswer(xml: string, bank: BankKeys | null): Answer {
  const root = parser.parse(xml) as Record<string, any>
  const node = root.ebicsResponse ?? root.ebicsKeyManagementResponse
  if (!node) throw new AppError('Der Bankrechner antwortet nicht mit EBICS 3.0. Bitte Adresse und Version prüfen.')
  if (bank) checkSignature(root.ebicsResponse ? xml : '', bank.X002.key)
  const { static: fixed, mutable } = node.header ?? {}
  const transfer = node.body?.DataTransfer
  const technical = valueOf(mutable?.ReturnCode)
  const business = valueOf(node.body?.ReturnCode)
  // 011000: the bank confirms a receipt.
  const code = !['000000', '011000', '011001'].includes(technical) ? technical : business || technical
  return {
    code, text: valueOf(mutable?.ReportText), transactionId: valueOf(fixed?.TransactionID), orderId: valueOf(mutable?.OrderID), segments: Number(valueOf(fixed?.NumSegments)) || 1,
    last: !mutable?.SegmentNumber || valueOf(mutable.SegmentNumber['@lastSegment']) === 'true' || valueOf(mutable.SegmentNumber['@lastSegment']) === '1', data: valueOf(transfer?.OrderData).replace(/\s/g, ''), transactionKey: valueOf(transfer?.DataEncryptionInfo?.TransactionKey),
  }
}

function checkSignature(xml: string, key: string): void {
  const parts = canonical(xml, (_, attributes) => attributes.authenticate === 'true' || attributes.authenticate === '1')
  const [info] = canonical(xml, (name) => /(^|:)SignedInfo$/.test(name))
  const parsed = info ? (parser.parse(info) as { SignedInfo: Record<string, any> }).SignedInfo : null
  const value = xml.match(/<(?:\w+:)?SignatureValue[^>]*>([^<]+)</)?.[1]?.replace(/\s/g, '')
  const covers = parts.some((p) => /^<(\w+:)?header[\s>]/.test(p))
  const fits = covers && parsed && value && valueOf(parsed.Reference?.DigestValue).replace(/\s/g, '') === sha256(parts.join('')).toString('base64') && verify('sha256', Buffer.from(info!), key, Buffer.from(value, 'base64'))
  if (!fits) throw new AppError('Die Antwort trägt nicht die Unterschrift der Bank. Es wurde nichts übernommen.')
}

/** EBICS wraps the key with PKCS#1 v1.5. Bun no longer opens that itself, so the padding (00 02 … 00) is taken off here. */
export function unwrapKey(key: string, wrapped: Uint8Array): Buffer {
  const raw = privateDecrypt({ key, padding: constants.RSA_NO_PADDING }, wrapped)
  const data = raw.subarray(raw.indexOf(0, 2) + 1)
  if (raw[0] !== 0 || raw[1] !== 2 || data.length !== 16) throw new AppError('Die Daten der Bank lassen sich mit Ihrem Schlüssel nicht öffnen.')
  return data
}

export const openKey = (answer: Answer, keys: UserKeys): Buffer => unwrapKey(keys.E002.key, Buffer.from(answer.transactionKey, 'base64'))

/** HPB: the bank sends certificates, bare keys, or both. */
export function readBankKeys(xml: string): BankKeys {
  const data = (parser.parse(xml) as Record<string, any>).HPBResponseOrderData
  const read = (info: Record<string, any> | undefined): BankKeys['X002'] => {
    const listed = info?.X509Data?.X509Certificate
    const certificate = valueOf(Array.isArray(listed) ? listed[0] : listed).replace(/\s/g, '') || null
    const plain = info?.PubKeyValue?.RSAKeyValue
    if (!certificate && !plain) throw new AppError('Die Bank hat keine lesbaren Schlüssel geschickt.')
    return { certificate, key: certificate ? publicKeyOf(certificate) : publicKeyFrom(valueOf(plain.Modulus), valueOf(plain.Exponent)) }
  }
  return { X002: read(data?.AuthenticationPubKeyInfo), E002: read(data?.EncryptionPubKeyInfo) }
}
