import { addDays, type IsoDate } from '../dates.ts'
import type { PostAddress } from './firmNotice.ts'
import { farmFund } from './params.ts'
import { accountBlocks, blockOf, differs, mandateBlock, postBlock, sentForm } from './pensionRecord.ts'
import type { DataRecord, FieldValues } from './recordFormat.ts'
import { type Firm, head, office, type SvFrame } from './svBuild.ts'
import type { SvSender } from './svRecords.ts'
import type { RuleCase } from './svRules.ts'

/** The employer's account with a health insurer (DSAK, Gemeinsame Grundsätze § 28b SGB IV, Anlage 9): the answer to its request, and what changes later. */
export interface Mandate {
  /** Betriebsnummer of the insurer. */
  insurer: string
  /** Gläubiger-Identifikationsnummer of the insurer. */
  creditor: string
  iban: string
  from: IsoDate
  /** For the account of the payer of pensions, not the employer's. */
  payer?: boolean
}
export interface EmployerAccount {
  id: string
  insurer: string
  firm: Firm
  sender: SvSender
  /** Key of the legal form, five digits. */
  form: string
  post: PostAddress | null
  /** Refund of the U1 in percent; null: the firm takes no part. */
  levy: number | null
  mandate: Mandate | null
}
const parts = ['DBGD', 'DBKO', 'DBDL', 'DBWU', 'DBSL'] as const
type Part = (typeof parts)[number]
type Blocks = Record<Part, FieldValues[]>

function blocksOf(x: SvFrame, s: EmployerAccount): Blocks {
  const { DBGD, DBDL } = accountBlocks(x, s.firm, s.sender)
  return {
    DBGD: [{ ...DBGD[0]!, rf: s.form }], DBDL,
    DBKO: s.post ? [postBlock(s.post)] : [],
    DBWU: [{ teme: s.levy === null ? 'N' : 'J', esatz: s.levy === null ? 0 : s.levy * 100 }],
    DBSL: s.mandate ? [mandateBlock(s.mandate, s.firm)] : [],
  }
}
const record = (x: SvFrame, s: EmployerAccount, gd: string, blocks: Partial<Blocks>): DataRecord => ({
  name: 'DSAK', values: { vf: 'DEUEV', kennzst: 'N', ...head(x, 'DSAK', s.insurer), 'ds-id': s.id, habbnr: x.company, bbnras: office(x), gd, ...blocks },
})
/** The whole account, as the insurer asks for it. */
export const employerAccount = (x: SvFrame, s: EmployerAccount): DataRecord => record(x, s, '01', blocksOf(x, s))

/** What the insurer knows by now: the last word on each part. */
export function knownAccount(sent: FieldValues[]): Partial<Record<Part, FieldValues>> {
  const last = (p: Part) => sent.map((v) => blockOf(v, p)).findLast((b) => b)
  return Object.fromEntries(parts.map((p) => [p, last(p)]).filter(([, b]) => b && (b as FieldValues).kennzl !== 'J' && (b as FieldValues).kennzw !== 'J'))
}
export interface AccountDays {
  /** Day from which the new data of the firm hold. */
  firm: IsoDate | null
  /** A choice for the U1 holds from a 1 January. */
  levy: IsoDate
}
/** Only the parts that are new, each with its day; null when the insurer knows it all. `reported`: parts to compare, the others were never sent from here. */
export function accountChange(x: SvFrame, s: EmployerAccount, before: Partial<Record<Part, FieldValues>>, days: AccountDays, reported: readonly Part[]): DataRecord | null {
  const mine = blocksOf(x, s)
  const now = sentForm(record(x, s, '01', mine))
  const gone: Record<string, FieldValues> = { DBKO: { kennzl: 'J' }, DBDL: { kennzl: 'J' }, DBSL: { kennzw: 'J' } }
  const blocks: Partial<Blocks> = {}
  for (const p of parts) {
    const old = before[p]
    if (!reported.includes(p) || !differs(blockOf(now, p), old)) continue
    const dtga = p === 'DBWU' ? days.levy : p === 'DBSL' ? (s.mandate?.from ?? addDays(x.created.slice(0, 10), 7)) : days.firm
    if (mine[p][0]) blocks[p] = [{ ...mine[p][0], dtga }]
    else if (old) blocks[p] = [{ ...old, dtga, ...gone[p] }]
  }
  return Object.keys(blocks).length ? record(x, s, '02', blocks) : null
}
/** Whether a change needs the day from which the data of the firm hold. */
export const needsDay = (r: DataRecord): boolean => ['DBGD', 'DBKO', 'DBDL'].some((p) => blockOf(r.values, p))

const text = (v: FieldValues, name: string) => String(v[name] ?? '').trim()
const none = (v: FieldValues, name: string) => /^0*$/.test(text(v, name))
/** Rules of the DSAK of 8 April 2025 that no single field shows. */
export function employerAccountRules({ v, say }: RuleCase): void {
  const changed = text(v, 'gd') === '02'
  if (text(v, 'vernr') !== '03') say('VERNR', 'DSAK040', 'muss „03“ sein')
  if (v.kennzst === 'J' && !text(v, 'dsid_ur')) say('DSID_UR', 'DSAK070', 'fehlt bei einer Stornierung')
  if (!changed && v.mmgd !== 'J') say('MMGD', 'DSAK134', 'muss auf eine Anforderung „J“ sein')
  if (!changed && v.mmwa !== 'J') say('MMWA', 'DSAK164', 'muss auf eine Anforderung „J“ sein')
  const [base, post, helper, levy, debit] = parts.map((p) => blockOf(v, p))
  if (base && !changed && !none(base, 'dtga')) say('DTGA', 'DBGD012', 'gibt es nur bei einer Änderung')
  for (const [b, day, zip] of [[post, 'DBKO012', 'DBKO020'], [helper, 'DBDL012', 'DBDL060']] as const) {
    if (!b || b.kennzl === 'J') continue
    if (changed && none(b, 'dtga')) say('DTGA', day, 'fehlt bei einer Änderung')
    if (!text(b, 'ldkz') && !(/^\d{5}$/.test(text(b, 'plz')) && Number(b.plz) >= 1000)) say('PLZ', zip, 'ist keine deutsche Postleitzahl')
  }
  if (levy) {
    if (changed ? !/^\d{4}0101$/.test(text(levy, 'dtga')) : !none(levy, 'dtga')) say('DTGA', changed ? 'DBWU014' : 'DBWU012', changed ? 'muss ein 1. Januar sein' : 'gibt es nur bei einer Änderung')
    if (levy.teme === 'J' && none(levy, 'esatz')) say('ESATZ', 'DBWU030', 'fehlt')
    if (levy.teme === 'J' && farmFund(text(v, 'epnr'))) say('TEME', 'DBWUv01', 'gibt es bei der Landwirtschaftlichen Krankenkasse nicht')
  }
  if (debit) {
    const creditor = text(debit, 'glid')
    if (!/^[A-Z]{2}\d\d[A-Za-z0-9]+$/.test(creditor)) say('GLID', 'DBSL022', 'ist keine Gläubiger-Identifikationsnummer')
    else if (creditor.startsWith('DE') && !/^.{7}\d{11}$/.test(creditor)) say('GLID', 'DBSL024', 'ist keine Gläubiger-Identifikationsnummer')
    if (debit.kennzw === 'J' && !changed) say('KENNZW', 'DBSL064', 'gibt es nur bei einer Änderung')
  }
}
