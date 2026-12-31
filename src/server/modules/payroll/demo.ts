import { isBankDay } from '../../../core/bank/target.ts'
import { addDays, addMonths, endOfMonth, formatMonth, startOfMonth, weekday } from '../../../core/dates.ts'
import { newAbroad, newStay } from '../../../core/payroll/abroadKinds.ts'
import { makeSvNumber } from '../../../core/payroll/checks.ts'
import { hasRates, MINIJOB_CENTER } from '../../../core/payroll/params.ts'
import { payrollAccounts } from '../../../core/payroll/posting.ts'
import { newPartialRetirement } from '../../../core/payroll/partialRetirementKinds.ts'
import { newPension, newPensionAnswer, newPensionPart } from '../../../core/payroll/pensionKinds.ts'
import { kindKeys, type RecordInput } from '../../../core/payroll/record.ts'
import { newPlace } from '../../../core/payroll/tariff.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoEnd, demoIban, demoYear } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { saveClientSetting } from '../clients/index.ts'
import { fileByHand } from '../elster/sending.ts'
import { type Batch, commitBatch, post } from '../ledger/service.ts'
import { fileWageTax, monthGroups, statementDates, statements, submitStatement, wageTaxReturnOf } from './authorities.ts'
import { saveCarry } from './carry.ts'
import { saveCasualJob } from './casual.ts'
import { saveClearances } from './clearance.ts'
import { builderDemo, type BuilderTools } from './constructionDemo.ts'
import { crewDemo } from './crewDemo.ts'
import { saveDebtorStatement } from './debtorStatement.ts'
import { markPaid, type PlannedPayment, plannedPayments, socialPayments } from './payments.ts'
import { listNotices, submitNotice } from './notices.ts'
import { checkedMasterFile } from './masterData.ts'
import { listPensionNotices, submitPensionNotices } from './pensionNotices.ts'
import { publicDemo, taxId } from './publicDemo.ts'
import { answersDemo, recordsDemo, sideIncomeDemo, writtenDemo } from './recordsDemo.ts'
import { approveRun, lockRun, nextMonth } from './run.ts'
import { saveRequest, submitRequests } from './requests.ts'
import { newInbound } from '../../../core/payroll/inbound.ts'
import { addMovement, changeEmployee, createEmployee, setAbsence } from './service.ts'
import { type PayrollSettings, payrollSettings } from './settings.ts'
import { saveTariff } from './tariffApi.ts'

type Person = RecordInput & { serial: string }
const common = { nationality: 'DE', parent: true } as const
const person = ({ serial, ...p }: Person): RecordInput => ({ ...common, ...kindKeys[p.kind ?? 'employee'], elstamDate: `${nextMonth(demoEnd().slice(0, 7), -1)}-03`, ...p, svNumber: makeSvNumber('15', p.birthDate!, p.lastName[0]!, serial) })

const hall = { zip: '74523', city: 'Schwäbisch Hall' }
const hamburg = { city: 'Hamburg' }
const joiners = (y: number): Person[] => [
  { serial: '04', firstName: 'Jonas', lastName: 'Brandt', birthDate: '1974-05-11', sex: 'm', street: 'Klosterweg 3', ...hall, kind: 'owner', start: `${y - 6}-04-01`, jobTitle: 'Geschäftsführer', department: 'Leitung', salary: 6_200_00, costs: [{ nr: '300', percent: 100 }], taxClass: 3, childAllowance: 1, church: 'ev', taxIdNumber: '40817264370', iban: demoIban('62290110', 811_204), privateHealth: 612_40, privateCare: 48_90, email: 'jonas@tischlerei-brandt.example' },
  { serial: '51', firstName: 'Lea', lastName: 'Hofmann', birthDate: '1981-09-23', sex: 'w', street: 'Haller Weg 18', zip: '74532', city: 'Ilshofen', start: `${y - 5}-09-01`, jobTitle: 'Werkstattmeisterin', department: 'Werkstatt', salary: 4_250_00, costs: [{ nr: '100', percent: 100 }], taxClass: 1, church: 'rk', insurer: '67450665', taxIdNumber: '43928377114', activityKey: '223933311', hazardClass: '310', iban: demoIban('62250030', 822_310), parent: false, car: { plate: 'SHA-LH 81', listPrice: 32_940_00, km: 14, copay: 80_00 } },
  { serial: '12', firstName: 'Emre', lastName: 'Yildiz', birthDate: '1988-02-07', birthPlace: 'Heilbronn', birthCountry: 'DE', sex: 'm', street: 'Schulstraße 27', zip: '74545', city: 'Michelfeld', start: `${y - 4}-03-01`, jobTitle: 'Tischler', department: 'Montage', salary: 3_420_00, costs: [{ nr: '200', percent: 100 }], taxClass: 3, childAllowance: 2, insurer: '67450665', taxIdNumber: '47039488351', activityKey: '223423211', hazardClass: '310', iban: demoIban('62250030', 833_416), children: [{ name: 'Elif', birthDate: '2016-08-14' }, { name: 'Deniz', birthDate: '2019-11-02' }], bike: { listPrice: 2_499_00, extra: true } },
  { serial: '33', firstName: 'Lukas', lastName: 'Baumann', birthDate: '1995-12-19', sex: 'm', street: 'Neue Reifensteige 9', ...hall, start: `${y - 2}-10-01`, jobTitle: 'Tischler', department: 'Werkstatt', payKind: 'hourly', salary: 19_60, costs: [{ nr: '100', percent: 60 }, { nr: '200', percent: 40 }], taxClass: 1, insurer: '15027365', taxIdNumber: '50150608356', activityKey: '223422211', hazardClass: '310', iban: demoIban('50010517', 844_522), parent: false },
  { serial: '62', firstName: 'Sandra', lastName: 'Keller', birthDate: '1979-07-30', sex: 'w', street: 'Im Lehen 14', ...hall, start: `${y - 6}-05-01`, jobTitle: 'Bürokauffrau', department: 'Büro', salary: 1_680_00, week: [5, 5, 5, 5, 0, 0, 0], costs: [{ nr: '300', percent: 100 }], taxClass: 5, church: 'ev', insurer: '42938966', taxIdNumber: '53261720004', activityKey: '714023212', hazardClass: '900', iban: demoIban('62290110', 855_628), otherJobs: true, jobs: [{ employer: 'Weingut Hohenlohe GmbH', pay: 640_00, start: `${y - 1}-04-01` }] },
  { serial: '20', firstName: 'Finn', lastName: 'Wagner', birthDate: `${y - 18}-06-04`, sex: 'm', street: 'Gartenstraße 5', zip: '74538', city: 'Rosengarten', kind: 'trainee', start: `${y - 1}-09-01`, limitedUntil: `${y + 2}-08-31`, jobTitle: 'Auszubildender Tischler', department: 'Werkstatt', salary: 980_00, costs: [{ nr: '100', percent: 100 }], taxClass: 1, insurer: '67450665', taxIdNumber: '56372832748', activityKey: '223423113', hazardClass: '310', iban: demoIban('62250030', 866_734), parent: false },
  { serial: '57', firstName: 'Renate', lastName: 'Schuster', birthDate: '1969-03-15', sex: 'w', street: 'Badersklinge 2', ...hall, kind: 'minijob', start: `${y - 3}-02-01`, jobTitle: 'Reinigungskraft', department: 'Büro', salary: 450_00, week: [2, 0, 2, 0, 3, 0, 0], costs: [{ nr: '300', percent: 100 }], taxMode: 'flat2', insurer: '67450665', taxIdNumber: '59483949328', activityKey: '541012112', hazardClass: '900', hazardShares: [{ nr: '310', percent: 30 }], iban: demoIban('62250030', 877_840), contributionGroup: '6500' },
]
const coders = (y: number): Person[] => [
  { serial: '48', firstName: 'Svea', lastName: 'Harms', birthDate: '1986-10-28', sex: 'w', street: 'Clemens-Schultz-Straße 77', zip: '20359', ...hamburg, kind: 'owner', start: `${y - 2}-07-01`, jobTitle: 'Geschäftsführerin', salary: 4_900_00, taxClass: 1, taxIdNumber: '62595060702', iban: demoIban('20050550', 911_208), parent: false, privateHealth: 498_10, privateCare: 41_70, email: 'svea@nordlicht-software.example' },
  { serial: '09', firstName: 'Tim', lastName: 'Petersen', birthDate: '1991-04-16', sex: 'm', street: 'Methfesselstraße 31', zip: '20257', ...hamburg, start: `${y - 1}-02-01`, jobTitle: 'Softwareentwickler', salary: 5_200_00, taxClass: 1, insurer: '15027365', taxIdNumber: '65706172487', activityKey: '434144511', hazardClass: '100', iban: demoIban('20050550', 922_316), parent: false },
  { serial: '66', firstName: 'Aylin', lastName: 'Demir', birthDate: '1994-01-09', birthPlace: 'Hamburg', birthCountry: 'DE', sex: 'w', street: 'Bürgerweide 12', zip: '20535', ...hamburg, start: `${y - 1}-08-01`, jobTitle: 'Produktdesignerin', salary: 4_400_00, taxClass: 1, church: 'ev', insurer: '20013461', taxIdNumber: '68817285916', activityKey: '931044511', hazardClass: '100', iban: demoIban('10010010', 933_424), parent: false, timeCredit: { start: `${y}-01-01`, saving: 200_00 } },
  {
    serial: '37', firstName: 'Uwe', lastName: 'Behrens', birthDate: `${y - 61}-03-19`, sex: 'm', street: 'Tribünenweg 14', zip: '22111', ...hamburg, start: `${y - 2}-07-01`, jobTitle: 'Systemadministrator', salary: 2_700_00, week: [7.5, 7.5, 7.5, 7.5, 0, 0, 0], taxClass: 4, insurer: '15027365', taxIdNumber: '71830264450', activityKey: '433434212', hazardClass: '100', iban: demoIban('20050550', 944_532),
    partialRetirement: { ...newPartialRetirement(`${y}-01-01`, `${y + 1}-07-01`, `${y + 2}-12-31`, 30), security: 'Bankbürgschaft der Hamburger Sparkasse', shown: `${y}-07-10` },
  },
]

const settings = (client: Client, y: number, own: Partial<PayrollSettings>): PayrollSettings => ({ ...payrollSettings(client), since: `${y}-01`, contact: client.contact ?? '', phone: client.phone ?? '', taxAccount: { iban: demoIban('60050101', 2_884_000), debit: false }, ...own })
const insurer = (n: number, debit = false) => ({ iban: demoIban('60050101', 7_700_000 + n * 1111), debit })

function pay(db: Db, client: Client, all: PlannedPayment[], end: string, userId: number) {
  const bank = client.chart === 'skr03' ? '1200' : '1800'
  const a = payrollAccounts[client.chart]
  const list = all.filter((p) => p.date <= end && !p.done)
  for (const [date, paid] of Map.groupBy(list.filter((p) => !p.other), (p) => p.date)) markPaid(db, client, paid, paid.map((p) => p.ref), date, userId)
  const net = list.filter((p) => p.group === 'net')
  const rows = [
    ...(net.length ? [{ date: net[0]!.date, account: a.wages, amount: net.reduce((n, p) => n + p.amount, 0), text: `Sammelüberweisung ${net[0]!.text}` }] : []),
    ...list.filter((p) => p.group !== 'net').map((p) => ({ date: p.date, account: p.group === 'tax' ? a.tax : p.group === 'social' ? a.social : p.account!, amount: p.amount, text: p.group === 'claim' ? `Pfändung ${p.text.split(' ')[0]}` : p.group === 'plan' ? `${p.name}` : `${p.name} ${p.text.split(' ').slice(-3).join(' ')}` })),
  ]
  post(db, client.id, rows.map((r) => ({ date: r.date, amount: r.amount, side: 'H' as const, account: bank, contra: r.account, text: r.text.slice(0, 60) })), { origin: 'payroll', userId })
}

/** Some days on, or the last working day before that. */
function workday(date: string, days: number): string {
  let day = addDays(date, days)
  while (!isBankDay(day)) day = addDays(day, -1)
  return day
}

function year(db: Db, client: Client, y: number, userId: number, from = `${y}-01`) {
  // The program is older than the rates of the year: people and contracts, but no pay run.
  if (!hasRates(from)) return
  const end = demoEnd()
  const current = end.slice(0, 7)
  let count = 0
  const send = (month: string) => {
    const known = monthGroups(db, client, month)
    for (const s of statements(db, client, month, known)) {
      const date = workday(s.dates.due, -1)
      if (s.total && date <= end) submitStatement(db, client, month, s.insurer, { ticket: `BN${month.replace('-', '')}${s.insurer.slice(-4)}`, date, userId }, known)
    }
  }
  for (let month = from; month < current; month = nextMonth(month)) {
    const run = approveRun(db, client, month, { userId })
    lockRun(db, client, run.id, userId, true)
    const stamp = `${workday(run.payDate, -3)}T10:20:00.000Z`
    db.update('payRuns', run.id, { approvedAt: stamp, bookedAt: stamp, paidAt: stamp })
    send(month)
    pay(db, client, plannedPayments(db, client, run.id), end, userId)
    const tax = wageTaxReturnOf(db, client, month)
    if (tax.due > end) continue
    const date = workday(tax.due, -2 - (count++ % 3))
    const filing = fileWageTax(db, client, month, userId)
    db.update('filings', filing, { createdAt: `${date}T08:10:00.000Z` })
    fileByHand(db, client.id, filing, { date, ticket: `et${date.replaceAll('-', '')}${String(40_117 + count * 523).padStart(9, '0')}` }, userId)
    db.run('UPDATE filingLog SET at = ? WHERE filingId = ?', [`${date}T08:25:00.000Z`, filing])
  }
  // The statement for the open month goes out before the wages are final.
  send(current)
  if (workday(statementDates(current).due, -1) <= end) pay(db, client, socialPayments(db, client, current), end, userId)
  for (const n of listNotices(db, client)) if (n.state === 'open' && n.due <= end && n.gaps.length === 0) submitNotice(db, client, n.id, { ticket: `SV${n.due.replaceAll('-', '')}${n.id}`, date: workday(n.due, -4), userId })
  const lockBefore = addMonths(startOfMonth(end), -1)
  for (const batch of db.all<Batch>(`SELECT * FROM batches WHERE clientId = ? AND origin = 'payroll' AND status = 'open' AND "end" < ? ORDER BY start, id`, [client.id, lockBefore])) commitBatch(db, client.id, batch.id, userId)
}

/** The last locked month, or the wanted one when that is over already: the demo is built on any day. */
const locked = (wanted: string): string => [wanted, nextMonth(demoEnd().slice(0, 7), -1)].sort()[0]!

const mondayOf = (date: string): string => addDays(date, 1 - weekday(date))

/** An own pay table, so far for one new joiner. */
function tableDemo(db: Db, clientId: number, y: number, userId: number) {
  const groups = { Helfer: [2_620_00, 2_710_00, 2_800_00], Geselle: [2_980_00, 3_120_00, 3_290_00], Vorarbeiter: [3_560_00, 3_720_00, 3_900_00] }
  const version = (from: string, factor: number) => ({ from, to: null, hours: 40, amounts: Object.fromEntries(Object.entries(groups).map(([g, row]) => [g, row.map((a) => Math.round((a * factor) / 100) * 100)])), allowances: [{ name: 'Montagezulage', groups: ['Geselle', 'Vorarbeiter'], amount: 80_00, percent: null }] })
  const id = saveTariff(db, clientId, null, { name: 'Haustarif Werkstatt', unit: 'month', groups: Object.keys(groups), steps: [{ months: [24, 36, null] }], stepFrom: 'month', up: 'same', timeUp: 'restart', versions: [version(`${y}-01-01`, 1), version(`${y + 1}-01-01`, 1.03)] }, userId)
  createEmployee(db, clientId, person({ serial: '71', firstName: 'Mara', lastName: 'Vogt', birthDate: '1999-11-08', sex: 'w', street: 'Am Ripperg 6', ...hall, start: `${locked(`${y}-10`)}-01`, jobTitle: 'Tischlerin', department: 'Werkstatt', costs: [{ nr: '100', percent: 100 }], taxClass: 1, insurer: '67450665', taxIdNumber: '71538204942', activityKey: '223422211', hazardClass: '310', iban: demoIban('62250030', 888_951), parent: false, tariff: newPlace(`own:${id}`, 'Geselle', 1, `${y}-01-01`) }), { userId })
}

/** A former journeyman with a pension from the firm, and the answer of his health insurer. */
function pensionDemo(db: Db, clientId: number, y: number, userId: number) {
  const start = `${locked(`${y}-03`)}-01`
  const pension = { ...newPension(start), list: [{ ...newPensionPart(start, 'BR-1'), amount: 420_00, firstMonth: 420_00, extras: 210_00, answer: { ...newPensionAnswer(), ref: 'VB 4410 27' } }] }
  const id = createEmployee(db, clientId, person({ serial: '26', firstName: 'Walter', lastName: 'Kübler', birthDate: `${y - 67}-01-24`, sex: 'm', street: 'Tullauer Höhe 8', ...hall, kind: 'companyPension', start, costs: [{ nr: '300', percent: 100 }], taxClass: 3, church: 'ev', insurer: '67450665', taxIdNumber: '73619402883', iban: demoIban('62250030', 899_157), pension }), { userId })
  if (demoEnd() >= `${y}-11`) addMovement(db, clientId, { employeeId: id, month: `${y}-11`, nr: '1620', amount: 210_00, text: 'Weihnachtsgeld', userId })
  // The widow of a former foreman gets a small pension once a quarter: 150.00 a month stay below the limit of § 226 Abs. 2 SGB V.
  const widow = { ...newPension(start), list: [{ ...newPensionPart(start, 'BR-2'), kind: 'survivor' as const, amount: 150_00, firstMonth: 150_00, taxYear: 2012, rhythm: { months: 3 as const, pays: 3, advance: false }, answer: newPensionAnswer() }] }
  createEmployee(db, clientId, person({ serial: '27', firstName: 'Elfriede', lastName: 'Rapp', birthDate: `${y - 74}-06-09`, sex: 'w', street: 'Neue Reifensteige 14', ...hall, kind: 'companyPension', start, costs: [{ nr: '300', percent: 100 }], taxClass: 1, church: 'rk', insurer: '67450665', taxIdNumber: '58203914264', iban: demoIban('62250030', 899_163), pension: widow }), { userId })
}

/** Certificates of a small firm: a child was ill, an insurer asks about a second job, and a job abroad comes up. */
function requestsDemo(db: Db, client: Client, y: number, userId: number, { emre, sandra, ill }: { emre: number; sandra: number; ill: { start: string; end: string } }) {
  const child = saveRequest(db, client, { employeeId: emre, kind: 'childSick', ...ill, data: { workedFirstDay: false, paidLeave: '3', paidDaysYear: 0, once: 'J' } }, userId)
  const sent = workday([`${nextMonth(ill.end.slice(0, 7))}-05`, demoEnd()].sort()[0]!, 0)
  if (hasRates(ill.end)) submitRequests(db, client, [child], { date: sent, ticket: `EEL${sent.replaceAll('-', '')}${child}`, userId })
  const last = locked(`${y}-11`)
  saveRequest(db, client, { employeeId: sandra, kind: 'multi', start: `${[nextMonth(last, -2), `${y}-01`].sort()[1]!}-01`, end: endOfMonth(`${last}-01`), data: { asked: workday([`${nextMonth(last)}-08`, demoEnd()].sort()[0]!, 0) } }, userId)
  const abroadFrom = mondayOf(addDays(demoEnd(), 42))
  const abroad = { country: 'AT', activity: '22323', noFixed: false, place: 'Hotel Seeblick, Umbau', street: 'Seepromenade 5', zip: '6900', city: 'Bregenz', earlier: false, leased: false, replaces: false, insuredBefore: true, bound: true, turnover: true, staff: true, legalForm: '1', sector: '6' }
  saveRequest(db, client, { employeeId: emre, kind: 'a1', start: abroadFrom, end: addDays(abroadFrom, 18), data: abroad }, userId)
}

/** A colleague from the sister company in Vienna: paid and insured there, taxed here, and Nordlicht bears the tax. */
function sentDemo(db: Db, clientId: number, y: number, userId: number) {
  const month = locked(`${y}-11`)
  const inbound = { ...newInbound('AT', `${month}-01`, endOfMonth(`${nextMonth(month, 7)}-01`)), employer: 'Donau Digital GmbH, Wien', related: true, bears: 'host' as const, establishment: 'no' as const, proof: true, note: 'Aufbau der Schnittstelle zum gemeinsamen Produkt' }
  const id = createEmployee(db, clientId, person({ serial: '82', firstName: 'Eva', lastName: 'Hofer', birthDate: '1992-05-21', sex: 'w', street: 'Bramfelder Straße 90', zip: '22305', ...hamburg, start: inbound.start, end: inbound.end, endReason: 'limited', limitedUntil: inbound.end, jobTitle: 'Softwarearchitektin', salary: 0, taxClass: 1, taxIdNumber: '64827193109', activityKey: '434144513', hazardClass: '100', iban: demoIban('20050550', 955_640), parent: false, inbound, netPay: 'tax' }), { userId })
  for (const m of [month, nextMonth(month)]) addMovement(db, clientId, { employeeId: id, month: m, nr: '1655', amount: 5_100_00, text: 'Lohn aus Wien', userId })
}

/** Three months of help with a customer project are over: he needs the certificate for the Agentur für Arbeit. */
function leaverDemo(db: Db, clientId: number, y: number, userId: number): number {
  const last = locked(`${y}-10`)
  const first = [nextMonth(last, -2), `${y}-01`].sort()[1]!
  return createEmployee(db, clientId, person({ serial: '74', firstName: 'Malte', lastName: 'Kröger', birthDate: '1997-08-30', sex: 'm', street: 'Eiffestraße 412', zip: '20537', ...hamburg, start: `${first}-01`, end: endOfMonth(`${last}-01`), endReason: 'limited', limitedUntil: endOfMonth(`${last}-01`), jobTitle: 'Softwaretester', department: 'Entwicklung', salary: 3_900_00, taxClass: 1, insurer: '15027365', taxIdNumber: '47283169042', activityKey: '433234413', hazardClass: '100', iban: demoIban('20050550', 912_774) }), { userId })
}
/** Three years in Lyon are too long for a posting: an exception agreement keeps German law. Ten weeks with a customer in Boston go by the treaty with the USA. */
function agreementDemo(db: Db, client: Client, { aylin, malte, tim }: { aylin: number; malte: number; tim: number }, userId: number) {
  const { start, end } = db.all<{ start: string; end: string }>('SELECT start, "end" FROM employees WHERE id = ?', [malte])[0]!
  saveRequest(db, client, { employeeId: malte, kind: 'work', start: end, end, data: { endedBy: '0', limited: 'J', limitedWritten: true, limitedSigned: workday(start, -20), limitedFirst: end, goingOn: false, benefits: 'N', settled: true, long: false } }, userId)
  const from = `${nextMonth(demoEnd().slice(0, 7), 3)}-01`
  const lyon = { country: 'FR', activity: '93104', place: 'Alpes Design SARL', street: 'Rue de la Part-Dieu 40', zip: '69003', city: 'Lyon', contract: '2', insuredBefore: true, duties: true, pension: true, counts: false, replaces: false, earlier: false, total: false, group: true, turnover: true, staff: true, legalForm: '1', consent: true, voluntary: false, agent: false, reason: 'Aufbau des Büros in Lyon mit den Entwürfen aus Hamburg', email: 'personal@nordlicht-software.example' }
  saveRequest(db, client, { employeeId: aylin, kind: 'exception', start: from, end: endOfMonth(`${nextMonth(from.slice(0, 7), 35)}-01`), data: lyon }, userId)
  const boston = { country: 'US', carrier: false, service: '4', included: true, claim: '1', insuredBefore: true, noReturn: false, limit: '2', before: false, group: false, local: false, recent: false, noFixed: false, onShip: false, place: 'Harbor Analytics Inc.', street: '100 Example Street', zip: '02110', city: 'Boston', leased: false, legalForm: '1', agent: false }
  const flight = addDays(mondayOf(from), -35)
  saveRequest(db, client, { employeeId: tim, kind: 'sva', start: flight, end: addDays(flight, 67), data: boston }, userId)
}

/** Presents the software at fairs and in films, on single days: unständig by profession. Months without a job have no pay slip. */
function casualDemo(db: Db, clientId: number, y: number, userId: number) {
  const id = createEmployee(db, clientId, person({ serial: '83', firstName: 'Runa', lastName: 'Voß', birthDate: '1989-06-21', sex: 'w', street: 'Sillemstraße 19', zip: '20257', ...hamburg, kind: 'casual', start: `${y}-01-01`, jobTitle: 'Moderatorin für Messen und Videos', salary: 0, taxClass: 1, insurer: '15027365', taxIdNumber: taxId(83), activityKey: '943034313', hazardClass: '100', iban: demoIban('20050550', 955_641) }), { userId })
  const jobs: [month: string, week: string, days: number, pay: number, text: string][] = [
    ['02', '10', 2, 1_300_00, 'Produktvideo'], ['04', '14', 3, 2_350_00, 'Messe'], ['06', '09', 1, 680_00, 'Kundentag'], ['06', '23', 1, 680_00, 'Produktvideo'], ['09', '15', 3, 2_350_00, 'Messe'], ['09', '29', 2, 1_300_00, 'Produktvideo'], ['11', '10', 2, 1_300_00, 'Kundentag'], ['12', '08', 2, 1_300_00, 'Produktvideo'],
  ]
  for (const [month, week, days, pay, text] of jobs) {
    const from = addDays(mondayOf(`${y}-${month}-${week}`), 1)
    if (from.slice(0, 7) <= demoEnd().slice(0, 7)) saveCasualJob(db, clientId, { employeeId: id, from, to: addDays(from, days - 1), hours: days * 8, pay, text }, { userId })
  }
}

export function demo(db: Db): void {
  checkedMasterFile(db)
  const y = demoYear()
  const chief = db.value<number>("SELECT id FROM users WHERE email = 'demo@openkanzlei.example'")!
  const wages = db.value<number>("SELECT id FROM users WHERE email = 'clara@openkanzlei.example'")!

  const brandt = demoClient(db, 'brandt')
  saveClientSetting(db, brandt.id, 'payroll', settings(brandt, y, {
    companyNumber: '99000014', payerNumber: '10700014', insurers: { '67450665': insurer(1), '15027365': insurer(2), '42938966': insurer(3), [MINIJOB_CENTER]: insurer(4, true) }, instantReport: false,
    bg: { name: 'Berufsgenossenschaft Holz und Metall', member: '4711 0815', pin: '', classes: [{ nr: '310', name: 'Tischlerei', rate: 4.72 }, { nr: '900', name: 'Büro und Verwaltung', rate: 0.48 }] },
  }))
  recordsDemo(db, brandt.id, { office: '52742028', firm: '307182649055001', branch: '43320', contact: 'Johanna Sommer', phone: '0791 5550100' })
  const [, lea, emre, lukas, sandra, finn, renate] = joiners(y).map((p, i) => createEmployee(db, brandt.id, person(p), { number: i + 1, userId: chief })) as [number, number, number, number, number, number, number]
  changeEmployee(db, brandt.id, emre, { salary: 3_560_00 }, { validFrom: `${y}-07-01`, note: 'Lohnerhöhung', userId: chief })
  changeEmployee(db, brandt.id, finn, { salary: 1_060_00 }, { validFrom: `${y}-09-01`, note: 'Zweites Ausbildungsjahr', userId: chief })
  changeEmployee(db, brandt.id, emre, { insurer: '15027365' }, { validFrom: `${demoEnd().slice(0, 7)}-01`, note: 'Krankenkasse gewechselt', userId: chief })
  db.insert('payPlans', { employeeId: lea, clientId: brandt.id, kind: 'vwl', provider: 'Bausparkasse Kocherland', contract: 'VL 88 412', employee: 13_41, employer: 26_59, start: `${y - 2}-01-01`, iban: demoIban('60050101', 512_880) })
  db.insert('payPlans', { employeeId: sandra, clientId: brandt.id, kind: 'insurance', provider: 'Hohenloher Lebensversicherung', contract: 'DV 2207 91', employee: 80_00, employer: 12_00, start: `${y - 3}-01-01`, iban: demoIban('60050101', 512_990) })
  // Last year in the program used before: one-time pay until March may belong there.
  saveCarry(db, brandt.id, lea, y - 1, { svDays: 360, counted: { kv: 50_400_00, pv: 50_400_00, rvAlv: 50_400_00 }, taxRegular: 49_800_00, taxOnce: 600_00, pensionTaxFree: 0, pensionSvFree: 0, lines: {} }, chief)
  const claim = db.insert('payClaims', { employeeId: lukas, clientId: brandt.id, kind: 'normal', creditor: 'Autohaus Reber GmbH', reference: '4 M 1187/26', served: `${y}-08-18`, total: 1_840_00, dependants: 0, start: `${y}-08-18`, iban: demoIban('62250030', 611_207) })
  saveDebtorStatement(db, brandt.id, claim, { address: { name: 'Autohaus Reber GmbH', contact: null, street: 'Daimlerstraße 14', zip: '74523', city: 'Schwäbisch Hall' }, month: `${y}-08`, recognized: true, reason: null, others: null, note: null })
  for (const id of [lea, emre, lukas, sandra]) db.insert('payRecurring', { employeeId: id, clientId: brandt.id, nr: '2000', amount: id === sandra ? 300_00 : 600_00, months: '11', start: `${y}-01-01` })
  const overtime: [number, string, number][] = [[lukas, '03', 6], [emre, '04', 9.5], [lukas, '04', 4], [emre, '06', 7], [lukas, '09', 8.5], [emre, '10', 11], [lukas, '11', 5.5], [emre, '12', 6.5], [lukas, '12', 3]]
  for (const [employeeId, m, quantity] of overtime) addMovement(db, brandt.id, { employeeId, month: `${y}-${m}`, nr: '1100', quantity, userId: chief })
  const monday = mondayOf(`${locked(`${y}-10`)}-14`)
  const ill = { start: monday, end: addDays(monday, 1) }
  setAbsence(db, brandt.id, { employeeId: emre, kind: 'childSick', ...ill, userId: chief })
  tableDemo(db, brandt.id, y, chief)
  pensionDemo(db, brandt.id, y, chief)
  year(db, demoClient(db, 'brandt'), y, wages)
  const payer = demoClient(db, 'brandt')
  const reported = listPensionNotices(db, payer).filter((n) => n.state === 'open' && n.day < `${demoEnd().slice(0, 7)}-01`)
  for (const n of reported) submitPensionNotices(db, payer, [n.id], { ticket: `ZM${n.day.replaceAll('-', '')}${n.id}`, date: workday(n.day, 3), userId: wages })
  requestsDemo(db, payer, y, wages, { emre, sandra, ill })
  // The town wants the proof with every offer.
  saveClearances(db, payer, { insurers: ['67450665'], rhythm: '3', start: `${nextMonth(demoEnd().slice(0, 7))}-01`, english: false })
  sideIncomeDemo(db, payer, renate, locked(`${y}-11`), wages)
  writtenDemo(db, payer.id, wages)
  answersDemo(db, payer.id, { asked: lea, joined: emre }, wages)
  // Handed in late: the next run pays it as a correction.
  addMovement(db, brandt.id, { employeeId: emre, month: nextMonth(demoEnd().slice(0, 7), -1), nr: '1100', quantity: 4, text: 'Nachgereicht', userId: chief })

  const nordlicht = demoClient(db, 'nordlicht')
  saveClientSetting(db, nordlicht.id, 'payroll', settings(nordlicht, y, { companyNumber: '99000025', insurers: { '15027365': insurer(2), '20013461': insurer(5) }, bg: { name: 'Verwaltungs-Berufsgenossenschaft', member: '90 2231 774', pin: '', classes: [{ nr: '100', name: 'Softwareentwicklung', rate: 0.42 }] } }))
  const [, tim, aylin] = coders(y).map((p, i) => createEmployee(db, nordlicht.id, person(p), { number: i + 1, userId: chief })) as [number, number, number]
  db.insert('payPlans', { employeeId: aylin, clientId: nordlicht.id, kind: 'insurance', provider: 'Alster Lebensversicherung', contract: 'DV 71 0094', employee: 150_00, employer: 22_50, start: `${y - 1}-10-01`, iban: demoIban('20050550', 733_120) })
  addMovement(db, nordlicht.id, { employeeId: tim, month: `${y}-06`, nr: '2030', amount: 1_500_00, text: `Projektprämie ${formatMonth(`${y}-05`)}`, userId: chief })
  changeEmployee(db, nordlicht.id, aylin, { insurer: '15027365' }, { validFrom: `${y}-02-01`, note: 'Krankenkasse gewechselt', userId: chief })
  // Two weeks with a customer in Vienna, and a long project in Copenhagen next year whose papers are still missing.
  const vienna = { ...newStay(`${y}-05-04`, `${y}-05-15`), bears: 'home' as const, establishment: 'no' as const, proof: true, note: 'Einführung beim Kunden in Wien' }
  const copenhagen = { ...newStay(`${y + 1}-02-01`, `${y + 1}-11-30`), country: 'DK', bears: 'home' as const, establishment: 'no' as const, weekendsHome: true, tax: 'treaty' as const, hypoTax: true, note: 'Projekt beim Kunden in Kopenhagen' }
  changeEmployee(db, nordlicht.id, tim, { abroad: newAbroad([vienna, copenhagen]) }, { validFrom: `${y}-05-01`, note: 'Auslandseinsätze eingetragen', userId: chief })
  sentDemo(db, nordlicht.id, y, chief)
  const malte = leaverDemo(db, nordlicht.id, y, chief)
  // A lawyer who pays into the scheme of the bar instead of the pension insurance.
  createEmployee(db, nordlicht.id, person({ serial: '58', firstName: 'Nora', lastName: 'Lindner', birthDate: '1990-03-14', sex: 'w', street: 'Osterstraße 88', zip: '20259', ...hamburg, start: `${y}-09-01`, jobTitle: 'Syndikusrechtsanwältin', salary: 2_800_00, week: [5, 5, 5, 5, 0, 0, 0], taxClass: 1, insurer: '15027365', taxIdNumber: taxId(58), activityKey: '731244511', hazardClass: '100', iban: demoIban('20050550', 955_640), parent: false, contributionGroup: '1011', pensionFund: 520_80, pensionFundOffice: '15189710', pensionFundNumber: '40718 0786' }), { userId: chief })
  recordsDemo(db, nordlicht.id, { office: '15250094', firm: '519204733688001', form: '35101', branch: '62010', contact: 'Johanna Sommer', phone: '0791 5550100' })
  casualDemo(db, nordlicht.id, y, chief)
  year(db, demoClient(db, 'nordlicht'), y, wages)
  agreementDemo(db, demoClient(db, 'nordlicht'), { aylin, malte, tim }, wages)
  const tools: BuilderTools = { person, insurer, settings: (client, own) => settings(client, y, own), year: (client, from) => year(db, client, y, wages, from) }
  builderDemo(db, y, chief, tools)
  publicDemo(db, y, chief, tools)
  crewDemo(db, y, chief, tools)
}
