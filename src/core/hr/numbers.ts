/** Steuer-Identifikationsnummer: eleven digits, check digit after ISO 7064 MOD 11,10. */
export function isTaxId(text: string): boolean {
  const id = text.replace(/\s/g, '')
  if (!/^[1-9]\d{10}$/.test(id)) return false
  let product = 10
  for (const digit of id.slice(0, 10)) {
    const rest = (Number(digit) + product) % 10 || 10
    product = (2 * rest) % 11
  }
  return (11 - product) % 10 === Number(id[10])
}

const weights = [2, 1, 2, 5, 7, 1, 2, 1, 2, 1, 2, 1]
/** Rentenversicherungsnummer: area, birthday, letter, serial and check digit (§ 2 VKVV). */
export function isSvNumber(text: string): boolean {
  const id = text.replace(/\s/g, '').toUpperCase()
  const m = id.match(/^(\d{8})([A-Z])(\d{2})(\d)$/)
  if (!m) return false
  const digits = m[1] + String(m[2]!.charCodeAt(0) - 64).padStart(2, '0') + m[3]
  const total = [...digits].reduce((n, x, i) => {
    const p = Number(x) * weights[i]!
    return n + Math.floor(p / 10) + (p % 10)
  }, 0)
  return total % 10 === Number(m[4])
}
/** The birthday inside the number; days over 31 mark a second number. */
export const svBirthday = (text: string): { day: number; month: number; year: number } => {
  const id = text.replace(/\s/g, '')
  return { day: Number(id.slice(2, 4)), month: Number(id.slice(4, 6)), year: Number(id.slice(6, 8)) }
}
