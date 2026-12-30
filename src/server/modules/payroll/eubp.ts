import { endOfMonth, formatMonth } from '../../../core/dates.ts'
import { auditReference } from '../../../core/payroll/eubpAnswers.ts'
import { checkEubp, type EubpFinding, eubpReceiver, type EubpRecord, eubpStamp, type EubpValues, writeRecord } from '../../../core/payroll/eubpFormat.ts'
import type { AuditCase } from '../../../core/payroll/eubpPeriod.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { clientSetting } from '../clients/index.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { personRecords } from './eubpPeople.ts'
import { firmRecord, Levies, statementRecords } from './eubpFirm.ts'
import { nameOf, nextMonth } from './run.ts'
import { employees } from './service.ts'
import { payrollSettings } from './settings.ts'

/** Files for the electronic audit of the pension insurance (euBP, § 28p Abs. 6a SGB IV), Grundsätze from 1 January 2025, version 3.5.0. */

export interface EubpSettings extends AuditCase {
  /** Betriebsnummer of the firm that does the payroll; empty: the client sends for itself. */
  sender: string
  /** Absendernummer of its own, with an A in front; it stands only in the field of the sender. */
  senderNumber: string
  contact: { sex: 'M' | 'W'; name: string; phone: string; email: string }
  /** Questionnaire of the audit; null: not answered, the record is left out. Credits: 1 kept in the payroll program, 2 kept by somebody else, 3 none. */
  questions: { wageTaxAudit: boolean; family: boolean; credits?: 1 | 2 | 3 } | null
  /** The result comes in electronic form; null: nobody has said yet. */
  electronic: boolean | null
  /** Address for it. */
  resultMail: string
}
export const eubpSettings = (db: Db, client: Client): EubpSettings => {
  const firm = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const s = clientSetting<EubpSettings>(client, 'eubp', { sender: '', senderNumber: '', contact: { sex: 'W', name: firm.owner ?? '', phone: firm.phone ?? '', email: firm.email ?? '' }, reason: null, announced: null, from: null, to: null, changed: null, questions: null, electronic: null, resultMail: '' })
  // Before there was the question, an address was the answer.
  return { ...s, electronic: s.electronic ?? (s.resultMail ? true : null) }
}

export interface EubpFile {
  /** How the protocol of the pension insurance names it. */
  id: string
  number: number
  name: string
  text: string
  records: number
  findings: EubpFinding[]
}
/** Numbers of the certificate; only the ITSG gives them out (§ 95b SGB IV). */
const certificateFields = new Set(['PROD-ID', 'MOD-ID'])
export const isCertificate = (f: EubpFinding) => f.record === 'DSKO' && certificateFields.has(f.field)

interface Frame {
  client: Client
  settings: EubpSettings
  own: string
  now: string
  from: string
  to: string
  model: 'AGBPL' | 'AGBPF'
  /** Number of the first file. */
  first: number
  /** Control record of a shipment that is to be taken back. */
  cancels?: EubpValues
}
/** Content for files of their own. */
interface Content {
  /** Records of the first file only. */
  head: EubpRecord[]
  /** Records that stay together. */
  groups: EubpRecord[][]
  /** Groups in a file at most. */
  most?: number
  /** For a group that is too large for any file. */
  small?: (group: EubpRecord[]) => EubpRecord[]
}
/** The receiver takes up to 100 MB; the records around the content need some of it. */
const LARGEST = 99_000_000
const PEOPLE_PER_FILE = 500
/** Written content, split where a file would hold too much. */
export function pieces(contents: Content[], head: EubpValues, largest = LARGEST): string[][] {
  const write = (list: EubpRecord[]) => list.map((r) => writeRecord({ ...r, values: { ...head, ...r.values } }))
  const size = (lines: string[]) => lines.reduce((n, l) => n + l.length + 2, 0)
  return contents.flatMap(({ head: first, groups, most = Infinity, small }) => {
    const files = [{ lines: write(first), groups: 0 }]
    let bytes = size(files[0]!.lines)
    for (const group of groups) {
      let lines = write(group)
      if (small && size(lines) > largest) lines = write(small(group))
      const file = files.at(-1)!
      if (file.groups > 0 && (file.groups === most || bytes + size(lines) > largest)) {
        files.push({ lines, groups: 1 })
        bytes = size(lines)
      } else {
        // One by one: a call with too many arguments fails.
        for (const l of lines) file.lines.push(l)
        file.groups++
        bytes += size(lines)
      }
    }
    return files.map((f) => f.lines)
  })
}
/** Records around the content: VOSZ, DSKO, DSST and NCSZ. All files of a shipment name its whole period (Anlage 5, section 4.1). */
export function frame(db: Db, x: Frame, contents: Content[]): EubpFile[] {
  const firm = x.settings.sender ? getSetting<FirmProfile>(db, 'firm', { name: '' }) : x.client
  const office = x.settings.sender || x.own
  const sender = x.settings.senderNumber || office
  const day = `${x.now.slice(0, 4)}-${x.now.slice(4, 6)}-${x.now.slice(6, 8)}`
  const { contact } = x.settings
  // With the number of the file it tells one file from the other.
  const moment = `${x.now}001`
  const head = { absn: sender, ed: x.now }
  const files = pieces(contents, head)
  return files.map((content, i) => {
    const number = x.first + i
    const list: EubpRecord[] = [
      { name: 'VOSZ', values: { vfmm: x.model, absn: sender, ed: day, dtnr: number, naab: firm.name } },
      { name: 'DSKO', values: { ...head, ed: moment, absner: sender, name1: firm.name.slice(0, 30), name2: firm.name.slice(30, 60), name3: firm.name.slice(60, 90), plz: firm.zip, ort: firm.city, str: firm.street, 'anr-ap': contact.sex, 'name-ap': contact.name, 'tel-ap': contact.phone, 'email-ap': contact.email } },
      { name: 'DSST', values: { ...head, bbnrvu: x.own, bbnras: office, bbnrms: office, zrvon: x.from, zrbis: x.to, gddue: x.settings.reason, kennzseko: i === files.length - 1 ? 'J' : 'N', kennzst: 'N', akab: String(x.client.number), ...x.cancels } },
    ]
    const count = list.length + content.length
    const text = `${[...list.map(writeRecord), ...content, writeRecord({ name: 'NCSZ', values: { vfmm: x.model, absn: sender, epnr: eubpReceiver, ed: day, dtnr: number, zlsz: count - 1 } })].join('\r\n')}\r\n`
    return { name: `euBP_${x.model === 'AGBPL' ? 'Lohn' : 'Fibu'}_${x.own || x.client.number}_${x.from.replaceAll('-', '')}_${x.to.replaceAll('-', '')}${files.length > 1 ? `_${i + 1}` : ''}.txt`, id: auditReference(x.model, moment, number), number, text, records: count - 1, findings: checkEubp(text).findings }
  })
}

export interface EubpResult {
  files: EubpFile[]
  people: number
  slips: number
  /** What the reader should know beside the breaches of the rules. */
  hints: string[]
}

/** Payroll of a period: master data, contribution statements, and every payslip with its corrections. */
export function wagesFiles(db: Db, client: Client, from: string, to: string, number = 1): EubpResult {
  const s = payrollSettings(client)
  const settings = eubpSettings(db, client)
  if (!s.companyNumber) throw new AppError('Die Betriebsnummer des Mandanten fehlt. Bitte in den Lohneinstellungen eintragen.')
  const [first, last] = [`${from}-01`, endOfMonth(`${to}-01`)]
  const paid = new Set(db.all<{ id: number }>("SELECT DISTINCT s.employeeId AS id FROM payslips s JOIN payRuns r ON r.id = s.runId WHERE s.clientId = ? AND r.status = 'locked' AND s.payMonth BETWEEN ? AND ?", [client.id, from, to]).map((r) => r.id))
  if (!paid.size) throw new AppError(`Von ${formatMonth(from)} bis ${formatMonth(to)} ist keine Abrechnung festgeschrieben.`)
  const mandant = s.companyNumber
  // Recipients of a company pension only are audited in a procedure of their own (Grundsätze 4.3.7).
  const people = employees(db, client.id, { who: 'all', date: last }).filter((e) => paid.has(e.id) && e.kind !== 'companyPension')
  if (!people.length) throw new AppError('In diesem Zeitraum ist nur Betriebsrente abgerechnet. Dafür gibt es eine eigene Prüfung.')
  const months: string[] = []
  for (let m = from; m <= to; m = nextMonth(m)) months.push(m)

  const levies = new Levies(client)
  const persons = people.map((e) => personRecords(db, client, e, { from, to, mandant, levies }))
  const { records: statementList, open } = statementRecords(db, client, months, mandant)
  const { contact, questions, resultMail, electronic } = settings
  const credits = questions && (questions.credits ?? (people.some((e) => e.timeCredit) ? 1 : 3))
  const head: EubpRecord[] = [
    ...(electronic ? [{ name: 'DSZE' as const, values: { 'email-ep': resultMail } }] : []),
    ...(questions ? [{ name: 'DSFB' as const, values: { kennzlstap: questions.wageTaxAudit ? 'J' : 'N', kennzwg: credits, kennzfm: questions.family ? 'J' : 'N', 'name-ap': contact.name, 'tel-ap': contact.phone, 'email-ap': contact.email } }] : []),
    firmRecord(db, client, mandant, { from: first, to: last }, levies), ...levies.records(mandant, first), ...statementList,
  ]
  const files = frame(db, { client, settings, own: mandant, now: eubpStamp(new Date()), from: first, to: last, model: 'AGBPL', first: number }, [{ head, groups: persons.map((p) => p.records), most: PEOPLE_PER_FILE }])
  // A compulsory answer, which only the employer can give (Pflichtenheft, page 234).
  if (electronic === null) files[0]!.findings.push({ record: 'DSZE', line: 0, who: null, field: 'EMAIL-EP', code: '', text: 'ist nicht beantwortet' })
  return {
    files, people: people.length, slips: persons.reduce((n, p) => n + p.slips, 0),
    hints: [
      ...(open ? [`${open === 1 ? 'Ein Beitragsnachweis ist' : `${open} Beitragsnachweise sind`} hier nicht als abgegeben eingetragen. In der Datei stehen die berechneten Beträge.`] : []),
      ...persons.flatMap((p, i) => (p.older ? [`${nameOf(people[i]!)}: Die Abrechnungen von ${p.older} sind dabei, weil im Zeitraum ein Monat dieser Jahre korrigiert ist.`] : [])),
      ...people.filter((e) => !e.svNumber).map((e) => `${nameOf(e)} hat keine Versicherungsnummer.`),
      ...(persons.some((p) => p.noCarrier) ? ['Die Unfallversicherung ist nicht gewählt. In der Datei fehlt ihre Betriebsnummer. Eintragen: Lohneinstellungen, Berufsgenossenschaft.'] : []),
    ],
  }
}

/** Takes back a whole shipment: the control record of its last file once more, and nothing else (Grundsätze 6.6, Anlage 5, section 4.1). */
export function cancelFile(db: Db, client: Client, last: string, number: number): EubpFile {
  const { records } = checkEubp(last)
  const control = records.find((r) => r.name === 'DSST')!.values
  const { bbnrvu, bbnras, bbnrms, zrvon, zrbis, gddue } = control
  const model = records[0]!.values.vfmm as Frame['model']
  const [from, to] = [zrvon, zrbis].map((d) => String(d).replace(/(....)(..)(..)/, '$1-$2-$3')) as [string, string]
  return frame(db, { client, settings: eubpSettings(db, client), own: String(bbnrvu), now: eubpStamp(new Date()), from, to, model, first: number, cancels: { bbnrvu, bbnras, bbnrms, gddue, kennzseko: 'N', kennzst: 'J' } }, [{ head: [], groups: [] }])[0]!
}
