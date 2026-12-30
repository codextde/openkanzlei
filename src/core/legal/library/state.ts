import list from '../../../data/recht/landesrecht.json'

/** Where a state publishes its law for everybody. */
export interface Portal {
  state: string
  name: string
  /** As people add it to the name of a law: "KAG NRW" */
  short: string
  url: string
  /** Its robots.txt lets programs read the laws, so an address is enough. */
  links: boolean
}
export const portals: readonly Portal[] = list.states
export const portalOf = (state: string): Portal | undefined => portals.find((p) => p.state === state)

const kinds = /gesetz|ordnung|satzung|verfassung|verordnung|vorschrift|richtlinie|erlass/i
const isShort = (text: string) => /^\p{Lu}[\p{L}\d-]{1,24}$/u.test(text) && (text.match(/\p{Lu}/gu)?.length ?? 0) > 1

/** Title and short name out of the head of a law: "Kommunalabgabengesetz für das Land Nordrhein-Westfalen (KAG)" is quoted as "KAG NRW". */
export function lawName(head: string, short: string): { title: string; abbr: string } {
  const lines = head.slice(0, 20_000).split('\n').slice(0, 120).map((l) => l.replace(/^(?:#\s+|Vollzitat[^:]{0,40}:\s*)/, '').trim())
  const line = lines.find((l) => l.length > 6 && l.length < 500 && kinds.test(l) && /^\p{Lu}/u.test(l) && !/^(?:Landesrecht|LRGV|Gesetze|Vom|§|Art|Inhalt|Fassung|Geltungs|Änderung)/.test(l) && !/geändert|\d{4} S\. \d/.test(l.slice(0, 40)))
  if (!line) return { title: '', abbr: '' }
  const [, before, rest = line] = /^(\p{Lu}[\p{L}-]{1,15}):\s+(.*)$/u.exec(line) ?? []
  const title = rest.split(/\s+(?:in der Fassung|i\. ?d\. ?F\.|vom \d|Vom \d|\(?GVBl|\(?GV\.|\(?GBl|\(?Nds\.)/)[0]!.trim()
  const names = [...title.matchAll(/\(([^()]{2,120})\)/g)].flatMap((m) => m[1]!.split(/\s[-–]\s|,\s|;\s/)).map((t) => t.trim())
  // Some short names end with the state already: "GO NRW", "KAG LSA".
  const name = names.findLast((t) => isShort(t.split(' ')[0]!) && t.split(' ').length < 3) ?? (before && isShort(before) ? before : '')
  const own = name.includes(' ') || name.toLowerCase().includes(short.toLowerCase().replace('.', '')) || /^(?:Bay|Bln|Bbg|Brem|Hmb|Hess|Nds|Sächs|Saarl|Thür)\p{Lu}/u.test(name) || (short === 'Nds.' && /^N\p{Lu}/u.test(name))
  return { title: title.replace(/\s*\([^()]*\)$/, '').slice(0, 300), abbr: !name || own ? name : short === 'Bay' ? `Bay${name}` : `${name} ${short}` }
}
