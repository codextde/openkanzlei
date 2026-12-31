import { addDays } from '../../../core/dates.ts'
import { isTaxId } from '../../../core/payroll/checks.ts'
import { noProof } from '../../../core/payroll/disabilityNoticeKinds.ts'
import { hasRates } from '../../../core/payroll/params.ts'
import type { RecordInput } from '../../../core/payroll/record.ts'
import { certificate } from '../../../core/payroll/reports.ts'
import { yearState } from '../../../core/payroll/slip.ts'
import { newPlace } from '../../../core/payroll/tariff.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { demoEnd, demoIban } from '../../demo.ts'
import { createClient, saveClientSetting } from '../clients/index.ts'
import { post } from '../ledger/service.ts'
import { Case, shared } from './compute.ts'
import type { BuilderTools } from './constructionDemo.ts'
import { saveProof, saveYear } from './disabilityNotice.ts'
import { savePayGapSettings } from './payGap.ts'
import { nextMonth } from './run.ts'
import { saveFundNotice } from './fundNotice.ts'
import { changeEmployee, createEmployee, employee, setAbsence } from './service.ts'
import { saveSurveySettings, submitSurvey, surveyMonth } from './survey.ts'
import { saveBonusPool } from './tariffBonus.ts'

const place = { zip: '74572', city: 'Blaufelden' }
/** First name, last name, sex, birthday, job, activity key, group, step, days of the week, tax class. */
const staff: [string, string, 'm' | 'w', string, string, string, string, number, number, number][] = [
  ['Gerd', 'Lindauer', 'm', '1971-05-20', 'Betriebsleiter', '262344411', 'E12', 5, 5, 3], ['Heike', 'Rommel', 'w', '1975-11-02', 'Kaufmännische Leiterin', '713944411', 'E11', 5, 5, 4],
  ['Oliver', 'Strecker', 'm', '1982-02-14', 'Netzplaner', '262344411', 'E10', 4, 5, 1], ['Nadja', 'Bühler', 'w', '1988-07-09', 'Netzplanerin', '262344412', 'E10', 3, 4, 4],
  ['Frank', 'Eberle', 'm', '1969-09-30', 'Netzmeister', '343933311', 'E9a', 6, 5, 3], ['Timo', 'Kraft', 'm', '1990-01-17', 'Elektroniker', '262622211', 'E7', 3, 5, 1],
  ['Marco', 'Seitz', 'm', '1986-12-05', 'Elektroniker', '262622211', 'E7', 5, 5, 4], ['Dennis', 'Wieland', 'm', '1997-04-23', 'Elektroniker', '262622211', 'E6', 2, 5, 1],
  ['Karl', 'Zimmer', 'm', '1966-06-11', 'Wassermeister', '343323311', 'E8', 6, 5, 3], ['Patrick', 'Hornung', 'm', '1993-03-28', 'Rohrnetzmonteur', '342122211', 'E6', 4, 5, 1],
  ['Sascha', 'Ott', 'm', '1984-10-19', 'Rohrnetzmonteur', '342122211', 'E6', 5, 5, 4], ['Jan', 'Kübel', 'm', '1999-08-01', 'Rohrnetzmonteur', '342122211', 'E5', 2, 5, 1],
  ['Birgit', 'Mack', 'w', '1968-01-25', 'Kundenberaterin', '921222212', 'E8', 6, 4, 5], ['Simone', 'Abel', 'w', '1981-09-13', 'Kundenberaterin', '921222211', 'E8', 4, 5, 4],
  ['Ines', 'Reuter', 'w', '1992-05-06', 'Kundenberaterin', '921222212', 'E6', 3, 3, 5], ['Laura', 'Fink', 'w', '1996-02-08', 'Kundenberaterin', '921222211', 'E6', 2, 5, 1],
  ['Jutta', 'Haas', 'w', '1970-12-21', 'Buchhalterin', '722133212', 'E9a', 5, 4, 4], ['Carina', 'Dorn', 'w', '1987-06-16', 'Buchhalterin', '722132211', 'E8', 3, 5, 1],
  ['Petra', 'Gall', 'w', '1973-08-27', 'Verbrauchsabrechnung', '714022212', 'E6', 6, 3, 5], ['Rolf', 'Maisch', 'm', '1965-04-04', 'Lagerist', '513122211', 'E5', 6, 5, 3], ['Erika', 'Stolz', 'w', '1967-10-10', 'Empfang', '714122212', 'E4', 6, 4, 4],
]
/** Water works: they brought their own pension fund. */
const water = (i: number) => i >= 8 && i < 12
/** A number with its check digit that belongs to nobody we know of. */
export function taxId(serial: number): string {
  for (let n = 0; ; n++) {
    const base = String(8_120_394_560 + serial * 1_000 + n)
    for (let d = 0; d < 10; d++) if (isTaxId(`${base}${d}`)) return `${base}${d}`
  }
}

/** The months before, as the other program paid them: the same pay without the yearly bonus. */
function carryOver(db: Db, clientId: number, people: number[], y: number, from: string): void {
  const all = shared(db, getClient(db, clientId))
  people.forEach((id, i) => {
    const person = new Case(all, { id, number: i + 1 })
    const { start } = person.record(from)
    const months = Number(from.slice(5)) - (start > `${y}-01-01` ? Number(start.slice(5, 7)) : 1)
    if (months <= 0) return
    const slip = person.slip(nextMonth(from, -1))
    const slips = Array.from({ length: months }, () => slip)
    db.insert('payCarry', { employeeId: id, clientId, year: y, data: JSON.stringify({ ...yearState(slips), lines: certificate(slips).lines }) })
  })
}

/** Works of a municipality, for wages only: TVöD with pension fund and yearly bonus, enough people for the notices of a larger employer. */
export function publicDemo(db: Db, y: number, userId: number, tools: BuilderTools): void {
  const current = demoEnd().slice(0, 7)
  const from = [nextMonth(current, -1), `${y}-01`].sort().at(-1)!
  const id = createClient(db, { number: 10031, name: 'Stadtwerke Kocherau GmbH', legalForm: 'gmbh', chart: 'skr03', profitMethod: 'bilanz', vatMethod: 'soll', vatPeriod: 'none', country: 'DE', state: 'BW', fiscalYearStart: `${y}-01-01`, taxNumber: '84/083/61010', taxOffice: '2884', street: 'Werkstraße 1', ...place, email: 'personal@stadtwerke-kocherau.example', phone: '07953 5550440', contact: 'Heike Rommel', industry: 'Strom- und Wasserversorgung', bankName: 'VR Bank', iban: demoIban('62290110', 980_100), bic: 'GENODES1SHA', since: `${from}-01`, notes: 'Nur Lohnabrechnung nach TVöD. Die Buchführung macht der Betrieb selbst.' })
  const client = () => getClient(db, id)
  post(db, id, [{ date: `${y}-01-01`, amount: 400_000_00, side: 'S', account: '1200', contra: '0800', text: 'Bankguthaben', phase: 'open' }], { userId, origin: 'opening' })
  saveClientSetting(db, id, 'payroll', tools.settings(client(), {
    since: from, companyNumber: '99000111', insurers: { '67450665': tools.insurer(1), '15027365': tools.insurer(2) },
    bg: { name: 'BG ETEM', member: '30 4471 902', pin: '', classes: [{ nr: '1101', name: 'Versorgung', rate: 1.9 }, { nr: '1900', name: 'Verwaltung', rate: 0.4 }] },
    publicPay: { yearly: true, care: false, funds: [{ id: 'k1', kind: 'vbl-west', name: '', member: '410 22 08', iban: demoIban('60050101', 5_120_440), from: null, until: null, rates: [], flatMonth: 92_03 },
      // The staff of the water works came with its own fund.
      { id: 'k2', kind: 'own', name: 'Zusatzversorgungskasse Auenland', member: '32 118', iban: demoIban('41650001', 5_880_121), from: `${y - 1}-01-01`, until: null, rates: [{ from: `${y - 1}-01`, levy: 4.5, levyOwn: 0, capital: 1.6, capitalOwn: 0, restructuring: 1.9 }], flatMonth: 89_48 }] },
  }))
  const people = staff.map(([firstName, lastName, sex, birthDate, jobTitle, activityKey, group, step, days, taxClass], i) => {
    const start = `${y - 2 - step * 2}-0${1 + (i % 9)}-01`
    const office = /^(7|9)/.test(activityKey)
    const record: RecordInput & { serial: string } = {
      serial: String(20 + i), firstName, lastName, sex, birthDate, street: `Amselweg ${i + 1}`, ...place, start, jobTitle, department: office ? 'Verwaltung' : 'Netz', week: [1, 2, 3, 4, 5, 6, 7].map((d) => (d <= days ? 7.8 : 0)), activityKey, hazardClass: office ? '1900' : '1101', taxClass, insurer: i % 3 ? '67450665' : '15027365', taxIdNumber: taxId(i), iban: demoIban('62250030', 981_000 + i * 97), parent: i % 4 !== 1,
      tariff: { ...newPlace('tvoed-vka', group, step, `${y - 1}-0${1 + (i % 9)}-01`), ...(water(i) ? { fund: 'k2' } : {}) }, ...(lastName === 'Maisch' ? { disability: { degree: 50, equal: false, until: null } } : {}),
    }
    return createEmployee(db, id, tools.person(record), { number: i + 1, userId })
  })
  const start = from.slice(5) > '08' ? `${y}-09-01` : `${y - 1}-09-01`
  const emma = createEmployee(db, id, tools.person({ serial: '62', firstName: 'Emma', lastName: 'Lang', birthDate: `${y - 18}-06-18`, sex: 'w', street: 'Amselweg 30', ...place, kind: 'trainee', start, jobTitle: 'Auszubildende Industriekauffrau', department: 'Verwaltung', week: [7.8, 7.8, 7.8, 7.8, 7.8, 0, 0], activityKey: '713023113', hazardClass: '1900', taxClass: 1, insurer: '67450665', taxIdNumber: taxId(40), iban: demoIban('62250030', 984_100), parent: false, tariff: newPlace('tvaoed', 'BBiG', 1, start) }), { number: 22, userId })
  // The youngest of them changes to the VBL inside a month.
  const jan = people[11]!
  changeEmployee(db, id, jan, { tariff: { ...employee(db, id, jan, `${from}-16`).tariff!, fund: 'k1' } }, { validFrom: `${from}-16`, note: 'Zusatzversorgung: VBL', userId })
  // Insured since the old fund law: above 1.133 times E 15, Stufe 6 an additional levy is due (§ 82 VBLS).
  const chief = createEmployee(db, id, tools.person({ serial: '48', firstName: 'Ulrike', lastName: 'Hahn', birthDate: '1968-07-12', sex: 'w', street: 'Amselweg 34', ...place, start: '1998-04-01', jobTitle: 'Geschäftsführerin', department: 'Verwaltung', week: [7.8, 7.8, 7.8, 7.8, 7.8, 0, 0], activityKey: '713944511', hazardClass: '1900', taxClass: 4, insurer: '15027365', taxIdNumber: taxId(22), iban: demoIban('62290110', 990_322), tariff: { ...newPlace('tvoed-vka', 'E15', 6, '2019-04-01'), extraLevy: true } }), { number: 23, userId })
  db.insert('payRecurring', { employeeId: chief, clientId: id, nr: '1310', amount: 1_900_00, start: `${from}-01`, text: 'Zulage Geschäftsführung' })
  // Ill for so long that the health insurer pays, with the top-up of the agreement; and a colleague before the birth of her child.
  const [ines, laura] = [people[14]!, people[15]!]
  setAbsence(db, id, { employeeId: ines, kind: 'sick', start: addDays(`${from}-14`, -42), end: addDays(demoEnd(), 30), userId })
  db.insert('payRecurring', { employeeId: ines, clientId: id, nr: '6031', rate: 41_20, start: `${from}-01`, text: 'Krankengeld laut Bescheinigung der Kasse' })
  setAbsence(db, id, { employeeId: laura, kind: 'maternity', start: `${current}-08`, end: addDays(`${current}-08`, 98), userId })
  const numbers = (list: number[], first: number) => Object.fromEntries(list.map((p, i) => [p, String(first + i * 9_173)]))
  saveFundNotice(db, client(), 'k1', { admission: '2104', version: '0110', file: 1, numbers: numbers([...people.filter((p, i) => !water(i) || p === jan), emma, chief], 48_310_227) })
  saveFundNotice(db, client(), 'k2', { admission: '', version: '', file: 1, numbers: numbers(people.filter((_, i) => water(i)), 7_104_418) })
  saveSurveySettings(db, id, { unit: '084127305', agreement: 1 })
  savePayGapSettings(db, id, { groups: {}, fullWeek: 39, criteria: 'Das Entgelt richtet sich nach dem TVöD (VKA). Die Eingruppierung folgt der Entgeltordnung nach der auszuübenden Tätigkeit, die Stufe der Zeit in der Entgeltgruppe.' })
  saveBonusPool(db, id, y, { percent: 2, base: 905_000_00, carry: null, mode: 'share', ratings: { [people[4]!]: 120, [people[13]!]: 120 } })
  saveProof(db, id, people[19]!, { ...noProof, office: 'VA', place: 'Schwäbisch Hall', reference: '45-2011/7731', from: `${y - 9}-03-01` })
  const earlier: Record<string, { all: number; training: number; except: number; filled: number }> = {}
  for (let m = `${y}-01`; m < from; m = nextMonth(m)) earlier[m] = { all: 22, training: 0, except: 0, filled: 1 }
  saveYear(db, id, y, { months: earlier, reference: 'IA 08-22 114' })
  if (!hasRates(from)) return
  carryOver(db, id, [...people, emma, chief], y, from)
  tools.year(client(), from)
  for (let m = from; m < current; m = nextMonth(m)) {
    const { due } = surveyMonth(db, client(), m)
    if (due <= demoEnd()) submitSurvey(db, id, m, due, userId)
  }
}
