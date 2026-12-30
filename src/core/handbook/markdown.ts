/** The part of Markdown the handbook and the answers of the assistant use. Everything else stays plain text, above all pictures and foreign links. */
type Styled<T> = { type: T; text: string }
export type LinkKind = 'konto' | 'buchung' | 'beleg' | 'gesetz' | 'urteil' | 'kommentar' | 'werk' | 'kapitel' | 'seite'
export type Inline = Styled<'text'> | Styled<'strong'> | Styled<'code'> | { type: 'link'; text: string; kind: LinkKind; target: string }
export type Block = { type: 'text'; content: Inline[] } | { type: 'title'; content: Inline[] } | { type: 'list'; ordered: boolean; items: Inline[][] } | { type: 'table'; head: Inline[][]; rows: Inline[][][]; right: boolean[] }

/** [Konto 4930](konto:4930), [§ 17 UStG](gesetz:ustg_1980/17), the same as it read on a day (gesetz:ustg_1980/17@2024-12-31), a chapter [Bank](bank.md#abgleich), a page of the program [Bank](/m/:id/bank). */
const pattern = /\[([^\]\n]+)\]\((?:(konto|buchung|beleg|gesetz|urteil|kommentar|werk):((?![\w./@-]*\.\.)[\w./@-]+)|([a-z0-9-]+\.md(?:#[a-z0-9-]*)?)|(\/(?!\/)[\w:/?=-]*))\)|\*\*(.+?)\*\*|`([^`\n]+)`/g

export function inline(text: string): Inline[] {
  const parts: Inline[] = []
  let at = 0
  for (const m of text.matchAll(pattern)) {
    const [all, label, kind, id, chapter, page, strong, code] = m
    if (m.index > at) parts.push({ type: 'text', text: text.slice(at, m.index) })
    if (label) parts.push({ type: 'link', text: label.replaceAll('**', ''), ...(kind ? { kind: kind as LinkKind, target: id! } : chapter ? { kind: 'kapitel', target: chapter.replace('.md', '') } : { kind: 'seite', target: page! }) })
    else if (strong) parts.push(...inline(strong).map((p): Inline => (p.type === 'text' ? { type: 'strong', text: p.text } : p)))
    else parts.push({ type: 'code', text: code! })
    at = m.index + all.length
  }
  if (at < text.length) parts.push({ type: 'text', text: text.slice(at) })
  return parts
}
/** The text alone, for search results, notes and the clipboard. */
export const plain = (text: string): string => text.replace(/\[([^\]\n]+)\]\([^)\s]*\)/g, '$1').replaceAll('**', '').replace(/`([^`\n]+)`/g, '$1')

const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
const bullet = /^\s*(?:[-*•]|(\d+)[.)])\s+/
const ruler = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/
const amount = /^\**[-–−]?[\d.]+(,\d+)?\s*(€|%|EUR)?\**$/

export function blocks(source: string): Block[] {
  const lines = source.replace(/\r/g, '').split('\n')
  const out: Block[] = []
  let text: string[] = []
  const flush = () => (text.length && out.push({ type: 'text', content: inline(text.join('\n')) }), (text = []))
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const title = /^#{1,6}\s+(.*)/.exec(line)
    const item = bullet.exec(line)
    if (!line.trim()) flush()
    else if (title) {
      flush()
      out.push({ type: 'title', content: inline(title[1]!.replaceAll('**', '')) })
    } else if (line.includes('|') && ruler.test(lines[i + 1] ?? '')) {
      flush()
      const head = cells(line)
      const rows: string[][] = []
      for (i += 2; i < lines.length && lines[i]!.includes('|'); i++) rows.push(head.map((_, n) => cells(lines[i]!)[n] ?? ''))
      i--
      out.push({ type: 'table', head: head.map(inline), rows: rows.map((r) => r.map(inline)), right: head.map((_, n) => rows.some((r) => amount.test(r[n]!)) && rows.every((r) => !r[n] || amount.test(r[n]!))) })
    } else if (item) {
      flush()
      const ordered = item[1] !== undefined
      const last = out.at(-1)
      const content = inline(line.replace(bullet, ''))
      if (last?.type === 'list' && last.ordered === ordered) last.items.push(content)
      else out.push({ type: 'list', ordered, items: [content] })
    } else text.push(line)
  }
  flush()
  return out
}
