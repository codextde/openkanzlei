/** Turns the published XML schemas of the social security procedures into src/data/lohn/sv-schemas.json and sv-answers.json, so the program can write and check
    the records, and read what comes back, without the schema files: bun tools/svSchemas.ts <folder a1> <folder rvbea> <folder dxbd> <folder eau> <folder kea>. Sources: see `sets`. „-“ keeps what is stored. */
import { readFileSync, writeFileSync } from 'node:fs'
import { XMLParser } from 'fast-xml-parser'
import type { SchemaElement, SchemaGroup, SchemaText, SchemaType, XmlSchema } from '../src/core/payroll/xmlSchema.ts'

const sets = [
  { key: 'a1', file: 'SV_Header_AGTOSV_A1_3.0.0.xsd', root: 'AGTOSV', keep: ['A1_Antrag_Entsendung', 'A1_Ausnahmevereinbarung_Arbeitgeber'], title: 'A1-Anträge, Schemata 3.0.0 vom 30.07.2026, gültig ab 01.01.2027', url: 'https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/entsendung_a1/xml_schemata_fehlerkataloge/A1A-106_V_3_0_0_Stand_30072026.zip' },
  { key: 'rvbea', file: 'RVBEA_Antwort_V3_0_0.xsd', root: 'DXEB', keep: [], title: 'rvBEA, Datensatz DXEB 3.0.0', url: 'https://www.rvbea.de' },
  { key: 'firm', file: 'DXBD_AGTOSV_1.0.0.xsd', root: 'AGTOSV', keep: ['DXBD'], title: 'Betriebsdatenpflege, Datensatz DXBD 1.0.0, Verfahrensanforderung 1.6, gültig ab 01.01.2027', url: 'https://statistik.arbeitsagentur.de/DE/Navigation/Service/Dialogverfahren-DXBD/Verfahrensanforderung-DXBD-Nav.html' },
  { key: 'sickNote', file: 'EAU-AGTOSV-root-3.0.0.xsd', root: 'AGTOSV', keep: [], title: 'eAU, Anforderung durch den Arbeitgeber, Schemata 3.0.0 vom 27.04.2026, gültig ab 01.01.2027', url: 'https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/eau/vb_anlagen/eAU-XML-Schemata-01.01.2027_Stand_27.04.2026.zip' },
  { key: 'shortTime', file: 'SV_Header_AGTOSV-1.0.1.xsd', root: 'AGTOSV', keep: [], any: { file: 'KUG-Basis-Antrag-1.0.2.xsd', name: 'Kug' }, title: 'KEA, Kurzarbeitergeld-Einkommensbescheinigungen elektronisch annehmen, Schemata 1.0.2', url: 'https://www.arbeitsagentur.de/datei/unterlagen-kea-datensatz-1-0-2_ba054773.zip' },
]
/** What the receivers send back: the same folders, by their number. */
const answers = [
  { key: 'a1', folder: 0, file: 'SV_Header_SVTOAG_A1_3.0.0.xsd', root: 'SVTOAG', keep: [], title: 'A1, Bewilligung und Ablehnung, Schemata 2.0.0', url: sets[0]!.url },
  { key: 'firm', folder: 2, file: 'DXBD_SVTOAG_1.0.0.xsd', root: 'SVTOAG', keep: [], title: 'Betriebsdatenpflege, Erwiderung DXBE 1.0.0, gültig ab 01.01.2027', url: sets[2]!.url },
  { key: 'sickNote', folder: 3, file: 'EAU-SVTOAG_root-3.0.0.xsd', root: 'SVTOAG', keep: [], title: 'eAU, Rückmeldung der Krankenkasse, Schemata 3.0.0 vom 27.04.2026, gültig ab 01.01.2027', url: sets[3]!.url },
]
type Raw = { ':@'?: Record<string, string> } & Record<string, unknown>
/** The files say their encoding themselves; some are UTF-8, some ISO 8859-1. */
const decode = (bytes: Uint8Array): string => new TextDecoder(/encoding=["']([\w-]+)/.exec(new TextDecoder('latin1').decode(bytes.subarray(0, 200)))?.[1] ?? 'utf-8').decode(bytes)
const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: '', parseTagValue: false, parseAttributeValue: false })
const tagOf = (n: Raw) => Object.keys(n).find((k) => k !== ':@')!.replace(/^xsd?:/, '')
const kids = (n: Raw) => (n[Object.keys(n).find((k) => k !== ':@')!] as Raw[]).filter((c) => !('#text' in c) && !('#comment' in c))
const attr = (n: Raw, name: string) => n[':@']?.[name]

/** `any`: what stands where the schema takes whatever comes. */
function build(folder: string, { file, root, keep, any }: { file: string; root: string; keep: string[]; any?: { file: string; name: string } }): XmlSchema {
  const spaces: string[] = []
  const types: Record<string, SchemaType> = {}
  const files = new Map<string, { top: Raw[]; prefixes: Record<string, string>; space: string }>()
  const load = (name: string) => {
    if (files.has(name)) return
    const doc = parser.parse(decode(readFileSync(`${folder}/${name}`))) as Raw[]
    const schema = doc.find((n) => tagOf(n) === 'schema')!
    const prefixes = Object.fromEntries(Object.entries(schema[':@'] ?? {}).filter(([k]) => k.startsWith('xmlns')).map(([k, v]) => [k.slice(6), v]))
    files.set(name, { top: kids(schema), prefixes, space: attr(schema, 'targetNamespace')! })
    for (const i of kids(schema)) if (tagOf(i) === 'import') load(attr(i, 'schemaLocation')!)
  }
  load(file)
  if (any) load(any.file)
  const bySpace = new Map([...files.values()].map((f) => [f.space, f]))
  type File = NonNullable<ReturnType<typeof files.get>>
  const at = (f: File, name: string): [File, string] | null => {
    const [prefix, local] = name.includes(':') ? name.split(':') as [string, string] : ['', name]
    const found = bySpace.get(f.prefixes[prefix] ?? '')
    return found ? [found, local] : null
  }
  const top = (f: File, kind: string[], name: string) => f.top.find((n) => kind.includes(tagOf(n)) && attr(n, 'name') === name)
  const index = (space: string) => (spaces.includes(space) || spaces.push(space), spaces.indexOf(space))
  const count = (n: Raw) => ({ ...(attr(n, 'minOccurs') === '0' ? { min: 0 as const } : {}), ...(attr(n, 'maxOccurs') ? { max: attr(n, 'maxOccurs') === 'unbounded' ? 9999 : Number(attr(n, 'maxOccurs')) } : {}) })

  const simple = (f: File, n: Raw): SchemaText => {
    const r = kids(n).find((c) => tagOf(c) === 'restriction')!
    const rules: SchemaText = {}
    const base = attr(r, 'base')!
    const parent = at(f, base)
    if (parent) Object.assign(rules, simple(parent[0], top(parent[0], ['simpleType'], parent[1])!))
    else if (/(date|dateTime|integer|decimal|boolean|positiveInteger|nonNegativeInteger|int)$/.test(base)) rules.is = base.replace(/^.*:/, '').replace(/^(positiveInteger|nonNegativeInteger|int)$/, 'integer') as NonNullable<SchemaText['is']>
    const values = kids(r).filter((c) => tagOf(c) === 'enumeration').map((c) => attr(c, 'value')!)
    if (values.length) rules.values = values
    // Patterns of one step are alternatives.
    const patterns = kids(r).filter((c) => tagOf(c) === 'pattern').map((c) => attr(c, 'value')!)
    if (patterns.length) rules.patterns = [...(rules.patterns ?? []), patterns.map((p) => p.replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16)))).join('|')]
    for (const c of kids(r)) {
      const v = Number(attr(c, 'value'))
      const t = tagOf(c)
      if (t === 'length') rules.length = [v, v]
      if (t === 'minLength') rules.length = [v, rules.length?.[1] ?? 1e6]
      if (t === 'maxLength') rules.length = [rules.length?.[0] ?? 0, v]
      if (t === 'totalDigits') rules.digits = v
      if (t === 'fractionDigits') rules.fraction = v
      if (t === 'minInclusive') rules.range = [v, rules.range?.[1] ?? 1e15]
      if (t === 'maxInclusive') rules.range = [rules.range?.[0] ?? -1e15, v]
      if (t === 'maxExclusive') rules.range = [rules.range?.[0] ?? -1e15, v - 10 ** -(rules.fraction ?? 0)]
    }
    return rules
  }
  const typeOf = (f: File, name: string): string | undefined => {
    const found = at(f, name)
    if (!found) return /(date|dateTime|integer|decimal|boolean|positiveInteger|int)$/.test(name) ? own(`xs:${name.replace(/^.*:/, '')}`, () => ({ text: { is: name.replace(/^.*:/, '').replace(/^(positiveInteger|int)$/, 'integer') as NonNullable<SchemaText['is']> } })) : undefined
    const [file2, local] = found
    return own(`${index(file2.space)}:${local}`, () => define(file2, top(file2, ['complexType', 'simpleType'], local)!))
  }
  const own = (key: string, make: () => SchemaType): string => {
    if (!types[key]) {
      types[key] = {}
      types[key] = make()
    }
    return key
  }
  const define = (f: File, n: Raw): SchemaType => {
    if (tagOf(n) === 'simpleType') return { text: simple(f, n) }
    const complex = kids(n).find((c) => tagOf(c) === 'complexContent')
    if (complex) {
      const step = kids(complex)[0]!
      const [baseFile, local] = at(f, attr(step, 'base')!)!
      const base = types[typeOf(f, attr(step, 'base')!)!] ?? define(baseFile, top(baseFile, ['complexType'], local)!)
      const mine = inner(f, step)
      return tagOf(step) === 'extension' && base.group ? (mine.group ? { ...mine, group: { all: [base.group, mine.group] } } : base) : mine
    }
    return inner(f, n)
  }
  const inner = (f: File, n: Raw): SchemaType => {
    const g = kids(n).find((c) => ['sequence', 'choice'].includes(tagOf(c)))
    const attrs = kids(n).filter((c) => tagOf(c) === 'attribute').map((c) => ({ name: attr(c, 'name')!, ...(attr(c, 'fixed') ? { fixed: attr(c, 'fixed')! } : {}) }))
    return { ...(g ? { group: group(f, g) } : {}), ...(attrs.length ? { attrs } : {}) }
  }
  const group = (f: File, n: Raw): SchemaGroup => {
    const choice = tagOf(n) === 'choice'
    const parts = kids(n).flatMap((c): (SchemaElement | SchemaGroup)[] => {
      const t = tagOf(c)
      if (t === 'element') {
        const e = element(f, c, choice)
        return e ? [e] : []
      }
      if (t === 'any' && any) {
        const other = files.get(any.file)!
        return [element(other, top(other, ['element'], any.name)!)!]
      }
      return t === 'sequence' || t === 'choice' ? [group(f, c)] : []
    })
    return { [choice ? 'one' : 'all']: parts, ...count(n) } as SchemaGroup
  }
  const element = (f: File, n: Raw, choice = false): SchemaElement | null => {
    const ref = attr(n, 'ref')
    if (ref) {
      const [file2, local] = at(f, ref)!
      // Of the choice of applications only ours; every other reference is a field.
      if (choice && keep.length && !keep.includes(local)) return null
      return { ...element(file2, top(file2, ['element'], local)!)!, ...count(n) }
    }
    const inline = kids(n).find((c) => ['complexType', 'simpleType'].includes(tagOf(c)))
    const name = attr(n, 'name')!
    const type = attr(n, 'type') ? typeOf(f, attr(n, 'type')!) : inline ? own(`${index(f.space)}:${name}#${Object.keys(types).length}`, () => define(f, inline)) : undefined
    return { name, space: index(f.space), ...(type ? { type } : {}), ...(attr(n, 'nillable') === 'true' ? { nil: true as const } : {}), ...count(n) }
  }
  const main = files.get(file)!
  return { root: element(main, top(main, ['element'], root)!)!, spaces, types }
}

const folders = process.argv.slice(2)
if (folders.length !== sets.length) throw new Error('bun tools/svSchemas.ts <a1> <rvbea> <dxbd> <eau> <kea>')
const lines = (o: Record<string, unknown>, indent: string) => Object.entries(o).map(([k, v]) => `${indent}${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')
const write = (name: string, list: { key: string; folder?: number; file: string; root: string; keep: string[]; any?: { file: string; name: string }; title: string; url: string }[]) => {
  const target = new URL(`../src/data/lohn/${name}.json`, import.meta.url)
  const schemas = Object.fromEntries(list.map((s, n): [string, XmlSchema] => {
    const folder = folders[s.folder ?? n]!
    return [s.key, folder === '-' ? JSON.parse(readFileSync(target, 'utf8'))[s.key] : build(folder, s)]
  }))
  writeFileSync(target, `{\n  "sources": ${JSON.stringify(list.map(({ title, url }) => ({ title, url })), null, 2).replaceAll('\n', '\n  ')},\n${Object.entries(schemas).map(([k, s]) => `  ${JSON.stringify(k)}: {\n    "root": ${JSON.stringify(s.root)},\n    "spaces": ${JSON.stringify(s.spaces)},\n    "types": {\n${lines(s.types, '      ')}\n    }\n  }`).join(',\n')}\n}\n`)
  console.log(Object.entries(schemas).map(([k, s]) => `${name} ${k}: ${Object.keys(s.types).length} types, ${s.spaces.length} spaces`).join('\n'))
}
write('sv-schemas', sets)
write('sv-answers', answers)
