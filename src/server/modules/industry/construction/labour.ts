import { z } from 'zod'
import { formatDate, year } from '../../../../core/dates.ts'
import { labourTotals } from '../../../../core/industry/construction/labour.ts'
import { formatEuro } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../../module.ts'
import { letterPdf, moneyCell, plainTable } from '../../../pdf.ts'
import { saveDocument } from '../../files/service.ts'
import { getPartner, sellerOf } from '../../invoicing/docs.ts'
import { requirePack } from '../store.ts'
import { getProject } from './projects.ts'

export interface Labour {
  id: number
  partnerId: number
  projectId: number | null
  doc1: string
  docDate: string
  paidOn: string
  /** Where the work was done, when it is not the address of the customer. */
  place: string | null
  text: string
  labour: number
  travel: number
  machine: number
  material: number
  vatRate: number
  byTransfer: number
  funded: number
  documentId: number | null
}
const totals = (r: Labour) => labourTotals({ ...r, byTransfer: Boolean(r.byTransfer) && !r.funded, date: r.paidOn })
const get = (db: Db, clientId: number, id: number): Labour => {
  const row = db.one<Labour>('SELECT * FROM buildLabour WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Bescheinigung gibt es nicht.', undefined, 404)
  return row
}

/** Statement for the tax return of a private customer, § 35a Abs. 3 and 5 EStG. */
export function labourLetter(db: Db, c: Client, id: number): Promise<Uint8Array> {
  const r = get(db, c.id, id)
  const partner = getPartner(db, c.id, r.partnerId)
  const { net, tax, eligible } = totals(r)
  const vat = `${r.vatRate.toLocaleString('de-DE')} % Umsatzsteuer`
  const row = (label: string, amount: number, bold = false) => [{ text: label, bold }, moneyCell(amount, { bold })]
  const { name, street, zip, city, email, phone, taxNumber } = sellerOf(c)
  return letterPdf(db, {
    from: { name, street, zip, city, email, phone, lines: [taxNumber ? `Steuernummer ${taxNumber}` : ''] },
    to: partner, date: r.paidOn, subject: `Handwerkerleistungen ${year(r.paidOn)}: Bescheinigung für Ihre Steuererklärung`,
    facts: [['Rechnung', r.doc1], ['vom', formatDate(r.docDate)]],
    content: [
      { text: `Guten Tag,\n\nzu unserer Rechnung ${r.doc1} vom ${formatDate(r.docDate)} bescheinigen wir Ihnen die Kosten der Arbeit nach § 35a Abs. 3 EStG.`, margin: [0, 0, 0, 8] },
      { text: `Leistung: ${r.text}\nOrt: ${r.place || [partner.street, [partner.zip, partner.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')}`, margin: [0, 0, 0, 8] },
      {
        table: {
          widths: ['*', 80],
          body: [
            row('Arbeitslohn', r.labour), ...(r.travel ? [row('Fahrt', r.travel)] : []), ...(r.machine ? [row('Maschinen', r.machine)] : []), row('Zwischensumme ohne Steuer', net), row(vat, tax),
            row('Arbeitskosten mit Umsatzsteuer', eligible, true), row('Zum Vergleich: Material ohne Steuer, nicht begünstigt', r.material),
          ],
        },
        layout: plainTable,
      },
      { text: r.byTransfer ? `Den Rechnungsbetrag haben Sie am ${formatDate(r.paidOn)} auf unser Konto überwiesen.` : `Den Rechnungsbetrag haben Sie am ${formatDate(r.paidOn)} bar bezahlt. Bar bezahlte Rechnungen erkennt das Finanzamt nicht an.`, margin: [0, 10, 0, 6] },
      ...(r.funded ? [{ text: 'Für diese Arbeiten gab es eine öffentliche Förderung. Dann ist die Steuerermäßigung ausgeschlossen (§ 35a Abs. 3 Satz 2 EStG).', margin: [0, 0, 0, 6] as [number, number, number, number] }] : []),
      { text: `Tragen Sie den Betrag von ${formatEuro(eligible)} in die Anlage Haushaltsnahe Aufwendungen ein und heben Sie Rechnung und Kontoauszug auf.` },
      { text: `\nFreundliche Grüße\n\n${name}` },
    ],
  })
}

const pack = 'construction' as const
export const labourApi = {
  buildLabour: client('rewe:read', {}, (c) => {
    requirePack(c.db, c.clientId, pack)
    return c.db.all<Labour & { partner: string }>('SELECT l.*, p.name AS partner FROM buildLabour l JOIN partners p ON p.id = l.partnerId WHERE l.clientId = ? ORDER BY l.paidOn DESC, l.id DESC', [c.clientId]).map((r) => ({ ...r, ...totals(r) }))
  }),
  buildSaveLabour: client('rewe:write', {
    id: zId.optional(), partnerId: zId, projectId: zId.nullable(), doc1: z.string().trim().min(1).max(36), docDate: zDate, paidOn: zDate, place: z.string().trim().max(160).nullable(), text: z.string().trim().min(1).max(200),
    labour: zCents.min(0), travel: zCents.min(0), machine: zCents.min(0), material: zCents.min(0), vatRate: z.number().min(0).max(30), byTransfer: z.boolean(), funded: z.boolean(),
  }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    if (getPartner(c.db, c.clientId, i.partnerId).kind !== 'customer') throw new AppError('Bitte einen Kunden wählen.', 'partnerId')
    if (i.projectId) getProject(c.db, c.clientId, i.projectId)
    if (i.paidOn < i.docDate) throw new AppError('Die Zahlung liegt vor der Rechnung.', 'paidOn')
    if (i.labour + i.travel + i.machine === 0) throw new AppError('Ohne Arbeitskosten gibt es nichts zu bescheinigen.', 'labour')
    const { partnerId, projectId, doc1, docDate, paidOn, place, text, labour, travel, machine, material, vatRate, byTransfer, funded } = i
    const row = { partnerId, projectId, doc1, docDate, paidOn, place, text, labour, travel, machine, material, vatRate, byTransfer, funded }
    if (i.id) get(c.db, c.clientId, i.id)
    const id = i.id ?? c.db.insert('buildLabour', { clientId: c.clientId, ...row })
    if (i.id) c.db.update('buildLabour', i.id, row)
    c.audit('save', 'buildLabour', id, i)
    return { id }
  }),
  buildRemoveLabour: client('rewe:write', { id: zId }, (c, i) => {
    c.audit('delete', 'buildLabour', i.id)
    return c.db.run('DELETE FROM buildLabour WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes > 0
  }),
  buildFileLabour: client('rewe:write', { id: zId }, async (c, i) => {
    const r = get(c.db, c.clientId, i.id)
    const bytes = await labourLetter(c.db, c.client, r.id)
    return c.db.tx(() => {
      const documentId = saveDocument(c.db, { clientId: c.clientId, name: `Handwerkerleistungen_${r.doc1}.pdf`, mime: 'application/pdf', bytes, kind: 'letter', title: `Handwerkerleistungen ${r.doc1}`, date: r.paidOn, partnerId: r.partnerId, userId: c.user.id })
      c.db.update('buildLabour', r.id, { documentId })
      c.audit('file', 'buildLabour', r.id, { documentId })
      return { documentId }
    })
  }),
}
