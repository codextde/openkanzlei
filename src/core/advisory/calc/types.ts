import type { Cents } from '../../money.ts'

export type Value = number | string | boolean | null
export type Values = Record<string, Value>
export interface Field {
  key: string
  label: string
  kind: 'money' | 'number' | 'percent' | 'date' | 'select' | 'switch'
  /** Money in cents. */
  value: Value | (() => Value)
  options?: Record<string, string>
  hint?: string
  when?: (v: Reader) => boolean
}
export interface Line {
  label: string
  value: number | string
  kind: 'money' | 'percent' | 'number' | 'date' | 'text'
  /** The formula with the figures put in. */
  how?: string
  strong?: boolean
}
export interface CalcTable {
  columns: { label: string; kind: Line['kind'] }[]
  rows: (number | string)[][]
}
export interface CalcResult {
  lines: Line[]
  notes?: string[]
  table?: CalcTable
}
export const calcGroups = { wages: 'Lohn und Personal', car: 'Fahrzeug und Weg', money: 'Zinsen, Steuer, Tage', property: 'Immobilien', company: 'Unternehmen und Vermögen' } as const
export interface Calculator {
  id: string
  title: string
  group: keyof typeof calcGroups
  law: string
  fields: Field[]
  /** Other words people search for. */
  words?: string
  run: (v: Reader) => CalcResult
}

/** Typed access to the entered values. */
export class Reader {
  constructor(private readonly values: Values) {}
  /** Cents, percent or a plain number; empty is 0. */
  num = (key: string): number => (typeof this.values[key] === 'number' ? (this.values[key] as number) : 0)
  text = (key: string): string => String(this.values[key] ?? '')
  on = (key: string): boolean => this.values[key] === true
}
export const startValues = (c: Calculator): Values => Object.fromEntries(c.fields.map((f) => [f.key, typeof f.value === 'function' ? f.value() : f.value]))
export const runCalculator = (c: Calculator, values: Values): CalcResult => c.run(new Reader({ ...startValues(c), ...values }))

const two = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const free = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 4 })
/** "1.234,56 €" for formulas. */
export const eur = (cents: Cents): string => `${two.format(cents / 100)} €`
/** "4,6 %" */
export const pct = (n: number): string => `${free.format(n)} %`
export const plain = (n: number): string => free.format(n)

export const money = (label: string, value: Cents, how?: string, strong?: boolean): Line => ({ label, value, kind: 'money', how, strong })
export const taxYears = { 2025: '2025', 2026: '2026', 2027: '2027' }
export const states = { BW: 'Baden-Württemberg', BY: 'Bayern', BE: 'Berlin', BB: 'Brandenburg', HB: 'Bremen', HH: 'Hamburg', HE: 'Hessen', MV: 'Mecklenburg-Vorpommern', NI: 'Niedersachsen', NW: 'Nordrhein-Westfalen', RP: 'Rheinland-Pfalz', SL: 'Saarland', SN: 'Sachsen', ST: 'Sachsen-Anhalt', SH: 'Schleswig-Holstein', TH: 'Thüringen' }
export const draft2027 = 'Gerechnet wird mit dem beschlossenen Recht. Das Einkommensteuerreformgesetz 2027 ist noch nicht verabschiedet.'
