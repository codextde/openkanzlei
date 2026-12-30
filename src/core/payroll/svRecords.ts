import answers from '../../data/lohn/antworten.json' with { type: 'json' }
import account from '../../data/lohn/arbeitgeberkonto.json' with { type: 'json' }
import bea from '../../data/lohn/bea.json' with { type: 'json' }
import proof from '../../data/lohn/lohnnachweis.json' with { type: 'json' }
import data from '../../data/lohn/meldesaetze.json' with { type: 'json' }
import schemes from '../../data/lohn/versorgungswerk.json' with { type: 'json' }
import pensions from '../../data/lohn/zahlstellen.json' with { type: 'json' }
import { type DataRecord, type FieldValues, latin1, type Parsed, readFields, type RecordField, type RecordFinding, writeFields } from './recordFormat.ts'
import { checkRecord } from './svRules.ts'

/** Files employers send to the social security bodies (§§ 28a, 28f, 107 SGB IV, § 2 AAG): a head, one record per line, a tail.
    Positions and error numbers come from the published descriptions, see tools/svRecords.ts. */
type Stored = Omit<RecordField, 'fields'> & { use?: string; fields?: Stored[] }
type Layouts = { records: Record<string, Stored[]>; blocks: Record<string, Stored[]> }
const whole = (blocks: Layouts['blocks'], fields: Stored[]): RecordField[] => fields.map(({ use, ...f }) => ({ ...f, ...(use ? { fields: whole(blocks, blocks[use]!) } : f.fields ? { fields: whole(blocks, f.fields) } : {}) }) as RecordField)
const known = new Map<string, RecordField[]>()
/** The Bundesagentur has layouts of its own, also for the head and the tail of a file. */
const agencyMark = 'AGTBA'
export function layoutOf(name: string, mark = ''): RecordField[] | null {
  const own = mark === agencyMark
  const sets = [own ? bea : data, proof, pensions, account, schemes, answers] as unknown as Layouts[]
  const set = sets.find((x) => x.records[name])
  const stored = set?.records[name]
  const key = `${own ? 'bea ' : ''}${name}`
  if (stored && !known.has(key)) known.set(key, whole({ ...sets[0]!.blocks, ...set!.blocks }, stored))
  return known.get(key) ?? null
}
export const svSources = [...data.sources, ...bea.sources, ...proof.sources, ...pensions.sources, ...account.sources, ...schemes.sources, ...answers.sources]

/** `mark`: Verfahrensmerkmal of the file; `name`: Verfahren in its records; `version`: of the records. */
export const svProcedures = {
  notices: { mark: 'AGDEU', name: 'DEUEV', title: 'Meldungen zur Sozialversicherung (DEÜV)' },
  instant: { mark: 'AGTRV', name: 'DEUEV', title: 'Sofortmeldungen' },
  numberQuery: { mark: 'AGTRV', name: 'DEUEV', title: 'Abfrage der Versicherungsnummer' },
  payerNumberQuery: { mark: 'ZSTRV', name: 'DEUEV', title: 'Abfrage der Versicherungsnummer, Zahlstelle' },
  statement: { mark: 'BWNAC', name: 'BWNAC', title: 'Beitragsnachweise' },
  pensionStatement: { mark: 'BWBNV', name: 'BWBNV', title: 'Beitragsnachweise der Zahlstelle' },
  pensionNotices: { mark: 'AGDAZ', name: 'ZAHLS', title: 'Meldungen der Zahlstelle (Versorgungsbezüge)' },
  refund: { mark: 'AGAAG', name: 'AAGER', title: 'Erstattungsanträge (AAG)' },
  benefit: { mark: 'AGEEL', name: 'LEIST', title: 'Entgeltbescheinigungen (EEL)' },
  accidentQuery: { mark: 'UNUVS', name: 'UVSDD', title: 'Stammdatenabruf der Unfallversicherung' },
  accidentProof: { mark: 'UNUVL', name: 'UVELN', title: 'Lohnnachweis für die Unfallversicherung' },
  schemeNotices: { mark: 'AGBVD', name: 'DEUEV', title: 'Meldungen an das Versorgungswerk (DEÜV)' },
  fundNotices: { mark: 'AGTGE', name: 'DEUEV', title: 'Meldungen an die Sozialkasse (DEÜV)' },
  schemePay: { mark: 'AGBVB', name: 'BVBEI', title: 'Beitragserhebung der Versorgungswerke' },
  agency: { mark: agencyMark, name: 'ALG', title: 'Bescheinigungen für die Arbeitsagentur (BEA)' },
} as const
export type SvProcedure = keyof typeof svProcedures
export const recordVersions: Record<string, string> = { DSME: '11', DSFZ: '01', DSVV: '02', BW02: '13', BW03: '12', DSER: '06', DSLW: '13', DSAB: '04', DSNE: '04', DSEU: '04', DSLN: '02', DSAS: '02', DSVZ: '05', DSZK: '01', DSAK: '03', DSBE: '05' }

/** Sender of a file: who made it and whom the receiver can ask. */
export interface SvSender {
  companyNumber: string
  name: string
  zip: string
  city: string
  street: string
  houseNumber: string
  contact: { sex: 'M' | 'W'; name: string; phone: string; fax: string; email: string }
}
export interface SvEnvelope {
  procedure: SvProcedure
  receiver: string
  /** Counts up without gaps per procedure, sender and receiver. */
  number: number
  /** Moment of creation, ISO. */
  created: string
  sender: SvSender
}
export const stamp = (iso: string): string => `${iso.replace(/\D/g, '').slice(0, 14).padEnd(14, '0')}000000`
/** Thirty letters a line, up to three lines. */
export const nameLines = (name: string): [string, string, string] => {
  const lines = ['', '', '']
  let at = 0
  for (const word of latin1(name).split(' ')) {
    if (lines[at] && `${lines[at]} ${word}`.length > 30) at += 1
    if (at > 2) break
    lines[at] = `${lines[at] ? `${lines[at]} ` : ''}${word}`.slice(0, 30)
  }
  return lines as [string, string, string]
}

export const svLine = ({ name, values }: DataRecord, mark = ''): string => writeFields(layoutOf(name, mark)!, values)
export function svFile(e: SvEnvelope, records: DataRecord[]): string {
  const { mark, name } = svProcedures[e.procedure]
  const { sender: s } = e
  const [name1, name2, name3] = nameLines(s.name)
  const frame = { vfmm: mark, absn: s.companyNumber, epnr: e.receiver, ed: e.created.slice(0, 10), dtnr: e.number, vernr: '01' }
  const lines: DataRecord[] = [
    { name: 'VOSZ', values: { ...frame, naab: s.name } },
    { name: 'DSKO', values: { vf: name, absn: s.companyNumber, epnr: e.receiver, vernr: '04', ed: stamp(e.created), bbnrer: s.companyNumber, name1, name2, name3, plz: s.zip, ort: s.city, str: s.street, nr: s.houseNumber, 'anr-ap': s.contact.sex, 'name-ap': s.contact.name, 'tel-ap': s.contact.phone, 'fax-ap': s.contact.fax, 'email-ap': s.contact.email } },
    ...records,
    { name: 'NCSZ', values: { ...frame, zlsz: records.length + 1 } },
  ]
  return lines.map((l) => `${svLine(l, mark)}\n`).join('')
}

/** Product and version numbers the ITSG gives out after its test. */
export const needsTest = (f: Pick<RecordFinding, 'field'>): boolean => /^(PROD-ID|MOD-ID|PRODUKT-IDENTIFIER|MODIFIKATIONS-IDENTIFIER)$/.test(f.field)

/** Reads a file by its positions alone and names every breach of the published rules. */
export function checkSvFile(file: string, today: string): { records: Parsed[]; findings: RecordFinding[] } {
  const records: Parsed[] = []
  const findings: RecordFinding[] = []
  let first: FieldValues = {}
  const mark = file.slice(4, 9).trim()
  file.split(/\r?\n/).forEach((text, index) => {
    if (!text && index > 0) return
    const line = index + 1
    const name = text.slice(0, 4)
    const fields = layoutOf(name, mark)
    if (!fields) return void findings.push({ record: name, line, who: null, field: 'KE', code: '', text: 'ist keine bekannte Satzart' })
    let who: string | null = null
    const say = (field: string, code: string, problem: string) => void findings.push({ record: name, line, who, field: field.toUpperCase(), code, text: problem })
    const said: [string, string, string][] = []
    const { values, end } = readFields(fields, text, (...x) => void said.push(x))
    who = String(values['az-vu'] || values.vsnr || '') || null
    for (const x of said) if (!needsTest({ field: x[0].toUpperCase() })) say(...x)
    if (name === 'VOSZ') first = values
    if (end !== text.length) say('SATZLAENGE', name === 'VOSZ' || name === 'NCSZ' ? `${name}v99` : name === 'BW02' ? 'BW02010' : `${name}910`, `ist ${text.length}, nach den Kennzeichen müssten es ${end} sein`)
    records.push({ name, line, values })
    checkRecord({ name, line, values }, first, today, say)
  })
  const seen = new Map<string, number>()
  for (const { name, line, values } of records) {
    const id = String(values['ds-id'] ?? values['datensatz-id'] ?? '').trim()
    const before = seen.get(id)
    if (id && before !== undefined) findings.push({ record: name, line, who: String(values['az-vu'] || values.vsnr || '') || null, field: values['ds-id'] ? 'DS-ID' : 'DATENSATZ-ID', code: '', text: `steht schon in Zeile ${before}` })
    else seen.set(id, line)
  }
  const frame = (name: string, at: number) => {
    const found = records.filter((r) => r.name === name)
    if (found.length !== 1 || records.at(at) !== found[0]) findings.push({ record: name, line: found[0]?.line ?? 0, who: null, field: 'KE', code: '', text: found.length ? 'steht an der falschen Stelle' : 'fehlt' })
  }
  frame('VOSZ', 0)
  frame('DSKO', 1)
  frame('NCSZ', -1)
  const tail = records.at(-1)
  if (tail?.name === 'NCSZ') {
    for (const [field, code] of [['vfmm', 'NCSZv10'], ['absn', 'NCSZv20'], ['epnr', 'NCSZv30'], ['ed', 'NCSZv40'], ['dtnr', 'NCSZv50']] as const) if (tail.values[field] !== first[field]) findings.push({ record: 'NCSZ', line: tail.line, who: null, field: field.toUpperCase(), code, text: 'stimmt nicht mit dem Vorlaufsatz überein' })
    if (Number(tail.values.zlsz) !== records.length - 2) findings.push({ record: 'NCSZ', line: tail.line, who: null, field: 'ZLSZ', code: 'NCSZv60', text: `nennt ${Number(tail.values.zlsz)} Datensätze, es sind ${records.length - 2}` })
  }
  return { records, findings }
}
