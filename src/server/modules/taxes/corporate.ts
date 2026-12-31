import { diffDays, makeDate, year as yearOf } from '../../../core/dates.ts'
import { type Cents, sum } from '../../../core/money.ts'
import { computeGewst, type GewstInput, type GewstResult } from '../../../core/tax/gewst.ts'
import { computeKst, isUntaxed, type KstInput, type KstResult, type Participation } from '../../../core/tax/kst.ts'
import { taxDuties } from '../../../core/tax/legalForms.ts'
import type { ContinuedLoss, ShareChange } from '../../../core/tax/kst/shareChange.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { bodyView, putStatus, type Status, statusInput } from './bodyTax.ts'
import { assetCorrections, type BookFigures, type BookValue, bookFigures, businessProfit, cashResult, fiscalYearsOf, isCorporation, isPartnership, namesOf, untaxedPart } from './books.ts'
import { contributionAccount, type ContributionResult } from './contribution.ts'
import { farmPartOf, ownProfit, withoutFarm } from './farmBooks.ts'
import { allocateYear } from './fest.ts'
import { originalOf, partOf, taxedAs, tradeLoss } from './formChange.ts'
import { gewstForm } from './forms/gewst.ts'
import { kstForm } from './forms/kst.ts'
import { type Data, type Entry, only, pathOf, Reader, type Suggestions, type Value, withAutomatic } from './forms/types.ts'
import { paysTradeTax } from './incomeKind.ts'
import { interestFigures, type InterestFigures } from './interest.ts'
import { lossWarnings, suggestLoss } from './lossForward.ts'
import { openStatus } from './states.ts'
import { dataOf, filedDataOf, findReturn, isDone, prepaidFor, type ReturnRow } from './store.ts'
import { controlOf, groupWarnings, membersOf, profitWithMembers, refusedShare, sharesOfMember, suggestMembers, suggestTradeMembers } from './taxGroup.ts'

export const suggest = (list: Suggestions, group: string, field: string, value: Value | undefined, source: string): void => {
  if (value !== null && value !== undefined && value !== 0) list[pathOf(group, only, field)] = { value, source }
}
const accounts = (...values: BookValue[]) => {
  const list = values.flatMap((v) => v.accounts).map((a) => a.nr)
  return `Buchführung, ${list.length === 1 ? 'Konto' : 'Konten'} ${list.slice(0, 4).join(', ')}${list.length > 4 ? ' und weitere' : ''}`
}
/** A filed return speaks for itself; before that the books and other returns fill the gaps. */
export const filedReader = (row: ReturnRow | null, form: Reader['form']): Reader | null => {
  const data = filedDataOf(row)
  return data && new Reader(form, data)
}

// ---------------------------------------------------------------------------------------------------------------------
// Corporation tax

/** What the municipality knows about one of its businesses. */
export interface BusinessFacts {
  /** The loss counts as handed over to the municipality (§ 8 Abs. 3 and 7 KStG). */
  hiddenLoss: boolean
  contribution: Record<'opening' | 'paidIn' | 'paidOut' | 'equity' | 'nominal', Cents> | null
}
let factsOf: (db: Db, client: Client, year: number) => BusinessFacts | null = () => null
export const onBusinessFacts = (find: typeof factsOf): void => void (factsOf = find)

function kstSuggestions(db: Db, client: Client, year: number, all: BookFigures | null, years: FiscalYear[], data: Data): { list: Suggestions; books: BookFigures | null; question?: string } {
  const list: Suggestions = {}
  const { question, ...view } = putStatus(db, client, year, years, data, list)
  const f = all && view.forIncome(all)
  if (!findReturn(db, client.id, year, 'kst')) for (const [field, value] of Object.entries(controlOf(db, client.id, year) ?? {})) suggest(list, 'control', field, value, 'Vertrag aus dem Vorjahr')
  if (all && f) {
    const b = f.addBacks
    const cash = cashResult(db, client, years, all)
    suggest(list, 'result', 'profit', cash ?? f.result, `${cash === null ? 'Jahresabschluss' : 'Einnahmenüberschussrechnung'} ${namesOf(years)}`)
    if (cash === null) suggest(list, 'result', 'taxAdjustments', f.taxAdjustments, 'Buchungen nur in der Steuerbilanz')
    const back = (group: string, field: string, ...values: BookValue[]) => suggest(list, group, field, sum(values.map((v) => v.amount)), accounts(...values))
    back('taxes', 'corporateTax', b.corporateTax)
    back('taxes', 'soli', b.soli)
    back('taxes', 'tradeTax', b.tradeTax)
    back('taxes', 'capitalTax', b.capitalTax, b.capitalSoli)
    back('taxes', 'surcharges', b.surcharges)
    back('refused', 'entertainment', b.entertainment)
    back('refused', 'gifts', b.gifts)
    back('refused', 'fines', b.fines)
    back('refused', 'supervisoryBoard', b.supervisoryBoard)
    back('refused', 'other', b.other)
    back('exempt', 'income', f.exempt, f.shares.writeUp)
    suggestShares(list, f, data)
    const assets = assetCorrections(db, client.id, years)
    suggest(list, 'exempt', 'investment', assets.deduction, 'Investitionsabzugsbeträge der Anlagenbuchhaltung')
    suggest(list, 'exempt', 'investmentBack', assets.addBack, 'Investitionsabzugsbeträge der Anlagenbuchhaltung')
    suggest(list, 'exempt', 'reserveSurcharge', assets.surcharge, 'Rücklagen der Anlagenbuchhaltung')
    back('donations', 'amount', b.donations)
    if (view.status !== 'charity') suggest(list, 'donations', 'turnoverAndWages', f.turnover + f.wages, 'Umsatzerlöse und Löhne der Buchführung')
    back('withheld', 'capitalTax', b.capitalTax)
    back('withheld', 'soli', b.capitalSoli)
    suggest(list, 'contribution', 'nominal', f.nominalCapital, 'Gezeichnetes Kapital der Bilanz')
    const { received, covered, transferred, absorbed } = f.group
    back('control', 'transferred', transferred)
    back('control', 'absorbed', absorbed)
    back('receipts', 'received', received)
    back('receipts', 'covered', covered)
    const controlled = data.control?.[0]?.values.controlled ?? list[pathOf('control', only, 'controlled')]?.value
    if (controlled && (transferred.amount || absorbed.amount)) suggest(list, 'contribution', 'transfer', f.result + f.taxAdjustments, 'Steuerbilanzgewinn nach der Abführung')
  }
  const before = fiscalYearsOf(db, client.id, year - 1)
  // § 27 Abs. 7 KStG: no contribution account where nothing can be distributed.
  if (before.length && view.status !== 'charity') suggest(list, 'contribution', 'equity', bookFigures(db, client, before.slice(-1)).equity, `Eigenkapital zum Ende von ${before.at(-1)!.name}`)
  // Nothing passes on from a partnership or a sole owner (§ 1a Abs. 2 KStG, §§ 25, 20 Abs. 9 UmwStG).
  const prior = taxedAs(db, originalOf(client), year - 1)
  const lastReturn = isCorporation(prior) ? findReturn(db, client.id, year - 1, 'kst') : null
  const last = isCorporation(prior) && (lastReturn || before.length) ? kstFigures(db, prior, year - 1, lastReturn) : null
  if (isCorporation(prior)) suggestLoss(list, db, client.id, 'kst', year, () => last?.result.lossForward ?? 0)
  suggest(list, 'loss', 'bound', last?.result.lossBound, `Eigene Berechnung ${year - 1}`)
  if (last && lastReturn) {
    suggest(list, 'contribution', 'opening', last.contribution.closing, `Erklärung ${year - 1}`)
    suggest(list, 'donations', 'forward', last.result.donationsForward, `Erklärung ${year - 1}`)
  }
  const provisional = lastReturn && isDone(lastReturn) ? {} : { provisional: true as const }
  const forward = (field: string, value: number) => value && (list[pathOf('interestForward', only, field)] = { value, source: `Eigene Berechnung ${year - 1}`, ...provisional })
  if (last) {
    forward('interest', last.interest.next.forward)
    for (const e of last.interest.next.ebitdaForward) forward(`ebitda${year - e.year}`, e.amount)
  }
  const paid = prepaidFor(db, client.id, 'kst', year)
  if (paid) {
    suggest(list, 'prepaid', 'corporateTax', paid.main, 'Steuerkonto')
    suggest(list, 'prepaid', 'soli', paid.soli, 'Steuerkonto')
  }
  const distributed = db.value<number>('SELECT SUM(amount) FROM taxDistributions WHERE clientId = ? AND paidOn BETWEEN ? AND ?', [client.id, `${year}-01-01`, `${year}-12-31`])
  suggest(list, 'contribution', 'paidOut', distributed ?? 0, 'Ausschüttungen')
  const town = client.legalForm === 'bga' ? factsOf(db, client, year)?.contribution : null
  if (town) for (const [field, value] of Object.entries(town)) list[pathOf('contribution', only, field)] = { value, source: 'Kapitalertragsteuer bei der Gemeinde' }
  return { list, books: f, question }
}

/** What the books say about shares in corporations, less what is entered company by company. */
function suggestShares(list: Suggestions, { shares }: BookFigures, data: Data): void {
  const listed = (kind: Participation['kind']) => sum((data.participation ?? []).filter((p) => (p.values.kind ?? 'dividend') === kind).map((p) => Number(p.values.amount ?? 0)))
  const gain = Math.max(0, shares.gain.amount)
  const loss = Math.max(0, -shares.gain.amount) + Math.max(0, -shares.loss.amount)
  const open = Math.max(0, shares.smallDividend.amount - listed('dividend'))
  const known = Math.max(0, shares.dividend.amount - Math.max(0, listed('dividend') - shares.smallDividend.amount))
  suggest(list, 'shares', 'dividend', known, accounts(shares.dividend))
  suggest(list, 'shares', 'smallDividend', open, accounts(shares.smallDividend))
  suggest(list, 'shares', 'gain', Math.max(0, gain - listed('saleGain')), accounts(shares.gain))
  suggest(list, 'shares', 'loss', Math.max(0, loss - listed('loss')), accounts(shares.loss, ...(shares.gain.amount < 0 ? [shares.gain] : [])))
}

/** The change of the owners as entered, §§ 8c, 8d KStG. */
function shareChangeOf(loss: Entry, year: number): ShareChange | undefined {
  if (!loss.flag('acquired')) return undefined
  const [day, first] = [loss.date('changedOn'), makeDate(year, 1, 1)]
  const passed = day && yearOf(day) === year ? diffDays(first, day) / (diffDays(first, makeDate(year, 12, 31)) + 1) : 0
  return {
    percent: loss.has('percent') ? loss.number('percent') : undefined, part: passed, until: loss.has('untilChange') ? loss.money('untilChange') : undefined, rescue: (loss.text('rescue') || 'none') as ShareChange['rescue'],
    chain: (loss.text('chain') || undefined) as ShareChange['chain'], reserves: { shares: loss.money('shareValue'), assets: loss.money('assetValue'), equity: loss.money('equity'), untaxed: loss.money('untaxed') },
    restructuring: { kept: (loss.text('keep') || undefined) as NonNullable<ShareChange['restructuring']>['kept'], stopped: loss.flag('stopped') },
    continued: { sameBusiness: loss.flag('sameBusiness'), noEvent: loss.flag('noEvent'), independent: loss.flag('independent') },
  }
}
const continuedOf = (loss: Entry): ContinuedLoss | undefined => (loss.money('bound') ? { forward: loss.money('bound'), ended: loss.flag('boundEnded'), reserves: loss.money('boundReserves') } : undefined)

export function kstInput(r: Reader, year: number): KstInput {
  const v = (group: string, field: string) => r.one(group).money(field)
  const controlled = r.one('control').flag('controlled')
  const members = r.list('member')
  /** Tax withheld from a subsidiary counts at the parent (§ 19 Abs. 5 KStG). */
  const withheld = (field: string) => (controlled ? 0 : v('withheld', field) + sum(members.map((m) => m.money(field))))
  return {
    year,
    profit: v('result', 'profit'),
    taxAdjustments: v('result', 'taxAdjustments'),
    expensed: { corporateTax: v('taxes', 'corporateTax'), soli: v('taxes', 'soli'), tradeTax: v('taxes', 'tradeTax'), capitalTax: v('taxes', 'capitalTax'), surcharges: v('taxes', 'surcharges') },
    nonDeductible: {
      entertainment: v('refused', 'entertainment'), gifts: v('refused', 'gifts'), fines: v('refused', 'fines'), supervisoryBoard: v('refused', 'supervisoryBoard'), interestLimit: v('refused', 'interestLimit'), other: v('refused', 'other'),
    },
    hiddenDistributions: v('hidden', 'distributions'),
    hiddenContributions: v('hidden', 'contributions'),
    participations: participations(r),
    exemptIncome: v('exempt', 'income'),
    investmentDeduction: v('exempt', 'investment'),
    investmentAddBack: v('exempt', 'investmentBack'),
    reserveSurcharge: v('exempt', 'reserveSurcharge'),
    donations: v('donations', 'amount'),
    donationsForward: v('donations', 'forward'),
    turnoverAndWages: v('donations', 'turnoverAndWages'),
    lossForward: v('loss', 'forward'),
    lossBack: v('loss', 'back'),
    shareChange: shareChangeOf(r.one('loss'), year),
    continuedLoss: continuedOf(r.one('loss')),
    ...statusInput(r, year),
    controlled: controlled ? { transferred: v('control', 'transferred'), absorbed: v('control', 'absorbed'), compensation: v('control', 'compensation'), paidByParent: r.one('control').flag('paidByParent') } : undefined,
    received: v('receipts', 'received') - v('receipts', 'covered'),
    members: members.map((m) => ({
      name: m.name || 'Tochter', income: m.money('income'), compensation: m.money('compensation'),
      participations: ([['dividend', 'dividends'], ['saleGain', 'gains'], ['loss', 'shareLosses']] as const).map(([kind, field]): Participation => ({ kind, amount: m.money(field), share: 10_000, name: `über ${m.name || 'Tochter'}` })).filter((p) => p.amount),
    })),
    foreignTax: v('withheld', 'foreignTax'),
    prepaid: { corporateTax: v('prepaid', 'corporateTax'), soli: v('prepaid', 'soli') },
    withheld: { capitalTax: withheld('capitalTax'), soli: withheld('soli') },
  }
}

const participations = (r: Reader): Participation[] => [
  ...([['dividend', 'dividend', 10_000], ['saleGain', 'gain'], ['loss', 'loss']] as const).map(([kind, field, share]): Participation => ({ kind, amount: r.one('shares').money(field), share })).filter((p) => p.amount),
  ...r.list('participation').filter((p) => p.money('amount')).map((p) => ({ kind: (p.text('kind') || 'dividend') as Participation['kind'], amount: p.money('amount'), share: p.has('share') ? Math.round(p.number('share') * 100) : undefined, eu: p.flag('eu') || undefined, name: p.name || undefined })),
]

export interface KstFigures {
  reader: Reader
  input: KstInput
  result: KstResult
  contribution: ContributionResult
  interest: InterestFigures
  /** Nobody has said yet whether the body is exempt. */
  question?: string
}
/** `part`: only these fiscal years of the tax year, from the books alone. */
export function kstFigures(db: Db, owner: Client, year: number, row: ReturnRow | null = findReturn(db, owner.id, year, 'kst'), part?: FiscalYear[]): KstFigures {
  const client = taxedAs(db, owner, year)
  const own = part ? null : row
  const years = part ?? fiscalYearsOf(db, client.id, year)
  let books = years.length ? bookFigures(db, client, years) : null
  let question: string | undefined
  const filed = filedReader(own, kstForm)
  const suggestions: Suggestions = {}
  let [reader, transferred] = [filed!, null as number | null]
  if (!filed) {
    const data = own ? dataOf(own) : {}
    const found = kstSuggestions(db, client, year, books, years, data)
    Object.assign(suggestions, found.list)
    ;({ books, question } = found)
    // The first fiscal years of a tax year are figured from the books alone; the last one brings the subsidiaries.
    const members = part ? [] : membersOf(db, client.id, year)
    const group = suggestMembers(db, members, year, suggestions)
    if (members.length && group.entries.length === new Set([...(data.member ?? []).map((i) => i.id), ...group.entries]).size) transferred = group.transferred
    reader = new Reader(kstForm, withAutomatic(data, { member: group.entries }), suggestions)
    if (client.legalForm === 'bga' && factsOf(db, client, year)?.hiddenLoss) suggest(suggestions, 'hidden', 'distributions', Math.max(0, -computeKst(kstInput(reader, year)).incomeBeforeDonations), 'Dauerverlust ohne Begünstigung nach § 8 Abs. 7 KStG')
  }
  const interest = interestFigures(reader, kstInput(reader, year), books)
  if (interest.result && !filed) {
    suggest(suggestions, 'refused', 'interestLimit', interest.result.adjustment, 'Zinsschranke')
    for (const field of ['expenses', 'income', 'depreciation'] as const) suggest(suggestions, 'interest', field, interest.own[field], accounts(books?.interest[field] ?? { amount: 0, accounts: [] }))
  }
  const input = kstInput(reader, year)
  const c = reader.one('contribution')
  const result = computeKst(input)
  const warnings = [...(question ? [question] : []), ...result.warnings, ...lossWarnings(reader, year), ...groupWarnings(reader, transferred)]
  return { reader, input, interest, question, result: { ...result, warnings }, contribution: contributionAccount({ transfer: c.money('transfer'),  opening: c.money('opening'), paidIn: c.money('paidIn'), paidOut: c.money('paidOut'), equity: c.money('equity'), nominal: c.money('nominal') }) }
}

// ---------------------------------------------------------------------------------------------------------------------
// Trade tax

const financingFields = ['interest', 'annuities', 'silentPartner', 'movableRent', 'movableRentElectric', 'immovableRent', 'licences'] as const

/** From this year on the property tax itself is taken off; before, a part of the assessed value (§ 36 Abs. 4b GewStG). */
export const taxPaidCounts = 2025
export const propertyTaxOf = (db: Db, client: Client, year: number): Cents => {
  const years = fiscalYearsOf(db, client.id, year)
  return years.length ? bookFigures(db, client, years).addBacks.propertyTax.amount : 0
}
/** § 9 Nr. 1 Satz 1 GewStG until 2024: 1.2 % of the assessed value, which counts with 140 % (§ 121a BewG until 2024). */
export function propertyReduction(data: Data): { amount: Cents; rate: number } {
  const { assessedValue, assessedRate } = data.reductions?.find((i) => i.id === only)?.values ?? {}
  const rate = Number(assessedRate ?? 0) || 140
  return { amount: Math.round((Number(assessedValue ?? 0) * rate * 12) / 100_000), rate }
}

function gewstSuggestions(db: Db, client: Client, year: number, members: Client[], data: Data, part?: FiscalYear[]): { list: Suggestions; question?: string } {
  const list: Suggestions = {}
  let question: string | undefined
  const years = part ?? fiscalYearsOf(db, client.id, year)
  let refusedInterest = 0
  let inGroup = members.length > 0
  let forTrade = (f: BookFigures) => f
  if (isCorporation(client)) {
    const figures = kstFigures(db, client, year, undefined, part)
    const { input, result } = figures
    const view = bodyView(db, client, years, (figures.reader.one('legal').text('status') || null) as Status | null)
    const untaxed = isUntaxed(input)
    forTrade = (f) => view.forTrade(f, untaxed)
    if (figures.question) question = `${openStatus}Gerechnet ist ohne Befreiung. Die Frage steht in der Körperschaftsteuererklärung unter „Jahresergebnis“.`
    const given = untaxed || view.noTrade ? 0 : (input.donations ?? 0)
    refusedInterest = refusedShare(db, client, year, figures)
    if (input.controlled) {
      inGroup = true
      suggest(list, 'control', 'controlled', true, 'Körperschaftsteuer')
    }
    const shares = input.controlled ? sharesOfMember(db, client, year, input.participations ?? []) : 0
    suggest(list, 'profit', 'amount', view.noTrade ? 0 : result.incomeBeforeDonations - given + shares - view.withoutTrade, `Körperschaftsteuer, Einkommen vor Verlustabzug${view.withoutTrade ? ' ohne Vermögensverwaltung' : ''}`)
    suggest(list, 'profit', 'association', taxDuties[client.legalForm].allowance === 'association' || Boolean(input.exempt), input.exempt ? 'Körperschaftsteuer' : 'Rechtsform')
    suggest(list, 'donations', 'amount', given, 'Körperschaftsteuer')
    suggest(list, 'donations', 'turnoverAndWages', input.turnoverAndWages, 'Körperschaftsteuer')
    const between = sum((input.participations ?? []).filter((p) => p.kind === 'dividend' && !p.eu && (p.share ?? 0) >= 1000 && (p.share ?? 0) < 1500).map((p) => p.amount - Math.round(p.amount * 0.05)))
    suggest(list, 'additions', 'freeDividends', between, 'Dividenden aus Beteiligungen von 10 bis 15 %')
  } else if (isPartnership(client) && !part) {
    const { total, profit, partners } = allocateYear(db, client, year)
    // Subsidiaries come with their own trade income.
    const attributed = members.length ? (profitWithMembers(db, client, year, years)?.attributed ?? 0) : 0
    if (partners.length) suggest(list, 'profit', 'amount', total - attributed, 'Feststellung mit Sonderbetriebsvermögen')
    else suggest(list, 'profit', 'amount', profit - attributed, 'Gewinn der Gesellschaft')
  } else if (years.length) {
    const profit = part ? businessProfit(db, client, years) : ownProfit(db, client, year, years)
    const apart = part ? farmPartOf(db, client, years) : 0
    forTrade = (f) => withoutFarm(db, client, f)
    suggest(list, 'profit', 'amount', profit && profit.profit - apart - ('attributed' in profit ? Number(profit.attributed) : 0), profit?.source ?? '')
  }
  if (years.length) {
    const f = forTrade(bookFigures(db, client, years))
    for (const field of financingFields) suggest(list, 'financing', field, f.financing[field].amount, accounts(f.financing[field]))
    // Interest that did not lower the profit is not added, nor what a company of the same group has taxed as income (R 7.1 Abs. 5 GewStR).
    const without = [...(inGroup && f.interest.affiliated.amount ? [[f.interest.affiliated.amount, 'ohne Zinsen an verbundene Unternehmen'] as const] : []), ...(refusedInterest ? [[refusedInterest, 'nach der Zinsschranke'] as const] : [])]
    if (without.length) {
      delete list[pathOf('financing', only, 'interest')]
      suggest(list, 'financing', 'interest', f.financing.interest.amount - sum(without.map(([amount]) => amount)), `${accounts(f.financing.interest)}, ${without.map(([, why]) => why).join(', ')}`)
    }
    if (!isCorporation(client)) {
      const { dividend, smallDividend } = f.shares
      suggest(list, 'reductions', 'dividends', dividend.amount - untaxedPart(dividend.amount), accounts(dividend))
      suggest(list, 'additions', 'freeDividends', untaxedPart(smallDividend.amount), accounts(smallDividend))
    }
    if (year >= taxPaidCounts) suggest(list, 'reductions', 'property', f.addBacks.propertyTax.amount, accounts(f.addBacks.propertyTax))
  }
  if (year < taxPaidCounts) {
    const { amount, rate } = propertyReduction(data)
    suggest(list, 'reductions', 'property', amount, `1,2 % von ${rate} % des Einheitswerts`)
  }
  const last = () => tradeTaxBefore(db, client, year)
  const change = tradeLoss(db, client, year)
  suggestLoss(list, db, client.id, 'gewst', year, () => last()?.lossForward ?? 0, (amount) => partOf(amount, change))
  if (change.share !== null && list[pathOf('loss', only, 'forward')]) suggest(list, 'loss', 'share', change.share, `Gesellschafter zum Ende von ${year}`)
  // Only after an application under § 8d KStG there is anything to look for.
  if (db.value(`SELECT 1 FROM taxReturns WHERE clientId = ? AND kind = 'kst' AND year < ? AND data LIKE '%"rescue":"continued"%'`, [client.id, year])) suggest(list, 'loss', 'bound', last()?.lossBound, `Eigene Berechnung ${year - 1}`)
  const paid = prepaidFor(db, client.id, 'gewst', year)
  if (paid) suggest(list, 'prepaid', 'tradeTax', paid.main, 'Steuerkonto')
  return { list, question }
}

/** Trade tax of the year before, in the form the client had then. */
export function tradeTaxBefore(db: Db, client: Client, year: number): GewstResult | null {
  const prior = taxedAs(db, originalOf(client), year - 1)
  const row = findReturn(db, client.id, year - 1, 'gewst')
  return row || (paysTradeTax(db, prior) && fiscalYearsOf(db, client.id, year - 1).length) ? gewstFigures(db, prior, year - 1, row).result : null
}

export function gewstInput(r: Reader, client: Client, year: number): GewstInput {
  const v = (group: string, field: string) => r.one(group).money(field)
  const places: GewstInput['municipalities'] = []
  for (const m of r.list('municipality')) {
    const place = { name: m.name || client.city || 'Gemeinde', multiplier: m.number('multiplier', client.tradeTaxRate ?? 0), wages: m.money('wages'), owners: m.flag('owners') }
    const same = places.find((p) => p.name === place.name && p.multiplier === place.multiplier)
    if (same) Object.assign(same, { wages: same.wages! + place.wages, owners: same.owners || place.owners })
    else places.push(place)
  }
  return {
    year,
    legalForm: r.one('profit').flag('association') ? 'association' : (taxDuties[client.legalForm].allowance ?? 'person'),
    profit: v('profit', 'amount'),
    financing: Object.fromEntries(financingFields.map((f) => [f, v('financing', f)])),
    additions: { partnershipLoss: v('additions', 'partnershipLoss'), shareWriteDowns: v('additions', 'shareWriteDowns'), foreignTax: v('additions', 'foreignTax') },
    dividends: [{ share: 0, excluded: v('additions', 'freeDividends') }, { share: 10_000, included: v('reductions', 'dividends') }],
    reductions: { property: v('reductions', 'property'), extendedProperty: v('reductions', 'extendedProperty'), partnershipProfit: v('reductions', 'partnershipProfit'), foreignEstablishment: v('reductions', 'foreignEstablishment') },
    donations: v('donations', 'amount'),
    donationsForward: v('donations', 'forward'),
    turnoverAndWages: v('donations', 'turnoverAndWages'),
    lossForward: v('loss', 'forward'),
    lossShare: r.one('loss').has('share') ? Math.min(100, Math.max(0, r.one('loss').number('share'))) : undefined,
    controlled: r.one('control').flag('controlled'),
    members: r.list('member').map((m) => ({ name: m.name || 'Tochter', income: m.money('income') })),
    municipalities: places.length ? places : [{ name: client.city ?? 'Gemeinde', multiplier: client.tradeTaxRate ?? 0 }],
    prepaid: v('prepaid', 'tradeTax'),
  }
}

export interface GewstFigures {
  reader: Reader
  input: GewstInput
  result: GewstResult
}
/** What the corporation tax return says about the owners counts for the trade tax too (§ 10a Satz 10, 11 GewStG). */
function ownersOf(db: Db, client: Client, year: number, r: Reader): Pick<GewstInput, 'shareChange' | 'continuedLoss'> {
  const row = isCorporation(client) ? findReturn(db, client.id, year, 'kst') : null
  const values = row && dataOf(row).loss?.find((i) => i.id === only)?.values
  if (!values?.acquired && !values?.boundEnded) return r.one('loss').money('bound') ? { continuedLoss: { forward: r.one('loss').money('bound'), ended: false, reserves: 0 } } : {}
  const { input, result } = kstFigures(db, client, year, row)
  const { until, ...change } = input.shareChange ?? { until: undefined, part: 0, rescue: 'none' as const }
  return {
    // The share of the year is the same, the amounts are not.
    shareChange: input.shareChange && { ...change, part: until === undefined || !result.totalIncome ? change.part : Math.min(1, Math.max(0, until / result.totalIncome)) },
    continuedLoss: { forward: r.one('loss').money('bound'), ended: Boolean(values.boundEnded), reserves: input.continuedLoss?.reserves ?? 0 },
  }
}

export function gewstFigures(db: Db, owner: Client, year: number, row: ReturnRow | null = findReturn(db, owner.id, year, 'gewst'), part?: FiscalYear[]): GewstFigures {
  const client = taxedAs(db, owner, year)
  const own = part ? null : row
  let reader = filedReader(own, gewstForm)
  let question: string | undefined
  if (!reader) {
    const data = own ? dataOf(own) : {}
    const members = part ? [] : membersOf(db, client.id, year)
    const { list: suggestions, ...found } = gewstSuggestions(db, client, year, members, data, part)
    question = found.question
    const entries = suggestTradeMembers(db, client, members, year, data, suggestions)
    reader = new Reader(gewstForm, withAutomatic(data, { member: [], municipality: [], ...entries }), suggestions)
  }
  const input = { ...gewstInput(reader, client, year), ...(part ? {} : ownersOf(db, client, year, reader)) }
  const result = computeGewst(input)
  return { reader, input, result: { ...result, warnings: [...(question ? [question] : []), ...result.warnings, ...lossWarnings(reader, year)] } }
}
