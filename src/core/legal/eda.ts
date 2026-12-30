import type { IsoDate } from '../dates.ts'
import { round, sum } from '../money.ts'
import type { ClaimEntry, CreditOrder } from './claim.ts'
import type { InterestRow } from './enforcement.ts'
import type { PersonKind } from './forms/fields.ts'
import { costType, type OpenCost, orderBasis, orderCosts } from './order.ts'

/**
 * Application for a Mahnbescheid as a file for the electronic exchange with the Mahngerichte, format 4.0 version 00.
 * Record description: OLG Stuttgart, IuK-Fachzentrum Justiz, "Satzbeschreibungen, Antrag auf Erlass eines Mahnbescheids", as of 27 October 2026,
 * https://www.mahngerichte.de/publikationen/eda-konditionen/. The courts only take files of the type EDA, named after their id
 * (Justiz NRW, "Hinweise zur maschinellen Bearbeitbarkeit", April 2019, II 2). Never tested with a court.
 */
export interface OrderParty {
  kind: PersonKind
  name: string
  firstName: string
  street: string
  zip: string
  city: string
  representative: string
}
export interface CourtOrder {
  /** Code of the lawyer, given by a Mahngericht. */
  key: string
  /** Six letters or digits; a court takes a name again after two weeks. */
  fileId: string
  date: IsoDate
  version: string
  ref: string
  court: { zip: string; city: string }
  catalogue: number | null
  /** The claim depends on a service that has been rendered (§ 690 Abs. 1 Nr. 4 ZPO). */
  dependsOnService: boolean
  /** Trial when the debtor objects. */
  contested: boolean
  instructedOn: IsoDate
  noInputTax: boolean
  creditor: OrderParty
  debtor: OrderParty
  trial: { zip: string; city: string }
  creditOrder: CreditOrder
  entries: ClaimEntry[]
}

const allowed = " &'()*+,-./:;=@"
const cp850: Record<string, number> = { '€': 0x80, ü: 0x81, ä: 0x84, Ä: 0x8e, ö: 0x94, Ö: 0x99, Ü: 0x9a, ß: 0xe1, '§': 0xf5 }
/** Signs the courts take. */
function encode(text: string): number[] {
  return [...text.replace(/[’‘`´]/g, "'").replace(/[–—]/g, '-')].map((sign) => {
    if (/[A-Za-z0-9]/.test(sign) || allowed.includes(sign)) return sign.charCodeAt(0)
    const code = cp850[sign]
    if (code === undefined) throw new RangeError(`Das Zeichen „${sign}“ nimmt das Mahngericht in einer Datei nicht an. Bitte im Online-Mahnantrag erfassen.`)
    return code
  })
}
type Field = [length: number, value?: string]
const day = (d: IsoDate | undefined) => (d ? d.slice(2).replaceAll('-', '') : '')
const digits = (n: number, length: number) => String(n).padStart(length, '0')
const rate = (n: number) => digits(round(n * 1000), 5)

/** One record: 125 places, one blank and the end of the line. */
function record(fields: Field[]): number[] {
  const bytes = fields.flatMap(([length, value = '']) => {
    const text = encode(value).slice(0, length)
    return [...text, ...Array<number>(length - text.length).fill(0x20)]
  })
  if (bytes.length > 125) throw new RangeError('Satz zu lang')
  return [...bytes, ...Array<number>(126 - bytes.length).fill(0x20), 13, 10]
}
const line = (kind: string, no: number, ...fields: Field[]) => record([[2, '01'], [5, kind], [2, digits(no, 2)], ...fields])

const legalForms = ['gGmbH', 'GmbH', 'UG (haftungsbeschränkt)', 'KGaA', 'AG', 'SE', 'OHG', 'GbR', 'KG', 'eG', 'e.V.', 'eV', 'PartG mbB', 'PartG', 'e.K.', 'e.Kfm.', 'e.Kfr.']
const heads: [RegExp, string][] = [[/\b(GmbH|UG|mbH)\b/, 'Geschäftsführer'], [/\b(AG|SE|eG|e\.? ?V\.?)(?=\W|$)/, 'Vorstand'], [/\bKG(aA)?\b/, 'Komplementär'], [/\b(OHG|GbR)\b/, 'Gesellschafter']]
function party(kind: 'AS' | 'AG', p: OrderParty): number[][] {
  const human = p.kind !== 'company'
  if (!human && /& ?Co\.? ?(KG|OHG)/.test(p.name)) throw new RangeError(`Bei ${p.name} verlangt das Gericht auch die Gesellschaft, die als Komplementärin haftet, mit ihrer Geschäftsführung. Bitte den Online-Mahnantrag nutzen.`)
  const form = human ? '' : (legalForms.find((f) => p.name.endsWith(f) || p.name.includes(`${f} `)) ?? '')
  const sole = /^e\.K/.test(form)
  const address = human ? { mr: '1', ms: '2' }[p.kind as 'mr' | 'ms'] : sole ? '3' : ''
  const names = human ? [p.firstName, p.name] : [0, 1, 2, 3].map((n) => p.name.slice(n * 35, (n + 1) * 35))
  const role = heads.find(([pattern]) => pattern.test(p.name))?.[1]
  return [
    line(kind, 1, [1, address], [35, sole ? '' : form], [35, names[0]], [35, names[1]]),
    ...(names[2] ? [line(kind, 2, [35, names[2]], [35, names[3]])] : []),
    line(kind, 3, [35, p.street], [5, p.zip], [27, p.city]),
    // Owners of a sole business are never entered as its representative.
    ...(p.representative && !human && !sole ? [line(`${kind}GV`, 1, [35, role ?? 'Vertreter'], [35, p.representative])] : []),
  ]
}
const interestFields = (r: InterestRow | undefined): Field[] => (r ? [[5, rate(r.rate)], [1, r.points ? 'B' : 'F'], [6, day(r.from)]] : [])

/** Claims about which the court wants to know more than the file says (Hauptforderungs-Katalog). */
const more: [numbers: number[], reason: string][] = [
  [[17, 19, 20, 90], 'Bei Miete und Hausgeld verlangt das Gericht die Lage der Wohnung.'], [[28], 'Bei Schadenersatz verlangt das Gericht die Art des Vertrags.'], [[70], 'Bei Beiträgen für die Kindertagesstätte verlangt das Gericht den Zeitraum.'],
  [[38], 'Für Unterhalt ist im Streit das Familiengericht zuständig.'], [[95], 'Für Beiträge zur privaten Pflegeversicherung ist im Streit das Sozialgericht zuständig.'],
]
export function courtOrderFile(o: CourtOrder): { name: string; bytes: Uint8Array } {
  if (!/^\d{8}$/.test(o.key)) throw new RangeError('Die Kennziffer der Mahngerichte hat acht Ziffern.')
  if (!/^[A-Za-z0-9]{6}$/.test(o.fileId)) throw new RangeError('Die Bezeichnung der Datei hat sechs Buchstaben oder Ziffern.')
  if (!o.catalogue) throw new RangeError('Bitte unter Grundlage die Katalognummer der Forderung wählen.')
  const missing = more.find(([numbers]) => numbers.includes(o.catalogue!))
  if (missing) throw new RangeError(`${missing[1]} Bitte den Online-Mahnantrag nutzen.`)
  const vat = o.noInputTax ? 19 : 0
  const basis = orderBasis(o.entries, o.creditOrder, o.date, vat)
  if (!basis.main.length) throw new RangeError('Es ist keine Hauptforderung offen.')
  const { value, interest } = basis

  const claims = basis.main.flatMap(({ entry: e, open, running }) => {
    const [, reason, number] = /^(\D+?)\s+(\S*\d[^\s,]*)/.exec(e.text) ?? [null, e.text.slice(0, 35), e.text.slice(35, 70)]
    return [
      line('ASPK', 0, [2, digits(o.catalogue!, 2)], [2], [8], [35, reason], [35, number], [6, day(e.date)], [6], [10, digits(open, 10)]),
      ...running.map((r) => line('ZINS', 0, [5, rate(r.rate)], [1, r.points ? 'B' : 'F'], [1, '1'], [6, day(r.from)], [6], [10])),
    ]
  })
  const { credit } = orderCosts(basis, vat)
  const body = [
    line('KS', 0, [35, o.ref], [8], [8, o.key], [5, o.court.zip], [30, o.court.city], [11], [1], [1], [1, o.dependsOnService ? 'X' : ''], [1, o.dependsOnService ? '' : 'X'], [1], [1], [1], [1], [1, o.contested ? 'X' : '']),
    ...party('AS', o.creditor),
    line('ASPVA', 0, [35], [6, day(o.instructedOn)], [8], [10, credit ? digits(credit, 10) : ''], [1], [7], [4], [1, o.noInputTax ? 'X' : '']),
    ...party('AG', o.debtor), line('AG', 4, [1, value > 10_000_00 ? '2' : '1'], [5, o.trial.zip], [30, o.trial.city]),
    ...(interest ? [line('ZIAUS', 0, [6, day(interest.from)], [6, day(interest.to)], [10, digits(interest.amount, 10)])] : []),
    ...claims, ...costLines(basis.costs),
  ]
  const file = [
    record([[2, 'AA'], [8, o.key], [6, day(o.date)], [2, '01'], [8], [4, '4000'], [6, o.fileId.toUpperCase()], [19], [20, 'OpenKanzlei'], [10, o.version]]), ...body,
    record([[2, 'BB'], [8, o.key], [7, digits(1, 7)], [7, digits(body.length, 7)], [7, digits(o.catalogue * basis.main.length, 7)], [14, digits(value, 14)], [15, digits(0, 15)], [7, digits(basis.main.length, 7)]]),
  ]
  return { name: `${o.fileId.toUpperCase()}.EDA`, bytes: Uint8Array.from(file.flat()) }
}

function costLines(open: OpenCost[]): number[][] {
  const typed = Map.groupBy(open, (e) => costType(e.text))
  const size = { MAHNK: 7, AUSK: 7, BKRL: 7, INKB: 10 } as const
  const lines = (['MAHNK', 'AUSK', 'BKRL', 'INKB'] as const).flatMap((kind) => {
    const list = typed.get(kind)
    return list ? [line(kind, 0, [size[kind], digits(sum(list.map((e) => e.amount)), size[kind])], ...interestFields(list.length === 1 ? list[0]!.running : undefined))] : []
  })
  const lawyer = typed.get('VV23')
  if (lawyer) lines.push(line('VV23', 0, [10, digits(sum(lawyer.map((e) => e.amount)), 10)], [10], ...interestFields(lawyer.length === 1 ? lawyer[0]!.running : undefined)))
  for (const e of typed.get('ANF') ?? []) lines.push(line('ANF', 0, [8, digits(e.amount, 8)], [35, e.text], ...interestFields(e.running)))
  return lines
}
