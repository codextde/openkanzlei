import { addDays, addMonths, makeDate, today } from '../../../core/dates.ts'
import type { Data, Values } from './forms/types.ts'

const euro = (n: number) => Math.round(n * 100)
const bornFor = (age: number, inDays: number) => addMonths(addDays(today(), inDays), -12 * age)

/** Wage certificate with the contribution rates of the employee: pension 9.3 %, unemployment 1.3 %, health 8.55 %, care 1.55 %. */
const job = (employer: string, gross: number, wageTax: number, church: number): Values => ({
  employer, gross: euro(gross), wageTax: euro(wageTax), church: euro(church), pensionEmployer: euro(gross * 0.093), pensionOwn: euro(gross * 0.093), health: euro(gross * 0.0855), care: euro(gross * 0.0155), unemployment: euro(gross * 0.013),
})

/** What goes beyond a plain household: three weeks of assembly in Poland, a holiday flat in South Tyrol, an inherited meadow with a little wood, a fund held abroad and a listed facade. */
const beyond = (year: number, full: boolean): Data => ({
  'abroad:A': [{ id: 'polen', values: { employer: 'Hohenlohe Messtechnik GmbH', state: 'Polen', basis: 'treaty', ...(full ? { from: `${year}-03-03`, to: `${year}-03-24`, certified: euro(5_640), days: 214, daysAbroad: 16, costs: euro(312.4), proof: true } : {}) } }],
  'farm:A': [{ id: 'wiese', values: { name: 'Wiesen und Wald Michelfeld', method: 'flat', year: 'july', hectares: 3.4, forest: 6.5, ...(full ? { timber: euro(6_800), rents: euro(420) } : {}) } }],
  'timber:A': full ? [{ id: 'kaefer', values: { name: `Käferholz ${year}/${String(year + 1).slice(2)}`, income: euro(6_800), flat: true, ordinary: 12, calamity: 96, hectares: 6.5, share: 50 } }] : [],
  'fund:B': [{ id: 'welt', values: { name: 'Weltaktien Indexfonds', kind: 'equity', first: euro(full ? 14_200 : 15_960), last: euro(full ? 15_960 : 17_410), paidBefore: euro(full ? 171.6 : 184.2), ...(full ? { distributions: euro(184.2) } : {}) } }],
  'sharedCapital:B': [{ id: 'erben', values: { name: 'Erbengemeinschaft Haller', taxNumber: '84/112/03345', ...(full ? { income: euro(640), tax: euro(156.86), soli: euro(8.62), church: euro(12.54) } : {}) } }],
  // Rent of 13,440 less 351 of 365 days of 7,150 and less 2,960 for guests alone.
  'foreignIncome:A': [{ id: 'italien', values: { state: 'Italien', source: 'Vermietung', ...(full ? { income: euro(3_604.25), tax: euro(1_180) } : {}) } }],
  monument: [{ id: 'fassade', values: { address: 'Lindenweg 5, Michelfeld, Fachwerkfassade', completed: 2022, cost: euro(38_400), grants: euro(4_000) } }],
})

/** Thomas and Lena Kern: two jobs, two children, a flat let to a tenant. The year in progress has only what is known so far. */
export function kernYear(year: number): Data {
  const full = makeDate(year, 12, 31) < addMonths(today(), -6)
  const data: Data = {
    ...beyond(year, full),
    'person:A': [{ id: '1', values: { firstName: 'Thomas', lastName: 'Kern', birthDate: bornFor(43, 96), taxId: '65929970489', occupation: 'Messtechniker', religion: 'ev' } }],
    'person:B': [{ id: '1', values: { firstName: 'Lena', lastName: 'Kern', birthDate: bornFor(41, 23), taxId: '57549285017', occupation: 'Buchhändlerin', religion: 'ev' } }],
    couple: [{ id: '1', values: { assessment: 'joint', married: '2013-06-08' } }],
    child: [
      { id: 'emil', values: { firstName: 'Emil', birthDate: bornFor(9, 61), taxId: '43581267941', months: 12, share: 'full' } },
      { id: 'mia', values: { firstName: 'Mia', birthDate: bornFor(5, 170), taxId: '27183504686', months: 12, share: 'full', ...(full ? { childcare: euro(2_640) } : {}) } },
    ],
    'job:A': [{ id: 'mess', values: job('Hohenlohe Messtechnik GmbH', full ? 72_544 : 73_980, full ? 11_948 : 12_310, full ? 812.44 : 838.16) }],
    'job:B': [{ id: 'buch', values: full ? job('Buchhandlung Seiler', 26_520, 2_214, 121.68) : { employer: 'Buchhandlung Seiler' } }],
    'commute:A': [{ id: 'weg', values: { place: 'Daimlerstraße 4, Künzelsau', days: full ? 138 : 131, km: 27, car: true } }],
    'commute:B': [{ id: 'weg', values: { place: 'Neue Straße 12, Schwäbisch Hall', ...(full ? { days: 164 } : {}), km: 7, car: true } }],
    'costs:A': [{ id: '1', values: { homeOffice: full ? 62 : 70, ...(full ? { tools: euro(489), union: euro(214) } : { tools: euro(288.9) }) } }],
    rental: [
      {
        id: 'crailsheim',
        values: {
          address: 'Ellwanger Straße 18, Crailsheim', owner: 'both', area: 68, bought: '2019-07-01', built: '1996-10-01', cost: euro(154_000), land: euro(38_000), method: 'auto', rent: euro(full ? 8_520 : 8_760), side: euro(2_160),
          ...(full ? { interest: euro(2_986.4), repairs: euro(1_348.27), propertyTax: euro(612.3), insurance: euro(318.9), management: euro(436.8) } : { interest: euro(2_810.55) }),
        },
      },
      {
        id: 'kolfuschg',
        values: {
          address: 'Ferienwohnung Kolfuschg, Südtirol', owner: 'A', use: 'holiday', ownUse: 'reserved', forecast: 'positive', area: 46, bought: '2021-04-01', built: '1994-06-01', cost: euro(148_000), land: euro(41_000), method: 'auto',
          ...(full ? { daysOwn: 14, daysLet: 168, daysEmpty: 183, usualDays: 175, rent: euro(13_440), interest: euro(3_120), propertyTax: euro(780), insurance: euro(290), letOnly: euro(2_960) } : {}),
        },
      },
    ],
    'bank:A': [{ id: 'bank', values: { bank: 'Kocher-Jagst Bank eG', ...(full ? { income: euro(1_618.2), allowance: euro(1_000), tax: euro(151.51), soli: euro(8.33), church: euro(12.12) } : {}) } }],
    'insurance:A': [{ id: '1', values: full ? { liability: euro(486), extra: euro(310) } : {} }],
    donation: full ? [{ id: 'drk', values: { recipient: 'Deutsches Rotes Kreuz', amount: euro(240) } }, { id: 'verein', values: { recipient: 'Förderverein Grundschule Michelfeld', amount: euro(80) } }] : [{ id: 'drk', values: { recipient: 'Deutsches Rotes Kreuz' } }],
    household: full
      ? [{ id: 'maler', values: { what: 'Malerbetrieb Hofmann, Treppenhaus', kind: 'craftsmen', labour: euro(1_240), total: euro(1_860) } }, { id: 'garten', values: { what: 'Gartenpflege Seitz', kind: 'services', labour: euro(715) } }]
      : [{ id: 'heizung', values: { what: 'Heizungswartung', kind: 'craftsmen', labour: euro(184.45), total: euro(231.2) } }],
  }
  if (full) data.special = [{ id: '1', values: { churchPaid: euro(946.24) } }]
  return data
}
