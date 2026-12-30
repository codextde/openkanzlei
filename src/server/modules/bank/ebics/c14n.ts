/**
 * Canonical XML 1.0 (inclusive, without comments) of the elements an EBICS signature covers. Written for EBICS answers: no DTD, UTF-8.
 */
interface Scope {
  [prefix: string]: string
}
interface Open {
  name: string
  scope: Scope
  /** Namespaces already written inside the current subtree. */
  written: Scope
}

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (_, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1]?.toLowerCase() === 'x' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1))) : (entities[e] ?? '')))
const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;')
const escapeAttribute = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/\t/g, '&#x9;').replace(/\n/g, '&#xA;').replace(/\r/g, '&#xD;')

const token = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g
const attribute = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

/** Canonical text of every element `wanted` says yes to, in document order. */
export function canonical(xml: string, wanted: (name: string, attributes: Record<string, string>) => boolean): string[] {
  const results: string[] = []
  const stack: Open[] = []
  let out: string[] | null = null
  let depth = 0
  for (const match of xml.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').matchAll(token)) {
    const [, cdata, closing, opening, attributes, empty, text] = match
    if (cdata !== undefined) out?.push(escapeText(cdata))
    else if (text !== undefined) out?.push(escapeText(decode(text)))
    else if (closing !== undefined) close()
    else if (opening !== undefined) {
      const parent = stack.at(-1)
      const scope: Scope = { ...parent?.scope }
      const plain: [name: string, value: string][] = []
      for (const [, name, double, single] of (attributes ?? '').matchAll(attribute)) {
        const value = decode((double ?? single ?? '').replace(/[\t\n]/g, ' '))
        if (name === 'xmlns') scope[''] = value
        else if (name!.startsWith('xmlns:')) scope[name!.slice(6)] = value
        else plain.push([name!, value])
      }
      if (out === null && wanted(opening, Object.fromEntries(plain))) {
        out = []
        depth = stack.length
      }
      const written: Scope = out && stack.length > depth ? { ...parent!.written } : {}
      if (out) {
        const spaces = Object.entries(scope).filter(([p, uri]) => p !== 'xml' && (written[p] ?? '') !== uri).sort(([a], [b]) => (a < b ? -1 : 1))
        for (const [p, uri] of spaces) written[p] = uri
        const key = (name: string) => (name.includes(':') ? `${scope[name.split(':')[0]!] ?? ''}\u0000${name.split(':')[1]}` : `\u0000${name}`)
        plain.sort(([a], [b]) => (key(a) < key(b) ? -1 : 1))
        out.push(`<${opening}`, ...spaces.map(([p, uri]) => ` xmlns${p ? `:${p}` : ''}="${escapeAttribute(uri)}"`), ...plain.map(([n, v]) => ` ${n}="${escapeAttribute(v)}"`), '>')
      }
      stack.push({ name: opening, scope, written })
      if (empty) close()
    }
  }
  return results

  function close() {
    const element = stack.pop()
    if (!out || !element) return
    out.push(`</${element.name}>`)
    if (stack.length === depth) {
      results.push(out.join(''))
      out = null
    }
  }
}
