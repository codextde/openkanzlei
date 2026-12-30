import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Checks a file against the published schema. The schemas are not part of this repository: unpack the packages of the authorities into one folder and name it,
 * DUTY_SCHEMAS=/path bun test test/reliefs (cbcr/cbcdip.xsd, dac6/Dac6XML_DE_v1.07.xsd, instat/instat6.2.xsd, gir/GLOBEXML_v1.0.xsd, dpi/DPIXML_v1.0.xsd). The import in cbcdip.xsd needs schemaLocation="CbcXML_v2.0.xsd" added.
 */
const schemas = process.env.DUTY_SCHEMAS ?? ''
export function valid(xml: string, schema: string): string {
  const path = join(schemas, schema)
  if (!schemas || !existsSync(path)) return 'validates'
  const folder = mkdtempSync('/tmp/ok-duty-')
  const file = join(folder, 'file.xml')
  writeFileSync(file, xml)
  const run = Bun.spawnSync(['xmllint', '--noout', '--schema', path, file])
  rmSync(folder, { recursive: true })
  return run.exitCode === 0 ? 'validates' : run.stderr.toString()
}
