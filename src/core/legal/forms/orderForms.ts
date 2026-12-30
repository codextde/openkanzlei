import type { IsoDate } from '../../dates.ts'
import { type Cents, formatCents } from '../../money.ts'
import { attachmentCourtFee } from '../enforcement.ts'
import { type FieldValues, type FormPerson, FormWriter, type PersonMap, writePerson } from './fields.ts'

export interface Represented extends FormPerson {
  /** Registergericht and number, for companies. */
  registerCourt?: string
  registerNo?: string
  /** Managing director or parent. */
  representative?: string
}
export interface Lawyer extends FormPerson {
  /** Who signs. */
  signer: string
  phone: string
  email: string
  safeId: string
  ref: string
}
export interface TitlePaper {
  kind: string
  issuer: string
  date: IsoDate | null
  ref: string
}
/** What both applications have in common. */
export interface EnforcementCase {
  creditor: Represented & { noInputTax: boolean }
  debtor: Represented & { birthDate: IsoDate | null }
  lawyer: Lawyer
  titles: TitlePaper[]
  statements: number
  bank: { of: 'creditor' | 'lawyer'; name: string; iban: string; bic: string; purpose: string } | null
  place: string
  date: IsoDate
  /** Electronic: papers sent along, later, or by post. */
  papers: 'files' | 'later' | 'post' | null
  /** Payments and earlier costs are proved by our lists. */
  hasPayments: boolean
  hasCosts: boolean
  /** Statements the lawyer makes with the signature. */
  assurePower: boolean
  assureCopies: boolean
}
const row = <T>(text: string) => text.split(',') as T
/** Left column "gesetzlicher Vertreter": box, name, first name. */
type AgentMap = [box: string, name: string, firstName: string]
function writeAgent(w: FormWriter, [box, name, firstName]: AgentMap, representative: string | undefined): void {
  const words = representative?.trim().split(/\s+/) ?? []
  if (!words[0]) return
  w.tick(box)
  w.text(name, words.at(-1))
  w.text(firstName, words.slice(0, -1).join(' '))
}
const writeTitle = (w: FormWriter, [no, kind, issuer, date, ref]: string[], t: TitlePaper | undefined, n: number | null) => {
  if (!t) return
  if (n) w.text(no!, String(n))
  w.text(kind!, t.kind)
  w.text(issuer!, t.issuer)
  w.date(date!, t.date)
  w.text(ref!, t.ref)
}

export const settlements = { none: 'keine Raten', rates: 'Raten sind möglich', only: 'nur gütliche Erledigung' } as const
export interface BailiffChoice {
  office: { name: string; street: string; city: string }
  serve: boolean
  settlement: keyof typeof settlements
  /** Smallest monthly instalment the creditor takes. */
  minRate: Cents | null
  seizure: boolean
  /** direct: at once. after: when the seizure brought nothing (§ 807 ZPO). */
  disclosure: 'none' | 'direct' | 'after'
  arrest: boolean
  /** Attachment notice by the bailiff, § 845 ZPO. */
  notice: boolean
  /** § 755 ZPO */
  findAddress: boolean
  /** § 802l ZPO */
  askEmployer: boolean
  askBanks: boolean
  askVehicles: boolean
  note: string
}

/** Anlage 1 ZVFV: order to the bailiff. */
export function bailiffForm(e: EnforcementCase, o: BailiffChoice): FieldValues {
  const w = new FormWriter()
  // Two lines of about 40 letters.
  const cut = o.office.name.length > 42 ? o.office.name.lastIndexOf(' ', 42) : o.office.name.length
  w.text('T1', o.office.name.slice(0, cut))
  w.text('T2', o.office.name.slice(cut).trim())
  w.text('T3', o.office.street)
  w.text('T4', o.office.city)
  w.text('T5', e.place)
  w.date('T6', e.date)
  writePerson(w, row<PersonMap>('K1,K2,K3,T192,T193,T194,T195,T196,T197,T198'), e.debtor)
  // Contact and money
  w.tick('K7')
  w.text('T203', e.lawyer.name)
  w.text('T202', e.lawyer.firstName)
  w.text('T19', e.lawyer.phone)
  w.text('T20', e.lawyer.email)
  w.text('T208', e.lawyer.safeId)
  w.text('T204', e.lawyer.ref)
  if (e.bank) {
    w.tick('K162')
    w.tick(e.bank.of === 'creditor' ? 'K8' : 'K10')
    w.text('T205', e.bank.name)
    w.text('T206', e.bank.iban)
    w.text('T207', e.bank.bic)
    w.text('T209', e.bank.purpose)
  }
  // A: creditor and lawyer
  writePerson(w, row<PersonMap>('K166,K165,K164,T220,T219,T218,T217,T216,T215,T222'), e.creditor)
  w.text('T223', e.creditor.registerCourt)
  w.text('T227', e.creditor.registerNo)
  w.tick('K522', e.creditor.noInputTax)
  writeAgent(w, ['K2a 4', 'T4a 4', 'T5a 4'], e.creditor.representative)
  writePerson(w, row<PersonMap>('K170,K169,K168,T229,T228,T1103,T11016,T1107,T11017,T1096'), e.lawyer)
  w.text('T1097', e.lawyer.ref)
  // B: debtor
  writePerson(w, row<PersonMap>('K174,K173,K172,T240,T239,T238,T237,T236,T244,T260'), e.debtor)
  w.date('T247', e.debtor.birthDate)
  w.text('T232', e.debtor.registerCourt)
  w.text('T231', e.debtor.registerNo)
  writeAgent(w, ['K2a 5', 'T4a 7', 'T5a 7'], e.debtor.representative)
  // C: titles
  const many = e.titles.length > 1
  writeTitle(w, ['T263', 'T5035', 'T5016', 'T5030', 'T5012'], e.titles[0], many ? 1 : null)
  writeTitle(w, ['T264', 'T5039', 'T5017', 'T5038', 'T5010'], e.titles[1], many ? 2 : null)
  w.tick('K1062', !o.serve)
  w.tick('K1072', many && !o.serve)
  if (e.statements > 1) w.text('T265', String(e.statements))
  w.tick('K46', e.papers === 'files')
  w.tick('K45', e.papers === 'later')
  w.tick('K44', e.papers === 'post')
  // D, E: annexes and assurances
  w.tick('K1067', e.hasPayments)
  w.tick('K1069', e.hasCosts)
  w.tick('K430', e.assurePower)
  w.tick('K429', e.assureCopies && e.papers === 'files')
  w.tick('A2', e.assurePower && e.bank?.of === 'lawyer')
  // F, G: service and settlement
  w.tick('K434', o.serve)
  if (o.settlement === 'only') w.tick('K435')
  if (o.settlement !== 'only') {
    w.tick('K436')
    w.tick(o.settlement === 'none' ? 'K437' : 'K439')
  }
  if (o.settlement !== 'none' && o.minRate) {
    if (o.settlement === 'only') {
      w.tick('K436')
      w.tick('K439')
    }
    for (const k of ['K441', 'K442', 'K443', 'K444']) w.tick(k)
    w.text('T11a 4a', formatCents(o.minRate))
  }
  const force = o.settlement !== 'only'
  // H, I: disclosure of assets and arrest warrant
  if (force && o.disclosure !== 'none') {
    w.tick('K447')
    w.tick(o.disclosure === 'direct' ? 'K453' : 'K449')
    if (o.disclosure === 'after') for (const k of ['K450', 'K451']) w.tick(k)
    if (o.arrest) for (const k of ['K188', 'A1', 'K189']) w.tick(k)
  }
  // K to N
  w.tick('K460', force && o.notice)
  if (force && o.seizure) {
    for (const k of ['K466', 'K467', 'K469']) w.tick(k)
    w.tick('K470', e.debtor.kind === 'company')
  }
  if (o.findAddress) for (const k of ['K479', 'K480', e.debtor.kind === 'company' ? 'K482' : 'K481']) w.tick(k)
  if (force && o.askEmployer) for (const k of ['K490', 'K491']) w.tick(k)
  w.tick('K493', force && o.askBanks)
  w.tick('K494', force && o.askVehicles)
  // P: order of the steps by the letters of the form
  const steps = !force ? [] : [o.disclosure === 'direct' && 'H', o.seizure && 'L', o.disclosure === 'after' && 'H', (o.askEmployer || o.askBanks || o.askVehicles) && 'N'].filter((s) => s !== false)
  if (steps.length > 1) steps.slice(0, 3).forEach((s, n) => w.text(['T1042', 'T1049', 'T1050'][n]!, s))
  // Q
  for (const k of ['K502', 'K503', 'K505']) w.tick(k)
  if (o.note) {
    w.tick('K508')
    w.text('T1045', o.note)
  }
  w.text('T10121', e.lawyer.signer)
  return w.values
}

export const thirdPartyKinds = { bank: 'Bank', employer: 'Arbeitgeber', taxOffice: 'Finanzamt', insurer: 'Versicherung', other: 'Andere Forderung' } as const
export interface ThirdParty extends FormPerson {
  type: keyof typeof thirdPartyKinds
  /** Account, contract or staff number. */
  ref: string
  /** What the debtor can claim, for "other". */
  claim: string
}
export interface AttachmentChoice {
  court: { name: string; street: string; city: string }
  thirdParties: ThirdParty[]
  /** The court serves the order and asks the third party for its statement (§ 840 ZPO). */
  serveByCourt: boolean
  askThirdParty: boolean
  /** Payslips and bank statements. */
  askPapers: boolean
  /** Attachment notice under § 845 ZPO is out already. */
  noticed: boolean
  /** Number of the electronic stamp for the court fee. */
  stamp: string
  note: string
}
const modules: Record<ThirdParty['type'], string> = { employer: 'E', taxOffice: 'G', bank: 'H', insurer: 'J', other: 'K' }

/** Anlage 4 ZVFV: application for an attachment order. */
export function attachmentApplication(e: EnforcementCase, o: AttachmentChoice): FieldValues {
  const w = new FormWriter()
  w.text('T353', o.court.name)
  w.text('T354', o.court.street)
  w.text('T518', o.court.city)
  w.text('T355', e.place)
  w.date('T356', e.date)
  writePerson(w, row<PersonMap>('K367,K366,K365,T352,T351,T350,T349,T348,T347,T346'), e.debtor)
  if (o.stamp) {
    for (const k of ['K3036', 'K1078']) w.tick(k)
    w.text('T836', o.stamp)
    w.text('T837', formatCents(attachmentCourtFee))
    w.date('T838', e.date)
  }
  w.tick('K3035', o.noticed)
  w.tick('K331')
  w.text('T846', e.lawyer.name)
  w.text('T845', e.lawyer.firstName)
  w.text('T842', e.lawyer.phone)
  w.text('T841', e.lawyer.email)
  w.text('T209', e.lawyer.safeId)
  w.text('T839', e.lawyer.ref)
  w.tick('K3041', o.serveByCourt)
  w.tick('K3042', o.serveByCourt && o.askThirdParty)
  if (o.note) {
    w.tick('K334')
    w.text('T1035', o.note)
  }
  if (e.statements > 1) w.text('T853', String(e.statements))
  w.tick('K46', e.papers === 'files')
  w.tick('K45', e.papers === 'later')
  w.tick('K44', e.papers === 'post')
  w.tick('K1072', e.hasPayments)
  w.tick('K1073', e.hasCosts)
  w.tick('K363', e.assurePower)
  w.tick('K362', e.assureCopies && e.papers === 'files')
  w.text('T364', e.lawyer.signer)
  return w.values
}

const thirdPartyMaps: { no: string; person: PersonMap; ref: string; modules: string }[] = [
  { no: 'T950', person: row('K366,K365,K364,T948,T947,T946,T945,T944,T943,T942'), ref: 'T939', modules: 'T1051' },
  { no: 'T1153', person: row('K450,K449,K448,T1151,T1150,T1149,T1148,T1147,T1146,T1145'), ref: 'T1142', modules: 'T1052' },
  { no: 'T1167', person: row('K454,K453,K452,T1165,T1164,T1163,T1162,T1161,T1160,T1159'), ref: 'T1156', modules: 'T1053' },
]
/** Anlage 5 ZVFV: draft of the order, which the court signs. */
export function attachmentOrder(e: EnforcementCase, o: AttachmentChoice): FieldValues {
  const w = new FormWriter()
  w.text('T268', o.court.name.replace(/^Amtsgericht\s+/i, ''))
  writePerson(w, row<PersonMap>('K144,K143,K142,T279,T278,T277,T276,T275,T274,T273'), e.creditor)
  w.text('T271', e.creditor.registerCourt)
  w.text('T270', e.creditor.registerNo)
  w.tick('K140', e.creditor.noInputTax)
  writeAgent(w, ['K2a 9', 'T4a 9', 'T5a 9'], e.creditor.representative)
  writePerson(w, row<PersonMap>('K148,K147,K146,T11019,T11018,T11017,T11013,T17a 12,T18a 14,T10104'), e.lawyer)
  w.text('T10102', e.lawyer.ref)
  if (e.bank) {
    w.tick(e.bank.of === 'creditor' ? 'K427' : 'K425')
    w.text('T1113', e.bank.name)
    w.text('T1112', e.bank.iban)
    w.text('T1111', e.bank.bic)
    w.text('T1110', e.bank.purpose)
  }
  writePerson(w, row<PersonMap>('K166,K165,K164,T323,T322,T321,T320,T319,T318,T317'), e.debtor)
  w.date('T315', e.debtor.birthDate)
  w.text('T313', e.debtor.registerCourt)
  w.text('T312', e.debtor.registerNo)
  writeAgent(w, ['K2a 11', 'T4a 11', 'T5a 11'], e.debtor.representative)
  w.tick('K1034')
  const manyTitles = e.titles.length > 1
  writeTitle(w, ['T326', 'T5013', 'T5012', 'T5011', 'T5010'], e.titles[0], manyTitles ? 1 : null)
  writeTitle(w, ['T325', 'T5023', 'T5020', 'T5019', 'T5018'], e.titles[1], manyTitles ? 2 : null)
  const many = o.thirdParties.length > 1
  o.thirdParties.slice(0, thirdPartyMaps.length).forEach((t, n) => {
    const m = thirdPartyMaps[n]!
    if (many) w.text(m.no, String(n + 1))
    writePerson(w, m.person, t)
    w.text(m.ref, t.ref)
    w.text(m.modules, modules[t.type])
  })
  const has = (type: ThirdParty['type']) => o.thirdParties.some((t) => t.type === type)
  const year = Number(e.date.slice(0, 4))
  if (has('employer')) w.text('T1006', String(year))
  if (has('taxOffice')) {
    w.text('T1009', String(year - 1))
    w.tick('K1078')
  }
  const others = o.thirdParties.flatMap((t, n) => (t.type === 'other' && t.claim ? [`${many ? `Drittschuldner zu Ziffer ${n + 1}: ` : ''}${t.claim}`] : []))
  w.text('T1056', others.join('\n'))
  w.tick('K396')
  if (o.askPapers) {
    const of = (type: ThirdParty['type']) => (many ? String(o.thirdParties.findIndex((t) => t.type === type) + 1) : null)
    if (has('employer')) {
      w.tick('K174')
      w.text('T1a 9', of('employer'))
    }
    if (has('bank')) {
      w.tick('K172')
      w.text('T1a 14', of('bank'))
      w.tick('K168', e.debtor.kind !== 'company')
    }
  }
  return w.values
}
