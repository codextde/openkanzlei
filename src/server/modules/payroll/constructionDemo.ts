import { addDays, endOfMonth, formatDate } from '../../../core/dates.ts'
import { newCommuter } from '../../../core/payroll/commuter.ts'
import { newConstruction, noConstruction } from '../../../core/payroll/constructionRates.ts'
import { hasRates } from '../../../core/payroll/params.ts'
import type { RecordInput } from '../../../core/payroll/record.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { demoEnd, demoIban } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { createClient, saveClientSetting } from '../clients/index.ts'
import { post } from '../ledger/service.ts'
import { fundReport, saveHolidayCarry, submitFundReport } from './construction.ts'
import { nextMonth } from './run.ts'
import { addMovement, changeEmployee, createEmployee, employee, setAbsence } from './service.ts'
import type { PayrollSettings } from './settings.ts'
import { claims, payClaim, saveCase, submitClaim } from './shortTime.ts'

type Person = RecordInput & { serial: string }
export interface BuilderTools {
  person: (p: Person) => RecordInput
  settings: (client: Client, own: Partial<PayrollSettings>) => PayrollSettings
  insurer: (n: number, debit?: boolean) => { iban: string; debit: boolean }
  year: (client: Client, from: string) => void
}

const ilshofen = { zip: '74532', city: 'Ilshofen' }
const carpenter = { jobTitle: 'Zimmerer', department: 'Baustelle', payKind: 'hourly' as const, activityKey: '333222211', hazardClass: '100' }
const crew = (y: number): Person[] => [
  { serial: '08', firstName: 'Martin', lastName: 'Holder', birthDate: '1970-02-27', sex: 'm', street: 'Crailsheimer Straße 52', ...ilshofen, kind: 'owner', start: `${y - 9}-01-01`, jobTitle: 'Geschäftsführer', department: 'Büro', salary: 5_400_00, taxClass: 3, taxIdNumber: '47119300100', iban: demoIban('62290110', 971_204), privateHealth: 588_20, privateCare: 46_10 },
  { serial: '17', firstName: 'Stefan', lastName: 'Vogel', birthDate: '1983-06-14', sex: 'm', street: 'Lerchenweg 4', ...ilshofen, ...carpenter, start: `${y - 7}-03-01`, jobTitle: 'Vorarbeiter Zimmerei', salary: 24_10, taxClass: 3, childAllowance: 1, children: [{ name: 'Paula', birthDate: '2014-04-09' }], insurer: '67450665', taxIdNumber: '47127219415', iban: demoIban('62250030', 972_310), construction: { ...newConstruction(), wageGroup: '4', number: '0000004711001' } },
  { serial: '29', firstName: 'Dragan', lastName: 'Petrović', birthDate: '1990-10-03', sex: 'm', street: 'Hauptstraße 71', zip: '74542', city: 'Braunsbach', ...carpenter, start: `${y - 3}-05-01`, salary: 21_90, taxClass: 1, insurer: '67450665', taxIdNumber: '47135138720', iban: demoIban('62250030', 973_416), construction: { ...newConstruction(), wageGroup: '3', number: '0000004711002' }, parent: false },
  { serial: '44', firstName: 'Jannik', lastName: 'Braun', birthDate: '2001-01-22', sex: 'm', street: 'Im Brühl 16', ...ilshofen, ...carpenter, start: `${y - 1}-04-01`, jobTitle: 'Bauhelfer', activityKey: '321012111', salary: 17_40, taxClass: 1, insurer: '15027365', taxIdNumber: '47143058034', iban: demoIban('50010517', 974_522), construction: { ...newConstruction(), wageGroup: '1', number: '0000004711003' }, parent: false },
  { serial: '53', firstName: 'Petra', lastName: 'Holder', birthDate: '1972-08-19', sex: 'w', street: 'Crailsheimer Straße 52', ...ilshofen, start: `${y - 9}-01-01`, jobTitle: 'Bürokauffrau', department: 'Büro', salary: 1_740_00, week: [6, 6, 6, 6, 0, 0, 0], taxClass: 5, insurer: '67450665', taxIdNumber: '47150977346', activityKey: '714023212', hazardClass: '900', iban: demoIban('62290110', 975_628), construction: { ...newConstruction(), staff: 'clerk' } },
]

/** A carpentry the firm took over a few months ago, for wages only: fund, holiday accounts from the old program and short-time work. */
export function builderDemo(db: Db, y: number, userId: number, tools: BuilderTools): void {
  const end = demoEnd()
  const current = end.slice(0, 7)
  const from = [nextMonth(current, -3), `${y}-01`].sort().at(-1)!
  const id = createClient(db, { number: 10030, name: 'Zimmerei Holder GmbH', legalForm: 'gmbh', chart: 'skr03', profitMethod: 'bilanz', vatMethod: 'soll', vatPeriod: 'none', country: 'DE', state: 'BW', fiscalYearStart: `${y}-01-01`, taxNumber: '84/083/61002', taxOffice: '2884', street: 'Crailsheimer Straße 52', ...ilshofen, email: 'buero@zimmerei-holder.example', phone: '07904 5550330', contact: 'Petra Holder', industry: 'Zimmerei', bankName: 'VR Bank', iban: demoIban('62290110', 970_100), bic: 'GENODES1SHA', since: `${from}-01`, notes: 'Nur Lohnabrechnung. Die Buchführung macht der Betrieb selbst.' })
  const client = () => getClient(db, id)
  post(db, id, [{ date: `${y}-01-01`, amount: 25_000_00, side: 'S', account: '1200', contra: '0800', text: 'Bankguthaben', phase: 'open' }, { date: `${y}-01-01`, amount: 60_000_00, side: 'S', account: '1200', contra: '0860', text: 'Bankguthaben', phase: 'open' }], { userId, origin: 'opening' })
  // From 2027 on the last month is there as a file, the ones before were typed in.
  const last = nextMonth(current, -1)
  const filesFrom = last >= '2027-01' ? last : ''
  saveClientSetting(db, id, 'payroll', tools.settings(client(), {
    since: from, companyNumber: '99000100', instantReport: true, insurers: { '67450665': tools.insurer(1), '15027365': tools.insurer(2) },
    bg: { name: 'BG BAU', member: '55 0117 302', pin: '', classes: [{ nr: '100', name: 'Zimmerei', rate: 10.4 }, { nr: '900', name: 'Büro', rate: 0.5 }] }, construction: { ...noConstruction, fund: 'bau', account: '8100 4711', from, filesFrom },
  }))
  const people = crew(y).map((p, i) => createEmployee(db, id, tools.person(p), { number: i + 1, userId }))
  const [, stefan, dragan, jannik] = people as [number, number, number, number]
  const training = from.slice(5) > '08' ? `${y}-08-01` : `${y - 1}-08-01`
  createEmployee(db, id, tools.person({ serial: '61', firstName: 'Nele', lastName: 'Haag', birthDate: `${y - 18}-03-11`, sex: 'w', street: 'Gartenweg 9', ...ilshofen, kind: 'trainee', start: training, jobTitle: 'Auszubildende Zimmerin', department: 'Baustelle', activityKey: '333223113', hazardClass: '100', salary: 1_122_00, taxClass: 1, insurer: '67450665', taxIdNumber: '47158866451', iban: demoIban('62250030', 976_734), parent: false, construction: { ...newConstruction(), number: '0000004711004' } }), { userId })
  // Lives in Alsace and works on the site in Kehl every day.
  const commuter = { ...newCommuter('FR'), certificate: { received: true, office: 'Finanzamt Schwäbisch Hall', issued: `${last}-02`, from: `${last}-01`, until: `${y + 1}-12-31` }, note: 'Baustelle Kehl, täglich nach Hause' }
  createEmployee(db, id, tools.person({ serial: '70', firstName: 'Julien', lastName: 'Weber', birthDate: '1987-12-02', sex: 'm', street: 'Rue des Vosges 14', zip: '67000', city: 'Straßburg', country: 'FR', ...carpenter, start: `${last}-01`, salary: 21_90, taxClass: 1, insurer: '67450665', taxIdNumber: '47166755562', iban: demoIban('66490000', 977_840), parent: false, commuter, construction: { ...newConstruction(), wageGroup: '3', number: '0000004711005' } }), { userId })
  addMovement(db, id, { employeeId: people[4]!, month: last, nr: '2095', amount: 150_00, text: 'Prämie, netto zugesagt', userId })
  const before = Number(from.slice(5)) - 1
  for (const [employeeId, rate, lastDays, taken] of [[stefan, 24_10, 3, 14], [dragan, 21_90, 0, 12], [jannik, 17_40, 2, 11]] as const) {
    const gross = Math.round((520 / 3) * rate) * before
    const takenDays = Math.min(taken, Math.floor(before * 2.5))
    // Pay of a day: 14.25 % of the gross pay for 2.5 days a month.
    const day = Math.round((520 / 3) * rate * 0.057)
    saveHolidayCarry(db, client(), employeeId, y, { lastDays, lastPay: lastDays * day, days: before * 30, gross, minimum: 0, takenDays, takenPay: takenDays * day })
  }
  setAbsence(db, id, { employeeId: stefan, kind: 'vacation', start: `${from}-05`, end: `${from}-09`, userId })
  const months: string[] = []
  for (let m = from; m < current; m = nextMonth(m)) months.push(m)
  const lean = months.slice(-2)
  const seasonal = (m: string) => ['12', '01', '02', '03'].includes(m.slice(5))
  for (const [n, m] of lean.entries()) {
    const nr = seasonal(m) ? '6001' : '6000'
    addMovement(db, id, { employeeId: dragan, month: m, nr, quantity: n ? 48 : 40, userId })
    addMovement(db, id, { employeeId: jannik, month: m, nr, quantity: n ? 48 : 24, userId })
    // He fell ill just before the first month with short-time work: the health insurer pays the first days.
    if (!n) {
      const [start, end] = [addDays(`${m}-01`, -2), `${m}-05`]
      setAbsence(db, id, { employeeId: jannik, kind: 'sick', start, end, userId })
      addMovement(db, id, { employeeId: jannik, month: m, nr: '6002', quantity: 16, text: `${formatDate(`${m}-01`)} bis ${formatDate(end)}`, userId })
    }
  }
  const approval = { department: 'Baustelle', companyNumber: '99000100', kugNumber: 'K55501173', agency: 'Agentur für Arbeit Schwäbisch Hall-Tauberbischofsheim\nBahnhofstraße 18\n74523 Schwäbisch Hall', council: false, note: null }
  const normal = lean.filter((m) => !seasonal(m))
  if (normal[0]) saveCase(db, id, null, { ...approval, kind: 'normal', caseNumber: 'AA-1', start: `${normal[0]}-01`, end: endOfMonth(`${nextMonth(normal[0], 5)}-01`) }, userId)
  if (lean.some(seasonal)) saveCase(db, id, null, { ...approval, kind: 'seasonal', caseNumber: null, start: `${lean.find(seasonal)}-01`, end: null }, userId)
  if (!hasRates(from)) return
  tools.year(client(), from)
  for (const m of months) {
    const report = fundReport(db, client(), m)!
    if (report.due.due <= end && !(filesFrom && m >= filesFrom)) submitFundReport(db, client(), m, { ticket: null, date: `${report.due.due.slice(0, 8)}11`, userId })
  }
  // The first claim is paid, the second one still has to go out.
  const first = lean.length === 2 ? claims(db, client(), lean[0]!, lean[0]!)[0] : undefined
  if (first?.case) {
    submitClaim(db, client(), first.case.id, first.month, `${nextMonth(first.month)}-10`, userId)
    payClaim(db, client(), first.case.id, first.month, { date: `${nextMonth(first.month)}-24`, amount: first.sums.total })
    post(db, id, [{ date: `${nextMonth(first.month)}-24`, amount: first.sums.total, side: 'S', account: '1200', contra: '1544', text: 'Agentur für Arbeit, Kurzarbeitergeld' }], { userId, origin: 'manual' })
    // A name was wrong on the list, so the claim has to be corrected.
    changeEmployee(db, id, jannik, { firstName: 'Jannik Paul' }, { validFrom: employee(db, id, jannik).start, note: 'Vorname berichtigt', userId })
  }
}
