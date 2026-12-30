import { deflateSync } from 'node:zlib'
import { escapeXml } from '../xml.ts'

/** sRGB colour profile, Compact-ICC-Profiles by Clinton Ingram, CC0. */
const srgb = 'AAAC4GxjbXMCEAAAbW50clJHQiBYWVogB+IAAwAUAAkADgAdYWNzcE1TRlQAAAAAc2F3c2N0cmwAAAAAAAAAAAAAAAAAAPbWAAEAAAAA0y1oYW5kk7I0qQ6wIoqY/Zqvo2eJmwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJZGVzYwAAAPAAAABfY3BydAAAAQwAAAAMd3RwdAAAARgAAAAUclhZWgAAASwAAAAUZ1hZWgAAAUAAAAAUYlhZWgAAAVQAAAAUclRSQwAAAWgAAAF4Z1RSQwAAAWgAAAF4YlRSQwAAAWgAAAF4ZGVzYwAAAAAAAAAFc1JHQgAAAAAAAAAAAAAAAHRleHQAAAAAQ0MwAFhZWiAAAAAAAADzVAABAAAAARbJWFlaIAAAAAAAAG+gAAA48gAAA49YWVogAAAAAAAAYpYAALeJAAAY2lhZWiAAAAAAAAAkoAAAD4UAALbEY3VydgAAAAAAAAC2AAAAHAA4AFQAcACMAKgAxADhAQABIgFGAW0BlQHBAfACIAJVAosCxAMBAz8DggPGBA4EWQSnBPkFTAWkBf4GXAa+ByEHigf0CGMI1QlJCcMKPwq/C0ILyQxUDOENdA4JDqIPQA/gEIURLRHaEooTPhP2FLIVcRY2Fv0XyhiZGW4aRhsiHAMc5x3QHr0friCkIZ4inCOfJKUlsSbAJ9Uo7SoKKyssUS18Lqov3jEWMlIzlDTZNiQ3czjGOiA7fDzfPkU/sEEhQpZEEEWPRxJIm0ooS7tNUU7uUI9SNVPgVZBXRVkAWr5chF5MYBth72PHZaZniWlxa19tUW9KcUZzSnVRd155cXuIfaZ/yIHwhB6GUIiJisWNCY9RkZ+T85ZLmKubDp14n+eiW6TWp1ap26xnrvexj7Qqtsy5dLwhvtXBjcRMxxDJ2syrz3/SXNU92CTbEt4E4P7j/OcB6gztHPA081D2c/mb/Mr//w=='

const latin = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1')
const hex = (text: string) => `<feff${Buffer.from(text, 'utf16le').swap16().toString('hex')}>`
const tagOf = (xml: string, tag: string) => (xml.match(new RegExp(`<ram:${tag}>([^<]*)<`))?.[1] ?? '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

const property = (name: string, description: string) =>
  `<rdf:li rdf:parseType="Resource"><pdfaProperty:name>${name}</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>${description}</pdfaProperty:description></rdf:li>`

function xmp(o: { title: string; author: string; file: string; level: string; at: string }): string {
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"><pdfaid:part>3</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance></rdf:Description>
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:format>application/pdf</dc:format><dc:title><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(o.title)}</rdf:li></rdf:Alt></dc:title><dc:creator><rdf:Seq><rdf:li>${escapeXml(o.author)}</rdf:li></rdf:Seq></dc:creator></rdf:Description>
<rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" xmlns:xmp="http://ns.adobe.com/xap/1.0/"><pdf:Producer>OpenKanzlei</pdf:Producer><xmp:CreatorTool>OpenKanzlei</xmp:CreatorTool><xmp:CreateDate>${o.at}</xmp:CreateDate><xmp:ModifyDate>${o.at}</xmp:ModifyDate></rdf:Description>
<rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#"><pdfaExtension:schemas><rdf:Bag><rdf:li rdf:parseType="Resource"><pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema><pdfaSchema:namespaceURI>urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#</pdfaSchema:namespaceURI><pdfaSchema:prefix>fx</pdfaSchema:prefix><pdfaSchema:property><rdf:Seq>${property('DocumentFileName', 'The name of the embedded XML document')}${property('DocumentType', 'The type of the hybrid document in capital letters, e.g. INVOICE or ORDER')}${property('Version', 'The actual version of the standard applying to the embedded XML document')}${property('ConformanceLevel', 'The conformance level of the embedded XML document')}</rdf:Seq></pdfaSchema:property></rdf:li></rdf:Bag></pdfaExtension:schemas></rdf:Description>
<rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#"><fx:DocumentType>INVOICE</fx:DocumentType><fx:DocumentFileName>${o.file}</fx:DocumentFileName><fx:Version>${o.level === 'XRECHNUNG' ? '3.0' : '1.0'}</fx:Version><fx:ConformanceLevel>${o.level}</fx:ConformanceLevel></rdf:Description>
</rdf:RDF></x:xmpmeta>
<?xpacket end="w"?>`
}

/**
 * Turns a PDF from pdf.ts into a ZUGFeRD invoice in PDF/A-3b with the XML inside. Objects are appended as an
 * incremental update, so the pages stay byte for byte as rendered. Works for files with a plain cross-reference
 * table, embedded fonts and RGB colours, which is what pdfkit writes. Links in the document would break PDF/A.
 */
export function embedZugferd(pdf: Uint8Array, xml: string, now = new Date()): Uint8Array {
  const text = latin(pdf)
  const trailer = text.slice(text.lastIndexOf('trailer'))
  const previous = Number(trailer.match(/startxref\s+(\d+)/)?.[1])
  const size = Number(trailer.match(/\/Size (\d+)/)?.[1])
  const root = Number(trailer.match(/\/Root (\d+) 0 R/)?.[1])
  const catalog = text.slice(text.lastIndexOf(`\n${root} 0 obj\n<<`)).match(/obj\n<<\n([\s\S]*?)\n>>\nendobj/)?.[1]
  if (!previous || !size || !catalog) throw new Error('This PDF does not come from pdfkit')

  const xrechnung = xml.includes('xrechnung')
  const file = xrechnung ? 'xrechnung.xml' : 'factur-x.xml'
  const number = tagOf(xml.slice(xml.indexOf('<rsm:ExchangedDocument>')), 'ID')
  const author = tagOf(xml.slice(xml.indexOf('<ram:SellerTradeParty>')), 'Name')
  const title = `Rechnung ${number}`
  const at = `${now.toISOString().slice(0, 19)}Z`
  const pdfDate = `(D:${at.replace(/[-:TZ]/g, '')}Z)`
  const data = Buffer.from(xml, 'utf8')

  const parts: Buffer[] = [Buffer.from(pdf), Buffer.from('\n')]
  let offset = pdf.byteLength + 1
  const offsets = new Map<number, number>()
  const write = (id: number, dictionary: string, stream?: Buffer) => {
    offsets.set(id, offset)
    const chunk = Buffer.concat([Buffer.from(`${id} 0 obj\n<<${dictionary}${stream ? ` /Length ${stream.length}` : ''}>>\n`, 'latin1'), ...(stream ? [Buffer.from('stream\n'), stream, Buffer.from('\nendstream\n')] : []), Buffer.from('endobj\n')])
    parts.push(chunk)
    offset += chunk.length
  }
  const [embedded, spec, icc, metadata, info] = [size, size + 1, size + 2, size + 3, size + 4]
  write(embedded, `/Type /EmbeddedFile /Subtype /text#2Fxml /Filter /FlateDecode /Params <</Size ${data.length} /ModDate ${pdfDate} /CreationDate ${pdfDate}>>`, deflateSync(data))
  write(spec, `/Type /Filespec /F (${file}) /UF (${file}) /Desc ${hex('Rechnungsdaten im Format ZUGFeRD/Factur-X')} /AFRelationship /Alternative /EF <</F ${embedded} 0 R /UF ${embedded} 0 R>>`)
  write(icc, '/N 3 /Filter /FlateDecode', deflateSync(Buffer.from(srgb, 'base64')))
  write(metadata, '/Type /Metadata /Subtype /XML', Buffer.from(xmp({ title, author, file, level: xrechnung ? 'XRECHNUNG' : 'EN 16931', at }), 'utf8'))
  write(info, `/Title ${hex(title)} /Author ${hex(author)} /Creator (OpenKanzlei) /Producer (OpenKanzlei) /CreationDate ${pdfDate} /ModDate ${pdfDate}`)
  const kept = catalog.replace(/\/Names \d+ 0 R\n?/, '').replace(/\/(Lang|Metadata|OutputIntents|AF)\b.*\n?/g, '')
  write(root, `${kept} /Lang (de-DE) /Names <</EmbeddedFiles <</Names [(${file}) ${spec} 0 R]>>>> /AF [${spec} 0 R] /Metadata ${metadata} 0 R /OutputIntents [<</Type /OutputIntent /S /GTS_PDFA1 /OutputConditionIdentifier (sRGB) /Info (sRGB IEC61966-2.1) /DestOutputProfile ${icc} 0 R>>]`)

  const entry = (id: number) => `${String(offsets.get(id)).padStart(10, '0')} 00000 n \n`
  const id = trailer.match(/\/ID \[<([0-9a-f]+)>/i)?.[1] ?? crypto.randomUUID().replaceAll('-', '')
  const table = `xref\n${root} 1\n${entry(root)}${size} 5\n${[embedded, spec, icc, metadata, info].map(entry).join('')}`
  parts.push(Buffer.from(`${table}trailer\n<</Size ${size + 5} /Root ${root} 0 R /Info ${info} 0 R /Prev ${previous} /ID [<${id}> <${crypto.randomUUID().replaceAll('-', '')}>]>>\nstartxref\n${offset}\n%%EOF\n`))
  return new Uint8Array(Buffer.concat(parts))
}
