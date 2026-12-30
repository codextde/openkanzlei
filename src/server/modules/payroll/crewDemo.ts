import type { RecordInput } from '../../../core/payroll/record.ts'
import { newConstruction, noConstruction } from '../../../core/payroll/constructionRates.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { demoEnd, demoIban } from '../../demo.ts'
import { createClient, saveClientSetting } from '../clients/index.ts'
import { post } from '../ledger/service.ts'
import type { BuilderTools } from './constructionDemo.ts'
import { recordsDemo } from './recordsDemo.ts'
import { nextMonth } from './run.ts'
import { createEmployee } from './service.ts'
import type { PayrollSettings } from './settings.ts'

type Person = RecordInput & { serial: string }
interface Firm {
  number: number
  name: string
  place: { street: string; zip: string; city: string }
  state: string
  tax: [number: string, office: string]
  contact: string
  phone: string
  email: string
  industry: string
  unit: { office: string; firm: string }
  settings: (from: string, tools: BuilderTools) => Partial<PayrollSettings>
  crew: (y: number) => Person[]
}
const hall = { zip: '74523', city: 'Schwäbisch Hall' }
const hamburg = { zip: '22767', city: 'Hamburg' }
const painter = { ...hall, department: 'Baustelle', payKind: 'hourly' as const, hazardClass: '100' }
const sailor = { ...hamburg, department: 'MS Levensau', hazardClass: '10' }
const firms: Firm[] = [
  {
    number: 10032, name: 'Malerbetrieb Sturm GmbH', place: { street: 'Steinbacher Straße 44', ...hall }, state: 'BW', tax: ['84/083/61028', '2884'], contact: 'Ralf Sturm', phone: '0791 5550460', email: 'buero@maler-sturm.example', industry: 'Maler und Lackierer',
    unit: { office: '14066582', firm: '204771935586001' },
    settings: (from, tools) => ({
      companyNumber: '99000202', instantReport: true, insurers: { '67450665': tools.insurer(1) }, bg: { name: 'BG BAU', member: '55 0229 814', pin: '40718', classes: [{ nr: '100', name: 'Malerarbeiten', rate: 6.2 }] },
      construction: { ...noConstruction, fund: 'maler', account: '77 410 925', from, trade: 'maler' },
    }),
    crew: (y) => [
      { serial: '14', firstName: 'Anton', lastName: 'Reiss', birthDate: '1979-09-12', sex: 'm', street: 'Mauerstraße 9', ...painter, start: `${y - 8}-04-01`, jobTitle: 'Maler und Lackierer', activityKey: '332122211', salary: 20_40, taxClass: 3, childAllowance: 1, children: [{ name: 'Tom', birthDate: `${y - 9}-05-03` }], insurer: '67450665', taxIdNumber: '47191273155', iban: demoIban('62250030', 981_204), construction: { ...newConstruction(), number: '3 118 402', holidayDays: 30 }, minWageGroup: 'gelernt' },
      { serial: '58', firstName: 'Milena', lastName: 'Kovač', birthDate: '1996-04-27', sex: 'w', street: 'Heimbacher Gasse 21', ...painter, start: `${y - 2}-03-01`, jobTitle: 'Malerin und Lackiererin', activityKey: '332123211', salary: 18_60, taxClass: 1, insurer: '67450665', taxIdNumber: '47204183623', iban: demoIban('50010517', 981_415), construction: { ...newConstruction(), number: '3 402 771', holidayDays: 28 }, minWageGroup: 'gelernt' },
    ],
  },
  {
    number: 10033, name: 'Reederei Ahrens GmbH', place: { street: 'Große Elbstraße 212', ...hamburg }, state: 'HH', tax: ['46/704/01206', '2246'], contact: 'Birte Ahrens', phone: '040 5550770', email: 'crew@reederei-ahrens.example', industry: 'Seeschifffahrt',
    unit: { office: '99011352', firm: '318840276650001' },
    settings: (_, tools) => ({
      companyNumber: '99000207', insurers: { '15027365': tools.insurer(2) }, bg: { name: 'BG Verkehr, Seeschifffahrt', member: '70 118 226', pin: '40718', classes: [{ nr: '10', name: 'Frachtschiffe', rate: 4.1 }] },
    }),
    crew: (y) => [
      { serial: '11', firstName: 'Hinnerk', lastName: 'Ahlers', birthDate: '1984-03-08', sex: 'm', street: 'Bernadottestraße 87', ...sailor, start: `${y - 6}-02-01`, jobTitle: 'Nautischer Wachoffizier', activityKey: '524134511', salary: 5_900_00, taxClass: 1, insurer: '15027365', taxIdNumber: '47236509147', iban: demoIban('20050550', 982_117), sea: { job: '02', insurance: '20', ship: '40', licence: '16', key: '0038', taxKept: true } },
      { serial: '63', firstName: 'Levke', lastName: 'Thomsen', birthDate: '1993-06-21', sex: 'w', street: 'Lippmannstraße 53', ...sailor, start: `${y - 3}-08-01`, jobTitle: 'Schiffsmechanikerin', activityKey: '252423211', salary: 4_250_00, taxClass: 5, insurer: '15027365', taxIdNumber: '47268135075', iban: demoIban('20050550', 982_328), sea: { job: '31', insurance: '20', ship: '40', licence: '00', key: '1465', taxKept: true } },
    ],
  },
]

/** Two small firms for wages only, since last month: painters with their fund, and a shipping company that keeps the wage tax of its crew. */
export function crewDemo(db: Db, y: number, userId: number, tools: BuilderTools): void {
  const from = [nextMonth(demoEnd().slice(0, 7), -1), `${y}-01`].sort().at(-1)!
  for (const f of firms) {
    const [taxNumber, taxOffice] = f.tax
    const id = createClient(db, {
      number: f.number, name: f.name, legalForm: 'gmbh', chart: 'skr03', profitMethod: 'bilanz', vatMethod: 'soll', vatPeriod: 'none', country: 'DE', state: f.state, fiscalYearStart: `${y}-01-01`, taxNumber, taxOffice, ...f.place,
      email: f.email, contact: f.contact, phone: f.phone, industry: f.industry, bankName: 'Sparkasse', iban: demoIban('62250030', 980_000 + f.number), since: `${from}-01`, notes: 'Nur Lohnabrechnung. Die Buchführung macht der Betrieb selbst.',
    })
    post(db, id, [{ date: `${y}-01-01`, amount: 80_000_00, side: 'S', account: '1200', contra: '0800', text: 'Bankguthaben', phase: 'open' }], { userId, origin: 'opening' })
    saveClientSetting(db, id, 'payroll', tools.settings(getClient(db, id), { since: from, ...f.settings(from, tools) }))
    recordsDemo(db, id, { ...f.unit, contact: 'Johanna Sommer', phone: '0791 5550100' })
    f.crew(y).forEach((p, i) => createEmployee(db, id, tools.person(p), { number: i + 1, userId }))
    tools.year(getClient(db, id), from)
  }
}
