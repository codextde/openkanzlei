/** Turns the published XML schemas of the social security procedures into src/data/lohn/sv-schemas.json and sv-answers.json, so the program can write and check
    the records, and read what comes back, without the schema files: bun tools/svSchemas.ts <folder a1> <folder rvbea> <folder dxbd> <folder eau> <folder kea> <folder sva> <folder ub> <folder azk> <folder pueg> <folder soka> <folder dstv>. The one of SOKA-BAU takes both its archives, the one of DSTV what lies in inbound and outbound. Sources: see `sets`. „-“ keeps what is stored. */
import { readFileSync, writeFileSync } from 'node:fs'
import { XMLParser } from 'fast-xml-parser'
import type { SchemaElement, SchemaGroup, SchemaText, SchemaType, XmlSchema } from '../src/core/payroll/xmlSchema.ts'

const sets = [
  { key: 'a1', file: 'SV_Header_AGTOSV_A1_3.0.0.xsd', root: 'AGTOSV', keep: ['A1_Antrag_Beamte', 'A1_Antrag_Entsendung', 'A1_Antrag_Grenzgaenger', 'A1_Ausnahmevereinbarung_Arbeitgeber', 'Antrag_Flug_Und_Kabinenbesatzungen', 'Antrag_Gme_Ein_Arbeitgeber', 'Antrag_Gme_Global'], title: 'A1-Anträge, Schemata 3.0.0 vom 30.07.2026, gültig ab 01.01.2027', url: 'https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/entsendung_a1/xml_schemata_fehlerkataloge/A1A-106_V_3_0_0_Stand_30072026.zip' },
  { key: 'rvbea', file: 'SV_Header_AGTOSV_RVBEA.xsd', root: 'AGTOSV', keep: ['DXEB'], title: 'rvBEA, Datensatz DXEB, Schemata 3.0.0, gültig ab 01.01.2025', url: 'https://www.dsrv.info/SharedDocs/Downloads/DE/20_Unsere_Verfahren/01_nationaler_Datenaustausch/03_Arbeitgeber/10_Downloads_Services/02_A1_GML_rvBEA/rvBEA_Schemata_ab_01_01_2025' },
  { key: 'firm', file: 'DXBD_AGTOSV_1.0.0.xsd', root: 'AGTOSV', keep: ['DXBD'], title: 'Betriebsdatenpflege, Datensatz DXBD 1.0.0, Verfahrensanforderung 1.6, gültig ab 01.01.2027', url: 'https://statistik.arbeitsagentur.de/DE/Navigation/Service/Dialogverfahren-DXBD/Verfahrensanforderung-DXBD-Nav.html' },
  { key: 'sickNote', file: 'EAU-AGTOSV-root-3.0.0.xsd', root: 'AGTOSV', keep: [], title: 'eAU, Anforderung durch den Arbeitgeber, Schemata 3.0.0 vom 27.04.2026, gültig ab 01.01.2027', url: 'https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/eau/vb_anlagen/eAU-XML-Schemata-01.01.2027_Stand_27.04.2026.zip' },
  { key: 'shortTime', file: 'SV_Header_AGTOSV-1.0.1.xsd', root: 'AGTOSV', keep: [], any: { file: 'KUG-Basis-Antrag-1.0.2.xsd', name: 'Kug' }, title: 'KEA, Kurzarbeitergeld-Einkommensbescheinigungen elektronisch annehmen, Schemata 1.0.2', url: 'https://www.arbeitsagentur.de/datei/unterlagen-kea-datensatz-1-0-2_ba054773.zip' },
  { key: 'sva', file: 'SV_Header_AGTOSV_106c_2.0.0.xsd', root: 'AGTOSV', keep: ['Sva_Antrag_Entsendung', 'Sva_Antrag_Av'], title: 'SVA, Anträge für Staaten mit Abkommen, Schemata 2.0.0, gültig ab 01.01.2027', url: 'https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/sva_verfahren/xml_schemata_fehlerkataloge_1/106c_V_2_0_0.zip' },
  { key: 'clearance', file: 'SV_Header_AGTOSV_BUB_V1_1_0.xsd', root: 'AGTOSV', keep: [], title: 'Unbedenklichkeitsbescheinigung, Schemata vom 01.07.2026', url: 'https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/unbedenklichkeitsbescheinigung/vb_anlagen_1/UB_20260701.zip' },
  { key: 'membership', file: 'SV_Header_AGTOSV_AZK_V1_0_0.xsd', root: 'AGTOSV', keep: [], title: 'Abfrage der zuständigen Krankenkasse, Schemata 1.0.0', url: 'https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/abfrage_krankenkassen/xml_2/XML_Schemata_GG.zip' },
  { key: 'children', file: 'SV_Header_AGTOSV_PUEG.xsd', root: 'AGTOSV', keep: [], title: 'DaBPV, Elterneigenschaft und Zahl der Kinder für die Pflegeversicherung, Schemata 1.0.0 vom 19.06.2024', url: 'https://www.dsrv.info/PUEG' },
  { key: 'fund', file: 'SV_Header_AGTOSV_UKV.xsd', root: 'AGTOSV', keep: [], title: 'Meldungen an SOKA-BAU (§ 110 SGB IV), Schemata UKV 1.1.1 vom 24.11.2026', url: 'https://www.soka-bau.de/soka-bau-a-z/meldeverfahren-gemeinsamer-einrichtungen' },
  { key: 'agencyOther', file: 'SV_Header_AGTOSV-1.0.0.xsd', root: 'AGTOSV', keep: [], title: 'BEA, Teilarbeitslosengeld und Versicherungspflicht auf Antrag, Datensatz DSTV, Schemata 1.0.0, gültig ab 01.01.2025', url: 'https://www.arbeitsagentur.de/datei/xsd-dateien-dstv-1-0-0-ab-01-01-2025_ba050786.zip' },
]
/** What the receivers send back: the same folders, by their number. */
const answers = [
  { key: 'a1', folder: 0, file: 'SV_Header_SVTOAG_A1_3.0.0.xsd', root: 'SVTOAG', keep: [], title: 'A1, Bewilligung und Ablehnung, Schemata 2.0.0', url: sets[0]!.url },
  { key: 'payData', folder: 1, file: 'SV_Header_SVTOAG_RVBEA.xsd', root: 'SVTOAG', keep: ['DXAR'], title: 'rvBEA, Anforderung DXAR, Schemata 3.0.0, gültig ab 01.01.2025', url: sets[1]!.url },
  { key: 'firm', folder: 2, file: 'DXBD_SVTOAG_1.0.0.xsd', root: 'SVTOAG', keep: [], title: 'Betriebsdatenpflege, Erwiderung DXBE 1.0.0, gültig ab 01.01.2027', url: sets[2]!.url },
  { key: 'sickNote', folder: 3, file: 'EAU-SVTOAG_root-3.0.0.xsd', root: 'SVTOAG', keep: [], title: 'eAU, Rückmeldung der Krankenkasse, Schemata 3.0.0 vom 27.04.2026, gültig ab 01.01.2027', url: sets[3]!.url },
  { key: 'sva', folder: 5, file: 'SV_Header_SVTOAG_106c_1.0.0.xsd', root: 'SVTOAG', keep: [], title: 'SVA, Genehmigung und Ablehnung, Schemata 1.0.0', url: sets[5]!.url },
  { key: 'clearance', folder: 6, file: 'SV_Header_SVTOAG_BUB_V2_0_0.xsd', root: 'SVTOAG', keep: [], title: 'Unbedenklichkeitsbescheinigung, Antwort der Krankenkasse 2.0.0', url: sets[6]!.url },
  { key: 'membership', folder: 7, file: 'SV_Header_SVTOAG_AZK_V1_0_0.xsd', root: 'SVTOAG', keep: [], title: 'Zuständige Krankenkasse, Antwort 1.0.0', url: sets[7]!.url },
  { key: 'children', folder: 8, file: 'SV_Header_SVTOAG_PUEG.xsd', root: 'SVTOAG', keep: [], title: 'DaBPV, Antwort des Bundeszentralamts für Steuern 1.0.0', url: sets[8]!.url },
  { key: 'fund', folder: 9, file: 'SV_Header_SVTOAG_UKR.xsd', root: 'SVTOAG', keep: [], title: 'Rückmeldungen von SOKA-BAU, Schemata UKR 1.2.1 vom 07.12.2026', url: sets[9]!.url },
  { key: 'agencyOther', folder: 10, file: 'SV_Header_SVTOAG.xsd', root: 'SVTOAG', keep: [], title: 'BEA, Rückmeldung zum Datensatz DSTV, Schemata 1.0.0', url: sets[10]!.url },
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
    const space = attr(schema, 'targetNamespace')!
    files.set(name, { top: kids(schema), prefixes, space })
    for (const i of kids(schema)) if (['import', 'include'].includes(tagOf(i))) load(attr(i, 'schemaLocation')!)
    // What is included speaks for the same space.
    for (const i of kids(schema)) if (tagOf(i) === 'include') files.get(name)!.top.push(...files.get(attr(i, 'schemaLocation')!)!.top)
  }
  load(file)
  if (any) load(any.file)
  const bySpace = new Map([...files.values()].reverse().map((f) => [f.space, f]))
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
      // A first day is a rule of the procedure, checked there.
      if (Number.isNaN(v)) continue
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
    const attrs = kids(n).filter((c) => tagOf(c) === 'attribute').map((c) => ({ name: attr(c, 'name')!, ...(attr(c, 'fixed') ? { fixed: attr(c, 'fixed')! } : {}), ...(attr(c, 'use') === 'optional' ? { min: 0 as const } : {}) }))
    return { ...(g ? { group: group(f, g) } : {}), ...(attrs.length ? { attrs } : {}) }
  }
  const group = (f: File, n: Raw): SchemaGroup => {
    const choice = tagOf(n) === 'choice'
    // Of the choice of applications only ours; every other reference is a field.
    const chosen = choice && kids(n).some((c) => keep.includes(attr(c, 'ref')?.replace(/^.*:/, '') ?? ''))
    const parts = kids(n).flatMap((c): (SchemaElement | SchemaGroup)[] => {
      const t = tagOf(c)
      if (t === 'element') {
        const e = element(f, c, chosen)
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
  const element = (f: File, n: Raw, chosen = false): SchemaElement | null => {
    const ref = attr(n, 'ref')
    if (ref) {
      const [file2, local] = at(f, ref)!
      if (chosen && !keep.includes(local)) return null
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
if (folders.length !== sets.length) throw new Error('bun tools/svSchemas.ts <a1> <rvbea> <dxbd> <eau> <kea> <sva> <ub> <azk> <pueg> <soka> <dstv>')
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
