import { endOfMonth, formatMonth } from '../../../core/dates.ts'
import { agencyReceiver } from '../../../core/payroll/agencyRecord.ts'
import { fullName } from '../../../core/payroll/record.ts'
import { shortTimeKinds } from '../../../core/payroll/shortTime.ts'
import { shortTimeRecord, type ShortTimeSource } from '../../../core/payroll/shortTimeRecord.ts'
import type { SvFrame } from '../../../core/payroll/svBuild.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { effective } from './effective.ts'
import { employees } from './service.ts'
import { employerNumbers } from './reportNumbers.ts'
import { payrollSettings, svFileSettings } from './settings.ts'
import { cases, claims, employedIn } from './shortTime.ts'
import { claimPeople } from './shortTimeList.ts'
import type { SvItem } from './svFiles.ts'

/** Claims of the month that still have to go out, for the first time or corrected. */
export function shortTimeItems(db: Db, client: Client, month: string, x: SvFrame, o: Pick<ShortTimeSource, 'firm' | 'sender' | 'contact'> & { id: (...parts: (string | number)[]) => string }): SvItem[] {
  if (!cases(db, client.id).length) return []
  const open = claims(db, client, month, month).filter((c) => c.case && (c.state === 'open' || c.claimed !== null))
  if (!open.length) return []
  const last = endOfMonth(`${month}-01`)
  const slips = effective(db, client.id, month, month)
  const staff = employees(db, client.id, { who: 'active', date: last })
  const iban = (client.iban || svFileSettings(client).bank.iban).replace(/\s/g, '').toUpperCase()
  const { account } = payrollSettings(client).construction
  const employers = new Set(employerNumbers(client))
  return open.map((c): SvItem => {
    const own = c.case!
    const [seasonal, transfer] = [c.kind === 'seasonal', c.kind === 'transfer']
    const gaps = [!employers.has(own.companyNumber) && `Betriebsnummer ${own.companyNumber} in den Lohn-Einstellungen`, !own.kugNumber && (transfer ? 'Nummer für das Transfer-Kurzarbeitergeld (TK-)' : 'Kug-Nummer'), c.kind === 'normal' && !own.caseNumber && 'Arbeitsausfall-Nummer', seasonal && !account && 'Betriebskontonummer der Umlage', !iban && 'IBAN des Mandanten'].filter((g) => typeof g === 'string')
    const { people, gaps: missing } = claimPeople(db, c, staff, slips)
    gaps.push(...missing)
    if (c.state !== 'open' && !c.list) gaps.push('Liste des abgegebenen Antrags, die Korrektur geht nur über die Agentur für Arbeit')
    const others = transfer ? [] : employedIn(staff, month, own.department).filter((e) => e.start.startsWith(month) && !people.some((p) => p.number === e.number))
    gaps.push(...others.filter((e) => !e.activityKey).map((e) => `Tätigkeitsschlüssel von ${fullName(e)}`))
    const hired: Record<string, number> = {}
    for (const e of others) if (e.activityKey) hired[e.activityKey.slice(0, 5)] = (hired[e.activityKey.slice(0, 5)] ?? 0) + 1
    const id = o.id('shortTime', own.id, month, ...(c.state === 'open' ? [] : [`k${c.corrected + 1}`]))
    return {
      id, about: { what: 'shortTime', key: `${own.kind} ${own.start}`, month }, procedure: 'shortTime', receiver: agencyReceiver, declares: c.kind, who: own.department ?? client.name, title: `${shortTimeKinds[c.kind]} ${formatMonth(month)}${c.state === 'open' ? '' : ', Korrektur'}`, gaps,
      record: { Antrag: shortTimeRecord(x, {
        id, process: o.id('kug', own.kugNumber ?? '', month, own.caseNumber ?? ''), kind: c.kind, month, number: own.id, kugNumber: (own.kugNumber ?? '').replace(/\s/g, '').replace(/^(?=\d{8}$)/, 'K'), caseNumber: own.caseNumber, department: own.department,
        companyNumber: own.companyNumber, levyAccount: account, iban, firm: o.firm, sender: o.sender, contact: o.contact, employed: c.employed, people, hired, last: c.list,
      }) },
    }
  })
}
