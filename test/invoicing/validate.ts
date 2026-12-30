// VALIDATORS=<folder> bun test/invoicing/validate.ts: sends samples.ts through the official validators (needs Java).
// The folder holds validator-*-standalone.jar and xrechnung-*-validator-configuration-* (KoSIT), Mustang-CLI-*.jar; VERAPDF names the veraPDF program.
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { $ } from 'bun'
import { check } from '../../src/core/einvoice/checks.ts'
import { buildCii } from '../../src/core/einvoice/cii.ts'
import { embedZugferd } from '../../src/core/einvoice/pdfa.ts'
import { renderPdf } from '../../src/server/pdf.ts'
import { samples } from './samples.ts'

const tools = process.env.VALIDATORS
if (!tools) throw new Error('VALIDATORS fehlt')
const find = (pattern: RegExp) => join(tools, readdirSync(tools).find((n) => pattern.test(n))!)
const out = join(process.env.TMPDIR ?? '/tmp', 'openkanzlei-validate')
rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, 'report'), { recursive: true })
let failures = 0
const fail = (text: string) => (failures++, console.log(`FEHLER ${text}`))

const names = Object.keys(samples)
for (const name of names) {
  for (const format of ['zugferd', 'xrechnung'] as const) {
    for (const issue of check(samples[name]!, format, '2026-12-28').filter((i) => i.level === 'error')) fail(`check ${name} ${format}: ${issue.message}`)
    const xml = buildCii(samples[name]!, format)
    await Bun.write(join(out, `${name}.${format}.xml`), xml)
    await Bun.write(join(out, `${name}.${format}.pdf`), embedZugferd(await renderPdf({ content: [name, { text: 'fett', bold: true }] }), xml))
  }
}

const configuration = find(/^xrechnung.*configuration/)
await $`java -jar ${find(/^validator.*standalone\.jar$/)} -s ${configuration}/scenarios.xml -r ${configuration}/ -o ${join(out, 'report')} ${names.map((n) => join(out, `${n}.xrechnung.xml`))}`.quiet().nothrow()
for (const name of names) {
  const report = await Bun.file(join(out, 'report', `${name}.xrechnung-report.xml`)).text()
  const messages = [...report.matchAll(/<rep:message [^>]*code="([^"]*)"[^>]*level="([^"]*)"[^>]*>([^<]*)|<rep:message [^>]*>([^<]*)/g)].map((m) => `${m[1] ?? 'XSD'} ${m[2] ?? ''} ${(m[3] ?? m[4] ?? '').trim().slice(0, 200)}`)
  if (!report.includes('<rep:accept>')) fail(`KoSIT ${name}\n  ${messages.join('\n  ')}`)
  else if (messages.length) console.log(`KoSIT ${name}: ${messages.join(' | ')}`)
}
console.log(`KoSIT: ${names.length} XRechnungen geprüft`)

const mustang = find(/^Mustang-CLI/)
await Promise.all([0, 1, 2, 3].map(async (lane) => {
  for (const name of names.filter((_, i) => i % 4 === lane)) {
    const report = await $`java -jar ${mustang} --action validate --source ${join(out, `${name}.zugferd.pdf`)}`.quiet().nothrow().text()
    if (!/<summary status="valid"\/>\s*<\/validation>/.test(report)) fail(`Mustang ${name}\n${report.slice(0, 1500)}`)
  }
}))
console.log(`Mustang: ${names.length} ZUGFeRD-PDF geprüft`)

if (process.env.VERAPDF) {
  const report = await $`${process.env.VERAPDF} --flavour 3b --format text ${names.flatMap((n) => [join(out, `${n}.zugferd.pdf`), join(out, `${n}.xrechnung.pdf`)])}`.quiet().nothrow().text()
  for (const line of report.split('\n').filter((l) => l && !l.startsWith('PASS'))) fail(`veraPDF ${line}`)
  console.log(`veraPDF: ${report.match(/^PASS/gm)?.length ?? 0} Dateien sind PDF/A-3b`)
}
console.log(failures ? `${failures} Fehler` : 'Alles bestanden')
process.exit(failures ? 1 : 0)
