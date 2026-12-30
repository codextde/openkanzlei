/** A small, strict XML reader: keeps order, prefixes and namespaces, and refuses what is not well-formed. No DOCTYPE. */

export interface XmlElement {
  /** Name without prefix. */
  name: string
  /** Name as written in the file, for paths. */
  tag: string
  /** Namespace address, "" for none. */
  space: string
  attrs: Record<string, string>
  /** Text directly inside, not that of the children. */
  text: string
  children: XmlElement[]
  parent: XmlElement | null
}

export class XmlError extends Error {}

const nameChar = '[\\p{L}_][\\p{L}\\p{N}\\p{M}_.\\-\\u00B7]*'
const openTag = new RegExp(`<(${nameChar}(?::${nameChar})?)((?:[ \\t\\n\\r]+[^\\s=<>"'/]+[ \\t\\n\\r]*=[ \\t\\n\\r]*(?:"[^"<]*"|'[^'<]*'))*)[ \\t\\n\\r]*(/?)>`, 'uy')
const closeTag = new RegExp(`</(${nameChar}(?::${nameChar})?)[ \\t\\n\\r]*>`, 'uy')
const attribute = /([^\s=<>"'/]+)[ \t\n\r]*=[ \t\n\r]*(?:"([^"]*)"|'([^']*)')/g
const attributeName = new RegExp(`^${nameChar}(?::${nameChar})?$`, 'u')
const forbidden = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/
const entities = new Map([['lt', '<'], ['gt', '>'], ['amp', '&'], ['quot', '"'], ['apos', "'"]])

function decode(raw: string): string {
  if (!raw.includes('&')) return raw
  return raw.replace(/&([^;&\s]{0,12});?/g, (whole, body: string) => {
    const code = /^#x([0-9a-fA-F]+)$/.exec(body)?.[1] ?? null
    const point = code !== null ? Number.parseInt(code, 16) : /^#\d+$/.test(body) ? Number(body.slice(1)) : -1
    const char = point >= 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : entities.get(body)
    if (!whole.endsWith(';') || !char || forbidden.test(char)) throw new XmlError(`Das Zeichen & steht allein im Text („${whole.slice(0, 12)}“). Richtig ist &amp;.`)
    return char
  })
}

/** Real documents have some twenty of each. Every level and every namespace costs time, and files come from strangers. */
const [deepest, mostSpaces] = [500, 100]
const xsi = 'http://www.w3.org/2001/XMLSchema-instance'

export function parseXml(source: string): XmlElement {
  const xml = source.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')
  const line = (at: number) => xml.slice(0, at).split('\n').length
  const fail = (at: number, text: string): never => {
    throw new XmlError(`${text} (Zeile ${line(at)})`)
  }
  const bad = xml.search(forbidden)
  if (bad >= 0) fail(bad, 'Die Datei enthält ein Steuerzeichen, das XML nicht erlaubt')

  let root: XmlElement | null = null
  let current: XmlElement | null = null
  const scopes: Map<string, string>[] = [new Map([['', ''], ['xml', 'http://www.w3.org/XML/1998/namespace']])]
  let at = 0
  if (/^<\?xml[ \t\n]/.test(xml)) at = xml.indexOf('?>') + 2
  if (at === 1) fail(0, 'Die erste Zeile (XML-Deklaration) ist nicht abgeschlossen')

  const text = (raw: string, start: number) => {
    if (raw.includes(']]>')) fail(start, 'Im Text steht ]]>')
    if (current) current.text += decode(raw)
    else if (raw.trim()) fail(start, 'Außerhalb der Rechnung steht noch Text')
  }
  while (at < xml.length) {
    const next = xml.indexOf('<', at)
    if (next !== at) text(xml.slice(at, next < 0 ? xml.length : next), at)
    if (next < 0) break
    at = next
    if (xml.startsWith('<!--', at)) {
      const end = xml.indexOf('--', at + 4)
      if (end < 0 || xml[end + 2] !== '>') fail(at, 'Ein Kommentar ist nicht richtig abgeschlossen')
      at = end + 3
    } else if (xml.startsWith('<![CDATA[', at)) {
      const end = xml.indexOf(']]>', at)
      if (end < 0 || !current) fail(at, 'Ein CDATA-Abschnitt steht an falscher Stelle oder ist nicht abgeschlossen')
      current!.text += xml.slice(at + 9, end)
      at = end + 3
    } else if (xml.startsWith('<!', at)) {
      // Entities of its own could blow up a document; no e-invoice needs them.
      throw new XmlError('Die Datei enthält eine DOCTYPE-Angabe. In E-Rechnungen ist sie nicht erlaubt, deshalb wird die Datei nicht gelesen.')
    } else if (xml.startsWith('<?', at)) {
      const end = xml.indexOf('?>', at)
      if (end < 0 || /^<\?xml[\s?]/i.test(xml.slice(at, at + 6))) fail(at, 'Eine Verarbeitungsanweisung (<?…?>) steht an falscher Stelle')
      at = end + 2
    } else if (xml[at + 1] === '/') {
      closeTag.lastIndex = at
      const match = closeTag.exec(xml)
      if (!match || !current || match[1] !== current.tag) fail(at, current ? `Das Element ${current.tag} ist nicht richtig abgeschlossen` : 'Ein Element wird geschlossen, das nicht offen ist')
      current = current!.parent
      scopes.pop()
      at = closeTag.lastIndex
    } else {
      openTag.lastIndex = at
      const match = openTag.exec(xml)
      if (!match) return fail(at, 'Ein Element ist nicht richtig geschrieben')
      if (!current && root) fail(at, 'Die Datei hat mehr als ein oberstes Element')
      if (scopes.length > deepest) fail(at, 'Die Elemente sind zu tief ineinander verschachtelt')
      const element = open(match, current, scopes, (message) => fail(at, message))
      if (current) (current as XmlElement).children.push(element)
      else root = element
      if (match[3]) scopes.pop()
      else current = element
      at = openTag.lastIndex
    }
  }
  if (current) fail(xml.length, `Das Element ${(current as XmlElement).tag} ist nicht abgeschlossen`)
  return root ?? fail(0, 'Die Datei enthält kein XML')
}

/** Reads name and attributes and leaves the namespaces that hold inside the element on `scopes`. */
function open(match: RegExpExecArray, parent: XmlElement | null, scopes: Map<string, string>[], fail: (message: string) => never): XmlElement {
  const tag = match[1]!
  let scope = scopes.at(-1)!
  const attrs: Record<string, string> = {}
  const raw = match[2] ? [...match[2].matchAll(attribute)].map((m) => [m[1]!, decode((m[2] ?? m[3]!).replace(/[\t\n]/g, ' '))] as const) : []
  const seen = new Set<string>()
  for (const [name, value] of raw) {
    if (!attributeName.test(name)) fail(`Das Attribut ${name} ist nicht richtig geschrieben`)
    if (seen.has(name)) fail(`Das Attribut ${name} steht doppelt in ${tag}`)
    seen.add(name)
    if (name === 'xmlns' || name.startsWith('xmlns:')) {
      if (scope === scopes.at(-1)) scope = new Map(scope)
      scope.set(name.slice(6), value)
      if (scope.size > mostSpaces) fail('Die Datei erklärt zu viele Namensräume')
    }
  }
  const spaceOf = (name: string) => {
    const colon = name.indexOf(':')
    return scope.get(colon < 0 ? '' : name.slice(0, colon)) ?? fail(`Das Präfix von ${name} ist nicht erklärt (xmlns fehlt)`)
  }
  for (const [name, value] of raw) {
    if (name === 'xmlns' || name.startsWith('xmlns:')) continue
    // Hints for schema processors say nothing about the invoice.
    if (name.includes(':') && spaceOf(name) === xsi && /:(noNamespaceSchemaLocation|schemaLocation|type)$/.test(name)) continue
    attrs[name] = value
  }
  scopes.push(scope)
  return { name: tag.slice(tag.indexOf(':') + 1), tag, space: spaceOf(tag), attrs, text: '', children: [], parent }
}

/** All elements below and including `root`, in document order, without recursion. */
export function everything(root: XmlElement): XmlElement[] {
  const all: XmlElement[] = []
  const stack = [root]
  for (let node = stack.pop(); node; node = stack.pop()) {
    all.push(node)
    for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!)
  }
  return all
}

/** Names of the children as a path writes them: with a number only where the name repeats. */
const steps = new WeakMap<XmlElement, Map<XmlElement, string>>()
function stepsBelow(parent: XmlElement): Map<XmlElement, string> {
  const known = steps.get(parent)
  if (known) return known
  const twins = Map.groupBy(parent.children, (child) => child.tag)
  const made = new Map([...twins].flatMap(([tag, list]) => list.map((child, n): [XmlElement, string] => [child, list.length > 1 ? `${tag}[${n + 1}]` : tag])))
  steps.set(parent, made)
  return made
}

/** "/Invoice/cac:InvoiceLine[2]/cbc:ID" */
export function pathOf(node: XmlElement): string {
  let path = ''
  for (let n = node; ; n = n.parent) {
    path = `/${n.parent ? stepsBelow(n.parent).get(n)! : n.tag}${path}`
    if (!n.parent) return path
  }
}
