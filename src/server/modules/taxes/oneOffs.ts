import type { Cents } from '../../../core/money.ts'
import { estForm } from './forms/est.ts'
import { type Data, type Entry, entryTitle, findGroup, type Person, Reader } from './forms/types.ts'

/** Entries of the income tax return that do not come back next year: whole groups, or single amounts of a lasting entry. */
const groups: Record<string, (e: Entry) => Cents> = {
  sale: (e) => e.money('price') - e.money('cost') - e.money('expenses'),
  shares17: (e) => e.money('gain'),
  laterPrice: (e) => e.money('amount'),
  usufruct: (e) => e.money('amount'),
  fundSale: (e) => e.money('gain') || e.money('price') - e.money('cost'),
  timber: (e) => e.money('income'),
  replacement: (e) => e.money('parental') + e.money('unemployment') + e.money('sick') + e.money('other'),
  burden: (e) => e.money('amount') - e.money('refunded'),
  retained: (e) => e.money('wanted'),
}
const fields: Record<string, string[]> = { business: ['saleGain'], farm: ['saleGain', 'specialGains'], job: ['extraordinary'], abroad: ['extraordinary'], border: ['extraordinary'], other: ['saleForward'], capital: ['refundInterest', 'forwardOther', 'forwardStocks'] }

export interface OneOff {
  /** "sale:A/7" or "job:A/3/extraordinary" */
  id: string
  label: string
  amount: Cents
}

export function oneOffsIn(data: Data): OneOff[] {
  const reader = new Reader(estForm, data)
  return Object.keys(data).flatMap((key) => {
    const [id, person] = key.split(':') as [string, Person | undefined]
    const amountOf = groups[id]
    const group = findGroup(estForm, id)
    if (!group || (!amountOf && !fields[id])) return []
    return reader.list(id, person).flatMap((e): OneOff[] => {
      const title = entryTitle(estForm, group, key, e.id, reader.at)
      if (amountOf) return e.filled ? [{ id: `${key}/${e.id}`, label: title === group.title ? title : `${group.title}: ${title}`, amount: amountOf(e) }] : []
      return fields[id]!.filter((f) => e.money(f)).map((f) => ({ id: e.path(f), label: `${title}: ${group.fields.find((x) => x.id === f)!.label}`, amount: e.money(f) }))
    })
  })
}

/** The entries without what happens once; `keep`: ids that count all the same. */
export function withoutOneOffs(data: Data, keep: string[] = []): Data {
  const out = new Set(oneOffsIn(data).map((o) => o.id).filter((id) => !keep.includes(id)))
  return Object.fromEntries(Object.entries(data).map(([key, items]) => [key, items.filter((i) => !out.has(`${key}/${i.id}`)).map((i) => ({ ...i, values: Object.fromEntries(Object.entries(i.values).filter(([f]) => !out.has(`${key}/${i.id}/${f}`))) }))]))
}
