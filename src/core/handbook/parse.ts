/** The handbook in docs/handbuch: one Markdown file per chapter, with a head that names the pages it belongs to. */
export const audiences = ['staff', 'client', 'employee'] as const
export type Audience = (typeof audiences)[number]

export interface Section {
  /** Empty for the introduction in front of the first section. */
  anchor: string
  title: string
  text: string
}
export interface Chapter {
  key: string
  title: string
  group: string
  order: number
  audience: Audience
  /** Page of the program ("/m/:id/bank") and the section that fits it best. */
  pages: { path: string; anchor: string }[]
  sections: Section[]
}

export const anchorOf = (title: string): string =>
  title.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

export function parseChapter(key: string, source: string): Chapter {
  const [, head = '', body = ''] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source.replace(/\r/g, '')) ?? []
  const field = (name: string) => new RegExp(`^${name}: *(.+)$`, 'm').exec(head)?.[1]?.trim()
  const pages = [...head.matchAll(/^ {2}(\/\S*?):(?: +(\S+))?$/gm)].map((m) => ({ path: m[1]!, anchor: m[2] ?? '' }))
  const [first = '', ...rest] = body.split(/^## +/m)
  const title = /^# +(.+)$/m.exec(first)?.[1]?.trim() ?? key
  const sections = [
    { anchor: '', title, text: first.replace(/^# +.+$/m, '').trim() },
    ...rest.map((part) => {
      const [name = '', ...lines] = part.split('\n')
      return { anchor: anchorOf(name), title: name.trim(), text: lines.join('\n').trim() }
    }),
  ]
  return { key, title, group: field('group') ?? '', order: Number(field('order') ?? 999), audience: (field('audience') ?? 'staff') as Audience, pages, sections }
}

/** How the head of a chapter writes the address of a page; the registry leaves the scope and sometimes the slash away. */
export function pagePath(scope: 'client' | 'firm' | 'self', path: string): string {
  const tail = path && !path.startsWith('/') ? `/${path}` : path
  return (scope === 'client' ? '/m/:id' : scope === 'self' ? '/ich' : '') + tail || '/'
}

const fits = (pattern: string, path: string): boolean => {
  const [want, have] = [pattern.split('/'), path.split('/')]
  return want.length === have.length && want.every((part, i) => part.startsWith(':') || part === have[i])
}
/** Chapter and section for an address of the browser; chapters written for this kind of person come first. */
export function helpFor(chapters: Pick<Chapter, 'key' | 'audience' | 'pages'>[], path: string, audience: Audience): { chapter: string; anchor: string } | null {
  const clean = path.replace(/[?#].*$/, '').replace(/(.)\/$/, '$1')
  const own = [...chapters].sort((a, b) => Number(b.audience === audience) - Number(a.audience === audience))
  // An address without a variable part beats one with: "/bescheide/neu" before "/bescheide/:id".
  for (const exact of [true, false])
    for (const chapter of own) {
      const page = chapter.pages.find((p) => (exact ? p.path.replace('/m/:id', '/m/0') === clean.replace(/^\/m\/\d+/, '/m/0') : fits(p.path, clean)))
      if (page) return { chapter: chapter.key, anchor: page.anchor }
    }
  return null
}
