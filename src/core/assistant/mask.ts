import { isIban, isVatId } from '../checks.ts'
import { isTaxId } from '../payroll/checks.ts'

/**
 * Replaces names and numbers by placeholders before a text leaves the house, and puts them back into the answer.
 * NAME_3 and NAME_3B are two spellings of the same person or company, so that the model still sees who is who.
 */
export type MaskKind = 'NAME' | 'STRASSE' | 'IBAN' | 'USTID' | 'STEUERNUMMER' | 'STEUERID' | 'SVNUMMER' | 'GEBURTSTAG' | 'EMAIL' | 'TELEFON'
const kinds: MaskKind[] = ['NAME', 'STRASSE', 'IBAN', 'USTID', 'STEUERNUMMER', 'STEUERID', 'SVNUMMER', 'GEBURTSTAG', 'EMAIL', 'TELEFON']

/** What the master data know. Numbers and dates are found by their form as well. */
export type Known =
  | { type: 'person'; name: string }
  | { type: 'company'; name: string }
  | { type: 'street' | 'taxNumber' | 'taxId' | 'svNumber' | 'phone'; text: string }
  /** ISO */
  | { type: 'birthDate'; date: string }

/** One replacement; kept with a conversation, so that the same placeholder means the same thing in the next question. */
export interface Replacement {
  token: string
  text: string
  key: string
}
export interface Masker {
  hide(text: string): string
  show(text: string): string
  /** Same for every text inside a value, e.g. the arguments of a tool. */
  showIn<T>(value: T): T
  replacements: Replacement[]
}

interface Span {
  start: number
  end: number
  kind: MaskKind
  key: string
}

const fold = (word: string) => word.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFD').replace(/\p{M}/gu, '')
const compact = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, '').toUpperCase()
const wordPattern = /[\p{L}\p{N}]+/gu
const wordsOf = (text: string) => (text.match(wordPattern) ?? []).map(fold)

const forms = new Set('gmbh ug ag kg ohg gbr eg ev e k kfm kfr partg partgmbb mbb co haftungsbeschraenkt se kgaa ltd inc srl spa sarl sas bv nv oe eu'.split(' '))
const titles = new Set('dr prof dipl ing med dent jur rer nat pol phil mag herr frau familie eheleute inh'.split(' '))
/** A name of one word that also means something in every second booking text stays readable. */
const everyday = new Set('konto bank kasse steuer lohn gehalt miete zins monat jahr januar februar maerz april mai juni juli august september oktober november dezember euro haben soll summe rechnung gewinn verlust umsatz buchung beleg brief datum betrag post auto haus frau herr und von der die das den dem des fuer mit bei aus'.split(' '))
const business = /(gesellschaft|handel|markt|werke?|bank|kasse|service|bau|praxis|buero|verlag|shop|laden|studio|stadt|gemeinde|amt|versicherung|hotel|gasthof|restaurant|baeckerei|gruppe|center|technik|druck|software|verein|kirche|schule|apotheke|kanzlei|agentur|logistik|transporte?|solutions|energie|holz|moebel)$/

/** All ways a person is written: "Anke Weber", "Weber, Anke", "Weber"; first names count as well, children are called by them. */
function personForms(name: string): string[][] {
  const comma = /^\s*([^,]+),\s*(.+)$/.exec(name)
  const last = wordsOf(comma ? comma[1]! : name).filter((w) => !titles.has(w))
  if (comma) {
    const firsts = comma[2]!.split(/\s+(?:und|u\.|&|\+)\s+/).map((f) => wordsOf(f).filter((w) => !titles.has(w))).filter((f) => f.length > 0)
    return [last, ...firsts.flatMap((f) => [[...f, ...last], [...last, ...f], f])]
  }
  if (last.length < 2) return [last]
  const family = last.at(-1)!
  return [last, [family, ...last.slice(0, -1)], [last[0]!, family], [family], [last[0]!]]
}
const looksLikePerson = (words: string[], name: string) => words.length >= 2 && words.length <= 3 && !/\d/.test(name) && /^\p{Lu}[\p{L}.'-]*(\s+\p{Lu}?[\p{L}.'-]+){1,2}$/u.test(name.trim()) && !words.some((w) => forms.has(w) || business.test(w))
function companyForms(name: string): string[][] {
  // "Café Linde, Inh. Marta Linde" is a business and a person.
  const owner = /^(.*?),?\s+Inh(?:\.|aber(?:in)?:?)\s+(.+)$/i.exec(name)
  if (owner) return [wordsOf(name), ...companyForms(owner[1]!), ...personForms(owner[2]!)]
  const words = wordsOf(name)
  if (looksLikePerson(words, name) || /^\p{Lu}[\p{L}-]+,\s+\p{Lu}/u.test(name)) return personForms(name)
  const core = words.filter((w) => !forms.has(w))
  return core.length > 0 && core.length < words.length ? [words, core] : [words]
}

const dateForms = (iso: string): string[] => {
  const [y = '', m = '', d = ''] = iso.split('-')
  return [iso, `${d}.${m}.${y}`, `${Number(d)}.${Number(m)}.${y}`, `${d}.${m}.${y.slice(2)}`, `${Number(d)}.${Number(m)}.${y.slice(2)}`]
}
const isoOf = (text: string): string => {
  const m = /^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{2,4})$/.exec(text)
  return m ? `${m[3]!.length === 2 ? `19${m[3]}` : m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : text
}

export function createMasker(known: Known[], saved: Replacement[] = []): Masker {
  /** Folded words of a name, joined by spaces. */
  const names = new Map<string, string>()
  /** First word of names, and how many words the names have that begin with it; the longest first. */
  const lengths = new Map<string, number[]>()
  const addName = (words: string[], key: string) => {
    const [first] = words
    const joined = words.join(' ')
    if (!first || names.has(joined) || (words.length === 1 && (first.length < 3 || everyday.has(first) || /^\d+$/.test(first)))) return
    names.set(joined, key)
    const list = lengths.get(first) ?? []
    if (!list.includes(words.length)) lengths.set(first, [...list, words.length].sort((a, b) => b - a))
  }
  const streets = new Map<string, string[][]>()
  const numbers = new Map<string, MaskKind>()
  const births = new Map<string, string>()
  // Full names first: "Weber" then belongs to the first person of this name, whoever it is.
  const allForms = known.flatMap((k) => (k.type === 'person' || k.type === 'company' ? [{ key: `NAME:${wordsOf(k.name).join(' ')}`, forms: k.type === 'person' ? personForms(k.name) : companyForms(k.name) }] : []))
  for (const n of allForms) if (n.forms[0]) addName(n.forms[0], n.key)
  for (const n of allForms) for (const words of n.forms.slice(1)) addName(words, n.key)
  for (const k of known) {
    if (k.type === 'birthDate') for (const form of dateForms(k.date)) births.set(form, k.date)
    else if (k.type === 'street') {
      const words = wordsOf(k.text)
      if (words.length > 1) streets.set(words[0]!, [...(streets.get(words[0]!) ?? []), words])
    } else if ('text' in k && compact(k.text).length >= 6) numbers.set(compact(k.text), k.type === 'taxNumber' ? 'STEUERNUMMER' : k.type === 'taxId' ? 'STEUERID' : k.type === 'svNumber' ? 'SVNUMMER' : 'TELEFON')
  }

  const replacements = [...saved]
  const byText = new Map(saved.map((r) => [`${r.key}|${r.text}`, r]))
  const byToken = new Map(saved.map((r) => [r.token, r]))
  const byKey = new Map<string, Replacement[]>()
  const count = new Map<string, number>()
  const note = (r: Replacement) => {
    byKey.set(r.key, [...(byKey.get(r.key) ?? []), r])
    const [, kind = '', number = '0'] = /^([A-Z]+)_(\d+)/.exec(r.token) ?? []
    count.set(kind, Math.max(count.get(kind) ?? 0, Number(number)))
  }
  saved.forEach(note)
  function tokenFor(kind: MaskKind, key: string, text: string): string {
    // A number is the same number however it is spaced.
    const known = kind === 'NAME' || kind === 'STRASSE' ? byText.get(`${key}|${text}`) : byKey.get(key)?.[0]
    if (known) return known.token
    const spellings = byKey.get(key) ?? []
    const token = spellings.length > 0 && spellings.length < 26 ? `${spellings[0]!.token}${String.fromCharCode(65 + spellings.length)}` : `${kind}_${(count.get(kind) ?? 0) + 1}`
    const r = { token, text, key }
    replacements.push(r)
    byText.set(`${key}|${text}`, r)
    byToken.set(token, r)
    note(r)
    return token
  }

  function spans(text: string): Span[] {
    const out: Span[] = []
    const add = (start: number, length: number, kind: MaskKind, key: string) => out.push({ start, end: start + length, kind, key: `${kind}:${key}` })
    for (const m of text.matchAll(/(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) add(m.index, m[0].length, 'EMAIL', m[0].toLowerCase())
    // The end of an IBAN is where its check digits agree; what looks like a German one goes in any case.
    for (const m of text.matchAll(/(?<![\p{L}\p{N}])[A-Z]{2}\d{2}(?:[ \u00a0]?[A-Z0-9]){11,30}/gu)) {
      for (let end = m[0].length; end >= 15; end--) {
        const part = m[0].slice(0, end)
        if (part.endsWith(' ') || (!isIban(part) && !/^DE\d{20}$/.test(compact(part)))) continue
        add(m.index, end, 'IBAN', compact(part))
        break
      }
    }
    for (const m of text.matchAll(/(?<![\p{L}\p{N}])(?:DE[ \u00a0]?\d{3}[ \u00a0]?\d{3}[ \u00a0]?\d{3}|[A-Z]{2}[ \u00a0]?[A-Z0-9]{8,12})(?![\p{L}\p{N}])/gu)) if (/^DE\d{9}$/.test(compact(m[0])) || isVatId(m[0])) add(m.index, m[0].length, 'USTID', compact(m[0]))
    for (const m of text.matchAll(/(?<!\d)\d{2}[ ]?\d{6}[ ]?[A-Z][ ]?\d{3}(?!\d)/g)) add(m.index, m[0].length, 'SVNUMMER', compact(m[0]))
    for (const m of text.matchAll(/(?<![\d/])(?:\d{2,3}\/\d{3,4}\/\d{4,5}|\d{5}\/\d{5}|\d{13})(?![\d/])/g)) add(m.index, m[0].length, 'STEUERNUMMER', compact(m[0]))
    for (const m of text.matchAll(/(?<!\d)\d{2}[ ]?\d{3}[ ]?\d{3}[ ]?\d{3}(?!\d)/g)) if (isTaxId(compact(m[0]))) add(m.index, m[0].length, 'STEUERID', compact(m[0]))
    for (const m of text.matchAll(/(?:St(?:euer)?-?\.?\s?N(?:r|ummer)\b\.?|Steuernummer|Steuer-?ID(?:entifikationsnummer)?|Identifikationsnummer|IdNr\.?|Tel(?:efon|\.)?|Mobil|Handy|Fax)[ :]*(\+?\d[\d /().-]{5,22}\d)/gi)) {
      const at = m.index + m[0].length - m[1]!.length
      const kind = /^(tel|mobil|handy|fax)/i.test(m[0]) ? 'TELEFON' : /id/i.test(m[0].slice(0, -m[1]!.length)) ? 'STEUERID' : 'STEUERNUMMER'
      add(at, m[1]!.length, kind, compact(m[1]!))
    }
    if (numbers.size > 0)
      for (const m of text.matchAll(/(?<![\p{L}\p{N}])\+?\d[\d /().-]{4,24}[\dA-Z](?:[ ]?\d{3})?(?!\d)/gu)) {
        const kind = numbers.get(compact(m[0]))
        if (kind) add(m.index, m[0].length, kind, compact(m[0]))
      }
    for (const m of text.matchAll(/(?<!\d)(?:\d{4}-\d\d-\d\d|\d{1,2}\.\d{1,2}\.(?:\d{4}|\d{2}))(?!\d)/g)) if (births.has(m[0])) add(m.index, m[0].length, 'GEBURTSTAG', births.get(m[0])!)
    for (const m of text.matchAll(/(?:geb(?:\.|oren(?:\s+am)?)|Geburts(?:datum|tag))[ :]*(\d{1,2}\.\s?\d{1,2}\.\s?\d{2,4}|\d{4}-\d\d-\d\d)/gi)) add(m.index + m[0].length - m[1]!.length, m[1]!.length, 'GEBURTSTAG', isoOf(m[1]!))

    const words = [...text.matchAll(wordPattern)].map((m) => ({ text: m[0], start: m.index, end: m.index + m[0].length, folded: fold(m[0]) }))
    /** The next words as one name, as long as only a space, a comma or the like stands between them. */
    const joined = (i: number, count: number): string | null => {
      let all = words[i]!.folded
      for (let n = 1; n < count; n++) {
        const [before, word] = [words[i + n - 1]!, words[i + n]]
        if (!word || word.start - before.end > 4 || /\n\s*\n/.test(text.slice(before.end, word.start))) return null
        all += ` ${word.folded}`
      }
      return all
    }
    for (let i = 0; i < words.length; i++) {
      const word = words[i]!
      const street = streets.get(word.folded)?.find((s) => joined(i, s.length) === s.join(' '))
      if (street) add(word.start, words[i + street.length - 1]!.end - word.start, 'STRASSE', street.join(' '))
      const capital = /^\p{Lu}/u.test(word.text)
      const hit = lengths.get(word.folded)?.find((count) => (count > 1 || capital) && names.has(joined(i, count) ?? ''))
      if (hit) {
        const last = words[i + hit - 1]!
        // The dot of "e.K." belongs to the name.
        const end = hit > 1 && last.folded.length === 1 && text[last.end] === '.' ? last.end + 1 : last.end
        out.push({ start: word.start, end, kind: 'NAME', key: names.get(joined(i, hit)!)! })
        i += hit - 1
      } else if (capital && word.folded.length > 4 && word.folded.endsWith('s')) {
        // "Brandts Rechnung"
        const bare = names.get(word.folded.slice(0, -1))
        if (bare) out.push({ start: word.start, end: word.end - 1, kind: 'NAME', key: bare })
      }
    }
    return out.sort((a, b) => a.start - b.start || b.end - a.end)
  }

  const tokenPattern = new RegExp(`(?<![A-Z0-9_])(?:${kinds.join('|')})_\\d+[A-Z]?(?![A-Z0-9_])`, 'g')
  const masker: Masker = {
    replacements,
    hide(text) {
      let out = ''
      let at = 0
      for (const s of spans(text)) {
        if (s.start < at) continue
        out += text.slice(at, s.start) + tokenFor(s.kind, s.key, text.slice(s.start, s.end))
        at = s.end
      }
      return out + text.slice(at)
    },
    show: (text) => text.replace(tokenPattern, (token) => byToken.get(token)?.text ?? token),
    showIn<T>(value: T): T {
      if (typeof value === 'string') return masker.show(value) as T
      if (Array.isArray(value)) return value.map((v) => masker.showIn(v)) as T
      return value && typeof value === 'object' ? (Object.fromEntries(Object.entries(value).map(([k, v]) => [k, masker.showIn(v)])) as T) : value
    },
  }
  return masker
}
