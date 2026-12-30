import type { EntryInput } from '../../../core/ledger/types.ts'
import type { Db } from '../../db.ts'
import { getClient } from '../../access.ts'
import { demoEnd, demoIban, demoYear } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { addFiscalYear, createClient } from '../clients/index.ts'
import { savePartnerEntry } from '../closing/partnerBooks.ts'
import { saveShareholder, type ShareholderInput } from '../closing/shareholders.ts'
import { fiscalYearsOf } from './books.ts'
import { post } from '../ledger/service.ts'
import type { Data } from './forms/types.ts'
import type { ReturnRow } from './store.ts'
import type { ReturnStatus } from './states.ts'

type Start = (owner: Client, year: number, kind: ReturnRow['kind'], status: ReturnStatus, userId: number | null, edit?: (data: Data) => void) => number
const euro = (n: number) => Math.round(n * 100)
const person: ShareholderInput = { name: '', firstName: null, role: 'unlimited', person: 'natural', manager: false, numerator: 1, denominator: 2, nominal: null, advance: 0, interest: 0, capitalAccount: null, privateAccounts: [], loanAccount: null, taxNumber: null, taxId: null, street: null, zip: null, city: null, since: null, until: null }

/** A wind farm whose first loss is larger than the limited partner's contribution, and a family that lets a house and has money in the bank. */
export function demoPartnerships(db: Db, kern: Client, start: Start, userId: number | null): void {
  const y = demoYear()
  const found = (more: Pick<Client, 'number' | 'name' | 'legalForm' | 'profitMethod' | 'taxNumber' | 'tradeTaxRate' | 'industry' | 'email' | 'iban'>): Client => {
    const id = createClient(db, { chart: 'skr03', vatMethod: 'soll', vatPeriod: 'quarter', state: 'BW', street: 'Lindenweg 5', zip: '74545', city: 'Michelfeld', contact: 'Thomas Kern', taxOffice: '2884', bankName: 'VR Bank', bic: 'GENODES1SHA', fiscalYearStart: `${y - 1}-01-01`, since: `${y - 1}-01-01`, ...more })
    addFiscalYear(db, id, `${y}-01-01`)
    return getClient(db, id)
  }
  const book = (c: Client, rows: [date: string, account: string, amount: number, side: 'S' | 'H', text: string][]) =>
    post(db, c.id, rows.filter(([date]) => date <= demoEnd()).map(([date, account, amount, side, text]): EntryInput => ({ date, account, contra: '1200', amount: euro(amount), side, text })), { userId })

  const wind = found({ number: 10050, name: 'Windpark Haller Ebene GmbH & Co. KG', legalForm: 'gmbh_co_kg', profitMethod: 'bilanz', taxNumber: '84/091/40217', tradeTaxRate: 380, industry: 'Stromerzeugung aus Wind', email: 'verwaltung@windpark-hallerebene.example', iban: demoIban('62290110', 5550901) })
  saveShareholder(db, wind, { ...person, name: 'Windpark Haller Ebene Verwaltungs GmbH', person: 'corporation', manager: true, numerator: 0, denominator: 1, taxNumber: '84/091/40225' })
  const [, thomas] = ([['Bürgerenergie Kocher eG', null, 'corporation', 9, 360_000, '0900'], ['Kern', 'Thomas', 'natural', 1, 40_000, '0901']] as const).map(([name, firstName, kind, numerator, nominal, capitalAccount]) =>
    saveShareholder(db, wind, { ...person, role: 'limited', name, firstName, person: kind, numerator, denominator: 10, nominal: euro(nominal), capitalAccount })) as [number, number]
  db.run("INSERT INTO accountOverrides (clientId, nr, name, basedOn) VALUES (?, '0901', 'Kommandit-Kapital Thomas Kern', '0900')", [wind.id])
  const quarters = [1, 2, 3, 4].map((q) => `-${String(q * 3).padStart(2, '0')}-28`)
  book(wind, [
    [`${y - 1}-01-15`, '0900', 360_000, 'H', 'Einlage Bürgerenergie Kocher'], [`${y - 1}-01-15`, '0901', 40_000, 'H', 'Einlage Thomas Kern'], [`${y - 1}-02-01`, '0650', 1_400_000, 'H', 'Darlehen Windkraftanlage'],
    [`${y - 1}-03-01`, '0240', 1_280_000, 'S', 'Windkraftanlage'], [`${y - 1}-02-20`, '4950', 214_000, 'S', 'Gutachten, Genehmigung und Planung'], [`${y - 1}-04-12`, '4360', 9_800, 'S', 'Versicherung'],
    ...quarters.map((d, i): Parameters<typeof book>[1][number] => [`${y - 1}${d}`, '2120', 14_200 - i * 200, 'S', 'Zinsen Darlehen']), ...quarters.slice(1).map((d): Parameters<typeof book>[1][number] => [`${y - 1}${d}`, '8400', 23_800, 'H', 'Einspeisung']),
    ...quarters.flatMap((d, i): Parameters<typeof book>[1] => [[`${y}${d}`, '2120', 13_200 - i * 200, 'S', 'Zinsen Darlehen'], [`${y}${d}`, '8400', 98_770, 'H', 'Einspeisung'], [`${y}${d}`, '4800', 4_760, 'S', 'Wartung Windkraftanlage']]),
    [`${y}-01-12`, '4360', 9_900, 'S', 'Versicherung'],
  ])
  for (const [year, amount] of [[y - 1, 300_000], [y, 80_000]] as const) {
    const date = `${year}-12-31`
    if (date <= demoEnd()) post(db, wind.id, [{ date, account: '4830', contra: '0240', amount: euro(amount), side: 'S', text: 'Abschreibung Windkraftanlage' }], { userId })
    // He lets the field below the turbine to the partnership.
    for (const fy of fiscalYearsOf(db, wind.id, year)) savePartnerEntry(db, wind, fy, { shareholderId: thomas, kind: 'special', date, debit: '2200', credit: '4100', amount: euro(3_600), opening: false, text: 'Pacht für die Standfläche' }, userId)
  }

  const house = found({ number: 10051, name: 'Kern und Haller Grundstücks GbR', legalForm: 'gbr', profitMethod: 'euer', taxNumber: '84/112/03353', tradeTaxRate: null, industry: 'Vermietung', email: 'grundstuecke@kern-haller.example', iban: demoIban('62290110', 5550919) })
  const [lena] = [['Kern', 'Lena'], ['Haller', 'Eva']].map(([name, firstName]) => saveShareholder(db, house, { ...person, name: name!, firstName: firstName! })) as [number, number]
  const months = [y - 1, y].flatMap((year) => Array.from({ length: 12 }, (_, m) => `${year}-${String(m + 1).padStart(2, '0')}-04`))
  book(house, months.flatMap((date): Parameters<typeof book>[1] => [[date, '8105', 2_850, 'H', 'Mieten Gartenstraße 8'], ...(date.slice(5, 7) === '02' ? [[date, '4360', 1_240, 'S', 'Gebäudeversicherung'] as Parameters<typeof book>[1][number]] : []), ...(date.slice(5, 7) === '09' ? [[date, '2350', 7_430, 'S', 'Dachreparatur und Hausmeister'] as Parameters<typeof book>[1][number]] : [])]))

  const linked = (id: number, more: object) => (data: Data) => {
    const own = data.partner!.find((p) => p.id === `s${id}`)!
    Object.assign(own.values, { client: kern.id, ...more })
  }
  start(wind, y - 1, 'fest', 'review', userId, linked(thomas, { person: 'A' }))
  start(wind, y - 1, 'gewst', 'review', userId)
  start(house, y - 1, 'fest', 'working', userId, (data) => {
    linked(lena, { person: 'B' })(data)
    data.result = [{ id: '1', values: { kind: 'rent' } }]
    data.income = [{ id: 'festgeld', values: { name: 'Festgeld', kind: 'capital', taxed: euro(1_920), tax: euro(480), soli: euro(26.4) } }]
    data.special = [{ id: 'zinsen', values: { partner: `s${lena}`, kind: 'costs', what: 'Zinsen für den Kredit zum Kauf des Anteils', amount: euro(2_310) } }]
  })
}
