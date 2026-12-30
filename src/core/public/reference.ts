/** Kassenzeichen: two digits for the kind of claim, seven for the number, one check digit (ISO 7064, MOD 11,10). */
export const references = { land: '01', trade: '02', dog: '03', order: '09', wages: '05', assist: '06' } as const

export function checkDigit(digits: string): number {
  let product = 10
  for (const d of digits) {
    const sum = (Number(d) + product) % 10 || 10
    product = (sum * 2) % 11
  }
  return (11 - product) % 10
}
export const makeReference = (kind: keyof typeof references, serial: number): string => {
  const body = references[kind] + String(serial).padStart(7, '0')
  return body + checkDigit(body)
}
export const isReference = (text: string): boolean => /^\d{10}$/.test(text) && checkDigit(text.slice(0, 9)) === Number(text[9])
/** "0100001238" -> "01.0000123.8" */
export const formatReference = (nr: string): string => (/^\d{10}$/.test(nr) ? `${nr.slice(0, 2)}.${nr.slice(2, 9)}.${nr.slice(9)}` : nr)
export const plainReference = (text: string): string => text.replace(/\D/g, '')

/** References inside the text of a bank line, however the payer has separated the digits. */
export function findReferences(text: string): string[] {
  const found = new Set<string>()
  for (const run of text.match(/\d[\d .\-/]*\d/g) ?? []) {
    const digits = run.replace(/\D/g, '')
    for (let i = 0; i + 10 <= digits.length; i++) if (isReference(digits.slice(i, i + 10))) found.add(digits.slice(i, i + 10))
  }
  return [...found]
}
