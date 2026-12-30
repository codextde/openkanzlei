import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import offices from '../../../data/finanzaemter.json'
import { formatDate, today } from '../../../core/dates.ts'
import { blocks, fill, type LetterTemplate, placeholders, salutation, standardLetters, unknownPlaceholders } from '../../../core/practice/letters.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, firm } from '../../module.ts'
import { ink, letterPdf, type LetterOptions } from '../../pdf.ts'
import { clientSetting } from '../clients/index.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { mustLeadFirm } from './rights.ts'

export type TemplateView = LetterTemplate & { own: boolean; archived: boolean }
export function letterTemplates(db: Db): TemplateView[] {
  const own = new Map(db.all<{ key: string; name: string; recipient: 'client' | 'office'; subject: string; body: string; archived: number }>('SELECT * FROM letterTemplates').map((r) => [r.key, r]))
  const standard = standardLetters.map((t) => ({ ...t, own: own.has(t.key), ...own.get(t.key), archived: Boolean(own.get(t.key)?.archived) }))
  const keys = new Set(standardLetters.map((t) => t.key))
  return [...standard, ...[...own.values()].filter((r) => !keys.has(r.key)).map((r) => ({ ...r, own: true, archived: Boolean(r.archived) }))]
}
export function letterTemplate(db: Db, key: string): TemplateView {
  const found = letterTemplates(db).find((t) => t.key === key)
  if (!found) throw new AppError('Diese Vorlage gibt es nicht.')
  return found
}

export interface Address {
  name: string
  contact?: string | null
  street?: string | null
  zip?: string | null
  city?: string | null
  country?: string | null
}
export const clientAddress = (c: Client): Address => ({ name: c.name, contact: c.contact && !c.name.includes(c.contact) ? c.contact : null, street: c.street, zip: c.zip, city: c.city, country: c.country })
export function officeAddress(c: Client): Address {
  const office = offices.offices.find((o) => o.nr === c.taxOffice)
  if (office) return { name: `Finanzamt ${office.name}`, street: office.strasse, zip: office.plz, city: office.ort }
  // 9198 belongs to the test numbers of ELSTER, which the demo clients carry.
  return { name: c.taxOffice === '9198' ? 'Testfinanzamt 9198' : c.taxOffice ? `Finanzamt ${c.taxOffice}` : 'Finanzamt' }
}
const line = (a: Pick<Address, 'street' | 'zip' | 'city'>) => [a.street, [a.zip, a.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')

/** Everything a letter can take from the master data. */
export function letterValues(db: Db, c: Client | null, userName: string): Record<string, string> {
  const own = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const values: Record<string, string> = {
    kanzlei: own.name, 'kanzlei.anschrift': line(own), unterzeichner: own.owner ? `${own.owner}\nSteuerberatung` : own.name, bearbeiter: userName, datum: formatDate(today()), anrede: 'Sehr geehrte Damen und Herren', unterschrift: `[${placeholders.unterschrift}]`,
  }
  if (!c) return values
  const { salutation: form } = clientSetting<{ salutation?: 'herr' | 'frau' | null }>(c, 'practice.crm', {})
  return { ...values, mandant: c.name, 'mandant.nummer': String(c.number), 'mandant.anschrift': line(c), steuernummer: c.taxNumber ?? '', finanzamt: officeAddress(c).name, anrede: salutation({ name: c.contact, form }) }
}

export function letterContent(body: string): Content {
  return blocks(body).map((b): Content => {
    if (b.kind === 'list') return { ul: b.items, margin: [0, 0, 0, 8] }
    if (b.kind === 'head') return { text: b.text, bold: true, margin: [0, 6, 0, 3] }
    if (b.kind === 'signature') {
      const field = (label: string): Content => ({ stack: [{ canvas: [{ type: 'line', x1: 0, y1: 0, x2: 200, y2: 0, lineWidth: 0.6, lineColor: ink.muted }] }, { text: label, style: 'muted', fontSize: 8, margin: [0, 3, 0, 0] }] })
      return { columns: [field('Ort, Datum'), field('Unterschrift')], columnGap: 30, margin: [0, 46, 0, 0], unbreakable: true } as Content
    }
    return { text: b.text, margin: [0, 0, 0, 8] }
  })
}
export const renderLetter = (db: Db, o: Omit<LetterOptions, 'content'> & { body: string }): Promise<Uint8Array> => letterPdf(db, { ...o, content: { stack: [letterContent(o.body)].flat(), fontSize: 10 } })

export const fillLetter = (t: Pick<LetterTemplate, 'subject' | 'body'>, values: Record<string, string>) => ({ subject: fill(t.subject, values), body: fill(t.body, values) })

export const letterApi = {
  letterTemplates: firm('kanzlei:read', {}, (c) => letterTemplates(c.db)),
  saveLetterTemplate: firm('kanzlei:write', { key: z.string().max(60).optional(), name: z.string().trim().min(3).max(80), recipient: z.enum(['client', 'office']), subject: z.string().trim().min(3).max(400), body: z.string().trim().min(10).max(30_000), archived: z.boolean().default(false) }, (c, i) => {
    mustLeadFirm(c)
    const unknown = unknownPlaceholders(`${i.subject}\n${i.body}`)
    if (unknown.length) throw new AppError(`Diesen Platzhalter gibt es nicht: ${unknown[0]}`, 'body')
    if (i.key) letterTemplate(c.db, i.key)
    const key = i.key ?? `own-${crypto.randomUUID().slice(0, 8)}`
    c.db.run(
      `INSERT INTO letterTemplates (key, name, recipient, subject, body, archived, changedAt, changedBy) VALUES ($key, $name, $recipient, $subject, $body, $archived, $at, $by)
       ON CONFLICT(key) DO UPDATE SET name = $name, recipient = $recipient, subject = $subject, body = $body, archived = $archived, changedAt = $at, changedBy = $by`,
      { ...i, key, at: new Date().toISOString(), by: c.user.id },
    )
    c.audit('save', 'letterTemplate', key, i)
    return { key }
  }),
  /** Back to our text. */
  resetLetterTemplate: firm('kanzlei:write', { key: z.string() }, (c, i) => {
    mustLeadFirm(c)
    if (!standardLetters.some((t) => t.key === i.key)) throw new AppError('Für eine eigene Vorlage gibt es keinen Standardtext.')
    c.audit('reset', 'letterTemplate', i.key, letterTemplate(c.db, i.key))
    return c.db.run('DELETE FROM letterTemplates WHERE key = ?', [i.key]).changes > 0
  }),
}
