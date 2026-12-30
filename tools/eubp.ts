// bun tools/eubp.ts <eubp_V3.5.0.xml>: field rules of the euBP files, from the layout in the free euBP-Datentool of the Deutsche Rentenversicherung.
// ZIP under "euBP-Datentool" on https://www.deutsche-rentenversicherung.de/euBP. Only the rules are taken over, not the file.
import { readFileSync, writeFileSync } from 'node:fs'
import type { EubpField } from '../src/core/payroll/eubpFormat.ts'

const path = process.argv[2]
if (!path) throw new Error('bun tools/eubp.ts <eubp_V3.5.0.xml>')
const xml = readFileSync(path, 'utf8').replace(/<!--[\s\S]*?-->/g, '')
const kinds: Record<string, EubpField['kind']> = { fix: 'fixed', zeichen: 'text', zahl: 'number', wertebereich: 'number', datum: 'date' }
const checks: Record<string, EubpField['check']> = { PruefenBBNR: 'company', PruefenABSN: 'sender', PruefenZeitstempel: 'stamp', PruefenEmail: 'mail' }

const records: Record<string, { error: string; fields: EubpField[] }> = {}
const open: { fields: EubpField[]; saved: Map<string, EubpField> }[] = []
let version = ''
for (const [, close, tag, rest] of xml.matchAll(/<(\/?)([a-z]+)\b([^>]*)>/g)) {
  if (close) {
    if (tag === 'satz' || tag === 'baustein') open.pop()
    continue
  }
  const at = Object.fromEntries([...rest!.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1]!, m[2] ?? m[3]!]))
  const here = open.at(-1)
  const key = (ref = '') => ref.split('!')[0]!.toLowerCase()
  if (tag === 'satz') {
    const record = { error: at.fehler!, fields: [] }
    records[at.name!.toUpperCase()] = record
    open.push({ fields: record.fields, saved: new Map() })
  } else if (tag === 'baustein') {
    const count = here!.saved.get(key(at.anzahl))
    if (!count) throw new Error(`${at.name}: ${at.anzahl}`)
    const block: EubpField = { name: at.name!, kind: 'block', length: 0, count: count.name, error: at.fehler, fields: [] }
    here!.fields.push(block)
    open.push({ fields: block.fields!, saved: new Map() })
  } else if (tag === 'bereich') {
    here!.fields.at(-1)!.range = [Number(at.von), Number(at.bis)]
  } else if (kinds[tag!]) {
    const field: EubpField = { name: at.name!, kind: kinds[tag!]!, length: Number(at.laenge) }
    if (at.inhalt === 'M') field.must = true
    if (tag === 'fix') field.value = at.wert
    else if (tag !== 'datum' && at.pattern) field.pattern = at.pattern.replace(/\+\+$/, '+')
    const check = checks[at.class?.split('.').at(-1) ?? '']
    if (check) field.check = check
    const same = /^=?((?:vosz|dsan):[\w-]+)(?:!vsatz)?$/.exec(at.vergleiche ?? '')?.[1]
    if (same && !check) field.same = same
    if (at.fehler) field.error = at.fehler
    here!.fields.push(field)
    if (at.speichern) here!.saved.set(key(at.speichern), field)
    if (field.name === 'verges') version = field.value!.trim()
  }
}
const rows = Object.entries(records).map(([name, r]) => `    ${JSON.stringify(name)}: { "error": ${JSON.stringify(r.error)}, "fields": [\n${r.fields.map((f) => `      ${JSON.stringify(f)}`).join(',\n')}\n    ] }`)
writeFileSync(new URL(`../src/data/lohn/eubp-${version}.json`, import.meta.url), `{\n  "version": ${JSON.stringify(version)}, "from": "2025-01-01", "until": "2027-09-30",\n  "source": "https://www.deutsche-rentenversicherung.de/euBP, euBP-Datentool, Stand 28.05.2025",\n  "records": {\n${rows.join(',\n')}\n  }\n}\n`)
console.log(version, Object.keys(records).join(' '))
