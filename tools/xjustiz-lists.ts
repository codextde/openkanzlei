// bun tools/xjustiz-lists.ts: courts, subject areas, roles and kinds of documents of the XJustiz standard, from the code lists the
// BLK-AG IT-Standards publishes on xrepository.de. Run it when a list has a new version; the versions of the standard itself stand in src/core/legal/xjustiz.ts.
import { join } from 'node:path'
import { elements, plain } from '../src/core/legal/library/markup.ts'

const site = 'https://www.xrepository.de/api/xrepository'
const urn = (list: string) => `urn:xoev-de:xjustiz:codeliste:gds.${list}`
const load = async (path: string) => {
  const response = await fetch(`${site}/${path}`, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; document-reader/1.0)' }, signal: AbortSignal.timeout(60_000) })
  if (!response.ok) throw new Error(`${path}: ${response.status}`)
  return response.text()
}
async function list(name: string) {
  const version = /<dat:version>([\d.]+)</.exec(await load(`${urn(name)}/gueltigeVersion`))?.[1]
  if (!version) throw new Error(`${name}: keine Version`)
  const xml = await load(`${urn(name)}_${version}/genericode`)
  return { version, rows: [...elements(xml, 'Row')].map((row) => [...elements(row, 'SimpleValue')].map(plain) as [code: string, name: string]).sort(([a], [b]) => a.localeCompare(b)) }
}
/** Dissolved courts, entries for tests and prisons take no messages from lawyers. */
const unwanted = /^(aufgel|ZZ |Justizvollzug|Jugendarrest|Jugendstraf|Jugendanstalt|Sozialtherap)/i

const out: { source: string; versions: Record<string, string>; [list: string]: unknown } = { source: 'https://www.xrepository.de, Codelisten GDS der BLK-AG IT-Standards in der Justiz', versions: {} }
for (const [key, name] of [['courts', 'gerichte'], ['areas', 'sachgebiet'], ['roles', 'rollenbezeichnung'], ['kinds', 'dokumentklasse']] as const) {
  const { version, rows } = await list(name)
  out.versions[key] = version
  out[key] = Object.fromEntries(rows.filter(([, label]) => key !== 'courts' || !unwanted.test(label)))
  console.log(`${name} ${version}: ${Object.keys(out[key] as object).length}`)
}
await Bun.write(join(import.meta.dir, '../src/data/recht/xjustiz.json'), `${JSON.stringify(out)}\n`)
