import { entityOf, fits, phrase } from '../../../core/closing/entity.ts'
import { fieldLabel } from '../../../core/closing/fieldLabels.ts'
import { decisiveFlags, fillText, flagsIn, inWords, type NoteBlock, noteFlags, noteSections, notesChapters, type Part, pickBlocks } from '../../../core/closing/notes.ts'
import type { TableKey } from '../../../core/closing/noteTables.ts'
import { reportBlocks, reportChapters } from '../../../core/closing/reportText.ts'
import { holds } from '../../../core/closing/conditions.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { previousYear } from '../reports/data.ts'
import type { HgbStatement } from '../reports/service.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { factsOf } from './facts.ts'
import type { SizeView } from './size.ts'
import { entityAt } from './publicity.ts'
import { noteValues, type NoteValues } from './values.ts'

export interface NoteItem {
  /** Block of the library, or "own:12". */
  id: string
  section: string
  title: string
  law: string | null
  /** With placeholders, as edited. */
  text: string
  parts: Part[]
  missing: string[]
  source: 'library' | 'edited' | 'own'
  included: boolean
  /** Proposed by the conditions; false for a block somebody added by hand. */
  proposed: boolean
  hint: string | null
}
interface NoteRow {
  id: number
  block: string | null
  section: string
  title: string
  text: string | null
  position: number
  included: number | null
}
export interface NoteDocument {
  sections: { id: string; title: string; items: NoteItem[] }[]
  questions: string[]
  flags: Record<string, boolean>
  values: NoteValues
  missing: string[]
}
export type NoteKind = 'anhang' | 'anlage' | 'bericht' | 'lage' | 'erklaerung' | 'bescheinigung' | 'unterBilanz'

const chaptersOf: Record<NoteKind, string[]> = { anhang: notesChapters, anlage: ['anlage_bilanz', 'methoden'], bericht: ['auftrag'], lage: ['lage'], erklaerung: ['vollstaendigkeitserklaerung'], bescheinigung: ['bescheinigung'], unterBilanz: ['unter_der_bilanz'] }
const titleOf = (section: string) => noteSections[section] ?? reportChapters[section] ?? section
export const noteKinds = Object.keys(chaptersOf) as NoteKind[]

/** Without a previous year in the books there is nothing to compare with. */
const withoutPrevious = (text: string) => text.replace(' wie im Vorjahr', '').replace(/ \(Vorjahr \{\{\w+\}\} EUR\)/g, '').replace(/ nach \{\{\w+_vj\}\} EUR im Vorjahr/g, '')

const rowsOf = (db: Db, fy: FiscalYear) => db.all<NoteRow>('SELECT * FROM closingNotes WHERE fiscalYearId = ? AND clientId = ? ORDER BY position, id', [fy.id, fy.clientId])

/** Notes, report text or declaration of a year: library blocks that apply, edits and own blocks of the firm. */
export function noteDocument(db: Db, client: Client, fy: FiscalYear, s: HgbStatement, size: SizeView | null, kind: NoteKind, extraFlags: Record<string, boolean> = {}): NoteDocument {
  const sections = chaptersOf[kind]
  const values = noteValues(db, client, fy, s, size)
  // The firm signs the certificate at its own place.
  const place = kind === 'bescheinigung' && !values.own.ort && getSetting<FirmProfile>(db, 'firm', { name: '' }).city
  if (place) values.all.ort = place
  const entity = entityAt(db, client, fy)
  // § 5 PublG knows no relief for smaller ones.
  const as = size?.size ?? (entity.publicity ? 'gross' : 'klein')
  const { facts, flags } = factsOf(db, client, fy, s, as, values.all, entity)
  Object.assign(flags, extraFlags)
  const own = rowsOf(db, fy)
  const first = !previousYear(db, fy)
  const library: NoteBlock[] = kind === 'bericht' || kind === 'lage' ? reportBlocks.filter((b) => sections.includes(b.section) && fits(entity, b.legalForms) && holds(b.condition, facts)).map((b) => inWords(entity, b)) : []
  const picked = library.length ? { blocks: library, questions: [] } : pickBlocks(sections, as, entity, facts)
  const item = (b: Pick<NoteBlock, 'id' | 'section' | 'title' | 'law' | 'text' | 'note'>, row: NoteRow | undefined, proposed: boolean): NoteItem => {
    const text = row?.text ?? (first ? withoutPrevious(b.text) : b.text)
    return { id: b.id, section: b.section, title: row?.title || b.title, law: b.law ?? null, text, ...fillText(text, values.all, (name) => fieldLabel(name, entity)), source: row?.block === null ? 'own' : row?.text ? 'edited' : 'library', included: row?.included === null || row?.included === undefined ? true : Boolean(row.included), proposed, hint: b.note ?? null }
  }
  // A sentence that denies something waits for the answer.
  const waitsFor = (b: NoteBlock) => flagsIn(b.condition).filter((f) => decisiveFlags.includes(f) && flags[f] === undefined)
  const waiting = [...new Set(picked.blocks.flatMap(waitsFor))]
  const result = sections.map((section) => {
    const blocks = picked.blocks.filter((b) => b.section === section && waitsFor(b).length === 0).map((b) => item(b, own.find((r) => r.block === b.id), true))
    const added = own.filter((r) => r.block === null && r.section === section).map((r) => item({ id: `own:${r.id}`, section, title: r.title, text: r.text ?? '' }, r, false))
    return { id: section, title: titleOf(section), items: [...blocks, ...added] }
  })
  const missing = [...new Set(result.flatMap((r) => r.items.filter((i) => i.included).flatMap((i) => [...i.missing, ...i.parts.flatMap((p) => (p.kind !== 'table' ? [] : !values.tables[p.name] ? [`table.${p.name}`] : values.forms[p.name as TableKey]?.problems.length ? [`check.${p.name}`] : []))]))), ...waiting.map((f) => `frage.${f}`)]
  return { sections: result.filter((r) => r.items.length || kind === 'anhang'), questions: picked.questions, flags, values, missing }
}

/** A question about the year in the words of this client. */
export const questionText = (client: Client, flag: string): string => phrase(entityOf(client), noteFlags[flag]!)
/** What the editor calls a gap: a value, a table or a question without an answer. */
export const gapName = (client: Client, name: string): string => (name.startsWith('frage.') ? `Antwort auf „${questionText(client, name.slice(6))}“` : name.startsWith('table.') ? `Tabelle „${fieldLabel(name.slice(6), entityOf(client))}“` : name.startsWith('check.') ? `Unstimmige Tabelle „${fieldLabel(name.slice(6), entityOf(client))}“` : fieldLabel(name, entityOf(client)))

export function editNote(db: Db, fy: FiscalYear, input: { id: string; section: string; title: string; text: string | null; included: boolean }): string {
  const { id, section, title, text } = input
  if (!id) {
    if (!text) throw new AppError('Der Text fehlt.', 'text')
    const position = (db.value<number>('SELECT MAX(position) FROM closingNotes WHERE fiscalYearId = ?', [fy.id]) ?? 0) + 1
    return `own:${db.insert('closingNotes', { clientId: fy.clientId, fiscalYearId: fy.id, block: null, section, title, text, position, included: 1 })}`
  }
  const row = { section, title, text, included: input.included ? 1 : 0 }
  if (id.startsWith('own:')) {
    if (!db.value('SELECT id FROM closingNotes WHERE id = ? AND fiscalYearId = ? AND clientId = ?', [Number(id.slice(4)), fy.id, fy.clientId])) throw new AppError('Diesen Baustein gibt es nicht.')
    db.update('closingNotes', Number(id.slice(4)), row)
    return id
  }
  db.run('DELETE FROM closingNotes WHERE fiscalYearId = ? AND clientId = ? AND block = ?', [fy.id, fy.clientId, id])
  db.insert('closingNotes', { ...row, clientId: fy.clientId, fiscalYearId: fy.id, block: id, position: 0 })
  return id
}
/** Takes edits back, or removes an own block. */
export function resetNote(db: Db, fy: FiscalYear, id: string): void {
  if (id.startsWith('own:')) db.run('DELETE FROM closingNotes WHERE id = ? AND fiscalYearId = ? AND clientId = ?', [Number(id.slice(4)), fy.id, fy.clientId])
  else db.run('DELETE FROM closingNotes WHERE fiscalYearId = ? AND clientId = ? AND block = ?', [fy.id, fy.clientId, id])
}

/** Own blocks and edits of last year, for a new year without any. */
export function copyNotes(db: Db, from: FiscalYear, to: FiscalYear): void {
  if (db.value('SELECT 1 FROM closingNotes WHERE fiscalYearId = ? LIMIT 1', [to.id])) return
  db.run('INSERT INTO closingNotes (clientId, fiscalYearId, block, section, title, text, position, included) SELECT clientId, ?, block, section, title, text, position, included FROM closingNotes WHERE fiscalYearId = ?', [to.id, from.id])
}

