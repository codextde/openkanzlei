import data from '../../data/lohn/bau.json' with { type: 'json' }
import minimum from '../../data/lohn/bauMindestlohn.json' with { type: 'json' }
import type { Cents } from '../money.ts'

/** Funds of the building trades with their published rates; safe for the browser. */
export const funds = { none: 'Keine', bau: 'SOKA-BAU (Bauhauptgewerbe)', dach: 'SOKA-DACH (Dachdecker)', maler: 'Malerkasse (Maler und Lackierer)', geruest: 'SOKA Gerüstbau', galabau: 'Garten- und Landschaftsbau (EWGaLa)', steinmetz: 'ZVK Steinmetz' } as const
export type Fund = Exclude<keyof typeof funds, 'none'>
export const regions = { west: 'West', ost: 'Ost', berlinWest: 'Berlin (West)', berlinOst: 'Berlin (Ost)' } as const
export type Region = keyof typeof regions
export const staffKinds = { worker: 'Gewerblich', clerk: 'Angestellt', none: 'Nimmt nicht teil' } as const
export type Staff = keyof typeof staffKinds
/** Parts of the contribution by their wage type. */
export const parts = { 5200: 'Urlaub', 5201: 'Berufsbildung', 5202: 'Rente (Zusatzversorgung)', 5203: 'Sozialaufwendungen', 5204: 'Teil des 13. Monatseinkommens', 5205: 'Beschäftigungssicherung', 5206: 'Gesamtbeitrag', 5210: 'Winterumlage Arbeitgeber', 5220: 'Winterumlage Arbeitnehmer' } as const
export type Part = `${keyof typeof parts}`

export interface ConstructionSettings {
  fund: keyof typeof funds
  region: Region
  /** Betriebskontonummer with the fund. */
  account: string
  /** First month with contributions; empty: from the start. */
  from: string
  /** Winterbeschäftigungs-Umlage. */
  levy: boolean
  /** The employer bears the employee's part; it is taxable pay then. */
  levyByEmployer: boolean
  /** Rates that differ from the published ones, in percent of the gross pay. */
  rates: { from: string; part: Part; percent: number }[]
  /** Bank accounts for contributions and levy; empty: the published ones. */
  iban: string
  levyIban: string
  debit: boolean
  /** Trade with a minimum wage of its own. */
  trade: string
  /** First month whose reports go to the fund as files; empty: they are typed in there. */
  filesFrom?: string | undefined
}
/** What the fund needs to know about a person. */
export interface Construction {
  staff: Staff
  /** Polier: a clerk with a group of his own. */
  foreman?: boolean | undefined
  wageGroup: string | null
  /** Arbeitnehmernummer with the fund. */
  number: string | null
  /** Trainees: first day of the training, when it is not that of the job. */
  trainingFrom: string | null
  /** Painters: days of leave in a year, as the fund tells the firm every January. */
  holidayDays: 25 | 28 | 30 | null
}
export const newConstruction = (): Construction => ({ staff: 'worker', wageGroup: null, number: null, trainingFrom: null, holidayDays: null })
export const noConstruction: ConstructionSettings = { fund: 'none', region: 'west', account: '', from: '', levy: true, levyByEmployer: false, rates: [], iban: '', levyIban: '', debit: false, trade: '' }
/** Whether a month goes to the fund as a file (§ 110 SGB IV). */
export const sendsToFund = (s: Pick<ConstructionSettings, 'fund' | 'region' | 'filesFrom'>, month: string): boolean => canSendToFund(s) && Boolean(s.filesFrom) && month >= s.filesFrom!
/** Only SOKA-BAU: the fund in Berlin wants worked hours and wage groups in a form it has not published. */
export const canSendToFund = (s: Pick<ConstructionSettings, 'fund' | 'region'>): boolean => s.fund === 'bau' && !s.region.startsWith('berlin')

interface FundData {
  name: string
  ohne: string[]
  umlageOhne: string[]
  umgewandelt: boolean
  faellig: number
  iban?: string
  umlageIban?: string
  /** What the fund only names in its letter: the rate has to be typed. */
  brief?: string
  saetze: Partial<Record<Region, { ab: string; arbeiter: Record<string, number>; angestellte: Record<string, Cents>; angestellteProzent?: Record<string, number>; azubi: Record<string, Cents> }[]>>
}
export const fundData = (fund: Fund): FundData => (data.kassen as unknown as Record<Fund, FundData>)[fund]
/** Funds that keep holiday accounts. */
export const holidayFunds: readonly string[] = ['bau', 'geruest', 'maler']
/** The levy for winter work covers these funds. */
export const hasLevy = (fund: ConstructionSettings['fund']) => fund in data.umlage
export const winterMoney = data.wintergeld as { mehraufwand: Cents; zuschuss: Cents; stunden: Record<string, number> }
export const bavaria = data.bayern
export const fundSources = data.quellen
export const ratesRead = data.gelesen

const at = <T extends { ab: string }>(list: T[] | undefined, month: string): T | undefined => list?.filter((r) => r.ab <= month).at(-1)

export interface FundRates {
  worker: { nr: Part; percent: number; own: boolean }[]
  clerk: { nr: Part; amount: Cents }[]
  clerkPercent: { nr: Part; percent: number }[]
  /** Paid by the fund for the employer. */
  trainee: Cents
  levy: { employer: number; employee: number }
}
/** Rates of a month: the published ones, and the client's own where there are some. */
export function fundRates(s: Pick<ConstructionSettings, 'fund' | 'region' | 'rates' | 'levy'>, month: string): FundRates | null {
  if (s.fund === 'none') return null
  const all = fundData(s.fund).saetze
  const area = s.region === 'ost' || s.region === 'berlinOst' ? 'ost' : 'west'
  const found = at(all[s.region] ?? all[area] ?? all.west, month)
  const own = new Map(s.rates.filter((r) => r.from <= month).sort((a, b) => a.from.localeCompare(b.from)).map((r) => [r.part, r.percent]))
  const levy = at((data.umlage as Record<string, { ab: string; arbeitgeber: number; arbeitnehmer: number }[]>)[s.fund], month)
  const numbers = [...new Set([...Object.keys(found?.arbeiter ?? {}), ...[...own.keys()].filter((nr) => nr < '5210')])].sort() as Part[]
  return {
    worker: numbers.map((nr) => ({ nr, percent: own.get(nr) ?? found?.arbeiter[nr] ?? 0, own: own.has(nr) })).filter((r) => r.percent > 0),
    clerk: Object.entries(found?.angestellte ?? {}).map(([nr, amount]) => ({ nr: nr as Part, amount })),
    clerkPercent: Object.entries(found?.angestellteProzent ?? {}).map(([nr, percent]) => ({ nr: nr as Part, percent })),
    trainee: found?.azubi['5202'] ?? 0,
    levy: s.levy && levy ? { employer: own.get('5210') ?? levy.arbeitgeber, employee: own.get('5220') ?? levy.arbeitnehmer } : { employer: 0, employee: 0 },
  }
}

interface Trade {
  name: string
  recht: string
  bis: string | null
  gruppen: Record<string, { name: string; stunde: Record<string, Cents> }>
}
export const trades = minimum.branchen as unknown as Record<string, Trade>
export const minimumSource = { ...minimum.quelle, read: minimum.gelesen }
/** Minimum wage of a trade for a group in a month; null when only the general one applies. */
export function tradeMinimum(trade: string, group: string | null | undefined, month: string): { cents: Cents; text: string } | null {
  const t = trades[trade]
  const g = t && (t.gruppen[group ?? ''] ?? t.gruppen.alle)
  if (!t || !g || (t.bis && `${month}-01` > t.bis)) return null
  const from = Object.keys(g.stunde).filter((m) => m <= month).sort().at(-1)
  return from ? { cents: g.stunde[from]!, text: `${t.name}, ${g.name} (${t.recht})` } : null
}
