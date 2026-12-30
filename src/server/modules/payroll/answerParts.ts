import { formatDate, type IsoDate } from '../../../core/dates.ts'
import type { AnswerData } from '../../../core/payroll/svAnswers.ts'
import { z } from 'zod'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import type { ReadAnswer } from './answers.ts'
import type { Employee } from './service.ts'
import { readStored } from './stored.ts'
import type { SentRecord } from './svSent.ts'

/** What the views of single answers share. */
export interface AnswerContext {
  db: Db
  client: Client
  row: ReadAnswer
  employee: Employee | null
  sent: SentRecord | null
  userId: number | null
}
/** Something the user can take over with one click. */
export interface Option {
  key: string
  label: string
  run: () => void
}
export interface View {
  title: string
  facts: [string, string][]
  hint: string | null
  options: Option[]
}
export type Of<K extends AnswerData['kind']> = Extract<AnswerData, { kind: K }> & { created: IsoDate }
export const span = (from: IsoDate | null, to: IsoDate | null) => [from && formatDate(from), to && formatDate(to)].filter(Boolean).join(' bis ')
const facts = (list: [string, string | null | undefined | false][]): [string, string][] => list.filter((f): f is [string, string] => Boolean(f[1]))
export const view = (title: string, list: [string, string | null | undefined | false][], hint: string | null = null, options: (Option | false | null)[] = []): View => ({ title, facts: facts(list), hint, options: options.filter((o): o is Option => Boolean(o)) })
/** The papers of an answer lie beside it: a list of answers does not carry them along. */
export const isPdf = (paper: string): boolean => Buffer.from(paper.slice(0, 8), 'base64').toString('latin1').startsWith('%PDF-')
export const papersOf = (db: Db, id: number): Uint8Array[] =>
  (readStored(z.array(z.string()), db.value<string>('SELECT papers FROM payAnswers WHERE id = ?', [id]) ?? '[]') ?? []).filter(isPdf).map((p) => new Uint8Array(Buffer.from(p, 'base64')))
/** What to say when an answer that brings a paper has none (any more). */
export const paperHint: Record<ReadAnswer['state'], string> = { open: 'Die Datei enthält kein Dokument als PDF.', taken: 'Das Dokument liegt bei den Unterlagen des Mandanten.', noted: 'Das Dokument wurde nicht abgelegt.' }
export const stays = 'Das steht schon so im Programm.'
