import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import { readTaxonomy, releases, type Taxonomy, type TaxonomyVersion, wanted } from '../../../core/closing/ebilanz/taxonomy.ts'
import type { Db } from '../../db.ts'
import { AppError } from '../../module.ts'

/** Developers keep a copy beside the other data (bun tools/taxonomy.ts); it is ignored by git because we may not publish it. */
const shared = join(import.meta.dir, '../../../data/ebilanz')
const fileName = (version: TaxonomyVersion) => `taxonomy-${version}.json`
const paths = (db: Db, version: TaxonomyVersion) => [join(db.dir, 'taxonomy', fileName(version)), join(shared, fileName(version))]
const cache = new Map<string, Taxonomy>()

export function loadTaxonomy(db: Db, version: TaxonomyVersion): Taxonomy | null {
  const path = paths(db, version).find((p) => existsSync(p))
  if (!path) return null
  const known = cache.get(path)
  if (known) return known
  const taxonomy = JSON.parse(readFileSync(path, 'utf8')) as Taxonomy
  cache.set(path, taxonomy)
  return taxonomy
}

export function requireTaxonomy(db: Db, version: TaxonomyVersion): Taxonomy {
  const taxonomy = loadTaxonomy(db, version)
  if (!taxonomy) throw new AppError(`Die Taxonomie ${version} ist noch nicht geladen. Sie steht unter „E-Bilanz“ mit einem Klick bereit und kommt direkt von esteuer.de.`)
  return taxonomy
}

/** Checks size and fingerprint of the official ZIP and builds the positions from it. */
export function buildTaxonomy(version: TaxonomyVersion, zip: Uint8Array): Taxonomy {
  const release = releases[version]
  const sha = createHash('sha256').update(zip).digest('hex')
  if (zip.byteLength !== release.bytes || sha !== release.sha256) throw new AppError(`Das ist nicht das amtliche Paket der Taxonomie ${version} vom ${release.date.split('-').reverse().join('.')}. Es wurde nicht übernommen.`)
  const pattern = wanted(release.date)
  return readTaxonomy(version, unzipSync(zip, { filter: (f) => pattern.test(f.name) }))
}

export function writeTaxonomy(dir: string, taxonomy: Taxonomy): string {
  mkdirSync(dir, { recursive: true })
  const path = join(dir, fileName(taxonomy.version))
  writeFileSync(`${path}.tmp`, JSON.stringify(taxonomy))
  renameSync(`${path}.tmp`, path)
  cache.delete(path)
  return path
}
export const installTaxonomy = (db: Db, version: TaxonomyVersion, zip: Uint8Array) => writeTaxonomy(join(db.dir, 'taxonomy'), buildTaxonomy(version, zip))

export async function downloadTaxonomy(version: TaxonomyVersion): Promise<Uint8Array> {
  const response = await fetch(releases[version].url, { signal: AbortSignal.timeout(90_000) }).catch(() => null)
  if (!response?.ok) throw new AppError('esteuer.de antwortet nicht. Sie können das Paket dort auch von Hand laden und hier ablegen.')
  return new Uint8Array(await response.arrayBuffer())
}

export interface TaxonomyState {
  version: TaxonomyVersion
  date: string
  url: string
  loaded: boolean
}
export const taxonomyStates = (db: Db): TaxonomyState[] =>
  Object.values(releases).map(({ version, date, url }) => ({ version, date, url, loaded: paths(db, version).some((p) => existsSync(p)) }))
