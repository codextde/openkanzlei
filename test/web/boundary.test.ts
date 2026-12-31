import { describe, expect, test } from 'bun:test'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isGone, mayReload } from '../../src/web/shell/Boundary.tsx'
import { createApp } from '../../src/server/app.ts'
import { world } from '../helpers.ts'

describe('a page that could not be loaded', () => {
  test('the words of the browsers for a part that is gone', () => {
    for (const text of ['Failed to fetch dynamically imported module: http://x/assets/Bank-1.js', 'error loading dynamically imported module', 'Importing a module script failed.', 'Unable to preload CSS for /assets/a.css']) expect(isGone(new TypeError(text))).toBe(true)
    expect([isGone(new TypeError("Cannot read properties of undefined (reading 'id')")), isGone(null)]).toEqual([false, false])
  })
  test('loads again once, not in circles', () => {
    expect([mayReload(100_000, null), mayReload(100_000, '90000'), mayReload(130_001, '100000')]).toEqual([true, false, true])
  })
  test('the server does not answer with a page for a script of an older version', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ok-web-'))
    mkdirSync(join(dir, 'assets'))
    writeFileSync(join(dir, 'index.html'), '<html><head></head></html>')
    writeFileSync(join(dir, 'assets/new.js'), 'export {}')
    const w = await world()
    const app = createApp({ db: w.db, modules: [], webDir: dir } as never)
    const get = async (path: string) => (await app(new Request(`http://localhost${path}`))).status
    expect([await get('/assets/new.js'), await get('/assets/old.js'), await get('/m/1/bank')]).toEqual([200, 404, 200])
  })
})
