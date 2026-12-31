import list from '../../data/lohn/lohnarten.json' with { type: 'json' }
import type { ChartName } from '../ledger/types.ts'
import { isCandidate } from './official.ts'
import type { EmployeeRecord } from './record.ts'

/** earning: paid in cash. benefit: in kind, counts but is not paid. net: paid out beside the gross pay. deduction: kept back. employer: costs of the employer only. */
export const wageKinds = { earning: 'Bezug', benefit: 'Sachbezug', net: 'Nettobezug', deduction: 'Abzug', employer: 'Arbeitgeberleistung' } as const
export type WageKind = keyof typeof wageKinds
export const taxKinds = { laufend: 'Laufend', sonstig: 'Sonstiger Bezug', frei: 'Steuerfrei', pauschal2: 'Pauschal 2 %', pauschal15: 'Pauschal 15 %', pauschal20: 'Pauschal 20 %', pauschal25: 'Pauschal 25 %', pauschal30: 'Pauschal 30 %' } as const
export type TaxKind = keyof typeof taxKinds
export const svKinds = { laufend: 'Laufend', einmal: 'Einmalzahlung', frei: 'Beitragsfrei', pauschal: 'Minijob-Pauschale' } as const
export type SvKind = keyof typeof svKinds
export const attachKinds = { voll: 'Pfändbar', halb: 'Zur Hälfte pfändbar', nein: 'Unpfändbar' } as const
export type AttachKind = keyof typeof attachKinds
export const units = { amount: 'Betrag', hour: 'Stunden', day: 'Tage', km: 'Kilometer', trip: 'Fahrten', meal: 'Essen', piece: 'Stück', percent: 'Prozent' } as const
export type Unit = keyof typeof units

export interface WageType {
  nr: string
  name: string
  kind: WageKind
  tax: TaxKind
  sv: SvKind
  /** Counts for the Mindestlohn. */
  mindestlohn: boolean
  pfaendbar: AttachKind
  /** Line of the Lohnsteuerbescheinigung. */
  lstb: string | null
  accounts: Record<ChartName, string>
  unit: Unit
  /** Surcharge on the hourly pay, in percent; 100 = the pay itself. */
  percent: number
  /** Cents for one unit when neither movement nor contract say more. */
  rate: number | null
  /** Counts for the accident insurance; missing: as the law says (accident.ts). */
  accident?: boolean
  own?: boolean
}

const hours = '1010 1050 1051 1052 1060 1061 1080 1081 1082 1083 1084 1100 1110 1120 1200 1201 1210 1220 1221 1250 1340 1530 1531 6000 6001 6002 6006 6072'.split(' ')
const percents: Record<string, number> = { 1110: 25, 1200: 25, 1201: 40, 1210: 50, 1220: 125, 1221: 150, 1250: 25 }
const rates: Record<string, number> = { 7000: 1400, 7010: 30, 7020: 2000 }
const unitOf = (nr: string): Unit => (hours.includes(nr) ? 'hour' : nr === '7000' || nr === '7020' || nr === '1502' || nr === '3003' || nr === '6031' || nr === '6032' || nr === '6073' ? 'day' : nr === '6004' ? 'percent' : nr === '3006' || nr === '3008' ? 'trip' : nr === '3040' ? 'meal' : nr === '7010' ? 'km' : 'amount')

/** The catalogue every client starts with. */
export const standardWageTypes: WageType[] = (list as unknown as Omit<WageType, 'unit' | 'percent' | 'rate'>[]).map(({ nr, name, kind, tax, sv, mindestlohn, pfaendbar, lstb, accounts }) => ({
  nr, name, kind, tax, sv, mindestlohn, pfaendbar, lstb, accounts, unit: unitOf(nr), percent: percents[nr] ?? 100, rate: rates[nr] ?? null,
}))
const standard = new Map(standardWageTypes.map((w) => [w.nr, w]))
export const standardWageType = (nr: string): WageType => standard.get(nr)!

/** Calculated by the program: they cannot be entered as movements. */
export const calculated = new Set('1036 1037 1084 1090 1091 1092 1095 1096 1230 1240 1460 1470 1471 1472 1473 1474 1476 1479 1500 1501 1545 1600 1610 2096 3000 3001 3002 3004 3005 3007 3010 3011 5000 5010 5100 5101 5102 5103 5120 5130 5160 5170 5180 5200 5201 5202 5203 5204 5205 5206 5210 5220 5230 5240 5250 6011 6020 6050 6070 6051 8000 8001 8002 8010 8011 8012 8013 8014 8015 8016 8017 8020 8121 8130 8131 8132 8140 8141 8900 9000 9001 9010 9011 9020 9030 9035 9040 9050 9051 9060 9061 9070 9080'.split(' '))
/** Days, trips, meals and hours with Wintergeld are entered, the program works out what they are worth. */
export const counted = new Set(['1502', '1530', '1531', '3003', '3006', '3008', '3040', '6003', '6004', '6005', '6031', '6032', '6033', '6041', '6072', '6073', '6074'])
/** Krankengeld is entered by the day, with its rate. */
export const dailyRates: Record<string, string> = { '6031': 'Krankengeld am Tag, brutto', '6032': 'Krankengeld oder Elterngeld am Tag, netto' }
export function countProblem(nr: string, m: { quantity: number | null; amount: number | null; rate?: number | null }): string | null {
  if (!counted.has(nr)) return null
  if (nr === '6031') return m.amount !== null || !m.rate || (m.quantity !== null && (!Number.isInteger(m.quantity) || m.quantity < 0 || m.quantity > 31)) ? 'Hier zählt das Krankengeld am Tag, brutto. Den Betrag berechnet das Programm, die Tage nimmt es aus den Fehlzeiten.' : null
  if (nr === '6003') return m.amount !== null && m.amount > 0 && m.quantity === null ? null : 'Hier zählt der Betrag aus der Beschäftigung, die während der Kurzarbeit begonnen hat.'
  if (nr === '6005') return m.amount !== null && m.amount > 0 && m.quantity === null ? null : 'Hier zählt der Betrag der Zulagen, die es für die ausgefallenen Stunden gegeben hätte.'
  if (nr === '6072') return m.amount === null && m.quantity !== null && m.quantity >= 0 ? null : 'Hier zählen die Stunden, die wegen der Weiterbildung ausfallen.'
  if (nr === '6073') return m.amount === null && m.quantity !== null && Number.isInteger(m.quantity) && m.quantity >= 0 && m.quantity <= 30 ? null : 'Hier zählen die Tage mit Anspruch, höchstens 30 im Monat.'
  if (nr === '6074') return m.amount !== null && m.amount > 0 && m.quantity === null ? null : 'Hier zählt der Nebenverdienst des Monats, netto.'
  if (nr === '6041') return m.amount !== null && m.amount > 0 && m.quantity === null ? null : 'Hier zählt der ausgefallene Lohn, brutto.'
  if (nr === '6033') return m.amount !== null && m.amount > 0 && m.quantity === null ? null : 'Hier zählt der Nettolohn eines ganzen Monats, wie er der Kasse bescheinigt wurde.'
  if (nr === '6004') return m.amount === null && (m.quantity === 60 || m.quantity === 67) ? null : 'Der Leistungssatz ist 60 oder 67.'
  if (nr === '6032') return m.amount !== null || !m.rate ? 'Hier zählt am Tag, netto, was die Kasse zahlt, bei Elternzeit das Elterngeld. Die Tage nimmt das Programm aus den Fehlzeiten.' : null
  if (nr === '1502') return m.amount === null && m.quantity !== null && Number.isInteger(m.quantity) && m.quantity >= 0 && m.quantity <= 99 ? null : 'Hier zählen die Urlaubstage, den Betrag berechnet das Programm aus dem Urlaubskonto.'
  if (nr.startsWith('15')) return m.amount !== null || m.quantity === null || m.quantity < 0 ? 'Hier zählen die Stunden, den Betrag berechnet das Programm.' : null
  if (m.amount !== null || m.quantity === null || !Number.isInteger(m.quantity) || m.quantity < 0) return 'Hier zählt die Anzahl als ganze Zahl, den Betrag berechnet das Programm.'
  return nr === '3003' && m.quantity > 31 ? 'Ein Monat hat höchstens 31 Tage.' : null
}
/** Regular pay for work: due only when there is a day with pay. */
export const forWork = (w: Pick<WageType, 'nr' | 'kind' | 'sv'>): boolean => w.kind === 'earning' && (w.sv === 'laufend' || w.sv === 'pauschal') && /^1[0-2]/.test(w.nr) && w.nr !== '1120'
/** Surcharges for Sunday, holiday and night work, free of tax within § 3b EStG. */
export const isSfn = (nr: string) => /^12[012]\d$/.test(nr)
/** Kurzarbeitergeld in its three forms, and the sick pay at its level (6002). */
export const isShortTime = (nr: string) => /^600[0126]$/.test(nr)

/** Wage type of the basic pay. */
export function baseWageType(e: Pick<EmployeeRecord, 'kind' | 'payKind' | 'taxMode' | 'tariff'>): string {
  if (e.kind === 'official') return e.tariff && isCandidate(e.tariff.group) ? '1037' : '1036'
  if (e.kind === 'minijob') return e.taxMode === 'flat2' ? '1050' : e.taxMode === 'flat20' ? '1052' : '1051'
  if (e.kind === 'shortterm') return e.taxMode === 'flat25' ? '1060' : '1061'
  if (e.kind === 'trainee') return '1020'
  if (e.kind === 'director') return '1030'
  if (e.kind === 'owner') return '1035'
  return e.payKind === 'hourly' ? '1010' : '1000'
}
