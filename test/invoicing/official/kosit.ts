import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The official KoSIT validator, started once for many files. */
export interface Verdict {
  accepted: boolean
  /** Rule numbers with the weight they have after scenarios.xml. */
  rules: Map<string, string>
  /** Why no rule was looked at: the schema failed, no scenario fits, or the engine broke off. */
  stopped: 'schema' | 'scenario' | 'aborted' | null
  /** First lines of what the schema says. */
  detail: string
}

const find = (folder: string, pattern: RegExp) => join(folder, readdirSync(folder).find((n) => pattern.test(n)) ?? '')

/** A schema that lets everything through: the validator insists on one. */
const anything = (space: string, name: string) => `<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="${space}"><xs:element name="${name}"><xs:complexType mixed="true"><xs:sequence><xs:any processContents="skip" minOccurs="0" maxOccurs="unbounded"/></xs:sequence><xs:anyAttribute processContents="skip"/></xs:complexType></xs:element></xs:schema>`
const open: [file: string, space: string, name: string][] = [['Invoice.xsd', 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2', 'Invoice'], ['CreditNote.xsd', 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2', 'CreditNote'], ['CrossIndustryInvoice.xsd', 'urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100', 'CrossIndustryInvoice']]
const openSchema = (file: string) => `<validateWithXmlSchema><resource><name>offen</name><location>resources/open/${file}</location></resource></validateWithXmlSchema>`

/** The scenarios with open schemas, so that the rules answer on fragments too; any other identifier gets the rules of CEN. */
function withoutSchema(scenarios: string): string {
  const relaxed = scenarios.replace(/<validateWithXmlSchema>[\s\S]*?<\/validateWithXmlSchema>/g, (step) => openSchema(step.includes('CrossIndustry') ? 'CrossIndustryInvoice.xsd' : step.includes('CreditNote') ? 'CreditNote.xsd' : 'Invoice.xsd'))
  const names = '<namespace prefix="i">urn:oasis:names:specification:ubl:schema:xsd:Invoice-2</namespace><namespace prefix="c">urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2</namespace><namespace prefix="b">urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2</namespace><namespace prefix="rsm">urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100</namespace><namespace prefix="ram">urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100</namespace><namespace prefix="rep">http://www.xoev.de/de/validator/varl/1</namespace>'
  const known = '(starts-with(., "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0") or . = "urn:cen.eu:en16931:2017")'.replaceAll('"', "'")
  const other = (name: string, match: string, xsl: string, file: string) => `<scenario><name>${name}</name><description><p>${name}</p></description>${names}<match>${match}</match>${openSchema(file)}<validateWithSchematron><resource><name>${name}</name><location>${xsl}</location></resource></validateWithSchematron><createReport><resource><name>Report</name><location>resources/xrechnung-report.xsl</location></resource></createReport><acceptMatch>/rep:report/rep:assessment[1]/rep:accept[1]</acceptMatch></scenario>`
  const ubl = (prefix: string) => `exists(/${prefix}[not(b:CustomizationID[${known}])])`
  const rest = other('CEN UBL Invoice', ubl('i:Invoice'), 'resources/ubl/2.1/xsl/EN16931-UBL-validation.xsl', 'Invoice.xsd') + other('CEN UBL CreditNote', ubl('c:CreditNote'), 'resources/ubl/2.1/xsl/EN16931-UBL-validation.xsl', 'CreditNote.xsd')
    + other('CEN CII', `exists(/rsm:CrossIndustryInvoice[not(rsm:ExchangedDocumentContext/ram:GuidelineSpecifiedDocumentContextParameter/ram:ID[${known}])])`, 'resources/cii/16b/xsl/EN16931-CII-validation.xsl', 'CrossIndustryInvoice.xsd')
  return relaxed.replace('<noScenarioReport>', `${rest}<noScenarioReport>`)
}

function read(path: string): Verdict {
  // A missing report says nothing about the file; counting it would hide that the validator never ran.
  if (!existsSync(path)) throw new Error(`KoSIT hat keinen Bericht geschrieben: ${path}`)
  const report = readFileSync(path, 'utf8')
  const weights = new Map([...report.matchAll(/<s:customLevel level="([^"]*)">([^<]*)/g)].flatMap(([, level, ids]) => ids!.trim().split(/\s+/).map((id): [string, string] => [id, level!])))
  const step = (id: string) => new RegExp(`<rep:validationStepResult id="${id}"[\\s\\S]*?(?:/>|</rep:validationStepResult>)`).exec(report)?.[0] ?? ''
  const schema = [...step('val-xsd').matchAll(/<rep:message [^>]*>([^<]*)/g)].map((m) => m[1]!.trim())
  const messages = [...report.matchAll(/<rep:message id="val-sch[^"]*"[^>]*>/g)].map(([tag]) => ({ code: / code="([^"]*)"/.exec(tag)?.[1] ?? '?', level: / level="([^"]*)"/.exec(tag)?.[1] ?? '?' }))
  const steps = [...report.matchAll(/<rep:validationStepResult id="val-sch[^"]*" valid="([^"]*)"/g)]
  const broken = /Error processing schematron validation[^<]*/.exec(report)?.[0]
  return {
    accepted: report.includes('<rep:accept>'), rules: new Map(messages.map((m) => [m.code, (weights.get(m.code) ?? m.level).replace('information', 'info')])),
    stopped: schema.length ? 'schema' : report.includes('<rep:noScenarioMatched') || !report.includes('<rep:scenarioMatched') ? 'scenario' : broken || steps.length === 0 ? 'aborted' : null,
    detail: broken ?? schema.slice(0, 2).join(' | '),
  }
}

/** `rulesOnly` lets the XML schemas pass everything. Files are written below `work`; the tools are only read. */
export async function kosit(tools: string, work: string, xmls: string[], rulesOnly = false): Promise<Verdict[]> {
  const jar = find(tools, /^validator.*standalone\.jar$/)
  const configuration = find(tools, /^xrechnung.*configuration/)
  const folder = join(work, rulesOnly ? 'rules' : 'full')
  rmSync(folder, { recursive: true, force: true })
  mkdirSync(join(folder, 'in'), { recursive: true })
  const scenarios = join(folder, 'scenarios.xml')
  const original = readFileSync(join(configuration, 'scenarios.xml'), 'utf8')
  writeFileSync(scenarios, rulesOnly ? withoutSchema(original) : original)
  let repository = configuration
  if (rulesOnly) {
    repository = join(folder, 'repository')
    cpSync(join(configuration, 'resources'), join(repository, 'resources'), { recursive: true })
    mkdirSync(join(repository, 'resources/open'))
    for (const [file, space, name] of open) writeFileSync(join(repository, 'resources/open', file), anything(space, name))
  }
  const paths = xmls.map((xml, index) => {
    const path = join(folder, 'in', `${index}.xml`)
    writeFileSync(path, xml)
    return path
  })
  const count = Math.min(2, Math.ceil(paths.length / 300))
  const lanes = Array.from({ length: count }, (_, lane) => paths.filter((_, i) => i % count === lane))
  await Promise.all(lanes.map(async (lane) => {
    for (let at = 0; at < lane.length; at += 1000) await Bun.spawn(['java', '-Xmx2g', '-jar', jar, '-s', scenarios, '-r', `${repository}/`, '-o', join(folder, 'out'), ...lane.slice(at, at + 1000)], { stdout: 'ignore', stderr: Bun.file(join(folder, `log-${lanes.indexOf(lane)}.txt`)) }).exited
  }))
  return xmls.map((_, index) => read(join(folder, 'out', `${index}-report.xml`)))
}
