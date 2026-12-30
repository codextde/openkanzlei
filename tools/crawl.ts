// bun tools/crawl.ts [--as=email] [--client=id] [--slow=ms] [--tabs=n] [--phone] [--shots]: opens every page of a running demo and lists errors, empty pages and overflow.
import { mkdirSync } from 'node:fs'
import { Glob } from 'bun'
import { launch } from './browser.ts'
import type { LegalForm } from '../src/server/module.ts'
import type { PageDef } from '../src/web/registry.ts'

const args = process.argv.slice(2)
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const base = flag('base') ?? process.env.BASE ?? 'http://localhost:4100'
const email = flag('as') ?? 'demo@openkanzlei.example'
const phone = args.includes('--phone')
const shots = args.includes('--shots')
const slow = Number(flag('slow') ?? 4000)

Object.assign(globalThis, { window: {} })
const defs: PageDef[] = []
for (const file of new Glob('src/web/pages/*/index.tsx').scanSync('.')) defs.push(...((await import(`../${file}`)) as { pages: PageDef[] }).pages)

const browser = await launch()
const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, locale: 'de-DE', hasTouch: phone, reducedMotion: 'reduce' })
await context.addInitScript(() => {
  if (self === top) localStorage.setItem('theme', 'light')
})
await context.request.post(`${base}/api/system.login`, { data: { email, password: 'demo-openkanzlei' } })
const post = async <T>(name: string, data: object) => (await (await context.request.post(`${base}/api/${name}`, { data })).json()) as T
const me = await post<{ kind: string; role: string }>('system.me', {})
const clients = (await post<{ id: number; name: string; legalForm: LegalForm }[]>('clients.list', {})).filter((c) => !flag('client') || c.id === Number(flag('client')))

const fits = (p: PageDef) => !p.path.includes(':') && (!p.only || (p.only === 'staff' ? me.kind === 'staff' : p.only === 'admin' ? me.role === 'admin' : p.only === 'employee' ? me.kind === 'employee' : me.kind === 'client'))
const urls = defs.filter(fits).flatMap((p) => (p.scope === 'client' ? clients.filter((c) => (!p.forms || p.forms.includes(c.legalForm)) && !defs.some((d) => d.replaces?.includes(p.path) && d.forms?.includes(c.legalForm))).map((c) => `/m/${c.id}${p.path}`) : p.scope === 'self' ? [`/ich${p.path}`] : me.kind === 'staff' ? [p.path || '/'] : []))

let bad = 0
const queue = [...urls]
mkdirSync(`shots/crawl`, { recursive: true })
await Promise.all(
  Array.from({ length: Number(flag('tabs') ?? 6) }, async () => {
    for (let url = queue.shift(); url; url = queue.shift()) {
      const page = await context.newPage()
      const problems: string[] = []
      page.on('pageerror', (e) => problems.push(`JS ${e.message.slice(0, 160)}`))
      page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && problems.push(`CONSOLE ${m.text().slice(0, 200)}`))
      page.on('response', async (r) => r.status() >= 400 && problems.push(`HTTP ${r.status()} ${new URL(r.url()).pathname} ${(await r.text().catch(() => '')).slice(0, 140)}`))
      page.on('requestfinished', (r) => {
        const t = r.timing().responseStart - r.timing().requestStart
        if (r.url().includes('/api/') && t > slow) problems.push(`SLOW ${new URL(r.url()).pathname.slice(5)} ${Math.round(t)} ms`)
      })
      const start = performance.now()
      await page.goto(base + url, { waitUntil: 'networkidle' }).catch((e: Error) => problems.push(e.message.slice(0, 120)))
      const took = performance.now() - start
      const state = await page.evaluate(() => ({ text: document.querySelector('main')?.textContent?.length ?? 0, wide: document.documentElement.scrollWidth - innerWidth, body: document.body.innerText.slice(0, 80), refused: /fehlt Ihnen das Recht/.test(document.body.innerText), odd: document.body.innerText.match(/.{0,20}(undefined|NaN|\[object|null,|Invalid Date).{0,20}/)?.[0] }))
      if (state.text < 20 && !state.refused) problems.push(`EMPTY ${JSON.stringify(state.body)}`)
      if (state.wide > 1) problems.push(`WIDE by ${state.wide}px`)
      if (state.odd) problems.push(`TEXT ${JSON.stringify(state.odd)}`)
      if (took > slow) problems.push(`SLOW ${Math.round(took)} ms`)
      if (shots) await page.screenshot({ path: `shots/crawl/${url.replace(/\W+/g, '_') || 'home'}.png` })
      if (problems.length) {
        bad++
        console.log(url, '\n   ', [...new Set(problems)].join('\n    '))
      }
      await page.close()
    }
  }),
)
await browser.close()
console.log(`${urls.length} pages as ${email}, ${bad} with findings`)
process.exit(bad ? 1 : 0)
