import { splitStreet } from '../bank/sepa.ts'
import type { PensionNotice } from './pensionNotices.ts'
import { type EmployeeRecord } from './record.ts'
import type { IsoDate } from '../dates.ts'
import { type DataRecord, type FieldValues, readFields } from './recordFormat.ts'
import { type Firm, head, homeBlock, nameBlock, office, sexOf, type SvFrame } from './svBuild.ts'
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
    // A pension from the firm (§ 229 Abs. 1 Satz 1 Nr. 5 SGB V): 1 without, 2 with a part from own contributions.
    DBZK: [{ kennzst: s.cancels ? 'J' : 'N', gd: n.reason, kennzbeih: { yes: 'J', no: 'N', unknown: 'U' }[n.aid], vbbg: n.start, vben: n.reason === '3' ? n.day : null, vbaen: n.reason === '2' ? n.day : null, vbbetr: n.amount ?? 0, ...capital, 'art-vb': 5, antaus: n.ownPart ? 2 : 1, waisenle: 0 }],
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
  /** A change instead of the first notice: the day it holds from, and what the account says so far. */
  change?: { from: IsoDate | null; before: FieldValues }
}
const blockOf = (v: FieldValues, name: string) => (v[name] as FieldValues[] | undefined)?.[0]
/** The record as it reads back from its line. */
export const sentForm = (r: DataRecord): FieldValues => readFields(layoutOf(r.name)!, svLine(r), () => {}).values
/** Whether the account has to be changed: other data of the payer or of the tax firm. */
const differs = (now: FieldValues | undefined, before: FieldValues | undefined) => JSON.stringify({ ...now, dtga: '' }) !== JSON.stringify({ ...before, dtga: '' })
export function accountDiffers(record: DataRecord, before: FieldValues): boolean {
  const now = sentForm(record)
  return ['DBGD', 'DBDL'].some((b) => differs(blockOf(now, b), blockOf(before, b)))
}
export function accountRecord(x: SvFrame, s: AccountSource): DataRecord {
  const lines = (name: string) => { const [name1, name2, name3] = nameLines(name); return { name1, name2, name3 } }
  const { street, number } = splitStreet(s.firm.street ?? '')
  const { contact } = s.sender
  const person = { 'name-ap': contact.name, 'tel-ap': contact.phone, 'email-ap': contact.email }
  const helped = office(x) !== null
  const whole: DataRecord = { name: 'DSZK', values: {
    vf: 'ZAHLS', kennzst: 'N', ...head(x, 'DSZK', s.insurer), 'ds-id': s.id, bbnrvu: s.payer, bbnras: office(x), gd: '01', mmko: 'N', mmsl: 'N',
    // A contact of the payer is only asked for where no tax firm stands in between.
    DBGD: [{ ...(helped ? {} : person), ...lines(s.firm.name), plz: s.firm.zip, ort: s.firm.city, str: street, nr: number }],
    ...(helped ? { DBDL: [{ ...person, ...lines(s.sender.name), plz: s.sender.zip, ort: s.sender.city, str: s.sender.street, nr: s.sender.houseNumber, kennzl: 'N' }] } : {}),
  } }
  if (!s.change) return whole
  // Only what is new goes out, each part with the day it holds from.
  const { from: dtga, before } = s.change
  const now = sentForm(whole)
  const [base, helper] = ['DBGD', 'DBDL'].map((name) => ({ mine: blockOf(whole.values, name), other: differs(blockOf(now, name), blockOf(before, name)) }))
  return { name: 'DSZK', values: {
    ...whole.values, gd: '02', DBGD: base!.other ? [{ ...base!.mine, dtga }] : [],
    DBDL: !helper!.other ? [] : helper!.mine ? [{ ...helper!.mine, dtga }] : [{ ...blockOf(before, 'DBDL'), dtga, kennzl: 'J' }],
  } }
}
/** Takes a record about the account back. Nothing closes an account: the description knows a first notice and a change only. */
export const accountWithdrawal = (x: SvFrame, id: string, sent: FieldValues): DataRecord => ({ name: 'DSZK', values: { ...sent, ed: stamp(x.created), 'ds-id': id, dsid_ur: sent['ds-id'], kennzst: 'J' } })
