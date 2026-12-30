/** What kind of house the pack works for; decides which views show up. */
export const houses = { arzt: 'Arztpraxis', zahnarzt: 'Zahnarztpraxis', andere: 'Andere Heilberufe', pflege: 'Pflegeeinrichtung', apotheke: 'Apotheke' } as const
export type House = keyof typeof houses

export function guessHouse(text: string): House {
  const words = text.toLowerCase()
  if (/zahn|dental|kieferorth/.test(words)) return 'zahnarzt'
  if (/apothek/.test(words)) return 'apotheke'
  if (/pflege|senioren|altenheim/.test(words)) return 'pflege'
  if (/arzt|ärzt|medizin|klinik|internist|chirurg/.test(words)) return 'arzt'
  return 'andere'
}

export interface IncomeKind {
  label: string
  /** free: § 4 Nr. 14 UStG. taxed: no treatment, so VAT or the small-business rule applies. */
  group: 'free' | 'taxed'
  rate: number
}
export const incomeKinds = {
  kv: { label: 'Kassenärztliche Vereinigung', group: 'free', rate: 0 },
  direkt: { label: 'Krankenkassen direkt', group: 'free', rate: 0 },
  privat: { label: 'Privatpatienten', group: 'free', rate: 0 },
  abrechnung: { label: 'Privat über Abrechnungsstelle', group: 'free', rate: 0 },
  bg: { label: 'Berufsgenossenschaften', group: 'free', rate: 0 },
  igel: { label: 'Selbstzahler, Heilbehandlung', group: 'free', rate: 0 },
  notdienst: { label: 'Vertretung und Notdienst', group: 'free', rate: 0 },
  kosmetik: { label: 'Kosmetische Leistungen', group: 'taxed', rate: 19 },
  gutachten: { label: 'Gutachten ohne Heilzweck', group: 'taxed', rate: 19 },
  labor: { label: 'Eigenes Praxislabor', group: 'taxed', rate: 7 },
  verkauf: { label: 'Verkauf von Waren', group: 'taxed', rate: 19 },
  uebrige: { label: 'Übrige steuerpflichtige Leistungen', group: 'taxed', rate: 19 },
} as const satisfies Record<string, IncomeKind>
export type IncomeKindId = keyof typeof incomeKinds
export const incomeKindIds = Object.keys(incomeKinds) as [IncomeKindId, ...IncomeKindId[]]

/** Dentists have an association of their own. */
export const kindLabel = (kind: IncomeKindId, house: House): string => (kind === 'kv' && house === 'zahnarzt' ? 'Kassenzahnärztliche Vereinigung' : incomeKinds[kind].label)

export interface IncomeRule {
  account: string | null
  text: string | null
  kind: IncomeKindId
}
const simple = (text: string) => text.toLowerCase().replace(/\s+/g, ' ')
const matches = (text: string, words: string) => {
  const found = simple(text)
  const wanted = simple(words).trim()
  // "BG" must not hit "Abgabe": short words count only when they stand alone.
  return wanted.length > 3 ? found.includes(wanted) : new RegExp(`(^|[^\\p{L}\\p{N}])${wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(found)
}

/** The kind of one booking: rules with a text first, then those for an account, then what the account itself says. */
export function classify(line: { account: string; text: string | null }, rules: IncomeRule[], ofAccount: (nr: string) => IncomeKindId | undefined): IncomeKindId | null {
  const fits = (r: IncomeRule) => (r.account === null || r.account === line.account) && (r.text === null || matches(line.text ?? '', r.text))
  return rules.filter((r) => r.text !== null).find(fits)?.kind ?? rules.filter((r) => r.text === null).find(fits)?.kind ?? ofAccount(line.account) ?? null
}

/** Words that stand on most statements; a new client starts with them. */
export const usualRules: { text: string; kind: IncomeKindId }[] = [
  { text: 'Kassenärztliche Vereinigung', kind: 'kv' }, { text: 'Kassenzahnärztliche Vereinigung', kind: 'kv' }, { text: 'KV', kind: 'kv' }, { text: 'KZV', kind: 'kv' },
  { text: 'Abrechnungszentrum', kind: 'abrechnung' }, { text: 'Verrechnungsstelle', kind: 'abrechnung' }, { text: 'PVS', kind: 'abrechnung' },
  { text: 'Berufsgenossenschaft', kind: 'bg' }, { text: 'BG', kind: 'bg' }, { text: 'Unfallkasse', kind: 'bg' }, { text: 'Privatliquidation', kind: 'privat' }, { text: 'Gutachten', kind: 'gutachten' },
]
