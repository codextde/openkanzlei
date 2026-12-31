export type XmlValue = string | number | null | undefined | false | XmlNode | XmlValue[]
export interface XmlNode {
  tag: string
  attrs: Record<string, string | number | null | undefined>
  children: XmlValue[]
}

/** el('Kz81', {}, 1000) or el('a', { x: 1 }, el('b'), 'text'); null, undefined and false children are skipped. */
export const el = (tag: string, attrs: XmlNode['attrs'] | null = null, ...children: XmlValue[]): XmlNode => ({ tag, attrs: attrs ?? {}, children })

export const escapeXml = (text: string): string =>
  text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

function write(value: XmlValue, indent: string, out: string[]): void {
  if (value === null || value === undefined || value === false) return
  if (Array.isArray(value)) return value.forEach((v) => write(v, indent, out))
  if (typeof value !== 'object') {
    out.push(escapeXml(String(value)))
    return
  }
  const attrs = Object.entries(value.attrs)
    .filter(([, v]) => v !== null && v !== undefined)
    .map(([k, v]) => ` ${k}="${escapeXml(String(v))}"`)
    .join('')
  const children = value.children.flat(9 as 1).filter((c) => c !== null && c !== undefined && c !== false) as XmlValue[]
  if (children.length === 0) {
    out.push(`${indent}<${value.tag}${attrs}/>\n`)
    return
  }
  if (children.every((c) => typeof c !== 'object')) {
    out.push(`${indent}<${value.tag}${attrs}>${children.map((c) => escapeXml(String(c))).join('')}</${value.tag}>\n`)
    return
  }
  out.push(`${indent}<${value.tag}${attrs}>\n`)
  for (const child of children) write(child, `${indent}  `, out)
  out.push(`${indent}</${value.tag}>\n`)
}

export function xml(root: XmlNode, encoding = 'UTF-8'): string {
  const out: string[] = []
  write(root, '', out)
  return `<?xml version="1.0" encoding="${encoding}"?>\n${out.join('')}`
}
