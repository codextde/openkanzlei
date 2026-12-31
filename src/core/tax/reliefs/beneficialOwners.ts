import type { IsoDate } from '../../dates.ts'

/** Functions that count at a foundation (§ 3 Abs. 3 GwG). */
export const foundationRoles = { '': 'keine', founder: 'Treugeber oder Stifter', board: 'Mitglied des Vorstands', beneficiary: 'Begünstigter', influence: 'Beherrschender Einfluss auf Vermögen oder Erträge' } as const
/** § 19 Abs. 3 Satz 2 GwG. */
export const fictionReasons = { '': 'Bitte wählen', none: 'Es gibt niemanden mit mehr als 25 % oder vergleichbarer Kontrolle', unknown: 'Trotz umfassender Prüfung nicht zu ermitteln' } as const

/** § 59 Abs. 16 GwG: until then the place of birth may be reported, from then on it has to be. */
const birthPlaceFrom = '2027-07-10'

export interface OwnerPerson {
  id: string
  first: string
  name: string
  birthDate: IsoDate | null
  /** Not in what was saved before the law asked for it. */
  birthPlace?: string
  city: string
  country: string
  nationalities: string[]
  /** Percent held directly. */
  capital: number
  /** null: like the capital. */
  votes: number | null
  /** Control in another way, in words. */
  control: string
  manager: boolean
  role: keyof typeof foundationRoles
}
/** Company among the owners. Its whole share counts for the person who controls it. */
export interface OwnerHolder {
  id: string
  name: string
  capital: number
  votes: number | null
  /** Id of the person, `none` when nobody controls it. */
  by: string
}
export interface OwnerReport {
  persons: OwnerPerson[]
  holders: OwnerHolder[]
  why: keyof typeof fictionReasons
}
export const emptyPerson = (id: string): OwnerPerson => ({ id, first: '', name: '', birthDate: null, birthPlace: '', city: '', country: 'DE', nationalities: [], capital: 0, votes: null, control: '', manager: false, role: '' })
export const emptyHolder = (id: string): OwnerHolder => ({ id, name: '', capital: 0, votes: null, by: '' })
export const emptyOwners = (): OwnerReport => ({ persons: [], holders: [], why: '' })

export interface BeneficialOwner {
  person: OwnerPerson
  /** Kind and extent of the interest (§ 19 Abs. 3 GwG). */
  grounds: string[]
  /** Counts only as a representative because nobody else was found. */
  fictive: boolean
}
const percent = (n: number) => `${n.toLocaleString('de-DE', { maximumFractionDigits: 2 })} %`
const round = (n: number) => Math.round(n * 1e6) / 1e6

export function beneficialOwners(o: OwnerReport, foundation: boolean): BeneficialOwner[] {
  if (foundation) return o.persons.filter((p) => p.role).map((person) => ({ person, grounds: [foundationRoles[person.role]], fictive: false }))
  const real = o.persons.flatMap((person): BeneficialOwner[] => {
    const through = o.holders.filter((h) => h.by === person.id)
    const total = (own: number, of: (h: OwnerHolder) => number) => round(own + through.reduce((n, h) => n + of(h), 0))
    const capital = total(person.capital, (h) => h.capital)
    const votes = total(person.votes ?? person.capital, (h) => h.votes ?? h.capital)
    const via = through.length ? `, davon ${percent(round(through.reduce((n, h) => n + h.capital, 0)))} über ${through.map((h) => h.name).join(' und ')}` : ''
    const grounds = [capital > 25 && `${percent(capital)} der Kapitalanteile${via}`, votes > 25 && votes !== capital && `${percent(votes)} der Stimmrechte`, person.control && `Kontrolle auf sonstige Weise: ${person.control}`].filter((x): x is string => Boolean(x))
    return grounds.length ? [{ person, grounds, fictive: false }] : []
  })
  return real.length ? real : o.persons.filter((p) => p.manager).map((person) => ({ person, grounds: ['Gesetzlicher Vertreter, geschäftsführender Gesellschafter oder Partner'], fictive: true }))
}

export function ownerProblems(o: OwnerReport, foundation: boolean, today: IsoDate): string[] {
  const found = beneficialOwners(o, foundation)
  const out = foundation ? [] : o.holders.filter((h) => !h.by && Math.max(h.capital, h.votes ?? 0) > 25).map((h) => `${h.name || 'Gesellschaft'}: Wer sie beherrscht`)
  if (!found.length) out.push(foundation ? 'Personen mit einer Funktion in der Stiftung' : 'Ein wirtschaftlich Berechtigter oder ein gesetzlicher Vertreter')
  for (const { person: p } of found) {
    const missing = [!p.first && 'Vorname', !p.name && 'Name', !p.birthDate && 'Geburtsdatum', today >= birthPlaceFrom && !p.birthPlace && 'Geburtsort', !p.city && 'Wohnort', !p.nationalities.length && 'Staatsangehörigkeiten'].filter(Boolean)
    if (missing.length) out.push(`${[p.first, p.name].filter(Boolean).join(' ') || 'Ohne Namen'}: ${missing.join(', ')}`)
  }
  if (found[0]?.fictive && !o.why) out.push('Warum niemand sonst wirtschaftlich berechtigt ist')
  return out
}
