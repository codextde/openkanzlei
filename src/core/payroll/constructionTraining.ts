import data from '../../data/lohn/bau.json' with { type: 'json' }
import { addMonths, type IsoDate } from '../dates.ts'
import { type Cents, percentOf } from '../money.ts'
import type { ConstructionSettings, Region } from './constructionRates.ts'

interface Tariff {
  ab: string
  gewerblich: Cents[]
  angestellt?: Cents[]
}
/** How a fund pays back training pay: for some months of a year, a share of every month, or months of tariff pay after a full year. */
export interface TrainingScheme {
  way: 'monate' | 'anteil' | 'jahr'
  law: string
  text: string
  /** Lowest pay the fund accepts, in percent of the tariff. */
  least: number
  tariff: Tariff[]
  worker?: number[]
  clerk?: number[]
  extra?: number
  share?: number
  fromMonth?: number
  toMonth?: number
}
const schemes = Object.fromEntries(Object.entries(data.ausbildung).map(([key, d]) => {
  const x = d as typeof d & { gewerblich?: number[]; angestellt?: number[]; zuschlag?: number; anteil?: number; vonMonat?: number; bisMonat?: number; monate?: number[] }
  return [key, { way: x.art, law: x.recht, text: x.text, least: x.mindestens, tariff: x.tarif, worker: x.gewerblich ?? x.monate, clerk: x.angestellt, extra: x.zuschlag, share: x.anteil, fromMonth: x.vonMonat, toMonth: x.bisMonat } as TrainingScheme]
}))
/** Null: the fund publishes no refund. Berlin has a fund of its own for the training. */
export const trainingScheme = (fund: ConstructionSettings['fund'], region: Region): TrainingScheme | null => schemes[fund === 'bau' && region.startsWith('berlin') ? 'berlin' : fund] ?? null

export interface TrainingPlace {
  year: number
  /** 1 to 12. */
  month: number
}
export function trainingPlace(from: IsoDate, month: string): TrainingPlace | null {
  const n = (Number(month.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(month.slice(5)) - Number(from.slice(5, 7))
  return n < 0 ? null : { year: Math.floor(n / 12) + 1, month: (n % 12) + 1 }
}

export interface TrainingMonth extends TrainingPlace {
  at: string
  pay: Cents
  /** Null: not published for this month. */
  tariff: Cents | null
  refund: Cents
  /** The agreed pay is below what the fund accepts. */
  low: boolean
  /** Months of the training year are missing here, so the refund can be higher. */
  partial: boolean
}
/** What the fund pays back of the training pay, month by month. `office`: technical and commercial trainees. */
export function trainingRefund(s: TrainingScheme, from: IsoDate, office: boolean, paid: { month: string; pay: Cents; agreed: Cents }[]): TrainingMonth[] {
  const tariffOf = (month: string, year: number) => {
    const t = s.tariff.filter((r) => r.ab <= month).at(-1)
    return (office ? (t?.angestellt ?? t?.gewerblich) : t?.gewerblich)?.[year - 1] ?? null
  }
  const placed = paid.flatMap((p) => {
    const place = trainingPlace(from, p.month)
    return place ? [{ ...p, ...place, at: p.month }] : []
  })
  return placed.map((p): TrainingMonth => {
    const tariff = tariffOf(p.at, p.year)
    const low = tariff !== null && p.agreed < percentOf(tariff, s.least)
    const counted = Math.min(p.pay, tariff ?? p.pay)
    const months = (office ? s.clerk : s.worker)?.[p.year - 1] ?? 0
    let refund = 0
    let partial = false
    if (s.way === 'monate') refund = p.month <= months ? counted + percentOf(counted, s.extra!) : 0
    else if (s.way === 'anteil') {
      const n = (p.year - 1) * 12 + p.month
      refund = n >= s.fromMonth! && n <= s.toMonth! ? percentOf(counted, s.share!) : 0
    } else if (p.month === 12 && months) {
      const year = placed.filter((x) => x.year === p.year)
      const first = tariffOf(addMonths(`${p.at}-01`, -11).slice(0, 7), p.year)
      const sum = year.reduce((n, x) => n + x.pay, 0)
      const most = first === null ? sum : first * months
      refund = Math.min(sum, most)
      partial = year.length < 12 && sum < most
    }
    return { at: p.at, year: p.year, month: p.month, pay: p.pay, tariff, refund: low ? 0 : refund, low, partial }
  })
}

/** Last day to claim holiday pay back from the Urlaubskasse Bayern. */
export const refundDue = (month: string, end: IsoDate | null): IsoDate => {
  const year = `${Number(month.slice(0, 4)) + 1}-09-30`
  const left = end && `${addMonths(`${end.slice(0, 7)}-01`, 2).slice(0, 7)}-15`
  return left && left < year ? left : year
}
