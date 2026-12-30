import { splitStreet } from '../bank/sepa.ts'
import { addDays, type IsoDate } from '../dates.ts'
import type { Mandate } from './employerAccount.ts'
import type { PostAddress } from './firmNotice.ts'
import type { PensionNotice } from './pensionNotices.ts'
import { type EmployeeRecord } from './record.ts'
import { type DataRecord, type FieldValues, readFields } from './recordFormat.ts'
import { countryMark, type Firm, head, homeBlock, nameBlock, office, sexOf, type SvFrame } from './svBuild.ts'
import { layoutOf, nameLines, stamp, svLine, type SvSender } from './svRecords.ts'

/** Records of a payer of pensions to the health insurers (§ 202 SGB V), DSVZ 5.03 and DSZK of 18 August 2026. */
export interface PensionSource {
  id: string
  record: EmployeeRecord
  notice: PensionNotice
  /** Number of the payer (Zahlstellennummer). */
  payer: string
  /** File number the insurer gave the pension. */
  answerRef: string | null
  cancels: boolean
}
export function pensionRecord(x: SvFrame, s: PensionSource): DataRecord {
  const { record: e, notice: n } = s
  const capital = n.capital ? { kapausbg: n.capital.paid, kapzrbg: n.capital.from, kapzren: n.capital.to, kapbetr: n.capital.amount } : {}
  return { name: 'DSVZ', values: {
    vf: 'ZAHLS', ...head(x, 'DSVZ', n.insurer), bbnrvu: s.payer, azvu: n.ref, bbnrkk: n.insurer, azkk: s.answerRef, bbnras: office(x), gd: '01', 'datensatz-id': s.id, vsnr: e.svNumber, mmkz: 'N',
    // 5: a pension from the firm (§ 229 Abs. 1 Satz 1 Nr. 5 SGB V), 1 without, 2 with a part from own contributions or Riester savings. 0: a pension by law, an orphan's with the number of the law.
    DBZK: [{ kennzst: s.cancels ? 'J' : 'N', gd: n.reason, kennzbeih: { yes: 'J', no: 'N', unknown: 'U' }[n.aid], vbbg: n.start, vben: n.reason === '3' ? n.day : null, vbaen: n.reason === '2' ? n.day : null, vbbetr: n.amount ?? 0, ...capital, ...(n.byLaw ? { 'art-vb': 0, antaus: 0, waisenle: n.orphan ?? 0 } : { 'art-vb': 5, antaus: n.ownPart ? 2 : 1, waisenle: 0 }) }],
    DBNA: [nameBlock(e)], DBGA: [{ gbdt: e.birthDate, ge: sexOf(e) }], DBAN: [homeBlock(e)],
  } }
}

/** Since 2027 the first notice to an insurer opens the payer's account there (§ 202 Abs. 1b SGB V). */
export const accountSince = '2027-01-01'
export interface AccountSource {
  id: string
  insurer: string
  payer: string
  firm: Firm
  sender: SvSender
  /** Another address for letters, and the account the insurer may debit. */
  post?: PostAddress | null
  mandate?: Mandate | null
  /** A change instead of the first notice: the day it holds from, and what the account says so far. */
  change?: { from: IsoDate | null; before: FieldValues }
}
export const blockOf = (v: FieldValues, name: string) => (v[name] as FieldValues[] | undefined)?.[0]
/** The latest day on which one of the parts has changed. */
export function lastChange(sent: FieldValues[], parts: readonly string[]): IsoDate | null {
  const day = sent.flatMap((v) => parts.map((p) => String(blockOf(v, p)?.dtga ?? ''))).filter((d) => /^[1-9]\d{7}$/.test(d)).sort().at(-1)
  return day ? `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}` : null
}
/** A change needs a day of its own, later than the one before. */
export const changeDay = (chosen: IsoDate | null, last: IsoDate | null): IsoDate | null => (chosen && (!last || chosen > last) ? chosen : null)
/** The record as it reads back from its line. */
export const sentForm = (r: DataRecord): FieldValues => readFields(layoutOf(r.name)!, svLine(r), () => {}).values
export const differs = (now: FieldValues | undefined, before: FieldValues | undefined) => JSON.stringify({ ...now, dtga: '' }) !== JSON.stringify({ ...before, dtga: '' })
const accountParts = ['DBGD', 'DBKO', 'DBDL', 'DBSL'] as const
type AccountPart = (typeof accountParts)[number]
/** The parts of the account that have to be changed. */
export function accountChanges(record: DataRecord, before: FieldValues): AccountPart[] {
  const now = sentForm(record)
  return accountParts.filter((b) => differs(blockOf(now, b), blockOf(before, b)))
}
/** What the account says after all that went out: the last word on each part, without those that were deleted or revoked. */
export const accountSoFar = (sent: FieldValues[]): FieldValues => Object.fromEntries(accountParts.map((p) => {
  const last = sent.map((v) => blockOf(v, p)).findLast(Boolean)
  return [p, last && last.kennzl !== 'J' && last.kennzw !== 'J' ? [last] : []]
}))
export const nameFields = (name: string) => { const [name1, name2, name3] = nameLines(name); return { name1, name2, name3 } }
/** The firm and the tax firm as an account with an insurer names them. */
export function accountBlocks(x: SvFrame, firm: Firm, sender: SvSender): Record<'DBGD' | 'DBDL', FieldValues[]> {
  const { street, number } = splitStreet(firm.street ?? '')
  const { contact } = sender
  const person = { 'name-ap': contact.name, 'tel-ap': contact.phone, 'email-ap': contact.email }
  const helped = office(x) !== null
  return {
    // A contact of the firm is only asked for where no tax firm stands in between.
    DBGD: [{ ...(helped ? {} : person), ...nameFields(firm.name), plz: firm.zip, ort: firm.city, str: street, nr: number }],
    DBDL: helped ? [{ ...person, ...nameFields(sender.name), plz: sender.zip, ort: sender.city, str: sender.street, nr: sender.houseNumber, kennzl: 'N' }] : [],
  }
}
/** Another address for letters (DBKO). */
export function postBlock(p: PostAddress): FieldValues {
  const { street, number } = splitStreet(p.street)
  return { ...nameFields(p.name), plz: p.zip, ort: p.city, str: street, hnr: number, postfach: p.box, ldkz: p.country && p.country !== 'DE' ? countryMark(p.country) : '', kennzl: 'N' }
}
/** The insurer may debit what is due (DBSL). */
export function mandateBlock(m: Mandate, firm: Firm): FieldValues {
  const { street, number } = splitStreet(firm.street ?? '')
  return { dtga: m.from, glid: m.creditor, ktih: firm.name.slice(0, 30), str: street, nr: number, plz: firm.zip, ort: firm.city, iban: m.iban, kennzw: 'N' }
}
const gone: Record<AccountPart, FieldValues> = { DBGD: {}, DBKO: { kennzl: 'J' }, DBDL: { kennzl: 'J' }, DBSL: { kennzw: 'J' } }
export function accountRecord(x: SvFrame, s: AccountSource): DataRecord {
  const parts: Record<AccountPart, FieldValues[]> = { ...accountBlocks(x, s.firm, s.sender), DBKO: s.post ? [postBlock(s.post)] : [], DBSL: s.mandate ? [mandateBlock(s.mandate, s.firm)] : [] }
  const whole: DataRecord = { name: 'DSZK', values: { vf: 'ZAHLS', kennzst: 'N', ...head(x, 'DSZK', s.insurer), 'ds-id': s.id, bbnrvu: s.payer, bbnras: office(x), gd: '01', ...parts } }
  if (!s.change) return whole
  // Only what is new goes out, each part with the day it holds from. That day may not have passed (Grundsätze, 9); the mandate has one of its own and needs six days to end.
  const { from, before } = s.change
  const today = x.created.slice(0, 10)
  const day = from && from < today ? today : from
  const changed = accountChanges(whole, before)
  const part = (p: AccountPart): FieldValues[] => {
    if (!changed.includes(p)) return []
    const mine = parts[p][0]
    const dtga = p !== 'DBSL' ? day : mine ? s.mandate!.from : addDays(today, 6)
    return [mine ? { ...mine, dtga } : { ...blockOf(before, p), dtga, ...gone[p] }]
  }
  return { name: 'DSZK', values: { ...whole.values, gd: '02', ...Object.fromEntries(accountParts.map((p) => [p, part(p)])) } }
}
/** Takes a record about the account back. Nothing closes an account: the description knows a first notice and a change only. */
export const accountWithdrawal = (x: SvFrame, id: string, sent: FieldValues): DataRecord => ({ name: 'DSZK', values: { ...sent, ed: stamp(x.created), 'ds-id': id, dsid_ur: sent['ds-id'], kennzst: 'J' } })
