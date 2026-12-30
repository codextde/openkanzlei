import { decrypt, type Identity, openSigned, pack, receiversOf, unzip } from '../../src/core/payroll/transport/cms.ts'
import type { Certificate } from '../../src/core/payroll/transport/certificates.ts'

/** The other side for the tests: takes files, hands out answers until they are acknowledged, and answers in the form of the published examples (Anlage 13, xml_mtom). It has never been compared with the real one. */
interface Flag {
  code: string
  text: string
}
interface Package extends Flag {
  id: string
  /** The number of the file of ours it is about, when it names one. */
  of?: string
  name?: string
  data?: Uint8Array
  receiver?: string
}
export const packageOf = (p: Omit<Package, 'text'> & { text?: string }): Package => ({ text: 'Paketebene erfolgreich.', ...p })

const weight = (code: string) => `http://www.extra-standard.de/weight/${code.startsWith('E') ? 'ERROR' : 'INFO'}`
const details = (id: string, flags: Flag[]) => `<c:ResponseDetails><c:ResponseID>${id}</c:ResponseID><c:TimeStamp>2027-01-04T09:05:10</c:TimeStamp><c:Report highestWeight="${weight(flags[0]!.code)}">${flags.map((f) => `<c:Flag weight="${weight(f.code)}"><c:Code>${f.code}</c:Code><c:Text>${f.text}</c:Text></c:Flag>`).join('')}</c:Report></c:ResponseDetails>`
const party = (from: string, to: string) => `<c:Sender><c:SenderID>${from}</c:SenderID></c:Sender><c:Receiver><c:ReceiverID>${to}</c:ReceiverID></c:Receiver>`

export function answerTo(kind: 'send' | 'ask' | 'receipt', flags: Flag[], packages: Package[]): { type: string; body: Uint8Array } {
  const word = 'http://www.extra-standard.de'
  const app = '<c:Application><c:Product>P</c:Product><c:Manufacturer>M</c:Manufacturer></c:Application>'
  const purpose = kind === 'send' ? '' : `<c:Procedure>Arbeitgeberservice</c:Procedure><c:DataType>${word}/datatype/${kind === 'ask' ? 'Abholung_MTOM' : 'Quittung'}</c:DataType>`
  const request = (more: string) => `<c:RequestDetails><c:RequestID>r</c:RequestID><c:TimeStamp>2027-01-04T09:05:03</c:TimeStamp>${more}</c:RequestDetails>`
  const one = (p: Package) =>
    `<r:Package><r:PackageHeader>${kind === 'send' ? `<c:TestIndicator>${word}/test/PROCESS</c:TestIndicator>` : ''}${party('12345671', p.receiver ?? '15027365')}${request(kind === 'send' ? `<c:Procedure>DUA</c:Procedure><c:DataType>${word}/datatype/Sendung</c:DataType>` : '')}${details(p.id, [p])}</r:PackageHeader><r:PackagePlugIns>${
      p.data ? `<p:DataTransforms><p:Compression order="1"><p:Algorithm id="${word}/transforms/compression/GZIP"/><p:InputData bytes="1"/></p:Compression><p:Encryption order="2"><p:Algorithm id="${word}/transforms/encryption/PKCS7"/><p:OutputData bytes="${p.data.length}"/></p:Encryption></p:DataTransforms>` : ''
    }${p.name ? `<p:DataSource><p:DataContainer type="${word}/container/FILE" name="${p.name}"${p.data ? ' created="2027-01-04T09:05:03" encoding="I1"' : ''}/></p:DataSource>` : ''}<p:BusinessProcess><p:Id>${p.of ?? p.id}</p:Id></p:BusinessProcess></r:PackagePlugIns>${
      p.data ? `<r:PackageBody><c:Data><c:Base64CharSequence><i:Include href="cid:${p.id}%40server"/></c:Base64CharSequence></c:Data></r:PackageBody>` : '<r:PackageBody/>'
    }</r:Package>`
  const xml = `<?xml version="1.0" encoding="iso-8859-1"?><S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/" xmlns:c="${word}/namespace/components/1" xmlns:p="${word}/namespace/plugins/1" xmlns:r="${word}/namespace/response/1" xmlns:i="http://www.w3.org/2004/08/xop/include"><S:Header/><S:Body><r:Transport profile="${word}/profile/SV/1.0" version="1.5"><r:TransportHeader>${kind === 'ask' ? `<c:TestIndicator>${word}/test/PROCESS</c:TestIndicator>` : ''}${party('12345671', '19878051')}${request(app + purpose)}${details('20270104090510520001123', flags)}</r:TransportHeader><r:TransportBody>${packages.map(one).join('')}</r:TransportBody></r:Transport></S:Body></S:Envelope>`
  const files = packages.filter((p) => p.data)
  if (!files.length) return { type: 'text/xml; charset=iso-8859-1', body: Buffer.from(xml, 'latin1') }
  // The message does not stand first, as RFC 2387 allows.
  const list = [...files.map((f) => ({ id: `${f.id}@server`, type: 'application/octet-stream', data: Buffer.from(f.data!) })), { id: 'root@server', type: 'application/xop+xml', data: Buffer.from(xml, 'latin1') }]
  return { type: `Multipart/Related; boundary=b0undary; type="application/xop+xml"; start="<root@server>"`, body: Buffer.concat([...list.flatMap((l) => [Buffer.from(`--b0undary\r\nContent-Id: <${l.id}>\r\nContent-Type: ${l.type}\r\n\r\n`), l.data, Buffer.from('\r\n')]), Buffer.from('--b0undary--\r\n')]) }
}

const between = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([^<]*)</`, 'g'))].map((m) => m[1]!)

export interface Received {
  name: string
  code: string
  receiver: string
  test: boolean
  zipped: boolean
  text: string
  signer: string | null
}
/** No number comes twice, whichever server gives it. */
let count = 0
export class MockServer {
  received: Received[] = []
  asked: (string | null)[] = []
  /** Waits for the sender until it is acknowledged. */
  waiting: Package[] = []
  acknowledged: string[] = []
  /** What the next file meets: an error, or a line that breaks after the file has arrived. */
  next: Flag | 'silence' | null = null
  /** SOAP says this instead of everything else. */
  fault: string | null = null
  /** Happens between the arrival of a file and the answer. */
  meanwhile: (() => Promise<unknown>) | null = null
  /** Said beside the files. */
  remark: Flag | null = null
  /** After every message that is acknowledged, more is said to wait. */
  more = false

  constructor(readonly offices: Identity[]) {}
  id = () => `20270104090510${String(520_001_123 + ++count).padStart(9, '0')}`
  /** The sender in the file signs it, the first office what names none. */
  signerOf = (text: string): Identity => this.offices.find((o) => o.certificate.number === text.slice(9, 24).trim() || text.includes(`Absender>${o.certificate.number}<`) || text.includes(`Absendernummer>${o.certificate.number}<`)) ?? this.offices[0]!
  answer(name: string, text: string, to: Certificate, by: Identity = this.signerOf(text), of?: string): string {
    const id = this.id()
    this.waiting.push(packageOf({ id, of, code: 'I000', name, data: pack(Buffer.from(text, 'latin1'), by, to) }))
    return id
  }

  handle = async (req: Request): Promise<Response> => {
    const body = Buffer.from(await req.arrayBuffer())
    const xml = body.toString('latin1')
    const reply = ({ type, body: b }: ReturnType<typeof answerTo>) => new Response(Buffer.from(b), { headers: { 'content-type': type } })
    if (this.fault) return new Response(`<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>s:${this.fault}</faultcode><faultstring>Read timed out</faultstring></s:Fault></s:Body></s:Envelope>`, { status: 500, headers: { 'content-type': 'text/xml' } })
    const ok = { code: 'I000', text: 'Die Verarbeitung wurde erfolgreich durchgeführt.' }
    if (xml.includes('datatype/Quittung')) {
      const ids = between(xml, 'Value')
      this.acknowledged.push(...ids)
      this.waiting = this.waiting.filter((p) => !ids.includes(p.id))
      return reply(answerTo('receipt', [ok], []))
    }
    if (xml.includes('datatype/Abholung_MTOM')) {
      const procedure = between(xml, 'EQ')[0] ?? null
      this.asked.push(procedure)
      const list = procedure ? [] : this.waiting
      const flag = !list.length ? { code: 'I001', text: 'Es sind keine Daten für die angefragte Betriebsnummer vorhanden.' } : this.more ? { code: 'I003', text: 'Es sind weitere Daten vorhanden.' } : ok
      this.more = false
      return reply(answerTo('ask', [flag, ...(this.remark ? [this.remark] : [])], list))
    }
    const at = body.indexOf('\r\n\r\n', body.indexOf('application/octet-stream')) + 4
    const data = body.subarray(at, body.lastIndexOf('\r\n--'))
    const wanted = receiversOf(data)
    const opened = openSigned(decrypt(data, this.offices.find((o) => wanted.some((id) => Buffer.compare(id, o.certificate.id) === 0))!))
    if (this.next && this.next !== 'silence') {
      const refused = this.next
      this.next = null
      return reply(answerTo('send', [ok], [{ id: this.id(), ...refused }]))
    }
    this.received.push({ name: /DataContainer[^>]* name="(\w+)"/.exec(xml)![1]!, code: between(xml, 'Procedure').at(-1)!, receiver: between(xml, 'ReceiverID')[1]!, test: xml.includes('test/PROCESS'), zipped: xml.includes('compression/GZIP'), text: Buffer.from(unzip(opened.data)).toString('latin1'), signer: opened.signer.number })
    const meanwhile = this.meanwhile
    this.meanwhile = null
    await meanwhile?.()
    if (this.next === 'silence') {
      this.next = null
      return new Response('Bad Gateway', { status: 502 })
    }
    return reply(answerTo('send', [ok], [packageOf({ id: this.id(), code: 'I000' })]))
  }
}
