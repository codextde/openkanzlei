// bun test/invoicing/official/data.ts <folder of the KoSIT configuration>: writes schema-data.ts and code-lists.ts in
// src/core/einvoice/rules from the XML schemas and the code lists the official rules use. Run it for a new release.
import { join } from 'node:path'
import { XMLParser } from 'fast-xml-parser'

interface Attribute {
  name: string
  use?: string
  fixed?: string
}
interface Element {
  name?: string
  ref?: string
  type?: string
  minOccurs?: string
  maxOccurs?: string
  complexType?: Type[]
}
interface Type {
  name: string
  sequence?: { element?: Element[] }
  choice?: { element?: Element[] }[]
  simpleContent?: { extension?: Content; restriction?: Content }
}
interface Content {
  base: string
  attribute?: Attribute[]
}
interface Schema {
  element?: Element[]
  complexType?: Type[]
}

const folder = process.argv[2]
if (!folder) throw new Error('Ordner der KoSIT-Konfiguration angeben')
const parser = new XMLParser({ removeNSPrefix: true, ignoreAttributes: false, attributeNamePrefix: '', parseAttributeValue: false, isArray: (name) => ['element', 'complexType', 'attribute', 'choice'].includes(name) })
const read = async (path: string): Promise<Schema> => ((await parser.parse(await Bun.file(join(folder, 'resources', path)).text())) as { schema: Schema }).schema
const plain = (name: string) => name.replace(/^.*:/, '')
const occurs = (e: Element) => (e.maxOccurs === 'unbounded' ? (e.minOccurs === '0' ? '*' : '+') : e.minOccurs === '0' ? '?' : '')

/** "decimal currencyID!,listID=6": the XSD base and the attributes; ! means required. */
function leaf(name: string, types: Map<string, Type>): string {
  const attributes = new Map<string, string>()
  let base = name
  for (;;) {
    const content = types.get(base)?.simpleContent
    const next = content?.extension ?? content?.restriction
    if (!next) break
    for (const a of next.attribute ?? []) if (!attributes.has(a.name)) attributes.set(a.name, `${a.name}${a.use === 'required' ? '!' : ''}${a.fixed ? `=${a.fixed}` : ''}`)
    base = next.base
  }
  const xsd = plain(base).replace(/^(.*ContentType|normalizedString|token)$/, 'string')
  return `${xsd} ${[...attributes.values()].join(',')}`.trim()
}

const short = new Map<string, string>()
/** Every distinct leaf type gets a short name of its own. */
const shorten = (definition: string): string => {
  if (!short.has(definition)) short.set(definition, `${definition.split(' ')[0]!.slice(0, 1)}${short.size}`)
  return short.get(definition)!
}

async function ubl(): Promise<string> {
  const common = 'ubl/2.1/xsd/common/UBL-'
  const [aggregates, basics, unqualified, qualified, invoice, creditNote] = await Promise.all([read(`${common}CommonAggregateComponents-2.1.xsd`), read(`${common}CommonBasicComponents-2.1.xsd`), read(`${common}UnqualifiedDataTypes-2.1.xsd`), read(`${common}QualifiedDataTypes-2.1.xsd`), read('ubl/2.1/xsd/maindoc/UBL-Invoice-2.1.xsd'), read('ubl/2.1/xsd/maindoc/UBL-CreditNote-2.1.xsd')])
  const core = await read('ubl/2.1/xsd/common/CCTS_CCT_SchemaModule-2.1.xsd')
  // Several schemas have a type "AmountType"; the prefix keeps them apart.
  const leaves = new Map<string, Type>()
  for (const [prefix, schema] of [['', basics], ['udt:', unqualified], ['qdt:', qualified], ['ccts-cct:', core]] as const) for (const t of schema.complexType ?? []) leaves.set(prefix + t.name, t)
  const types = new Map([...aggregates.complexType!, ...invoice.complexType!, ...creditNote.complexType!].map((t) => [t.name, t]))
  const elements = new Map(aggregates.element!.map((e) => [e.name!, e.type!]))
  const basic = new Map(basics.element!.map((e) => [e.name!, e.type!]))
  const lines: string[] = []
  const done = new Set<string>()
  const add = (name: string): void => {
    if (done.has(name)) return
    done.add(name)
    const children = types.get(name)!.sequence!.element!.map((e) => {
      const child = plain(e.ref!)
      if (e.ref!.startsWith('ext:')) return `${child}${occurs(e)}:any`
      if (e.ref!.startsWith('cbc:')) return `${child}${occurs(e)}:${shorten(leaf(basic.get(child)!, leaves))}`
      return `${child}${occurs(e)}:${elements.get(child)!.replace(/Type$/, '')}`
    })
    lines.push(`${name.replace(/Type$/, '')} ${children.join(' ')}`)
    for (const e of types.get(name)!.sequence!.element!) if (e.ref!.startsWith('cac:')) add(elements.get(plain(e.ref!))!)
  }
  add('InvoiceType')
  add('CreditNoteType')
  return lines.join('\n')
}

async function cii(): Promise<string> {
  const path = 'cii/16b/xsd/CrossIndustryInvoice_'
  const [root, aggregates, qualified, unqualified] = await Promise.all([read(`${path}100pD16B.xsd`), read(`${path}ReusableAggregateBusinessInformationEntity_100pD16B.xsd`), read(`${path}QualifiedDataType_100pD16B.xsd`), read(`${path}UnqualifiedDataType_100pD16B.xsd`)])
  const leaves = new Map<string, Type>([...unqualified.complexType!.map((t) => [`udt:${t.name}`, t] as const), ...qualified.complexType!.map((t) => [`qdt:${t.name}`, t] as const)])
  const types = new Map([...root.complexType!, ...aggregates.complexType!].map((t) => [t.name, t]))
  const lines: string[] = []
  const typeOf = (e: Element): string => {
    if (e.type?.startsWith('ram:')) return plain(e.type).replace(/Type$/, '')
    if (e.type?.startsWith('xsd:')) return shorten(plain(e.type))
    const type = leaves.get(e.type!)!
    if (type.simpleContent) return shorten(leaf(e.type!, leaves))
    // Dates and indicators: one of two elements, or a date with a format of its own.
    const own = type.name.replace(/Type$/, '')
    if (!lines.some((l) => l.startsWith(`${own} `) || l.startsWith(`${own}| `))) {
      const children = (type.sequence?.element ?? type.choice![0]!.element!).map((c) => `${c.name}:${c.complexType ? shorten(`string ${c.complexType[0]!.simpleContent!.extension!.attribute!.map((a) => a.name).join(',')}`) : typeOf(c)}`)
      lines.push(`${own}${type.choice ? '|' : ''} ${children.join(' ')}`)
    }
    return own
  }
  const done = new Set<string>()
  const add = (name: string): void => {
    if (done.has(name)) return
    done.add(name)
    const children = types.get(name)!.sequence!.element!
    lines.push(`${name.replace(/Type$/, '')} ${children.map((e) => `${e.name}${occurs(e)}:${typeOf(e)}`).join(' ')}`)
    for (const e of children) if (e.type?.startsWith('ram:')) add(plain(e.type))
  }
  add('CrossIndustryInvoiceType')
  return lines.join('\n')
}

const [ublText, ciiText] = [await ubl(), await cii()]
const target = (name: string) => join(import.meta.dir, '../../../src/core/einvoice/rules', name)
await Bun.write(target('schema-data.ts'), `// Written by test/invoicing/official/data.ts, do not edit.
// Names, order and occurrence of the elements in UBL 2.1 (Copyright (c) OASIS Open 2013) and in the UN/CEFACT SCRDM
// Cross Industry Invoice D16B, uncoupled (Copyright (C) UN/CEFACT 2016), as far as an invoice can reach them.
// One line per type: "Name Child?:Type". ? none or one, * any number, + one or more, | one of the children.

/** Data types: XSD base and allowed attributes, separated by commas; ! required, = fixed value. */
export const leafTypes = \`
${[...short].map(([definition, name]) => `${name} ${definition}`).join('\n')}\`

export const ublTypes = \`
${ublText}\`

export const ciiTypes = \`
${ciiText}\`
`)
console.log(`${short.size} Datentypen, UBL ${ublText.length}, CII ${ciiText.length} Zeichen`)

/** The codes a rule accepts, in the order of the release; `index` when it knows more than one list. */
async function codes(syntax: 'ubl' | 'cii', rule: string, index = 0): Promise<string[]> {
  const text = await Bun.file(join(folder!, 'resources', syntax === 'ubl' ? 'ubl/2.1/xsl/EN16931-UBL-validation.xsl' : 'cii/16b/xsl/EN16931-CII-validation.xsl')).text()
  const test = new RegExp(`id="${rule}">\\s*<xsl:attribute name="test">([\\s\\S]*?)</xsl:attribute>`).exec(text)?.[1] ?? ''
  const list = [...test.matchAll(/contains\(\s*'\s([^']*)'/g)][index]?.[1]
  if (!list) throw new Error(`${rule}: keine Codeliste gefunden`)
  return list.trim().split(/\s+/)
}
const known = new Set(await codes('ubl', 'BR-CL-08'))
const lists: [name: string, comment: string, codes: string[]][] = [
  ['invoiceTypes', 'UNTDID 1001, invoices', await codes('ubl', 'BR-CL-01')],
  ['creditNoteTypes', 'UNTDID 1001, credit notes', await codes('ubl', 'BR-CL-01', 1)],
  ['currencies', 'ISO 4217', await codes('ubl', 'BR-CL-04')],
  ['countries', 'ISO 3166-1 with 1A (Kosovo) and XI (Northern Ireland)', await codes('ubl', 'BR-CL-14')],
  ['references', 'UNTDID 1153, kinds of references', await codes('ubl', 'BR-CL-07')],
  ['subjects', 'UNTDID 4451, subjects of a note', await codes('ubl', 'BR-CL-08')],
  ['subjectsOnlyCii', 'UNTDID 4451, what only the CII rules accept', (await codes('cii', 'BR-CL-08')).filter((c) => !known.has(c))],
  ['identifierSchemes', 'ISO 6523 ICD', await codes('ubl', 'BR-CL-10')],
  ['addressSchemes', 'CEF EAS, kinds of electronic addresses', await codes('ubl', 'BR-CL-25')],
  ['itemClasses', 'UNTDID 7143, directories of articles', await codes('ubl', 'BR-CL-13')],
  ['paymentMeans', 'UNTDID 4461', await codes('ubl', 'BR-CL-16')],
  ['taxCategories', 'UNTDID 5305', await codes('ubl', 'BR-CL-17')],
  ['allowanceReasons', 'UNTDID 5189', await codes('ubl', 'BR-CL-19')],
  ['chargeReasons', 'UNTDID 7161', await codes('ubl', 'BR-CL-20')],
  ['exemptionReasons', 'CEF VATEX', await codes('ubl', 'BR-CL-22')],
  ['unitCodes', 'UN/ECE Recommendation 20 and 21', await codes('ubl', 'BR-CL-23')],
]
await Bun.write(target('code-lists.ts'), `// Written by test/invoicing/official/data.ts, do not edit.
// The codes of UN/CEFACT, ISO and the European Commission that EN 16931 allows, as of the CEN release in the KoSIT configuration.

${lists.map(([name, comment, list]) => `/** ${comment} */\nexport const ${name} = '${list.join(' ')}'`).join('\n')}
`)
console.log(lists.map(([name, , list]) => `${name} ${list.length}`).join(', '))
