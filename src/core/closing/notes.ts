import data from '../../data/anhang.json' with { type: 'json' }
import { type Facts, holds } from './conditions.ts'
import { type Entity, fits, phrase } from './entity.ts'
import type { SizeClass } from './size.ts'

export interface NoteBlock {
  id: string
  section: string
  law?: string
  sizes: string[]
  /** Laws and legal forms of entity.ts. */
  legalForms: string[]
  title: string
  text: string
  condition: string
  group?: string
  note?: string
}
export const noteBlocks = data.blocks as NoteBlock[]
export const noteSections = data.sections as Record<string, string>
/** Questions the books cannot answer. */
export const noteFlags = data.flags as Record<string, string>
/** A "no" to these is printed as a statement about the year, so nobody may assume it. */
export const decisiveFlags = ['haftungsverhaeltnisse', 'nachtragsereignis', 'methodenaenderung', 'fk_zinsen_aktiviert', 'nachschusspflicht']
/** Answers about events of one year; the next year asks again. */
const yearlyFlags = new Set([...decisiveFlags.filter((f) => f !== 'nachschusspflicht'), 'ruecklagen_bewegt', 'posten_zusammengefasst', 'vorjahr_nicht_vergleichbar', 'vorjahr_angepasst', 'darstellung_geaendert', 'fortfuehrung_unsicher', 'fortfuehrung_aufgegeben', 'zusatzangaben', 'finanzanlagen_ueber_zeitwert', 'kapitalruecklage_bewegt', 'aussergewoehnliche_posten', 'periodenfremde_posten', 'kredite_organe', 'nahestehende', 'verwendung_beschlossen', 'zuschuesse', 'offene_beschluesse', 'einwendung'])
/** Texts that stay true until somebody changes them; amounts, events and judgements do not. */
const lastingValues = /^(nd_|nutzungsdauer_|verfahren_|vorgehen_|mutter_|ort_|komplementaer|begruendung_nutzungsdauer$|abschreibungsmethode$|einbezug_verwaltungskosten$|pensionsverfahren$|richttafeln$|erwerbsvorgang$|ausweisposten$|organtraeger$|eav_beginn$|liquidation_beginn$|geschaeftsmodell$|leistungsindikatoren$|vorsysteme$|bankverbindungen$|auskunftspersonen$|unterzeichner$|funktion_unterzeichner$|berufstraeger$|datum_auftragsbedingungen$|zusatz_gesellschaftsvertrag$|stiftungsaufsicht$|traeger$|mindestkapital$|pruefungsverband$|aktien$|gwg_grenze$|ausweis_latent$)/
export const lasting = {
  flags: (flags: Record<string, boolean>) => Object.fromEntries(Object.entries(flags).filter(([name]) => !yearlyFlags.has(name))),
  values: (values: Record<string, string>) => Object.fromEntries(Object.entries(values).filter(([name]) => lastingValues.test(name))),
}
/** Chapters of the notes themselves; the others are papers of their own. */
export const notesChapters = ['allgemein', 'methoden', 'bilanz', 'guv', 'sonstiges']

export const flagsIn = (condition: string) => [...condition.matchAll(/flag\((\w+)\)/g)].map((m) => m[1]!)

/** §§ 264 to 289f HGB bind only those with a size class. */
const companyLaw = /§§? 2(6[4-9]|[78]\d)/
/** Not among the rules § 5 Abs. 2 PublG refers to. */
const beyondPublicity = /§ 285 Nr\. (5|6|14a?|15|16)(?!\d|a)/
const lawOf = (entity: Entity, law: string | undefined) => (!law || !companyLaw.test(law) || (entity.law !== 'voluntary' && !entity.publicity) ? law : entity.publicity ? `${entity.law === 'voluntary' ? '§ 5 Abs. 2' : '§ 5'} PublG, ${law}` : undefined)
/** A block in the words of this client. */
export const inWords = (entity: Entity, block: NoteBlock): NoteBlock => ({ ...block, law: lawOf(entity, block.law), title: phrase(entity, block.title), text: phrase(entity, block.text) })

/** Blocks that belong into a section for this class and legal form, and the questions that could add more. */
export function pickBlocks(sections: string[], size: SizeClass, entity: Entity, facts: Facts): { blocks: NoteBlock[]; questions: string[] } {
  // A micro company that prepares notes anyway follows the small one.
  const as = size === 'kleinst' && !sections.includes('unter_der_bilanz') ? 'klein' : size
  // A merchant under the Publizitätsgesetz takes the general blocks for its annex, or for notes on the capital market.
  const meant = (b: NoteBlock) => fits(entity, b.legalForms) || (Boolean(entity.publicity) && b.legalForms.includes('voluntary') && notesChapters.includes(b.section))
  const fitting = noteBlocks.filter((b) => sections.includes(b.section) && b.sizes.includes(as) && meant(b) && !(entity.publicity && beyondPublicity.test(b.law ?? '')))
  const groups = new Set<string>()
  const blocks = fitting.filter((b) => {
    if (!holds(b.condition, facts) || (b.group && groups.has(b.group))) return false
    if (b.group) groups.add(b.group)
    return true
  })
  return { blocks: blocks.map((b) => inWords(entity, b)), questions: [...new Set(fitting.flatMap((b) => flagsIn(b.condition)))].filter((f) => f in noteFlags) }
}

export const placeholders = (text: string): string[] => [...new Set([...text.matchAll(/\{\{([\w.]+)\}\}/g)].map((m) => m[1]!))]

export type Part = { kind: 'text'; text: string } | { kind: 'table'; name: string }
/** Fills the placeholders; what has no value stays visible as a gap and is reported. */
export function fillText(text: string, values: Record<string, string>, label: (name: string) => string): { parts: Part[]; missing: string[] } {
  const missing: string[] = []
  const parts: Part[] = []
  for (const piece of text.split(/(\{\{table\.\w+\}\})/)) {
    const table = /^\{\{table\.(\w+)\}\}$/.exec(piece)?.[1]
    if (table) parts.push({ kind: 'table', name: table })
    else {
      const filled = piece.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
        const value = values[name]
        if (value !== undefined) return value
        missing.push(name)
        return `[${label(name)}]`
      })
      if (filled.trim()) parts.push({ kind: 'text', text: filled.trim() })
    }
  }
  return { parts, missing: [...new Set(missing)] }
}
