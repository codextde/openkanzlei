import { addDays, month, year as yearOf } from '../../../core/dates.ts'
import { ageOn } from '../../../core/hr/worktime.ts'
import { type Cents, sum } from '../../../core/money.ts'
import { annuityShare, type Business, type CapitalIncome, type EstPerson, mulDiv, partialIncomePercent, pensionTaxable } from '../../../core/tax/est.ts'
import { type BorderCountry, borderWages, type BorderWork, exemptWages, type ExemptWages, francRate, fromFrancs } from '../../../core/tax/est/abroad.ts'
import { type FundKind, type Funds, type FundSale } from '../../../core/tax/est/funds.ts'
import { abridgedShare, accountRelease, lumpPayment, moveOut, takenOverPension } from '../../../core/tax/est/pensions.ts'
import { flatTimberCosts, simpleCut, splitTimber } from '../../../core/tax/est/timber.ts'
import type { Entry, Person, Reader } from './forms/types.ts'
import { saleValues } from './laterPrice.ts'

const all = (list: Entry[], field: string): Cents => sum(list.map((x) => x.money(field)))
/** Notes appear with the result: something is entered, but a value it needs is missing. */
export type Note = (text: string) => void

// ---------------------------------------------------------------------------------------------------------------------
// N-AUS

/** One job with work in several states shares its wages and days: the first entry that has a value counts. */
export function jobsAbroad(entries: Entry[]) {
  const jobs = new Map<string, Entry[]>()
  for (const e of entries) {
    const key = e.name.trim().toLowerCase() || e.id
    jobs.set(key, [...(jobs.get(key) ?? []), e])
  }
  return [...jobs.values()].map((list) => {
    const first = (field: string) => list.map((e) => e.number(field)).find((n) => n !== 0) ?? 0
    const [gross, untaxed, certified] = [first('gross'), first('untaxed'), first('certified')]
    const split = exemptWages({ total: gross + untaxed + certified, domestic: first('domestic'), days: first('days'), states: list.map((e) => ({ direct: e.money('direct'), days: e.number('daysAbroad') })) })
    return { entries: list, total: gross + untaxed + certified, untaxed, certified, days: first('days'), exempt: split.exempt }
  })
}

export interface Abroad {
  /** Change of the taxable wages against the certificates. */
  wages: Cents
  /** General costs of the job that belong to the exempt part. */
  moved: Cents
  exempt?: ExemptWages
}
export function workAbroad(r: Reader, p: Person, note: Note): Abroad {
  const entries = r.list('abroad', p)
  // § 32b Abs. 1 Satz 1 Nr. 4 EStG: other agreements raise the rate only when they say so.
  const counting = entries.filter((e) => e.text('basis') !== 'organisation' || e.flag('reserve'))
  const result = { wages: 0, moved: 0, amount: all(counting, 'exempt'), extraordinary: all(counting, 'extraordinary'), costs: all(counting, 'costs') }
  for (const job of jobsAbroad(entries)) {
    const exempt = all(job.entries, 'exempt')
    result.wages += job.untaxed + job.certified - exempt
    if (job.total > 0) result.moved += sum(job.entries.map((e) => mulDiv(e.money('shared'), Math.min(exempt, job.total), job.total)))
    const text = job.entries[0]!.name || 'Arbeit im Ausland'
    if (job.entries.some((e) => e.filled) && !exempt) note(`${text}: Ohne Arbeitstage bleibt der ganze Lohn steuerpflichtig. Es fehlen die Arbeitstage im Jahr und im Ausland.`)
  }
  if (!result.amount && !result.extraordinary && !result.costs) return { wages: result.wages, moved: result.moved }
  return { wages: result.wages, moved: result.moved, exempt: { amount: result.amount, extraordinary: result.extraordinary, costs: result.costs + result.moved } }
}

// ---------------------------------------------------------------------------------------------------------------------
// N-Gre

/** Amounts of a cross-border commuter in euro. */
export function borderJob(e: Entry, year: number) {
  const country = (e.text('country') || 'CH') as BorderCountry
  const francs = country === 'CH' && e.text('currency') === 'CHF'
  const rate = e.has('rate') ? Math.round(e.number('rate') * 100) : (francRate(year) ?? 0)
  const euro = (field: string): Cents => (francs ? fromFrancs(e.money(field), rate) : e.money(field))
  const work: BorderWork = { country, gross: euro('gross'), taxFree: euro('taxFree'), additions: euro('additions'), withheld: euro('withheld') }
  return { work, euro, rateMissing: francs && !rate }
}
export function borderJobs(r: Reader, p: Person, year: number, note: Note) {
  const jobs = r.list('border', p).filter((e) => e.filled).map((e) => {
    const { work, euro, rateMissing } = borderJob(e, year)
    const name = e.name || 'Grenzgänger'
    if (rateMissing) note(`${name}: Der Umrechnungskurs für ${year} fehlt.`)
    if (!work.gross) note(`${name}: Der Bruttolohn fehlt. Davon hängt ab, wie viel Schweizer Steuer zählt.`)
    const extraordinary = euro('extraordinary')
    // The taxable wages may be entered by hand; whatever differs from the calculation is an addition.
    const wages = e.money('taxable') || borderWages(work).wages
    const border = { ...work, additions: work.additions + wages - borderWages(work).wages - extraordinary, name: e.name || undefined }
    return { border, extraordinary, pensionOwn: euro('pensionOwn'), pensionEmployer: euro('pensionEmployer'), other: euro('otherInsurance') }
  })
  const total = (pick: (j: (typeof jobs)[number]) => Cents) => sum(jobs.map(pick))
  return { jobs: jobs.map((j) => j.border), extraordinary: total((j) => j.extraordinary), pensionOwn: total((j) => j.pensionOwn), pensionEmployer: total((j) => j.pensionEmployer), other: total((j) => j.other) }
}

// ---------------------------------------------------------------------------------------------------------------------
// KAP-INV, KAP-BET

const fundKind = (e: Entry) => (e.text('kind') || 'other') as FundKind
export function fundsOf(r: Reader, p: Person, note: Note): Funds | undefined {
  const items = r.list('fund', p).filter((e) => e.filled)
  const sales = r.list('fundSale', p).filter((e) => e.filled)
  const allowance = r.one('fundAllowance', p)
  for (const e of [...items, ...sales]) if (!e.has('kind')) note(`${e.name || 'Fonds'}: Die Art des Fonds fehlt. Gerechnet wird ohne Teilfreistellung.`)
  for (const e of items) if (!(e.money('first') && e.money('last')) && (e.money('first') || e.money('last') || e.money('paidBefore'))) note(`${e.name || 'Fonds'}: Für die Vorabpauschale braucht es den Wert am Anfang und am Ende des Vorjahres.`)
  if (!items.length && !sales.length && !allowance.filled) return undefined
  return {
    items: items.map((e) => ({ kind: fundKind(e), distributions: e.money('distributions'), advance: e.money('advance') })),
    sales: sales.map(saleOf),
    certified: allowance.money('certified'),
    allowanceUsed: allowance.money('used'),
  }
}
export const saleGain = (e: Entry): Cents => e.money('price') - e.money('cost') - e.money('costs') - e.money('advances')
/** The gain may be entered by hand, so the price follows from it. */
function saleOf(e: Entry): FundSale {
  const bought = e.date('bought')
  const gain = e.has('gain') ? e.money('gain') : saleGain(e)
  return {
    kind: fundKind(e), price: gain + e.money('cost'), cost: e.money('cost'), costs: 0, advances: 0,
    oldCost: e.has('oldCost') ? e.money('oldCost') : undefined, oldGain: e.has('oldGain') ? e.money('oldGain') : undefined, protected: bought !== undefined && bought < '2009-01-01',
  }
}

/** Shares from assessments, in the same pots as the certificates of a bank. */
export function sharedCapital(r: Reader, p: Person): Required<Pick<CapitalIncome, 'other' | 'shares' | 'tariffIncome' | 'foreignTax' | 'withheldTax' | 'withheldSoli' | 'withheldChurchTax'>> {
  const list = r.list('sharedCapital', p)
  return {
    other: all(list, 'income') - all(list, 'stocks') - all(list, 'lossOther') + all(list, 'untaxed') - all(list, 'untaxedStocks'), shares: all(list, 'stocks') - all(list, 'lossStocks') + all(list, 'untaxedStocks'),
    tariffIncome: all(list, 'tariff'), foreignTax: all(list, 'foreign'), withheldTax: all(list, 'tax'), withheldSoli: all(list, 'soli'), withheldChurchTax: all(list, 'church'),
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// R-AV/bAV, R-AUS

type Provision = NonNullable<EstPerson['provisions']>[number]
const provision = '§ 22 Nr. 5'
/** Percent of an annuity that is taxed; null when the start or the date of birth is missing. */
function yieldShare(e: Entry, birthDate: string | undefined, term: boolean): number | null {
  const start = e.date('start')
  if (!start || !birthDate) return null
  const age = ageOn(birthDate, start)
  const end = term ? e.date('end') : undefined
  if (term && !end) return null
  return end ? abridgedShare(ageOn(start, addDays(end, 1)), age) : annuityShare(age)
}

export function provisionsOf(r: Reader, p: Person, birthDate: string | undefined, year: number, note: Note): Provision[] {
  const list: Provision[] = []
  for (const e of r.list('provisionPay', p).filter((x) => x.filled)) {
    const kind = e.text('kind') || 'full'
    const amount = e.money('amount')
    const name = e.name || 'Riester und Betriebsrente'
    const add = (taxable: Cents, rule: string, extra: Partial<Provision> = {}) => void list.push({ label: name, law: `${provision} ${rule} EStG`, taxable, ...extra })
    if (!amount) note(`${name}: Der Betrag der Leistung fehlt.`)
    else if (kind === 'small') add(amount, 'Satz 13, § 34 Abs. 1', { fifth: true })
    else if (kind === 'fund' && e.has('startYear')) add(takenOverPension({ amount, startYear: e.number('startYear'), base: e.money('base') || undefined, months: e.has('months') ? e.number('months') : undefined }), 'Satz 11', { ownLumpSum: true })
    else if (kind === 'basic') add(basicShare(e, year, note).taxable, 'Satz 2 Buchst. a')
    else if (kind === 'life' || kind === 'term') {
      const share = yieldShare(e, birthDate, kind === 'term')
      if (share === null) note(`${name}: Für den Ertragsanteil fehlen ${kind === 'term' ? 'Beginn, Ende' : 'der Beginn'} oder das Geburtsdatum. Gerechnet wird mit dem vollen Betrag.`)
      add(mulDiv(amount, share ?? 100, 100, 'down'), 'Satz 2 Buchst. a')
    } else if (kind === 'lump') add(lumpPayment(amount, e.money('contributions'), e.flag('half')), 'Satz 2 Buchst. b, c')
    else {
      if (kind === 'fund') note(`${name}: Das Jahr des Versorgungsbeginns fehlt. Ohne es gibt es keinen Freibetrag.`)
      add(amount, 'Satz 1')
    }
  }
  const h = r.one('housing', p)
  if (h.filled) list.push(...housingOf(h, year, note))
  return list
}

function housingOf(h: Entry, year: number, note: Note): Provision[] {
  const kind = h.text('kind') || 'yearly'
  const account = h.money('account')
  const one = (taxable: Cents, rule: string): Provision[] => [{ label: 'Wohnförderkonto', law: `${provision} ${rule} EStG`, taxable }]
  if (kind === 'release') return one(accountRelease(account), 'Satz 5')
  if (kind === 'moved') {
    if (h.has('start') && h.has('moved')) return one(moveOut(account, yearsUp(h.date('start')!, h.date('moved')!)), 'Satz 6')
    note('Wohnförderkonto: Es fehlt der Beginn der Auszahlungsphase oder der Tag des Auszugs.')
    return []
  }
  if (!h.money('reduction') && !(h.has('start') && yearOf(h.date('start')!) > year)) note('Wohnförderkonto: Für den jährlichen Betrag fehlt der Beginn der Auszahlungsphase oder das Geburtsdatum.')
  return h.money('reduction') ? one(h.money('reduction'), 'Satz 4') : []
}
/** Years begun between two days. */
const yearsUp = (from: string, to: string) => ageOn(from, to) + (from.slice(5) === to.slice(5) ? 0 : 1)

function basicShare(e: Entry, year: number, note: Note): { taxable: Cents } {
  if (!e.has('start')) note(`${e.name || 'Rente'}: Der Beginn fehlt. Gerechnet wird mit der Hälfte wie bei Beginn bis 2005.`)
  else if (!e.has('taxFree') && year > yearOf(e.date('start')!) + 1) note(`${e.name || 'Rente'}: Der festgeschriebene steuerfreie Teil fehlt. Er steht im Bescheid des Vorjahres.`)
  return pensionTaxable({ amount: e.money('amount'), startYear: e.has('start') ? yearOf(e.date('start')!) : 2005, taxFree: e.has('taxFree') ? e.money('taxFree') : undefined })
}

/** Foreign pensions: taxed here like their German counterparts, or exempt and only part of the rate (§ 32b Abs. 1 Nr. 3 EStG). */
export function foreignPensions(r: Reader, p: Person, birthDate: string | undefined, year: number, note: Note): { taxed: Provision[]; exempt: Cents } {
  const taxed: Provision[] = []
  let exempt = 0
  for (const e of r.list('foreignPension', p).filter((x) => x.filled)) {
    const kind = e.text('kind') || 'statutory'
    const amount = e.money('amount')
    const name = [e.name || 'Ausländische Rente', e.text('country')].filter(Boolean).join(', ')
    if (!amount) {
      note(`${name}: Der Betrag der Rente fehlt.`)
      continue
    }
    let [taxable, law] = [amount, `${provision} Satz 1 EStG`]
    if (kind === 'statutory') [taxable, law] = [basicShare(e, year, note).taxable, '§ 22 Nr. 1 Satz 3 Buchst. a Doppelbuchst. aa EStG']
    else if (kind !== 'company') {
      const share = yieldShare(e, birthDate, kind === 'term')
      if (share === null) note(`${name}: Für den Ertragsanteil fehlen Beginn, Ende oder Geburtsdatum. Gerechnet wird mit dem vollen Betrag.`)
      taxable = mulDiv(amount, share ?? 100, 100, 'down')
      law = kind === 'companyOwn' ? `${provision} Satz 2 Buchst. a EStG` : '§ 22 Nr. 1 Satz 3 Buchst. a Doppelbuchst. bb EStG'
    }
    if (e.text('taxed') === 'there') exempt += taxable
    else taxed.push({ label: name, law, taxable })
  }
  return { taxed, exempt }
}

// ---------------------------------------------------------------------------------------------------------------------
// L, 34b, V-Sonstige

export function farmsOf(r: Reader, p: Person, year: number): { farming: Cents; sales: Business[] } {
  const farms = r.list('farm', p)
  return {
    farming: all(farms, 'endingShare') + all(farms, 'beginningShare'),
    sales: farms.flatMap((f) => { const sale = saleValues(r, p, year, f); return sale ? [{ name: f.name || undefined, farm: true, profit: 0, ...sale }] : [] }),
  }
}

/** Income from timber within this calendar year and its favoured parts. */
export function timberParts(e: Entry): { income: Cents; half: Cents; quarter: Cents } {
  const flat = e.flag('flat') ? flatTimberCosts(e.money('income'), e.money('standing')) : 0
  const share = Math.round((e.has('share') ? e.number('share') : 100) * 100)
  const income = mulDiv(e.money('income') + e.money('standing') - flat - e.money('costs'), share, 10_000)
  const { half, quarter } = splitTimber({ income, ordinary: e.number('ordinary'), calamity: e.number('calamity'), forced: e.number('forced'), allowedCut: e.number('allowedCut') || simpleCut(e.number('hectares')) })
  return { income, half, quarter }
}
export function timberOf(r: Reader, p: Person, note: Note): EstPerson['timber'] {
  const list = r.list('timber', p).filter((e) => e.filled)
  if (!list.length) return undefined
  for (const e of list) if (!e.number('calamity') && !e.number('forced') && !e.money('half') && !e.money('quarter')) note(`${e.name || 'Holznutzung'}: Die Festmeter Schadholz fehlen. Ohne sie gilt der volle Steuersatz.`)
  return { income: sum(list.map((e) => timberParts(e).income)), half: all(list, 'half'), quarter: all(list, 'quarter') }
}

export const otherRentals = (r: Reader, p: Person) => r.list('otherRental', p).filter((e) => e.filled).map((e) => ({ income: e.money('result'), expenses: 0 }))

export const purchaseMonth = (e: Entry, year: number): number | undefined => (e.has('bought') && yearOf(e.date('bought')!) === year ? month(e.date('bought')!) : undefined)

// ---------------------------------------------------------------------------------------------------------------------
// § 22 Nr. 6 EStG

/** § 52 Abs. 30 Satz 2 EStG: payments from this year on. */
export const usufructFrom = 2027
/** As much as the payer may deduct: 60 % of the cost of shares under § 17 EStG (§ 3c Abs. 2 EStG), nothing for private property (§§ 21, 23 EStG). */
export const usufructPercent = (e: Entry): number => (e.text('kind') === 'property' ? 0 : e.has('percent') ? Math.min(100, e.number('percent')) : e.text('kind') === 'shares17' ? partialIncomePercent : 100)
export const usufructOf = (r: Reader, p: Person, year: number): Cents =>
  sum(r.list('usufruct', p).filter((e) => year >= usufructFrom && (!e.has('paid') || yearOf(e.date('paid')!) === year)).map((e) => mulDiv(e.money('amount') - e.money('costs'), Math.round(usufructPercent(e) * 100), 10_000)))
