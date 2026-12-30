import { addDays, formatDate, isDate, type IsoDate, today } from '../../../core/dates.ts'
import { type HearingKind, hearingKinds } from '../../../core/legal/labels.ts'
import { computePeriod, periodRule, periodRules } from '../../../core/legal/periods.ts'
import type { State } from '../../../core/tax/est.ts'
import { findDates } from '../documents/read/dates.ts'

/** A period found in a paper. It becomes one only when a person takes it over. */
export interface Proposal {
  documentId: number
  documentName: string
  /** The words in the paper it rests on. */
  quote: string
  title: string
  type: 'date' | 'rule' | 'span' | 'hearing'
  /** Last day; null as long as nobody knows when the period began. */
  due: IsoDate | null
  /** Statutory period (core/legal/periods.ts) and the day of the event. */
  rule: string | null
  event: IsoDate | null
  /** "innerhalb von zwei Wochen" without a day. */
  span: { count: number; unit: 'day' | 'week' | 'month' } | null
  /** "2027-02-10T10:30" */
  at: string | null
  kind: HearingKind | null
  /** What a person has to look at first. */
  doubt: string | null
}
export interface Paper {
  id: number
  name: string
  text: string
}

const squeeze = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const numbers: Record<string, number> = { ein: 1, eine: 1, einem: 1, einer: 1, eines: 1, zwei: 2, zweier: 2, drei: 3, dreier: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, zehn: 10, vierzehn: 14 }
const unitOf = (word: string) => (/^tag/i.test(word) ? 'day' : /^woche/i.test(word) ? 'week' : 'month') as 'day' | 'week' | 'month'

/** Heads and addresses have no full stop: a line much shorter than the others ends there, unless a small word is left hanging ("bis zum"). */
function paragraphs(text: string): string[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim())
  const full = Math.max(0, ...lines.map((l) => l.length))
  const out = ['']
  for (const [n, line] of lines.entries()) {
    const before = lines[n - 1] ?? ''
    if (!line || (before.length < full * 0.6 && !/(?:^|\s)\p{Ll}{1,5}$|[,-]$/u.test(before) && /^\p{Lu}/u.test(line))) out.push(line)
    else out[out.length - 1] += ` ${line}`
  }
  return out
}
/** Sentences of a letter; "am 3. Januar" and "Abs. 2" do not end one, "Saal 104." does. */
const sentences = (text: string) => paragraphs(text).flatMap((p) => p.replace(/\s+/g, ' ').split(/(?<=(?:\p{L}{3}|\d{3})[.!?])\s+(?=\p{Lu})/u)).map((s) => s.trim()).filter(Boolean)
const until = /\b(bis (?:zum |spätestens |einschließlich |längstens |zu dem )*|spätestens (?:am |bis |zum )*|frist\p{L}* (?:\p{L}+ ){0,4}(?:am|bis|zum|auf den) |endet (?:mit ablauf des |am ))$/iu
const hearing = /\b(termin|verhandlung|güteverhandlung|erörterung|ortstermin|beweisaufnahme|verkündung)/i
const clock = /(\d{1,2})[:.](\d{2})\s*uhr|(\d{1,2})\s*uhr/i
const kindOf = (text: string): HearingKind => (/güte/i.test(text) ? 'settlement' : /beweis|zeuge/i.test(text) ? 'evidence' : /verkünd/i.test(text) ? 'verdict' : /ortstermin/i.test(text) ? 'site' : 'hearing')

/** What plain rules find: days behind "bis zum", hearings with a time, spans such as "binnen zwei Wochen". Needs no model. */
export function findPeriods(papers: Paper[], now = today()): Proposal[] {
  const out: Proposal[] = []
  const recent = addDays(now, -30)
  for (const paper of papers) {
    const base = { documentId: paper.id, documentName: paper.name, rule: null, event: null, span: null, at: null, kind: null, due: null, doubt: null }
    for (const sentence of sentences(paper.text)) {
      const quote = sentence.length > 320 ? `${sentence.slice(0, 317)} …` : sentence
      for (const found of findDates(sentence)) {
        if (found.date < recent) continue
        const before = sentence.slice(0, found.index)
        const time = clock.exec(sentence.slice(found.end, found.end + 40))
        if (time && hearing.test(sentence)) {
          const kind = kindOf(sentence)
          out.push({ ...base, quote, title: hearingKinds[kind], type: 'hearing', kind, at: `${found.date}T${(time[1] ?? time[3])!.padStart(2, '0')}:${time[2] ?? '00'}` })
        } else if (until.test(before)) out.push({ ...base, quote, title: 'Frist aus dem Schreiben', type: 'date', due: found.date })
      }
      const span = /\b(?:binnen|innerhalb|frist von)\s+(?:von |einer frist von )?(\d{1,2}|\p{L}+)\s+(tag\p{L}*|woche\p{L}*|monat\p{L}*)/iu.exec(sentence)
      const count = span ? Number(span[1]) || numbers[span[1]!.toLowerCase()] : undefined
      if (span && count) out.push({ ...base, quote, title: `Frist: ${span[0].replace(/^frist von /i, '')}`, type: 'span', span: { count, unit: unitOf(span[2]!) }, doubt: 'Der Beginn steht nicht sicher fest. Bitte den Tag der Zustellung eintragen.' })
    }
  }
  return unique(out)
}
const unique = (list: Proposal[]) => list.filter((p, i) => list.findIndex((o) => o.type === p.type && (p.due ?? p.at) === (o.due ?? o.at) && o.rule === p.rule && (p.type !== 'span' || (o.span?.count === p.span?.count && o.span?.unit === p.span?.unit && o.documentId === p.documentId))) === i)

const text = (description: string) => ({ type: 'string', description })
const shape = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
export const proposalSchema = shape({
  fristen: { type: 'array', items: shape({
    dokument: { type: 'integer', description: 'Nummer des Dokuments' }, zitat: text('die Stelle, wörtlich und zusammenhängend, höchstens zwei Sätze'), titel: text('was zu tun ist, in wenigen Wörtern'),
    art: { type: 'string', enum: ['datum', 'gesetz', 'termin'], description: 'datum: Tag steht im Text. gesetz: gesetzliche Frist, die mit einem Ereignis beginnt. termin: Verhandlung mit Uhrzeit.' },
    tag: text('JJJJ-MM-TT: bei datum der letzte Tag, bei termin der Tag, bei gesetz der Tag des Ereignisses (Zustellung); leer, wenn er nicht im Text steht'), uhrzeit: text('HH:MM bei termin, sonst leer'),
    regel: { type: 'string', enum: ['', ...periodRules.map((p) => p.key)], description: `nur bei gesetz: ${periodRules.map((p) => `${p.key} = ${p.label} (${p.law})`).join('; ')}` },
    terminart: { type: 'string', enum: ['', ...Object.keys(hearingKinds)] },
  }) },
})
interface Found {
  dokument: number
  zitat: string
  titel: string
  art: 'datum' | 'gesetz' | 'termin'
  tag: string
  uhrzeit: string
  regel: string
  terminart: string
}

/** What the model found counts only as far as the paper bears it out. Statutory periods are calculated here, never by the model. */
export function checkFound(answer: string, papers: Paper[], state: State): { proposals: Proposal[]; dropped: number } {
  const list = ((JSON.parse(answer) as { fristen?: Found[] }).fristen ?? [])
  const out: Proposal[] = []
  for (const f of list) {
    const paper = papers.find((p) => p.id === f.dokument)
    const quote = f.zitat.trim()
    if (!paper || squeeze(quote).length < 8 || !squeeze(paper.text).includes(squeeze(quote))) continue
    const day = isDate(f.tag) ? f.tag : null
    const written = day !== null && findDates(paper.text).some((d) => d.date === day)
    const base = { documentId: paper.id, documentName: paper.name, quote, title: f.titel.trim().slice(0, 120) || 'Frist', rule: null, event: null, span: null, at: null, kind: null, due: null }
    if (f.art === 'gesetz') {
      const rule = periodRule(f.regel)
      if (!rule) continue
      out.push({ ...base, title: rule.label, type: 'rule', rule: rule.key, event: written ? day : null, due: written ? computePeriod(rule, day, state).due : null, doubt: written ? `Gerechnet ab ${formatDate(day)} nach ${rule.law}. Stimmt der Tag mit dem Zustellnachweis überein?` : `${rule.start}: Der Tag steht nicht im Schreiben. Bitte eintragen.` })
    } else if (f.art === 'termin') {
      if (!written || !/^([01]\d|2[0-3]):[0-5]\d$/.test(f.uhrzeit)) continue
      out.push({ ...base, type: 'hearing', at: `${day}T${f.uhrzeit}`, kind: f.terminart in hearingKinds ? (f.terminart as HearingKind) : 'hearing', doubt: null })
    } else if (written) out.push({ ...base, type: 'date', due: day, doubt: null })
  }
  const proposals = unique(out)
  return { proposals, dropped: list.length - out.length }
}
