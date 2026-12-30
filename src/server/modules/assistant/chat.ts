import type { Replacement } from '../../../core/assistant/mask.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type ClientCtx } from '../../module.ts'
import { about, converse, fingerprint, ground, now } from './converse.ts'
import { tidyLinks } from './handbook.ts'
import { loadedBooks, loadedLaws } from './law.ts'
import { maskerFor } from './mask.ts'
import type { Turn } from './provider.ts'
import { accessFor } from './settings.ts'
import { documentText, mayReadLaw, type Source } from './tools.ts'

export interface Chat {
  id: number
  clientId: number
  userId: number
  title: string
  createdAt: string
  updatedAt: string
  /** Set when an own assistant began this talk; its sources stay in force for the questions after it. */
  recipeId: number | null
  sources: string | null
  /** Names and numbers behind the placeholders of this talk. */
  replacements: string
}
interface MessageRow {
  id: number
  chatId: number
  question: string
  /** The full instruction, when the question only shows the name of an assistant. */
  prompt: string | null
  documentId: number | null
  answer: string | null
  steps: string
  turns: string | null
  model: string | null
  error: string | null
  at: string
}
export interface MessageView extends Pick<MessageRow, 'id' | 'question' | 'documentId' | 'answer' | 'error' | 'at'> {
  steps: string[]
}

/** Talks are private: only the person who asked sees them. */
export function getChat(c: ClientCtx, id: number): Chat {
  const chat = c.db.one<Chat>('SELECT * FROM assistantChats WHERE id = ? AND clientId = ? AND userId = ?', [id, c.clientId, c.user.id])
  if (!chat) throw new AppError('Dieses Gespräch gibt es nicht.', undefined, 404)
  return chat
}
export const messagesOf = (db: Db, chatId: number): MessageView[] =>
  db.all<MessageRow>('SELECT * FROM assistantMessages WHERE chatId = ? ORDER BY id', [chatId]).map(({ id, question, documentId, answer, steps, error, at }) => ({ id, question, documentId, answer, error, at, steps: json<string[]>(steps, []) }))

const lawRule = (c: ClientCtx) => `
- Gesetze, Erlasse und Urteile: Geladen sind ${loadedLaws(c.db).join(', ') || 'keine Gesetze, nur Entscheidungen'}. Lies jede Vorschrift nach, bevor du sie nennst, und verlinke sie wie im Ergebnis, zum Beispiel [§ 17 Abs. 2 UStG](gesetz:ustg_1980/17) oder [BFH, V R 7/24](urteil:12). Geht es um ein früheres Jahr, lies die Fassung dieses Jahres (Stichtag 31.12. des Jahres) und nenne sie; sagt das Ergebnis, dass es keine gibt, sage auch das. Erlasse und BMF-Schreiben binden die Finanzverwaltung, nicht die Gerichte. Was du nicht nachlesen konntest, nennst du ohne Link und sagst dazu, dass es aus dem Gedächtnis kommt.
- Kanzleikommentar: Anmerkungen von Kollegen sind die eigene Meinung dieser Kanzlei. Nenne sie auch so, mit Namen und Datum, zum Beispiel „Nach dem [Kanzleikommentar zu § 15 UStG](kommentar:3) (Lena Vogt, 02.03.2026) …“, und stelle sie nie als Gesetz oder Rechtsprechung dar. Widerspricht sie dem Gesetz oder einem neueren Urteil, sage das.${books(c)}`
const books = (c: ClientCtx) => {
  const list = loadedBooks(c)
  return list.length ? `\n- Verlagswerke, die du lesen darfst: ${list.join('; ')}. Lies nur die Stellen, die du für die Antwort brauchst, gib sie in eigenen Worten wieder und nenne die Fundstelle als Link, zum Beispiel [Muster, UStG, 3. Aufl., § 15, Rz. 12](werk:812).` : ''
}
const system = (c: ClientCtx, sources?: readonly Source[]) => `Du beantwortest Fragen zur Buchführung eines Mandanten, in einem Programm für Steuerkanzleien. ${c.user.kind === 'staff' ? 'Es fragt jemand aus der Kanzlei, fachlich sicher.' : 'Es fragt der Mandant selbst, kein Buchhalter: einfache Worte, Fachbegriffe kurz erklären. Steuerliche Entscheidungen bespricht er mit seiner Kanzlei.'}

${about(c)}

${ground}
- Die Antwort zuerst, dann nur, was sie belegt. Deutsch, „Sie“, kurz, ohne Einleitung und ohne Angebot am Ende. Beträge wie 1.234,56 €.
- Verweise auf das, was du nennst, als Link: [Konto 4930](konto:4930), [Buchung vom 12.03.](buchung:812), [Rechnung RE-17](beleg:45). Die Nummern stehen in den Ergebnissen der Werkzeuge. Links aus dem Handbuch genau so übernehmen, wie sie dort stehen. Andere Links gibt es nicht.${(!sources || sources.includes('law')) && mayReadLaw(c) ? lawRule(c) : ''}
- Listen und kleine Tabellen in Markdown, wenn sie helfen. Keine Überschriften, keine Bilder.`

const perDay = 40
const tooLong = 600_000

function history(db: Db, chatId: number, key: string): Turn[] {
  const rows = db.all<MessageRow>('SELECT * FROM assistantMessages WHERE chatId = ? AND answer IS NOT NULL ORDER BY id', [chatId])
  const whole = rows.every((r) => r.model === key && r.turns) && rows.reduce((n, r) => n + (r.turns?.length ?? 0), 0) < tooLong
  return whole ? rows.flatMap((r) => json<Turn[]>(r.turns, [])) : rows.slice(-30).flatMap((r): Turn[] => [{ role: 'user', text: r.prompt ?? r.question }, { role: 'assistant', text: r.answer! }])
}

export interface Question {
  chatId?: number
  question: string
  /** Goes to the model instead of the question. */
  prompt?: string
  recipeId?: number
  sources?: Source[]
  documentId?: number
  /** Month in view, as a hint. */
  period?: string
}
/** Asks, looks up, answers and stores all of it. */
export async function askQuestion(c: ClientCtx, q: Question, signal?: AbortSignal, onStep?: (text: string) => void): Promise<{ chatId: number; messageId: number }> {
  const access = accessFor(c.db, c.client, 'chat', c.user.kind)
  if (c.user.kind !== 'staff' && (c.db.value<number>("SELECT COUNT(*) FROM assistantMessages m JOIN assistantChats t ON t.id = m.chatId WHERE t.userId = ? AND m.at > ?", [c.user.id, new Date(Date.now() - 86_400_000).toISOString()]) ?? 0) >= perDay) throw new AppError(`Mehr als ${perDay} Fragen am Tag sind nicht vorgesehen. Bitte wenden Sie sich an Ihre Kanzlei.`)
  const chat = q.chatId ? getChat(c, q.chatId) : null
  const sources = chat ? json<Source[] | null>(chat.sources, null) ?? undefined : q.sources
  const instructions = system(c, sources)
  const key = fingerprint(c, access, instructions, sources)
  const document = q.documentId ? documentText(c, q.documentId) : ''
  const before = chat ? history(c.db, chat.id, key) : []
  const masker = access.mask ? maskerFor(c.db, c.clientId, json<Replacement[]>(chat?.replacements, [])) : undefined
  const at = new Date().toISOString()
  const { chatId, messageId } = c.db.tx(() => {
    const id = chat?.id ?? c.db.insert('assistantChats', { clientId: c.clientId, userId: c.user.id, title: q.question.replace(/\s+/g, ' ').slice(0, 80), recipeId: q.recipeId, sources: q.sources && JSON.stringify(q.sources), createdAt: at, updatedAt: at })
    c.db.update('assistantChats', id, { updatedAt: at })
    return { chatId: id, messageId: c.db.insert('assistantMessages', { chatId: id, question: q.question, prompt: q.prompt, documentId: q.documentId, at }) }
  })
  try {
    const question = [now(), q.period && `Im Programm ist gerade ${q.period} gewählt.`, document && `\nZur Frage gehört dieses Dokument:\n${document}`, `\n${q.prompt ?? q.question}`].filter(Boolean).join('\n')
    const done = await converse(c, access, { system: instructions, before, question, sources, masker, signal, onStep, why: { purpose: q.recipeId ? 'recipe' : 'chat', clientId: c.clientId, userId: c.user.id, documentId: q.documentId } })
    c.db.update('assistantMessages', messageId, { answer: tidyLinks(c.db, done.text), steps: JSON.stringify(done.steps), turns: JSON.stringify(done.turns), model: key })
    if (masker) c.db.update('assistantChats', chatId, { replacements: JSON.stringify(masker.replacements) })
  } catch (error) {
    if (!(error instanceof AppError)) console.error('assistant.chat', error)
    c.db.update('assistantMessages', messageId, { error: error instanceof AppError ? error.message : 'Da ist etwas schiefgegangen.' })
  }
  return { chatId, messageId }
}
