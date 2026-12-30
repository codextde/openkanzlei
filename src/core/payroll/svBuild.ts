import data from '../../data/lohn/sv-verzeichnisse.json' with { type: 'json' }
import { splitStreet } from '../bank/sepa.ts'
import { endOfMonth, type IsoDate } from '../dates.ts'
import type { Cents } from '../money.ts'
import type { Claim, ClaimNote } from './aag.ts'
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
/** Betriebsnummer of the place of work; the contributions are shown under that of the firm. */
export const siteOf = (x: SvFrame, e: Pick<EmployeeRecord, 'site'>): string => e.site ?? x.company
export const office = (x: SvFrame) => (x.sender === x.company ? null : x.sender)
export const sexOf = (e: EmployeeRecord) => ({ m: 'M', w: 'W', d: 'D', x: 'X' })[e.sex]

/** Small words before a name, like "von der", have a field of their own. */
export function splitName(name: string): { name: string; prefix: string } {
  const [, prefix = '', rest = name] = /^((?:[a-zà-ÿ]+['’]?\s+)+)(\S.*)$/.exec(name.trim()) ?? []
  return { name: rest, prefix: prefix.trim() }
}
export function nameBlock(e: EmployeeRecord): FieldValues {
  const { name, prefix } = splitName(e.lastName)
  return { fmna: name, vona: e.firstName, vosa: prefix, nazu: e.nameAddition ?? null, titel: e.title }
}
export function birthBlock(e: EmployeeRecord): FieldValues {
  const own = e.birthName && e.birthName !== e.lastName ? splitName(e.birthName) : null
  return { gbna: own?.name, gbvosa: own?.prefix, gbnazu: own && (e.birthNameAddition ?? null), gbdt: e.birthDate, ge: sexOf(e), gbot: e.birthPlace, gbld: e.birthCountry && nationality(e.birthCountry) }
}
export function homeBlock(e: EmployeeRecord): FieldValues {
  const { street, number } = splitStreet(e.street ?? '')
  return { ldkz: e.country === 'DE' ? '' : countryMark(e.country), plz: e.zip, ort: e.city, str: street, nr: number, adrzu: e.addressExtra ?? null }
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
/** Statuskennzeichen: the pension insurance then checks whether the person is insured (§ 7a Abs. 1 Satz 2 SGB IV). */
export const statusMark = (e: Pick<EmployeeRecord, 'family' | 'kind' | 'shareholder'>): '1' | '2' | '' => (e.family ? '1' : e.kind === 'owner' || (e.kind === 'director' && e.shareholder) ? '2' : '')
const starts = ['10', '11', '12', '13']
/** One notice after the DEÜV; parental leave has a record of its own. */
export function noticeRecord(x: SvFrame, n: NoticeSource): DataRecord {
  const { record: e, draft: d } = n
  const gd = d.reason
  const flag = n.cancels ? 'J' : 'N'
  const known = Boolean(e.svNumber)
  const yearly = gd === '92'
  const person = yearly ? {} : { DBNA: [nameBlock(e)], ...(known ? {} : { DBGB: [birthBlock(e)] }) }
  const common = { vf: 'DEUEV', 'ds-id': n.id, dsid_ur: n.cancels, bbnrvu: siteOf(x, e), 'az-vu': String(n.number), bbnras: office(x), vsnr: e.svNumber }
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
    mmsv: 'N', mmvr: 'N', mmrg: 'N', mmueb: '1', kennzsta: hired ? (statusMark(e)) : '', absnrv: x.sender, habbnr: x.company,
    kennzkv: hired && d.personGroup === '110' ? ((e.healthCover ? e.healthCover === 'statutory' : e.insurer) ? 1 : 2) : 0, ...person,
    ...(yearly || (known && !start && gd !== '40' && !d.address) ? {} : { DBAN: [homeBlock(e)] }),
  }
  if (instant) return { name: 'DSME', values: { ...values, DBSO: [{ kennzstso: flag, zrbgso: d.start }] } }
  if (d.month) return { name: 'DSME', values: { ...values, DBKV: [{ kennzst: flag, svtg: d.month.days, 'zrbg-kv': d.start, 'zren-kv': d.end, ezeg: d.month.once, bygr: d.contributionGroup, lfdkv: d.month.health, lfdrv: d.month.pension, lfdav: d.month.unemployment }] } }
  values.DBME = [{
    kennzst: flag, kennzmidi: start ? '' : yearly ? '0' : String(d.midijob), zrbg: d.start, zren: start ? null : d.end, ...(d.pay && !yearly ? { wg: 'E', eg: d.pay } : {}),
    bygr: yearly ? '0000' : d.contributionGroup, ttsc: yearly ? '' : e.activityKey, kennzsan: hired && /[123]/.test(d.contributionGroup[0]!) ? (e.seasonal ? 'J' : 'N') : '', ...(d.pensionPay ? { egrb: d.pensionPay } : {}),
  }]
  if (e.sea && !yearly) values.DBKS = [{ kennzks: 'S', bgr: Number(e.sea.job), va: Number(e.sea.insurance), fgr: Number(e.sea.ship), pat: Number(e.sea.licence) || null, aqrvb: 'N' }]
  if (yearly) values.DBUV = [{ list: accidentValues(n.accident, d.accident ?? [{ nr: e.hazardClass ?? '', pay: d.pay ?? 0 }]) }]
  if (mini) values.DBST = [{ 'steuer-art': e.taxMode === 'flat2' ? 1 : 0, 'st-ag': n.taxNumber, 'idnr-an': e.taxIdNumber }]
  return { name: 'DSME', values }
}
/** Asks the pension insurance for the insurance number of somebody who cannot show it (§ 28a Abs. 3a SGB IV). */
/** `asks`: Betriebsnummer of the firm, or the number of the payer for a recipient of a company pension. */
export const numberQuery = (x: SvFrame, e: EmployeeRecord, number: number, id: string, asks: string = x.company): DataRecord =>
  ({ name: 'DSVV', values: { vf: 'DEUEV', ...head(x, 'DSVV', pensionReceiver), kennzrm: 0, bbnrvu: asks, 'az-vu': String(number), 'ds-id': id, mmueb: '1', DBNA: [nameBlock(e)], DBGB: [birthBlock(e)], DBAN: [homeBlock(e)] } })
/** Carriers that do not charge by the pay get no pay (reason A08 and A09). */
function accidentValues(main: AccidentSettings, parts: NonNullable<NoticeDraft['accident']>): FieldValues[] {
  return parts.flatMap((p, n): FieldValues[] => {
    const [office, firm] = [p.office ?? main.office, p.firm ?? main.firm]
    const special = data.accidentFarm.includes(office) ? 'A08' : data.accidentByHead.includes(office) ? 'A09' : null
    if (special) return parts.findIndex((o) => (o.office ?? main.office) === office && (o.firm ?? main.firm) === firm) === n ? [{ uvgd: special, bbnruv: office, unrs: firm }] : []
    return [{ uvgd: p.pay ? '' : 'B09', bbnruv: office, unrs: firm, bbnrgt: office, gtst: p.nr, uveg: p.pay }]
  })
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
  /** Only for people released from work after an insolvency. */
  released?: boolean
}
/** Beitragsnachweis; `payer`: of a payer of company pensions under its Zahlstellennummer. */
export function statementRecord(x: SvFrame, s: StatementSource, payer: string | null): DataRecord {
  const { amounts, zws, sum } = statementSums(s.groups)
  const period = { keart: 0, zrbeg: `${s.month}-01`, zrend: endOfMonth(`${s.month}-01`) }
  const rest = { 'ds-id': s.id, ...firmLines(s.firm), beitrsa: s.rates.general, lfdnr: 1, wg: 'E' }
  if (payer) return { name: 'BW03', values: { vf: 'BWBNV', ...head(x, 'BW03', s.insurer), bbnrza: payer, ...period, ...amounts, zws, sum, ...rest } }
  return { name: 'BW02', values: { vf: 'BWNAC', ...head(x, 'BW02', s.insurer), keinsbn: s.released ? 1 : 0, habbnr: x.company, ...period, ...amounts, zws, sum, ...rest, beitrsh: s.rates.reduced, kennzuml: 0, ...(amounts.beitr ? { 'st-nr': s.taxNumber } : {}) } }
}

export interface ClaimSource {
  id: string
  record: EmployeeRecord
  number: number
  insurer: string
  claim: Claim
  /** Regular gross pay of a full month. */
  monthly: Cents
  birth: IsoDate | null
  protection: { from: IsoDate; to: IsoDate; gross: Cents; net: Cents; daily: Cents } | null
  note: ClaimNote
  refund: { way: 'transfer'; iban: string; bic: string; holder: string } | { way: 'offset'; month: string } | { way: 'credit' }
  contact: { sex: 'M' | 'W'; name: string; phone: string; email: string }
  firm: Firm
}
const hundredths = (n: number) => Math.round(n * 100)
/** Refund claim after the AAG. */
export function claimRecord(x: SvFrame, c: ClaimSource): DataRecord {
  const { record: e, claim } = c
  const hourly = e.payKind === 'hourly'
  const period = { kennzv: 0, 'ezeit-vom': claim.from, 'ezeit-bis': claim.to }
  const paid = { fbrutau: claim.pay, ...(claim.shares ? { fagant: claim.shares, svae: claim.charged } : {}), ...(claim.pension ? { ezb: claim.pension } : {}), esatz: hundredths(claim.percent), 'eb-u': claim.refund }
  const block: FieldValues = claim.type === 'sick'
    ? { DBAU: [{ ...period, eg: hourly ? e.salary : c.monthly, arteg: hourly ? 1 : 2, abtg: c.note.cause === 'thirdParty' ? 'J' : 'N', ausfallz: hundredths(claim.days), artausfallz: { calendar: 1, workdays: 2, hours: 3 }[claim.unit], ...(hourly ? { azwoech: hundredths(weekHours(e)), aztgl: hundredths(Math.max(...e.week)) } : {}), ...paid, urau: { illness: 0, thirdParty: 1, workAccident: 2 }[c.note.cause], autg: c.note.workedFirstDay && claim.lastWorked === claim.start ? 'J' : 'N', lat: claim.lastWorked }] }
    : claim.type === 'ban'
      ? { DBBT: [{ ...period, ...paid, artbv: ['doctor', 'general', 'partDoctor', 'partGeneral'].indexOf(c.note.ban), muten: c.birth }] }
      : { DBZU: [{ ...period, 'sfrist-vom': c.protection?.from, 'sfrist-bis': c.protection?.to, brutmon: c.protection?.gross ?? 0, nettg: c.protection?.daily ?? 0, netmon: c.protection?.net ?? 0, zumug: claim.refund, muten: c.birth }] }
  const { street, number } = splitStreet(c.firm.street ?? '')
  const mini = ['109', '110'].includes(e.personGroup)
  const { refund } = c
  return { name: 'DSER', values: {
    // The insurer of the person, also when the Minijob-Zentrale refunds (Verfahrensbeschreibung AAG 2.1.1); none for private insurance.
    vf: 'AAGER', ...head(x, 'DSER', c.insurer), vsnr: e.svNumber, gebda: e.birthDate, bbnrvu: siteOf(x, e), 'az-vu': String(c.number), bbnrkk: e.privateHealth ? null : mini ? e.insurer : c.insurer, bbnras: office(x),
    gd: { sick: '01', ban: '02', maternity: '03' }[claim.type], 'besch-seit': e.start, 'art-vers': mini ? 3 : e.privateHealth ? 1 : 0, ge: sexOf(e), apro: 1, 'ds-id': c.id, ...block,
    DBBV: [refund.way === 'transfer' ? { übver: 0, iban: refund.iban.replace(/\s/g, ''), bic: refund.bic, 'kto-inh': refund.holder, 'verw-zweck': `Erstattung AAG ${claim.from.slice(5, 7)}/${claim.from.slice(0, 4)}` } : refund.way === 'offset' ? { übver: 1, vermo: Number(refund.month.replace('-', '')) } : { übver: 2 }],
    DBNA: [nameBlock(e)],
    DBAA: [{ 'anr-aa': c.contact.sex, 'name-aa': c.contact.name, 'tel-aa': c.contact.phone, 'email-aa': c.contact.email, nabe1: c.firm.name.slice(0, 30), nabe2: c.firm.name.slice(30, 60), plzb: c.firm.zip, ortb: c.firm.city, strb: street, nrb: number }],
  } }
}
/** Withdraws a claim: what went out once more, marked, with the id of the first one and without a contact (Verfahrensbeschreibung AAG 2.1.4). */
export function claimCancellation(x: SvFrame, id: string, original: string, sent: FieldValues, receiver: string): DataRecord {
  const { DBAA: _, ...values } = sent
  const marked = (['DBAU', 'DBBT', 'DBZU'] as const).flatMap((b) => (Array.isArray(sent[b]) ? [[b, sent[b].map((v) => ({ ...v, kennzv: 1 }))]] : []))
  return { name: 'DSER', values: { ...values, ...head(x, 'DSER', receiver), 'ds-id': id, dsid_ur: original, ...Object.fromEntries(marked) } }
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
  /** Record of the insurer this one answers. */
  reference: string | null
  contact: { name: string; phone: string; email: string }
  firm: Firm
}
/** Certificate for sick pay, Übergangsgeld and the like (EEL). */
export function benefitRecord(x: SvFrame, b: BenefitSource): DataRecord {
  const { street, number } = splitStreet(b.firm.street ?? '')
  return { name: 'DSLW', values: {
    verfahren: 'LEIST', absendernummer: x.sender, empfaengernummer: b.receiver, 'versions-nr': recordVersions.DSLW, 'datum-erstellung': stamp(x.created), vsnr: b.record.svNumber, geburtsdat: b.record.birthDate, 'bbnr-vu': siteOf(x, b.record), 'datensatz-id': b.id,
    'bbnr-kk': b.insurer, 'bbnr-abrechnungsstelle': office(x), abgabegrund: b.reason, abrechnungsprogramm: 1, ...b.blocks, DBNA: [nameBlock(b.record)], ...(b.record.svNumber ? {} : { DBAN: [homeBlock(b.record)] }),
    DBAP: [{ 'name-ap': b.contact.name, 'tel-ap': b.contact.phone, 'email-ap': b.contact.email, name1: b.firm.name.slice(0, 30), name2: b.firm.name.slice(30, 60), plz: b.firm.zip, ort: b.firm.city, str: street, nr: number }],
    DBID: [{ 'aktenzeichen-verursacher': String(b.number), 'referenz-id': b.reference }],
  } }
}
/** Withdraws a certificate that is out: head and name of the first one and the block that points to it (reason 88, Verfahrensbeschreibung EEL 3.20). */
export function withdrawnBenefit(x: SvFrame, sent: FieldValues, id: string): DataRecord {
  const { verfahren, absendernummer, empfaengernummer, vsnr, geburtsdat, 'bbnr-vu': firm, 'bbnr-kk': insurer, 'bbnr-abrechnungsstelle': bureau } = sent
  const first = (block: string): FieldValues => (Array.isArray(sent[block]) ? (sent[block] as FieldValues[])[0] : undefined) ?? {}
  return { name: 'DSLW', values: {
    verfahren, absendernummer, empfaengernummer, 'versions-nr': recordVersions.DSLW, 'datum-erstellung': stamp(x.created), vsnr, geburtsdat, 'bbnr-vu': firm, 'datensatz-id': id, 'bbnr-kk': insurer, 'bbnr-abrechnungsstelle': bureau, rueckmeldung: 'N', abgabegrund: '88', abrechnungsprogramm: 1,
    DBSD: [{ 'datensatz-id-ursprungsmeldung': sent['datensatz-id'], vona: first('DBNA').vona, fmna: first('DBNA').fmna, 'aktenzeichen-verursacher': first('DBID')['aktenzeichen-verursacher'] || '9'.repeat(20) }],
  } }
}
