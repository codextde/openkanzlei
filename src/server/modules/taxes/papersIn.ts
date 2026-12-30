import { townKeyIn, tradeDataIn } from '../../../core/tax/notices/tradeData.ts'
import type { Db } from '../../db.ts'
import { AppError } from '../../module.ts'
import { extract } from '../documents/read/extract.ts'
import { layout } from '../documents/read/layout.ts'
import { type DocumentRow, readDocument } from '../files/service.ts'

/** The text of a letter of the tax office or the town, and what a digital trade tax notice brings along: its figures and the municipality key (`ags`). */
export async function contentOf(db: Db, doc: DocumentRow): Promise<{ text: string; data: string | null; ags: string | null }> {
  const read = async () => {
    const { pages, attachments } = await extract(readDocument(db, doc), doc.mime)
    return { text: layout(pages).rows.map((r) => r.text).join('\n'), data: tradeDataIn(attachments), ags: townKeyIn(attachments) }
  }
  const text = doc.text ?? ''
  const found = !text || (doc.mime === 'application/pdf' && /Gewerbesteuer/i.test(text)) ? await read().catch((e: Error) => (text ? { text, data: null, ags: null } : Promise.reject(e))) : { text, data: null, ags: null }
  if (found.text.trim().length < 40) throw new AppError('In diesem Dokument ist kein lesbarer Text. Bitte die Werte von Hand eintragen.')
  return { ...found, text: text || found.text }
}
