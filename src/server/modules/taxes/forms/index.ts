import { estForm } from './est.ts'
import { festForm, festFormFor } from './fest.ts'
import { gewstForm } from './gewst.ts'
import { kstForm } from './kst.ts'
import { requestOf } from './requests.ts'
import { type Data, type FormDef, type ReturnKind, text } from './types.ts'

const otherForm: FormDef = {
  kind: 'other',
  forms: { Sonstige: 'Sonstige Erklärung' },
  topics: [
    {
      id: 'angaben', title: 'Angaben', text: 'Für Erklärungen ohne eigenes Formular in diesem Programm, zum Beispiel die Grundsteuer. Legen Sie das ausgefüllte Dokument ab und überwachen Sie die Frist.',
      groups: [{ id: 'info', title: 'Angaben', form: 'Sonstige', fields: [text('office', 'Zuständige Stelle'), text('number', 'Aktenzeichen'), text('object', 'Worum es geht'), text('notes', 'Notiz')] }],
    },
  ],
}

/** Without the applications and questionnaires. */
export const annual: Record<ReturnKind, FormDef> = { est: estForm, kst: kstForm, gewst: gewstForm, fest: festForm, other: otherForm }
/** The questions of a return; `form` is set for the forms beside the annual returns. */
export const formOf = (row: { kind: ReturnKind; form?: string | null; data?: string | Data }): FormDef =>
  requestOf(row.form)?.form ?? (row.kind === 'fest' && row.data ? festFormFor(typeof row.data === 'string' ? (JSON.parse(row.data) as Data) : row.data) : annual[row.kind])
