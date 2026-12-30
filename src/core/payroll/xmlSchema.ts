import { XMLParser, XMLValidator } from 'fast-xml-parser'
import { isDate } from '../dates.ts'
import { el, xml, type XmlNode } from '../xml.ts'

/** Writes and checks XML records by a published schema that tools/svSchemas.ts turned into plain data. */
export interface SchemaText {
  is?: 'date' | 'dateTime' | 'integer' | 'decimal' | 'boolean'
  values?: string[]
  /** All of them have to fit. */
  patterns?: string[]
  length?: [number, number]
  digits?: number
  fraction?: number
  range?: [number, number]
}
interface Times { min?: 0; max?: number }
export interface SchemaElement extends Times {
  name: string
  space: number
  type?: string
  nil?: true
}
/** `all`: in this order; `one`: one of them. */
export type SchemaGroup = Times & ({ all: (SchemaElement | SchemaGroup)[]; one?: undefined } | { one: (SchemaElement | SchemaGroup)[]; all?: undefined })
export interface SchemaType {
  text?: SchemaText
  group?: SchemaGroup
  attrs?: { name: string; fixed?: string; min?: 0 }[]
}
export interface XmlSchema {
  root: SchemaElement
  spaces: string[]
  types: Record<string, SchemaType>
}
export type XmlInput = string | number | boolean | null | undefined | XmlInput[] | XmlFields
export interface XmlFields {
  [name: string]: XmlInput
}
export interface XmlFinding {
  path: string
  text: string
}

const isElement = (p: SchemaElement | SchemaGroup): p is SchemaElement => 'name' in p
const has = (v: XmlInput): boolean => (Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined && v !== '')
const isFields = (v: XmlInput): v is XmlFields => typeof v === 'object' && v !== null && !Array.isArray(v)

/** An element that is there and says that it has no value. */
export const nil: XmlFields = { '@nil': true }
/** Elements come out in the order of the schema, whatever the order of the values; "@name" gives an attribute. Unknown names are an error. */
export function writeXml(s: XmlSchema, values: XmlFields): string {
  const tag = (e: SchemaElement) => (e.space === s.root.space ? e.name : `n${e.space}:${e.name}`)
  const used = new Set<number>([s.root.space])
  let empty = false
  const node = (e: SchemaElement, v: XmlInput): XmlNode => {
    used.add(e.space)
    const type = e.type ? s.types[e.type]! : {}
    if (e.nil && v === nil) return (empty = true, el(tag(e), { 'xsi:nil': 'true' }))
    if (!isFields(v)) return el(tag(e), null, typeof v === 'boolean' ? String(v) : (v as string | number))
    const names = new Set<string>()
    const parts = (g: SchemaGroup): (XmlNode | XmlNode[])[] => (g.all ?? g.one).flatMap((p) => {
      if (!isElement(p)) return parts(p)
      names.add(p.name)
      const value = v[p.name]
      return has(value) ? (Array.isArray(value) ? value : [value]).map((x) => node(p, x)) : []
    })
    const children = type.group ? parts(type.group) : []
    for (const name of Object.keys(v)) if (!name.startsWith('@') && !names.has(name) && has(v[name])) throw new RangeError(`${e.name}: no element ${name}`)
    return el(tag(e), Object.fromEntries((type.attrs ?? []).map((a) => [a.name, a.fixed ?? (v[`@${a.name}`] as string | undefined)])), ...children)
  }
  const root = node(s.root, values)
  root.attrs = { ...Object.fromEntries([...used].sort((a, b) => a - b).map((n) => [n === s.root.space ? 'xmlns' : `xmlns:n${n}`, s.spaces[n]!])), ...(empty ? { 'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance' } : {}), ...root.attrs }
  return xml(root, 'ISO-8859-1')
}

type Raw = Record<string, unknown> & { ':@'?: Record<string, string> }
/** An element of a finished document. */
export interface XmlRead {
  name: string
  space: string
  attrs: Record<string, string>
  children: XmlRead[]
  text: string
}
const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: '', parseTagValue: false, parseAttributeValue: false, trimValues: false })
function read(list: Raw[], spaces: Record<string, string>): XmlRead[] {
  return list.flatMap((n): XmlRead[] => {
    const key = Object.keys(n).find((k) => k !== ':@')!
    if (key.startsWith('#') || key.startsWith('?')) return []
    const attrs = n[':@'] ?? {}
    const here = { ...spaces, ...Object.fromEntries(Object.entries(attrs).filter(([k]) => /^xmlns/.test(k)).map(([k, v]) => [k.slice(6), v])) }
    const [prefix, name] = key.includes(':') ? (key.split(':') as [string, string]) : ['', key]
    const inside = n[key] as Raw[]
    return [{ name, space: here[prefix] ?? '', attrs, children: read(inside, here), text: inside.map((c) => ('#text' in c ? String(c['#text']) : '')).join('') }]
  })
}

/** The parser alone passes over missing end tags, and speaks English. */
function parsed(document: string): Raw[] {
  try {
    if (XMLValidator.validate(document) === true) return parser.parse(document) as Raw[]
  } catch {}
  throw new Error('Diese XML-Datei ist beschädigt oder unvollständig.')
}
/** Null for a document that cannot be read. */
export function readXml(document: string): XmlRead | null {
  try {
    return read(parsed(document), {})[0] ?? null
  } catch {
    return null
  }
}
/** All elements of this name below, in their order. */
export const below = (e: XmlRead, name: string): XmlRead[] => e.children.flatMap((c) => [...(c.name === name ? [c] : []), ...below(c, name)])
/** Text of the first one, null when it is missing or empty. */
export const textBelow = (e: XmlRead, name: string): string | null => below(e, name)[0]?.text.trim() || null

/** What was read, as values that can be written again. */
export const fieldsOf = (e: XmlRead): XmlFields => Object.fromEntries([...Map.groupBy(e.children, (c) => c.name)].map(([name, list]) => [name, list.map((c) => (c.children.length ? fieldsOf(c) : c.text))]))

function textProblem(t: SchemaText, value: string): string | null {
  if (t.is === 'date' && !isDate(value)) return 'ist kein Datum'
  if (t.is === 'dateTime' && !(isDate(value.slice(0, 10)) && /^T([01]\d|2[0-3])(:[0-5]\d){2}(\.\d+)?(Z|[+-]\d\d:\d\d)?$/.test(value.slice(10)))) return 'ist kein Zeitpunkt'
  if (t.is === 'integer' && !/^[+-]?\d+$/.test(value)) return 'ist keine ganze Zahl'
  if (t.is === 'decimal' && !/^[+-]?\d+(\.\d+)?$/.test(value)) return 'ist keine Zahl'
  if (t.is === 'boolean' && !/^(true|false|0|1)$/.test(value)) return 'muss Ja oder Nein sein'
  if (t.values && !t.values.includes(value)) return `hat den unzulässigen Wert „${value}“`
  if (t.length && (value.length < t.length[0] || value.length > t.length[1])) return !value ? 'fehlt' : value.length < t.length[0] ? `hat weniger als ${t.length[0]} Zeichen` : `hat mehr als ${t.length[1]} Zeichen`
  if (t.patterns?.some((p) => !new RegExp(`^(?:${p})$`, /\\p\{/i.test(p) ? 'u' : '').test(value))) return `hat nicht die vorgeschriebene Form (${value})`
  if (t.digits && value.replace(/\D/g, '').length > t.digits) return `hat mehr als ${t.digits} Ziffern`
  if (t.fraction !== undefined && (value.split('.')[1]?.length ?? 0) > t.fraction) return `hat mehr als ${t.fraction} Nachkommastellen`
  if (t.range && (Number(value) < t.range[0] || Number(value) > t.range[1])) return `muss zwischen ${t.range[0]} und ${t.range[1]} liegen`
  return null
}

/** Reads a finished document and names every breach of the schema. */
export function checkXml(s: XmlSchema, document: string): { root: XmlRead | null; findings: XmlFinding[] } {
  const findings: XmlFinding[] = []
  const say = (path: string, text: string) => void findings.push({ path, text })
  const [root = null] = read(parsed(document), {})
  const fits = (e: SchemaElement, n: XmlRead | undefined) => n !== undefined && n.name === e.name && n.space === s.spaces[e.space]
  /** Whether the group can begin with this element. */
  const begins = (p: SchemaElement | SchemaGroup, n: XmlRead | undefined): boolean => {
    if (isElement(p)) return fits(p, n)
    if (p.one) return p.one.some((x) => begins(x, n))
    for (const x of p.all) {
      if (begins(x, n)) return true
      if (!optional(x)) return false
    }
    return false
  }
  const optional = (p: SchemaElement | SchemaGroup): boolean => p.min === 0 || (!isElement(p) && (p.one ? p.one.some(optional) : p.all.every(optional)))
  const first = (p: SchemaElement | SchemaGroup): string => (isElement(p) ? p.name : p.one ? p.one.map(first).join(' oder ') : first(p.all[0]!))
  const element = (e: SchemaElement, n: XmlRead, path: string) => {
    const type = e.type ? s.types[e.type]! : {}
    for (const a of type.attrs ?? []) if (a.fixed ? n.attrs[a.name] !== a.fixed : !n.attrs[a.name] && a.min !== 0) say(`${path}@${a.name}`, a.fixed ? `muss „${a.fixed}“ sein` : 'fehlt')
    if (type.group) {
      const rest = group(type.group, n.children, 0, path)
      if (rest < n.children.length) say(`${path}/${n.children[rest]!.name}`, 'steht an der falschen Stelle oder ist nicht vorgesehen')
    } else if (type.text && !(e.nil && !n.text && n.attrs['xsi:nil'] === 'true')) {
      const problem = textProblem(type.text, n.text)
      if (problem) say(path, problem)
    } else if (!type.text && n.children.length) say(path, 'enthält unerwartete Elemente')
  }
  const group = (p: SchemaElement | SchemaGroup, list: XmlRead[], at: number, path: string): number => {
    let times = 0
    while (times < (p.max ?? 1) && begins(p, list[at])) {
      times += 1
      if (isElement(p)) element(p, list[at]!, `${path}/${p.name}`)
      at = isElement(p) ? at + 1 : p.one ? group({ ...p.one.find((x) => begins(x, list[at]))! }, list, at, path) : p.all.reduce((n, x) => group(x, list, n, path), at)
    }
    // A series that has to be there but does not begin: name each missing part and read on.
    if (times === 0 && !optional(p) && !isElement(p) && p.all) return p.all.reduce((n, x) => group(x, list, n, path), at)
    if (times === 0 && !optional(p)) say(isElement(p) ? `${path}/${p.name}` : path, isElement(p) ? 'fehlt' : `braucht ${first(p)}`)
    return at
  }
  if (!root || !fits(s.root, root)) say('/', `beginnt nicht mit ${s.root.name}`)
  else element(s.root, root, `/${s.root.name}`)
  return { root, findings }
}
