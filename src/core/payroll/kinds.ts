import type { Cents } from '../money.ts'
import type { Bike, Car, EmployeeRecord } from './record.ts'

/** What decides about tax and social security in most cases; the keys can still be set one by one. */
export const employmentKinds = {
  employee: 'Arbeitnehmer',
  trainee: 'Auszubildende',
  minijob: 'Minijob',
  shortterm: 'Kurzfristig beschäftigt',
  student: 'Werkstudent',
  intern: 'Praktikant (Pflichtpraktikum)',
  pensioner: 'Rentner nach der Regelaltersgrenze',
  earlyPensioner: 'Rentner vor der Regelaltersgrenze',
  director: 'Geschäftsführer mit Sozialversicherung',
  owner: 'Geschäftsführer ohne Sozialversicherung',
  official: 'Beamter',
  companyPension: 'Empfänger einer Betriebsrente',
} as const
export type EmploymentKind = keyof typeof employmentKinds

/** Usual Personengruppe and Beitragsgruppen (KV, RV, ALV, PV). An empty Personengruppe means: no social security at all. */
export const kindKeys: Record<EmploymentKind, { personGroup: string; contributionGroup: string }> = {
  employee: { personGroup: '101', contributionGroup: '1111' },
  trainee: { personGroup: '102', contributionGroup: '1111' },
  minijob: { personGroup: '109', contributionGroup: '6100' },
  shortterm: { personGroup: '110', contributionGroup: '0000' },
  student: { personGroup: '106', contributionGroup: '0100' },
  intern: { personGroup: '190', contributionGroup: '0000' },
  pensioner: { personGroup: '119', contributionGroup: '3321' },
  earlyPensioner: { personGroup: '120', contributionGroup: '3111' },
  director: { personGroup: '101', contributionGroup: '1111' },
  owner: { personGroup: '', contributionGroup: '0000' },
  official: { personGroup: '', contributionGroup: '0000' },
  companyPension: { personGroup: '', contributionGroup: '0000' },
}

export const taxModes = {
  elstam: 'Nach Steuermerkmalen (ELStAM)',
  flat2: 'Minijob, 2 % Pauschsteuer',
  flat20: 'Minijob, 20 % pauschal',
  flat25: 'Kurzfristig, 25 % pauschal',
} as const

/** Religious communities that levy church tax with the wage tax; key as in the ELStAM. */
export const churches = { ev: 'Evangelisch', rk: 'Römisch-katholisch', ak: 'Alt-katholisch', is: 'Israelitisch', fb: 'Freireligiös Baden', fm: 'Freireligiös Mainz', fs: 'Freireligiös Offenbach', fg: 'Freireligiös Pfalz', fa: 'Freie Religionsgemeinschaft Alzey', ib: 'Israelitisch Baden', iw: 'Israelitisch Württemberg' } as const
export type Church = keyof typeof churches

export const sexes = { m: 'Männlich', w: 'Weiblich', d: 'Divers', x: 'Ohne Angabe' } as const
export const endReasons = { employee: 'Kündigung durch Arbeitnehmer', employer: 'Kündigung durch Arbeitgeber', agreement: 'Aufhebungsvertrag', limited: 'Befristung abgelaufen', retirement: 'Rente', training: 'Ausbildung beendet', death: 'Tod', other: 'Sonstiges' } as const

export const absenceKinds = {
  vacation: 'Urlaub',
  sick: 'Krank',
  childSick: 'Kind krank',
  maternity: 'Mutterschutz',
  parental: 'Elternzeit',
  unpaid: 'Unbezahlt frei',
  special: 'Bezahlt frei',
  training: 'Fortbildung',
  unexcused: 'Unentschuldigt',
} as const
export type AbsenceKind = keyof typeof absenceKinds
/** Without pay from the employer. Sickness joins them after six weeks. */
export const unpaidAbsences: AbsenceKind[] = ['childSick', 'maternity', 'parental', 'unpaid', 'unexcused']

export const planKinds = {
  insurance: 'Direktversicherung',
  fund: 'Pensionskasse',
  pension: 'Pensionsfonds',
  support: 'Unterstützungskasse',
  old: 'Direktversicherung vor 2005',
  vwl: 'Vermögenswirksame Leistungen',
} as const
export type PlanKind = keyof typeof planKinds

export const claimKinds = { normal: 'Pfändung', support: 'Unterhaltspfändung', assignment: 'Lohnabtretung', insolvency: 'Insolvenzverwalter' } as const
export type ClaimKind = keyof typeof claimKinds

export const fullName = (e: { firstName: string; lastName: string }) => `${e.firstName} ${e.lastName}`
/** Hours of a normal week. */
export const weekHours = (e: Pick<EmployeeRecord, 'week'>) => e.week.reduce((n, h) => n + h, 0)
/** Weekly hours spread over Monday to Friday. */
export const evenWeek = (hours: number): number[] => [0, 1, 2, 3, 4].map(() => Math.round((hours / 5) * 100) / 100).concat(0, 0)
/** Hours of an average month: week × 13 / 3. */
export const monthHours = (e: Pick<EmployeeRecord, 'week'>) => Math.round(((weekHours(e) * 13) / 3) * 100) / 100

/** A company car with the usual choices, for a new form. */
export const newCar = (listPrice = 0): Car => ({ plate: null, listPrice, share: 1, method: 'percent', logbook: 0, privateNet: 0, privateNoVat: 0, km: 0, commute: 'month', flat15: false, homeKm: 0, copay: 0, copayWithheld: true })
export const newBike = (): Bike => ({ listPrice: 0, extra: false })

/** Who sells the meals at work; it decides about the VAT (UStAE 1.8 Abs. 10 to 12). */
export const canteenModes = { open: 'Nicht festgelegt', own: 'Eigene Küche', bought: 'Restaurant oder Caterer, Rechnung an den Betrieb', caterer: 'Caterer in eigenem Namen' } as const
export interface Canteen {
  mode: keyof typeof canteenModes
  /** What the employee pays for a meal, and what the employer pays the restaurant, with VAT. */
  price: Cents
  cost: Cents
  /** The price is kept back from the pay instead of paid at the till. */
  withheld: boolean
  /** Drinks are part of the price. */
  drinks: boolean
}

/** How a job with another employer is insured, by its Beitragsgruppen. */
export const jobGroups: Record<string, string> = { '1111': 'Voll sozialversichert', '0110': 'Privat krankenversichert', '6100': 'Minijob mit Rentenversicherung', '6500': 'Minijob ohne Rentenversicherung', '0000': 'Kurzfristig, ohne Beiträge' }

/** Net pay agreement: what the employer bears of the employee's deductions. */
export const netPays = { all: 'Steuern und Sozialversicherung', tax: 'Nur die Steuern', social: 'Nur die Sozialversicherung' } as const
export type NetPay = keyof typeof netPays
