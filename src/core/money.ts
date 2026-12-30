/** All amounts are integer cents. */
export type Cents = number

/** Half away from zero, safe against binary noise such as 1.005 * 100. */
export function round(value: number, digits = 0): number {
  const factor = 10 ** digits
  const scaled = Math.abs(value) * factor
  const result = Math.floor(scaled + 0.5 + 1e-9 * Math.max(1, scaled * 1e-6)) / factor
  return value < 0 && result !== 0 ? -result : result
}

export const percentOf = (amount: Cents, rate: number): Cents => round((amount * rate) / 100)

export function splitGross(gross: Cents, rate: number): { net: Cents; tax: Cents } {
  const tax = round((gross * rate) / (100 + rate))
  return { net: gross - tax, tax }
}

export const sum = (values: Iterable<number>): number => {
  let total = 0
  for (const value of values) total += value
  return total
}

/** Splits an amount by weights without losing a cent (largest remainder). */
export function allocate(amount: Cents, weights: number[]): Cents[] {
  const total = sum(weights)
  if (total === 0) return weights.map((_, i) => (i === 0 ? amount : 0))
  const exact = weights.map((w) => (amount * w) / total)
  const parts = exact.map((x) => Math.trunc(x))
  let rest = amount - sum(parts)
  const order = exact.map((x, i) => ({ i, r: Math.abs(x - Math.trunc(x)) })).sort((a, b) => b.r - a.r)
  for (let k = 0; rest !== 0; k = (k + 1) % order.length) {
    parts[order[k]!.i]! += Math.sign(rest)
    rest -= Math.sign(rest)
  }
  return parts
}

const twoDigits = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const whole = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 })

/** 123456 -> "1.234,56"; minus zero is zero. */
export const formatCents = (cents: Cents): string => twoDigits.format(cents / 100 || 0)
export const formatEuro = (cents: Cents): string => `${formatCents(cents)} €`
/** 123456 -> "1.235" */
export const formatWhole = (cents: Cents): string => whole.format(round(cents / 100))

/** "1.234,56", "1234.56", "-12", "119+19,50" -> cents; null when it is not an amount. */
export function parseCents(text: string): Cents | null {
  const input = text.replace(/[\s€]/g, '')
  if (!input || !/^[-+]?[\d.,]+([-+*/][\d.,]+)*$/.test(input)) return null
  const tokens = input.match(/[\d.,]+|[-+*/]/g)!
  const numbers: number[] = []
  const operators: string[] = []
  let sign = 1
  for (const token of tokens) {
    if (/[\d]/.test(token)) {
      const value = parseDecimal(token)
      if (value === null) return null
      const op = operators.at(-1)
      if (op === '*' || op === '/') {
        operators.pop()
        const left = numbers.pop()!
        numbers.push(op === '*' ? left * value : left / value)
      } else numbers.push(sign * value)
      sign = 1
    } else if (numbers.length === 0) sign = token === '-' ? -1 : 1
    else operators.push(token)
  }
  let total = numbers[0]!
  operators.forEach((op, i) => (total += op === '-' ? -numbers[i + 1]! : numbers[i + 1]!))
  const cents = round(total * 100)
  return Number.isSafeInteger(cents) ? cents : null
}

/** Points in groups of three, as in "1.234.567". */
export const grouped = /^[1-9]\d{0,2}(\.\d{3})+$/

/** "1.234,56", "1234,5" and "1234.56"; null when points and commas do not make a number, as in "1.19,50" or "1,190.50". */
export function parseDecimal(text: string): number | null {
  const [whole = '', part = '', ...more] = text.split(',')
  if (!/\d/.test(text) || more.length || !/^\d*$/.test(part)) return null
  if (/^\d*$/.test(whole) || grouped.test(whole)) return Number(`${whole.replaceAll('.', '')}.${part}`)
  return !text.includes(',') && /^\d*\.\d*$/.test(text) ? Number(text) : null
}
