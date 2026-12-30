import data from '../../data/briefe.json'

export interface LetterTemplate {
  key: string
  name: string
  recipient: 'client' | 'office'
  subject: string
  body: string
  /** Becomes an agreement or power of attorney in the client's file. */
  paper?: 'poa' | 'engagement' | 'fee' | 'terms' | 'liability'
}
export const standardLetters = data.letters as LetterTemplate[]
export const dunningLetters = data.dunning

/** Names of the placeholders as people see them. */
export const placeholders: Record<string, string> = {
  anrede: 'Anrede', mandant: 'Mandant', 'mandant.nummer': 'Mandantennummer', 'mandant.anschrift': 'Anschrift des Mandanten', steuernummer: 'Steuernummer', finanzamt: 'Finanzamt',
  kanzlei: 'Kanzlei', 'kanzlei.anschrift': 'Anschrift der Kanzlei', unterzeichner: 'Unterzeichner', bearbeiter: 'Bearbeiter', datum: 'Heutiges Datum',
  betreff: 'Betreff', unterlagen: 'Liste der Unterlagen', frist: 'Termin', neueFrist: 'Neuer Termin', fristsache: 'Wofür die Frist gilt', grund: 'Begründung', betrag: 'Betrag', ergebnis: 'Ergebnis der Prüfung', beginn: 'Beginn', leistungen: 'Leistungen', anfrage: 'Datum der ersten Anfrage',
  'bescheid.art': 'Steuerart', 'bescheid.jahr': 'Steuerjahr', 'bescheid.datum': 'Bescheiddatum', 'bescheid.frist': 'Ende der Einspruchsfrist', posten: 'Offene Rechnungen', 'haftung.einzeln': 'Vereinbarter Höchstbetrag', 'haftung.bedingungen': 'Höchstbetrag der Auftragsbedingungen', bearbeitende: 'Bearbeitende Gesellschafter', unterschrift: 'Unterschriftszeilen',
}

const pattern = /\{\{\s*([\p{L}.]+)\s*\}\}/gu
/** Fills in what is known; the rest stays visible as "[Begründung]" so that nobody sends a gap. */
export function fill(text: string, values: Record<string, string | null | undefined>): string {
  return text.replace(pattern, (_, name: string) => values[name] || `[${placeholders[name] ?? name}]`)
}

const names = new Set(Object.entries(placeholders).flatMap(([key, name]) => (key === 'unterschrift' ? [] : [name])))
/** Gaps still in a letter, by their visible names. */
export const gaps = (text: string): string[] => [...new Set([...text.matchAll(/\[([^\]\n]{2,40})\]/g)].map((m) => m[1]!).filter((name) => names.has(name)))]

export const unknownPlaceholders = (text: string): string[] => [...new Set([...text.matchAll(pattern)].map((m) => m[1]!).filter((name) => !(name in placeholders)))]

const legal = /\b(gmbh|ug|ag|kg|ohg|gbr|eg|e\.? ?v|partg|mbb|haftungsbeschränkt|stiftung|praxis|café|inh)\b/i
/** "Sehr geehrte Damen und Herren" unless the salutation of the contact is known. */
export function salutation(contact: { name?: string | null; form?: 'herr' | 'frau' | null } | null | undefined): string {
  const last = contact?.name?.trim().split(/\s+/).at(-1)
  if (!last || !contact?.form || legal.test(contact.name!)) return 'Sehr geehrte Damen und Herren'
  const title = contact.name!.match(/\b((?:Prof\.|Dr\.)\s*)+/)?.[0].trim()
  return `${contact.form === 'herr' ? 'Sehr geehrter Herr' : 'Sehr geehrte Frau'} ${[title, last].filter(Boolean).join(' ')}`
}

export type Block = { kind: 'text' | 'head'; text: string } | { kind: 'list'; items: string[] } | { kind: 'signature' }
/** Paragraphs, "- " lists, "1. Title" headings and the signature lines of a letter. */
export function blocks(body: string): Block[] {
  return body.split(/\n{2,}/).flatMap((part): Block[] => {
    const lines = part.split('\n').filter((l) => l.trim())
    if (lines.length === 0) return []
    if (lines.every((l) => /^[-•] /.test(l))) return [{ kind: 'list', items: lines.map((l) => l.slice(2)) }]
    if (part.trim() === `[${placeholders.unterschrift}]`) return [{ kind: 'signature' }]
    if (/^\d+\. \p{Lu}[^.]{2,60}$/u.test(lines[0]!) && lines.length > 1) return [{ kind: 'head', text: lines[0]! }, { kind: 'text', text: lines.slice(1).join('\n') }]
    return [{ kind: 'text', text: lines.join('\n') }]
  })
}
