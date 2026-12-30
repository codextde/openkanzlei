import { z } from 'zod'
import { formatDate, formatMonth } from '../../../core/dates.ts'
import { colleague, known, leads } from '../../access.ts'
import { json } from '../../db.ts'
import { AppError, type ClientCtx, type Ctx, self, zId } from '../../module.ts'
import { requireStaff } from '../documents/access.ts'
import type { Question } from './chat.ts'
import { type Source, sources } from './tools.ts'

export const fieldKinds = { text: 'Kurzer Text', long: 'Langer Text', choice: 'Auswahl', date: 'Datum', month: 'Monat', document: 'Dokument' } as const
export type FieldKind = keyof typeof fieldKinds
const keys = <K extends string>(record: Record<K, unknown>) => Object.keys(record) as [K, ...K[]]
const zField = z.object({ label: z.string().trim().min(1, 'Jedes Feld braucht eine Bezeichnung').max(60), kind: z.enum(keys(fieldKinds)), options: z.array(z.string().trim().min(1).max(80)).max(20).default([]), required: z.boolean().default(true) })
export type RecipeField = z.output<typeof zField>
const zRecipe = {
  name: z.string().trim().min(3, 'Name fehlt').max(80), description: z.string().trim().max(300).default(''), prompt: z.string().trim().min(20, 'Die Anweisung ist zu kurz').max(8000),
  fields: z.array(zField).max(10, 'Höchstens zehn Felder'), sources: z.array(z.enum(keys(sources))), letter: z.boolean().default(false), shared: z.boolean().default(false),
}

interface RecipeRow {
  id: number
  name: string
  description: string
  prompt: string
  fields: string
  sources: string
  letter: number
  shared: number
  createdBy: number
  createdAt: string
  updatedAt: string
}
/** What somebody for all sites has shared is there for everybody, like the letterhead; a site that does not know the person reads "Kanzlei". */
const selectFor = (c: Ctx) => `SELECT r.*, CASE WHEN ${known(c.user, 'u')} THEN u.name ELSE 'Kanzlei' END AS author FROM assistantRecipes r JOIN users u ON u.id = r.createdBy`
const view = (c: Ctx, { fields, sources: from, letter, shared, ...r }: RecipeRow & { author: string }) => ({
  ...r, fields: json<RecipeField[]>(fields, []), sources: json<Source[]>(from, []), letter: Boolean(letter), shared: Boolean(shared), mine: r.createdBy === c.user.id, mayEdit: r.createdBy === c.user.id || leads(c.db, c.user, r.createdBy),
})
/** Own ones and those colleagues have shared. */
function recipeOf(c: Ctx, id: number) {
  const row = c.db.one<RecipeRow & { author: string }>(`${selectFor(c)} WHERE r.id = ? AND ((r.shared = 1 AND ${colleague(c.user, 'u')}) OR r.createdBy = ?)`, [id, c.user.id])
  if (!row) throw new AppError('Diesen Assistenten gibt es nicht.', undefined, 404)
  return view(c, row)
}
function editable(c: Ctx, id: number) {
  const recipe = recipeOf(c, id)
  if (!recipe.mayEdit) throw new AppError(`Ändern kann ihn nur ${recipe.author} oder die Kanzleileitung. Sie können eine Kopie anlegen.`, undefined, 403)
  return recipe
}

export const recipeApi = {
  recipes: self({}, (c) => {
    requireStaff(c)
    return c.db.all<RecipeRow & { author: string }>(`${selectFor(c)} WHERE (r.shared = 1 AND ${colleague(c.user, 'u')}) OR r.createdBy = ? ORDER BY r.name COLLATE NOCASE`, [c.user.id]).map((r) => view(c, r))
  }),
  saveRecipe: self({ id: zId.optional(), ...zRecipe }, (c, { id, ...i }) => {
    requireStaff(c)
    const labels = i.fields.map((f) => f.label.toLowerCase())
    const twice = labels.find((l, n) => labels.indexOf(l) !== n)
    if (twice) throw new AppError(`Zwei Felder heißen „${i.fields.find((f) => f.label.toLowerCase() === twice)!.label}“.`, 'fields')
    const empty = i.fields.find((f) => f.kind === 'choice' && f.options.length < 2)
    if (empty) throw new AppError(`Das Feld „${empty.label}“ braucht mindestens zwei Möglichkeiten zur Auswahl.`, 'fields')
    if (i.fields.filter((f) => f.kind === 'document').length > 1) throw new AppError('Es geht nur ein Feld für ein Dokument.', 'fields')
    const unknown = [...i.prompt.matchAll(/\{([^{}\n]{1,60})\}/g)].map((m) => m[1]!).find((name) => !labels.includes(name.trim().toLowerCase()))
    if (unknown) throw new AppError(`In der Anweisung steht {${unknown}}, aber ein Feld mit diesem Namen gibt es nicht.`, 'prompt')
    const row = { ...i, fields: JSON.stringify(i.fields), sources: JSON.stringify(i.sources), updatedAt: new Date().toISOString() }
    if (id) c.db.update('assistantRecipes', editable(c, id).id, row)
    else id = c.db.insert('assistantRecipes', { ...row, createdBy: c.user.id, createdAt: row.updatedAt })
    c.audit('save', 'assistantRecipe', id, { name: i.name, shared: i.shared, sources: i.sources })
    return { id }
  }),
  removeRecipe: self({ id: zId }, (c, i) => {
    requireStaff(c)
    const { id, name } = editable(c, i.id)
    c.db.remove('assistantRecipes', id)
    c.audit('remove', 'assistantRecipe', id, { name })
    return true
  }),
}

export const zRun = z.object({ id: zId, values: z.record(z.string().max(60), z.string().max(8000)) })
const shownAs = (kind: FieldKind, value: string) => (kind === 'date' && /^\d{4}-\d\d-\d\d$/.test(value) ? formatDate(value) : kind === 'month' && /^\d{4}-\d\d$/.test(value) ? formatMonth(value) : value)

/** The instruction with the values of this run. It works with the rights of the person who starts it, not of the author. */
export function runOf(c: ClientCtx, run: z.output<typeof zRun>): Pick<Question, 'question' | 'prompt' | 'recipeId' | 'sources' | 'documentId'> {
  requireStaff(c)
  const recipe = recipeOf(c, run.id)
  let documentId: number | undefined
  const filled = recipe.fields.flatMap((f): [string, string][] => {
    const value = (run.values[f.label] ?? '').trim()
    if (!value && f.required) throw new AppError(`Bitte „${f.label}“ ausfüllen.`, f.label)
    if (value && f.kind === 'choice' && !f.options.includes(value)) throw new AppError(`„${f.label}“: Diese Auswahl gibt es nicht.`, f.label)
    if (f.kind !== 'document') return value ? [[f.label, shownAs(f.kind, value)]] : []
    documentId = Number(value) || undefined
    return []
  })
  const used = new Set<string>()
  const text = recipe.prompt.replace(/\{([^{}\n]{1,60})\}/g, (_, name: string) => {
    used.add(name.trim().toLowerCase())
    return filled.find(([label]) => label.toLowerCase() === name.trim().toLowerCase())?.[1] ?? 'nicht angegeben'
  })
  const rest = filled.filter(([label]) => !used.has(label.toLowerCase()))
  const letter = recipe.letter ? '\n\nDas Ergebnis ist ein Brief: erste Zeile der Betreff, dann eine Leerzeile, dann Anrede, Text und Grußformel. Kein Markdown, keine Links, Aufzählungen mit "- ". Was fehlt, kommt als Lücke in eckige Klammern.' : ''
  return { question: [recipe.name, ...filled.map(([label, value]) => `${label}: ${value}`)].join('\n'), prompt: `${text}${rest.length ? `\n\nAngaben:\n${rest.map(([label, value]) => `${label}: ${value}`).join('\n')}` : ''}${letter}`, recipeId: recipe.id, sources: recipe.sources, documentId }
}
