import { addMonths, year as yearOf } from '../../../core/dates.ts'
import { ageOn } from '../../../core/hr/worktime.ts'
import { type Cents, formatCents, sum } from '../../../core/money.ts'
import { type Business, computeEst, type EstChild, type EstInput, type EstPerson, type EstResult, type EstYear, estParams, mulDiv, otherIncomeLumpSum, type State, tariffFree, type TaxStep } from '../../../core/tax/est.ts'
import { requestAllowed } from '../../../core/tax/est/limited.ts'
import { farDistance } from '../../../core/tax/est/mobility.ts'
import { hasChildBenefit, isThirdState, type Quarters, quartersOf } from '../../../core/tax/est/states.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { formIn, taxedAs } from './formChange.ts'
import { fiscalYearsOf, isCorporation, isPartnership } from './books.ts'
import { filedReader, gewstFigures } from './corporate.ts'
import { farmAverageOf, retainedBusinesses, specialValues, thirdCountryIncome, withheldIncome } from './estSpecial.ts'
import { borderJobs, farmsOf, foreignPensions, fundsOf, otherRentals, provisionsOf, sharedCapital, timberOf, usufructOf, workAbroad } from './estAnnexes.ts'
import { computedValues } from './estComputed.ts'
import { festFigures } from './fest.ts'
import { farmBooks, ownProfit } from './farmBooks.ts'
import { estFormFor } from './forms/est.ts'
import { type Data, only, pathOf, type Person, Reader, type Suggestions, type Values } from './forms/types.ts'
import { ownIncome, paysTradeTax } from './incomeKind.ts'
import { laterPart, saleValues } from './laterPrice.ts'
import { lossWarnings, suggestLoss } from './lossForward.ts'
import type { PartnerShare } from './partners.ts'
import { buildingDepreciation, rentalResult } from './rental.ts'
import { dataOf, findReturn, prepaidFor, type ReturnRow } from './store.ts'
import { ownBooks } from './ownBooks.ts'
import { isSole, officeName } from './soleFest.ts'

const estYears = [2024, 2025, 2026, 2027] as const
/** The last year with values of its own. */
export const lastEstYear: EstYear = estYears.at(-1)!
export const isEstYear = (year: number): year is EstYear => (estYears as readonly number[]).includes(year)
const people: Person[] = ['A', 'B']

/** Values from linked books, the tax account, last year's loss and the depreciation of buildings. */
export function estSuggestions(db: Db, client: Client, year: number, data: Data): Suggestions {
  const list: Suggestions = {}
  const put = (path: string, value: number | string | boolean | undefined, source: string) => value !== undefined && value !== 0 && value !== '' && (list[path] = { value, source })
  const shares = new Map<number, PartnerShare[]>()
  /** The share of this person in the Feststellung of a client. */
  const shareOf = (values: Values): { share: PartnerShare; source: string } | null => {
    if (!values.client) return null
    const linked = formIn(db, getClient(db, Number(values.client)), year)
    // After the option of § 1a KStG a partner has dividends and wages, no share in the profit.
    if (isPartnership(linked) && !isPartnership(taxedAs(db, linked, year))) return null
    if (!shares.has(linked.id)) shares.set(linked.id, festFigures(db, linked, year).result.partners)
    const share = shares.get(linked.id)!.find((p) => p.id === values.partner)
    return share ? { share, source: `Feststellung ${linked.name}` } : null
  }
  /** Figures of the Feststellung a sole owner files for the business. */
  const assessedAlone = (linked: Client): Record<string, number | string | boolean> | null => {
    const row = isSole(linked) ? findReturn(db, linked.id, year, 'fest') : null
    if (!row) return null
    const { reader } = festFigures(db, linked, year, row)
    const [result, trade] = [reader.one('result'), reader.one('trade')]
    return { profit: result.money('profit'), saleGain: result.money('saleGain'), base: trade.money('base'), paid: trade.money('paid'), assessed: true, office: officeName(linked.taxOffice), taxNumber: linked.taxNumber ?? '' }
  }
  for (const person of people) {
    for (const item of data[`business:${person}`] ?? []) {
      const linked = item.values.client ? formIn(db, getClient(db, Number(item.values.client)), year) : null
      // A company pays its own tax; its owner has wages and dividends.
      if (!linked || isCorporation(linked)) continue
      const path = (field: string) => pathOf(`business:${person}`, item.id, field)
      const own = ownIncome(db, linked)
      if (own?.kind === 'trade' || own?.kind === 'free' || own?.kind === 'farm') put(path('kind'), own.kind, own.source)
      // What the other tax office assesses binds the income tax (§ 182 Abs. 1 AO).
      const assessed = own?.kind !== 'capital' && own?.kind !== 'rent' ? assessedAlone(linked) : null
      if (assessed) {
        for (const [field, value] of Object.entries(assessed)) put(path(field), value, `Gesonderte Feststellung ${year}`)
        continue
      }
      if (own?.kind === 'farm') {
        const farm = farmBooks(db, linked, year)
        put(path('profit'), farm?.current, farm?.source ?? '')
        put(path('saleGain'), farm?.gains, 'Veräußerungsgewinne (§ 14 EStG)')
        continue
      }
      const years = fiscalYearsOf(db, linked.id, year)
      if (!years.length) continue
      const profit = ownProfit(db, linked, year, years)
      if (profit) put(path('profit'), profit.profit, profit.source)
      if (paysTradeTax(db, linked)) {
        const { result } = gewstFigures(db, linked, year)
        put(path('base'), result.base, `Gewerbesteuer ${year}`)
        put(path('paid'), result.tax, `Gewerbesteuer ${year}`)
      }
    }
    for (const key of ['farm', 'otherRental', 'bank'] as const) {
      for (const item of data[`${key}:${person}`] ?? []) {
        if (!item.values.client) continue
        const linked = formIn(db, getClient(db, Number(item.values.client)), year)
        if (isCorporation(linked)) continue
        const { values, source } = ownBooks(db, linked, key, year)
        const assessed = key === 'farm' && isSole(linked) ? findReturn(db, linked.id, year, 'fest') : null
        if (assessed) {
          const result = festFigures(db, linked, year, assessed).reader.one('result')
          Object.assign(values, { endingShare: result.money('ending'), beginningShare: result.money('beginning'), saleGain: result.money('saleGain') })
        }
        for (const [field, value] of Object.entries(values)) put(pathOf(`${key}:${person}`, item.id, field), value, source)
      }
    }
    for (const item of data[`partnership:${person}`] ?? []) {
      const found = shareOf(item.values)
      if (!found) continue
      const { share, source } = found
      const path = (field: string) => pathOf(`partnership:${person}`, item.id, field)
      const main = share.incomes.find((x) => x.kind !== 'capital')?.kind
      if (main) put(path('kind'), main, source)
      const kind = item.values.kind ?? main ?? 'trade'
      put(path('profit'), share.incomes.find((x) => x.kind === kind)?.amount, source)
      if (kind !== 'trade') continue
      put(path('base'), share.tradeTaxBase, source)
      put(path('paid'), share.tradeTaxPaid, source)
    }
    for (const item of data[`sharedCapital:${person}`] ?? []) {
      const found = shareOf(item.values)
      if (!found) continue
      const { share: { capital, capitalTax, soli }, source } = found
      const path = (field: string) => pathOf(`sharedCapital:${person}`, item.id, field)
      const { taxed = 0, stocks = 0, untaxed = 0 } = capital ?? {}
      put(path('income'), Math.max(0, taxed), source)
      put(path('stocks'), Math.max(0, stocks), source)
      put(path('lossStocks'), Math.max(0, -stocks), source)
      put(path('lossOther'), Math.max(0, Math.max(0, stocks) - taxed - Math.max(0, -stocks)), source)
      put(path('untaxed'), untaxed, source)
      put(path('tax'), (capital?.tax ?? 0) + capitalTax, source)
      put(path('soli'), (capital?.soli ?? 0) + soli, source)
    }
  }
  for (const item of data.rental ?? []) {
    const v = item.values
    const result = v.cost && v.bought ? buildingDepreciation({ cost: Number(v.cost), bought: String(v.bought), built: (v.built as string) ?? undefined, method: String(v.method ?? 'auto'), rate: Number(v.rate ?? 0) }, year) : null
    if (result) put(pathOf('rental', item.id, 'depreciation'), result.amount, result.text)
  }
  computedValues(db, client, year, data, list)
  suggestLoss(list, db, client.id, 'est', year, () => openLoss(db, client, year - 1))
  const paid = prepaidFor(db, client.id, 'est', year)
  if (paid) {
    put(pathOf('prepaid', only, 'incomeTax'), paid.main, 'Steuerkonto')
    put(pathOf('prepaid', only, 'soli'), paid.soli, 'Steuerkonto')
    put(pathOf('prepaid', only, 'church'), paid.church, 'Steuerkonto')
  }
  specialValues(db, year, new Reader(estFormFor(data), data, list), list, () => (isEstYear(year - 1) && findReturn(db, client.id, year - 1, 'est') ? estFigures(db, client, (year - 1) as EstYear) : null), (r, y) => estInputs(r, client, y as EstYear))
  return list
}

// ---------------------------------------------------------------------------------------------------------------------
// From the entries to the input of the engine

/** § 23 Abs. 1 Satz 1 Nr. 1, 2 EStG: "not more than" ten years or one year, so the anniversary is still inside (§§ 187 Abs. 1, 188 Abs. 2 BGB). */
export const taxedSale = (bought: string | undefined, sold: string | undefined, property: boolean): boolean => !bought || !sold || sold <= addMonths(bought, property ? 120 : 12)

function personOf(r: Reader, p: Person, client: Client, year: EstYear, rentalShare: (owner: string) => number, note: (text: string) => void): EstPerson {
  const master = r.one('person', p)
  const birthDate = master.date('birthDate')
  const religion = master.text('religion')
  const jobs = r.list('job', p)
  const costs = r.one('costs', p)
  const insurance = r.one('insurance', p)
  const [disability, other, capital, replacement, foreign] = [r.one('disability', p), r.one('other', p), r.one('capital', p), r.one('replacement', p), r.one('foreign', p)]
  const all = (list: { money(f: string): Cents }[], field: string) => sum(list.map((x) => x.money(field)))

  const business: Business[] = []
  const selfEmployed: Cents[] = []
  const rental: { income: Cents; expenses: Cents }[] = []
  let farming = 0
  for (const b of r.list('business', p)) {
    const kind = b.text('kind') || 'trade'
    const sale = saleValues(r, p, year, b)
    if (kind === 'farm') {
      farming += b.money('profit')
      if (sale) business.push({ name: b.name || undefined, farm: true, profit: 0, ...sale })
    } else if (kind === 'free') {
      selfEmployed.push(b.money('profit'))
      if (sale) business.push({ name: b.name, profit: 0, ...sale })
    } else business.push({ name: b.name || undefined, profit: b.money('profit'), tradeTaxBase: b.money('base'), tradeTaxPaid: b.money('paid'), retained: b.money('retained') || undefined, retainedReleased: b.money('released') || undefined, ...sale })
  }
  for (const s of r.list('partnership', p)) {
    const kind = s.text('kind') || 'trade'
    if (kind === 'free') selfEmployed.push(s.money('profit'))
    else if (kind === 'farm') farming += s.money('profit')
    else if (kind === 'sale' || kind === 'service') continue
    else if (kind === 'rent') rental.push({ income: s.money('profit'), expenses: 0 })
    else business.push({ name: s.name || undefined, profit: s.money('profit'), tradeTaxBase: s.money('base'), tradeTaxPaid: s.money('paid') })
  }
  rental.push(...otherRentals(r, p))
  const withheld = withheldIncome(r, p, note)
  selfEmployed.push(...withheld.assessed)
  const farms = farmsOf(r, p, year)
  farming += farms.farming
  business.push(...farms.sales)
  for (const o of r.list('rental')) {
    const share = rentalShare(o.text('owner') || 'A')
    if (!share) continue
    const { income, expenses } = rentalResult(o)
    rental.push({ income: Math.round(income * share), expenses: Math.round(expenses * share) })
  }

  const banks = r.list('bank', p)
  const civil = r.list('civil', p).filter((c) => c.money('amount'))
  const commuting = r.list('commute', p).map((c) => ({ days: c.number('days'), km: c.number('km'), byCar: c.flag('car'), publicTransport: c.money('tickets') || undefined }))
  const room = costs.money('room')
  const expenses = room + all([costs], 'tools') + costs.money('training') + costs.money('travel') + costs.money('household') + costs.money('other') - costs.money('refunded') - all(jobs, 'travelFree')
  const homeOfficeDays = room ? 0 : costs.number('homeOffice')
  const away = workAbroad(r, p, note)
  const border = borderJobs(r, p, year, note)
  const gross = all(jobs, 'gross') + away.wages
  if (gross < 0) note('Arbeit im Ausland: Der Lohn laut Bescheinigung fehlt unter „Lohnsteuerbescheinigung“.')
  const works = border.jobs.length > 0 || Boolean(away.exempt || away.wages) || jobs.some((j) => j.filled) || civil.length > 0 || expenses !== 0 || homeOfficeDays > 0 || commuting.length > 0 || costs.money('union') !== 0
  const sales = r.list('sale', p).filter((s) => taxedSale(s.date('bought'), s.date('sold'), s.text('kind') === 'property'))
  const fromShares = (kind: string) => sum(r.list('partnership', p).filter((s) => s.text('kind') === kind).map((s) => s.money('profit')))
  const services = other.money('services') - other.money('servicesCosts') + fromShares('service')

  // Employees have a claim to sick pay, 4 % of their contributions count as "other" (§ 10 Abs. 1 Nr. 3 Buchst. a Satz 4 EStG).
  const jobHealth = all(jobs, 'health')
  const ownHealth = insurance.money('health')
  const reduce = (amount: Cents) => mulDiv(amount, 96, 100, 'up')
  const health = reduce(jobHealth) + (insurance.flag('sickPay') ? reduce(ownHealth) : ownHealth)
  const degree = disability.number('degree')
  const travel = Number(disability.text('travel')) || undefined

  const residence = r.one('residence')
  const status = residence.text('status')
  const outside = status === 'limited' || status === 'request'
  const elsewhere = residence.money(p === 'A' ? 'foreign' : 'foreignSpouse')
  const shared = sharedCapital(r, p)
  const abroadPensions = foreignPensions(r, p, birthDate, year, note)
  const provisions = [...provisionsOf(r, p, birthDate, year, note), ...abroadPensions.taxed]
  const claim = r.one('mobility', p)
  // § 9a Satz 1 Nr. 3 EStG: the lump sum goes to exempt pensions when no other ones use it.
  const pensionLumpSum = abroadPensions.exempt && !provisions.length && !r.list('pension', p).some((x) => x.money('amount')) ? Math.min(otherIncomeLumpSum, abroadPensions.exempt) : 0

  return {
    name: master.text('firstName') || (p === 'A' ? 'Person A' : 'Person B'),
    birthDate,
    church: !outside && (religion === 'ev' || religion === 'rk') ? { state: client.state as State, denomination: religion, capRequested: r.one('couple').flag('capped') } : null,
    farming: farming || undefined,
    business: business.length ? business : undefined,
    shareSales: r.list('shares17', p).map((s) => ({ gain: s.money('gain'), later: laterPart(r, p, year, `shares17/${s.id}`), shareSold: Math.round(s.number('share') * 100) })).filter((s) => s.gain || s.later),
    selfEmployed: selfEmployed.length ? selfEmployed : undefined,
    employment: works
      ? {
          wages: Math.max(0, gross), extraordinary: all(jobs, 'extraordinary') + border.extraordinary || undefined, commuting, expenses: expenses - away.moved, homeOfficeDays, border: border.jobs, exempt: away.exempt, months: residence.has('wageMonths') ? residence.number('wageMonths') : undefined, unionDues: costs.money('union'),
          civilPensions: civil.map((c) => ({ amount: c.money('amount'), startYear: c.number('startYear', 2005), base: c.money('base') || undefined, months: c.has('months') ? c.number('months') : undefined })),
          wageTax: all(jobs, 'wageTax') + all(civil, 'wageTax'), soli: all(jobs, 'soli') + all(civil, 'soli'), churchTax: all(jobs, 'church') + all(civil, 'church'),
        }
      : undefined,
    capital: {
      other: all(banks, 'income') - all(banks, 'stocks') - all(banks, 'lossOther') + capital.money('foreign') + capital.money('refundInterest') + shared.other,
      shares: all(banks, 'stocks') - all(banks, 'lossStocks') + shared.shares, funds: fundsOf(r, p, note),
      lossForwardOther: capital.money('forwardOther'), lossForwardShares: capital.money('forwardStocks'), tariffIncome: capital.money('related') + shared.tariffIncome, foreignTax: all(banks, 'foreign') + shared.foreignTax,
      withheldTax: all(banks, 'tax') + shared.withheldTax, withheldSoli: all(banks, 'soli') + shared.withheldSoli, withheldChurchTax: all(banks, 'church') + shared.withheldChurchTax,
    },
    rental: rental.length ? rental : undefined,
    pensions: r.list('pension', p).filter((x) => x.money('amount') && x.text('kind') !== 'private')
      // Riester and company pensions are taxed in full (§ 22 Nr. 5 EStG): the share of 2058 is 100 %.
      .map((x) => (x.text('kind') === 'full' ? { amount: x.money('amount'), startYear: 2058, taxFree: 0 } : { amount: x.money('amount'), startYear: x.has('start') ? yearOf(x.date('start')!) : 2005, taxFree: x.has('taxFree') ? x.money('taxFree') : undefined })),
    annuities: r.list('pension', p).filter((x) => x.money('amount') && x.text('kind') === 'private').map((x) => ({ amount: x.money('amount'), ageAtStart: birthDate && x.has('start') ? ageOn(birthDate, x.date('start')!) : 65 })),
    provisions: provisions.length ? provisions : undefined,
    pensionExpenses: r.one('pensionCosts', p).money('costs'),
    maintenanceReceived: other.money('maintenance') || undefined,
    privateSales: sum(sales.map((s) => s.money('price') - s.money('cost') - s.money('expenses'))) + fromShares('sale'),
    privateSalesLossForward: other.money('saleForward'),
    otherServices: services,
    usufruct: usufructOf(r, p, year) || undefined,
    benefits: all(jobs, 'benefits') + replacement.money('parental') + replacement.money('unemployment') + replacement.money('sick') + replacement.money('other'),
    // § 32b Abs. 1 Satz 1 Nr. 5 EStG: without a home in Germany only a positive sum counts.
    foreignExempt: foreign.money('exempt') + abroadPensions.exempt - pensionLumpSum + (outside ? Math.max(0, elsewhere + withheld.settled) : elsewhere),
    retained: retainedBusinesses(r, p),
    thirdCountry: thirdCountryIncome(r, p),
    withheldAtSource: withheld.credit,
    foreignTaxDeducted: sum(r.list('foreignIncome', p).filter((x) => x.text('treat') === 'deduct').map((x) => x.money('tax'))) || undefined,
    timber: timberOf(r, p, note),
    mobility: claim.flag('claimed') ? { business: farDistance({ days: claim.number('days'), km: claim.number('km'), byCar: true }, year) } : undefined,
    insurance: {
      pensionOwn: all(jobs, 'pensionOwn') + insurance.money('fund') + border.pensionOwn, pensionEmployer: all(jobs, 'pensionEmployer') + border.pensionEmployer, basicPension: insurance.money('basic'), health, longTermCare: all(jobs, 'care') + insurance.money('care'),
      other: border.other + all(jobs, 'unemployment') + insurance.money('extra') + insurance.money('liability') + jobHealth + ownHealth - health,
      ...(insurance.flag('selfPaid') ? { reducedMaximum: false } : {}),
    },
    education: r.one('education', p).money('amount'),
    disability: degree || disability.flag('helpless') || travel ? { degree, helpless: disability.flag('helpless'), travel: travel as 1 | 2 | undefined } : undefined,
    survivorLumpSum: disability.flag('survivor'),
  }
}

/** § 32 Abs. 6 Satz 3 Nr. 1 EStG: the second person is not taxed here without limits; asked only for separate returns. */
export const spouseAbroad = (r: Reader): boolean => hasSpouse(r) && r.one('couple').text('assessment') === 'single' && r.one('couple').flag('spouseAbroad')
export const hasSpouse = (r: Reader): boolean => r.one('person', 'B').has('firstName') || r.one('person', 'B').has('lastName')

/** One input for a joint return or a single person, two for spouses who file separately (§ 26a EStG: common costs by half). */
export function estInputs(r: Reader, client: Client, year: EstYear, assessment = r.one('couple').text('assessment') || 'joint'): EstInput[] {
  const home = r.one('residence')
  const status = home.text('status')
  const joint = hasSpouse(r) && assessment !== 'single'
  if (status === 'limited') return inputsFor(r, client, year, false).map((input) => limit(input))
  if (status !== 'request') return inputsFor(r, client, year, joint)
  // § 1 Abs. 3, § 1a EStG: splitting only for nationals and families within the EU and EEA, and only when nearly all income is taxed here.
  const together = joint && home.flag('eu')
  const quarters = home.has('state') ? quartersOf(home.text('state'), year) : Number(home.text('quarters')) || 4
  const inputs = inputsFor(r, client, year, together)
  const tests = inputs.map((input, i) => {
    const foreign = together ? home.money('foreign') + home.money('foreignSpouse') : home.money(i === 0 ? 'foreign' : 'foreignSpouse')
    return requestAllowed({ german: computeEst({ ...input, capitalMode: 'tariff' }).sumOfIncome, foreign, basicAllowance: tariffFree(year), quarters, persons: together ? 2 : 1 })
  })
  if (tests.every((t) => t.allowed)) return inputs
  return inputsFor(r, client, year, false).map((input) => limit(input, `Der Antrag auf unbeschränkte Steuerpflicht geht nicht: Weniger als 90 % der Einkünfte sind in Deutschland steuerpflichtig, und die übrigen liegen über ${formatCents(tests[0]!.limit).replace(/,00$/, '')} € (§ 1 Abs. 3 EStG). Gerechnet wird mit beschränkter Steuerpflicht.`))
}

/** § 32b Abs. 1 Satz 1 Nr. 5, § 50 Abs. 2 Satz 2 Nr. 4 EStG: other income raises the rate of employees only. */
function limit(input: EstInput, text?: string): EstInput {
  const [person] = input.persons
  const counts = Boolean(person.employment?.wages || person.employment?.extraordinary)
  const dropped = !counts && person.foreignExempt ? ['Einkünfte ohne deutsche Steuer zählen bei beschränkter Steuerpflicht nur neben Arbeitslohn.'] : []
  return { ...input, liability: 'limited', persons: [counts ? person : { ...person, foreignExempt: undefined }], notes: [...(text ? [text] : []), ...(input.notes ?? []), ...dropped] }
}

function inputsFor(r: Reader, client: Client, year: EstYear, joint: boolean): EstInput[] {
  const spouse = hasSpouse(r)
  const alone = !joint && spouseAbroad(r)
  const persons = spouse ? people : (['A'] as Person[])
  const files = joint ? [persons] : persons.map((p) => [p])
  return files.map((members, index) => {
    const half = spouse && !joint && !alone
    /** The first gets the odd cent, and everything when the other one is not taxed here without limits. */
    const part = (amount: Cents): Cents => (alone ? (index === 0 ? amount : 0) : half ? (index === 0 ? amount - Math.floor(amount / 2) : Math.floor(amount / 2)) : amount)
    const s = r.one('special')
    const notes: string[] = []
    const note = (text: string) => void (notes.includes(text) || notes.push(text))
    for (const m of index === 0 ? r.list('monument') : []) if (m.filled && !m.has('completed')) note(`${m.name || 'Baudenkmal'}: Das Jahr des Abschlusses fehlt. Ohne es gibt es keinen Abzug.`)
    const children = (alone && index ? [] : r.list('child')).map((c): EstChild => {
      const state = c.text('state')
      const third = isThirdState(state)
      const wholeYear = !c.has('monthsThere') || c.number('monthsThere') >= (c.has('months') ? c.number('months') : 12)
      return {
        name: c.name || undefined, birthDate: c.date('birthDate'), months: c.has('months') ? c.number('months') : undefined,
        share: c.text('share') === 'half' || half || (!spouse && !c.has('share')) ? 'half' : 'full',
        childcare: part(c.money('childcare')), schoolFees: part(c.money('schoolFees')), trainingMonths: c.number('training') || undefined, singleParentMonths: c.number('alone') || undefined,
        // R 33b Abs. 3 EStR: a child abroad has no lump sum to hand on, unless it lived here for a part of the year.
        disability: (c.number('degree') || c.flag('helpless')) && index === 0 && !(third && wholeYear) ? { degree: c.number('degree'), helpless: c.flag('helpless') } : undefined,
        ...(third && { quarters: quartersOf(state, year) }),
        ...(third && (c.has('familyBenefit') || !hasChildBenefit(state)) && { familyBenefit: c.money('familyBenefit') }),
        ...(state && { careQuarters: quartersOf(state, year) }),
        ...(state && state !== 'DE' && !wholeYear && { abroadMonths: Math.round(c.number('monthsThere')) }),
        ...(half && { twoReturns: true }),
      }
    })
    const household = (kind: string) => part(sum(r.list('household').filter((h) => (h.text('kind') || 'craftsmen') === kind).map((h) => h.money('labour'))))
    const persons = members.map((p) => personOf(r, p, client, year, (owner) => (owner === 'both' ? (joint ? (p === 'A' ? 1 : 0) : spouse ? 0.5 : 1) : owner === p ? 1 : 0), note)) as EstInput['persons']
    return {
      year,
      persons,
      averaging: farmAverageOf(r, members[0]!, year, sum(persons.map((x) => x.farming ?? 0)), note),
      notes,
      widowSplitting: !spouse && r.one('couple').flag('widow'),
      children,
      deductions: {
        churchTaxPaid: part(s.money('churchPaid') - s.money('churchRefund')), donations: part(sum(r.list('donation').map((d) => d.money('amount')))), partyDonations: part(s.money('party')),
        maintenanceExSpouse: s.money('exSpouse') ? { amount: part(s.money('exSpouse')), insurance: part(s.money('exSpouseInsurance')) } : undefined, other: part(s.money('other')), monument: part(sum(r.list('monument').map((m) => m.money('deduction')))),
      },
      burdens: {
        general: part(sum(r.list('burden').map((b) => b.money('amount') - b.money('refunded')))),
        support: index === 0 ? r.list('support').filter((x) => x.money('paid')).map((x) => ({ paid: x.money('paid'), insurance: x.money('insurance'), ownIncome: x.money('ownIncome'), grants: x.money('grants'), months: x.has('months') ? x.number('months') : undefined, quarters: x.has('state') ? quartersOf(x.text('state'), year) : ((Number(x.text('country')) || 4) as Quarters) })) : [],
        careLevels: index === 0 ? r.list('careFor').filter((x) => x.has('level')).map((x) => Number(x.text('level')) as 2 | 3 | 4 | 5) : [],
      },
      losses: { carryForward: part(r.one('loss').money('forward')), carryBack: part(r.one('loss').money('back')) },
      credits: {
        minijob: household('minijob'), services: household('services'), craftsmen: household('craftsmen'), foreignTax: sum(members.map((p) => r.one('foreign', p).money('tax'))),
        foreign: members.flatMap((p) => r.list('foreignIncome', p).filter((x) => x.filled && x.text('treat') !== 'deduct').map((x) => ({ state: x.text('state'), income: x.money('income'), tax: x.money('tax') }))),
        energy: r.list('energy').filter((e) => e.money('cost') && e.has('completed')).map((e) => ({ completed: e.number('completed'), cost: part(e.money('cost')), consultant: part(e.money('consultant')) })),
      },
      prepaid: { incomeTax: part(r.one('prepaid').money('incomeTax')), soli: part(r.one('prepaid').money('soli')), churchTax: part(r.one('prepaid').money('church')) },
    }
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Outcome

export interface EstOutcome {
  joint: boolean
  /** One, or two when the spouses file separately. */
  results: EstResult[]
  steps: TaxStep[]
  warnings: string[]
  /** Income tax, surcharge and church tax. */
  total: Cents
  payable: Cents
  /** Sum of the special deduction for Riester contracts, 0 when the allowance alone is better. */
  riester: { deducted: Cents; allowance: Cents; advantage: Cents }
}

const riesterOf = (r: Reader, members: Person[], year: EstYear) => {
  const { max } = estParams(year).riester
  const entries = members.map((p) => r.one('riester', p)).filter((e) => e.money('contribution') > 0)
  return { deducted: sum(entries.map((e) => Math.min(max, e.money('contribution') + e.money('allowance')))), allowance: sum(entries.map((e) => e.money('allowance'))) }
}

/** § 10a EStG: the deduction counts when it saves more income tax than the allowance is worth; the allowance is then added to the tax. */
function withRiester(input: EstInput, plain: EstResult, claim: { deducted: Cents; allowance: Cents }): { result: EstResult; advantage: Cents } {
  if (!claim.deducted) return { result: plain, advantage: 0 }
  const lump = plain.steps.find((s) => s.law === '§ 10c EStG')
  // The lump sum of § 10c is untouched by § 10a, so it has to be deducted next to it.
  const result = computeEst({ ...input, deductions: { ...input.deductions, other: (input.deductions?.other ?? 0) + claim.deducted + (lump ? -lump.amount : 0) } })
  const advantage = plain.incomeTax - result.incomeTax - claim.allowance
  if (advantage <= 0) return { result: plain, advantage: 0 }
  const steps: TaxStep[] = []
  for (const step of result.steps) {
    if (step.label === 'Übrige Sonderausgaben') {
      const rest = step.amount + claim.deducted
      if (rest) steps.push({ ...step, amount: rest, ...(lump ? { label: lump.label, law: lump.law } : {}) })
      steps.push({ ...step, label: 'Altersvorsorge (Riester)', law: '§ 10a Abs. 1 EStG', amount: -claim.deducted })
    } else if (step.label === 'Festzusetzende Einkommensteuer') {
      steps.push({ ...step, label: 'Anspruch auf Riester-Zulage', law: '§ 10a Abs. 2, § 2 Abs. 6 EStG', amount: claim.allowance }, { ...step, amount: step.amount + claim.allowance })
    } else if (step.law === '§ 36 Abs. 4 EStG') steps.push({ ...step, amount: step.amount + claim.allowance, label: step.amount + claim.allowance >= 0 ? 'Nachzahlung' : 'Erstattung' })
    else steps.push(step)
  }
  const balance = { ...result.balance, incomeTax: result.balance.incomeTax + claim.allowance, total: result.balance.total + claim.allowance }
  return { result: { ...result, incomeTax: result.incomeTax + claim.allowance, balance, steps: steps.map((s, i) => ({ ...s, step: i + 1 })) }, advantage }
}

const burdenOf = (result: EstResult): Cents => result.incomeTax + result.soli + result.churchTax

export function estOutcome(r: Reader, client: Client, year: EstYear, options: { assessment?: 'joint' | 'single'; adjust?: (input: EstInput) => EstInput } = {}): EstOutcome {
  const inputs = estInputs(r, client, year, options.assessment).map((i) => options.adjust?.(i) ?? i)
  const joint = inputs[0]!.persons.length === 2
  const results = inputs.map((input, index) => {
    const claim = riesterOf(r, joint ? people : [people[index]!], year)
    return { claim, ...withRiester(input, computeEst(input), claim) }
  })
  const several = results.length > 1
  const steps = results.flatMap(({ result }, i) => result.steps.map((s) => (several ? { ...s, label: `${inputs[i]!.persons[0].name}: ${s.label}` } : s)))
  const used = results.filter((x) => x.advantage > 0)
  return {
    joint,
    results: results.map((x) => x.result),
    steps: steps.map((s, i) => ({ ...s, step: i + 1 })),
    warnings: results.flatMap((x) => x.result.warnings),
    total: sum(results.map((x) => burdenOf(x.result))),
    payable: sum(results.map((x) => x.result.balance.total)),
    riester: { deducted: sum(used.map((x) => x.claim.deducted)), allowance: sum(used.map((x) => x.claim.allowance)), advantage: sum(used.map((x) => x.advantage)) },
  }
}

/** § 10d Abs. 2 EStG: what is left of the loss brought forward, and the loss of the year itself. */
export function lossAfter(outcome: EstOutcome, forward: Cents): Cents {
  const used = -sum(outcome.steps.filter((s) => s.law === '§ 10d Abs. 2 EStG').map((s) => s.amount))
  return Math.max(0, forward - used) + sum(outcome.results.map((r) => Math.max(0, -r.totalIncome)))
}

/** Loss at the end of a year as our own return has it; 0 without one. */
export function openLoss(db: Db, client: Client, year: number): Cents {
  const row = findReturn(db, client.id, year, 'est')
  if (!row || !isEstYear(year)) return 0
  const { reader, outcome } = estFigures(db, client, year, row)
  return lossAfter(outcome, reader.one('loss').money('forward'))
}

export interface EstFigures {
  reader: Reader
  outcome: EstOutcome
}
export function estReader(db: Db, client: Client, year: number, row: ReturnRow | null): Reader {
  const data = row ? dataOf(row) : {}
  const form = estFormFor(data)
  const filed = filedReader(row, form)
  if (filed) return filed
  return new Reader(form, data, estSuggestions(db, client, year, data))
}
export function estFigures(db: Db, client: Client, year: EstYear, row: ReturnRow | null = findReturn(db, client.id, year, 'est')): EstFigures {
  const reader = estReader(db, client, year, row)
  const outcome = estOutcome(reader, client, year)
  return { reader, outcome: { ...outcome, warnings: [...outcome.warnings, ...lossWarnings(reader, year)] } }
}
