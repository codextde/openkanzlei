import { createHash } from 'node:crypto'
import { splitStreet } from '../../../core/bank/sepa.ts'
import { addDays, formatDate, formatMonth, type IsoDate, localTime, today } from '../../../core/dates.ts'
import { elsterTaxNumber } from '../../../core/elster/taxnumber.ts'
import { insurerName, insurerRates, MINIJOB_CENTER, receivingOffice, yearParams } from '../../../core/payroll/params.ts'
import { insurerOf, pensionSupplement } from '../../../core/payroll/pension.ts'
import { fullName } from '../../../core/payroll/record.ts'
import type { DataRecord, RecordFinding } from '../../../core/payroll/recordFormat.ts'
import { type RequestKindName, requestKinds } from '../../../core/payroll/requestKinds.ts'
import { agencyRecord, agencyReceiver } from '../../../core/payroll/agencyRecord.ts'
import { benefitRecord, claimRecord, type ClaimNote, type Firm, newClaimNote, noticeRecord, numberQuery, pensionReceiver, statementRecord, type SvFrame } from '../../../core/payroll/svBuild.ts'
import { checkSvFile, needsTest, svFile, type SvProcedure, svProcedures, type SvSender } from '../../../core/payroll/svRecords.ts'
import { accidentOffice, farmOffice, jobOffice } from '../../../core/payroll/svRulesBenefit.ts'
import { proofReceiver } from '../../../core/payroll/svRulesProof.ts'
import { firmReasons } from '../../../core/payroll/firmReasons.ts'
import { declarations, type ShortTimeKind } from '../../../core/payroll/shortTime.ts'
import { checkXmlFile, exceptionRecord, firmGaps, firmReceiver, firmRecord, payDataRecord, postingRecord, xmlFile, type XmlProcedure, xmlProcedures } from '../../../core/payroll/svXml.ts'
import type { XmlFields } from '../../../core/payroll/xmlSchema.ts'
import data from '../../../data/lohn/sv-verzeichnisse.json' with { type: 'json' }
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { saveClientSetting } from '../clients/index.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { statements } from './authorities.ts'
import { Case, shared } from './compute.ts'
import { eubpSettings } from './eubp.ts'
import { type LevyClaim, levyClaims } from './levies.ts'
import { protectionStart, referenceMonths, referenceNet } from './maternity.ts'
import { noticeRows, noticeTitle } from './notices.ts'
import { amounts, plain } from './requestPay.ts'
import { pensionItems } from './pensionItems.ts'
import { openRequests } from './requests.ts'
import { proofItems } from './proofItems.ts'
import { absences, type Employee, employees, recordAt } from './service.ts'
import { shortTimeItems } from './shortTimeItems.ts'
import { sickNoteItems } from './sickNoteItems.ts'
import { type FileContent, readStored, zFileContent, zNote } from './stored.ts'
import type { About } from './svSent.ts'
import { payrollSettings, svFileSettings, type SvFileSettings } from './settings.ts'

/** Files for the insurers, the pension insurance and other offices, from what is open. Sending them needs the test of the ITSG. */

export type FileProcedure = SvProcedure | XmlProcedure
export const fileProcedures = { ...svProcedures, ...xmlProcedures }
/** One record that could go out, with what it still lacks. */
export interface SvItem {
  id: string
  procedure: FileProcedure
  /** Annahmestelle. */
  receiver: string
  who: string
  title: string
  gaps: string[]
  /** A record with fixed positions, or the elements of an XML record. */
  record: DataRecord | XmlFields
  about: About
  /** Refund claims have answers of their own. */
  claim?: { employeeId: number; month: string; kind: string; note: ClaimNote }
  /** Claims for Kurzarbeitergeld carry declarations of the employer. */
  declares?: ShortTimeKind
}

const receiverNames: Record<string, string> = { [proofReceiver]: 'Annahmestelle der Unfallversicherung', [pensionReceiver]: 'Datenstelle der Rentenversicherung', [accidentOffice]: 'Deutsche Gesetzliche Unfallversicherung', [farmOffice]: 'Sozialversicherung für Landwirtschaft, Forsten und Gartenbau', [jobOffice]: 'Bundesagentur für Arbeit', [agencyReceiver]: 'Bundesagentur für Arbeit' }
export const receiverName = (id: string): string => {
  const known = receiverNames[id] ?? insurerName(id)
  return known.endsWith(id) ? `Annahmestelle ${id}` : known
}
/** The same record keeps its id: it is made of what it is about. */
const uuid = (...parts: (string | number)[]): string => {
  const h = createHash('sha1').update(parts.join('|')).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}
const short = (...parts: (string | number)[]): string => uuid(...parts).replaceAll('-', '')

export function senderOf(db: Db, client: Client): { sender: SvSender; frame: Omit<SvFrame, 'created'>; firm: Firm } {
  const s = payrollSettings(client)
  const { sender, contact } = eubpSettings(db, client)
  const profile = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const firm: Firm = { name: client.name, street: client.street, zip: client.zip, city: client.city }
  const from = sender ? { name: profile.name, street: profile.street, zip: profile.zip, city: profile.city } : firm
  const { street, number } = splitStreet(from.street ?? '')
  const id = sender || s.companyNumber
  return { firm, frame: { sender: id, company: s.companyNumber }, sender: { companyNumber: id, name: from.name, zip: from.zip ?? '', city: from.city ?? '', street, houseNumber: number ?? '', contact: { ...contact, fax: '' } } }
}

/** Null when it cannot be read. */
const noteOf = (db: Db, c: LevyClaim): ClaimNote | null => {
  const row = db.value<string>('SELECT data FROM payClaimNotes WHERE employeeId = ? AND month = ? AND kind = ?', [c.employeeId, c.month, claimKind(c)])
  return row ? readStored(zNote, row) : newClaimNote
}
export const claimKind = (c: Pick<LevyClaim, 'kind' | 'reason'>): 'sick' | 'ban' | 'maternity' => (c.kind === 'U1' ? 'sick' : c.reason.startsWith('Zuschuss') ? 'maternity' : 'ban')

/** Everything open for a month: notices and certificates of any day, statements and refunds of the month. */
export function svItems(db: Db, client: Client, month: string, created: string): SvItem[] {
  const { frame, firm, sender } = senderOf(db, client)
  const s = payrollSettings(client)
  const own = svFileSettings(client)
  const { contact } = eubpSettings(db, client)
  const x: SvFrame = { ...frame, created }
  const taxNumber = elsterTaxNumber(client.taxNumber, client.state)
  const all = shared(db, client)
  const people = new Map(employees(db, client.id, { who: 'all' }).map((e) => [e.id, e]))
  const cases = new Map<number, Case>()
  const caseOf = (e: Employee) => cases.get(e.id) ?? (cases.set(e.id, new Case(all, e)), cases.get(e.id)!)
  const items: SvItem[] = []

  const keys = new Map(db.all<{ id: number; key: string; createdAt: string }>('SELECT id, key, createdAt FROM payNotices WHERE clientId = ?', [client.id]).map((r) => [r.id, r]))
  const noticeId = (number: number, id: number, withdrawn = false) => short(frame.company, number, withdrawn ? 'x' : keys.get(id)!.key, keys.get(id)!.createdAt)
  for (const n of noticeRows(db, client, true)) {
    const instant = n.row.reason === '20'
    const yearly = n.row.reason === '92' && !data.accidentByHead.includes(own.accident.office) && !data.accidentFarm.includes(own.accident.office)
    items.push({
      id: noticeId(n.number, n.row.id, n.row.cancels !== null), about: { what: 'notice', number: n.number, key: keys.get(n.row.id)!.key, createdAt: keys.get(n.row.id)!.createdAt }, procedure: instant ? 'instant' : 'notices', receiver: instant ? pensionReceiver : receivingOffice(n.draft.insurer ?? ''), who: n.name, title: noticeTitle(n.row),
      gaps: [...n.gaps.filter((g) => !g.startsWith('Mitgliedsnummer')), ...(!n.record.svNumber && !n.record.birthCountry ? ['Geburtsland'] : []), ...(n.row.reason === '92' && !own.accident.office ? ['Betriebsnummer der Unfallversicherung'] : []), ...(yearly && !own.accident.firm ? ['Unternehmensnummer der Unfallversicherung'] : [])],
      record: noticeRecord(x, { record: n.record, number: n.number, draft: n.draft, id: noticeId(n.number, n.row.id, n.row.cancels !== null), cancels: n.row.cancels === null ? null : noticeId(n.number, n.row.cancels), taxNumber, accident: own.accident }),
    })
  }

  for (const e of employees(db, client.id, { who: 'staff' })) {
    if (e.svNumber || !e.personGroup) continue
    const id = short(frame.company, e.number, 'number')
    items.push({
      id, procedure: 'instant', receiver: pensionReceiver, who: fullName(e), title: 'Abfrage der Versicherungsnummer', about: { what: 'number', number: e.number }, record: numberQuery(x, e, e.number, id),
      gaps: [!e.birthDate && 'Geburtsdatum', !e.birthPlace && 'Geburtsort', !e.birthCountry && 'Geburtsland', !(e.street && e.zip && e.city) && 'Anschrift'].filter((g) => typeof g === 'string'),
    })
  }

  const p = yearParams(Number(month.slice(0, 4))).sv.kv
  for (const st of statements(db, client, month)) {
    if (st.submittedAt || (st.total === 0 && !st.payer)) continue
    const insurer = insurerOf(st.insurer)
    const extra = st.payer ? pensionSupplement(insurer, month) : insurer === MINIJOB_CENTER ? null : (insurerRates(insurer, `${month}-01`)?.supplement ?? 0)
    const rate = (base: number) => (extra === null ? 0 : Math.round((base + extra) * 100))
    const source = { id: short(frame.company, 'statement', st.insurer, month), insurer, month, groups: st.groups, rates: { general: rate(p.allgemein), reduced: rate(p.ermaessigt) }, taxNumber, firm }
    items.push({
      id: source.id, about: { what: 'statement', key: st.insurer, month }, procedure: st.payer ? 'pensionStatement' : 'statement', receiver: receivingOffice(insurer), who: st.name, title: `Beitragsnachweis ${formatMonth(month)}`,
      gaps: [...(insurer ? [] : ['Krankenkasse']), ...(st.payer && !s.payerNumber ? ['Zahlstellennummer'] : [])], record: statementRecord(x, source, st.payer ? s.payerNumber : null),
    })
  }

  const locked = db.value<string>("SELECT MAX(month) FROM payRuns WHERE clientId = ? AND status = 'locked'", [client.id]) ?? ''
  for (const c of month <= locked ? levyClaims(db, client, Number(month.slice(0, 4))) : []) {
    if (c.month !== month || c.refund <= 0) continue
    const e = people.get(c.employeeId)!
    const person = caseOf(e)
    const kind = claimKind(c)
    const away = absences(db, client.id, { employeeId: e.id })
    const birth = expectedBirth(away, c.from)
    const record = recordAt(person.history, c.to)
    const entered = noteOf(db, c)
    const note = entered ?? newClaimNote
    const id = short(frame.company, e.number, 'claim', kind, month)
    items.push({
      id, about: { what: 'claim', number: e.number, key: kind, month }, procedure: 'refund', receiver: receivingOffice(c.insurerId), who: fullName(e), title: `${c.reason}, ${formatDate(c.from)} bis ${formatDate(c.to)}`, claim: { employeeId: e.id, month, kind, note },
      gaps: [...(!entered && kind !== 'maternity' ? ['Angaben zum Antrag, die gespeicherten sind nicht lesbar'] : []), ...(kind !== 'sick' && !birth ? ['Fehlzeit „Mutterschutz“, daraus folgt der Tag der Entbindung'] : []), ...(note.workedFirstDay && c.days < 2 && kind === 'sick' ? ['Ein weiterer Krankheitstag, denn der erste zählt nicht'] : [])],
      record: claimRecord(x, {
        id, record, number: e.number, insurer: c.insurerId, kind, from: c.from, to: c.to, days: c.days, pay: c.pay - c.shares, shares: c.shares, percent: c.percent, refund: c.refund, birth, note, contact, firm,
        monthly: kind === 'sick' ? amounts({ client, person, number: e.number, kind: 'sick', start: c.from, end: c.to, answers: {}, absences: away }, month, { ...plain, agreed: true, paid: () => true }).gross : 0,
        protection: kind === 'maternity' ? protection(person, away, c) : null, bank: own.bank.iban ? { ...own.bank, holder: own.bank.holder || client.name } : null,
      }),
    })
  }

  for (const r of openRequests(db, client)) {
    const e = r.employee
    const about: About = { what: 'request', number: r.number, key: r.kind, start: r.start, createdAt: r.createdAt }
    if (r.kind === 'a1' || r.kind === 'exception') {
      const exception = r.kind === 'exception'
      const receiver = exception ? own.dvka : e.pensionFund > 0 ? '' : e.privateHealth || e.contributionGroup[0] === '0' ? pensionReceiver : receivingOffice(e.insurer ?? '')
      const source = { id: short(frame.company, r.number, 'request', r.kind, r.start, r.createdAt), record: e, number: r.number, start: r.start, end: r.end, answers: r.answers, receiver, firm, contact }
      items.push({
        id: source.id, about, procedure: 'a1', receiver, who: fullName(e), title: `${requestKinds[r.kind].title}, ${formatDate(r.start)} bis ${formatDate(r.end)}`, record: exception ? exceptionRecord(x, source) : postingRecord(x, source),
        gaps: [...new Set([...r.gaps, ...(['birthDate', 'birthPlace', 'birthCountry'] as const).filter((k) => !e[k]).map((k) => ({ birthDate: 'Geburtsdatum', birthPlace: 'Geburtsort', birthCountry: 'Geburtsland' })[k]), ...(receiver ? [] : [exception ? 'Absendernummer der DVKA' : 'Annahmestelle, den Antrag nimmt das Versorgungswerk im SV-Meldeportal an'])])],
      })
      continue
    }
    if (r.xml) {
      const use = r.kind === 'copay' ? 'ZUZA' : 'BEEG'
      const own = short(frame.company, r.number, 'request', r.kind, r.start, r.createdAt)
      items.push({ id: own, about, procedure: 'payData', receiver: pensionReceiver, who: fullName(e), title: `${requestKinds[r.kind].title}, ${formatMonth(r.start)} bis ${formatMonth(r.end)}`, gaps: [...r.gaps, ...(e.svNumber ? [] : ['Versicherungsnummer'])], record: payDataRecord(x, { id: own, record: e, number: r.number, use, version: use === 'ZUZA' ? '1.0.0' : String(r.answers.version ?? ''), reference: r.answers.reference ? String(r.answers.reference) : null, xml: r.xml }) })
      continue
    }
    if (!r.blocks) continue
    if (r.kind === 'work' || r.kind === 'sideIncome') {
      const own = short(frame.company, r.number, 'request', r.kind, r.start, r.createdAt)
      items.push({ id: own, about, procedure: 'agency', receiver: agencyReceiver, who: fullName(e), title: `${requestKinds[r.kind].title}, ${r.kind === 'work' ? formatDate(r.start) : formatMonth(r.start)}`, gaps: r.gaps, record: agencyRecord(x, { kind: r.kind === 'work' ? 'DSAB' : 'DSNE', id: own, record: e, number: r.number, blocks: r.blocks, contact, firm }) })
      continue
    }
    const receiver = benefitReceiver(r.kind, r.answers.direct === true, own, e.insurer)
    const id = uuid(frame.company, r.number, 'request', r.kind, r.start, r.createdAt)
    items.push({
      id, about, procedure: 'benefit', receiver: receivingOffice(receiver), who: fullName(e), title: `${requestKinds[r.kind].code} ${requestKinds[r.kind].title}, ab ${formatDate(r.start)}`, gaps: r.gaps,
      record: benefitRecord(x, { id, record: e, number: r.number, reason: requestKinds[r.kind].code, blocks: r.blocks, receiver, insurer: e.insurer, contact, firm }),
    })
  }
  items.push(...pensionItems(db, client, x, { firm, sender, id: (...parts) => short(frame.company, ...parts) }))
  items.push(...sickNoteItems(db, client, month, x, { firm, contact, id: (...parts) => uuid(frame.company, ...parts) }))
  items.push(...shortTimeItems(db, client, month, x, { firm, sender, contact, id: (...parts) => short(frame.company, ...parts) }))
  items.push(...proofItems(db, client, month, x, (kind, year) => short(frame.company, 'accident', kind, year)))
  if (own.firm) {
    const id = uuid(frame.company, 'firm', own.firm.reason, own.firm.date ?? '', own.firm.form, own.firm.branch, client.name, client.street ?? '', client.zip ?? '', client.city ?? '')
    items.push({ id, about: { what: 'firm', key: own.firm.reason }, procedure: 'firm', receiver: firmReceiver, who: client.name, title: firmReasons[own.firm.reason], gaps: firmGaps(own.firm, firm, own.accident.firm), record: firmRecord(x, { id, notice: own.firm, firm, accident: own.accident.firm, contact }) })
  }
  return items
}
const benefitReceiver = (kind: RequestKindName, direct: boolean, own: SvFileSettings, insurer: string | null): string =>
  kind === 'rehab' || kind === 'retraining' ? pensionReceiver : kind === 'retrainingAgency' ? jobOffice : kind === 'retrainingAccident' || ((kind === 'injury' || kind === 'childInjury') && direct) ? (data.accidentFarm.includes(own.accident.office) ? farmOffice : accidentOffice) : (insurer ?? '')

type Away = ReturnType<typeof absences>
/** The protection begins six weeks before the expected day (§ 3 Abs. 1 MuSchG). */
function expectedBirth(away: Away, from: IsoDate): IsoDate | null {
  const near = away.filter((a) => a.kind === 'maternity' && a.end >= from).sort((a, b) => a.start.localeCompare(b.start))[0]
  return near ? addDays(protectionStart(away, near.start), 42) : null
}
function protection(person: Case, away: Away, c: LevyClaim) {
  const from = protectionStart(away, c.from)
  let to = c.to
  for (let next = away.find((a) => a.kind === 'maternity' && a.start <= addDays(to, 1) && a.end > to); next; next = away.find((a) => a.kind === 'maternity' && a.start <= addDays(to, 1) && a.end > to)) to = next.end
  const months = referenceMonths(person, away, from).map((m) => referenceNet(person, m, from))
  const mean = (pick: (m: (typeof months)[number]) => number) => (months.length ? Math.round(months.reduce((n, m) => n + pick(m), 0) / months.length) : 0)
  // 13 euros a day come from the insurer (§ 20 Abs. 1 MuSchG).
  return { from, to, gross: mean((m) => m.slip.sv.regular), net: mean((m) => m.net), daily: Math.round(c.refund / Math.max(1, c.days)) + 13_00 }
}

export interface SvGroup {
  /** Of the only record, when the procedure takes one at a time. */
  id: string | null
  procedure: FileProcedure
  title: string
  receiver: string
  receiverName: string
  items: { id: string; who: string; title: string; about: About; claim?: SvItem['claim'] }[]
  text: string
  findings: RecordFinding[]
  /** What the employer declares by sending it. */
  declarations?: string[]
}
/** One file for each procedure and receiver, of all that lack nothing. */
export function svGroups(db: Db, client: Client, items: SvItem[], created: string, only: { procedure: FileProcedure; receiver: string; id?: string | null | undefined } | null = null): SvGroup[] {
  const { sender } = senderOf(db, client)
  const ready = items.filter((i) => !i.gaps.length && (!only || (i.procedure === only.procedure && i.receiver === only.receiver)))
  // Pay data go out one by one: each answers a request of its own.
  const single = (i: SvItem) => (i.procedure === 'payData' ? i.id : null)
  return [...Map.groupBy(ready.filter((i) => !only?.id || i.id === only.id), (i) => [i.procedure, i.receiver, single(i)].join(' ')).values()].map((list) => {
    const { procedure, receiver } = list[0]!
    const number = 1 + (db.value<number>('SELECT MAX(number) FROM payFiles WHERE sender = ? AND procedure = ? AND receiver = ?', [sender.companyNumber, procedure, receiver]) ?? 0)
    const xml = procedure in xmlProcedures
    const text = xml ? xmlFile({ procedure: procedure as XmlProcedure, receiver, number, created, sender }, list.map((i) => i.record as XmlFields)) : svFile({ procedure: procedure as SvProcedure, receiver, number, created, sender }, list.map((i) => i.record as DataRecord))
    const declared = [...new Set(list.flatMap((i) => (i.declares ? declarations(i.declares) : [])))]
    return { id: single(list[0]!), procedure, title: fileProcedures[procedure].title, receiver, receiverName: receiverName(receiver), items: list.map(({ id, who, title, about, claim }) => ({ id, who, title, about, ...(claim ? { claim } : {}) })), text, findings: xml ? checkXmlFile(procedure as XmlProcedure, text) : checkSvFile(text, today()).findings.filter((f) => !needsTest(f)), ...(declared.length ? { declarations: declared } : {}) }
  })
}

export function writeSvFile(db: Db, client: Client, month: string, only: { procedure: FileProcedure; receiver: string; id?: string | null | undefined }, userId: number): number {
  const created = localTime()
  return db.tx(() => {
    const [group] = svGroups(db, client, svItems(db, client, month, created), created, only)
    if (!group) throw new AppError('Dafür gibt es gerade nichts zu schreiben.')
    if (group.findings.length) throw new AppError('Die Datei hat noch Fehler. Bitte zuerst beheben.')
    const { sender } = senderOf(db, client)
    const number = 1 + (db.value<number>('SELECT MAX(number) FROM payFiles WHERE sender = ? AND procedure = ? AND receiver = ?', [sender.companyNumber, only.procedure, only.receiver]) ?? 0)
    // The day belongs to this change; the next one needs a day of its own.
    if (group.items.some((i) => i.about.what === 'account' && i.about.of && !i.about.cancels)) saveClientSetting(db, client.id, 'svFiles', { ...svFileSettings(client), payerChange: null })
    return db.insert('payFiles', { clientId: client.id, sender: sender.companyNumber, procedure: only.procedure, receiver: only.receiver, number, content: JSON.stringify(group.items.map(({ id, who, title, about }) => ({ id, who, title, about }))), text: group.text, createdAt: created, createdBy: userId })
  })
}

export interface StoredFile {
  id: number
  procedure: FileProcedure
  receiver: string
  number: number
  /** Null when it cannot be read. */
  content: FileContent | null
  createdAt: string
}
export const storedFiles = (db: Db, clientId: number): StoredFile[] =>
  db.all<Omit<StoredFile, 'content'> & { content: string }>('SELECT id, procedure, receiver, number, content, createdAt FROM payFiles WHERE clientId = ? ORDER BY id DESC LIMIT 100', [clientId]).map((f) => ({ ...f, content: readStored(zFileContent, f.content) }))
