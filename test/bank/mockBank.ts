import { expect } from 'bun:test'
import { constants, createHash, publicEncrypt, randomBytes, sign, verify } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import { canonical } from '../../src/server/modules/bank/ebics/c14n.ts'
import { certificateDigest, keyDigest, type KeyName, publicKeyOf, type UserKeys } from '../../src/server/modules/bank/ebics/keys.ts'
import { decryptData, encryptData, unwrapKey } from '../../src/server/modules/bank/ebics/protocol.ts'

export const between = (xml: string, tag: string) => xml.match(new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`))?.[1] ?? ''
const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest()

/** A small bank that checks what it gets and signs what it sends. Its XML uses prefixes, blanks and another order on purpose. */
export class MockBank {
  /** Our certificates, learned from INI and HIA. */
  ours: Partial<Record<KeyName, string>> = {}
  seen: string[] = []
  uploads: string[] = []
  waiting: Uint8Array | null = null
  receipts: string[] = []
  wantsCertificate = false
  forge = false
  #parts: string[] = []

  constructor(readonly theirs: UserKeys, ours?: UserKeys) {
    if (ours) this.ours = { A006: ours.A006.certificate, X002: ours.X002.certificate, E002: ours.E002.certificate }
  }
  #key: Buffer = Buffer.alloc(0)

  send = async (_url: string, xml: string): Promise<string> => {
    this.seen.push(xml)
    const phase = between(xml, 'TransactionPhase')
    if (xml.includes('<ebicsUnsecuredRequest')) {
      const certificates = [...inflateSync(Buffer.from(between(xml, 'OrderData'), 'base64')).toString().matchAll(/X509Certificate>([^<]+)</g)].map((m) => m[1]!)
      if (xml.includes('>INI<')) this.ours.A006 = certificates[0]
      else [this.ours.X002, this.ours.E002] = certificates
      return this.management('000000')
    }
    this.checkSignature(xml)
    if (xml.includes('<ebicsNoPubKeyDigestsRequest')) {
      const cert = (k: keyof UserKeys) => `<ds:X509Data><ds:X509Certificate>${this.theirs[k].certificate}</ds:X509Certificate></ds:X509Data>`
      return this.management('000000', `<HPBResponseOrderData xmlns="urn:org:ebics:H005" xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><AuthenticationPubKeyInfo>${cert('X002')}<AuthenticationVersion>X002</AuthenticationVersion></AuthenticationPubKeyInfo><EncryptionPubKeyInfo>${cert('E002')}<EncryptionVersion>E002</EncryptionVersion></EncryptionPubKeyInfo><HostID>TESTHOST</HostID></HPBResponseOrderData>`)
    }
    if (phase === 'Initialisation') {
      const wanted = (this.wantsCertificate ? certificateDigest(this.theirs.X002.certificate) : keyDigest(publicKeyOf(this.theirs.X002.certificate))).toString('base64')
      if (between(xml, 'Authentication') !== wanted) return this.answer({ code: '091008' })
      if (between(xml, 'AdminOrderType') === 'BTD') {
        if (!this.waiting) return this.answer({ business: '090005' })
        const key = randomBytes(16)
        const data = encryptData(this.waiting, key)
        const half = Math.ceil(data.length / 8) * 4
        this.#parts = [data.slice(0, half), data.slice(half)]
        const wrapped = publicEncrypt({ key: publicKeyOf(this.ours.E002!), padding: constants.RSA_PKCS1_PADDING }, key).toString('base64')
        return this.answer({ segments: 2, segment: 1, last: false, body: `<e:DataTransfer><e:DataEncryptionInfo authenticate="true"><e:EncryptionPubKeyDigest Version="E002" Algorithm="x">AA==</e:EncryptionPubKeyDigest><e:TransactionKey>${wrapped}</e:TransactionKey></e:DataEncryptionInfo><e:OrderData>${this.#parts[0]}</e:OrderData></e:DataTransfer>` })
      }
      this.#key = unwrapKey(this.theirs.E002.key, Buffer.from(between(xml, 'TransactionKey'), 'base64'))
      this.#parts = []
      return this.answer({ order: 'A001' })
    }
    if (phase === 'Transfer' && between(xml, 'OrderData')) {
      this.#parts.push(between(xml, 'OrderData'))
      if (/lastSegment="true"/.test(xml)) {
        const order = decryptData(this.#parts.join(''), this.#key)
        const first = this.seen.findLast((s) => s.includes('<SignatureData'))!
        const signature = decryptData(between(first, 'SignatureData'), this.#key).toString()
        const valid = verify('sha256', sha(order), { key: publicKeyOf(this.ours.A006!), padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, Buffer.from(between(signature, 'SignatureValue'), 'base64'))
        if (!valid || between(first, 'DataDigest') !== sha(order).toString('base64')) return this.answer({ code: '091301' })
        this.uploads.push(order.toString())
      }
      return this.answer({ order: 'A001' })
    }
    if (phase === 'Transfer') return this.answer({ segments: 0, segment: 2, last: true, body: `<e:DataTransfer><e:OrderData>${this.#parts[1]}</e:OrderData></e:DataTransfer>` })
    this.receipts.push(between(xml, 'ReceiptCode'))
    return this.answer({ code: '011000' })
  }

  checkSignature(xml: string) {
    const digest = sha(canonical(xml, (_, a) => a.authenticate === 'true').join('')).toString('base64')
    const [info] = canonical(xml, (n) => n === 'ds:SignedInfo')
    expect(between(xml, 'DigestValue')).toBe(digest)
    expect(verify('sha256', Buffer.from(info!), publicKeyOf(this.ours.X002!), Buffer.from(between(xml, 'SignatureValue'), 'base64'))).toBeTrue()
  }

  management(code: string, data?: string) {
    const key = randomBytes(16)
    const body = data ? `<DataTransfer><DataEncryptionInfo authenticate="true"><EncryptionPubKeyDigest Version="E002" Algorithm="x">AA==</EncryptionPubKeyDigest><TransactionKey>${publicEncrypt({ key: publicKeyOf(this.ours.E002!), padding: constants.RSA_PKCS1_PADDING }, key).toString('base64')}</TransactionKey></DataEncryptionInfo><OrderData>${encryptData(Buffer.from(data), key)}</OrderData></DataTransfer>` : ''
    return `<?xml version="1.0"?><ebicsKeyManagementResponse xmlns="urn:org:ebics:H005" Version="H005" Revision="1"><header authenticate="true"><static/><mutable><ReturnCode>${code}</ReturnCode><ReportText>[EBICS_OK] OK</ReportText></mutable></header><body>${body}<ReturnCode authenticate="true">000000</ReturnCode></body></ebicsKeyManagementResponse>`
  }

  answer(a: { code?: string; business?: string; segments?: number; segment?: number; last?: boolean; body?: string; order?: string }) {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<e:ebicsResponse Version="H005" Revision="1" xmlns:e="urn:org:ebics:H005"  xmlns:ds="http://www.w3.org/2000/09/xmldsig#">
  <e:header authenticate='true'>\r\n    <e:static><e:TransactionID>0123456789ABCDEF0123456789ABCDEF</e:TransactionID>${a.segments ? `<e:NumSegments>${a.segments}</e:NumSegments>` : ''}</e:static>
    <e:mutable><e:TransactionPhase>Initialisation</e:TransactionPhase>${a.segment ? `<e:SegmentNumber lastSegment="${a.last}">${a.segment}</e:SegmentNumber>` : ''}${a.order ? `<e:OrderID>${a.order}</e:OrderID>` : ''}<e:ReturnCode>${a.code ?? '000000'}</e:ReturnCode><e:ReportText>Text &amp; mehr</e:ReportText></e:mutable>
  </e:header><e:AuthSignature><ds:SignedInfo><ds:CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/><ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/><ds:Reference URI="#xpointer(//*[@authenticate='true'])"><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/><ds:DigestValue>DIGEST</ds:DigestValue></ds:Reference></ds:SignedInfo><ds:SignatureValue>VALUE</ds:SignatureValue></e:AuthSignature>
  <e:body>${a.body ?? ''}<e:ReturnCode authenticate="true">${a.business ?? '000000'}</e:ReturnCode></e:body></e:ebicsResponse>`
    const digested = xml.replace('DIGEST', sha(canonical(xml, (_, x) => x.authenticate === 'true').join('')).toString('base64'))
    const signed = digested.replace('VALUE', sign('sha256', Buffer.from(canonical(digested, (n) => n === 'ds:SignedInfo')[0]!), this.theirs.X002.key).toString('base64'))
    return this.forge ? signed.replace('<e:ReturnCode>000000', '<e:ReturnCode>011000') : signed
  }
}
