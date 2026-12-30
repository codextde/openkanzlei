import schemas from '../../data/lohn/sv-answers.json' with { type: 'json' }
import { type IsoDate, isDate } from '../dates.ts'
import type { Cents } from '../money.ts'
import { childProblem, settledProblem } from './childRecord.ts'
import { type FundAnswer, fundAnswers } from './fundAnswers.ts'
import { readAudit } from './eubpAnswers.ts'
import type { FieldValues } from './recordFormat.ts'
import { readFields } from './recordFormat.ts'
import type { PayDataRequest } from './payDataRequest.ts'
import { type ProofData, readProofData } from './payProof.ts'
import { layoutOf, svProcedures } from './svRecords.ts'
import { xmlProcedures } from './svXml.ts'
import { below, checkXml, readXml, textBelow, type XmlRead, type XmlSchema } from './xmlSchema.ts'

/** What the insurers and offices send back: records with fixed positions, or XML by the published schemas (see tools/svRecords.ts, tools/svSchemas.ts). */

export interface AnswerError {
  code: string | null
  text: string
}
export type AnswerData =
  /** `record`: name of the record that came back, "Datei" for a whole file. */
  | { kind: 'error'; record: string; file: number | null; errors: AnswerError[] }
  /** Query of the insurance number (DSVV), or the number that was given for a registration (DSME that comes back). */
  | { kind: 'number'; result: 'none' | 'unique' | 'several' }
  /** Bundesagentur on the data of the firm (DXBE), B01 to B06. */
  | { kind: 'firm'; reason: string; branch: string | null; errors: AnswerError[] }
  /** Health insurer to the employer (DSKK), Abgabegrund 01 to 07. */
  | {
      kind: 'insurer'; reason: string; withdrawn: boolean; from: IsoDate | null; to: IsoDate | null; member: boolean | null; year: string | null; shortTerm: boolean | null
      pay: { kv: Cents; rv: Cents; alv: Cents; onceKv: Cents; onceRv: Cents; onceAlv: Cents; days?: number } | null
    }
  /** Decision on a refund under the AAG (DSRA). */
  | { kind: 'refund'; reason: string; withdrawn: boolean; parts: { from: IsoDate | null; to: IsoDate | null; asked: Cents; granted: Cents; result: 'full' | 'part' | 'none'; why: string | null; rightFrom: IsoDate | null; rightTo: IsoDate | null }[] }
  /** Insurer in the procedure EEL (DSLW), Abgabegrund 61 to 88. */
  | {
      kind: 'benefit'; reason: string; wrongReason: string | null; of: string | null
      earlier: { current: string | null; list: { from: IsoDate; to: IsoDate; proof: string | null; counts: string | null; partFrom: IsoDate | null; partTo: IsoDate | null }[] } | null
      end: { from: IsoDate | null; told: IsoDate | null; to: IsoDate | null; why: string | null } | null
      amount: { from: IsoDate; gross: Cents; net: Cents } | null
    }
  /** Sick note (eAU), Kennzeichen der Rückmeldung 1 to 9; without one the insurer takes back the answer `of`. */
  | { kind: 'sickNote'; mark: string | null; of: string | null; asked: IsoDate | null; from: IsoDate | null; to: IsoDate | null; expected: boolean; found: IsoDate | null; workAccident: boolean; otherAccident: boolean }
  /** Decision on an application for work abroad. `text`: hint, or the number of the reason; `papers`: certificates and letters, base64; `sva`: for a state with an agreement of its own. */
  | { kind: 'a1'; granted: boolean; withdrawn: boolean; text: string; papers: string[]; sva?: true | undefined }
  /** Pension insurance: who deals with an application, name and content as they came. */
  | { kind: 'office'; values: [string, string][]; payData?: true | undefined }
  /** Pension insurance: asks for pay data or for the notice 57 (DXAR). */
  | PayDataRequest
  /** Unbedenklichkeitsbescheinigung: the papers, a refusal or the end of the subscription with its reason. */
  | { kind: 'clearance'; result: 'paper' | 'denied' | 'ended'; reason: string | null; withdrawn: boolean; papers: string[] }
  /** Which insurer a person belongs to. */
  | { kind: 'membership'; member: boolean; insurer: string | null }
  /** Bundeszentralamt für Steuern: children for the care insurance from the day asked for, `parentFrom` and `counts` empty when it knows none. `ended`: it tells nothing more from now on. `codes`: hints. */
  | { kind: 'children'; ended: boolean; codes: string[]; asked: IsoDate | null; parentFrom: IsoDate | null; counts: { from: IsoDate; count: number }[] }
  /** Building fund: a number, changed values, a holiday account, or a record it cannot use. */
  | FundAnswer
  /** Accident insurance: the classes of a year (DSSD). */
  | ({ kind: 'accident' } & ProofData)
  /** Pension insurance on files for the audit: what became of a file (`file`: its number), a status by its code, or the result as PDF (base64). `changes`: differences in pay it has found. */
  | {
      kind: 'audit'; books: boolean; result: 'accepted' | 'rejected' | 'status' | 'paper'; file: number | null; code: string | null; text: string; errors: AnswerError[]
      changes: AuditChange[]; paper: string | null
    }
  /** Health insurer to the payer of a pension (DBKZ in DSVZ). */
  | {
      kind: 'pension'; reason: string; withdrawn: boolean; pension: string; ref: string | null; from: IsoDate | null; to: IsoDate | null; changed: IsoDate | null
      duty: string | null; multiple: string | null; max: Cents | null; allowance: string | null; allowanceAmount: Cents; changes: boolean; nextInsurer: string | null
    }
/** Difference in pay that the audit has found, with the registration it concerns when there was one (DSGM and DSUM). */
export interface AuditChange {
  who: string
  from: IsoDate | null
  to: IsoDate | null
  amount: Cents
  group?: string | undefined
  insurer?: string | undefined
  old?: { from: IsoDate | null; to: IsoDate | null; pay: Cents; reason: string; group: string; insurer: string } | undefined
}
export interface SvAnswer {
  /** The same answer read twice has the same key. */
  key: string
  /** Its record in the file: number of the line, or name of the element and how many of them come before. Missing where an answer has none of its own. */
  place?: string
  /** Id of the record it answers. */
  reference: string | null
  /** Betriebsnummer or Zahlstellennummer it is for; null when the answer names none. */
  company: string | null
  /** Procedure of our file that came back as a whole, by the mark of its first record. */
  mark: string | null
  sender: string
  created: IsoDate | null
  person: { number: string | null; svNumber: string | null; firstName: string | null; lastName: string | null; birthDate: IsoDate | null }
  data: AnswerData
}
export interface AnswerFile {
  mark: string
  sender: string
  receiver: string
  answers: SvAnswer[]
  /** Numbers of our files that arrived in order. */
  accepted: number[]
  /** Records without an answer in them. */
  other: number
  /** Where the file is not as published. */
  breaches: string[]
}
export type SickNoteAnswer = Extract<AnswerData, { kind: 'sickNote' }> & { created: IsoDate }

const mostBytes = 30_000_000
const mostRecords = 20_000
const mostErrors = 100
const longest = 20_000

const ownMarks: Set<string> = new Set(Object.values(svProcedures).map((p) => p.mark))
const nobody = { number: null, svNumber: null, firstName: null, lastName: null, birthDate: null }
const text = (v: FieldValues, name: string): string | null => String(v[name] ?? '').trim() || null
const day = (v: FieldValues, name: string): IsoDate | null => {
  const raw = text(v, name)
  const iso = raw && `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`
  return iso && isDate(iso) ? iso : null
}
const amount = (v: FieldValues, name: string): number => {
  const raw = text(v, name) ?? ''
  return /^\d+$/.test(raw) ? Number(raw) : 0
}
/** Leading blanks belong to the sign, those behind it fill the field. */
const sign = (v: FieldValues, name: string): string | null => String(v[name] ?? '').trimEnd() || null
/** Zero stands for "nothing". */
const code = (v: FieldValues, name: string): string | null => (/^0*$/.test(text(v, name) ?? '') ? null : text(v, name))
const block = (v: FieldValues, name: string): FieldValues | undefined => (v[name] as FieldValues[] | undefined)?.[0]

/** Errors stand at the end, 76 characters each: DBFE, seven for the number, a blank, the text. The rest of a wrong record may have any length. */
function errorsOf(line: string): { errors: AnswerError[]; rest: string } {
  const errors: AnswerError[] = []
  let end = line.length
  while (errors.length < 9) {
    const at = line.lastIndexOf('DBFE', end - 4)
    if (at < 0 || end - at > 76) break
    errors.unshift({ code: line.slice(at + 4, at + 11).trim() || null, text: line.slice(at + 12, end).trim() })
    end = at
  }
  return { errors, rest: line.slice(0, end) }
}

function answerOf(name: string, v: FieldValues): AnswerData | null {
  const withdrawn = (x: FieldValues | undefined) => x?.kennzst === 'J'
  if (name === 'DSVV') {
    const result = ({ '1': 'none', '2': 'unique', '3': 'several' } as const)[text(v, 'kennzrm') ?? '']
    return result ? { kind: 'number', result } : null
  }
  // A registration without a number comes back with the one it has got (GemRS Meldeverfahren, 3.1).
  if (name === 'DSME') return text(v, 'vf') !== 'DEUEV' && text(v, 'vsnr') ? { kind: 'number', result: 'unique' } : null
  if (name === 'DSSD') {
    const proof = readProofData(v)
    return proof && { kind: 'accident', ...proof }
  }
  if (name === 'DSKK') {
    const [asked, member, yearly, pay, short] = ['DBMM', 'DBMB', 'DBAM', 'DBBG', 'DBKB'].map((b) => block(v, b))
    const time = pay ?? asked
    return {
      kind: 'insurer', reason: text(v, 'gd') ?? '', withdrawn: [asked, member, pay].some(withdrawn), from: time ? day(time, 'zrbg') : member ? day(member, 'zrbm') : null, to: time ? day(time, 'zren') : null,
      member: member ? member.mgst === 'J' : null, year: yearly ? code(yearly, 'afkj') : null, shortTerm: short ? short.kennzkb === '1' : null,
      pay: pay ? { kv: amount(pay, 'gaegkv'), rv: amount(pay, 'gaegrv'), alv: amount(pay, 'gaegalv'), onceKv: amount(pay, 'egakv'), onceRv: amount(pay, 'egarv'), onceAlv: amount(pay, 'egalv'), ...(Number(pay.svtg) ? { days: Number(pay.svtg) } : {}) } : null,
    }
  }
  if (name === 'DSRA') {
    const parts = ((v.DBRA as FieldValues[] | undefined) ?? []).map((p) => ({
      from: day(p, 'ezeit-vom'), to: day(p, 'ezeit-bis'), asked: amount(p, 'beb-u'), granted: amount(p, 'feb-u'), result: ({ '1': 'full', '2': 'part' } as const)[text(p, 'kennf') ?? ''] ?? ('none' as const), why: code(p, 'gab'),
      rightFrom: day(p, 'aezeit-vom'), rightTo: day(p, 'aezeit-bis'),
    }))
    return { kind: 'refund', reason: text(v, 'gd') ?? '', withdrawn: withdrawn(v), parts }
  }
  if (name === 'DSLW') {
    const reason = text(v, 'abgabegrund') ?? ''
    if (!['61', '62', '66', '67', '71', '72', '88'].includes(reason)) return null
    const [before, end, height, of] = ['DBVO', 'DBEE', 'DBHE', 'DBSD'].map((b) => block(v, b))
    return {
      kind: 'benefit', reason, wrongReason: code(v, 'korr-abgabegrund'), of: of ? text(of, 'datensatz-id-ursprungsmeldung') : null,
      earlier: before ? {
        current: code(before, 'kz-ak-au'),
        list: ((before.list as FieldValues[] | undefined) ?? []).flatMap((l) => {
          const [from, to] = [day(l, 'beginn-au'), day(l, 'ende-au')]
          return from && to ? [{ from, to, proof: code(l, 'kz-nachweis'), counts: code(l, 'kz-au'), partFrom: day(l, 'teil-anr-au-beginn'), partTo: day(l, 'teil-anr-au-ende') }] : []
        }),
      } : null,
      end: end ? { from: day(end, 'eel-abag'), told: day(end, 'eel-absv'), to: day(end, 'eel-ende'), why: code(end, 'eel-ende-grund') } : null,
      amount: height && day(height, 'zahl-beginn') ? { from: day(height, 'zahl-beginn')!, gross: amount(height, 'eel-brutto'), net: amount(height, 'eel-netto') } : null,
    }
  }
  const duty = name === 'DSVZ' ? block(v, 'DBKZ') : undefined
  if (!duty) return null
  return {
    kind: 'pension', reason: text(duty, 'gd') ?? '', withdrawn: withdrawn(duty), pension: text(v, 'azvu') ?? '', ref: sign(v, 'azkk'), from: day(duty, 'abfbg'), to: day(duty, 'abfen'), changed: day(duty, 'abfaen'),
    duty: code(duty, 'kennzabf'), multiple: code(duty, 'kennzmfb'), max: amount(duty, 'vbmax') || null, allowance: code(duty, 'kennzfb'), allowanceAmount: amount(duty, 'fb'), changes: duty.kennzaen !== 'N', nextInsurer: code(duty, 'bbnrkkn'),
  }
}

function fixedFile(document: string): AnswerFile {
  const lines = document.split(/\r?\n/).filter((l) => l.trim())
  if (lines.length > mostRecords) throw new Error('Die Datei hat mehr als 20.000 Datensätze. Bitte teilen.')
  const file: AnswerFile = { mark: lines[0]!.slice(4, 9).trim(), sender: lines[0]!.slice(9, 24).trim(), receiver: lines[0]!.slice(24, 39).trim(), answers: [], accepted: [], other: 0, breaches: [] }
  if (file.mark.startsWith('RVBP')) return readAudit(lines, file, errorsOf)
  if (lines.some((l) => l.length > longest)) throw new Error('Die Datei hat Zeilen, die für einen Datensatz zu lang sind.')
  // The head of our own file, when it comes back; the record behind it names neither procedure nor number.
  let ours: { mark: string; number: number | null } | null = null
  lines.forEach((line, index) => {
    const name = line.slice(0, 4)
    if (name === 'VOSZ' && ownMarks.has(line.slice(4, 9).trim())) ours = { mark: line.slice(4, 9).trim(), number: Number(line.slice(47, 53)) || null }
    const layout = layoutOf(name) ?? layoutOf(name, 'AGTBA')
    const { errors, rest } = errorsOf(line)
    if (!layout || (!errors.length && ['VOSZ', 'DSKO', 'NCSZ'].includes(name))) return void (layout || (file.other += 1))
    const breaches: string[] = []
    const { values: v } = readFields(layout, rest, (field, _, problem) => void breaches.push(`${name} in Zeile ${index + 1}: ${field.toUpperCase()} ${problem}`))
    const frame = ['VOSZ', 'DSKO', 'NCSZ'].includes(name)
    const data: AnswerData | null = errors.length ? { kind: 'error', record: name, file: frame ? amount(v, 'dtnr') || (ours?.number ?? null) : null, errors } : answerOf(name, v)
    if (!data) return void (file.other += 1)
    // A record that was refused is wrong by its nature, and a registration that comes back is filled in by other rules.
    if (data.kind !== 'error' && name !== 'DSME') file.breaches.push(...breaches)
    const own = text(v, 'ds-id') ?? text(v, 'datensatz-id')
    const names = block(v, 'DBNA')
    const id = block(v, 'DBID')
    const created = text(v, 'ed') ?? text(v, 'datum-erstellung') ?? ''
    // These come back with the id we gave them.
    const returned = ['error', 'number', 'refund'].includes(data.kind) && (errors.length > 0 || name !== 'DSME')
    // Others may name one record twice, or carry the same id every time.
    const dated = returned || name === 'DSME' || name === 'DSSD'
    const reference = returned ? own : id ? text(id, 'referenz-id') : text(v, 'dsid_ur')
    file.answers.push({
      place: String(index), key: [data.kind, own ?? (data.kind === 'error' && data.file ? `${name}:${ours?.mark ?? ''}${data.file}` : `${name}:${index}`), ...(dated ? [created] : []), ...(data.kind === 'accident' ? [data.firm, data.year] : []), ...(errors.length ? [errors.map((e) => e.code).join('-')] : [])].join(':').slice(0, 200), reference: frame ? null : reference,
      mark: frame ? (ours?.mark ?? null) : null, company: frame ? null : (text(v, 'bbnrag') ?? text(v, 'bbnrvu') ?? text(v, 'bbnr-vu') ?? text(v, 'bbnrlb')), sender: text(v, 'absn') ?? text(v, 'absendernummer') ?? file.sender, created: day({ created }, 'created'),
      person: { number: (id && text(id, 'aktenzeichen-verursacher')) ?? text(v, 'az-ag') ?? text(v, 'az-vu'), svNumber: text(v, 'vsnr'), firstName: names ? text(names, 'vona') : null, lastName: names ? text(names, 'fmna') : null, birthDate: day(v, 'geburtsdat') ?? day(v, 'gebda') ?? day(block(v, 'DBGA') ?? {}, 'gbdt') ?? day(block(v, 'DBGB') ?? {}, 'gbdt') },
      data,
    })
  })
  return file
}

export const answerSchemas = schemas as unknown as Record<AnswerProcedure, XmlSchema>
const iso = (raw: string | null): IsoDate | null => (raw && isDate(raw.slice(0, 10)) ? raw.slice(0, 10) : null)
const yes = (e: XmlRead, name: string) => /^(J|true|1)$/.test(textBelow(e, name) ?? '')

function sickNote(e: XmlRead): AnswerData {
  const [back] = below(e, 'Stornierung')
  if (back) return { kind: 'sickNote', mark: null, of: textBelow(back, 'Datensatz_ID_Ursprungsmeldung'), asked: null, from: null, to: null, expected: false, found: null, workAccident: false, otherAccident: false }
  const expected = iso(textBelow(e, 'Voraussichtlich_Nachweis_bis'))
  return {
    kind: 'sickNote', mark: textBelow(e, 'Kennzeichen_der_Rueckmeldung'), of: null, asked: iso(textBelow(e, 'Abwesenheit_ab_AG')), from: iso(textBelow(e, 'Nachweis_seit')), to: expected ?? iso(textBelow(e, 'Tatsaechlich_Nachweis_bis')), expected: expected !== null,
    found: iso(textBelow(e, 'Festgestellt_am')), workAccident: yes(e, 'Arbeitsunfall'), otherAccident: yes(e, 'Sonstiger_Unfall_Unfallfolgen'),
  }
}
function firm(e: XmlRead): AnswerData {
  const errors = below(e, 'Ba_Fehlermeldung').map((f) => ({ code: textBelow(f, 'Ba_Fehlernummer'), text: textBelow(f, 'Ba_Fehlerhinweis') ?? '' }))
  return { kind: 'firm', reason: textBelow(e, 'Abgabegrund') ?? '', branch: textBelow(e, 'Wirtschaftsunterklasse'), errors }
}
const papersIn = (e: XmlRead, name: string) => below(e, name).map((p) => p.text.replace(/\s/g, '')).filter(Boolean)
const abroad = (granted: boolean, sva = false) => (e: XmlRead): AnswerData => ({
  kind: 'a1', granted, withdrawn: yes(e, 'Stornokennzeichen'), text: textBelow(e, granted ? 'Hinweistext' : 'Ablehnungsgrund') ?? '', papers: papersIn(e, 'Bescheinigung_Pdf'), ...(sva ? { sva } : {}),
})
function clearance(e: XmlRead): AnswerData {
  const [denied, ended] = [textBelow(e, 'Versagung_Bescheinigung'), textBelow(e, 'Entfall_Abonnentenmodell')]
  return { kind: 'clearance', result: denied ? 'denied' : ended ? 'ended' : 'paper', reason: denied ?? ended, withdrawn: yes(e, 'Stornokennzeichen'), papers: papersIn(e, 'Bescheinigung') }
}
const membership = (e: XmlRead): AnswerData => ({ kind: 'membership', member: textBelow(e, 'Mitgliedschaft_Krankenkasse') === '1', insurer: textBelow(e, 'BBNR_KK') })
function children(e: XmlRead): AnswerData {
  const codes = below(e, 'HinweisCode').map((c) => c.text.trim())
  const refused = codes.filter((c) => c.endsWith('F') && !settledProblem(c))
  if (refused.length) return { kind: 'error', record: 'Datensatz', file: null, errors: refused.map((code) => ({ code, text: childProblem(code) })) }
  const counts = below(e, 'Kinder').flatMap((k) => { const from = iso(textBelow(k, 'AbDatum')); return from ? [{ from, count: Number(textBelow(k, 'Anzahl')) || 0 }] : [] })
  return { kind: 'children', ended: e.name === 'KuendigungsMitteilung', codes, asked: iso(textBelow(e, 'DatumAnfrage')), parentFrom: iso(textBelow(e, 'ElternEigenschaftAb')), counts }
}

const payData = (e: XmlRead): AnswerData => ({
  kind: 'payData', use: textBelow(e, 'Anfgr') ?? '', version: textBelow(e, 'Anfgr_Vers') ?? '', company: textBelow(e, 'Bbnrvu') ?? '', values: below(e, 'Eb_Wert').map((v) => v.text.trim()),
  months: below(e, 'Ebdaten_Kalendermonat').map((m) => `${textBelow(m, 'Eb_Jahr')}-${(textBelow(m, 'Eb_Monat') ?? '').padStart(2, '0')}`).sort(),
})

/** What comes back as XML: the mark of the procedure (Gemeinsame Grundsätze Technik, Anlage 4), the records and who reads them. */
type AnswerProcedure = 'payData' | 'fund' | 'a1' | 'sva' | 'firm' | 'sickNote' | 'clearance' | 'membership' | 'children' | 'agencyOther'
const xmlAnswerKinds: Record<AnswerProcedure, { marks: string[]; records: Record<string, (e: XmlRead) => AnswerData> }> = {
  a1: { marks: ['A1S', 'A1A'], records: { A1_Bewilligung: abroad(true), A1_Ablehnung: abroad(false) } },
  sva: { marks: ['SVS', 'SVA'], records: { Genehmigung_Sva: abroad(true, true), Ablehnung_Sva: abroad(false, true) } },
  payData: { marks: ['RVA', 'ARV'], records: { DXAR: payData } },
  firm: { marks: ['XBE', 'XBD'], records: { DXBE: firm } },
  sickNote: { marks: ['EAR', 'EAA'], records: { Rueckmeldung_eAU_KK: sickNote } },
  clearance: { marks: ['AUB', 'BUB'], records: { UB_KK: clearance } },
  membership: { marks: ['RZK', 'AZK'], records: { Angabe_Mitgliedschaft_KK: membership } },
  // Its answers have no records with an id of their own (fundAnswers.ts).
  fund: { marks: ['UKR', 'UKV'], records: {} },
  children: { marks: ['RPA', 'APR'], records: { Antwort: children, KuendigungsMitteilung: children } },
  // Only what became of the file.
  agencyOther: { marks: ['AXL'], records: {} },
}
/** By its records, or by the mark for a file that only says what became of ours. */
function procedureOf(root: XmlRead): AnswerProcedure {
  const mark = textBelow(root, 'Verfahrensmerkmal') ?? ''
  const all = Object.entries(xmlAnswerKinds) as [AnswerProcedure, (typeof xmlAnswerKinds)[AnswerProcedure]][]
  const found = all.find(([, k]) => Object.keys(k.records).some((name) => below(root, name).length)) ?? all.find(([, k]) => k.marks.includes(mark)) ?? (root.children.some((c) => c.name === 'Header') ? (['sickNote'] as const) : undefined)
  if (!found) throw new Error(mark ? `Rückmeldungen im Verfahren ${mark} liest das Programm nicht. Bitte im SV-Meldeportal ansehen.` : 'Diese XML-Datei ist keine Rückmeldung einer Annahmestelle, die das Programm kennt.')
  return found[0]
}
const label = (name: string) => name.replaceAll('_', ' ')
/** Free fields for people to read (Anlage 10 „Werteliste AG“): only the head is fixed. */
function valueList(root: XmlRead): AnswerFile {
  const head = (name: string) => textBelow(root, name)
  const [type, id] = [head('Datentyp') ?? '', head('Ds_Id') ?? '']
  if (type !== 'Info_A1' && type !== 'Info_rvBEA') throw new Error(`Diese Werteliste (${type || 'ohne Datentyp'}) liest das Programm nicht. Bitte im SV-Meldeportal ansehen.`)
  const leaves = (e: XmlRead): XmlRead[] => (e.children.length ? e.children.flatMap(leaves) : [e])
  const values = root.children.filter((c) => c.name !== 'Metadaten').flatMap(leaves).filter((c) => c.text.trim()).map((c): [string, string] => [label(c.attrs.name ?? c.name), c.text.trim()])
  const answer: SvAnswer = {
    key: `office:${id}:${root.name}`, reference: head('Bezugs_Id'), mark: null, company: head('Bbnrvu'), sender: '', created: iso(head('Datum_Weiterleitung')), data: { kind: 'office', values, ...(type === 'Info_rvBEA' ? { payData: true } : {}) },
    person: { number: head('Azvu_Ursprungsmeldung'), svNumber: head('Vsnr'), firstName: null, lastName: null, birthDate: null },
  }
  return { mark: type === 'Info_rvBEA' ? 'RVA' : 'IA1', sender: '', receiver: '', answers: [answer], accepted: [], other: 0, breaches: [] }
}

/** Written by another edition of the description than ours: an older one says nothing we do not know, a newer one may. Null when it is ours. */
function otherEdition(s: XmlSchema, space: string): string[] | null {
  const ours = s.spaces[s.root.space]!
  if (space === ours) return null
  const [theirs, known] = [space, ours].map((x) => Number(/\/(\d+\.\d+)$/.exec(x)?.[1] ?? 0))
  if (!theirs || theirs === known) return ['Der Aufbau der Datei entspricht nicht der veröffentlichten Beschreibung.']
  return known && theirs > known ? [`Die Datei folgt einer neueren Fassung der Beschreibung (${theirs.toFixed(1)}) als das Programm. Bitte vergleichen Sie den Inhalt im SV-Meldeportal.`] : []
}

function xmlAnswers(document: string): AnswerFile {
  if (/<!(DOCTYPE|ENTITY)/i.test(document)) throw new Error('Diese Datei enthält Anweisungen, die in Rückmeldungen nicht vorkommen. Sie wird nicht gelesen.')
  const read = readXml(document)
  if (!read) throw new Error('Diese XML-Datei ist beschädigt oder unvollständig.')
  const list = /^Werteliste_AG$/i.test(read.name) ? read : below(read, 'Werteliste_AG')[0]
  if (list) return valueList(list)
  if (read.name !== 'SVTOAG') throw new Error('Diese XML-Datei ist keine Rückmeldung einer Annahmestelle.')
  const kind = procedureOf(read)
  const { root: found, findings } = checkXml(answerSchemas[kind], document)
  const root = found!
  const head = (name: string) => textBelow(root, name)
  const short = kind === 'sickNote' || kind === 'fund'
  const sender = head(short ? 'Absender' : 'Absendernummer') ?? ''
  const file: AnswerFile = { mark: head('Verfahrensmerkmal') ?? '', sender, receiver: head(short ? 'Empfaenger' : 'Empfaengernummer') ?? '', answers: [], accepted: below(root, 'Weiterleitungsbestaetigung').map((e) => Number(textBelow(e, 'Dateifolgenummer_Original'))), other: 0, breaches: otherEdition(answerSchemas[kind], root.space) ?? findings.map((f) => `${f.path.replace(/^\/SVTOAG\//, '')} ${f.text}`) }
  const { records: readers } = xmlAnswerKinds[kind]
  const records = Object.keys(readers).flatMap((name) => below(root, name))
  if (records.length > mostRecords) throw new Error('Die Datei hat mehr als 20.000 Datensätze. Bitte teilen.')
  // Looked up once: a search goes through the whole file.
  const [stamp, number] = [head('Datum_Erstellung'), head('Dateifolgenummer')]
  const created = iso(stamp)
  const seen: Record<string, number> = {}
  for (const e of records) {
    const data = readers[e.name]!(e)
    const n = (seen[e.name] = (seen[e.name] ?? -1) + 1)
    const id = textBelow(e, 'Datensatz_ID') ?? textBelow(e, 'Datensatz_Id') ?? textBelow(e, 'MessageId') ?? textBelow(e, 'Ds_Id')
    file.answers.push({
      place: `${e.name}:${n}`, key: `${data.kind}:${id}`, reference: data.kind === 'sickNote' && data.of ? null : (textBelow(e, 'Referenz_ID') ?? textBelow(e, 'Referenz_Id') ?? textBelow(e, 'Datensatz_Id_Ursprungsmeldung') ?? textBelow(e, 'MessageIdRef')),
      mark: null, company: textBelow(e, 'Betriebsnummer_Verursacher') ?? textBelow(e, 'Betriebsnummer_Beschaeftigungsbetrieb') ?? textBelow(e, 'Bbnr_Vu') ?? textBelow(e, 'BBNR_VU') ?? textBelow(e, 'Bbnrvu') ?? textBelow(e, 'Hauptbetriebsnummer') ?? textBelow(e, 'Zuordnungsmerkmal')?.split('-')[2] ?? null, sender, created: iso(textBelow(e, 'Datum_Erstellung') ?? textBelow(e, 'DatumAntwort') ?? (kind === 'payData' ? stamp : null)),
      person: data.kind === 'clearance' ? nobody : { number: textBelow(e, 'Aktenzeichen_Verursacher') ?? textBelow(e, 'Azvu_Ursprungsmeldung') ?? textBelow(e, 'Azvu') ?? textBelow(e, 'Ordnungsbegriff'), svNumber: textBelow(e, 'VSNR') ?? textBelow(e, 'Vsnr') ?? textBelow(e, 'Versicherungsnummer'), firstName: textBelow(e, 'Vorname'), lastName: textBelow(e, 'Familienname'), birthDate: iso(textBelow(e, 'Geburtsdatum')) },
      data,
    })
  }
  if (kind === 'fund') file.answers.push(...fundAnswers(root, `${stamp}:${number ?? ''}`).map((a) => ({ ...a, mark: null, sender, created })))
  const errorsIn = (e: XmlRead): AnswerError[] => [...below(e, 'Fehlercode').map((f) => ({ code: textBelow(f, 'Fehlernummer'), text: textBelow(f, 'Fehlertext') ?? '' })), ...below(e, 'Fehler').map((f) => ({ code: textBelow(f, 'Code'), text: textBelow(f, 'Text') ?? '' }))]
  const response = head('Response_ID') ?? `${created}:${number}`
  for (const e of below(root, 'Fehlermeldungen')) {
    const ours = Number(textBelow(e, 'Dateifolgenummer_Original')) || null
    const refuse = (reference: string | null, errors: AnswerError[]) => void file.answers.push({ key: `error:${response}:${reference ?? 'file'}`, reference, company: null, mark: reference ? null : xmlProcedures[kind].mark, sender, created, person: nobody, data: { kind: 'error', record: reference ? 'Datensatz' : 'Datei', file: ours, errors } })
    const wrong = [...below(e, 'Parser_Fehler'), ...below(e, 'Parser')]
    if (wrong.length) refuse(null, wrong.map((p) => ({ code: null, text: textBelow(p, 'Fehlertext_Parser') ?? textBelow(p, 'Fehlertext') ?? '' })))
    for (const f of below(e, 'Dateifehler')) refuse(null, errorsIn(f))
    // The fund also names a group of records, which is the whole file here.
    for (const c of below(e, 'Kernpruefung')) refuse(kind === 'fund' && errorsIn(c).some((x) => x.text.includes('Datengruppe: ')) ? null : textBelow(c, 'Datensatz_ID'), errorsIn(c))
  }
  return file
}

/** ISO 8859-1 unless an XML file says something else. */
function decoded(bytes: Uint8Array): { document: string; latin: boolean; xml: boolean } {
  const decoder = new TextDecoder('iso-8859-1')
  const begin = decoder.decode(bytes.subarray(0, 300)).replace(/^ï»¿/, '').trimStart()
  const xml = begin.startsWith('<')
  if (!xml && !begin.startsWith('VOSZ')) throw new Error('Das ist keine Rückmeldung einer Annahmestelle: Sie beginnt mit „VOSZ“ oder ist eine XML-Datei.')
  const latin = !xml || /encoding=["']iso-8859-1/i.test(begin)
  return { document: (latin ? decoder : new TextDecoder('utf-8')).decode(bytes), latin, xml }
}
/** The file without the records of these answers. It stays as it is when they cannot be told apart for certain. */
export function withoutAnswers(bytes: Uint8Array, gone: SvAnswer[]): Uint8Array {
  const places = new Set(gone.flatMap((a) => a.place ?? []))
  if (!places.size) return bytes
  const { document, latin, xml } = decoded(bytes)
  if (!xml) return new Uint8Array(Buffer.from(document.split(/\r?\n/).filter((l) => l.trim()).filter((_, i) => !places.has(String(i))).join('\r\n'), 'latin1'))
  const root = readXml(document)
  let rest = document
  for (const name of new Set([...places].map((p) => p.split(':')[0]!))) {
    let n = -1
    rest = rest.replace(new RegExp(`<((?:[\\w.-]+:)?${name})(?=[\\s>])[^<>]*>[\\s\\S]*?</\\1\\s*>`, 'g'), (whole) => (places.has(`${name}:${++n}`) ? '' : whole))
    if (!root || below(root, name).length !== n + 1) return bytes
  }
  return new Uint8Array(Buffer.from(rest, latin ? 'latin1' : 'utf8'))
}

/** Reads one file of answers; a wrong one ends with a sentence for the user. */
export function readAnswers(bytes: Uint8Array): AnswerFile {
  if (bytes.length > mostBytes) throw new Error('Die Datei ist größer als 30 MB.')
  // PKCS#7 begins with a DER sequence.
  if (bytes[0] === 0x30 && (bytes[1]! & 0x80)) throw new Error('Diese Datei ist noch verschlüsselt. Bitte zuerst im Programm der Annahmestelle oder mit dem Zertifikat des Trustcenters entschlüsseln.')
  const { document, xml } = decoded(bytes)
  const file = xml ? xmlAnswers(document) : fixedFile(document)
  for (const a of file.answers) if ('errors' in a.data) a.data.errors.splice(mostErrors)
  return { ...file, breaches: [...new Set(file.breaches)].slice(0, 20) }
}
