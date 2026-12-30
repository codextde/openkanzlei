import { z } from 'zod'
import { addMonths, endOfMonth, formatMonth, makeDate, today } from '../../../core/dates.ts'
import { type Cents, sum } from '../../../core/money.ts'
import { computeGewst } from '../../../core/tax/gewst.ts'
import { computeKst, isUntaxed } from '../../../core/tax/kst.ts'
import { prepayments } from '../../../core/tax/deadlines.ts'
import { mulDiv } from '../../../core/tax/est.ts'
import { farmProfitOf } from '../../../core/tax/farming.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client } from '../../module.ts'
import { requireStaff } from '../portal/service.ts'
import { placeOf } from '../practice/plan.ts'
import type { DueRow } from './account.ts'
import { bodyView, businessLimit, planBody, type Status } from './bodyTax.ts'
import { fiscalYearsOf, isCorporation, isPartnership } from './books.ts'
import { gewstFigures, gewstInput, kstFigures, kstInput } from './corporate.ts'
import { estOutcome, estReader, isEstYear, openLoss } from './est.ts'
import { festFigures } from './fest.ts'
import { snapshot } from './snapshot.ts'
import { type FarmBooks, farmBooks, ownProfit } from './farmBooks.ts'
import { type Forecast, forecast, forecastProfit } from './forecast.ts'
import { keepForm, originalOf, partOf, taxedAs, tradeLoss } from './formChange.ts'
import { estForm } from './forms/est.ts'
import { type Data, findGroup, Reader, splitPath, type Suggestions } from './forms/types.ts'
import { prepaymentDraft } from './letterTexts.ts'
import { sendToOffice } from './letters.ts'
import { ownIncome, paysTradeTax } from './incomeKind.ts'
import { limits } from './limits.ts'
import { suggestLoss } from './lossForward.ts'
import { withoutOneOffs } from './oneOffs.ts'
import { kindsFor } from './returns.ts'
import { taxNames } from './states.ts'
import { findReturn, lossAt } from './store.ts'

type PlanTax = 'est' | 'kst' | 'gewst'
export interface Amounts {
  main: Cents
  soli: Cents
  church: Cents
}
export interface PlanQuarter extends Amounts {
  quarter: number
  due: string
  /** Over, or paid: it stays as it is. */
  fixed: boolean
}
export interface PrepaymentPlan {
  tax: PlanTax
  set: Amounts
  expected: Amounts
  /** Expected less set. */
  difference: Cents
  basis: [label: string, amount: Cents][]
  /** Nobody has said yet whether the body is exempt; the figures count it as taxed. */
  question?: string
  quarters: PlanQuarter[]
  proposal: PlanQuarter[]
  /** Several towns ask for the trade tax: the amounts are their sums and have to be set town by town. */
  shared: boolean
  /** lower: ask for less. raise: the office may ask for more. fits: nothing to do. late: all dates are over. */
  advice: 'lower' | 'raise' | 'fits' | 'late'
  text: string
}
const total = (a: Amounts) => a.main + a.soli + a.church
const none: Amounts = { main: 0, soli: 0, church: 0 }

/** The profit to plan with: the forecast of the year itself, or of the year before when nothing is booked yet. */
function outlook(db: Db, owner: Client, year: number, method?: Forecast['method']): { base: number; f: Forecast } | null {
  const own = forecast(db, owner, year, method)
  if (own) return { base: year, f: own }
  const before = forecast(db, owner, year - 1, method)
  return before && { base: year - 1, f: before }
}
const labelOf = (o: { base: number; f: Forecast }) => (o.f.until === o.f.months.at(-1) ? `Ergebnis ${o.base} vor Steuern` : `Ergebnis ${o.base} vor Steuern, gebucht bis ${formatMonth(o.f.until)} und hochgerechnet`)

function corporation(db: Db, owner: Client, year: number, o: { base: number; f: Forecast }) {
  const { reader, question } = kstFigures(db, owner, o.base)
  const input = kstInput(reader, o.base)
  const { surcharges, ...taxes } = input.expensed ?? {}
  const spheres = input.exempt || input.ideal !== undefined ? planBody(db, owner, o.base, o.f) : null
  /** Somebody's own figure for the year stays. */
  const ahead = (field: string, own: Cents, value: Cents) => (reader.one('legal').has(field) && !reader.one('legal').sourceOf(field) ? own : value)
  // Of an exempt body only the businesses count, before their taxes, with the limit of the year.
  const businesses = (y: number) => input.exempt && { ...input.exempt, income: ahead('businessIncome', input.exempt.income, spheres!.income), profit: ahead('businessProfit', input.exempt.profit, spheres!.profit) + sum(Object.values(taxes).map((n) => n ?? 0)), limit: input.exempt.limit === null ? null : businessLimit(y) }
  const planned = { ...input, profit: o.f.total, expensed: { surcharges }, prepaid: {}, ideal: input.ideal === undefined ? undefined : ahead('ideal', input.ideal, spheres!.ideal) }
  const base = computeKst({ ...planned, exempt: businesses(o.base) })
  return { question, donations: isUntaxed({ exempt: businesses(year) }) ? 0 : (input.donations ?? 0), result: year === o.base ? base : computeKst({ ...planned, year, exempt: businesses(year), ...(isCorporation(taxedAs(db, originalOf(owner), year - 1)) ? { lossForward: lossAt(db, owner.id, 'kst', year - 1)?.amount ?? base.lossForward } : { lossForward: 0, donationsForward: 0 }) }) }
}

/** Trade tax on a given profit, with the financing costs of the booked months carried on to the end of the year. */
function tradeTax(db: Db, owner: Client, year: number, o: { base: number; f: Forecast }, profit: Cents) {
  const input = gewstInput(gewstFigures(db, owner, o.base).reader, owner, o.base)
  const booked = o.f.booked.filter((b) => b !== null).length
  const scaled = Object.fromEntries(Object.entries(input.financing ?? {}).map(([k, v]) => [k, mulDiv(v ?? 0, o.f.months.length, booked)]))
  const base = computeGewst({ ...input, profit, financing: scaled, prepaid: 0 })
  const change = tradeLoss(db, owner, year)
  return year === o.base ? base : computeGewst({ ...input, year, profit, financing: scaled, prepaid: 0, lossForward: partOf(lossAt(db, owner.id, 'gewst', year - 1)?.amount ?? base.lossForward, change), lossShare: change.share ?? undefined })
}
function tradeProfit(db: Db, owner: Client, year: number, o: { base: number; f: Forecast }): Cents {
  if (isCorporation(owner)) {
    const { result, donations } = corporation(db, owner, year, o)
    const status = (kstFigures(db, owner, o.base).reader.one('legal').text('status') || null) as Status | null
    const { noTrade, withoutTrade } = bodyView(db, owner, fiscalYearsOf(db, owner.id, o.base), status)
    return noTrade ? 0 : result.incomeBeforeDonations - donations - (withoutTrade && planBody(db, owner, o.base, o.f).assets)
  }
  const profit = expectedProfit(db, owner, o)
  if (!isPartnership(owner)) return profit
  const now = festFigures(db, owner, o.base).result
  return profit + now.total - now.profit
}

/** Both fiscal years of a farm carried on to their end, then split; a farm that is only a part of the books, or at average rates, stays as it is. */
function expectedFarm(db: Db, firm: Client, year: number): FarmBooks | null {
  const farm = farmBooks(db, firm, year)
  if (!farm?.whole || farm.method === 'flat') return farm
  // Harvest comes once a year: where the months cannot be compared, the last full year says more than an average month.
  const over = (y: number): Cents | null => {
    const years = fiscalYearsOf(db, firm.id, y)
    return years.length && years.at(-1)!.end < today() ? (ownProfit(db, firm, y, years)?.profit ?? null) : null
  }
  const whole = (y: number): Cents | null => {
    const f = over(y) === null ? forecast(db, firm, y) : null
    return over(y) ?? (f?.method === 'lastYear' ? forecastProfit(db, firm, y, f) : null) ?? over(y - 1) ?? (f && forecastProfit(db, firm, y, f))
  }
  const calendar = farm.cycle === 'calendar'
  const ending = calendar ? 0 : (whole(year) ?? farm.ending)
  const beginning = whole(calendar ? year : year + 1) ?? (farm.beginning || ending)
  const share = farmProfitOf(ending, beginning, farm.cycle)
  return { ...farm, ending, beginning, endingShare: share.ending, beginningShare: share.beginning, current: share.ending + share.beginning }
}
function expectedProfit(db: Db, firm: Client, o: { base: number; f: Forecast }): Cents {
  const farm = ownIncome(db, firm)?.kind === 'farm' ? expectedFarm(db, firm, o.base) : null
  return farm ? farm.current : forecastProfit(db, firm, o.base, o.f)
}

/** Entries of the year; what is still empty is taken from the year before without what happens once, the profits of linked businesses from their forecast. */
export function expectedReader(db: Db, owner: Client, year: number, basis: PrepaymentPlan['basis'], method?: Forecast['method']): Reader | null {
  const [row, lastRow] = [findReturn(db, owner.id, year, 'est'), findReturn(db, owner.id, year - 1, 'est')]
  if (!row && !lastRow) return null
  const data: Data = row ? snapshot(estReader(db, owner, year, row)) : {}
  const last: Data = lastRow ? withoutOneOffs(snapshot(estReader(db, owner, year - 1, lastRow))) : {}
  const hasMoney = (key: string, values: Record<string, unknown>) => findGroup(estForm, splitPath(`${key}/x/x`).group)?.fields.some((f) => f.type === 'money' && !f.keep && Number(values[f.id] ?? 0) !== 0)
  for (const [key, items] of Object.entries(last)) {
    const own = (data[key] ??= [])
    for (const item of items) {
      const mine = own.find((x) => x.id === item.id)
      if (!mine) {
        if (!row || !own.some((x) => hasMoney(key, x.values))) own.push({ id: item.id, values: { ...item.values } })
      } else if (!hasMoney(key, mine.values)) mine.values = { ...item.values, ...mine.values }
    }
  }
  delete data.prepaid
  delete data.loss
  const loss: Suggestions = {}
  suggestLoss(loss, db, owner.id, 'est', year, () => openLoss(db, owner, year - 1))
  for (const person of ['A', 'B'] as const) {
    for (const item of data[`business:${person}`] ?? []) {
      const firm = item.values.client ? getClient(db, Number(item.values.client)) : null
      const o = firm && outlook(db, firm, year, method)
      if (!firm || !o) continue
      const profit = expectedProfit(db, firm, o)
      const trade = paysTradeTax(db, firm) ? tradeTax(db, firm, year, o, profit) : null
      Object.assign(item.values, { profit, base: trade?.base ?? null, paid: trade?.tax ?? null })
      basis.push([`Gewinn ${firm.name}, hochgerechnet`, profit])
    }
    for (const item of data[`farm:${person}`] ?? []) {
      const firm = item.values.client ? getClient(db, Number(item.values.client)) : null
      const farm = firm && expectedFarm(db, firm, year)
      if (!firm || !farm) continue
      const { ending, endingShare, beginning, beginningShare } = farm
      Object.assign(item.values, { ending, endingShare, beginning, beginningShare })
      basis.push([`Gewinn ${firm.name}, Anteile zweier Wirtschaftsjahre`, endingShare + beginningShare])
    }
    for (const item of data[`partnership:${person}`] ?? []) {
      const firm = item.values.client ? keepForm(taxedAs(db, getClient(db, Number(item.values.client)), year)) : null
      const o = firm && isPartnership(firm) ? outlook(db, firm, year, method) : null
      const now = firm && o ? festFigures(db, firm, o.base).result : null
      const share = now?.partners.find((p) => p.id === item.values.partner)
      if (!firm || !o || !now || !share) continue
      const more = expectedProfit(db, firm, o) - now.profit
      const trade = paysTradeTax(db, firm) ? tradeTax(db, firm, year, o, tradeProfit(db, firm, year, o)) : null
      const part = (n: Cents) => mulDiv(n, share.numerator, share.denominator)
      Object.assign(item.values, { profit: share.total + part(more), base: trade ? part(trade.base) : null, paid: trade ? part(trade.tax) : null })
      basis.push([`Anteil an ${firm.name}, hochgerechnet`, share.total + part(more)])
    }
  }
  return new Reader(estForm, data, loss)
}

function expectedTax(db: Db, owner: Client, tax: PlanTax, year: number, method?: Forecast['method']): { amounts: Amounts; basis: PrepaymentPlan['basis']; question?: string } | null {
  if (tax === 'est') {
    if (!isEstYear(year)) return null
    const basis: PrepaymentPlan['basis'] = []
    const reader = expectedReader(db, owner, year, basis, method)
    if (!reader) return null
    const { results } = estOutcome(reader, owner, year)
    const all = (pick: (r: (typeof results)[number]) => Cents) => sum(results.map(pick))
    basis.push(['Zu versteuerndes Einkommen', all((r) => r.taxableIncome)], ['Einkommensteuer', all((r) => r.incomeTax)])
    const withheld = all((r) => r.withheld.incomeTax)
    if (withheld) basis.push(['Durch Lohnsteuer und Kapitalertragsteuer gedeckt', withheld])
    const rest = (n: Cents) => Math.max(0, n)
    return { basis, amounts: { main: rest(all((r) => r.balance.incomeTax)), soli: rest(all((r) => r.balance.soli)), church: rest(all((r) => r.balance.churchTax)) } }
  }
  const o = outlook(db, owner, year, method)
  if (!o) return null
  if (tax === 'kst') {
    const { result: r, question } = corporation(db, owner, year, o)
    return { question, basis: [[labelOf(o), o.f.total], ['Zu versteuerndes Einkommen', r.taxableIncome]], amounts: { main: Math.max(0, r.provision.corporateTax), soli: Math.max(0, r.provision.soli), church: 0 } }
  }
  const r = tradeTax(db, owner, year, o, tradeProfit(db, owner, year, o))
  return { question: isCorporation(owner) ? kstFigures(db, owner, o.base).question : undefined, basis: [[labelOf(o), o.f.total], ['Gewerbeertrag nach Freibetrag', r.taxableIncome], ['Steuermessbetrag', r.base]], amounts: { main: r.tax, soli: 0, church: 0 } }
}

/** Spreads what is still missing over the dates to come, in full euros and above the limits of the law. */
function propose(tax: PlanTax, quarters: PlanQuarter[], expected: Amounts): PlanQuarter[] {
  const open = quarters.filter((q) => !q.fixed)
  const small = tax !== 'gewst' && expected.main < limits.prepaymentYear
  const part = (field: keyof Amounts) => (open.length ? Math.floor(Math.max(0, expected[field] - sum(quarters.filter((q) => q.fixed).map((q) => q[field]))) / open.length / 100) * 100 : 0)
  const main = part('main')
  const skip = small || main < (tax === 'gewst' ? limits.tradePrepaymentQuarter : limits.prepaymentQuarter)
  return quarters.map((q) => (q.fixed ? q : { ...q, ...(skip ? none : { main, soli: part('soli'), church: part('church') }) }))
}

function prepaymentPlan(db: Db, owner: Client, tax: PlanTax, year: number, method?: Forecast['method']): PrepaymentPlan | null {
  const found = expectedTax(db, owner, tax, year, method)
  if (!found) return null
  const now = today()
  const rows = Map.groupBy(db.all<DueRow & { paid: number }>("SELECT d.*, (SELECT COUNT(*) FROM taxPayments p WHERE p.dueId = d.id) AS paid FROM taxDues d WHERE clientId = ? AND tax = ? AND year = ? AND kind = 'prepayment'", [owner.id, tax, year]), (r) => r.quarter)
  const quarters = prepayments(tax, year, placeOf(db, owner.id)).map((d, i): PlanQuarter => {
    const set = rows.get(i + 1) ?? []
    const due = set[0]?.due ?? d.due
    return { quarter: i + 1, due, fixed: due < now || set.some((r) => r.paid), main: sum(set.map((r) => r.main)), soli: sum(set.map((r) => r.soli)), church: sum(set.map((r) => r.church)) }
  })
  const add = (list: Amounts[]): Amounts => ({ main: sum(list.map((q) => q.main)), soli: sum(list.map((q) => q.soli)), church: sum(list.map((q) => q.church)) })
  const set = add(quarters)
  const difference = total(found.amounts) - total(set)
  const proposal = propose(tax, quarters, found.amounts)
  const open = quarters.some((q) => !q.fixed)
  const step = tax === 'gewst' ? limits.tradePrepaymentQuarter : limits.prepaymentQuarter
  const plan = { tax, set, expected: found.amounts, difference, basis: found.basis, question: found.question, quarters, proposal, shared: new Set([...rows.values()].flat().map((r) => r.town)).size > 1 }
  // § 37 Abs. 3 Satz 3 EStG: 15 months after the end of the year.
  const until = endOfMonth(addMonths(makeDate(year, 12, 1), 15))
  if (Math.abs(difference) < step * 4) return { ...plan, advice: 'fits', text: 'Die festgesetzten Vorauszahlungen passen zur erwarteten Steuer.' }
  if (!open) {
    if (difference < 0) return { ...plan, advice: 'late', text: `Alle Termine für ${year} sind vorbei. Zu viel Gezahltes kommt mit dem Bescheid zurück; mit einem Antrag auf Herabsetzung geht es schneller.` }
    return { ...plan, advice: 'late', text: difference >= limits.prepaymentRaise && tax !== 'gewst' ? `Alle Termine für ${year} sind vorbei. Das Finanzamt kann bis ${formatMonth(until)} noch nachträglich erhöhen. Der Betrag sollte bereitliegen.` : `Alle Termine für ${year} sind vorbei. Mit dem Bescheid ist eine Nachzahlung zu erwarten.` }
  }
  return difference < 0
    ? { ...plan, advice: 'lower', text: 'Es ist mehr festgesetzt als erwartet. Ein Antrag auf Herabsetzung lohnt sich.' }
    : { ...plan, advice: 'raise', text: 'Es ist weniger festgesetzt als erwartet. Mit einer Anpassung entfällt die Nachzahlung und mögliche Zinsen; vorgeschrieben ist der Antrag nicht.' }
}

const zPlan = { year: z.number().int().min(2020).max(2100), method: z.enum(['lastYear', 'average']).optional() }
const zTax = z.enum(['est', 'kst', 'gewst'])

export const planningApi = {
  /** Expected taxes of a year beside the prepayments that are set. */
  plan: client('steuern:read', zPlan, (c, i) => {
    const owner = keepForm(taxedAs(c.db, c.client, i.year))
    const taxes: PlanTax[] = kindsFor(c.db, owner).filter((k) => k !== 'fest')
    const o = owner.legalForm === 'privat' ? null : outlook(c.db, owner, i.year, i.method)
    return { forecast: o && { year: o.base, ...o.f }, plans: taxes.flatMap((tax) => prepaymentPlan(c.db, owner, tax, i.year, i.method) ?? []) }
  }),
  planLetter: client('steuern:read', { ...zPlan, tax: zTax }, (c, i) => {
    const p = prepaymentPlan(c.db, keepForm(taxedAs(c.db, c.client, i.year)), i.tax, i.year, i.method)
    if (!p) throw new AppError('Für dieses Jahr gibt es noch keine Zahlen.')
    return prepaymentDraft({ client: c.client, tax: taxNames[i.tax] as 'Einkommensteuer', year: i.year, set: total(p.set), expected: total(p.expected), base: p.basis, quarters: p.proposal.filter((q) => !q.fixed).map((q) => ({ due: q.due, amount: total(q) })) })
  }),
  sendPlanLetter: client('steuern:write', { subject: z.string().trim().min(3).max(300), body: z.string().trim().min(20, 'Der Brief ist leer.').max(12_000), channel: z.enum(['post', 'fax', 'besst', 'elster', 'hand']), tax: zTax, year: zPlan.year }, async (c, i) => {
    requireStaff(c.user)
    const documentId = await sendToOffice(c.db, c.client, i, c.user)
    c.audit('prepaymentLetter', 'taxAccount', c.clientId, { tax: i.tax, year: i.year, documentId })
    return { documentId }
  }),
}
