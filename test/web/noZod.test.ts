import { expect, test } from 'bun:test'
import { dirname, join, relative } from 'node:path'
import { Glob } from 'bun'

const root = join(import.meta.dir, '../..')
const scan = { ts: new Bun.Transpiler({ loader: 'ts' }), tsx: new Bun.Transpiler({ loader: 'tsx' }) }

/** Imports that are still there without the types, as the build sees them. */
async function importsOf(file: string): Promise<string[]> {
  // A missing file is for the type check to report.
  if (!/\.tsx?$/.test(file) || !(await Bun.file(file).exists())) return []
  return scan[file.endsWith('x') ? 'tsx' : 'ts'].scanImports(await Bun.file(file).text()).map((i) => i.path)
}

// zod builds functions from text, which our content security policy forbids: names and helpers for pages live in files without it.
test('nothing a page loads brings zod into the browser', async () => {
  const from = new Map<string, string | null>([...new Glob('src/web/**/*.{ts,tsx}').scanSync(root)].map((f) => [join(root, f), null]))
  const found: string[] = []
  for (const file of from.keys()) {
    for (const path of await importsOf(file)) {
      if (path === 'zod' || path.startsWith('zod/')) {
        const chain = [file]
        for (let f = from.get(file); f; f = from.get(f)) chain.push(f)
        found.push(chain.map((f) => relative(root, f)).reverse().join(' → '))
      } else if (path.startsWith('.') || path.startsWith('~/')) {
        const next = path.startsWith('~/') ? join(root, 'src', path.slice(2)) : join(dirname(file), path)
        if (!from.has(next)) from.set(next, file)
      }
    }
  }
  expect(from.size).toBeGreaterThan(300)
  expect(found).toEqual([])
})
