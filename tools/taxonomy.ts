// bun tools/taxonomy.ts [data folder]: loads the official HGB taxonomies 6.9 and 6.10 from esteuer.de and builds the positions the
// E-Bilanz needs. Without a folder they go to src/data/ebilanz for development; git ignores them, because XBRL Deutschland e.V.
// holds the rights and grants no open licence.
import { join, resolve } from 'node:path'
import type { TaxonomyVersion } from '../src/core/closing/ebilanz/taxonomy.ts'
import { buildTaxonomy, downloadTaxonomy, writeTaxonomy } from '../src/server/modules/closing/taxonomy.ts'

const target = process.argv[2] ? join(resolve(process.argv[2]), 'taxonomy') : join(import.meta.dir, '../src/data/ebilanz')
for (const version of ['6.9', '6.10'] as TaxonomyVersion[]) {
  const taxonomy = buildTaxonomy(version, await downloadTaxonomy(version))
  console.log(`${version}: ${taxonomy.positions.length} Positionen in ${writeTaxonomy(target, taxonomy)}`)
}
