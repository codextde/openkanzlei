import { addDays, type IsoDate } from '../../dates.ts'
import type { Cents } from '../../money.ts'
import { nextWorkday, type Place } from '../deadlines.ts'

/** Transaction matrix, § 90 Abs. 3 Satz 2 Nr. 1 AO, after the leaflet of the BMF of 2 April 2025. */
export const subjects = {
  goods: 'Warenlieferung', service: 'Dienstleistung', licence: 'Lizenz, immaterielle Werte', loan: 'Darlehen, Finanzierung', lease: 'Miete, Pacht', cost: 'Kostenumlage', asset: 'Verkauf von Anlagevermögen', guarantee: 'Bürgschaft, Garantie', branch: 'Zuordnung zu einer Betriebsstätte', other: 'Sonstiges',
} as const
export const methods = {
  cup: 'Preisvergleichsmethode', resale: 'Wiederverkaufspreismethode', cost: 'Kostenaufschlagsmethode', margin: 'Transaktionsbezogene Nettomargenmethode', split: 'Transaktionsbezogene Gewinnaufteilungsmethode', other: 'Andere Methode',
} as const
export interface MatrixRow {
  id: string
  /** Partner and account the price was taken from, empty when typed in. */
  partnerId: number | null
  account: string
  subject: keyof typeof subjects
  detail: string
  partner: string
  state: string
  /** What the client does: he renders or he receives the service. */
  side: 'renders' | 'receives'
  /** Differs from the price for example with a loan. */
  volume: Cents | null
  price: Cents
  contract: string
  method: keyof typeof methods | ''
  /** No regular taxation in the other state, for example a licence box. */
  special: boolean
  specialNote: string
}
export interface Matrix {
  rows: MatrixRow[]
  /** Day the audit order was announced. */
  ordered: IsoDate | null
}
export const emptyMatrix = (): Matrix => ({ rows: [], ordered: null })
export const emptyRow = (id: string): MatrixRow => ({ id, partnerId: null, account: '', subject: 'service', detail: '', partner: '', state: '', side: 'receives', volume: null, price: 0, contract: '', method: '', special: false, specialNote: '' })

/** 30 days after the announcement of the audit order, § 90 Abs. 4 Satz 2 AO. */
export const matrixDue = (ordered: IsoDate, place: Place): IsoDate => nextWorkday(addDays(ordered, 30), place)

export const rowGaps = (r: MatrixRow): string[] => [
  ...(r.partner ? [] : ['Partner']), ...(/^[A-Z]{2}$/.test(r.state) ? [] : ['Steuerhoheitsgebiet']), ...(r.price || r.volume ? [] : ['Entgelt']), ...(r.contract ? [] : ['Vertragsgrundlage']), ...(r.method ? [] : ['Methode']),
  ...(r.special && !r.specialNote ? ['Erläuterung zur Besteuerung'] : []),
]

const guesses: [RegExp, MatrixRow['subject']][] = [
  [/zins|darlehen/i, 'loan'], [/lizenz|patent|konzession/i, 'licence'], [/miet|pacht|leasing/i, 'lease'], [/umlage/i, 'cost'], [/waren|erlöse|material|roh-|rohstoff|bezugs|innergem|lieferung|erzeugnis/i, 'goods'],
]
export const subjectOf = (account: string): MatrixRow['subject'] => guesses.find(([pattern]) => pattern.test(account))?.[1] ?? 'service'

export type FromBooks = Pick<MatrixRow, 'partnerId' | 'account' | 'subject' | 'detail' | 'partner' | 'state' | 'side' | 'price'>
/** Taking the figures again changes only prices: contract, method and wording stay as typed in. */
export function takeOver(rows: MatrixRow[], found: FromBooks[], newId: () => string): MatrixRow[] {
  const key = (r: Pick<MatrixRow, 'partnerId' | 'account' | 'side'>) => `${r.partnerId}:${r.account}:${r.side}`
  const prices = new Map(found.map((f) => [key(f), f.price]))
  const known = new Set(rows.map(key))
  return [...rows.map((r) => ({ ...r, price: prices.get(key(r)) ?? r.price })), ...found.filter((f) => !known.has(key(f))).map((f) => ({ ...emptyRow(newId()), ...f }))]
}
