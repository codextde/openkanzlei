import { isDate, makeDate } from '../dates.ts'

const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()

/** Day of a statement from the name of its file: "vom 31.03.2024", "2024-03-31", "20240331", or a month like "2024_03". */
export function nameDate(name: string): string | null {
  const found = (y: string, m: string, d?: string) => {
    const [year, month] = [Number(y), Number(m)]
    if (month < 1 || month > 12) return null
    const date = makeDate(year, month, d ? Number(d) : lastDay(year, month))
    return isDate(date) ? date : null
  }
  const full = name.match(/(?<!\d)(\d{1,2})[._-](\d{1,2})[._-](20\d\d)(?!\d)/)
  if (full) return found(full[3]!, full[2]!, full[1]!)
  const iso = name.match(/(?<!\d)(20\d\d)[._-]?(\d\d)[._-]?(\d\d)(?!\d)/)
  if (iso) return found(iso[1]!, iso[2]!, iso[3]!)
  const month = name.match(/(?<!\d)(20\d\d)[._-](\d\d)(?!\d)/)
  if (month) return found(month[1]!, month[2]!)
  const turned = name.match(/(?<!\d)(\d\d)[._-](20\d\d)(?!\d)/)
  return turned ? found(turned[2]!, turned[1]!) : null
}

/** The account a file name speaks of, by IBAN or by the account number at its end. */
export function nameAccount<T extends { iban: string | null }>(name: string, accounts: T[]): T | null {
  const plain = name.replace(/[\s.]/g, '').toUpperCase()
  const numbers = name.match(/\d+/g)?.map((n) => n.replace(/^0+/, '')) ?? []
  return accounts.find((a) => a.iban && plain.includes(a.iban)) ?? accounts.find((a) => a.iban?.startsWith('DE') && a.iban.slice(-10).replace(/^0+/, '').length >= 5 && numbers.includes(a.iban.slice(-10).replace(/^0+/, ''))) ?? null
}
