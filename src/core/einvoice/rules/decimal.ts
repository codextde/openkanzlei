/** Exact decimal numbers for the sums of an invoice: digits as BigInt and the number of decimals. */
export interface Decimal {
  digits: bigint
  scale: number
}

const pattern = /^[ \t\n\r]*([+-]?)(\d+(?:\.\d*)?|\.\d+)[ \t\n\r]*$/
export const zero: Decimal = { digits: 0n, scale: 0 }

/** Reads what XML Schema calls a decimal; null for anything else and for numbers no invoice has. */
export function decimal(raw: string | undefined): Decimal | null {
  const match = raw && raw.length < 60 ? pattern.exec(raw) : null
  if (!match) return null
  const [whole = '', fraction = ''] = match[2]!.split('.')
  const digits = BigInt(whole + fraction)
  return { digits: match[1] === '-' ? -digits : digits, scale: fraction.length }
}

const at = (a: Decimal, scale: number): bigint => a.digits * 10n ** BigInt(scale - a.scale)
export function add(a: Decimal, b: Decimal): Decimal {
  const scale = Math.max(a.scale, b.scale)
  return { digits: at(a, scale) + at(b, scale), scale }
}
const negate = (a: Decimal): Decimal => ({ digits: -a.digits, scale: a.scale })
export const subtract = (a: Decimal, b: Decimal): Decimal => add(a, negate(b))
export const absolute = (a: Decimal): Decimal => (a.digits < 0n ? negate(a) : a)
export const multiply = (a: Decimal, b: Decimal): Decimal => ({ digits: a.digits * b.digits, scale: a.scale + b.scale })
export const sum = (list: Decimal[]): Decimal => list.reduce(add, zero)
export const percentOf = (a: Decimal, percent: Decimal): Decimal => {
  const product = multiply(a, percent)
  return { digits: product.digits, scale: product.scale + 2 }
}

/** Negative, zero or positive like a - b. */
export function compare(a: Decimal, b: Decimal): number {
  const { digits } = subtract(a, b)
  return digits < 0n ? -1 : digits > 0n ? 1 : 0
}
export const equal = (a: Decimal | null, b: Decimal | null): boolean => a !== null && b !== null && compare(a, b) === 0
export const isZero = (a: Decimal | null): boolean => a?.digits === 0n

/** Rounds like XPath: a half goes up, also below zero (-2.5 becomes -2). */
export function round(a: Decimal, decimals: number): Decimal {
  if (a.scale <= decimals) return a
  const step = 10n ** BigInt(a.scale - decimals)
  const shifted = 2n * a.digits + step
  const down = shifted / (2n * step) - (shifted < 0n && shifted % (2n * step) !== 0n ? 1n : 0n)
  return { digits: down, scale: decimals }
}
export const cents = (a: Decimal): Decimal => round(a, 2)

/** Quotient with 18 decimals or more, the precision the official validator works with; a half goes towards zero. */
export function divide(a: Decimal, b: Decimal): Decimal {
  const scale = Math.max(18, a.scale, b.scale)
  const top = absolute(a).digits * 10n ** BigInt(scale + b.scale - a.scale)
  const bottom = absolute(b).digits
  const quotient = top / bottom + (2n * (top % bottom) > bottom ? 1n : 0n)
  return { digits: a.digits < 0n === b.digits < 0n ? quotient : -quotient, scale }
}

/** The exact value of a floating point number, for the places where the official rules use one. */
export const exact = (value: number): Decimal => (Math.abs(value) < 1e20 ? { digits: BigInt(value.toFixed(60).replace('.', '')), scale: 60 } : { digits: BigInt(value), scale: 0 })
export const toNumber = (a: Decimal): number => Number(plain(a))

function plain(a: Decimal): string {
  const text = absolute(a).digits.toString().padStart(a.scale + 1, '0')
  return `${a.digits < 0n ? '-' : ''}${a.scale ? `${text.slice(0, -a.scale)}.${text.slice(-a.scale)}` : text}`
}
/** German notation with at least two decimals. */
export function show(a: Decimal): string {
  const [whole = '', fraction = ''] = plain(a).split('.')
  return `${whole.replace(/\B(?=(\d{3})+$)/g, '.')},${fraction.replace(/0+$/, '').padEnd(2, '0')}`
}
