/** What a text block can take from the file, and how a gap is called when the file does not know it. */
export const blockFields = {
  mandant: 'Mandant', gegner: 'Gegenseite', gericht: 'Gericht', aktenzeichen: 'Aktenzeichen des Gerichts', akte: 'Nummer der Akte', sache: 'Sache', wert: 'Gegenstandswert', gebühren: 'Gebühren', forderung: 'Offene Forderung',
  versicherung: 'Schadennummer der Versicherung', heute: 'Heutiges Datum', frist: 'Datum in zwei Wochen', ich: 'Ihr Name',
} as const
export type BlockField = keyof typeof blockFields
export type BlockValues = Partial<Record<BlockField, string | null>>

const pattern = /\{\{\s*([^{}\n]{1,40}?)\s*\}\}/g
/** What the file does not know stays visible in square brackets, so that nobody sends a gap. */
export const fillBlock = (text: string, values: BlockValues): string => text.replace(pattern, (_, name: BlockField) => values[name] || `[${blockFields[name] ?? name}]`)
export const unknownFields = (text: string): string[] => [...new Set([...text.matchAll(pattern)].map((m) => m[1]!).filter((name) => !(name in blockFields)))]
/** The first gap that is still in a letter. */
export const gapIn = (text: string): string | null => /\[[^\]\n]{2,60}\]/.exec(text)?.[0] ?? null
