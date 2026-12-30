import type { Account, ChartName } from '../ledger/types.ts'
import type { CustomDefinition } from '../reports/custom.ts'

export const packIds = ['nonprofit', 'church', 'health', 'hotel', 'farming', 'construction', 'estate', 'retail', 'developer'] as const
export type PackId = (typeof packIds)[number]

/** An additional account of ours. It takes over everything from `like` that `props` does not set. */
export interface PackAccount {
  nr: string
  name: string
  /** Four-digit account of the standard chart. */
  like: string
  props?: Partial<Omit<Account, 'nr' | 'name' | 'own' | 'partnerId'>>
}

/** A figure from a law, with every value since the first one we need. */
export interface Rate {
  key: string
  label: string
  /** money: cents. */
  unit: 'money' | 'percent' | 'number'
  values: { from: string; value: number }[]
  law: string
  /** Where it was read, and when. */
  source: string
  checked: string
}

/** Rows by the standard row they belong to ("umsatz", "material"); what they do not name stays in a rest row. */
export type BwaDetail = Record<string, { id: string; label: string; ranges: Record<ChartName, string> }[]>

export interface Pack {
  id: PackId
  name: string
  /** One sentence for the page where packs are chosen. */
  text: string
  /** Suggests the pack by the industry or the legal form of the client. */
  words?: RegExp
  legalForms?: string[]
  accounts?: Record<ChartName, PackAccount[]>
  /** The BWA of the industry: finer rows inside those of the standard one. The first is used when the pack is switched on. */
  bwa?: { key: string; name: string; detail: BwaDetail }[]
  /** Report schemes, placed under Berichte. */
  reports?: { name: string; definition: Record<ChartName, CustomDefinition> }[]
  rates?: Rate[]
}

export type CheckTone = 'good' | 'warn' | 'bad'
/** What a pack found in the books of a year. */
export interface Check {
  id: string
  tone: CheckTone
  title: string
  text: string
  /** Tab of the pack where it can be settled. */
  tab?: string
}
