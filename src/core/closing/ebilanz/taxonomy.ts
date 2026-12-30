/** The official HGB taxonomy (c) XBRL Deutschland e.V. is not part of this project. It is read from the original ZIP of the tax administration. */
export type TaxonomyVersion = '6.9' | '6.10'
export type StatementId = 'gcd' | 'bs' | 'is' | 'incomeUse' | 'fpl' | 'fplgm' | 'bvv' | 'hbst' | 'accounts'
export type TaxForm = 'EU' | 'KSt' | 'PG'
/** MU: a partner's special or supplementary balance sheet, which may use the positions of every legal form. */
export type ReportForm = TaxForm | 'MU'

export interface TaxonomyRelease {
  version: TaxonomyVersion
  date: string
  url: string
  bytes: number
  sha256: string
  /** First day of the fiscal years it may be used for, and the first day it has to be used for. */
  from: string
  mustFrom: string
  /** First day of real transmissions with it. */
  live: string
}
export const releases: Record<TaxonomyVersion, TaxonomyRelease> = {
  '6.9': { version: '6.9', date: '2025-04-01', url: 'https://www.esteuer.de/download/taxonomie_20250618/german-gaap-taxonomy-v6.9-2025-04-01-xbrl.zip', bytes: 2_855_994, sha256: 'accd62202d73c036910fee118b30730f0392934afc9730617788e30a0480df87', from: '2025-01-01', mustFrom: '2026-01-01', live: '2026-05-26' },
  '6.10': { version: '6.10', date: '2026-04-01', url: 'https://www.esteuer.de/download/taxonomie_20260615/germany-gaap-taxonomy-v6.10-2026-04-01-xbrl.zip', bytes: 2_766_380, sha256: 'de00ceaad0e532d238dea24a48160ec335422a3a71c38dd03c7b2b34b32fff76', from: '2026-01-01', mustFrom: '2027-01-01', live: '2027-05-01' },
}

/** Which taxonomy a fiscal year needs when it is sent on a day. */
export function versionFor(yearStart: string, sentOn: string): TaxonomyVersion {
  const { '6.10': newer } = releases
  return yearStart >= newer.mustFrom || (yearStart >= newer.from && sentOn >= newer.live) ? '6.10' : '6.9'
}

export interface Position {
  id: string
  label: string
  statement: StatementId
  parent: string | null
  /** More places in the same statement. */
  alsoUnder?: string[]
  type: 'monetary' | 'string' | 'date' | 'boolean' | 'QName' | 'tuple' | 'number'
  period?: 'instant' | 'duration'
  balance?: 'debit' | 'credit'
  abstract?: true
  /** Weight in the sum of the parent; without it the position is a "davon" or a text. */
  calc?: 1 | -1
  must?: 'field' | 'sum' | 'calc'
  forms: TaxForm[]
  format?: 'GKV' | 'UKV'
  notFor?: string[]
  /** Tuple: child elements in the order of the schema; ? optional, * and + repeatable. */
  sequence?: string[]
  /** Tuple that holds one, or any number, of its children. */
  select?: 'one' | 'many'
  /** Only in supplementary balance sheets of partners. */
  special?: true
}
export interface Taxonomy {
  version: TaxonomyVersion
  date: string
  positions: Position[]
}

const attribute = (tag: string, name: string) => new RegExp(`(?:^|\\s)(?:\\w+:)?${name}="([^"]*)"`).exec(tag)?.[1]
const decode = (text: string) =>
  text.replace(/<[^>]+>/g, '').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const local = (name: string) => name.replace(/^.*?[#]/, '').replace(/^de-(gcd|gaap-ci)[_:]/, '')

type Element = Pick<Position, 'type' | 'period' | 'balance' | 'abstract' | 'sequence' | 'select'>

function readSchema(text: string): Map<string, Element> {
  const elements = new Map<string, Element>()
  for (const [, head = '', body = ''] of text.matchAll(/<xs:element\s+(name="[^>]*?)(?:\/>|>([\s\S]*?)\n {2}<\/xs:element>)/g)) {
    const type = attribute(head, 'type') ?? ''
    const group = local(attribute(head, 'substitutionGroup') ?? '')
    const refs = [...body.matchAll(/<xs:element\s+([^>]*ref="[^>]*)\/>/g)].map(([, ref = '']) => {
      const [min, max] = [attribute(ref, 'minOccurs') ?? '1', attribute(ref, 'maxOccurs') ?? '1']
      return local(attribute(ref, 'ref')!) + (max === 'unbounded' ? (min === '0' ? '*' : '+') : min === '0' ? '?' : '')
    })
    elements.set(attribute(head, 'name')!, {
      type: group === 'xbrli:tuple' ? 'tuple' : /monetary/.test(type) ? 'monetary' : /date/i.test(type) ? 'date' : /boolean/i.test(type) ? 'boolean' : /QName/.test(type) ? 'QName' : /(decimal|pure|long|integer)/i.test(type) ? 'number' : 'string',
      period: attribute(head, 'periodType') as Position['period'],
      balance: attribute(head, 'balance') as Position['balance'],
      ...(attribute(head, 'abstract') === 'true' ? { abstract: true as const } : {}),
      ...(refs[0]?.endsWith('.head') ? { select: /<xs:choice[^>]*unbounded/.test(body) ? ('many' as const) : ('one' as const) } : refs.length ? { sequence: refs } : {}),
    })
  }
  return elements
}

function* arcs(text: string, tag: string) {
  for (const [, body = ''] of text.matchAll(new RegExp(`<${tag}\\s([^>]*)/>`, 'g'))) {
    if (attribute(body, 'use') === 'prohibited') continue
    yield { from: local(attribute(body, 'from')!), to: local(attribute(body, 'to')!), order: Number(attribute(body, 'order') ?? 1), weight: Number(attribute(body, 'weight') ?? 0) }
  }
}

function readLabels(text: string, into: Map<string, string>): void {
  const owner = new Map([...text.matchAll(/<labelArc\s([^>]*)\/>/g)].map(([, arc = '']) => [attribute(arc, 'to'), local(attribute(arc, 'from')!)]))
  for (const [, head = '', body = ''] of text.matchAll(/<label\s([^>]*)>([\s\S]*?)<\/label>/g)) {
    const id = attribute(head, 'role') === 'http://www.xbrl.org/2003/role/label' && owner.get(attribute(head, 'label'))
    if (id) into.set(id, decode(body))
  }
}

interface Reference {
  forms: TaxForm[]
  format?: Position['format']
  must?: Position['must']
  notFor?: string[]
  special?: true
}
const musts: Record<string, Position['must']> = { Mussfeld: 'field', 'Mussfeld, Kontennachweis erwünscht': 'field', Summenmussfeld: 'sum', 'Rechnerisch notwendig, soweit vorhanden': 'calc' }

function readReferences(text: string, into: Map<string, Reference>): void {
  for (const [, head = '', body = ''] of text.matchAll(/<reference\s([^>]*)>([\s\S]*?)<\/reference>/g)) {
    const values = (name: string) => [...body.matchAll(new RegExp(`<hgbref:${name}>([^<]*)<`, 'g'))].map((m) => decode(m[1]!))
    const id = local(attribute(head, 'label')!.replace(/^reference_/, ''))
    const format = values('typeOperatingResult')[0]
    const must = musts[values('fiscalRequirement')[0] ?? '']
    const notFor = values('notPermittedFor')
    into.set(id, {
      forms: (['EU', 'KSt', 'PG'] as const).filter((f) => values(`legalForm${f}`)[0] === 'true'),
      ...(format === 'GKV' || format === 'UKV' ? { format } : {}),
      ...(must ? { must } : {}),
      ...(notFor.length ? { notFor } : {}),
      ...(values('onlyPermittedForSoBil_ErgBil')[0] === 'true' ? { special: true as const } : {}),
    })
  }
}

const sources: [id: StatementId, module: 'gcd' | 'gaap-ci', presentation: string, calculation?: string][] = [
  ['gcd', 'gcd', 'presentation'],
  ['bs', 'gaap-ci', 'presentation-balanceSheet', 'calculation-balanceSheet'],
  ['is', 'gaap-ci', 'presentation-incomeStatement', 'calculation-incomeStatement'],
  ['incomeUse', 'gaap-ci', 'presentation-appropriationProfits', 'calculation-appropriationProfits'],
  ['fpl', 'gaap-ci', 'presentation-determinationOfTaxableIncome', 'calculation-determinationOfTaxableIncome'],
  ['fplgm', 'gaap-ci', 'presentation-determinationOfTaxableIncomeBusinessPartnership', 'calculation-determinationOfTaxableIncomeBusinessPartnership'],
  ['bvv', 'gaap-ci', 'presentation-transfersTaxAssets', 'calculation-transfersTaxAssets'],
  ['hbst', 'gaap-ci', 'presentation-transfersCommercialCodeToTax'],
  ['accounts', 'gaap-ci', 'presentation-detailedInformation'],
]
/** Files of the ZIP the reader needs. */
export const wanted = (date: string) => new RegExp(`(^|/)de-(gcd|gaap-ci)-${date}/de-(gcd|gaap-ci)-${date}(\\.xsd|-(label-de|label-fiscal-de|reference|reference-fiscal|${[...new Set(sources.flatMap((s) => [s[2], s[3]]).filter(Boolean))].join('|')})\\.xml)$`)

/** Builds the positions from the files of the official package, keyed by their path. */
export function readTaxonomy(version: TaxonomyVersion, files: Record<string, Uint8Array>): Taxonomy {
  const { date } = releases[version]
  const byName = new Map(Object.entries(files).map(([path, bytes]) => [path.split('/').at(-1)!, bytes]))
  const text = (module: string, name: string) => {
    const bytes = byName.get(`de-${module}-${date}${name}`)
    if (!bytes) throw new Error(`Im Paket fehlt de-${module}-${date}${name}.`)
    return new TextDecoder().decode(bytes)
  }
  const modules = Object.fromEntries(
    (['gcd', 'gaap-ci'] as const).map((module) => {
      const labels = new Map<string, string>()
      readLabels(text(module, '-label-de.xml'), labels)
      if (module === 'gaap-ci') readLabels(text(module, '-label-fiscal-de.xml'), labels)
      const references = new Map<string, Reference>()
      readReferences(text(module, '-reference-fiscal.xml'), references)
      return [module, { elements: readSchema(text(module, '.xsd')), labels, references }] as const
    }),
  )
  const positions: Position[] = []
  for (const [statement, module, presentation, calculation] of sources) {
    const { elements, labels, references } = modules[module]!
    const children = new Map<string, { to: string; order: number }[]>()
    const targets = new Set<string>()
    for (const arc of arcs(text(module, `-${presentation}.xml`), 'presentationArc')) {
      children.set(arc.from, [...(children.get(arc.from) ?? []), arc])
      targets.add(arc.to)
    }
    const weights = new Map<string, 1 | -1>()
    if (calculation) for (const arc of arcs(text(module, `-${calculation}.xml`), 'calculationArc')) weights.set(`${arc.from}|${arc.to}`, arc.weight < 0 ? -1 : 1)
    const seen = new Map<string, Position>()
    const visit = (id: string, parent: string | null) => {
      const known = seen.get(id)
      if (known) {
        if (parent && known.parent !== parent) known.alsoUnder = [...(known.alsoUnder ?? []), parent]
        return
      }
      const element = elements.get(id)
      if (!element) return
      const position: Position = { id, label: labels.get(id) ?? id, statement, parent, ...JSON.parse(JSON.stringify(element)), ...(references.get(id) ?? { forms: ['EU', 'KSt', 'PG'] }) }
      const calc = parent && weights.get(`${parent}|${id}`)
      if (calc) position.calc = calc
      seen.set(id, position)
      positions.push(position)
      for (const child of (children.get(id) ?? []).sort((a, b) => a.order - b.order)) visit(child.to, id)
    }
    for (const root of children.keys()) if (!targets.has(root)) visit(root, null)
  }
  return { version, date, positions }
}
