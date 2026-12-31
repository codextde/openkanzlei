import raw from '../../../data/steuer/laendergruppen.json'
import names from '../deductions/states.json'
import { eeaCountries } from '../deductions/foreign.ts'

/** Quarters of an amount that fit the prices of a state (BMF, Ländergruppeneinteilung). */
export type Quarters = 1 | 2 | 3 | 4

const letters = raw.lists as { from: number; letter: string; groups: Record<string, string> }[]
/** The first list for every year before it, too. */
const upTo = (year: number) => letters.filter((l, i) => !i || l.from <= year)
const listOf = (year: number): Map<string, Quarters> =>
  new Map(upTo(year).flatMap((l) => Object.entries(l.groups).flatMap(([group, codes]) => codes.split(' ').map((code): [string, Quarters] => [code, (5 - Number(group)) as Quarters]))))
const lists = new Map<number, Map<string, Quarters>>()

/** An empty state is Germany. */
export function quartersOf(state: string, year: number): Quarters {
  if (!lists.has(year)) lists.set(year, listOf(year))
  return lists.get(year)!.get(state) ?? 4
}
/** Letter the list of a year comes from. */
export const letterOf = (year: number): string => upTo(year).at(-1)!.letter.split(',')[0]!

/** Every state of the lists by its name, Germany first. */
export const livingIn: Record<string, string> = {
  DE: 'Deutschland',
  ...Object.fromEntries([...listOf(0).keys()].map((code): [string, string] => [code, (names as Record<string, string>)[code]!.trim()]).sort((a, b) => a[1].localeCompare(b[1], 'de'))),
}
export const stateName = (state: string): string => livingIn[state] ?? state

/** German child benefit is paid for children in the EU, the EEA and Switzerland (§ 63 Abs. 1 Satz 6 EStG; BZSt, Kurzmerkblatt Kindergeld 2025 no. 1.4). */
export const hasChildBenefit = (state: string): boolean => !isThirdState(state) || state === 'CH'

/** § 32 Abs. 6 Satz 4, § 33a Abs. 2 Satz 2 EStG: no cut for children in Germany, the EU and the EEA. */
export const isThirdState = (state: string): boolean => Boolean(state) && state !== 'DE' && !eeaCountries.includes(state)
