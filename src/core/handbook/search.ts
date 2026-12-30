import { plain } from './markdown.ts'
import type { Audience, Chapter } from './parse.ts'

export interface Hit {
  chapter: string
  chapterTitle: string
  anchor: string
  title: string
  /** The sentence or step that fits best. */
  snippet: string
  text: string
  score: number
}

const stop = new Set('aber alle als also am an auch auf aus bei beim bin bis da das dass dem den denn der des die diese dieser dieses doch dort du durch ein eine einem einen einer eines er es fuer gibt habe haben hat hier ich ihr ihre im in ins ist ja kann kein keine koennen man mehr mein meine mich mir mit muss nach nicht noch nur ob oder ohne sein sich sie sind so soll ueber um und uns unter vom von vor wann warum was welche welcher welches wenn wer werden wie wieder wir wird wo wohin zu zum zur'.split(' '))
/** What people type, and what the handbook says instead. Words of one entry belong together; "|" separates choices. */
const synonyms: Record<string, string> = {
  ustva: 'voranmeldung', ust: 'umsatzsteuer', vst: 'vorsteuer', mwst: 'umsatzsteuer', mehrwertsteuer: 'umsatzsteuer', zm: 'zusammenfassende meldung', dauerfrist: 'dauerfristverlaengerung', op: 'offene posten|ausgleichen', opos: 'offene posten|ausgleichen', afa: 'abschreibung', gwg: 'anlagen erfassen', susa: 'summen salden',
  korrigieren: 'berichtigen|stornieren', aendern: 'berichtigen', falsch: 'berichtigen', storno: 'stornieren', stornieren: 'berichtigen', loeschen: 'zuruecknehmen|berichtigen|beenden', rueckgaengig: 'zuruecknehmen|berichtigen', backup: 'sicherung', wiederherstellen: 'zurueckspielen', update: 'aktualisieren', oeffnen: 'wieder oeffnen', geschlossen: 'abschliessen', geschlossenes: 'abschliessen', wechseln: 'uebernehmen', exportieren: 'uebergeben|ausgeben', export: 'uebergeben|ausgeben', importieren: 'einlesen', import: 'einlesen', datev: 'datenaustausch', drucken: 'ausgeben|pdf',
  kontoauszug: 'kontoauszuege|umsaetze', debitor: 'kunden', kreditor: 'lieferanten', eb: 'salden vortragen', eroeffnung: 'salden vortragen', saldenvortrag: 'salden vortragen', ebilanz: 'e-bilanz', sepa: 'zahlungen|lastschriften', dta: 'zahlungen', sammelueberweisung: 'zahlungen|bezahlen', ueberweisung: 'bezahlen|zahlungen', splitbuchung: 'betrag aufteilen', splitten: 'aufteilen',
  login: 'anmelden', kennwort: 'passwort', '2fa': 'zweiten faktor', user: 'zugang', benutzer: 'zugang', einladen: 'zugang anlegen', geaendert: 'protokoll', vergessen: 'erneuern',
  schreiben: 'erstellen', mahnung: 'mahnungen erstellen', fibu: 'buchen', lohnzettel: 'lohnabrechnung', gehaltsabrechnung: 'lohnabrechnung', gehalt: 'lohn', krank: 'krankheit', krankmeldung: 'krankheit|krank melden', ferien: 'urlaub', gdpdu: 'betriebspruefung', gobd: 'verfahrensdokumentation', bilanz: 'jahresabschluss', guv: 'gewinn verlust', eur: 'einnahmenueberschuss', erechnung: 'e-rechnung', zugferd: 'e-rechnung', xrechnung: 'e-rechnung', honorarrechnung: 'honorare abrechnen', honorar: 'honorare', stundenzettel: 'zeiten erfassen',
  ki: 'assistent', chatgpt: 'assistent', claude: 'assistent', copilot: 'assistent',
}

const simple = (text: string) => text.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
/** Rough German stem: "Buchungen" and "Buchung", "bucht" and "buchen" meet. */
const stem = (word: string) => (word.length > 4 ? word.replace(/(?:ungen|ung)$/, 'ung').replace(/(?:ern|en|em|er|es|st|e|n|s|t)$/, '') : word)
const choicesOf = new Map(Object.entries(synonyms).map(([word, choices]) => [stem(word), choices.split('|')]))
export const tokens = (text: string): string[] => simple(text).replace(/\be-(?=[a-z])/g, 'e').split(/[^a-z0-9§]+/).filter((w) => w.length > 1 && !stop.has(w)).map(stem)

/** Every typed word with its choices: the word itself first, then what the handbook calls it. */
function meant(query: string): string[][][] {
  const words = [...new Set(simple(query).replace(/\be-(?=[a-z])/g, 'e').split(/[^a-z0-9§]+/))]
  return words.map((w) => [w, ...(choicesOf.get(stem(w)) ?? [])].map(tokens).filter((phrase) => phrase.length > 0)).filter((phrases) => phrases.length > 0)
}

interface Entry {
  chapter: Chapter
  section: Chapter['sections'][number]
  words: Map<string, number>
  title: Set<string>
  length: number
}
const add = (words: Map<string, number>, text: string, weight: number) => {
  for (const t of tokens(text)) words.set(t, (words.get(t) ?? 0) + weight)
}

export function buildIndex(chapters: Chapter[], pageWords: (path: string) => string = () => ''): (query: string, audience?: Audience, limit?: number) => Hit[] {
  const entries: Entry[] = chapters.flatMap((chapter) =>
    chapter.sections.filter((s) => s.text).map((section) => {
      const words = new Map<string, number>()
      add(words, plain(section.text), 1)
      add(words, section.title, 5)
      add(words, chapter.title, section.anchor ? 2 : 4)
      for (const p of chapter.pages) if (p.anchor === section.anchor) add(words, pageWords(p.path), 2)
      return { chapter, section, words, title: new Set(tokens(section.title)), length: [...words.values()].reduce((a, n) => a + n, 0) }
    }),
  )
  const usual = entries.reduce((a, e) => a + e.length, 0) / Math.max(1, entries.length)
  const spread = new Map<string, number>()
  for (const e of entries) for (const word of e.words.keys()) spread.set(word, (spread.get(word) ?? 0) + 1)
  const rare = (word: string) => Math.log(1 + entries.length / (spread.get(word) ?? 1))

  // Compounds: "Voranmeldung" is meant by "Umsatzsteuervoranmeldung", and the other way round.
  const close = (q: string) => [...spread.keys()].flatMap((word): [string, number][] => (word === q ? [[word, 1]] : q.length >= 4 && word.startsWith(q) ? [[word, 0.6]] : q.length >= 5 && word.includes(q) ? [[word, 0.45]] : word.length >= 6 && q.includes(word) ? [[word, 0.45]] : []))

  return (query, audience = 'staff', limit = 8) => {
    const choices = meant(query)
    if (choices.length === 0) return []
    const near = new Map(choices.flat(2).map((q) => [q, close(q)]))
    const scored = entries.map((e) => {
      const strength = (q: string) => Math.max(0, ...near.get(q)!.map(([word, weight]) => {
        const count = e.words.get(word) ?? 0
        return count ? weight * rare(word) * (count / (count + 1 + (0.8 * e.length) / usual)) * (e.title.has(word) ? 1.5 : 1) : 0
      }))
      // What was typed counts in full, a synonym a little less; the best choice stands for the word.
      const parts = choices.map((phrases) => Math.max(...phrases.map((phrase, n) => ((n ? 0.85 : 1) * phrase.reduce((a, q) => a + strength(q), 0)) / phrase.length)))
      const met = parts.filter((p) => p > 0).length
      const home = e.chapter.audience === audience ? 1.15 : e.chapter.audience === 'staff' ? 1 : 0.5
      return { e, score: parts.reduce((a, b) => a + b, 0) * (met / choices.length) * home }
    })
    const best = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score)
    const floor = (best[0]?.score ?? 0) * 0.25
    return best.filter((s) => s.score >= floor).slice(0, limit).map(({ e, score }) => ({ chapter: e.chapter.key, chapterTitle: e.chapter.title, anchor: e.section.anchor, title: e.section.title, snippet: snippet(e.section.text, [...near.keys()]), text: e.section.text, score }))
  }
}

function snippet(text: string, asked: string[]): string {
  const parts = plain(text).split(/\n+/).map((l) => l.replace(/^\s*(?:#{1,6}|[-*•]|\d+[.)]|\|)\s*/, '').trim()).filter((l) => l.length > 20)
  const fit = (line: string) => {
    const words = tokens(line)
    return asked.filter((q) => words.some((w) => w === q || (q.length >= 4 && w.includes(q)))).length
  }
  const best = parts.reduce<{ line: string; n: number }>((top, line) => (fit(line) > top.n ? { line, n: fit(line) } : top), { line: parts[0] ?? '', n: 0 }).line
  return best.length > 240 ? `${best.slice(0, 237).replace(/\s+\S*$/, '')} …` : best
}
