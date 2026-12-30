// bun test/assistant/handbookCheck.ts [chapter]…: what is wrong with the chapters in docs/handbuch. The test runs the same checks.
import { join } from 'node:path'
import { Glob } from 'bun'
import { blocks, type Inline } from '../../src/core/handbook/markdown.ts'
import { audiences, type Chapter, pagePath, parseChapter } from '../../src/core/handbook/parse.ts'
import type { PageDef } from '../../src/web/registry.ts'

const root = join(import.meta.dir, '../..')
export const groups = ['Einstieg', 'Buchführung', 'Steuern und Abschluss', 'Lohn und Personal', 'Auswertung und Beratung', 'Kanzlei', 'Verwaltung', 'Für Mandanten und Mitarbeiter']

export async function loadChapters(): Promise<{ chapter: Chapter; source: string }[]> {
  const files = [...new Glob('*.md').scanSync(join(root, 'docs/handbuch'))].sort()
  return Promise.all(files.map(async (f) => {
    const source = await Bun.file(join(root, 'docs/handbuch', f)).text()
    return { source, chapter: parseChapter(f.replace('.md', ''), source) }
  }))
}
export async function loadPages(): Promise<(PageDef & { address: string; module: string })[]> {
  const all: (PageDef & { module: string })[] = []
  // Some parts of the pages ask for the browser as soon as they are loaded.
  const shim = !('window' in globalThis)
  if (shim) Object.assign(globalThis, { window: {} })
  for (const f of [...new Glob('*/index.tsx').scanSync(join(root, 'src/web/pages'))].sort()) all.push(...((await import(join(root, 'src/web/pages', f))) as { pages: PageDef[] }).pages.map((p) => ({ ...p, module: f.replace('/index.tsx', '') })))
  if (shim) delete (globalThis as { window?: unknown }).window
  return all.map((p) => ({ ...p, address: pagePath(p.scope, p.path) }))
}
/** Everything people can read in the program stands somewhere in here. */
async function shownTexts(): Promise<string> {
  const files = [...new Glob('src/**/*.{ts,tsx,json}').scanSync(root)].filter((f) => !f.startsWith('src/core/handbook/'))
  return (await Promise.all(files.map((f) => Bun.file(join(root, f)).text()))).join('\n').replace(/\\n|\s+/g, ' ')
}

export async function problems(only?: string[]): Promise<string[]> {
  const [all, pages, shown] = await Promise.all([loadChapters(), loadPages(), shownTexts()])
  const byKey = new Map(all.map((a) => [a.chapter.key, a.chapter]))
  const known = new Set(pages.map((p) => p.address))
  const found: string[] = []
  for (const { chapter: c, source } of all) {
    if (only?.length && !only.includes(c.key)) continue
    const say = (text: string) => found.push(`${c.key}: ${text}`)
    if (!/^---\n[\s\S]*?\n---\n+# \S/.test(source)) say('Der Kopf zwischen --- und danach "# Titel" fehlt.')
    if (!groups.includes(c.group)) say(`group "${c.group}" gibt es nicht. Möglich: ${groups.join(', ')}`)
    if (c.order === 999) say('order fehlt')
    if (!audiences.includes(c.audience)) say(`audience "${c.audience}" gibt es nicht`)
    if (!c.sections[0]!.text) say('Unter dem Titel fehlt die Einleitung.')
    for (const s of c.sections.slice(1)) {
      if (!s.text) say(`Abschnitt "${s.title}" ist leer.`)
      if (c.sections.filter((o) => o.anchor === s.anchor).length > 1) say(`Zwei Abschnitte haben den Anker "${s.anchor}".`)
    }
    for (const p of c.pages) {
      if (!known.has(p.path)) say(`Seite ${p.path} im Kopf ist im Programm nicht angemeldet.`)
      if (p.anchor && !c.sections.some((s) => s.anchor === p.anchor)) say(`Seite ${p.path}: Abschnitt "${p.anchor}" gibt es nicht. Vorhanden: ${c.sections.slice(1).map((s) => s.anchor).join(', ')}`)
    }
    const links = (parts: Inline[]) => parts.filter((p) => p.type === 'link')
    const text = c.sections.map((s) => s.text).join('\n\n')
    for (const link of blocks(text).flatMap((b) => (b.type === 'list' ? b.items.flatMap(links) : b.type === 'table' ? [...b.head, ...b.rows.flat()].flatMap(links) : links(b.content)))) {
      if (link.kind === 'seite' && !known.has(link.target.replace(/\?.*$/, ''))) say(`Link auf ${link.target}: Diese Seite ist nicht angemeldet.`)
      if (link.kind === 'kapitel') {
        const [key = '', anchor] = link.target.split('#')
        const target = byKey.get(key)
        if (!target) say(`Link auf ${key}.md: Dieses Kapitel gibt es (noch) nicht.`)
        else if (anchor && !target.sections.some((s) => s.anchor === anchor)) say(`Link auf ${key}.md#${anchor}: Diesen Abschnitt gibt es nicht.`)
      }
    }
    // Whatever looks like a link but is none of the allowed kinds.
    for (const [whole] of text.matchAll(/\[[^\]\n]+\]\([^)\n]*\)/g)) if (blocks(whole).every((b) => b.type !== 'text' || !b.content.some((p) => p.type === 'link'))) say(`Kein gültiger Link: ${whole}`)
    for (const [, label] of text.matchAll(/„([^“\n]+)“/g)) if (!shown.includes(label!)) say(`„${label}“ steht nirgends im Programm.`)
    if (/["”»«]/.test(text)) say('Andere Anführungszeichen als „…“. Diese sind für Beschriftungen im Programm reserviert.')
    if (/!(?!\[)/.test(text)) say('Ausrufezeichen')
    if (/[–—]/.test(text)) say('Gedankenstrich; bitte Punkt, Komma oder Doppelpunkt.')
    if (/\p{Extended_Pictographic}/u.test(text)) say('Emoji')
    for (const sentence of text.replace(/\|.*\|/g, '').replace(/\]\([^)]*\)/g, ']').split(/(?<=[.:?])\s+|\n+/)) if (sentence.split(/\s+/).length > 32) say(`Satz mit mehr als 32 Wörtern: ${sentence.slice(0, 70)} …`)
  }
  if (!only?.length)
    for (const p of pages) {
      const audience = p.only === 'outside' ? 'client' : p.only === 'employee' ? 'employee' : 'staff'
      const claims = all.filter(({ chapter }) => chapter.pages.some((q) => q.path === p.address))
      if (claims.length === 0) found.push(`Seite ${p.address} (${p.title}) steht in keinem Kapitel.`)
      else if (audience === 'staff' && !claims.some(({ chapter }) => chapter.audience === 'staff')) found.push(`Seite ${p.address} (${p.title}) braucht ein Kapitel für die Kanzlei.`)
      for (const a of audiences) if (claims.filter(({ chapter }) => chapter.audience === a).length > 1) found.push(`Seite ${p.address} steht in mehreren Kapiteln: ${claims.map(({ chapter }) => chapter.key).join(', ')}`)
    }
  return [...new Set(found)]
}

if (import.meta.main) {
  const list = await problems(process.argv.slice(2))
  console.log(list.length ? list.join('\n') : 'Alles in Ordnung.')
  process.exit(list.length ? 1 : 0)
}
