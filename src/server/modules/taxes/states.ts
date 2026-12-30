import { periodLabel } from '../../../core/vat/periods.ts'

/** Shared by server and browser. */
export const returnStates = {
  open: 'Nicht begonnen',
  requested: 'Unterlagen angefordert',
  complete: 'Unterlagen vollständig',
  working: 'In Arbeit',
  review: 'Zur Prüfung',
  client: 'Beim Mandanten',
  filed: 'Abgegeben',
  assessed: 'Bescheid da',
} as const
export type ReturnStatus = keyof typeof returnStates

export const returnKinds = { est: 'Einkommensteuer', kst: 'Körperschaftsteuer', gewst: 'Gewerbesteuer', fest: 'Gesonderte Feststellung', other: 'Sonstige Erklärung' } as const

export const assessmentKinds = {
  est: 'Einkommensteuer', kst: 'Körperschaftsteuer', gewstm: 'Gewerbesteuermessbetrag', gewst: 'Gewerbesteuer', fest: 'Gesonderte Feststellung',
  vest: 'Verlustvortrag Einkommensteuer', vkst: 'Verlustvortrag Körperschaftsteuer', vgewst: 'Verlustvortrag Gewerbesteuer',
} as const
/** Starts every question about whether a body is exempt. */
export const openStatus = 'Steuerpflicht offen: '
export type AssessmentKind = keyof typeof assessmentKinds
export const assessmentStates = { open: 'Zu prüfen', accepted: 'Geprüft', objection: 'Einspruch läuft', decided: 'Entschieden' } as const
export type AssessmentStatus = keyof typeof assessmentStates

export const dueKinds = { prepayment: 'Vorauszahlung', assessment: 'Abschlusszahlung', interest: 'Zinsen', fee: 'Zuschlag' } as const
export const taxNames = { est: 'Einkommensteuer', kst: 'Körperschaftsteuer', gewst: 'Gewerbesteuer', kapest: 'Kapitalertragsteuer', ust: 'Umsatzsteuer', lsta: 'Lohnsteuer' } as const
export type TaxName = keyof typeof taxNames
/** `period`: "2026-03", "2026-Q1" or "2026-S" for the special prepayment of the VAT; empty for a whole year. `town`: the one that asks for a trade tax. */
export function dueTitle(d: { tax: TaxName; kind: keyof typeof dueKinds; quarter: number | null; year: number; period?: string | null; town?: string }): string {
  const name = [taxNames[d.tax], d.town].filter(Boolean).join(' ')
  if (d.kind === 'prepayment') return `${name}, ${d.quarter}. Vorauszahlung ${d.year}`
  const tax = d.period?.endsWith('-S') ? `${name}-Sondervorauszahlung ${d.year}` : `${name} ${d.period ? periodLabel(d.period) : d.year}`
  return d.kind === 'assessment' ? tax : `${dueKinds[d.kind]} zur ${tax}`
}
