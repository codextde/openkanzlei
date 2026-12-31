import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { type PublicReason, publicReasons, servedWithoutProof, serviceLaw, type ServiceWay, serviceWays } from '../../../core/public/service.ts'
import { AppError, zDate, zId } from '../../module.ts'
import { letterPdf, reportPdf } from '../../pdf.ts'
import { namesFor, requireLink, sightSql } from '../documents/access.ts'
import { getDocument, saveDocument } from '../files/service.ts'
import { arrestActServed, arrestServed } from './arrests.ts'
import { body, type Books, placeOfClient, requireOfficer, stored } from './base.ts'
import { grounds, signature } from './disclosureLetters.ts'
import { stepEntry, summonsServed } from './disclosures.ts'
import { sender } from './dunning.ts'
import { p } from './seizureLetters.ts'
import { seizureServed } from './seizures.ts'

export const zReceiver = z.object({ name: z.string().trim().min(2, 'Bitte nennen Sie, wem Sie zustellen.').max(120), street: z.string().trim().max(100).default(''), zip: z.string().trim().max(10).default(''), city: z.string().trim().max(80).default('') })
export interface Service {
  id: number
  /** The document that is served. */
  subjectId: number
  partnerId: number | null
  receiver: z.output<typeof zReceiver>
  way: ServiceWay
  /** Handed to the post, sent, or made public on that day. */
  sentOn: string
  reason: PublicReason | null
  /** Public notice: where the document can be read. Otherwise the address it was sent to, where that is not the one of the letter. */
  place: string
  note: string | null
  servedOn: string | null
  failedOn: string | null
  /** Notice, form for the receipt or the note for the file. */
  documentId: number | null
  /** Scan of what proves it. */
  proofId: number | null
}
const read = (r: Service): Service => ({ ...r, receiver: stored(zReceiver, r.receiver, { name: '', street: '', zip: '', city: '' }) })
function requireService(b: Books, id: number): Service {
  const row = b.db.one<Service>('SELECT * FROM publicServices WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!row) throw new AppError('Diese Zustellung gibt es nicht.')
  return read(row)
}

/** Steps of the enforcement that wait for the service of this document. */
const waiting: { sql: string; apply: (b: Books, id: number, day: string) => void }[] = [
  { sql: 'SELECT id FROM publicDisclosures WHERE clientId = ? AND documentId = ? AND office IS NULL AND servedOn IS NULL', apply: summonsServed },
  { sql: 'SELECT id FROM publicDisclosures WHERE clientId = ? AND entryId = ? AND entryServedOn IS NULL AND entryEndedOn IS NULL', apply: (b, id, day) => stepEntry(b, id, 'served', day) },
  { sql: 'SELECT id FROM publicSeizures WHERE clientId = ? AND documentId = ? AND servedOn IS NULL AND liftedOn IS NULL', apply: seizureServed },
  { sql: 'SELECT id FROM publicArrests WHERE clientId = ? AND documentId = ? AND court IS NULL AND servedOn IS NULL AND liftedOn IS NULL AND endedOn IS NULL', apply: arrestServed },
  { sql: 'SELECT id FROM publicArrestActs WHERE clientId = ? AND documentId = ? AND servedOn IS NULL AND endedOn IS NULL', apply: arrestActServed },
]
const waits = (b: Books, subjectId: number) => waiting.flatMap(({ sql, apply }) => b.db.all<{ id: number }>(sql, [b.clientId, subjectId]).map(({ id }) => ({ id, apply })))
const isSummons = (b: Books, id: number): boolean => Boolean(b.db.value('SELECT 1 FROM publicDisclosures WHERE clientId = ? AND documentId = ? AND office IS NULL', [b.clientId, id]))

interface Subject {
  title: string
  number: string | null
  date: string | null
}
const subjectOf = (b: Books, id: number): Subject => b.db.one<Subject>('SELECT title, number, date FROM documents WHERE id = ? AND clientId = ?', [id, b.clientId])!
const facts = (rows: [string, string][]): Content => ({ layout: 'noBorders', margin: [0, 0, 0, 12], table: { widths: [150, '*'], body: rows.map(([label, text]) => [{ text: label, style: 'muted' }, text]) } })
const place = (r: Service['receiver']): string => [r.street, [r.zip, r.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
const blank = (label: string): Content => ({ columns: [{ text: label, width: 'auto' }, { canvas: [{ type: 'line', x1: 6, y1: 11, x2: 250, y2: 11, lineWidth: 0.5 }], width: '*' }], margin: [0, 12, 0, 0] })
const box = (text: string): Content => ({ columns: [{ canvas: [{ type: 'rect', x: 0, y: 1, w: 9, h: 9, lineWidth: 0.6 }], width: 16 }, { text }], margin: [0, 5, 0, 0] })

/** What the office needs on paper for this way; null where the post or the other side brings the proof. */
function formOf(b: Books, s: Service): { title: string; pdf: Promise<Uint8Array> } | null {
  const doc = subjectOf(b, s.subjectId)
  const rows: [string, string][] = [['Dokument', doc.title], ...(doc.date ? [['Vom', formatDate(doc.date)] as [string, string]] : []), ...(doc.number ? [['Aktenzeichen', formatReference(doc.number)] as [string, string]] : [])]
  const to: [string, string] = ['Zugestellt wird an', [s.receiver.name, place(s.receiver)].filter(Boolean).join(', ')]
  if (s.way === 'person') return { title: 'Empfangsbekenntnis', pdf: reportPdf(b.db, b.client, { title: 'Empfangsbekenntnis', outside: true, subtitle: 'Zustellung durch die Gemeinde', content: [
    facts([...rows, to]), p('Ich habe dieses Dokument heute erhalten.'), blank('Ort und Datum'), blank('Unterschrift'),
    { text: 'Vermerk, wenn der Empfänger selbst nicht angetroffen wurde oder die Annahme verweigert', style: 'h2', margin: [0, 26, 0, 4] },
    box('Übergeben an eine erwachsene Person der Familie, der Hausgemeinschaft oder an eine beschäftigte Person'), box('Übergeben an die Leitung einer Gemeinschaftseinrichtung'), box('In den Briefkasten der Wohnung oder des Geschäfts gelegt'), box('Niedergelegt, schriftliche Mitteilung hinterlassen'), box('Annahme ohne Grund verweigert, Dokument zurückgelassen oder zurückgeschickt'),
    blank('Name der Person oder Stelle'), blank('Grund'), blank('Tag und Uhrzeit'), blank('Unterschrift des Bediensteten'),
    p(''), p('Den Tag der Zustellung vermerkt der Bedienstete auch auf dem Umschlag. Von 21 bis 6 Uhr und an Sonn- und Feiertagen braucht er eine schriftliche Erlaubnis der Behördenleitung.'),
  ] }) }
  if (s.way === 'office') return { title: 'Zustellung gegen Empfangsbekenntnis', pdf: letterPdf(b.db, { from: sender(b), to: s.receiver, date: s.sentOn, subject: 'Zustellung gegen Empfangsbekenntnis', content: [
    p('Guten Tag,'), p('wir stellen Ihnen das beiliegende Dokument zu. Bitte schicken Sie uns dieses Blatt mit Datum und Unterschrift zurück, auch elektronisch.'), facts(rows),
    { text: 'Empfangsbekenntnis', style: 'h2' }, p('Ich habe das Dokument erhalten am:'), blank('Datum'), blank('Unterschrift und Stempel'),
  ] }) }
  if (s.way === 'registered') return { title: 'Vermerk über die Aufgabe zur Post', pdf: reportPdf(b.db, b.client, { title: 'Vermerk über die Aufgabe zur Post', subtitle: 'Einschreiben mit Übergabe', content: [
    facts([...rows, to, ['Zur Post gegeben am', formatDate(s.sentOn)], ...(s.note ? [['Sendungsnummer', s.note] as [string, string]] : [])]),
    p(`Das Dokument gilt am ${formatDate(servedWithoutProof('registered', s.sentOn, placeOfClient(b.client))!)} als zugestellt, außer es ist nicht oder später angekommen.`), signature('Unterschrift'), grounds(serviceLaw(b.profile.state, 'registered')),
  ] }) }
  if (s.way !== 'public') return null
  return { title: 'Benachrichtigung über eine öffentliche Zustellung', pdf: reportPdf(b.db, b.client, { title: 'Öffentliche Zustellung', outside: true, subtitle: [b.client.name, b.client.street, [b.client.zip, b.client.city].filter(Boolean).join(' ')].filter(Boolean).join(', '), content: [
    p([{ text: `${b.client.name} stellt dieses Dokument öffentlich zu.`, bold: true }] as unknown as Content),
    facts([...rows, ['Empfänger', s.receiver.name], ['Letzte bekannte Anschrift', place(s.receiver) || 'Nicht bekannt'], ['Hier können Sie es einsehen', s.place]]),
    p(`${publicReasons[s.reason!]}. Deshalb stellen wir das Dokument durch diese Bekanntmachung zu.`),
    p('Mit der Zustellung können Fristen beginnen. Sind sie abgelaufen, können Sie Rechte verlieren.'),
    ...(isSummons(b, s.subjectId) ? [p([{ text: 'Das Dokument enthält eine Ladung zu einem Termin. Versäumen Sie ihn, kann das rechtliche Nachteile für Sie haben.', bold: true }] as unknown as Content)] : []),
    p('Das Dokument gilt als zugestellt, wenn seit dem Tag der Bekanntmachung zwei Wochen vergangen sind.', 14),
    signature('Unterschrift'), grounds(serviceLaw(b.profile.state, 'public')),
    { text: 'Vermerk für die Akte', style: 'h2', margin: [0, 26, 0, 0] }, blank('Bekannt gemacht am'), blank('Wo und wie'), blank('Abgenommen am'), blank('Unterschrift'),
  ] }) }
}

const zSend = { subjectId: zId, receiver: zReceiver, way: z.enum(Object.keys(serviceWays) as [ServiceWay]), date: zDate, reason: z.enum(Object.keys(publicReasons) as [PublicReason]).nullable().default(null), place: z.string().trim().max(200).default(''), note: z.string().trim().max(300).default('') }
export async function sendService(b: Books, i: z.output<z.ZodObject<typeof zSend>>): Promise<number> {
  const doc = getDocument(b.db, b.clientId, i.subjectId)
  if (i.date > today() || (doc.date && i.date < doc.date)) throw new AppError(`Der Tag liegt zwischen dem ${formatDate(doc.date ?? i.date)} und heute.`, 'date')
  if (b.db.value('SELECT 1 FROM publicServices WHERE clientId = ? AND subjectId = ? AND servedOn IS NULL AND failedOn IS NULL', [b.clientId, i.subjectId])) throw new AppError('Dieses Dokument ist schon unterwegs. Tragen Sie zuerst ein, was daraus geworden ist.')
  if (i.way === 'public' && !i.reason) throw new AppError('Warum ist nur die öffentliche Zustellung möglich?', 'reason')
  if (i.way === 'public' && i.place.length < 5) throw new AppError('Wo kann die Person das Dokument einsehen?', 'place')
  if (i.way === 'electronic' && i.note.length < 3) throw new AppError('An welchen Zugang haben Sie das Dokument gesendet? Das gehört in die Akte.', 'note')
  if (i.way !== 'public' && i.way !== 'electronic' && (!i.receiver.street || !i.receiver.city)) throw new AppError('Die Anschrift fehlt.', 'receiver')
  const id = b.db.insert('publicServices', { clientId: b.clientId, subjectId: i.subjectId, partnerId: doc.partnerId, receiver: JSON.stringify(i.receiver), way: i.way, sentOn: i.date, reason: i.way === 'public' ? i.reason : null, place: i.place, note: i.note || null, createdBy: b.userId })
  const form = formOf(b, requireService(b, id))
  if (form) b.db.update('publicServices', id, { documentId: saveDocument(b.db, { clientId: b.clientId, name: `${form.title}, ${doc.title}.pdf`, mime: 'application/pdf', bytes: await form.pdf, kind: 'letter', status: 'filed', title: `${form.title}: ${doc.title}`, number: doc.number, date: i.date, partnerId: doc.partnerId, source: 'public', userId: b.userId }) })
  return id
}
/** The proof is there: the day counts for the document and for the step that waited for it. */
export function proveService(b: Books, id: number, servedOn: string): number {
  const s = requireService(b, id)
  if (s.servedOn) throw new AppError('Die Zustellung steht schon fest.')
  if (servedOn < s.sentOn || servedOn > today()) throw new AppError(`Die Zustellung liegt zwischen dem ${formatDate(s.sentOn)} und heute.`, 'servedOn')
  const least = servedWithoutProof(s.way, s.sentOn, placeOfClient(b.client))
  if (least && servedOn < least) throw new AppError(`Als zugestellt gilt es frühestens am ${formatDate(least)}, ${s.way === 'public' ? 'zwei Wochen nach der Bekanntmachung' : 'am vierten Tag nach der Aufgabe zur Post'}.`, 'servedOn')
  const steps = waits(b, s.subjectId)
  b.db.tx(() => {
    b.db.update('publicServices', id, { servedOn, failedOn: null })
    for (const step of steps) step.apply(b, step.id, servedOn)
  })
  return steps.length
}

export const servicesApi = {
  services: body('bank:read', {}, (c) => {
    const named = namesFor(c, c.clientId)
    return c.db.all<Service & Subject>('SELECT s.*, d.title, d.number, d.date FROM publicServices s JOIN documents d ON d.id = s.subjectId WHERE s.clientId = ? ORDER BY s.servedOn IS NOT NULL OR s.failedOn IS NOT NULL, s.id DESC LIMIT 1000', [c.clientId])
      .map((r) => ({ ...read(r), title: named(r.subjectId, r.title), number: r.number, date: r.date, deemedOn: servedWithoutProof(r.way, r.sentOn, placeOfClient(c.client)) }))
  }),
  /** Letters of the town with the one they go to: a seizure to the bank, everything else to the person. */
  servable: body('bank:read', {}, (c) => {
    const holders = new Map(c.db.all<{ documentId: number; holder: string }>("SELECT documentId, holder FROM publicSeizures WHERE clientId = $c UNION ALL SELECT documentId, holder FROM publicArrestActs WHERE clientId = $c AND kind IN ('bank','wage','other')", { c: c.clientId }).map((r) => [r.documentId, stored(zReceiver, r.holder, { name: '', street: '', zip: '', city: '' })]))
    return c.db.all<{ id: number; title: string; number: string | null; date: string; name: string | null; street: string | null; zip: string | null; city: string | null }>(
      `SELECT d.id, d.title, d.number, d.date, p.name, p.street, p.zip, p.city FROM documents d LEFT JOIN partners p ON p.id = d.partnerId
       WHERE ${sightSql(c)} AND d.source = 'public' AND d.deletedAt IS NULL AND d.partnerId IS NOT NULL AND d.id NOT IN (SELECT documentId FROM publicServices WHERE clientId = $c AND documentId IS NOT NULL UNION SELECT proofId FROM publicServices WHERE clientId = $c AND proofId IS NOT NULL UNION SELECT subjectId FROM publicServices WHERE clientId = $c AND failedOn IS NULL)
       ORDER BY d.id DESC LIMIT 1000`, { c: c.clientId, clientId: c.clientId })
      .map((d) => ({ id: d.id, title: d.title, number: d.number, date: d.date, receiver: holders.get(d.id) ?? { name: d.name ?? '', street: d.street ?? '', zip: d.zip ?? '', city: d.city ?? '' } }))
  }),
  sendService: body('bank:write', zSend, async (c, i) => {
    requireOfficer(c, 'cash')
    requireLink(c, c.clientId, i.subjectId)
    const id = await sendService(c, i)
    c.audit('create', 'publicService', id, i)
    return { id, documentId: requireService(c, id).documentId }
  }),
  proveService: body('bank:write', { id: zId, servedOn: zDate }, (c, i) => {
    requireOfficer(c, 'cash')
    const steps = proveService(c, i.id, i.servedOn)
    c.audit('serve', 'publicService', i.id, i)
    return { steps }
  }),
  failService: body('bank:write', { id: zId, date: zDate, note: z.string().trim().min(3, 'Warum kam es nicht an?').max(300) }, (c, i) => {
    requireOfficer(c, 'cash')
    const s = requireService(c, i.id)
    if (s.servedOn) throw new AppError('Die Zustellung steht schon fest.')
    if (i.date < s.sentOn || i.date > today()) throw new AppError(`Der Tag liegt zwischen dem ${formatDate(s.sentOn)} und heute.`, 'date')
    c.db.update('publicServices', i.id, { failedOn: i.date, note: i.note })
    c.audit('fail', 'publicService', i.id, i)
    return true
  }),
}

/** Scan of the deed, the return receipt or the receipt; it stays with the service. */
export function attachProof(b: Books, id: number, file: { name: string; mime: string; bytes: Uint8Array }): number {
  requireOfficer(b, 'cash')
  const s = requireService(b, id)
  if (!/^(application\/pdf|image\/(png|jpeg))$/.test(file.mime)) throw new AppError('Bitte wählen Sie ein PDF oder ein Bild.')
  const doc = subjectOf(b, s.subjectId)
  const proofId = saveDocument(b.db, { clientId: b.clientId, name: file.name.slice(0, 200), mime: file.mime, bytes: file.bytes, kind: 'letter', status: 'filed', title: `Zustellungsnachweis: ${doc.title}`, number: doc.number, date: s.servedOn ?? today(), partnerId: s.partnerId, source: 'public', userId: b.userId })
  b.db.update('publicServices', id, { proofId })
  return proofId
}
