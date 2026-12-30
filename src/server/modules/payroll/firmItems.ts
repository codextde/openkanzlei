import type { IsoDate } from '../../../core/dates.ts'
import { accountChange, type AccountDays, type EmployerAccount, employerAccount, knownAccount, needsDay } from '../../../core/payroll/employerAccount.ts'
import { firmChange, type FirmData, firmData, type FirmFacts, firmGaps, type FirmNotice, firmRecord, sentFirmData } from '../../../core/payroll/firmNotice.ts'
import { firmReasons } from '../../../core/payroll/firmReasons.ts'
import { insurerName, insurerRates, receivingOffice } from '../../../core/payroll/params.ts'
import { changeDay, lastChange } from '../../../core/payroll/pensionRecord.ts'
import type { FieldValues } from '../../../core/payroll/recordFormat.ts'
import type { Firm, SvFrame } from '../../../core/payroll/svBuild.ts'
import type { SvSender } from '../../../core/payroll/svRecords.ts'
import { firmReceiver } from '../../../core/payroll/svXml.ts'
import { textBelow } from '../../../core/payroll/xmlSchema.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { nextMonth } from './run.ts'
import { employees } from './service.ts'
import { levyRates, payrollSettings, payTo, settingsAt, svFileSettings } from './settings.ts'
import { readStored, zAnswer } from './stored.ts'
import type { SvItem } from './svFiles.ts'
import { sentElement, sentRecords, sentValues } from './svSent.ts'

/** Since 2027 the Bundesagentur takes the DXBD; what holds then is reported once and after every change (§ 18i Abs. 4 SGB IV). */
export const firmSince = '2027-01-01'
interface Lists {
  firm: Firm
  sender: SvSender
  contact: { name: string; phone: string; email: string }
  id: (...parts: (string | number)[]) => string
  uuid: (...parts: (string | number)[]) => string
  /** Records that went out. */
  out: Set<string>
}
const dayGap = 'Tag, ab dem die neuen Angaben gelten'

export function firmFacts(client: Client, o: Pick<Lists, 'firm' | 'contact'>): FirmFacts & Pick<FirmNotice, 'form' | 'branch'> {
  const s = svFileSettings(client)
  return { firm: o.firm, accident: s.accident.firm, contact: o.contact, post: s.post, form: s.form, branch: s.branch }
}
export interface LastFirm { reason: string; data: FirmData | null; date: IsoDate | null; answered: boolean }
/** The last data the Bundesagentur has got from here for a Betriebsnummer. */
export function lastFirm(db: Db, client: Client, number: string): LastFirm | null {
  const known = svFileSettings(client).known[number]
  for (const sent of sentRecords(db, client.id, 'firm').filter((r) => ['A01', 'A02', 'A03', 'A06'].includes(r.about?.key ?? '')).reverse()) {
    const e = sentElement(db, sent, 'DXBD')
    if (!e || textBelow(e, 'Betriebsnummer_Beschaeftigungsbetrieb') !== number) continue
    const answered = db.all<{ data: string }>("SELECT data FROM payAnswers WHERE clientId = ? AND kind = 'firm' AND reference = ?", [client.id, sent.id]).some((r) => {
      const a = readStored(zAnswer, r.data)
      return a?.kind === 'firm' && ['B01', 'B02', 'B06'].includes(a.reason)
    })
    return { reason: sent.about!.key!, data: sentFirmData(e), date: textBelow(e, 'Ereignisdatum'), answered }
  }
  return known ? { reason: 'A01', data: known, date: null, answered: true } : null
}
/** The firm itself and its establishments with a Betriebsnummer of their own. */
export const placesOf = (client: Client, x: SvFrame, firm: Firm): { x: SvFrame; firm: Firm }[] => [
  { x, firm }, ...payrollSettings(client).sites.map((p) => ({ x: { ...x, company: p.number }, firm: { ...firm, street: p.street, zip: p.zip, city: p.city } })),
]

function bundesagentur(db: Db, client: Client, x: SvFrame, o: Lists): SvItem[] {
  const s = svFileSettings(client)
  const facts = firmFacts(client, o)
  const own = { form: facts.form, branch: facts.branch }
  return placesOf(client, x, o.firm).flatMap(({ x: at, firm }): SvItem[] => {
    const here = { ...facts, firm }
    const main = at.company === x.company
    const item = (n: FirmNotice, id: string, gaps: string[] = []): SvItem => ({ id, about: { what: 'firm', key: n.reason }, procedure: 'firm', receiver: firmReceiver, who: main ? client.name : `${client.name}, ${firm.city || at.company}`, title: firmReasons[n.reason], gaps: [...firmGaps(n, here, x.created), ...gaps], record: firmRecord(at, { ...here, id, notice: n }) })
    const last = lastFirm(db, client, at.company)
    // After the end of an establishment its number takes nothing more.
    if (last?.reason === 'A03') return []
    if (s.firm && main) {
      const id = o.uuid('firm', s.firm.reason, s.firm.date ?? '', own.form, own.branch, s.firm.answers ?? '', firm.name, firm.street ?? '', firm.zip ?? '', firm.city ?? '')
      if (!o.out.has(id)) return [item({ ...s.firm, ...own }, id)]
    }
    if (x.created < firmSince) return []
    const now = firmData(x, here, own)
    const reason = !last?.data ? 'A01' : firmChange(now, last.data)
    if (!reason) return []
    const date = reason === 'A01' ? (s.payerChange ?? x.created.slice(0, 10)) : changeDay(s.payerChange, last!.date)
    return [item({ reason, date, ...own }, o.uuid('firm', at.company, reason, JSON.stringify(now)), last && !last.answered ? ['Rückmeldung der Bundesagentur auf die letzte Meldung'] : [])]
  })
}

function insurers(db: Db, client: Client, x: SvFrame, o: Lists): SvItem[] {
  const [settings, files] = [payrollSettings(client), svFileSettings(client)]
  const mandates = files.mandates.filter((m) => !m.payer)
  const sent = sentRecords(db, client.id, 'notices').filter((r) => r.about?.what === 'employerAccount')
  const requests = db.all<{ data: string; createdAt: string }>("SELECT data, createdAt FROM payAnswers WHERE clientId = ? AND kind = 'insurer' ORDER BY id", [client.id]).flatMap((r) => {
    const a = readStored(zAnswer, r.data)
    return a?.kind === 'insurer' && a.reason === '06' && !a.withdrawn ? [{ insurer: a.sender, at: r.createdAt }] : []
  })
  // The choice of the U1 may already hold for the year to come.
  const until = settings.before.map((b) => b.until).sort().at(-1)
  const [since, thisMonth] = [until ? nextMonth(until) : '', x.created.slice(0, 7)]
  const month = since > thisMonth ? since : thisMonth
  const year = Number(month.slice(0, 4))
  const percent = (insurer: string, at = month) => levyRates(settingsAt(settings, at), insurerRates(insurer, `${month}-01`))?.erstattung ?? null
  const staffed = [...new Set(employees(db, client.id, { who: 'active' }).flatMap((e) => payTo(e) ?? []))]
  // A new choice is news for every insurer, also for those that never asked.
  const chosen = staffed.filter((id) => percent(id, `${year - 1}-12`) !== percent(id))
  const everyone = [...new Set([...requests.map((r) => r.insurer), ...sent.map((r) => r.about!.key!), ...mandates.map((m) => m.insurer), ...chosen])]
  return everyone.flatMap((insurer): SvItem[] => {
    const all = sent.filter((r) => r.about!.key === insurer)
    const open = requests.findLast((r) => r.insurer === insurer && !all.some((s) => s.about!.createdAt === r.at))
    const account = (id: string): EmployerAccount => ({ id, insurer, firm: o.firm, sender: o.sender, form: files.form, post: files.post, levy: percent(insurer), mandate: mandates.find((m) => m.insurer === insurer) ?? null })
    const base = { procedure: 'notices' as const, receiver: receivingOffice(insurer), who: insurerName(insurer) }
    const missing = (day: boolean) => [...(files.form ? [] : ['Rechtsform des Betriebs']), ...(o.firm.zip && o.firm.city ? [] : ['Anschrift des Mandanten']), ...(o.contact.name && o.contact.phone && o.contact.email ? [] : ['Ansprechpartner mit Telefon und E-Mail']), ...(day ? [dayGap] : [])]
    if (open) {
      const id = o.id('employerAccount', insurer, open.at)
      return [{ ...base, id, about: { what: 'employerAccount', key: insurer, createdAt: open.at }, title: 'Arbeitgeberkonto, Antwort auf die Anforderung', gaps: missing(false), record: employerAccount(x, account(id)) }]
    }
    const read = all.map((r) => sentValues(db, r)).filter((v): v is FieldValues => v !== null)
    const before = knownAccount(read)
    const days: AccountDays = { firm: changeDay(files.payerChange, lastChange(read, ['DBGD', 'DBKO', 'DBDL'])), levy: `${year}-01-01` }
    const asked = read.some((v) => String(v.gd) === '01')
    const id = o.id('employerAccount', insurer, 'change', all.length)
    const record = accountChange(x, account(id), before, days, [...(asked ? (['DBGD', 'DBKO', 'DBDL'] as const) : []), ...(asked || chosen.includes(insurer) || before.DBWU ? (['DBWU'] as const) : []), 'DBSL'])
    if (!record) return []
    const day = needsDay(record)
    return [{ ...base, id, about: { what: 'employerAccount', key: insurer }, title: 'Arbeitgeberkonto, Änderung', gaps: day ? missing(!days.firm) : [], record }]
  })
}

/** The data of the firm: for the Bundesagentur (DXBD) and for the accounts with the health insurers (DSAK). */
export const firmItems = (db: Db, client: Client, x: SvFrame, o: Lists): SvItem[] => [...bundesagentur(db, client, x, o), ...insurers(db, client, x, o)]
