import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import { AppError, client, type ClientCtx, zId } from '../../module.ts'
import { requireStaff } from '../documents/access.ts'
import { saveDocument } from '../files/service.ts'
import { clientAddress, letterValues, officeAddress, renderLetter } from '../practice/letters.ts'
import { shareWithClient } from '../portal/service.ts'
import { about, converse, ground, now } from './converse.ts'
import { dropDraft } from './results.ts'
import { accessFor } from './settings.ts'
import { documentText } from './tools.ts'

const zAddress = z.object({ name: z.string().trim().min(2, 'Empfänger fehlt').max(200), contact: z.string().max(120).nullable().optional(), street: z.string().max(120).nullable().optional(), zip: z.string().max(12).nullable().optional(), city: z.string().max(80).nullable().optional() })
const zLetter = { to: zAddress, office: z.boolean().default(false), subject: z.string().trim().min(3, 'Betreff fehlt').max(200), body: z.string().trim().min(10, 'Text fehlt').max(30_000) }

const instructions = (c: ClientCtx, office: boolean) => `Du entwirfst Briefe einer Steuerkanzlei. ${office ? 'Der Brief geht an das Finanzamt: sachlich, knapp, mit Paragrafen, Antrag zuerst.' : 'Der Brief geht an den Mandanten: freundlich, einfache Worte, klar, was er tun soll und bis wann.'}

${about(c)}

${ground}
- Was du nicht weißt und nicht nachsehen kannst, kommt als Lücke in eckige Klammern, zum Beispiel [Frist].
- Antworte nur mit dem Brief: erste Zeile der Betreff ohne das Wort „Betreff“, dann eine Leerzeile, dann Anrede, Text und Grußformel mit Unterzeichner. Kein Markdown, Aufzählungen mit "- ". Absätze durch eine Leerzeile trennen. Keine Anschrift, kein Datum.`

export const letterApi = {
  /** Addresses and closing of the client's usual recipients. */
  letterStart: client('belege:write', {}, (c) => {
    requireStaff(c)
    const values = letterValues(c.db, c.client, c.user.name)
    return { client: clientAddress(c.client), office: officeAddress(c.client), greeting: values.anrede!, signature: values.unterzeichner! }
  }),
  draftLetter: client('belege:write', { office: z.boolean(), task: z.string().trim().min(5, 'Bitte kurz beschreiben, worum es geht').max(4000), documentId: zId.optional() }, async (c, i) => {
    requireStaff(c)
    const access = accessFor(c.db, c.client, 'letters')
    const values = letterValues(c.db, c.client, c.user.name)
    const document = i.documentId ? `\nEs geht um dieses Dokument:\n${documentText(c, i.documentId)}\n` : ''
    const { text } = await converse(c, access, {
      system: instructions(c, i.office), before: [], why: { purpose: 'letter', clientId: c.clientId, userId: c.user.id, documentId: i.documentId },
      question: `${now()}\nAnrede: ${i.office ? 'Sehr geehrte Damen und Herren' : values.anrede}\nUnterzeichner: ${values.unterzeichner}\n${document}\nAuftrag: ${i.task}`,
    })
    const [first = '', ...rest] = text.replace(/^```\w*\n|\n```$/g, '').split('\n')
    const body = rest.join('\n').trim()
    if (!body) throw new AppError('Der Entwurf ist leer geblieben. Bitte den Auftrag genauer beschreiben.')
    return { subject: first.replace(/^\**betreff:?\**\s*/i, '').replace(/^\*+|\*+$/g, '').trim(), body }
  }),
  /** Letter as PDF into the archive, and to the client when asked for. */
  saveLetter: client('belege:write', { ...zLetter, share: z.boolean().default(false), draftId: zId.optional() }, async (c, i) => {
    requireStaff(c)
    const gap = /\[[^\]\n]{2,60}\]/.exec(`${i.subject}\n${i.body}`)?.[0]
    if (gap) throw new AppError(`Im Brief ist noch eine Lücke: ${gap}`, 'body')
    const bytes = await letterBytes(c, i)
    return c.db.tx(() => {
      const id = saveDocument(c.db, { clientId: c.clientId, name: `${i.subject.replace(/[/\\:*?"<>|]+/g, ' ').slice(0, 100)}.pdf`, mime: 'application/pdf', bytes, kind: 'letter', status: 'filed', title: i.subject, date: today(), partnerName: i.to.name, text: `${i.subject}\n${i.body}`, source: 'letter', userId: c.user.id })
      if (i.draftId) dropDraft(c.db, c.clientId, i.draftId)
      if (i.share) shareWithClient(c.db, { clientId: c.clientId, documentId: id, userId: c.user.id })
      c.audit('letter', 'document', id, { to: i.to.name, subject: i.subject, shared: i.share })
      return { id }
    })
  }),
}
export const zPreview = z.object(zLetter)
export const letterBytes = (c: Pick<ClientCtx, 'db' | 'client'>, i: Pick<z.output<typeof zPreview>, 'to' | 'office' | 'subject' | 'body'>): Promise<Uint8Array> =>
  renderLetter(c.db, { to: i.to, subject: i.subject, body: i.body, facts: [['Mandant', String(c.client.number)], ...(i.office && c.client.taxNumber ? [['Steuernummer', c.client.taxNumber] as [string, string]] : [])] })
