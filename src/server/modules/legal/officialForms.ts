import { join } from 'node:path'
import type { FieldValues } from '../../../core/legal/forms/fields.ts'

const folder = join(import.meta.dir, '../../../data/recht/formulare')
export type OfficialForm = 1 | 4 | 5 | 6 | 7

/** Fills an official form (Anlage of the ZVFV) and keeps it fillable. */
export async function fillOfficialForm(form: OfficialForm, values: FieldValues): Promise<Uint8Array> {
  const { getDocument, VerbosityLevel } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = getDocument({ data: new Uint8Array(await Bun.file(join(folder, `anlage-${form}.pdf`)).arrayBuffer()), verbosity: VerbosityLevel.ERRORS })
  const doc = await task.promise
  try {
    const left = new Set(Object.keys(values))
    for (let n = 1; n <= doc.numPages; n++) {
      for (const field of await (await doc.getPage(n)).getAnnotations()) {
        const value = field.subtype === 'Widget' ? values[field.fieldName as string] : undefined
        if (value === undefined) continue
        doc.annotationStorage.setValue(field.id as string, { value })
        left.delete(field.fieldName as string)
      }
    }
    if (left.size) throw new Error(`Anlage ${form} ZVFV hat kein Feld ${[...left].join(', ')}`)
    return await doc.saveDocument()
  } finally {
    await task.destroy()
  }
}
