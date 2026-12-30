import { type Cents, round } from '../money.ts'

/** A share as an exact fraction. */
export interface Fraction {
  num: number
  den: number
}
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
export const fraction = (num: number, den: number): Fraction => {
  const g = gcd(num, den) || 1
  return { num: num / g, den: den / g }
}
const times = (a: Fraction, b: Fraction) => fraction(a.num * b.num, a.den * b.den)
const minus = (a: Fraction, b: Fraction) => fraction(a.num * b.den - b.num * a.den, a.den * b.den)
const plus = (a: Fraction, b: Fraction) => fraction(a.num * b.den + b.num * a.den, a.den * b.den)
export const portion = (amount: Cents, f: Fraction): Cents => round((amount * f.num) / f.den)
export const showFraction = (f: Fraction): string => (f.num === 0 ? '0' : f.den === 1 ? '1' : `${f.num}/${f.den}`)

/** A relative with descendants; dead people pass their share on. */
export interface Relative {
  name: string
  alive: boolean
  children: Relative[]
}
export interface Family {
  spouse: string | null
  regime: 'gains' | 'separate' | 'community'
  children: Relative[]
  /** Father and mother; siblings are the children of a parent. */
  mother: Relative
  father: Relative
  /** Living grandparents on the mother's and the father's side. */
  grandparents: { mother: number; father: number }
}
export interface Heir {
  name: string
  role: 'Ehegatte' | 'Abkömmling' | 'Eltern' | 'Geschwister und Kinder' | 'Großeltern' | 'Fiskus'
  share: Fraction
}

/** Is there anybody alive in this line? */
const present = (r: Relative): boolean => r.alive || r.children.some(present)

/** § 1924 Abs. 2 to 4 BGB: by lines, equal shares inside each. */
function byLines(lines: Relative[], share: Fraction, role: Heir['role']): Heir[] {
  const living = lines.filter(present)
  const each = times(share, fraction(1, living.length || 1))
  return living.flatMap((r) => (r.alive ? [{ name: r.name, role, share: each }] : byLines(r.children, each, role)))
}

/** Statutory succession, §§ 1924 to 1931, 1371 Abs. 1 BGB. `gainsQuarter: false` gives the shares without the extra quarter. */
export function statutoryHeirs(f: Family, gainsQuarter = true): Heir[] {
  const first = f.children.some(present)
  const parents = [f.mother, f.father]
  const second = parents.some(present)
  const grand = f.grandparents.mother + f.grandparents.father
  const one = fraction(1, 1)
  let spouse = fraction(0, 1)
  if (f.spouse) {
    const lines = f.children.filter(present).length
    if (first) spouse = f.regime === 'separate' && lines <= 2 ? fraction(1, lines + 1) : fraction(1, 4)
    else if (second || grand) spouse = fraction(1, 2)
    else spouse = one
    if (f.regime === 'gains' && gainsQuarter && (first || second || grand)) spouse = plus(spouse, fraction(1, 4))
  }
  const rest = minus(one, spouse)
  const heirs: Heir[] = f.spouse ? [{ name: f.spouse, role: 'Ehegatte', share: spouse }] : []
  if (rest.num === 0) return heirs
  if (first) return [...heirs, ...byLines(f.children, rest, 'Abkömmling')]
  if (second) {
    // § 1925 BGB: a dead parent's half goes to the descendants, without any to the other parent.
    const lines = parents.filter(present)
    const half = times(rest, fraction(1, lines.length))
    return [...heirs, ...lines.flatMap((p) => (p.alive ? [{ name: p.name, role: 'Eltern' as const, share: half }] : byLines(p.children, half, 'Geschwister und Kinder')))]
  }
  if (grand) {
    // § 1926 BGB, without descendants of dead grandparents.
    const sides = ([['mütterlich', f.grandparents.mother], ['väterlich', f.grandparents.father]] as const).filter(([, n]) => n > 0)
    return [...heirs, ...sides.map(([side, n]) => ({ name: `${n === 2 ? 'Großeltern' : 'Großelternteil'} ${side}`, role: 'Großeltern' as const, share: times(rest, fraction(1, sides.length)) }))]
  }
  return [...heirs, { name: 'Das Land', role: 'Fiskus', share: rest }]
}

/**
 * § 2303 BGB: descendants, the spouse, and parents when there are no descendants. A spouse who inherits nothing gets the small share
 * from the shares without the extra quarter; the exact gains come on top (§ 1371 Abs. 2 BGB).
 */
export function compulsoryShares(f: Family, spouseIsHeir = true): Heir[] {
  const descendants = f.children.some(present)
  const plain = statutoryHeirs(f, false)
  return statutoryHeirs(f, spouseIsHeir)
    .map((h) => (h.role === 'Ehegatte' ? plain[0]! : h))
    .filter((h) => h.role === 'Ehegatte' || h.role === 'Abkömmling' || (h.role === 'Eltern' && !descendants))
    .map((h) => ({ ...h, share: times(h.share, fraction(1, 2)) }))
}

/** § 2325 Abs. 3 BGB: part of a gift that still counts, one tenth less for each full year. Gifts to the spouse count in full. */
export function giftStillCounted(fullYears: number, toSpouse: boolean): number {
  return toSpouse ? 1 : Math.max(0, 10 - Math.floor(fullYears)) / 10
}
