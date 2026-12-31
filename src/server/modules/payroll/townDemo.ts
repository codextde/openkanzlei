import { endOfMonth } from '../../../core/dates.ts'
import { makeSvNumber } from '../../../core/payroll/checks.ts'
import { hasRates } from '../../../core/payroll/params.ts'
import { newPlace } from '../../../core/payroll/tariff.ts'
import type { Db } from '../../db.ts'
import { demoEnd, demoIban } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { saveClientSetting } from '../clients/index.ts'
import { handOver, plannedPayments } from './payments.ts'
import { taxId } from './publicDemo.ts'
import { approveRun, lockRun, nextMonth } from './run.ts'
import { createEmployee } from './service.ts'
import { payrollSettings } from './settings.ts'

/** First name, last name, birthday, job, group, step, hours a day, tax class. */
const staff: [string, string, string, string, string, number, number, number][] = [
  ['Katrin', 'Aldenhoff', '1977-03-08', 'Leiterin Kindergarten', 'S13', 5, 7.8, 4], ['Mareike', 'Dirks', '1989-10-27', 'Erzieherin', 'S8a', 4, 7.8, 1],
  ['Songül', 'Aksoy', '1994-06-15', 'Erzieherin', 'S8a', 3, 6, 5], ['Bärbel', 'Tegtmeier', '1968-12-02', 'Kinderpflegerin', 'S3', 6, 5, 3],
]

/** Kindergarten of a municipality under the TVöD, and its treasurer, a civil servant. Gives the month the payroll begins with, null when there are no rates for it. */
export function townStaff(db: Db, client: Client, y: number, userId: number): string | null {
  const from = [nextMonth(demoEnd().slice(0, 7), -1), `${y}-01`].sort().at(-1)!
  if (!hasRates(from)) return null
  saveClientSetting(db, client.id, 'payroll', {
    ...payrollSettings(client), companyNumber: '99000122', since: from, contact: client.contact ?? '', phone: client.phone ?? '', insurers: { '15027365': { iban: demoIban('60050101', 7_702_222), debit: false } }, taxAccount: { iban: demoIban('41650001', 5_303_000), debit: false },
    publicPay: { yearly: true, care: false, funds: [{ id: 'k1', kind: 'vbl-west', name: '', member: '512 40 17', iban: demoIban('60050101', 5_120_440), from: null, until: null, rates: [], flatMonth: 92_03 }] },
    officials: { fundName: 'Kommunale Versorgungskasse Auenland', fundMember: '3 114 020', fundIban: demoIban('41650001', 5_880_120), rates: [{ from: `${y}-01`, percent: 40 }] },
  })
  staff.forEach(([firstName, lastName, birthDate, jobTitle, group, step, hours, taxClass], i) =>
    createEmployee(db, client.id, {
      firstName, lastName, birthDate, sex: 'w', nationality: 'DE', street: `Lindenweg ${i + 3}`, zip: '59999', city: 'Auenrode', start: `${y - 2 - step * 2}-08-01`, jobTitle, department: 'Kindergarten', week: [hours, hours, hours, hours, hours, 0, 0], costs: [{ nr: '365', percent: 100 }], activityKey: `${group === 'S3' ? '8311222' : '8311233'}1${hours * 5 < 39 ? 2 : 1}`,
      taxClass, insurer: '15027365', taxIdNumber: taxId(60 + i), svNumber: makeSvNumber('15', birthDate, lastName[0]!, String(70 + i)), iban: demoIban('41650001', 960_000 + i * 113), parent: i !== 1, elstamDate: `${from}-03`, tariff: newPlace('tvoed-vka-sue', group, step, `${y - 1}-0${2 + i}-01`),
    }, { number: i + 1, userId }))
  createEmployee(db, client.id, {
    kind: 'official', personGroup: '', contributionGroup: '0000', firstName: 'Annika', lastName: 'Terhorst', birthDate: '1983-05-19', sex: 'w', nationality: 'DE', street: 'Birkenallee 12', zip: '59999', city: 'Auenrode', start: `${y - 9}-04-01`, jobTitle: 'Kämmerin', department: 'Finanzen', week: [8.2, 8.2, 8.2, 8.2, 8.2, 0, 0], costs: [{ nr: '111', percent: 100 }],
    taxClass: 4, childAllowance: 1, taxIdNumber: taxId(60 + staff.length), privateHealth: 311_20, privateCare: 38_60, iban: demoIban('41650001', 960_000 + staff.length * 113), elstamDate: `${from}-03`,
    tariff: { ...newPlace('beamte-nw', 'A 12', 8, `${y - 1}-04-01`), fund: false }, official: { career: 'g', partner: 'full', children: 2, region: 2 },
  }, { number: staff.length + 1, userId })
  return from
}

/** One finished month: calculated by the clerk, locked and ordered by the head of the office. */
export function townMonth(db: Db, client: Client, month: string, by: { clerk: number; chief: number }): void {
  if (endOfMonth(`${month}-01`) > demoEnd()) return
  const { id } = lockRun(db, client, approveRun(db, client, month, { userId: by.clerk }).id, by.chief)
  const list = plannedPayments(db, client, id)
  handOver(db, client, id, list, list.map((p) => p.ref), by.chief)
  db.update('payRuns', id, { paidAt: new Date().toISOString() })
}
