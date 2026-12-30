import { makeDate } from '../../dates.ts'
import { allocate, type Cents, sum } from '../../money.ts'
import { nextWorkday, type Place } from '../deadlines.ts'
import { mulDiv, type State } from '../est.ts'
import { modelOf, type Share } from './types.ts'

export type Reason = 'main' | 'new' | 'value' | 'kind' | 'both' | 'owner' | 'end'
export const REASONS: Record<Reason, { label: string; law: string; code: string | null }> = {
  main: { label: 'Hauptfeststellung', law: '§ 221 BewG', code: '1' },
  new: { label: 'Nachfeststellung', law: '§ 223 BewG', code: '2' },
  kind: { label: 'Artfortschreibung', law: '§ 222 Abs. 2 BewG', code: '3' },
  value: { label: 'Wertfortschreibung', law: '§ 222 Abs. 1 BewG', code: '4' },
  both: { label: 'Art- und Wertfortschreibung', law: '§ 222 Abs. 1 und 2 BewG', code: '5' },
  owner: { label: 'Zurechnungsfortschreibung', law: '§ 222 Abs. 2 BewG', code: null },
  end: { label: 'Aufhebung', law: '§ 224 BewG', code: null },
}

/** A change counts from 1 January of the following year (§ 222 Abs. 4, § 223 Abs. 2, § 224 Abs. 2 BewG). */
export const keyDate = (changedOn: string): string => makeDate(Number(changedOn.slice(0, 4)) + 1, 1, 1)

const NOTICE_LAW = { bund: '§ 228 Abs. 2 BewG', bw: '§ 22 Abs. 2 LGrStG', by: 'Art. 6 Abs. 5 BayGrStG', hh: '§ 6 Abs. 5 HmbGrStG', he: '§ 2 Abs. 4 HGrStG, § 228 Abs. 2 BewG', ni: '§ 8 Abs. 5 NGrStG' } as const
/** Changes are reported until 31 March of the following year in every state. Baden-Württemberg asked for one month until 2024. */
export function noticeDue(changedOn: string, state: State, place: Place = state): { due: string; law: string } {
  return { due: nextWorkday(makeDate(Number(changedOn.slice(0, 4)) + 1, 3, 31), place), law: NOTICE_LAW[modelOf(state)] }
}

export type Rhythm = 'quarter' | 'half' | 'single' | 'yearly'
export const RHYTHMS: Record<Rhythm, string> = { quarter: 'Vierteljährlich', yearly: 'Jährlich am 1. Juli', half: 'Kleinbetrag, zwei Raten', single: 'Kleinbetrag, eine Rate' }
const DATES: Record<Rhythm, [month: number, day: number][]> = { quarter: [[2, 15], [5, 15], [8, 15], [11, 15]], half: [[2, 15], [8, 15]], single: [[8, 15]], yearly: [[7, 1]] }
/** § 28 Abs. 2 GrStG: small amounts up to 15 and 30 euro */
export const rhythmAllowed = (rhythm: Rhythm, tax: Cents): boolean => (rhythm === 'single' ? tax <= 1500 : rhythm === 'half' ? tax <= 3000 : true)
/** Hamburg fixes the small amounts by law (§ 10 HmbGrStG), elsewhere the municipality decides. */
export const usualRhythm = (state: State, tax: Cents): Rhythm => (state !== 'HH' ? 'quarter' : tax <= 1500 ? 'single' : tax <= 3000 ? 'half' : 'quarter')

/** § 28 GrStG; a date on a weekend or holiday moves to the next workday (§ 108 Abs. 3 AO). */
export function payments(tax: Cents, year: number, rhythm: Rhythm, place: Place): { due: string; amount: Cents }[] {
  const dates = DATES[rhythm]
  const amounts = allocate(tax, dates.map(() => 1))
  return dates.map(([month, day], i) => ({ due: nextWorkday(makeDate(year, month, day), place), amount: amounts[i]! })).filter((p) => p.amount > 0)
}

/** § 35 Abs. 2 GrStG: request until 31 March after the year; the law allows no extension. */
export const remissionDue = (year: number, place: Place): string => nextWorkday(makeDate(year + 1, 3, 31), place)

/** Splits the Messbetrag by area, for a farm by the value of the parts; what is under 25 euro goes to the largest part (§ 22 Abs. 2 to 4 GrStG). */
export function splitBase(full: Cents, shares: Share[]): Cents[] {
  const parts = allocate(full, shares.map((s) => s.size))
  const largest = parts.indexOf(Math.max(...parts))
  return parts.map((part, i) => (i === largest ? part + sum(parts.filter((p, n) => n !== i && p < 2500)) : part < 2500 ? 0 : part))
}

export type RemissionKind = 'rent' | 'own' | 'mixed' | 'farm' | 'culture' | 'hardship'
export const REMISSIONS: Record<RemissionKind, { label: string; law: string }> = {
  rent: { label: 'Vermietetes Grundstück', law: '§ 34 Abs. 1 GrStG' },
  own: { label: 'Eigengewerblich genutztes Grundstück', law: '§ 34 Abs. 2 GrStG' },
  mixed: { label: 'Teils vermietet, teils eigengewerblich', law: '§ 34 Abs. 3 GrStG' },
  farm: { label: 'Betrieb der Land- und Forstwirtschaft', law: '§ 33 GrStG' },
  culture: { label: 'Kulturgut, Grünanlage, Sportplatz', law: '§ 32 GrStG' },
  hardship: { label: 'Härtefall nach Landesrecht', law: 'Art. 8 BayGrStG, § 8 HmbGrStG' },
}
/** Cases that the law names itself; others are possible. AEHmbGrStG A H 8, read on 2026-12-29. */
export const hardships = {
  place: { label: 'Lage weicht erheblich vom Ortsüblichen ab', states: ['BY', 'HH'] }, life: { label: 'Gesamtnutzungsdauer des Gebäudes ist überschritten', states: ['BY', 'HH'] },
  size: { label: 'Übergroßes, einfach ausgestattetes Gebäude mit Halle', states: ['BY', 'HH'] }, sports: { label: 'Sportanlage aus mehreren Einheiten', states: ['BY'] },
  barred: { label: 'Nutzung behördlich untersagt oder eingeschränkt', states: ['HH'] }, flood: { label: 'Sturmflut oder eigener Hochwasserschutz an der Elbe', states: ['HH'] }, other: { label: 'Anderer Härtefall', states: ['BY', 'HH'] },
} as const
export type Hardship = keyof typeof hardships
export const hardshipsOf = (state: State): Hardship[] => (Object.keys(hardships) as Hardship[]).filter((h) => (hardships[h].states as readonly string[]).includes(state))
/** Baden-Württemberg has no remission for lost rent, only §§ 56 and 57 LGrStG. */
export const remissionKinds = (state: State, farm: boolean): RemissionKind[] => (farm ? ['farm', 'culture'] : state === 'BW' ? ['culture'] : ['rent', 'own', 'mixed', 'culture', ...(state === 'BY' || state === 'HH' ? ['hardship' as const] : [])])
export const remissionLaw = (state: State, kind: RemissionKind): string => (kind === 'hardship' ? (state === 'HH' ? '§ 8 HmbGrStG' : 'Art. 8 BayGrStG') : state !== 'BW' ? REMISSIONS[kind].law : kind === 'farm' ? '§ 57 LGrStG' : '§ 56 LGrStG')

export interface RemissionInput {
  kind: RemissionKind
  /** Usual yearly rent, or normal yield of a farm; for culture the yearly costs. */
  normal: Cents
  /** Rent or yield received; for culture the gross yield. */
  actual: Cents
  /** Percent of capacity that was not used, for the own business part; for a hardship the percentage asked for. */
  idle: number
  /** Percent of the value that belongs to the own business part. */
  ownShare: number
  hardship?: Hardship
}
export interface RemissionResult { loss: number; percent: number; amount: Cents }

/** `buildings`: part of the Messbetrag that Hamburg can waive in a hardship, the land is left out (§ 8 Abs. 1 HmbGrStG). Loss in percent with two decimals; 25 % of the tax above a loss of 50 %, 50 % at a full loss (§§ 33, 34 GrStG). */
export function remission(input: RemissionInput, tax: Cents, buildings: { base: Cents; full: Cents } | null = null): RemissionResult {
  if (input.kind === 'hardship') return { loss: input.idle, percent: input.idle, amount: mulDiv(buildings ? mulDiv(tax, buildings.base, buildings.full) : tax, Math.round(input.idle * 100), 10_000) }
  if (input.kind === 'culture') {
    const percent = input.normal > input.actual ? 100 : 0
    return { loss: percent, percent, amount: percent ? tax : 0 }
  }
  const lost = input.normal > 0 ? Math.max(0, mulDiv(input.normal - input.actual, 10_000, input.normal, 'down')) : 0
  const idle = Math.round(input.idle * 100)
  const own = Math.round(input.ownShare * 100)
  const loss = input.kind === 'own' ? idle : input.kind === 'mixed' ? Math.floor((lost * (10_000 - own) + idle * own) / 10_000) : lost
  const percent = loss >= 10_000 ? 50 : loss > 5000 ? 25 : 0
  return { loss: loss / 100, percent, amount: mulDiv(tax, percent, 100) }
}
