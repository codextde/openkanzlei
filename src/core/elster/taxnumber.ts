import offices from '../../data/finanzaemter.json' with { type: 'json' }
import data from '../../data/steuernummer.json' with { type: 'json' }

interface StateFormat {
  land: string
  name: string
  format: string
  digits: number
  elsterPrefix: string
  checkDigit: 'mod11' | 'mod11remainder' | 'digit2' | 'mod10crossSum' | 'mod11Berlin'
  weights?: number[]
  example: { state: string; elster: string }
}
export const stateFormats = data.states as unknown as StateFormat[]
export const testTaxNumbers: string[] = data.tests.steuernummern

export interface TaxOffice {
  nr: string
  name: string
  land: string | null
  strasse?: string
  plz?: string
  ort?: string
  elster?: boolean
}
const officeByNr = new Map([...(offices.offices as TaxOffice[]), ...(offices.testOffices as TaxOffice[]).map((o) => ({ ...o, elster: true }))].map((o) => [o.nr, o]))
export const taxOffice = (nr: string | null | undefined): TaxOffice | undefined => (nr ? officeByNr.get(nr) : undefined)
export const taxOffices = offices.offices as TaxOffice[]

const crossSum = (n: number): number => (n < 10 ? n : crossSum([...String(n)].reduce((t, d) => t + Number(d), 0)))
const weighted = (digits: number[], weights: number[]) => digits.reduce((t, d, i) => t + d * weights[i]!, 0)
const toNext11 = (total: number) => (11 - (total % 11)) % 11

function berlinWeights(number: string): number[] {
  const { weightsA, weightsB, offices: groups } = data.algorithms.mod11Berlin
  const group = (groups as { nr: string[]; method: string; exceptB?: number[][] }[]).find((g) => g.nr.includes(number.slice(0, 4)))
  const district = Number(number.slice(5, 8))
  const exception = group?.exceptB?.some(([from, to]) => district >= from! && district <= to!) ?? false
  return group?.method === 'B' || exception ? weightsB : weightsA
}

const stateOf = (number: string): StateFormat | undefined => {
  const land = taxOffice(number.slice(0, 4))?.land
  return stateFormats.find((s) => s.land === land)
}

/** Compares the last of the 13 digits with the rule of the state. */
export function checkDigitFits(number: string): boolean {
  const state = stateOf(number)
  if (!state || !/^\d{13}$/.test(number)) return false
  const digits = [...number.slice(0, 12)].map(Number)
  const expected = {
    mod11: () => toNext11(weighted(digits, state.weights!)),
    mod11Berlin: () => toNext11(weighted(digits, berlinWeights(number))),
    mod11remainder: () => weighted(digits, state.weights!) % 11,
    digit2: () => (10 - (digits.reduce((t, d, i) => t + crossSum(((d + data.algorithms.digit2.summands[i]!) % 10) * data.algorithms.digit2.factors[i]!), 0) % 10)) % 10,
    mod10crossSum: () => (10 - (digits.reduce((t, d, i) => t + crossSum(d * state.weights![i]!), 0) % 10)) % 10,
  }[state.checkDigit]()
  return expected === Number(number[12])
}

/** "84/081/50815" in BW -> "2884081508155"; null when the length does not fit the state. */
export function elsterTaxNumber(text: string | null | undefined, state: string, officeNr?: string | null): string | null {
  const digits = (text ?? '').replace(/\D/g, '')
  if (digits.length === 13) return digits[4] === '0' ? digits : null
  const format = stateFormats.find((s) => s.land === state)
  if (!format) return null
  const letters = format.format.replace(/[^0FBUP]/g, '')
  const office = letters.replace(/[^0F]/g, '').length
  // Hesse drops the leading zero, some Bavarian offices leave their number out.
  const full = digits.length === letters.length ? digits : letters[0] === '0' && digits.length === letters.length - 1 ? `0${digits}` : digits.length === letters.length - office && officeNr ? officeNr.slice(4 - office) + digits : null
  if (!full) return null
  const pick = (letter: string) => [...full].filter((_, i) => letters[i] === letter).join('')
  return `${format.elsterPrefix}${pick('F')}0${pick('B')}${pick('U')}${pick('P')}`
}
