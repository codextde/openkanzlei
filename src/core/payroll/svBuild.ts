import data from '../../data/lohn/sv-verzeichnisse.json' with { type: 'json' }
import { splitStreet } from '../bank/sepa.ts'
import { addDays, endOfMonth, type IsoDate, weekday } from '../dates.ts'
import type { Cents } from '../money.ts'
import type { NoticeDraft } from './deuev.ts'
import { statementParts, voluntaryParts } from './eubpRules.ts'
import { type EmployeeRecord, weekHours } from './record.ts'
import type { DataRecord, FieldValues } from './recordFormat.ts'
import { recordVersions, stamp } from './svRecords.ts'
import { nationality } from './survey.ts'

/** Records for the social security bodies from the data of the payroll; the rules they are checked with are in svRules.ts. */
export const accidentOffices: Record<string, string> = data.accidentOffices
export const countryMark = (iso: string): string | undefined => (data.countries as Record<string, string>)[iso]
export const pensionReceiver = '66667777'

/** Who writes the record and about which firm. */
export interface SvFrame {
  /** Betriebsnummer of the sender: the tax firm or the client. */
  sender: string
  company: string
  /** Moment of creation, ISO. */
  created: string
}
export const head = (x: SvFrame, record: string, receiver: string): FieldValues => ({ absn: x.sender, epnr: receiver, vernr: recordVersions[record], ed: stamp(x.created) })
export const office = (x: SvFrame) => (x.sender === x.company ? null : x.sender)
export const sexOf = (e: EmployeeRecord) => ({ m: 'M', w: 'W', d: 'D', x: 'X' })[e.sex]

/** Small words before a name, like "von der", have a field of their own. */
export function splitName(name: string): { name: string; prefix: string } {
  const [, prefix = '', rest = name] = /^((?:[a-zà-ÿ]+['’]?\s+)+)(\S.*)$/.exec(name.trim()) ?? []
  return { name: rest, prefix: prefix.trim() }
}
export function nameBlock(e: EmployeeRecord): FieldValues {
  const { name, prefix } = splitName(e.lastName)
  return { fmna: name, vona: e.firstName, vosa: prefix, titel: e.title }
}
export function birthBlock(e: EmployeeRecord): FieldValues {
  const own = e.birthName && e.birthName !== e.lastName ? splitName(e.birthName) : null
  return { gbna: own?.name, gbvosa: own?.prefix, gbdt: e.birthDate, ge: sexOf(e), gbot: e.birthPlace, gbld: e.birthCountry && nationality(e.birthCountry) }
}
export function homeBlock(e: EmployeeRecord): FieldValues {
  const { street, number } = splitStreet(e.street ?? '')
  return { ldkz: e.country === 'DE' ? '' : countryMark(e.country), plz: e.zip, ort: e.city, str: street, nr: number }
}

export interface AccidentSettings {
  /** Betriebsnummer of the accident insurer, and the number of the firm there (fifteen digits). */
  office: string
  firm: string
}
export interface NoticeSource {
  record: EmployeeRecord
  number: number
  draft: NoticeDraft
  id: string
  /** Id of the notice this one withdraws. */
  cancels: string | null
  /** Tax number of the client in thirteen digits. */
  taxNumber: string | null
  accident: AccidentSettings
}
const starts = ['10', '11', '12', '13']
/** One notice after the DEÜV; parental leave has a record of its own. */
export function noticeRecord(x: SvFrame, n: NoticeSource): DataRecord {
  const { record: e, draft: d } = n
  const gd = d.reason
  const flag = n.cancels ? 'J' : 'N'
  const known = Boolean(e.svNumber)
  const yearly = gd === '92'
  const person = yearly ? {} : { DBNA: [nameBlock(e)], ...(known ? {} : { DBGB: [birthBlock(e)] }) }
  const common = { vf: 'DEUEV', 'ds-id': n.id, dsid_ur: n.cancels, bbnrvu: x.company, 'az-vu': String(n.number), bbnras: office(x), vsnr: e.svNumber }
  if (gd === '17' || gd === '37') {
    return { name: 'DSFZ', values: { ...head(x, 'DSFZ', d.insurer ?? ''), ...common, kennzst: flag, gd, be: gd === '37' ? d.leaveFrom : d.start, ee: gd === '37' ? d.start : null, ...person, DBAN: [homeBlock(e)] } }
  }
  const instant = gd === '20'
  const start = starts.includes(gd)
  const insurer = instant ? pensionReceiver : (d.insurer ?? '')
  const mini = d.personGroup === '109' && !instant && !yearly
  const hired = gd === '10' || gd === '40'
  const values: FieldValues = {
    ...head(x, 'DSME', insurer), ...common, bbnrkk: insurer, persgr: yearly ? '000' : d.personGroup, gd, sasc: yearly || (instant && known) ? null : nationality(e.nationality),
    mmsv: 'N', mmvr: 'N', mmrg: 'N', mmueb: '1', kennzsta: hired ? (e.family ? '1' : e.kind === 'director' || e.kind === 'owner' ? '2' : '') : '', absnrv: x.sender, habbnr: x.company,
    kennzkv: hired && d.personGroup === '110' ? (e.insurer ? 1 : 2) : 0, ...person,
    ...(yearly || (known && !start && gd !== '40') ? {} : { DBAN: [homeBlock(e)] }),
  }
  if (instant) return { name: 'DSME', values: { ...values, DBSO: [{ kennzstso: flag, zrbgso: d.start }] } }
  values.DBME = [{
    kennzst: flag, kennzmidi: start ? '' : yearly ? '0' : String(d.midijob), zrbg: d.start, zren: start ? null : d.end, ...(d.pay && !yearly ? { wg: 'E', eg: d.pay } : {}),
    bygr: yearly ? '0000' : d.contributionGroup, ttsc: yearly ? '' : e.activityKey, kennzsan: hired && /[123]/.test(d.contributionGroup[0]!) ? (e.seasonal ? 'J' : 'N') : '', ...(d.pensionPay ? { egrb: d.pensionPay } : {}),
  }]
  if (e.sea && !yearly) values.DBKS = [{ kennzks: 'S', bgr: Number(e.sea.job), va: Number(e.sea.insurance), fgr: Number(e.sea.ship), pat: Number(e.sea.licence) || null, aqrvb: 'N' }]
  if (yearly) values.DBUV = [{ list: [accidentValues(n.accident, e, d.pay ?? 0)] }]
  if (mini) values.DBST = [{ 'steuer-art': e.taxMode === 'flat2' ? 1 : 0, 'st-ag': n.taxNumber, 'idnr-an': e.taxIdNumber }]
  return { name: 'DSME', values }
}
/** Asks the pension insurance for the insurance number of somebody who cannot show it (§ 28a Abs. 3a SGB IV). */
export const numberQuery = (x: SvFrame, e: EmployeeRecord, number: number, id: string): DataRecord =>
  ({ name: 'DSVV', values: { vf: 'DEUEV', ...head(x, 'DSVV', pensionReceiver), kennzrm: 0, bbnrvu: x.company, 'az-vu': String(number), 'ds-id': id, mmueb: '1', DBNA: [nameBlock(e)], DBGB: [birthBlock(e)], DBAN: [homeBlock(e)] } })
/** Carriers that do not charge by the pay get no pay (reason A08 and A09). */
function accidentValues(a: AccidentSettings, e: EmployeeRecord, pay: number): FieldValues {
  const special = data.accidentFarm.includes(a.office) ? 'A08' : data.accidentByHead.includes(a.office) ? 'A09' : null
  if (special) return { uvgd: special, bbnruv: a.office, unrs: a.firm }
  return { uvgd: pay ? '' : 'B09', bbnruv: a.office, unrs: a.firm, bbnrgt: a.office, gtst: e.hazardClass, uveg: pay }
}

export interface Firm {
  name: string
  street: string | null
  zip: string | null
  city: string | null
}
const firmLines = (f: Firm) => ({ name1: f.name.slice(0, 30), name2: f.name.slice(30, 60), str: f.street, plz: f.zip, ort: f.city })
/** Amounts of a contribution statement by the groups of reports.ts. */
export const statementField: Record<string, keyof typeof statementParts | keyof typeof voluntaryParts> = { '1000': 'kvbeitr1', '3000': 'kvbeitr3', '0001': 'pvbeitr', '0100': 'rvbeitr1', ZBP: 'zbp', '0010': 'avbeitr1', '0300': 'rvbeitr3', '0050': 'insgu', '0020': 'avbeitr2', U1: 'u1', U2: 'u2', '6000': 'kvbeitr6', '0500': 'rvbeitr5', St: 'beitr', '9000': 'kvbeitrf', PVF: 'pvbeitrf', ZBF: 'zbf' }
export function statementSums(groups: { code: string; amount: Cents }[]) {
  const amounts: Record<string, Cents> = Object.fromEntries(groups.map((g) => [statementField[g.code]!, g.amount]))
  const sum = (fields: object) => Object.keys(fields).reduce((n, k) => n + (amounts[k] ?? 0), 0)
  return { amounts, zws: sum(statementParts), sum: sum(statementParts) + sum(voluntaryParts) }
}
export interface StatementSource {
  id: string
  insurer: string
  month: string
  groups: { code: string; amount: Cents }[]
  /** Contribution rates in hundredths of a percent, with the additional rate. */
  rates: { general: number; reduced: number }
  taxNumber: string | null
  firm: Firm
}
/** Beitragsnachweis; `payer`: of a payer of company pensions under its Zahlstellennummer. */
export function statementRecord(x: SvFrame, s: StatementSource, payer: string | null): DataRecord {
  const { amounts, zws, sum } = statementSums(s.groups)
  const period = { keart: 0, zrbeg: `${s.month}-01`, zrend: endOfMonth(`${s.month}-01`) }
  const rest = { 'ds-id': s.id, ...firmLines(s.firm), beitrsa: s.rates.general, lfdnr: 1, wg: 'E' }
  if (payer) return { name: 'BW03', values: { vf: 'BWBNV', ...head(x, 'BW03', s.insurer), bbnrza: payer, ...period, ...amounts, zws, sum, ...rest } }
  return { name: 'BW02', values: { vf: 'BWNAC', ...head(x, 'BW02', s.insurer), keinsbn: 0, habbnr: x.company, ...period, ...amounts, zws, sum, ...rest, beitrsh: s.rates.reduced, kennzuml: 0, ...(amounts.beitr ? { 'st-nr': s.taxNumber } : {}) } }
}

/** What the payroll cannot know about a refund claim. */
export interface ClaimNote {
  workedFirstDay: boolean
  cause: 'illness' | 'thirdParty' | 'workAccident'
  ban: 'doctor' | 'general' | 'partDoctor' | 'partGeneral'
}
export const newClaimNote: ClaimNote = { workedFirstDay: false, cause: 'illness', ban: 'doctor' }
export interface ClaimSource {
  id: string
  record: EmployeeRecord
  number: number
  insurer: string
  kind: 'sick' | 'ban' | 'maternity'
  from: IsoDate
  to: IsoDate
  /** Working days the refund stands for. */
  days: number
  pay: Cents
  /** The employer's contributions that are refunded with it. */
  shares: Cents
  percent: number
  refund: Cents
  /** Regular gross pay of a full month. */
  monthly: Cents
  birth: IsoDate | null
  protection: { from: IsoDate; to: IsoDate; gross: Cents; net: Cents; daily: Cents } | null
  note: ClaimNote
  bank: { iban: string; bic: string; holder: string } | null
  contact: { sex: 'M' | 'W'; name: string; phone: string; email: string }
  firm: Firm
}
const hundredths = (n: number) => Math.round(n * 100)
const workdayBefore = (day: IsoDate, week: number[]): IsoDate => {
  let d = addDays(day, -1)
  for (let n = 0; n < 7 && !week[weekday(d) - 1]; n++) d = addDays(d, -1)
  return d
}
/** Refund claim after the AAG. A day that was still worked is not refunded (Verfahrensbeschreibung AAG 5.2.13). */
export function claimRecord(x: SvFrame, c: ClaimSource): DataRecord {
  const { record: e } = c
  const cut = c.kind === 'sick' && c.note.workedFirstDay && c.days > 1
  const share = (n: Cents) => (cut ? Math.round((n * (c.days - 1)) / c.days) : n)
  const from = cut ? addDays(c.from, 1) : c.from
  const hourly = e.payKind === 'hourly'
  const hours = weekHours(e)
  const daily = Math.max(...e.week)
  const days = cut ? c.days - 1 : c.days
  const period = { kennzv: 0, 'ezeit-vom': from, 'ezeit-bis': c.to }
  const paid = { fbrutau: share(c.pay), ...(c.shares ? { fagant: share(c.shares), svae: share(c.pay) } : {}), esatz: hundredths(c.percent), 'eb-u': share(c.refund) }
  const block: FieldValues = c.kind === 'sick'
    ? { DBAU: [{ ...period, eg: hourly ? e.salary : c.monthly, arteg: hourly ? 1 : 2, abtg: c.note.cause === 'thirdParty' ? 'J' : 'N', ausfallz: hundredths(hourly ? days * daily : days), artausfallz: hourly ? 3 : 2, ...(hourly ? { azwoech: hundredths(hours), aztgl: hundredths(daily) } : {}), ...paid, urau: { illness: 0, thirdParty: 1, workAccident: 2 }[c.note.cause], autg: c.note.workedFirstDay ? 'J' : 'N', lat: cut ? c.from : workdayBefore(c.from, e.week) }] }
    : c.kind === 'ban'
      ? { DBBT: [{ ...period, ...paid, artbv: ['doctor', 'general', 'partDoctor', 'partGeneral'].indexOf(c.note.ban), muten: c.birth }] }
      : { DBZU: [{ ...period, 'sfrist-vom': c.protection?.from, 'sfrist-bis': c.protection?.to, brutmon: c.protection?.gross ?? 0, nettg: c.protection?.daily ?? 0, netmon: c.protection?.net ?? 0, zumug: c.refund, muten: c.birth }] }
  const { street, number } = splitStreet(c.firm.street ?? '')
  const purpose = `Erstattung AAG ${from.slice(5, 7)}/${from.slice(0, 4)}`
  return { name: 'DSER', values: {
    vf: 'AAGER', ...head(x, 'DSER', c.insurer), vsnr: e.svNumber, gebda: e.birthDate, bbnrvu: x.company, 'az-vu': String(c.number), ...(e.privateHealth && !['109', '110'].includes(e.personGroup) ? {} : { bbnrkk: c.insurer }), bbnras: office(x),
    gd: { sick: '01', ban: '02', maternity: '03' }[c.kind], 'besch-seit': e.start, 'art-vers': ['109', '110'].includes(e.personGroup) ? 3 : e.privateHealth ? 1 : 0, ge: sexOf(e), apro: 1, 'ds-id': c.id, ...block,
    DBBV: [c.bank ? { übver: 0, iban: c.bank.iban.replace(/\s/g, ''), bic: c.bank.bic, 'kto-inh': c.bank.holder, 'verw-zweck': purpose } : { übver: 2 }],
    DBNA: [nameBlock(e)],
    DBAA: [{ 'anr-aa': c.contact.sex, 'name-aa': c.contact.name, 'tel-aa': c.contact.phone, 'email-aa': c.contact.email, nabe1: c.firm.name.slice(0, 30), nabe2: c.firm.name.slice(30, 60), plzb: c.firm.zip, ortb: c.firm.city, strb: street, nrb: number }],
  } }
}

export interface BenefitSource {
  /** UUID. */
  id: string
  record: EmployeeRecord
  number: number
  reason: string
  /** Blocks from requestSheets.ts. */
  blocks: FieldValues
  receiver: string
  insurer: string | null
  contact: { name: string; phone: string; email: string }
  firm: Firm
}
/** Certificate for sick pay, Übergangsgeld and the like (EEL). */
export function benefitRecord(x: SvFrame, b: BenefitSource): DataRecord {
  const { street, number } = splitStreet(b.firm.street ?? '')
  return { name: 'DSLW', values: {
    verfahren: 'LEIST', absendernummer: x.sender, empfaengernummer: b.receiver, 'versions-nr': recordVersions.DSLW, 'datum-erstellung': stamp(x.created), vsnr: b.record.svNumber, geburtsdat: b.record.birthDate, 'bbnr-vu': x.company, 'datensatz-id': b.id,
    'bbnr-kk': b.insurer, 'bbnr-abrechnungsstelle': office(x), abgabegrund: b.reason, abrechnungsprogramm: 1, ...b.blocks, DBNA: [nameBlock(b.record)], ...(b.record.svNumber ? {} : { DBAN: [homeBlock(b.record)] }),
    DBAP: [{ 'name-ap': b.contact.name, 'tel-ap': b.contact.phone, 'email-ap': b.contact.email, name1: b.firm.name.slice(0, 30), name2: b.firm.name.slice(30, 60), plz: b.firm.zip, ort: b.firm.city, str: street, nr: number }],
    DBID: [{ 'aktenzeichen-verursacher': String(b.number) }],
  } }
}
