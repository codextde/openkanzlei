import type { EntryInput } from '../../../core/ledger/types.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { demoEnd, demoIban, demoYear } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { addFiscalYear, createClient } from '../clients/index.ts'
import { post } from '../ledger/service.ts'
import { bookFigures, fiscalYearsOf } from './books.ts'
import type { Data } from './forms/types.ts'
import type { ReturnStatus } from './states.ts'
import type { ReturnRow } from './store.ts'

type Start = (owner: Client, year: number, kind: ReturnRow['kind'], status: ReturnStatus, userId: number | null, edit?: (data: Data) => void) => number
type Row = [date: string, account: string, euro: number, side: 'S' | 'H', text: string, contra?: string]

/** A holding and its logistics park with a profit transfer agreement. Together they pay more interest than the interest barrier lets through. */
export function demoTaxGroup(db: Db, start: Start, userId: number | null): void {
  const y = demoYear()
  const found = (more: Pick<Client, 'number' | 'name' | 'taxNumber' | 'registerNumber' | 'email' | 'iban' | 'street' | 'zip' | 'city' | 'tradeTaxRate' | 'industry'>): Client => {
    const id = createClient(db, { legalForm: 'gmbh', profitMethod: 'bilanz', chart: 'skr03', vatMethod: 'soll', vatPeriod: 'month', state: 'BW', contact: 'Ulrike Sommer', taxOffice: '2884', bankName: 'VR Bank', bic: 'GENODES1SHA', fiscalYearStart: `${y - 1}-01-01`, since: `${y - 1}-01-01`, ...more })
    addFiscalYear(db, id, `${y}-01-01`)
    return getClient(db, id)
  }
  const book = (c: Client, rows: Row[]) =>
    post(db, c.id, rows.filter(([date]) => date <= demoEnd()).map(([date, account, euro, side, text, contra = '1200']): EntryInput => ({ date, account, contra, amount: euro * 100, side, text })), { userId })
  const quarters = (year: number, rows: (date: string) => Row[]) => [3, 6, 9, 12].flatMap((m) => rows(`${year}-${String(m).padStart(2, '0')}-28`))

  const holding = found({ number: 10052, name: 'Kocher Immobilien Holding GmbH', taxNumber: '84/093/51118', registerNumber: 'HRB 742218', industry: 'Verwaltung von Beteiligungen', email: 'buchhaltung@kocher-immobilien.example', iban: demoIban('62290110', 5550927), street: 'Salinenstraße 12', zip: '74523', city: 'Schwäbisch Hall', tradeTaxRate: 390 })
  const park = found({ number: 10053, name: 'Kocher Logistikpark GmbH', taxNumber: '84/093/51126', registerNumber: 'HRB 742226', industry: 'Vermietung von Lagerhallen', email: 'park@kocher-immobilien.example', iban: demoIban('62290110', 5550935), street: 'Haller Straße 180', zip: '74564', city: 'Crailsheim', tradeTaxRate: 380 })
  book(holding, [
    [`${y - 1}-01-02`, '0800', 2_000_000, 'H', 'Stammkapital'], [`${y - 1}-01-02`, '0650', 6_000_000, 'H', 'Darlehen für den Kauf der Beteiligung'], [`${y - 1}-01-03`, '0500', 7_600_000, 'S', 'Geschäftsanteile Kocher Logistikpark'],
    ...[y - 1, y].flatMap((year) => quarters(year, (date) => [[date, '8400', 320_110, 'H', 'Verwaltung der Objekte'], [date, '4120', 148_000, 'S', 'Gehälter'], [date, '4130', 29_600, 'S', 'Sozialversicherung'], [date, '2120', 78_000, 'S', 'Zinsen Darlehen']])),
  ])
  book(park, [
    [`${y - 1}-01-02`, '0800', 1_000_000, 'H', 'Stammkapital'], [`${y - 1}-01-02`, '0650', 82_000_000, 'H', 'Finanzierung Logistikpark'], [`${y - 1}-01-03`, '0080', 78_000_000, 'S', 'Lagerhallen und Büros'],
    ...[y - 1, y].flatMap((year): Row[] => [
      ...quarters(year, (date) => [[date, '8400', 2_737_000, 'H', 'Mieten Lagerhallen'], [date, '2120', year === y ? 918_000 : 964_000, 'S', 'Zinsen Finanzierung'], [date, '4120', 61_000, 'S', 'Löhne Hausmeister und Technik'], [date, '4130', 12_200, 'S', 'Sozialversicherung'], [date, '4800', 142_800, 'S', 'Instandhaltung der Hallen']]),
      [`${year}-12-31`, '4831', 2_340_000, 'S', 'Abschreibung Hallen', '0080'],
    ]),
  ])
  // The whole profit of the park goes to the holding.
  for (const year of [y - 1, y]) {
    const date = `${year}-12-31`
    if (date > demoEnd()) continue
    const profit = bookFigures(db, park, fiscalYearsOf(db, park.id, year)).result
    book(park, [[date, '2494', profit / 100, 'S', 'Gewinnabführung an die Holding', '0700']])
    book(holding, [[date, '2794', profit / 100, 'H', 'Gewinnabführung Kocher Logistikpark', '1594']])
  }

  start(park, y - 1, 'kst', 'review', userId, (data) => {
    data.control = [{ id: '1', values: { controlled: true, since: `${y - 1}-01-01`, parent: holding.id, parentName: holding.name, parentTaxNumber: holding.taxNumber } }]
  })
  start(park, y - 1, 'gewst', 'review', userId)
  start(holding, y - 1, 'kst', 'review', userId)
  start(holding, y - 1, 'gewst', 'working', userId)
}
