import { decimal } from './decimal.ts'
import { tidy } from './model.ts'
import type { Finding } from './rule.ts'
import { ciiTypes, leafTypes, ublTypes } from './schema-data.ts'
import { pathOf, type XmlElement } from './xml.ts'

/**
 * What the XML schemas of UBL 2.1 and CII D16B ask for: known elements in their order, not too few and not too many,
 * values of the right type, known attributes. The official validator stops here, before any business rule. The number of
 * earlier invoices is left to validate.ts, because ZUGFeRD allows more of them than CII D16B.
 */
interface Child {
  name: string
  min: number
  max: number
  type: string
}
interface Group {
  children: Child[]
  /** One of the children instead of all in order. */
  choice: boolean
}
interface Leaf {
  base: string
  attributes: Map<string, { required: boolean; fixed: string | null }>
}

const leaves = new Map(leafTypes.trim().split('\n').map((text): [string, Leaf] => {
  const [name = '', base = '', ...rest] = text.split(' ')
  const attributes = rest.join(' ').split(',').filter(Boolean).map((a) => [a.replace(/[!=].*$/, ''), { required: a.endsWith('!'), fixed: a.includes('=') ? a.slice(a.indexOf('=') + 1) : null }] as const)
  return [name, { base, attributes: new Map(attributes) }]
}))
const read = (text: string) => new Map(text.trim().split('\n').map((line): [string, Group] => {
  const [name = '', ...children] = line.split(' ')
  return [name.replace('|', ''), {
    choice: name.endsWith('|'), children: children.map((child) => {
      const [, own = '', occurs = '', type = ''] = /^(\w+)([?*+]?):(\w+)$/.exec(child) ?? []
      return { name: own, min: occurs === '?' || occurs === '*' ? 0 : 1, max: occurs === '*' || occurs === '+' ? Number.POSITIVE_INFINITY : 1, type }
    }),
  }]
}))
const tables: Partial<Record<'ubl' | 'cii', Map<string, Group>>> = {}
const table = (syntax: 'ubl' | 'cii') => (tables[syntax] ??= read(syntax === 'ubl' ? ublTypes : ciiTypes))

const ublSpace = (part: string) => `urn:oasis:names:specification:ubl:schema:xsd:${part}-2`
const ciiSpace = (part: string) => `urn:un:unece:uncefact:data:standard:${part}:100`
/** In UBL the kind of element decides on the namespace, in CII the element around it. */
function spaceOf(syntax: 'ubl' | 'cii', parent: string, child: Child): string {
  if (syntax === 'ubl') return ublSpace(child.type === 'any' ? 'CommonExtensionComponents' : leaves.has(child.type) ? 'CommonBasicComponents' : 'CommonAggregateComponents')
  if (parent === 'CrossIndustryInvoice') return ciiSpace('CrossIndustryInvoice')
  return ciiSpace(parent === 'FormattedDateTime' ? 'QualifiedDataType' : ['DateTime', 'Date', 'Indicator'].includes(parent) ? 'UnqualifiedDataType' : 'ReusableAggregateBusinessInformationEntity')
}

const zone = '(Z|[+-]\\d{2}:\\d{2})?'
const day = new RegExp(`^(-?\\d{4,})-(\\d{2})-(\\d{2})${zone}$`)
function isDay(text: string): boolean {
  const [, year, month, date] = day.exec(text) ?? []
  if (!year) return false
  const leap = Number(year) % 4 === 0 && (Number(year) % 100 !== 0 || Number(year) % 400 === 0)
  return Number(date) >= 1 && Number(date) <= ([31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][Number(month) - 1] ?? 0)
}
const time = new RegExp(`^(([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(\\.\\d+)?|24:00:00)${zone}$`)
const values: Record<string, { ok: (text: string) => boolean; expected: string }> = {
  decimal: { ok: (text) => decimal(text) !== null, expected: 'eine Zahl mit Punkt als Komma, zum Beispiel 1234.50' },
  date: { ok: isDay, expected: 'ein Datum in der Form JJJJ-MM-TT' },
  time: { ok: (text) => time.test(text), expected: 'eine Uhrzeit in der Form HH:MM:SS' },
  dateTime: { ok: (text) => isDay(text.split('T')[0]!) && time.test(text.split('T')[1] ?? ''), expected: 'Datum und Uhrzeit in der Form JJJJ-MM-TTTHH:MM:SS' },
  boolean: { ok: (text) => ['true', 'false', '1', '0'].includes(text), expected: 'true oder false' },
  base64Binary: { ok: (text) => /^[A-Za-z0-9+/]*={0,2}$/.test(text.replaceAll(' ', '')) && text.replaceAll(' ', '').length % 4 === 0, expected: 'eine Datei in der Schreibweise Base64' },
}

export function schema(syntax: 'ubl' | 'cii', root: XmlElement, findings: Finding[]): void {
  const types = table(syntax)
  const report = (node: XmlElement, message: string, attribute = '') => void findings.push({ rule: 'XSD', severity: 'error', message, path: pathOf(node) + (attribute && `/@${attribute}`) })
  const stack: [XmlElement, string][] = [[root, root.name]]
  for (let next = stack.pop(); next; next = stack.pop()) {
    const [node, type] = next
    const leaf = leaves.get(type)
    if (leaf) {
      value(node, leaf, report)
      continue
    }
    const group = types.get(type)
    // Extensions may carry anything.
    if (!group) continue
    if (tidy(node.text)) report(node, `Direkt im Element ${node.name} steht Text („${tidy(node.text).slice(0, 30)}“). Dort sind nur weitere Elemente erlaubt.`)
    for (const attribute of Object.keys(node.attrs)) report(node, `Das Attribut ${attribute} ist am Element ${node.name} nicht erlaubt. Bitte weglassen.`, attribute)
    const problem = order(node, group, (child) => spaceOf(syntax, type, child))
    if (problem) report(problem.node, problem.message)
    for (const child of node.children) {
      const known = group.children.find((c) => c.name === child.name && child.space === spaceOf(syntax, type, c))
      if (known) stack.push([child, known.type])
    }
  }
}

/** The first child that is unknown, out of order, missing or one too many. */
function order(node: XmlElement, { children, choice }: Group, spaceOfChild: (child: Child) => string): { node: XmlElement; message: string } | null {
  const position = (e: XmlElement) => children.findIndex((c) => c.name === e.name && e.space === spaceOfChild(c))
  let at = 0
  let count = 0
  for (const child of node.children) {
    const found = position(child)
    if (found < 0) return { node: child, message: `Das Element ${child.tag} ist in ${node.name} nicht bekannt. Bitte Schreibweise und Stelle prüfen.` }
    if (choice && node.children.length > 1) return { node: child, message: `In ${node.name} darf nur eines stehen: ${children.map((c) => c.name).join(' oder ')}.` }
    if (found < at) return { node: child, message: `Das Element ${child.name} steht in ${node.name} an falscher Stelle. Es gehört vor ${children[at]!.name}.` }
    if (found > at) {
      const missing = choice ? undefined : children.slice(at, found).find((c, i) => c.min > (i === 0 ? count : 0))
      if (missing) return { node: child, message: `Vor ${child.name} fehlt in ${node.name} das Element ${missing.name}.` }
      at = found
      count = 0
    }
    if (++count > children[at]!.max && !(child.name === 'InvoiceReferencedDocument' && node.name === 'ApplicableHeaderTradeSettlement')) return { node: child, message: `Das Element ${child.name} darf in ${node.name} nur einmal vorkommen.` }
  }
  const missing = choice ? (node.children.length ? undefined : children[0]) : children.slice(at).find((c, i) => c.min > (i === 0 ? count : 0))
  return missing ? { node, message: `In ${node.name} fehlt das Element ${missing.name}.` } : null
}

function value(node: XmlElement, leaf: Leaf, report: (node: XmlElement, message: string, attribute?: string) => void): void {
  const text = tidy(node.text)
  if (node.children[0]) report(node.children[0], `Im Element ${node.name} steht das Element ${node.children[0].name}. Dort ist nur Text erlaubt.`)
  else if (values[leaf.base]?.ok(text) === false) report(node, `Der Wert „${text.slice(0, 30)}“ im Element ${node.name} ist nicht gültig. Erwartet wird ${values[leaf.base]!.expected}.`)
  for (const [name, content] of Object.entries(node.attrs)) {
    const rule = leaf.attributes.get(name)
    if (!rule) report(node, `Das Attribut ${name} ist am Element ${node.name} nicht erlaubt. Bitte weglassen.`, name)
    else if (rule.fixed !== null && tidy(content) !== rule.fixed) report(node, `Das Attribut ${name} am Element ${node.name} muss „${rule.fixed}“ heißen oder wegbleiben.`, name)
  }
  for (const [name, { required }] of leaf.attributes) if (required && node.attrs[name] === undefined) report(node, `Am Element ${node.name} fehlt das Attribut ${name}.`)
}
