import { euCountries } from '../../../core/einvoice/ids.ts'
import { type Cents, sum } from '../../../core/money.ts'
import { computeEst, type EstInput, type EstPerson, tariffTax } from '../../../core/tax/est.ts'
import { averagedYear, averageOf, averagingYears, type EarlierYear, type FarmAverage, farmPart, withFarming } from '../../../core/tax/est/averaging.ts'
import { type LossKind, lossKey, type ThirdCountryIncome } from '../../../core/tax/est/foreignLoss.ts'
import type { RetainedBusiness } from '../../../core/tax/est/retained.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { overdrawnInterest } from '../closing/eur/interest.ts'
import { bookFigures, fiscalYearsOf } from './books.ts'
import type { Note } from './estAnnexes.ts'
import type { EstFigures } from './est.ts'
import type { Entry, Person, Reader, Suggestions } from './forms/types.ts'

const people: Person[] = ['A', 'B']
const names = new Intl.DisplayNames(['de'], { type: 'region' })
const union = new Set([...euCountries, 'IS', 'LI', 'NO'].map((code) => names.of(code)?.toLowerCase()))
const inUnion = (state: string): boolean => union.has(state.trim().toLowerCase())
type Add = (level: 'wrong' | 'check' | 'tip', topic: string, text: string) => void

// ---------------------------------------------------------------------------------------------------------------------
// § 34a

export const retainedBusinesses = (r: Reader, p: Person): RetainedBusiness[] =>
  r.list('retained', p).filter((e) => e.filled).map((e) => ({
    id: e.id, name: e.name || undefined, farm: e.text('kind') === 'farm',
    profit: e.money('profit'), withdrawals: e.money('withdrawals'), deposits: e.money('deposits'), tradeTax: e.money('tradeTax'), taxable: e.has('taxable') ? e.money('taxable') : undefined, excluded: e.money('excluded'),
    partner: e.has('share') ? { share: e.number('share') } : undefined, wanted: e.money('wanted'), before: e.money('before'), received: e.money('received'),
    moved: e.money('moved'), handed: e.money('handed'), inheritance: e.money('inheritance'), requested: e.money('requested') + e.money('partly'), ended: e.has('ended'),
  }))

/** Profit, withdrawals and trade tax from the balance sheets of the business. */
function retainedFromBooks(db: Db, e: Entry, year: number, r: Reader, p: Person, put: Put): void {
  if (!e.has('client')) return
  const linked = getClient(db, e.number('client'))
  if (linked.profitMethod === 'euer') return
  const years = fiscalYearsOf(db, linked.id, year)
  const partner = r.list('partnership', p).find((x) => x.number('client') === linked.id)
  const drawn = years.flatMap((fy) => overdrawnInterest(db, linked, fy)?.people ?? []).filter((x) => !partner || `s${x.id}` === partner.item.values.partner)
  put(e, 'withdrawals', sum(drawn.map((x) => x.booked.withdrawals)), `Buchführung ${linked.name}`)
  put(e, 'deposits', sum(drawn.map((x) => x.booked.deposits)), `Buchführung ${linked.name}`)
  const own = partner ?? r.list('business', p).find((x) => x.number('client') === linked.id)
  if (own?.money('profit')) put(e, 'taxable', own.money('profit'), partner ? 'Anteil am Ergebnis' : 'Gewinn des Betriebs')
  const books = bookFigures(db, linked, years)
  if (partner || !books.booked) return
  put(e, 'profit', books.result + books.taxAdjustments, `Jahresabschluss ${linked.name}`)
  put(e, 'tradeTax', books.addBacks.tradeTax.amount, `Buchführung ${linked.name}`)
}

// ---------------------------------------------------------------------------------------------------------------------
// § 2a

const potOf = (e: Entry): ThirdCountryIncome => ({ state: e.text('state'), kind: (e.text('kind') || '2') as LossKind, income: e.money('income'), before: e.money('before'), exempt: e.flag('exempt') })
export const thirdCountryIncome = (r: Reader, p: Person): ThirdCountryIncome[] => r.list('thirdCountry', p).filter((e) => e.filled).map(potOf)

// ---------------------------------------------------------------------------------------------------------------------
// § 50a

export interface Withheld {
  /** Assessed as income from self-employment. */
  assessed: Cents[]
  /** Settled by the deduction; raises the rate of wages (form ESt 1 C, line 42). */
  settled: Cents
  credit: EstPerson['withheldAtSource']
}
/** § 50 Abs. 2 EStG: the deduction settles the tax, except for a domestic business or on request. § 1 Abs. 3: everything is assessed. */
export function withheldIncome(r: Reader, p: Person, note: Note): Withheld {
  const home = r.one('residence')
  const status = home.text('status')
  const result: Withheld = { assessed: [], settled: 0, credit: undefined }
  if (status !== 'limited' && status !== 'request') return result
  const counted = r.list('withheld', p).filter((e) => {
    if (!e.filled) return false
    const how = e.text('how') || 'settled'
    if (how === 'business') return true
    const income = e.money('income') - e.money('costs')
    const allowed = status === 'request' || (how === 'request' && e.text('kind') !== 'rights' && home.flag('euNational'))
    if (allowed) result.assessed.push(income)
    else {
      result.settled += income
      if (how === 'request') note(`${e.name || 'Vergütung'}: ${e.text('kind') === 'rights' ? 'Für Lizenzen und Rechte gibt es keine Veranlagung auf Antrag' : 'Den Antrag auf Veranlagung können nur Staatsangehörige aus EU und EWR stellen, die dort wohnen'}. Die Steuer bleibt mit dem Abzug erledigt (§ 50 Abs. 2 EStG).`)
    }
    return allowed
  })
  if (counted.length) result.credit = { tax: sum(counted.map((e) => e.money('tax'))), soli: sum(counted.map((e) => e.money('soli'))) }
  return result
}

// ---------------------------------------------------------------------------------------------------------------------
// § 32c

const before = [2023, 2024] as const
const earlierYear = (e: Entry, year: (typeof before)[number]): EarlierYear => ({ year, farming: e.money(`farming${year}`), positive: e.money(`positive${year}`), taxable: e.money(`taxable${year}`), splitting: e.flag(`splitting${year}`) })

/** The two years before; undefined without a request or with farm income in one year only (§ 32c Abs. 1 Satz 3 EStG). */
export function farmAverageOf(r: Reader, first: Person, year: number, farming: Cents, note: Note): FarmAverage | undefined {
  const e = r.one('farmAverage', first)
  if (!e.flag('claimed')) return undefined
  if (year !== averagingYears[0]) return void note('Die Tarifermäßigung für Land- und Forstwirte gibt es nur mit der Erklärung für 2025, danach wieder für 2028 (§ 52 Abs. 33a EStG).')
  const years = before.map((y) => earlierYear(e, y))
  if ([...years.map((y) => y.farming), farming].filter(Boolean).length < 2) return void note('Tarifermäßigung für Land- und Forstwirte: Es braucht Einkünfte aus der Land- und Forstwirtschaft in mindestens zwei der drei Jahre (§ 32c Abs. 1 Satz 3 EStG).')
  return { farming: sum(years.map((y) => y.farming)), actual: sum(before.map((y) => e.money(`part${y}`))), fictitious: sum(before.map((y) => e.money(`average${y}`))) }
}

/** 2024 from our own return, worked out again with the average; what is typed in goes first. */
function farmYears(e: Entry, now: EstInput, earlier: EstInput | undefined, put: Put): void {
  const own = earlier && computeEst(earlier)
  if (own) {
    const source = 'Erklärung für 2024'
    put(e, 'farming2024', own.farm.income, source)
    put(e, 'positive2024', own.farm.positive, source)
    put(e, 'taxable2024', own.taxableIncome, source)
    put(e, 'part2024', farmPart(own.tariffTax, own.farm.income, own.farm.positive), source)
  }
  const years = before.map((y) => earlierYear(e, y))
  const average = averageOf([...years.map((y) => y.farming), computeEst({ ...now, averaging: undefined }).farm.income])
  for (const y of years) {
    if (y.year === 2024 && own && y.farming === own.farm.income) {
      const again = computeEst({ ...withFarming(earlier, average - own.farm.income), capitalMode: own.capitalMode })
      put(e, 'average2024', farmPart(again.tariffTax, again.farm.income, again.farm.positive), 'Erklärung für 2024 mit dem Durchschnitt')
    } else if (y.taxable || y.farming) {
      put(e, `part${y.year}`, farmPart(tariffTax(y.taxable, y.year, { splitting: y.splitting }), y.farming, y.positive), `Tarif ${y.year}`)
      put(e, `average${y.year}`, averagedYear(y, average), `Tarif ${y.year} mit ${(average / 100).toLocaleString('de-DE', { maximumFractionDigits: 0 })} € im Jahr`)
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------

type Put = (e: Entry, field: string, value: Cents, source: string) => void

/** Figures from the books, from last year's return and from the three years of a farm. The list fills up while it is read. */
export function specialValues(db: Db, year: number, r: Reader, list: Suggestions, lastYear: () => EstFigures | null, inputs: (r: Reader, year: number) => EstInput[]): void {
  const put: Put = (e, field, value, source) => void (value !== 0 && (list[e.path(field)] ??= { value, source }))
  let last: EstFigures | null | undefined
  const before = () => (last === undefined ? (last = lastYear()) : last)
  people.forEach((p, index) => {
    /** Joint returns have one result for both, separate ones a result each. */
    const result = () => {
      const found = before()?.outcome
      return found && { result: found.joint ? found.results[0]! : found.results[index], person: found.joint ? index : 0 }
    }
    for (const e of r.list('retained', p)) {
      retainedFromBooks(db, e, year, r, p, put)
      const old = result()
      put(e, 'before', old?.result?.retained.find((x) => x.id === e.id && x.person === old.person)?.open ?? 0, `Eigene Berechnung für ${year - 1}`)
    }
    const seen = new Set<string>()
    for (const e of r.list('thirdCountry', p)) {
      const key = lossKey(potOf(e))
      if (seen.has(key)) continue
      seen.add(key)
      const old = result()
      put(e, 'before', old?.result?.foreignLosses.find((x) => lossKey(x) === key && x.person === old.person)?.left ?? 0, `Eigene Berechnung für ${year - 1}`)
    }
    const farm = r.one('farmAverage', p)
    if (year !== averagingYears[0] || !farm.flag('claimed')) return
    const now = inputs(r, year)
    const earlier = before() ? inputs(before()!.reader, year - 1) : []
    const same = earlier.length === now.length && earlier[0]?.persons.length === now[0]!.persons.length
    if (now[index]) farmYears(farm, now[index], same ? earlier[index] : undefined, put)
  })
}

export function specialHints(r: Reader, year: number, p: Person, add: Add): void {
  for (const e of r.list('retained', p)) {
    const name = e.name || 'Nicht entnommener Gewinn'
    if (e.money('wanted') && !e.money('profit')) add('check', 'selbstaendig', `${name}: Ohne den Gewinn laut Steuerbilanz gibt es keinen begünstigten Betrag (§ 34a Abs. 2 EStG).`)
    if (e.has('before') && e.sourceOf('before')) add('check', 'selbstaendig', `${name}: Der nachversteuerungspflichtige Betrag kommt aus unserer Berechnung für ${year - 1}. Bitte mit der Feststellung des Finanzamts vergleichen.`)
  }
  if (r.list('business', p).some((e) => e.money('retained') || e.money('released'))) add('check', 'selbstaendig', 'Beim Betrieb stehen noch Beträge nach § 34a EStG. Unter „Nicht entnommene Gewinne“ lassen sie sich je Betrieb nachrechnen und fortführen; dann dort eintragen und beim Betrieb löschen.')
  for (const e of r.list('thirdCountry', p)) {
    if (e.filled && !e.has('state') && e.text('kind') !== '6b') add('check', 'weiteres', 'Bei einem Verlust außerhalb von EU und EWR fehlt der Staat. Jeder Staat zählt für sich (§ 2a Abs. 1 EStG).')
    if (inUnion(e.text('state')) && e.text('kind') !== '7') add('wrong', 'weiteres', `${e.text('state')} gehört zu EU oder EWR. Für Verluste von dort gilt § 2a EStG nicht.`)
  }
  const status = r.one('residence').text('status')
  if (status !== 'limited' && status !== 'request' && r.list('withheld', p).some((e) => e.filled)) add('wrong', 'weiteres', 'Der Steuerabzug nach § 50a EStG betrifft nur Menschen ohne Wohnsitz in Deutschland. Unter „Steuerpflicht“ steht kein Wohnsitz im Ausland.')
  const farm = r.one('farmAverage', p)
  if (farm.flag('claimed')) {
    if (!farm.money('farming2023') && !farm.money('taxable2023')) add('check', 'selbstaendig', 'Tarifermäßigung für Land- und Forstwirte: Die Zahlen für 2023 fehlen. Sie stehen im Steuerbescheid.')
    if (!farm.money('farming2024') && !farm.money('taxable2024')) add('check', 'selbstaendig', 'Tarifermäßigung für Land- und Forstwirte: Die Zahlen für 2024 fehlen. Es gibt hier keine Erklärung für 2024 oder eine mit anderer Veranlagung.')
    if (!farm.flag('carryBack')) add('check', 'selbstaendig', 'Tarifermäßigung für Land- und Forstwirte: Bitte bestätigen, dass kein Verlust aus 2023 oder 2024 nach 2022 zurückging und auf keinen Rücktrag verzichtet wurde (§ 32c Abs. 5 EStG).')
  } else if (year === averagingYears[0] && r.list('farm', p).some((e) => e.filled)) add('tip', 'selbstaendig', 'Mit der Erklärung für 2025 gibt es die Tarifermäßigung für Land- und Forstwirte: Schwanken die Gewinne 2023 bis 2025, senkt der Durchschnitt oft die Steuer (§ 32c EStG).')
}
