import { expect, test } from 'bun:test'
import { dirname, join, relative } from 'node:path'
import { Glob } from 'bun'
import { loadPages } from '../assistant/handbookCheck.ts'

const root = join(import.meta.dir, '../../src/web/pages')
const files = new Map(await Promise.all([...new Glob('**/*.{ts,tsx}').scanSync(root)].map(async (f) => [join(root, f), await Bun.file(join(root, f)).text()] as const)))

const calls = (text: string, hooks: Set<string>) => [...hooks].some((h) => new RegExp(`\\b${h}\\(`).test(text))
/** Hooks of the pages that pass on year or month, e.g. "end of the month, but not in the future". */
const hookBody = /export (?:function (use\w+)[\s\S]*?\n\}|const (use\w+) = .*)/g
const hooks = new Set(['usePeriod'])
for (let size = 0; size !== hooks.size; ) {
  size = hooks.size
  for (const text of files.values()) for (const [body, a, b] of text.matchAll(hookBody)) if (calls(body.replace(/^.*?=|^[^{]*\{/, ''), hooks)) hooks.add((a ?? b)!)
}

/** Files behind a page that read year or month from the bar on top. */
function readers(file: string, seen = new Set<string>()): string[] {
  const text = files.get(file)
  if (text === undefined || seen.has(file)) return []
  seen.add(file)
  const next = [...text.matchAll(/(?:from|import\()\s*'(\.[^']+\.tsx?)'/g)].flatMap((m) => readers(join(dirname(file), m[1]!), seen))
  return calls(text.replace(hookBody, ''), hooks) ? [relative(root, file), ...next] : next
}
/** The file of the component of a client's page, found in the text of its module. */
function componentOf(module: string, path: string): string | undefined {
  const text = files.get(join(root, module, 'index.tsx'))!
  const at = [...text.matchAll(/path: '([^']*)'/g)].find((m) => m[1] === path && !/scope: '(firm|self)'|\.\.\.self/.test(text.slice(text.lastIndexOf('\n', m.index), text.indexOf('\n', m.index))))?.index ?? 0
  const own = text.slice(at).match(/component: (?:lazy\(\(\) => import\('(\.[^']+)'\)|(\w+))/)
  const lazy = own?.[1] ?? text.match(new RegExp(`const ${own?.[2]} = lazy\\(\\(\\) => import\\('(\\.[^']+)'\\)`))?.[1]
  return lazy && join(root, module, lazy)
}

// Pages that hide the bar although a part behind them asks for the year.
const withoutBar: Record<string, string> = {
  '/stammdaten': 'only sets the year after one was added',
  '/weitere-steuern/grundsteuer/:id': 'has its own choice of the year and starts with the one of the bar',
}

test('the bar for year and month stands above the pages that go by it, and only there', async () => {
  const wrong: string[] = []
  for (const page of (await loadPages()).filter((p) => p.scope === 'client')) {
    const file = componentOf(page.module, page.path)
    if (!file) wrong.push(`${page.path}: no component found`)
    else if (page.bar === 'none' && !withoutBar[page.path]) wrong.push(...readers(file).slice(0, 1).map((f) => `${page.path}: ${f} reads year or month, but the page says bar: 'none'`))
    else if (page.bar !== 'none' && readers(file).length === 0) wrong.push(`${page.path}: nothing reads year or month; add bar: 'none'`)
  }
  expect(wrong).toEqual([])
})
