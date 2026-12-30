// bun tools/shot.ts <name> <path> [--dark] [--phone] [--base=http://localhost:4100] [--as=email] [--click="text"]…
// Signs in to a running demo and saves shots/<name>.png. Prints page errors.
import { mkdirSync } from 'node:fs'
import { launch } from './browser.ts'

const args = process.argv.slice(2)
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const [name = 'home', path = '/'] = args.filter((a) => !a.startsWith('--'))
const base = flag('base') ?? process.env.BASE ?? 'http://localhost:4100'
const phone = args.includes('--phone')

const browser = await launch()
const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: 2, hasTouch: phone, locale: 'de-DE' })
await context.request.post(`${base}/api/system.login`, { data: { email: flag('as') ?? 'demo@openkanzlei.example', password: 'demo-openkanzlei' } })
const page = await context.newPage()
await page.addInitScript((theme) => localStorage.setItem('theme', theme), args.includes('--dark') ? 'dark' : 'light')
page.on('pageerror', (e) => console.log('PAGE ERROR', e.message))
page.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text().slice(0, 300)))
page.on('response', (r) => r.status() >= 400 && console.log('HTTP', r.status(), r.url()))
await page.goto(base + path, { waitUntil: 'networkidle' })
for (const click of args.filter((a) => a.startsWith('--click=')).map((a) => a.slice(8))) {
  await page.getByText(click, { exact: true }).first().click()
  await page.waitForTimeout(500)
}
mkdirSync('shots', { recursive: true })
await page.screenshot({ path: `shots/${name}.png` })
await browser.close()
console.log(`shots/${name}.png`)
