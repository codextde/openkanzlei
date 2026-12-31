import type { IsoDate } from '../dates.ts'
import type { Cents } from '../money.ts'
import { type FundMonth, roleOf } from './construction.ts'
import { minimumPay } from './constructionHoliday.ts'
import type { NoticeReason } from './deuev.ts'
import { splitStreet } from '../bank/sepa.ts'
import type { EmployeeRecord } from './record.ts'
import { type DataRecord, latin1 } from './recordFormat.ts'
import { nationality } from './survey.ts'
import { noticeRecord, type NoticeSource, type SvFrame } from './svBuild.ts'
import type { SvSender } from './svRecords.ts'
import type { XmlFields } from './xmlSchema.ts'

/** Reports to SOKA-BAU: people (ANMEL), pay and leave of a month (URMEL), rest of leave (RAMEL), and copies of the DEÜV notices (§ 110 Abs. 1 and 5 SGB IV; Grundsätze der ULAK of 17 February 2025 with their schemas UKV 1.1.1; Gemeinsame Grundsätze § 28b SGB IV, 2.7 and Anlage 4, DBGE). */
export const fundVersion = '1.1.1'
/** Annahmestelle der gemeinsamen Einrichtungen, and the fund itself (Stammdatendatei of the insurers). */
export const fundOffice = '74876566'
export const ulak = '48634450'
/** Number of the fund in its own files. */
const ulakFiles = 'R0103008'
export const fundFiles = { ANMEL: 'Stammdaten der Sozialkasse', URMEL: 'Monatsmeldungen der Sozialkasse', RAMEL: 'Resturlaub der Sozialkasse' } as const
export type FundRecordName = keyof typeof fundFiles

export const accountOf = (account: string): string => account.replace(/\D/g, '')
export const isFundAccount = (account: string): boolean => /^\d{8}$/.test(accountOf(account)) && Number(accountOf(account)) >= 199_999

/** Until the fund has given its number: birthday, two zeros, a running number, and 99 at the end. `nth`: one of several people with this birthday, from 1. */
export const provisionalNumber = (birth: IsoDate, nth: number): string => `${birth.slice(2).replaceAll('-', '')}00${String(nth).padStart(3, '0')}99`
export const isFundNumber = (n: string): boolean => /^\d{13}$/.test(n) && !/^0+$/.test(n)

/** Clerks in a mini-job stay outside (Anlage 2, group 0005). */
export function inFund(e: EmployeeRecord): boolean {
  const role = roleOf(e)
  return role !== null && !(role === 'clerk' && (e.kind === 'minijob' || e.kind === 'shortterm'))
}
/** Key of the group (Anlage 2); null: nobody has said yet. */
export function fundGroup(e: EmployeeRecord): '0001' | '0002' | '0005' | '1001' | '1005' | null {
  const role = roleOf(e)
  if (role === 'trainee') return e.construction ? (e.construction.staff === 'clerk' ? '1005' : '1001') : null
  if (role === 'clerk') return e.construction?.foreman ? '0002' : '0005'
  return role === 'worker' ? '0001' : null
}

/** What the fund keeps about a person (Anlage 1): the job, or a time in which something is different. */
export const fundKeys = { '0010': 'Beschäftigung', '0015': 'Persönliche Angaben', '0020': 'Wehrdienst', '0027': 'Pflegezeit', '0028': 'Elternzeit', '0030': 'Schwerbehinderung' } as const
export type FundKey = keyof typeof fundKeys
export interface FundPerson {
  id: string
  record: EmployeeRecord
  /** Number with the fund, or the provisional one. */
  fundNumber: string
  /** Personnel number. */
  number: number
}
const euros = (c: Cents): string => (c / 100).toFixed(2)
const hours = (n: number): string => n.toFixed(2)
const contactOf = (s: SvSender): XmlFields | null => (s.contact.name && s.contact.phone && s.contact.email ? { Name: latin1(s.contact.name).slice(0, 50), Email: s.contact.email, Telefon: s.contact.phone } : null)
const names = (e: EmployeeRecord) => ({ Familienname: latin1(e.lastName).slice(0, 30), Vorname: latin1(e.firstName).slice(0, 30) })

/** The personal part: a change of it is reported under 0015. */
export function fundPersonal(e: EmployeeRecord): XmlFields {
  const { street, number } = splitStreet(e.street ?? '')
  return {
    Steueridentifikationsnummer: e.taxIdNumber?.replace(/\s/g, '') || null, Arbeitnehmergruppe: fundGroup(e), ...names(e), care_of: e.addressExtra ? latin1(e.addressExtra).slice(0, 50) : null, Geburtsdatum: e.birthDate, Geburtsort: e.birthPlace && latin1(e.birthPlace).slice(0, 30),
    Strasse: latin1([street, number].filter(Boolean).join(' ')).slice(0, 30), PLZ: e.zip, Ort: e.city && latin1(e.city).slice(0, 30), Landkennzeichen_Adresse: nationality(e.country), Geschlecht: e.sex, Taetigkeitsschluessel: e.activityKey,
  }
}
/** `withdrawn`: takes back what was reported under this key (90xx). */
export const personRecord = (p: FundPerson, key: FundKey, time: { from: IsoDate | null; to: IsoDate | null }, sender: SvSender, withdrawn = false): XmlFields => ({
  ANMEL: { '@id': p.id, '@version': fundVersion, Arbeitnehmernummer: p.fundNumber, Personalnummer: String(p.number), Meldeschluessel: withdrawn ? `9${key.slice(1)}` : key, Meldezeitraum_Beginn: time.from, Meldezeitraum_Ende: time.to, ...fundPersonal(p.record), Abrechner_Kontakt: contactOf(sender) },
})
export const personGaps = (e: EmployeeRecord): string[] =>
  [!fundGroup(e) && (e.kind === 'trainee' ? 'Art der Ausbildung' : 'Gewerblich oder angestellt'), !e.birthDate && 'Geburtsdatum', !(e.street && e.zip && e.city) && 'Anschrift', !/^\d{9}$/.test(e.activityKey ?? '') && 'Tätigkeitsschlüssel'].filter((g) => typeof g === 'string')

/** Kind of the monthly report (Anlage 3). The end of a training says how it came about. */
export type FundMonthKind = '01' | '22' | '50' | '51' | '52'
export interface FundMonthSource extends FundPerson {
  month: string
  kind: FundMonthKind
  data: FundMonth
  /** Trainees: days of leave of the whole year, reported with the end. */
  yearDays: number
  /** Reports of this month before; each takes the place of the one before. */
  correction: number
}
/** Days of leave and holiday pay a report names. */
function leaveOf(m: Pick<FundMonthSource, 'kind' | 'data' | 'yearDays'>): { days: number; pay: Cents } {
  if (m.kind === '01') return m.data.vacation
  if (m.kind === '22') return { days: m.data.settled?.days ?? 0, pay: m.data.settled?.paid ?? 0 }
  return { days: m.kind === '50' ? 0 : m.yearDays, pay: 0 }
}
/** What a month says, in the order of the record. */
export function monthRecord(m: FundMonthSource, sender: SvSender): XmlFields {
  const { data: d, record: e } = m
  const worker = m.kind === '01'
  // Leave paid out goes beside the month and names nothing but itself.
  const extra = m.kind === '22'
  const leave = leaveOf(m)
  const lost = (kind: keyof FundMonth['lost']) => minimumPay({ severe: d.severe, rate: d.rate, lost: { sick: 0, short: 0, season: 0, [kind]: d.lost[kind] } }, d.fund)
  const part = (hour: string, pay: string, kind: keyof FundMonth['lost']): XmlFields => (worker && d.lost[kind] ? { [hour]: hours(d.lost[kind]), [pay]: euros(lost(kind)) } : {})
  return { URMEL: {
    '@id': m.id, '@version': fundVersion, Korrekturnummer: m.correction, Arbeitnehmernummer: m.fundNumber, Personalnummer: String(m.number), Waehrung: 'EUR', Meldeart: m.kind, Abrechnungsmonat: m.month.slice(5), Abrechnungsjahr: m.month.slice(0, 4),
    Beschaeftigungstage: worker ? d.days : 0, Bruttolohn: euros(extra ? 0 : d.gross), Urlaubstage_Gewaehrt: leave.days, Urlaubsverguetung_Gewaehrt: euros(leave.pay), Stunden_Gezahlt: hours(extra ? 0 : d.hours), Bruttostundenlohn: euros(worker ? d.rate : 0),
    ...names(e), Meldezeitraum_Beginn: e.start.startsWith(m.month) ? e.start : null, Meldezeitraum_Ende: e.end?.startsWith(m.month) ? e.end : null,
    ...part('Ausfallstunden_Krank', 'MUV_Krank', 'sick'), ...part('Ausfallstunden_SKUG', 'MUV_SKUG', 'season'), ...part('Ausfallstunden_KUG', 'MUV_KUG', 'short'), Abrechner_Kontakt: contactOf(sender),
  } }
}
/** What keeps the fund from taking a month. */
export function monthGaps(m: Pick<FundMonthSource, 'month' | 'kind' | 'data' | 'yearDays'>): string[] {
  const winter = ['12', '01', '02', '03'].includes(m.month.slice(5))
  const days = leaveOf(m).days
  return [
    !Number.isInteger(days) && 'Ganze Urlaubstage, halbe nimmt die Kasse nicht an',
    m.kind === '01' && winter && m.data.lost.short > 0 && 'Kurzarbeit im Winter als Saison-Kurzarbeit (Lohnart 6001)', m.kind === '01' && !winter && m.data.lost.season > 0 && 'Kurzarbeit von April bis November ohne Saison (Lohnart 6000)',
  ].filter((g) => typeof g === 'string')
}

/** Rest of leave that goes with the person into the next year (Grundsätze 4.2.4). */
export const restRecord = (p: FundPerson, r: { from: IsoDate; days: number; pay: Cents; correction: number }, sender: SvSender): XmlFields => ({
  RAMEL: { '@id': p.id, '@version': fundVersion, Korrekturnummer: r.correction, Arbeitnehmernummer: p.fundNumber, Personalnummer: String(p.number), Waehrung: 'EUR', Meldezeitraum_Beginn: r.from, Restanspruchstage: r.days, Restanspruchsbetrag: euros(r.pay), ...names(p.record), Abrechner_Kontakt: contactOf(sender) },
})

/** The group around the records of one firm. The number of the program with the fund comes in when the file goes out. */
export const fundFrame = (x: SvFrame, o: { id: string; account: string; name: string; client: number }): XmlFields =>
  ({ '@id': o.id, '@empfaenger': ulakFiles, '@absender': accountOf(o.account), '@bkn': accountOf(o.account), '@bbnr': x.company, '@erstellungsdatum': x.created.slice(0, 10), '@firmenname': latin1(o.name).slice(0, 22), '@mandant': String(o.client).slice(0, 10), '@version': fundVersion })

/** Parental leave, Sofortmeldungen and the yearly notice for the accident insurance stay with their offices (§ 110 Abs. 5 with § 28a Abs. 1, 2 and 9 SGB IV). */
const others = new Set<NoticeReason>(['17', '20', '37', '92'])
export const fundWants = (reason: NoticeReason): boolean => !others.has(reason)
/** Copy of a DEÜV notice with both numbers of the fund (DBGE). */
export function fundNotice(x: SvFrame, n: NoticeSource, fund: { account: string; number: string }): DataRecord {
  const { name, values } = noticeRecord(x, n)
  return { name, values: { ...values, epnr: ulak, DBGE: [{ 'gem-ein': 1, bkn: accountOf(fund.account), annr: fund.number }] } }
}
