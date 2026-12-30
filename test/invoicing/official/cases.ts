import { join } from 'node:path'
import { Glob } from 'bun'
import { buildCii } from '../../../src/core/einvoice/cii.ts'
import { samples } from '../samples.ts'
import { mutate, recategorise } from './mutants.ts'
import { cases as small, cii, ubl } from './small.ts'

export interface Case {
  name: string
  xml: string
}
const core = 'urn:cen.eu:en16931:2017'

const read = async (folder: string, patterns: string[]): Promise<Case[]> =>
  (await Promise.all(patterns.map(async (pattern) => Promise.all([...new Glob(pattern).scanSync(folder)].sort().map(async (path) => ({ name: path.split('/').slice(-2).join('/'), xml: await Bun.file(join(folder, path)).text() })))))).flat()

/** The same invoice as plain EN 16931: the KoSIT configuration knows no other CIUS than XRechnung. */
const asCore = (c: Case): Case => ({ name: `${c.name} (als EN 16931)`, xml: c.xml.replace(/(<(?:\w+:)?CustomizationID[^>]*>)[^<]*/, `$1${core}`).replace(/(GuidelineSpecifiedDocumentContextParameter>\s*<(?:\w+:)?ID[^>]*>)[^<]*/, `$1${core}`) })

/** Unit tests of CEN: many small, incomplete invoices in one file, one or two for each rule. */
function units(file: Case): Case[] {
  const root = /<testSet([^>]*)>/.exec(file.xml)?.[1] ?? ''
  const prefixes = [...root.matchAll(/ (xmlns:[\w-]+)="[^"]*"/g)]
  return [...file.xml.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<test>[\s\S]*?<((?:\w+:)?(?:Invoice|CreditNote|CrossIndustryInvoice))([\s>][\s\S]*?<\/\1>|[^>]*\/>)[\s\S]*?<\/test>/g)].map((m, n) => {
    const missing = prefixes.filter((p) => !m[2]!.slice(0, m[2]!.indexOf('>')).includes(`${p[1]}=`)).map((p) => p[0]).join('')
    return { name: `${file.name} #${n + 1}`, xml: `<${m[1]}${missing}${m[2]}` }
  })
}

export interface Group {
  title: string
  cases: () => Case[]
  /** Fragments that no schema lets through: only the rules are compared. */
  rulesOnly?: boolean
}

export async function groups(official: string, limit: number): Promise<Group[]> {
  const suite = await read(join(official, 'testsuite'), ['*/src/3/**/*.xml'])
  const later = await read(join(official, 'testsuite'), ['*/src/4/**/*.xml'])
  const examples = await read(join(official, 'cen'), ['*/ubl/examples/*.{xml,XML}', '*/cii/examples/*.xml', '*/test/testfiles/*.xml'])
  const tests = (await read(join(official, 'cen'), ['*/test/{Invoice,CreditNote}-unit-UBL/*.xml', '*/test/cii/*.xml'])).flatMap(units)
  const own = Object.entries(samples).flatMap(([name, invoice]) => (['zugferd', 'xrechnung'] as const).map((format) => ({ name: `${name} ${format}`, xml: buildCii(invoice, format) })))
  const bases = [...suite, ...examples.map(asCore), ...own]
  return [
    { title: 'KoSIT-Testsuite, XRechnung 3', cases: () => suite },
    { title: 'KoSIT-Testsuite, XRechnung 4 (Entwurf)', cases: () => later },
    { title: 'CEN-Beispiele', cases: () => examples },
    { title: 'CEN-Beispiele als EN 16931', cases: () => examples.map(asCore) },
    { title: 'CEN-Einzeltests je Regel', cases: () => tests, rulesOnly: true },
    { title: 'Eigene Rechnungen aus samples.ts', cases: () => own },
    { title: 'Fälle aus validate.test.ts', cases: () => small.map(([name, xml]) => ({ name, xml })) },
    { title: 'Mutanten UBL', cases: () => sample(bases.filter((c) => !c.xml.includes('CrossIndustryInvoice')), limit) },
    { title: 'Mutanten CII', cases: () => sample(bases.filter((c) => c.xml.includes('CrossIndustryInvoice')), limit) },
    { title: 'Zwei Änderungen: Steuerkategorie und eine weitere', cases: () => [...twice('UBL', ubl, limit / 4), ...twice('CII', cii, limit / 4)] },
  ]
}

/** Every kind of change once per element first, then more from the other invoices, always the same choice. */
function sample(bases: Case[], limit: number): Case[] {
  const kinds = new Map<string, Case[]>()
  for (const base of bases) {
    for (const mutant of [...mutate(base.xml), ...recategorise(base.xml)]) {
      const list = kinds.get(mutant.what)
      const next = { name: `${base.name}: ${mutant.what}`, xml: mutant.xml }
      if (!list) kinds.set(mutant.what, [next])
      else if (list.length < 12 && !list.some((c) => c.name.startsWith(base.name))) list.push(next)
    }
  }
  const chosen: Case[] = []
  for (let round = 0; round < 12 && chosen.length < limit; round++) for (const list of kinds.values()) if (list[round] && chosen.length < limit) chosen.push(list[round]!)
  return chosen
}

/** Every tax category with something else wrong as well, spread evenly over all combinations. */
function twice(name: string, xml: string, limit: number): Case[] {
  const variants = [...recategorise(xml)]
  const count = variants.reduce((n, v) => n + [...mutate(v.xml)].length, 0)
  const step = Math.max(1, Math.floor(count / limit))
  return variants.flatMap((v) => [...mutate(v.xml)].map((m) => ({ name: `${name} ${v.what}: ${m.what}`, xml: m.xml }))).filter((_, n) => n % step === 0)
}
