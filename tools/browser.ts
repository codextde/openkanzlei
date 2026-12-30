import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Glob } from 'bun'
import { type Browser, chromium } from 'playwright-core'

/** CHROME=/path, the installed Chrome, or a Chromium that Playwright has downloaded before. */
export async function launch(): Promise<Browser> {
  if (process.env.CHROME) return chromium.launch({ executablePath: process.env.CHROME, headless: true })
  try {
    return await chromium.launch({ channel: 'chrome', headless: true })
  } catch (error) {
    const cache = join(homedir(), process.platform === 'darwin' ? 'Library/Caches' : '.cache', 'ms-playwright')
    if (!existsSync(cache)) throw error
    const found = [...new Glob('chromium_headless_shell-*/*/{chrome-headless-shell,headless_shell}').scanSync(cache)].sort().at(-1)
    if (!found) throw error
    return chromium.launch({ executablePath: join(cache, found), headless: true })
  }
}
