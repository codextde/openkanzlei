import { createHash } from 'node:crypto'
import { splitStreet } from '../../../core/bank/sepa.ts'
import { formatDate, formatMonth, localTime, today } from '../../../core/dates.ts'
import { elsterTaxNumber } from '../../../core/elster/taxnumber.ts'
import { farmFund, insurerName, insurerRates, MINIJOB_CENTER, receivingOffice, yearParams } from '../../../core/payroll/params.ts'
import type { ClaimKind, ClaimNote } from '../../../core/payroll/aag.ts'
import { insurerOf, pensionSupplement } from '../../../core/payroll/pension.ts'
import { type EmployeeRecord, fullName } from '../../../core/payroll/record.ts'
import type { DataRecord, RecordFinding } from '../../../core/payroll/recordFormat.ts'
import { type Answers, isBenefit, type RequestKindName, requestKinds } from '../../../core/payroll/requestKinds.ts'
import { agencyOtherRecord, agencyRecord, agencyReceiver } from '../../../core/payroll/agencyRecord.ts'
import { benefitRecord, type Firm, noticeRecord, numberQuery, pensionReceiver, siteOf, statementRecord, type SvFrame, withdrawnBenefit } from '../../../core/payroll/svBuild.ts'
import { childrenPerFile } from '../../../core/payroll/childRecord.ts'
import { fundFiles, fundOffice, type FundRecordName } from '../../../core/payroll/fundRecord.ts'
import { checkSvFile, needsTest, svFile, type SvProcedure, svProcedures, type SvSender } from '../../../core/payroll/svRecords.ts'
import { type A1Kind, a1Declarations } from '../../../core/payroll/a1Kinds.ts'
import { a1Office, a1Offices, dvkaReceiver } from '../../../core/payroll/a1Office.ts'
import { atDvka } from '../../../core/payroll/a1Records.ts'
import { svaDeclaration } from '../../../core/payroll/svaKinds.ts'
import { type AbroadKind, abroadRecords, svaOffice } from '../../../core/payroll/svaRecords.ts'
import { accidentOffice, farmOffice, jobOffice } from '../../../core/payroll/svRulesBenefit.ts'
import { proofReceiver } from '../../../core/payroll/svRulesProof.ts'
import { membershipRecord } from '../../../core/payroll/insurerRecords.ts'
import { declarations, type ShortTimeKind } from '../../../core/payroll/shortTime.ts'
import { checkXmlFile, payDataRecord, xmlFile, type XmlProcedure, xmlProcedures } from '../../../core/payroll/svXml.ts'
import type { XmlFields } from '../../../core/payroll/xmlSchema.ts'
import data from '../../../data/lohn/sv-verzeichnisse.json' with { type: 'json' }
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { statements } from './authorities.ts'
import { childHistoryItem, childItems } from './childItems.ts'
import { Case, shared } from './compute.ts'
import { eubpSettings } from './eubp.ts'
import { clearanceItems } from './clearance.ts'
import { lastNumber, nextNumber } from './fileNumbers.ts'
import { firmItems } from './firmItems.ts'
import { fundItems, fundRestItem } from './fundItems.ts'
import { levyItems } from './levyItems.ts'
import { noticeRows, noticeTitle } from './notices.ts'
import { refusedItems } from './payDataAnswers.ts'
import { pensionItems } from './pensionItems.ts'
import { accidentPays } from './requestBenefits.ts'
import { caseOf as requestCase, originalOf, withdrawnRecord } from './requestCancel.ts'
import { openRequests } from './requests.ts'
import { proofItems } from './proofItems.ts'
import { employerNumbers, strangeEmployer } from './reportNumbers.ts'
import { schemeItems } from './schemeItems.ts'
import { type Employee, employees } from './service.ts'
import { shortTimeItems } from './shortTimeItems.ts'
import { sickNoteItems } from './sickNoteItems.ts'
import { type FileContent, readStored, zFileContent } from './stored.ts'
import { type About, sentRecords, sentValues, takenIds } from './svSent.ts'
import { payrollSettings, settingsAt, svFileSettings, type SvFileSettings } from './settings.ts'

/** Files for the insurers, the pension insurance and other offices, from what is open. transport/ takes them there, once the ITSG has tested the program. */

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
  claim?: { employeeId: number; month: string; kind: ClaimKind; start: string; note: ClaimNote; offHours?: number | null | undefined }
  /** Claims for Kurzarbeitergeld carry declarations of the employer. */
  declares?: ShortTimeKind
  /** So do applications for work abroad, in the prescribed words. */
  declared?: string[]
}

const isAbroad = (kind: RequestKindName): kind is AbroadKind => kind in abroadRecords
const isSva = (kind: string) => kind === 'sva' || kind === 'svaException'
const declared = (kind: string): string[] => (isSva(kind) ? svaDeclaration : a1Declarations[kind as A1Kind])
const receiverNames: Record<string, string> = { ...a1Offices, [fundOffice]: 'Annahmestelle der gemeinsamen Einrichtungen (SOKA-BAU)', [proofReceiver]: 'Annahmestelle der Unfallversicherung', [pensionReceiver]: 'Datenstelle der Rentenversicherung', [accidentOffice]: 'Deutsche Gesetzliche Unfallversicherung', [farmOffice]: 'Sozialversicherung für Landwirtschaft, Forsten und Gartenbau', [jobOffice]: 'Bundesagentur für Arbeit', [agencyReceiver]: 'Bundesagentur für Arbeit' }
export const receiverName = (id: string): string => {
  const known = receiverNames[id] ?? insurerName(id)
  return known.endsWith(id) ? `Annahmestelle ${id}` : known
}
/** The same record keeps its id: it is made of what it is about. */
const idOf = (...parts: (string | number)[]): string => {
  const h = createHash('sha1').update(parts.join('|')).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}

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

/** Everything open for a month: notices and certificates of any day, statements and refunds of the month. What is on its way or arrived is not open. */
export function svItems(db: Db, client: Client, month: string, created: string): SvItem[] {
  const taken = takenIds(db, client.id)
  // A record that goes out once more is a new one for the office.
  const uuid = (...parts: (string | number)[]): string => {
    let id = idOf(...parts)
    while (taken.freed.has(id) || taken.freed.has(id.replaceAll('-', ''))) id = idOf(id)
    return id
  }
  const short = (...parts: (string | number)[]): string => uuid(...parts).replaceAll('-', '')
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

  const keys = new Map(db.all<{ id: number; employeeId: number; key: string; createdAt: string; cancels: number | null }>('SELECT id, employeeId, key, createdAt, cancels FROM payNotices WHERE clientId = ?', [client.id]).map((r) => [r.id, r]))
  // A single cancellation keeps the id it may have gone out with; several of one moment need the number of their entry.
  const moments = Map.groupBy([...keys.values()].filter((r) => r.cancels !== null), (r) => `${r.employeeId} ${r.createdAt}`)
  const noticeId = (number: number, id: number) => { const r = keys.get(id)!; return short(frame.company, number, r.cancels !== null && moments.get(`${r.employeeId} ${r.createdAt}`)!.length === 1 ? 'x' : r.key, r.createdAt) }
  for (const n of noticeRows(db, client, true)) {
    const instant = n.row.reason === '20'
    const yearly = n.row.reason === '92' && !data.accidentByHead.includes(own.accident.office) && !data.accidentFarm.includes(own.accident.office)
    items.push({
      id: noticeId(n.number, n.row.id), about: { what: 'notice', number: n.number, key: keys.get(n.row.id)!.key, createdAt: keys.get(n.row.id)!.createdAt }, procedure: instant ? 'instant' : 'notices', receiver: instant ? pensionReceiver : receivingOffice(n.draft.insurer ?? ''), who: n.name, title: noticeTitle(n.row),
      gaps: [...n.gaps.filter((g) => !g.startsWith('Mitgliedsnummer')), ...(!n.record.svNumber && !n.record.birthCountry ? ['Geburtsland'] : []), ...(n.row.reason === '92' && !own.accident.office ? ['Betriebsnummer der Unfallversicherung'] : []), ...(yearly && !own.accident.firm ? ['Unternehmensnummer der Unfallversicherung'] : [])],
      record: noticeRecord(x, { record: n.record, number: n.number, draft: n.draft, id: noticeId(n.number, n.row.id), cancels: n.row.cancels === null ? null : noticeId(n.number, n.row.cancels), taxNumber, accident: own.accident }),
    })
  }

  for (const e of employees(db, client.id, { who: 'active' })) {
    // The payer of a pension asks before its first notice (Gemeinsame Grundsätze Zahlstellen-Meldeverfahren).
    const pension = e.kind === 'companyPension'
    if (e.svNumber || (pension ? e.pension?.cover === 'private' : !e.personGroup)) continue
    const id = short(frame.company, e.number, 'number')
    items.push({
      id, procedure: pension ? 'payerNumberQuery' : 'numberQuery', receiver: pensionReceiver, who: fullName(e), title: 'Abfrage der Versicherungsnummer', about: { what: 'number', number: e.number }, record: numberQuery(x, e, e.number, id, pension ? s.payerNumber : undefined),
      gaps: [pension && !s.payerNumber && 'Zahlstellennummer', !e.birthDate && 'Geburtsdatum', !e.birthPlace && 'Geburtsort', !e.birthCountry && 'Geburtsland', !(e.street && e.zip && e.city) && 'Anschrift'].filter((g) => typeof g === 'string'),
    })
  }

  const p = yearParams(Number(month.slice(0, 4))).sv.kv
  for (const st of statements(db, client, month)) {
    if (st.submittedAt || (st.total === 0 && !st.payer)) continue
    const insurer = insurerOf(st.insurer)
    const extra = st.payer ? pensionSupplement(insurer, month) : insurer === MINIJOB_CENTER ? null : farmFund(insurer) ? 0 : (insurerRates(insurer, `${month}-01`)?.supplement ?? 0)
    const rate = (base: number) => (extra === null ? 0 : Math.round((base + extra) * 100))
    const source = { id: short(frame.company, 'statement', st.insurer, month), insurer, month, groups: st.groups, rates: { general: rate(p.allgemein), reduced: rate(p.ermaessigt) }, taxNumber, firm, released: settingsAt(s, month).releasedOnly }
    items.push({
      id: source.id, about: { what: 'statement', key: st.insurer, month }, procedure: st.payer ? 'pensionStatement' : 'statement', receiver: receivingOffice(insurer), who: st.name, title: `Beitragsnachweis ${formatMonth(month)}`,
      gaps: [...(insurer ? [] : ['Krankenkasse']), ...(st.payer && !s.payerNumber ? ['Zahlstellennummer'] : [])], record: statementRecord(x, source, st.payer ? s.payerNumber : null),
    })
  }

  const locked = db.value<string>("SELECT MAX(month) FROM payRuns WHERE clientId = ? AND status = 'locked'", [client.id]) ?? ''
  const lists = { firm, contact, caseOf, people, id: (...parts: (string | number)[]) => short(frame.company, ...parts) }
  if (month <= locked) items.push(...levyItems(db, client, month, x, lists))

  for (const r of openRequests(db, client)) {
    const e = r.employee
    const about: About = { what: 'request', number: r.number, key: r.kind, start: r.start, createdAt: r.createdAt }
    if (r.cancels !== null) {
      const original = originalOf(db, client.id, r.cancels)
      if (!original) continue
      const id = short(frame.company, r.number, 'request', r.kind, r.start, r.createdAt)
      if (isBenefit(r.kind)) {
        const [sent, again] = [sentValues(db, original), uuid(frame.company, r.number, 'request', r.kind, r.start, r.createdAt)]
        if (sent) items.push({ id: again, about: { ...about, of: original.id, cancels: true }, procedure: 'benefit', receiver: original.receiver, who: fullName(e), title: `Stornierung: ${original.title}`, gaps: [], record: withdrawnBenefit(x, sent, again) })
        continue
      }
      const record = withdrawnRecord(db, original, { id, created, cause: r.cause })
      if (record) items.push({ id, about: { ...about, of: original.id, cancels: true }, procedure: isSva(r.kind) ? 'sva' : 'a1', receiver: original.receiver, who: fullName(e), title: `Stornierung: ${original.title}`, gaps: [], record, declared: declared(r.kind) })
      continue
    }
    if (isAbroad(r.kind)) {
      const { receiver, gap } = atDvka(r.kind) ? { receiver: dvkaReceiver, gap: null } : isSva(r.kind) ? svaOffice(e, String(r.answers.country ?? '')) : a1Office(e)
      const source = { id: short(frame.company, r.number, 'request', r.kind, r.start, r.createdAt), record: e, number: r.number, start: r.start, end: r.end, answers: r.answers, receiver, firm, contact, caseId: r.follows === null ? null : requestCase(db, client.id, r.follows) }
      const birth = { birthDate: 'Geburtsdatum', ...(isSva(r.kind) ? {} : { birthPlace: 'Geburtsort', birthCountry: 'Geburtsland' }) }
      items.push({
        id: source.id, about, procedure: isSva(r.kind) ? 'sva' : 'a1', receiver, who: fullName(e), title: `${requestKinds[r.kind].title}, ${formatDate(r.start)} bis ${formatDate(r.end)}`, record: abroadRecords[r.kind](x, source), declared: declared(r.kind),
        gaps: [...new Set([...r.gaps, ...Object.entries(birth).filter(([k]) => !e[k as 'birthDate']).map(([, label]) => label), ...(contact.phone ? [] : ['Telefon des Ansprechpartners']), ...(gap ? [gap] : [])])],
      })
      continue
    }
    if (r.kind === 'membership') {
      const own = short(frame.company, r.number, 'request', r.kind, r.start, r.createdAt)
      const company = e.kind === 'companyPension' ? s.payerNumber : siteOf(x, e)
      items.push({ id: own, about, procedure: 'membership', receiver: dvkaReceiver, who: fullName(e), title: requestKinds[r.kind].title, gaps: [...r.gaps, ...(company ? [] : ['Zahlstellennummer'])], record: membershipRecord(x, { id: own, receiver: dvkaReceiver, company, record: e, number: r.number }) })
      continue
    }
    if (r.kind === 'childHistory') {
      items.push(childHistoryItem(x, { id: uuid(frame.company, r.number, 'request', r.kind, r.start, r.createdAt), about, employee: e, number: r.number, start: r.start, end: r.end, payer: s.payerNumber }))
      continue
    }
    if (r.kind === 'fundRest') {
      const correction = sentRecords(db, client.id, 'fund').filter((s) => s.about?.what === 'request' && s.about.number === r.number && s.about.start === r.start).length
      items.push(fundRestItem(db, client, x, { id: uuid(frame.company, r.number, 'request', r.kind, r.start, r.createdAt), group: uuid(frame.company, 'fundRest', created), about, employee: e, number: r.number, start: r.start, days: Number(r.answers.days), pay: Number(r.answers.pay), correction, gaps: r.gaps }, sender))
      continue
    }
    if (r.xml && (r.kind === 'partialBenefit' || r.kind === 'voluntaryInsurance')) {
      const id = short(frame.company, r.number, 'request', r.kind, r.start, r.createdAt)
      items.push({ id, about, procedure: 'agencyOther', receiver: agencyReceiver, who: fullName(e), title: `${requestKinds[r.kind].title}, ${formatDate(r.start)}`, gaps: r.gaps, record: agencyOtherRecord(x, { id, record: e, number: r.number, part: r.xml, contact, firm }) })
      continue
    }
    if (r.xml) {
      const own = short(frame.company, r.number, 'request', r.kind, r.start, r.createdAt)
      items.push({ id: own, about, procedure: 'payData', receiver: pensionReceiver, who: fullName(e), title: `${requestKinds[r.kind].title}, ${formatMonth(r.start)} bis ${formatMonth(r.end)}`, gaps: [...r.gaps, ...(r.xml.Vsnr ? [] : ['Versicherungsnummer'])], record: payDataRecord(x, own, String(r.number), r.xml) })
      continue
    }
    if (!r.blocks) continue
    if (r.kind === 'work' || r.kind === 'workAbroad' || r.kind === 'sideIncome') {
      const own = short(frame.company, r.number, 'request', r.kind, r.start, r.createdAt)
      items.push({ id: own, about, procedure: 'agency', receiver: agencyReceiver, who: fullName(e), title: `${requestKinds[r.kind].title}, ${r.kind === 'work' ? formatDate(r.start) : formatMonth(r.start)}`, gaps: r.gaps, record: agencyRecord(x, { kind: ({ work: 'DSAB', workAbroad: 'DSEU', sideIncome: 'DSNE' } as const)[r.kind], id: own, record: e, number: r.number, blocks: r.blocks, contact, firm }) })
      continue
    }
    const receiver = benefitReceiver(r.kind, r.answers, own, e)
    const id = uuid(frame.company, r.number, 'request', r.kind, r.start, r.createdAt)
    items.push({
      id, about, procedure: 'benefit', receiver: receivingOffice(e.insurer && !e.privateHealth ? e.insurer : usualInsurer(people)), who: fullName(e), title: `${requestKinds[r.kind].code} ${requestKinds[r.kind].title}, ab ${formatDate(r.start)}`, gaps: r.gaps,
      record: benefitRecord(x, { id, record: e, number: r.number, reason: requestKinds[r.kind].code, blocks: r.blocks, receiver, insurer: e.insurer, reference: r.kind === 'childDays' ? String(r.answers.reference ?? '') : null, contact, firm }),
    })
  }
  items.push(...pensionItems(db, client, x, { firm, sender, id: (...parts) => short(frame.company, ...parts) }))
  items.push(...childItems(db, client, x, { payer: s.payerNumber, id: (...parts) => uuid(frame.company, ...parts) }))
  items.push(...sickNoteItems(db, client, month, x, { firm, contact, id: (...parts) => uuid(frame.company, ...parts) }))
  items.push(...shortTimeItems(db, client, month, x, { firm, sender, contact, id: (...parts) => short(frame.company, ...parts) }))
  items.push(...proofItems(db, client, month, x, (kind, year) => short(frame.company, 'accident', kind, year)))
  // Who only pays pensions has no Betriebsnummer and no account as an employer.
  if (s.companyNumber) items.push(...firmItems(db, client, x, { firm, sender, contact, id: (...parts) => short(frame.company, ...parts), uuid: (...parts) => uuid(frame.company, ...parts), out: taken.out }))
  if (s.companyNumber) items.push(...schemeItems(db, client, x, { firm, taxNumber, accident: own.accident, id: (...parts) => short(frame.company, ...parts), out: taken.out }))
  if (s.companyNumber) items.push(...fundItems(db, client, x, { sender, taxNumber, accident: own.accident, id: (...parts) => short(frame.company, ...parts), uuid: (...parts) => uuid(frame.company, ...parts), out: taken.out }))
  items.push(...clearanceItems(db, client, x, { contact, id: (...parts) => short(frame.company, ...parts) }))
  items.push(...refusedItems(db, client, x, (...parts) => short(frame.company, ...parts)))
  const employers = new Set(employerNumbers(client))
  return items.filter((i) => !taken.out.has(i.id)).map((i) => {
    const strange = strangeEmployer(i.record, employers)
    return strange ? { ...i, gaps: [...i.gaps, `Betriebsnummer ${strange}: Sie steht nicht in den Lohn-Einstellungen. Eine frühere dieses Mandanten bitte dort als Betriebsstätte eintragen`] } : i
  })
}
/** Whose benefit it is. The file goes to the office of the person's insurer all the same (Verfahrensbeschreibung EEL 2.2.2.3). */
function benefitReceiver(kind: RequestKindName, a: Answers, own: SvFileSettings, e: EmployeeRecord): string {
  const accident = data.accidentFarm.includes(own.accident.office) ? farmOffice : accidentOffice
  if (kind === 'rehab' || kind === 'retraining' || a.payer === 'pension') return pensionReceiver
  if (kind === 'retrainingAgency') return jobOffice
  return kind === 'retrainingAccident' || a.payer === 'accident' || ((kind === 'injury' || kind === 'childInjury') && accidentPays(e, a)) ? accident : (e.insurer ?? '')
}
/** Without an insurer of their own any office takes the file: that of most others here. */
function usualInsurer(people: Map<number, Employee>): string {
  const count = new Map<string, number>()
  for (const { insurer } of people.values()) if (insurer) count.set(insurer, (count.get(insurer) ?? 0) + 1)
  return [...count].sort(([a, n], [b, m]) => m - n || a.localeCompare(b))[0]?.[0] ?? MINIJOB_CENTER
}

export interface SvGroup {
  /** Of the only record, when the procedure takes one at a time; for applications their kind. */
  id: string | null
  procedure: FileProcedure
  title: string
  receiver: string
  receiverName: string
  items: { id: string; who: string; title: string; about: About; claim?: SvItem['claim'] }[]
  text: string
  findings: RecordFinding[]
  /** Records with a fault of their own: they wait, the others go out. */
  held: { item: SvItem; findings: RecordFinding[] }[]
  /** What the employer declares by sending it. */
  declarations?: string[]
}
/** The order record of a file names one kind (Gemeinsame Grundsätze Technik, Anlage 4). */
const fundKindOf = (i: SvItem) => Object.keys((i.record as { Datengruppe: XmlFields }).Datengruppe).find((k): k is FundRecordName => k in fundFiles)!
/** One file for each procedure and receiver, of all that lack nothing. */
export function svGroups(db: Db, client: Client, items: SvItem[], created: string, only: { procedure: FileProcedure; receiver: string; id?: string | null | undefined } | null = null, given: number | null = null): SvGroup[] {
  const { sender } = senderOf(db, client)
  const ready = items.filter((i) => !i.gaps.length && (!only || (i.procedure === only.procedure && i.receiver === only.receiver)))
  // Queries for children and answers to the pension insurance go out by the hundred.
  const firstOf = new Map((['children', 'payData'] as const).flatMap((p) => ready.filter((i) => i.procedure === p).map((i, n, list): [string, string] => [i.id, list[n - (n % childrenPerFile)]!.id])))
  // A file with applications holds one kind, one with DSTV a single certificate.
  const single = (i: SvItem) => (firstOf.get(i.id) ?? (i.procedure === 'agencyOther' ? i.id : i.procedure === 'a1' || i.procedure === 'sva' ? Object.keys(i.record)[0]! : i.procedure === 'fund' ? fundKindOf(i) : null))
  return [...Map.groupBy(ready.filter((i) => !only?.id || single(i) === only.id), (i) => [i.procedure, i.receiver, single(i)].join(' ')).values()].map((list) => {
    const { procedure, receiver } = list[0]!
    const number = given ?? Math.min(nextNumber(db, sender.companyNumber, procedure, receiver), lastNumber)
    const xml = procedure in xmlProcedures
    const file = (records: SvItem[]) => {
      const text = xml ? xmlFile({ procedure: procedure as XmlProcedure, receiver, number, created, sender }, records.map((i) => i.record as XmlFields)) : svFile({ procedure: procedure as SvProcedure, receiver, number, created, sender }, records.map((i) => i.record as DataRecord))
      return { items: records, text, findings: xml ? checkXmlFile(procedure as XmlProcedure, text) : checkSvFile(text, today()).findings.filter((f) => !needsTest(f)) }
    }
    const whole = file(list)
    const alone = whole.findings.length && list.length > 1 ? list.map((item) => ({ item, findings: file([item]).findings })) : []
    const good = alone.filter((a) => !a.findings.length).map((a) => a.item)
    const rest = good.length ? file(good) : null
    // A fault that only shows when they are together holds back the file.
    const { items: sent, text, findings } = rest && !rest.findings.length ? rest : whole
    const declared = [...new Set(sent.flatMap((i) => i.declared ?? (i.declares ? declarations(i.declares) : [])))]
    return { id: single(list[0]!), procedure, title: procedure === 'fund' ? fundFiles[fundKindOf(list[0]!)] : procedure === 'a1' || procedure === 'sva' ? requestKinds[list[0]!.about.key as RequestKindName].title : fileProcedures[procedure].title, receiver, receiverName: procedure === 'membership' ? 'GKV-Spitzenverband' : receiverName(receiver), items: sent.map(({ id, who, title, about, claim }) => ({ id, who, title, about, ...(claim ? { claim } : {}) })), text, findings, held: sent === list ? [] : alone.filter((a) => a.findings.length), ...(declared.length ? { declarations: declared } : {}) }
  })
}

export function writeSvFile(db: Db, client: Client, month: string, only: { procedure: FileProcedure; receiver: string; id?: string | null | undefined }, userId: number): number {
  const created = localTime()
  return db.tx(() => {
    const [group] = svGroups(db, client, svItems(db, client, month, created), created, only)
    if (!group) throw new AppError('Dafür gibt es gerade nichts zu schreiben.')
    if (group.findings.length) throw new AppError('Die Datei hat noch Fehler. Bitte zuerst beheben.')
    const { sender } = senderOf(db, client)
    const number = nextNumber(db, sender.companyNumber, only.procedure, only.receiver)
    if (number > lastNumber) throw new AppError(`Die Dateinummern an ${receiverName(only.receiver)} sind aufgebraucht, die letzte ist ${lastNumber}. Ein Administrator kann sie unter „Senden“ berichtigen.`)
    return db.insert('payFiles', { clientId: client.id, sender: sender.companyNumber, procedure: only.procedure, receiver: only.receiver, number, content: JSON.stringify(group.items.map(({ id, who, title, about }) => ({ id, who, title, about }))), text: group.text, month, createdAt: created, createdBy: userId })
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
/** Files for the audit have a page of their own. */
export const storedFiles = (db: Db, clientId: number): StoredFile[] =>
  db.all<Omit<StoredFile, 'content'> & { content: string }>("SELECT id, procedure, receiver, number, content, createdAt FROM payFiles WHERE clientId = ? AND procedure NOT IN ('auditWages', 'auditBooks') ORDER BY id DESC LIMIT 100", [clientId]).map((f) => ({ ...f, content: readStored(zFileContent, f.content) }))
