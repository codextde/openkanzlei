import { year as yearOf } from '../../../core/dates.ts'
import { type Cents, formatEuro, sum } from '../../../core/money.ts'
import { mulDiv } from '../../../core/tax/est.ts'
import { exemptSteps, type Participation, ownShare } from '../../../core/tax/kst.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { readRows } from '../../rows.ts'
import type { FiscalYear } from '../clients/index.ts'
import { bookFigures, businessProfit, fiscalYearsOf, isCorporation, untaxedPart } from './books.ts'
import { gewstFigures, gewstInput, type KstFigures, kstFigures } from './corporate.ts'
import { automaticId, type Data, only, pathOf, type Reader, type Suggestions, type Value, type Values } from './forms/types.ts'
import { isDone, type ReturnRow } from './store.ts'

const lasting = ['controlled', 'parent', 'parentName', 'parentTaxNumber', 'since', 'paidByParent']
/** The profit transfer agreement of a company in a year: what its newest corporation tax return up to then says. */
export function controlOf(db: Db, clientId: number, year: number): Values | null {
  const rows = db.all<Pick<ReturnRow, 'id' | 'data' | 'filedData' | 'status'>>("SELECT id, data, filedData, status FROM taxReturns WHERE clientId = ? AND kind = 'kst' AND year <= ? ORDER BY year DESC LIMIT 1", [clientId, year])
  const [data] = readRows('Körperschaftsteuererklärung', rows, (row) => JSON.parse((isDone(row) && row.filedData) || row.data) as Data)
  if (!data) return null
  const values = data.control?.find((i) => i.id === only)?.values
  // Counts from the calendar year in which the agreement takes effect (§ 14 Abs. 1 Satz 2 KStG).
  if (!values?.controlled || (values.since && yearOf(String(values.since)) > year)) return null
  return Object.fromEntries(Object.entries(values).filter(([key]) => lasting.includes(key)))
}
const parentOf = (db: Db, clientId: number, year: number): number | null => Number(controlOf(db, clientId, year)?.parent ?? 0) || null

/** Companies whose income this client taxes. */
export function membersOf(db: Db, clientId: number, year: number): Client[] {
  // The column and not the JSON: a broken return is still found here, and reading it below stops whatever is saved.
  const rows = db.all<{ clientId: number }>("SELECT DISTINCT clientId FROM taxReturns WHERE kind = 'kst' AND year <= ? AND groupParent IN (?, -1) ORDER BY clientId", [year, clientId])
  if (!rows.length) return []
  // Two companies that name each other would never end.
  const above = new Set([clientId])
  for (let id = parentOf(db, clientId, year); id && !above.has(id); id = parentOf(db, id, year)) above.add(id)
  return rows.filter((r) => !above.has(r.clientId) && parentOf(db, r.clientId, year) === clientId).map((r) => getClient(db, r.clientId))
}

const putter = (list: Suggestions, group: string, id: string, source: string) => (field: string, value: Value) => value !== null && value !== 0 && value !== '' && (list[pathOf(group, id, field)] = { value, source })
/** Income of the subsidiaries for the corporation tax of the parent. */
export function suggestMembers(db: Db, members: Client[], year: number, list: Suggestions): { entries: string[]; transferred: Cents } {
  let transferred = 0
  const entries = members.map((m) => {
    const id = automaticId('org', m.id)
    const { reader, input, result, interest: { own: interest } } = kstFigures(db, m, year)
    const put = putter(list, 'member', id, `Körperschaftsteuer ${m.name}`)
    const of = (kind: Participation['kind']) => sum((input.participations ?? []).filter((p) => p.kind === kind && exemptSteps(p).length).map((p) => p.amount))
    put('name', m.name)
    put('taxNumber', m.taxNumber)
    put('income', result.attributed ?? 0)
    put('dividends', of('dividend'))
    put('gains', of('saleGain'))
    put('shareLosses', of('loss'))
    if (input.controlled?.paidByParent) put('compensation', input.controlled.compensation)
    put('capitalTax', reader.one('withheld').money('capitalTax'))
    put('soli', reader.one('withheld').money('soli'))
    put('interest', interest.expenses)
    put('interestIncome', interest.income)
    put('depreciation', interest.depreciation + (input.donations ?? 0) + (input.donationsForward ?? 0) - result.donationsForward)
    transferred += (input.controlled?.transferred ?? 0) - (input.controlled?.absorbed ?? 0)
    return id
  })
  return { entries, transferred }
}

/** Trade income of the subsidiaries and the places where all of them pay wages. */
export function suggestTradeMembers(db: Db, client: Client, members: Client[], year: number, data: Data, list: Suggestions): Record<string, string[]> {
  if (!members.length) return {}
  const wagesOf = (c: Client) => {
    const years = fiscalYearsOf(db, c.id, year)
    return years.length ? bookFigures(db, c, years).wages : 0
  }
  const places: { id: string; name: string; multiplier: number; wages: Cents; source: string }[] = []
  const typed = data.municipality ?? []
  if (!typed.length) places.push({ id: automaticId('ort', client.id), name: client.city ?? 'Gemeinde', multiplier: client.tradeTaxRate ?? 0, wages: wagesOf(client), source: client.name })
  const member = members.map((m) => {
    const id = automaticId('org', m.id)
    const { reader, result } = gewstFigures(db, m, year)
    const put = putter(list, 'member', id, `Gewerbesteuer ${m.name}`)
    put('name', m.name)
    put('income', result.attributed ?? 0)
    const own = gewstInput(reader, m, year).municipalities
    for (const [i, p] of own.entries()) places.push({ id: automaticId('ort', m.id, i), name: p.name, multiplier: p.multiplier, wages: p.wages || (own.length === 1 ? wagesOf(m) : 0), source: m.name })
    return id
  })
  const known = new Set([...typed.map((t) => String(t.values.name ?? '')), ...places.map((p) => p.name)])
  if (known.size < 2) return { member }
  for (const p of places) {
    const put = putter(list, 'municipality', p.id, `Löhne und Hebesatz von ${p.source}`)
    put('name', p.name)
    put('multiplier', p.multiplier)
    put('wages', p.wages)
  }
  return { member, municipality: places.map((p) => p.id) }
}

/** Shares in corporations count at the parent, by the rules for the parent (§ 15 Satz 1 Nr. 2 KStG, § 7a GewStG). */
function sharesAtParent(items: Participation[], corporate: boolean): Cents {
  if (corporate) return sum(items.flatMap(exemptSteps).map((s) => s.amount))
  return -untaxedPart(sum(items.map((p) => (p.kind === 'loss' ? -p.amount : p.amount))))
}
/** Profit of a subsidiary for the trade tax. */
export const sharesOfMember = (db: Db, client: Client, year: number, items: Participation[]): Cents => {
  const parent = parentOf(db, client.id, year)
  return sharesAtParent(items, !parent || isCorporation(getClient(db, parent)))
}

/** Interest the barrier refuses to this company; inside a group by what each one pays. */
export function refusedShare(db: Db, client: Client, year: number, own: KstFigures): Cents {
  const parent = own.input.controlled ? parentOf(db, client.id, year) : null
  if (own.input.controlled && !(parent && isCorporation(getClient(db, parent)))) return 0
  const top = parent ? kstFigures(db, getClient(db, parent), year) : own
  const total = top.input.nonDeductible?.interestLimit ?? 0
  const paid = top.interest.own.expenses + sum(top.reader.list('member').map((m) => m.money('interest')))
  return total && paid ? mulDiv(total, own.interest.own.expenses, paid) : parent ? 0 : total
}

/** Profit of a parent that is no corporation: its own without the transfers, and the income of its subsidiaries (§ 14 Abs. 1 Satz 1, Abs. 5 KStG). */
export function profitWithMembers(db: Db, client: Client, year: number, years: FiscalYear[]): { profit: Cents; attributed: Cents; source: string } | null {
  const plain = businessProfit(db, client, years)
  if (!plain) return null
  const members = client.profitMethod === 'euer' ? [] : membersOf(db, client.id, year)
  if (!members.length) return { ...plain, attributed: 0 }
  const { received, covered } = bookFigures(db, client, years).group
  let [own, attributed] = [plain.profit - received.amount + covered.amount, 0]
  for (const m of members) {
    const { input, result } = kstFigures(db, m, year)
    const compensation = input.controlled?.paidByParent ? input.controlled.compensation : 0
    own += compensation
    attributed += (result.attributed ?? 0) + sharesAtParent(input.participations ?? [], false) - ownShare(compensation)
  }
  return { profit: own + attributed, attributed, source: `${plain.source} mit Einkommen von ${members.map((m) => m.name).join(', ')} (Organschaft)` }
}

/** What does not fit together between the books, the agreement and the subsidiaries. `transferred`: what linked subsidiaries say. */
export function groupWarnings(r: Reader, transferred: Cents | null): string[] {
  const [control, receipts] = [r.one('control'), r.one('receipts')]
  const list: string[] = []
  const received = receipts.money('received') - receipts.money('covered')
  if (control.flag('controlled')) {
    const left = r.one('result').money('profit')
    if (!control.has('since')) list.push('Organschaft: Es fehlt, seit wann der Gewinnabführungsvertrag wirkt.')
    if (left && !control.money('transferred') && !control.money('absorbed')) list.push(`Organschaft: Die Abführung des Ergebnisses von ${formatEuro(left)} ist noch nicht gebucht.`)
    else if (left) list.push(`Organschaft: ${formatEuro(left)} bleiben nach der Abführung in der Gesellschaft. Der Vertrag verlangt den ganzen Gewinn; eine Rücklage braucht einen wirtschaftlichen Grund (§ 14 Abs. 1 Satz 1 Nr. 4 KStG).`)
  } else if (control.money('transferred')) list.push(`Abgeführte Gewinne von ${formatEuro(control.money('transferred'))} sind gebucht, aber keine Organschaft ist angegeben. Ohne sie dürfen sie das Einkommen nicht mindern (§ 8 Abs. 3 KStG).`)
  if (received && !r.list('member').length) list.push(`Gewinnabführungen von ${formatEuro(received)} sind gebucht, aber keine Tochter ist eingetragen. Ihr Einkommen fehlt hier.`)
  else if (transferred !== null && transferred !== received) list.push(`Die Abführung ist verschieden gebucht: hier ${formatEuro(received)}, bei den Töchtern ${formatEuro(transferred)}.`)
  return list
}
