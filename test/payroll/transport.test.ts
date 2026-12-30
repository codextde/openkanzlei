import { describe, expect, test } from 'bun:test'
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { zipSync } from 'fflate'
import { unzip } from '../../src/core/payroll/transport/cms.ts'
import { askMessage, type Head, parts, readExtra, receiptMessage, sendMessage } from '../../src/core/payroll/transport/extra.ts'
import { type Order, orderRecord, transferName } from '../../src/core/payroll/transport/orderRecord.ts'
import { wayOf, withApproval } from '../../src/core/payroll/transport/procedures.ts'
import { answerTo, packageOf } from './communicationServer.ts'

describe('Auftragssatz, Anlage 2 der Gemeinsamen Grundsätze Technik', () => {
  const order: Order = { mark: 'EDUA0', transfer: 1007, file: 12, sender: '12345671', receiver: '15027365', created: '2027-01-04T09:05:03', plainSize: 1349, size: 4223, zipped: true, mail: 'lohn@kanzlei.example' }
  const record = orderRecord(order)
  const at = (from: number, to: number) => record.slice(from - 1, to)

  test('348 Zeichen, jedes Feld an seiner Stelle', () => {
    expect(record).toHaveLength(348)
    // Positions out of the tables of chapter 2.
    const fields: [number, number, string][] = [
      [1, 6, '500000'], [7, 8, '01'], [9, 16, '00000348'], [17, 19, '000'], [20, 24, 'EDUA0'], [25, 27, '007'], [28, 32, '     '], [33, 47, '12345671       '], [48, 62, '12345671       '], [63, 77, '15027365       '], [78, 92, '15027365       '],
      [93, 98, '000000'], [99, 104, '000000'], [105, 115, 'EDUA0000012'], [116, 129, '20270104090503'], [130, 143, '20270104090503'], [144, 157, '00000000000000'], [158, 171, '00000000000000'], [172, 177, '000000'], [178, 178, '0'],
      [179, 190, '000000001349'], [191, 202, '000000004223'], [203, 204, 'I1'], [205, 206, '02'], [207, 208, '03'], [209, 210, '03'], [211, 213, '   '], [214, 218, '00000'], [219, 226, '00000000'], [227, 227, ' '], [228, 229, '00'], [230, 230, '0'], [231, 240, '0000000000'],
      [241, 246, '000000'], [247, 274, ' '.repeat(28)], [275, 344, 'lohn@kanzlei.example'.padEnd(70)], [345, 348, '    '],
    ]
    for (const [from, to, value] of fields) expect([from, at(from, to)]).toEqual([from, value])
    expect(fields.reduce((n, [from, to]) => n + to - from + 1, 0)).toBe(348)
  })
  test('ohne Kompression, Name der Transferdatei', () => {
    expect(orderRecord({ ...order, zipped: false }).slice(204, 206)).toBe('00')
    expect(transferName(order)).toBe('EDUA0007')
  })
})

describe('Verfahrenskennungen und Weg, Anlagen 4, 13 und 17', () => {
  test('Sofortmeldung, Versicherungsnummer und A1 der Rentenversicherung gehen an deren Server', () => {
    expect(wayOf('notices', '15027365')).toEqual({ code: 'DUA', server: 'gkv' })
    expect(wayOf('instant', '66667777')).toEqual({ code: 'DUA', server: 'dsrv' })
    expect(wayOf('numberQuery', '66667777')).toEqual({ code: 'DSV', server: 'dsrv' })
    expect(wayOf('a1', '66667777')).toEqual({ code: 'A1A', server: 'dsrv' })
    expect(wayOf('a1', '15027365')).toEqual({ code: 'A1A', server: 'gkv' })
    expect(wayOf('statement', '15027365')).toEqual({ code: 'BNA', server: 'gkv' })
    expect(wayOf('payData', '66667777')).toEqual({ code: 'ARV', server: 'dsrv' })
  })
  test('Nummern der ITSG: im Kopf und je Datensatz, mit dem Namen des Verfahrens', () => {
    const own = { product: '7654321', modification: '12345678' }
    const text = withApproval('<a><Kommunikationsdaten><x/></Kommunikationsdaten><n:Datum_Erstellung>2027</n:Datum_Erstellung>\n<n:Datensatz_ID>1</n:Datensatz_ID><m:Datum_Erstellung>2027</m:Datum_Erstellung><m:Datensatz_Id>1</m:Datensatz_Id><Datum_Erstellung>2027</Datum_Erstellung></a>', own)
    expect(text).toContain('<Kommunikationsdaten><Prod_ID>7654321</Prod_ID><Mod_ID>12345678</Mod_ID><x/>')
    expect(text).toContain('<n:Prod_ID>7654321</n:Prod_ID><n:Mod_ID>12345678</n:Mod_ID>\n<n:Datensatz_ID>')
    expect(text).toContain('<m:Produkt_Identifier>7654321</m:Produkt_Identifier><m:Modifikations_Identifier>12345678</m:Modifikations_Identifier><m:Datensatz_Id>')
    expect(text.match(/7654321/g)).toHaveLength(3)
  })
})

const head: Head = { server: 'gkv', sender: '12345671', request: 'r-1', created: '2027-01-04T09:05:03', test: true, product: 'OpenKanzlei 1.0' }
const parcel = { receiver: '15027365', request: 'p-1', code: 'DUA', name: 'TDUA0000012', mail: 'lohn@kanzlei.example', plainSize: 9, zipped: true, data: Uint8Array.from([48, 13, 10, 13, 10, 45, 45]) }
const xmlOf = (m: { type: string; body: Uint8Array }) => Buffer.from(parts(m.type, m.body).get('')!).toString('latin1')

describe('eXTra 1.5, gemeinsame Profilierung SV/1.0', () => {
  test('Senden: MTOM mit der Datei als eigenem Teil', () => {
    const m = sendMessage(head, parcel)
    expect(m.type).toMatch(/^multipart\/related; /)
    const found = parts(m.type, m.body)
    expect(Buffer.compare(found.get('file-p-1')!, parcel.data)).toBe(0)
    const xml = xmlOf(m)
    for (const s of ['<xcpt:ReceiverID>19878051</xcpt:ReceiverID>', '<xcpt:ReceiverID>15027365</xcpt:ReceiverID>', '<xcpt:Procedure>DUA</xcpt:Procedure>', 'test/PROCESS', 'compression/GZIP', '<inc:Include href="cid:file-p-1"/>', 'name="TDUA0000012"']) expect(xml).toContain(s)
    expect(xmlOf(sendMessage({ ...head, test: false }, parcel))).toContain('test/NONE')
  })

  test('Antworten: Annahme, nichts da, Datei, technischer Fehler', () => {
    const sent = answerTo('send', [{ code: 'I000', text: 'angenommen' }], [packageOf({ id: '20270104090503520001124', code: 'I000' })])
    expect(readExtra(sent.type, sent.body)).toMatchObject({ flags: [{ code: 'I000' }], packages: [{ trackingId: '20270104090503520001124', data: null }] })
    const none = answerTo('ask', [{ code: 'I001', text: 'Keine Daten vorhanden' }], [])
    expect(readExtra(none.type, none.body)).toEqual({ flags: [{ code: 'I001', text: 'Keine Daten vorhanden' }], packages: [] })
    const got = answerTo('ask', [{ code: 'I000', text: 'ok' }], [packageOf({ id: '1', code: 'I000', name: 'ESAG0000003', data: parcel.data }), packageOf({ id: '2', code: 'E410', text: 'Datei konnte nicht entschlüsselt werden.', name: 'EDUA0000012' })])
    const read = readExtra(got.type, got.body)
    expect(Buffer.compare(read.packages[0]!.data!, parcel.data)).toBe(0)
    expect(read.packages[1]).toMatchObject({ trackingId: '2', name: 'EDUA0000012', data: null, flags: [{ code: 'E410', text: 'Datei konnte nicht entschlüsselt werden.' }] })
  })

  test('Fehler des Servers und kaputte Antworten werden zu einem Satz', () => {
    const wrap = (inner: string) => Buffer.from(`<?xml version="1.0" encoding="iso-8859-1"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>${inner}</s:Body></s:Envelope>`, 'latin1')
    const error = '<x:ExtraError xmlns:x="http://www.extra-standard.de/namespace/service/1" xmlns:c="http://www.extra-standard.de/namespace/components/1" version="1.0"><c:Report><c:Flag><c:Code>E202</c:Code><c:Text>Fehler bei der Validierung</c:Text></c:Flag></c:Report></x:ExtraError>'
    expect(() => readExtra('text/xml', wrap(error))).toThrow('Fehler bei der Validierung (E202)')
    expect(() => readExtra('text/xml', wrap(`<s:Fault><faultcode>s:Client</faultcode><faultstring>Zertifikat unbekannt</faultstring></s:Fault>`))).toThrow('Zertifikat unbekannt')
    expect(() => readExtra('text/xml', wrap(`<s:Fault><faultstring>x</faultstring><detail>${error}</detail></s:Fault>`))).toThrow('E202')
    expect(() => readExtra('text/html', Buffer.from('<html>502</html>'))).toThrow('nicht lesbar')
    expect(() => readExtra('multipart/related; boundary=x', Buffer.from('--x'))).toThrow('nicht lesbar')
    const lost = answerTo('ask', [{ code: 'I000', text: 'ok' }], [packageOf({ id: '1', code: 'I000', name: 'ESAG0000003', data: parcel.data })])
    expect(() => readExtra('text/xml', parts(lost.type, lost.body).get('')!)).toThrow('fehlt eine Datei')
  })

  test('gzip, ZIP und ungepackt', () => {
    const text = Buffer.from('VOSZ')
    for (const packed of [gzipSync(text), zipSync({ a: text }), text]) expect(Buffer.from(unzip(packed)).toString()).toBe('VOSZ')
  })
})

/** The schemas may not be passed on. SV_XSD names the folder "xsd_mtom" out of the file for Anlage 13. */
const schemas = process.env.SV_XSD
describe.skipIf(!schemas || !existsSync(schemas) || !Bun.which('xmllint'))('Gegen die Schemas 1.0.2 der ITSG', () => {
  const check = (xml: string, schema: string, folder = schemas!) => {
    const path = join(mkdtempSync(join(tmpdir(), 'extra-')), 'message.xml')
    writeFileSync(path, Buffer.from(xml, 'latin1'))
    expect(Bun.spawnSync(['xmllint', '--nonet', '--noout', '--schema', join(folder, schema), path]).stderr.toString()).toContain('validates')
  }
  test('alle Nachrichten und die Annahmebestätigung des nachgestellten Servers', () => {
    for (const h of [head, { ...head, server: 'dsrv' as const, test: false }]) {
      check(xmlOf(sendMessage(h, parcel)), 'Senden-request-envelope-1.0.2.xsd')
      check(xmlOf(askMessage(h, null)), 'Statusanfrage-request-envelope-1.0.2.xsd')
      check(xmlOf(askMessage(h, 'EAS')), 'Statusanfrage-request-envelope-1.0.2.xsd')
      check(xmlOf(receiptMessage(h, ['20191022110011520001124', '20191022110011520001125'])), 'Empfangsquittung-request-envelope-1.0.2.xsd')
    }
    check(xmlOf(answerTo('send', [{ code: 'I000', text: 'ok' }], [packageOf({ id: '20191022110011520001124', code: 'I000' })])), 'Senden-response-envelope-1.0.2.xsd')
  })
  // As published it does not compile: ContactsType prohibits the attribute "version" and still gives it a type of its own.
  test('Antwort auf die Statusanfrage, gegen eine Kopie des Schemas ohne diese Stelle', () => {
    const folder = mkdtempSync(join(tmpdir(), 'extra-xsd-'))
    cpSync(schemas!, folder, { recursive: true })
    const at = join(folder, 'Statusanfrage_res-plugins-1.0.2.xsd')
    const text = readFileSync(at, 'utf8')
    const mended = text.replace(/<xs:attribute name="version" use="prohibited">[\s\S]*?<\/xs:attribute>/, '')
    expect(mended).not.toBe(text)
    writeFileSync(at, mended)
    const file = (id: string) => packageOf({ id, of: '20191022110011520001124', code: 'I000', name: 'EDUA0000012', data: parcel.data })
    for (const list of [[], [file('20191022110011520001125')]]) check(xmlOf(answerTo('ask', [{ code: list.length ? 'I000' : 'I001', text: 'ok' }], list)), 'Statusanfrage-response-envelope-1.0.2.xsd', folder)
  })
})
