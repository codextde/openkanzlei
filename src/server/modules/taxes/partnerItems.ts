import { type Cents, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { capitalDevelopment } from '../closing/capital.ts'
import { partnerBooks } from '../closing/partnerBooks.ts'
import { fullName, partnerIncome, shareholders } from '../closing/service.ts'
import { bookFigures, fiscalYearsOf, namesOf } from './books.ts'
import { farmBooks } from './farmBooks.ts'
import { automaticId, type Data, isAutomatic, only, pathOf, type Suggestions, type Value } from './forms/types.ts'
import { ownIncome } from './incomeKind.ts'
import { assumedPaid, type LimitedAccount } from './partners.ts'
import { profitWithMembers } from './taxGroup.ts'

/** Partners known from the annual accounts, for a return nobody has touched. */
export const partnersFromAccounts = (db: Db, client: Client, year: number): Data => {
  const people = shareholders(db, client.id, `${year}-12-31`)
  return people.length ? { partner: people.map((p) => ({ id: `s${p.id}`, values: { number: p.number, name: fullName(p), taxNumber: p.taxNumber, taxId: p.taxId, numerator: p.numerator, denominator: p.denominator, advance: p.advance || null } })) } : {}
}

export interface FromBooks {
  /** Entries by list, to be merged with the stored ones. */
  entries: Record<string, string[]>
  suggestions: Suggestions
}
const bookKinds = { pay: 'pay', rent: 'rent', interest: 'interest' } as const

/** Common profit, and every item of the special and supplementary balance sheets on its own. */
export function festFromBooks(db: Db, client: Client, year: number): FromBooks {
  const suggestions: Suggestions = {}
  const entries: Record<string, string[]> = { special: [], supplement: [] }
  const years = fiscalYearsOf(db, client.id, year)
  const put = (path: string, value: Value, source: string) => void (suggestions[path] = { value, source })
  const own = ownIncome(db, client)
  if (own) put(pathOf('result', only, 'kind'), own.kind, own.source)
  const farm = own?.kind === 'farm' ? farmBooks(db, client, year) : null
  if (farm) {
    put(pathOf('result', only, 'profit'), farm.current + farm.gains, farm.source)
    for (const [field, value] of [['ending', farm.endingShare], ['beginning', farm.beginningShare], ['saleGain', farm.gains]] as const) if (value) put(pathOf('result', only, field), value, farm.source)
  }
  const profit = years.length && own?.kind !== 'farm' ? profitWithMembers(db, client, year, years) : null
  if (profit) {
    put(pathOf('result', only, 'profit'), profit.profit, profit.source)
    if (client.profitMethod !== 'euer') {
      const { result, taxAdjustments } = bookFigures(db, client, years)
      const outside = profit.profit - result - taxAdjustments
      if (outside) put(pathOf('result', only, 'offBalance'), outside, 'Nicht abziehbare Ausgaben und andere Korrekturen')
    }
  }
  const items = new Map<string, { group: string; partner: string; kind?: string; what: string; amount: Cents; source: string }>()
  for (const { shareholder, special, supplement } of years.flatMap((fy) => partnerIncome(db, client, fy))) {
    for (const [group, book] of [['special', special], ['supplement', supplement]] as const) {
      for (const row of book.rows) {
        if (!row.end) continue
        const id = automaticId(shareholder.id, row.nr)
        const key = `${group}/${id}`
        const amount = (items.get(key)?.amount ?? 0) + (group === 'supplement' && row.side === 'cost' ? -row.end : row.end)
        items.set(key, {
          group, partner: `s${shareholder.id}`, what: row.name, amount, source: `${group === 'special' ? 'Sonderbilanz' : 'Ergänzungsbilanz'} ${year}`,
          ...(group === 'special' ? { kind: row.side === 'cost' ? 'costs' : row.income ? bookKinds[row.income] : 'other' } : {}),
        })
      }
    }
  }
  for (const [key, { group, source, ...values }] of items) {
    entries[group]!.push(key.split('/')[1]!)
    for (const [field, value] of Object.entries(values)) put(`${key}/${field}`, value, source)
  }
  return { entries, suggestions }
}

/** The account of every limited partner (§ 15a EStG): capital from the books, the rest from the year before. */
export function limitedFromBooks(db: Db, client: Client, year: number, data: Data, before: { accounts: Map<string, LimitedAccount>; assessed: boolean } | null): FromBooks {
  const suggestions: Suggestions = {}
  const people = shareholders(db, client.id, `${year}-12-31`).filter((s) => s.role === 'limited')
  const typed = (data.limited ?? []).filter((i) => !isAutomatic(i.id)).map((i) => ({ id: i.id, partner: String(i.values.partner ?? '') }))
  const automatic = people.map((s) => ({ id: automaticId(s.id), partner: `s${s.id}` })).filter((s) => !typed.some((x) => x.partner === s.partner))
  const years = fiscalYearsOf(db, client.id, year)
  const capital = years.map((fy) => capitalOf(db, client, fy))
  for (const { id, partner } of [...automatic, ...typed]) {
    const values = data.limited?.find((i) => i.id === id)?.values ?? {}
    const put = (field: string, value: Value, source: string, provisional = false) => void (suggestions[pathOf('limited', id, field)] = { value, source, ...(provisional ? { provisional: true as const } : {}) })
    const cents = (field: string): Cents => Number(values[field] ?? suggestions[pathOf('limited', id, field)]?.value ?? 0)
    if (isAutomatic(id)) put('partner', partner, 'Gesellschafter')
    const holder = people.find((s) => `s${s.id}` === partner)
    const books = capital.flatMap((c) => c.get(partner) ?? [])
    const source = `Kapitalkonten ${namesOf(years)}`
    const last = before?.accounts.get(partner)
    const from = before?.assessed ? `Feststellung ${year - 1}` : `Eigene Berechnung ${year - 1}, vorläufig`
    const carry = (field: string, value: Cents) => put(field, value, from, !before?.assessed)
    if (books.length) {
      put('opening', books[0]!.opening, source)
      put('deposits', sum(books.map((b) => b.deposits)), source)
      put('withdrawals', sum(books.map((b) => b.withdrawals)), source)
    }
    if (last) {
      carry('opening', last.closing)
      carry('registeredBefore', last.registered)
      carry('paidBefore', last.paid)
      carry('forward', last.forward)
      carry('extendedUsed', last.extendedUsed)
      carry('deductedBefore', Math.max(0, sum(last.history.filter((h) => h.year >= year - 10).map((h) => h.amount))))
    }
    if (holder?.nominal) put('registered', holder.nominal, 'Gesellschafter, Einlage')
    else if (last) carry('registered', last.registered)
    if (!last) {
      put('registeredBefore', cents('registered'), 'Wie am Jahresende')
      // Whoever had no capital at the start has paid nothing in before this year.
      if (books.length && !cents('opening')) put('paidBefore', 0, source)
      else put('paidBefore', cents('registeredBefore'), assumedPaid, true)
    }
    // Money taken out while losses have eaten the contribution counts as paid back (§ 172 Abs. 4 Satz 2 HGB).
    const [registered, left] = [cents('registered'), cents('opening') + cents('deposits') - cents('withdrawals')]
    const paid = Math.min(registered, cents('paidBefore') + cents('deposits')) - Math.min(cents('withdrawals'), Math.max(0, registered - left))
    put('paid', Math.max(0, paid), 'Berechnet aus Einlagen und Entnahmen')
  }
  return { entries: { limited: automatic.map((a) => a.id) }, suggestions }
}

/** Movements of the capital accounts with the supplementary balance sheet, in the tax book. */
function capitalOf(db: Db, client: Client, fy: FiscalYear): Map<string, { opening: Cents; deposits: Cents; withdrawals: Cents }> {
  const extra = new Map(partnerBooks(db, client, fy).map((b) => [b.shareholder.id, b.supplement.capital]))
  return new Map(capitalDevelopment(db, client, fy, 0, 'tax').filter((r) => r.shareholder && r.lines.length).map((r) => {
    const more = extra.get(r.shareholder!.id)
    return [`s${r.shareholder!.id}`, { opening: r.opening + (more?.opening ?? 0), deposits: r.deposits + Math.max(0, r.transfers) + (more?.deposits ?? 0), withdrawals: r.withdrawals + Math.max(0, -r.transfers) + (more?.withdrawals ?? 0) }]
  }))
}
