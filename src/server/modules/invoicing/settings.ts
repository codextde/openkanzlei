import { z } from 'zod'
import { circles, type Circle, counterYear, formatNumber, isPattern, type SalesKind } from '../../../core/einvoice/sales.ts'
import type { Format } from '../../../core/einvoice/types.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { clientSetting, saveClientSetting } from '../clients/index.ts'

export type Language = 'de' | 'en'
export type OutputFormat = Format | 'pdf'

export const zSettings = z.object({
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  logoPosition: z.enum(['left', 'right']),
  /** Millimetres. */
  logoHeight: z.number().min(8).max(40),
  showName: z.boolean(),
  /** Up to four columns below the page; empty: from the master data. */
  footer: z.array(z.string().max(400)).max(4),
  articleNumbers: z.boolean(),
  giroCode: z.boolean(),
  format: z.enum(['zugferd', 'xrechnung', 'pdf']),
  smallBusiness: z.boolean(),
  exemptionReason: z.string().max(300),
  grossPrices: z.boolean(),
  termDays: z.number().int().min(0).max(365),
  skontoDays: z.number().int().min(0).max(365).nullable(),
  skontoPercent: z.number().min(0).max(50).nullable(),
  quoteDays: z.number().int().min(1).max(365),
  /** "invoice.de.intro": own text instead of the standard one. */
  texts: z.record(z.string().max(40), z.string().max(3000)),
  patterns: z.partialRecord(z.enum(Object.keys(circles) as [Circle]), z.string().max(40).refine(isPattern, 'Die Nummer braucht genau einen Zähler wie {NNNN}.')),
})
export type InvoicingSettings = z.infer<typeof zSettings> & { logo: { sha: string; mime: string } | null }

const defaults: InvoicingSettings = {
  color: '#23366f', logo: null, logoPosition: 'right', logoHeight: 18, showName: true, footer: [], articleNumbers: false, giroCode: true, format: 'zugferd', smallBusiness: false, exemptionReason: '',
  grossPrices: false, termDays: 14, skontoDays: null, skontoPercent: null, quoteDays: 30, texts: {}, patterns: {},
}
export const settingsOf = (client: Client): InvoicingSettings => clientSetting(client, 'invoicing', defaults)
export const saveSettings = (db: Db, client: Client, change: Partial<InvoicingSettings>) => saveClientSetting(db, client.id, 'invoicing', { ...settingsOf(client), ...change })

/** Standard texts; {Nummer}, {Datum}, {Bezug}, {Betrag}, {Faellig}, {Firma}, {Kunde} are filled in. */
const standard: Record<Language, Partial<Record<`${SalesKind | 'mail'}.${'intro' | 'closing' | 'subject' | 'text'}`, string>>> = {
  de: {
    'quote.intro': 'Vielen Dank für Ihre Anfrage. Wir bieten Ihnen an:', 'quote.closing': 'Wir freuen uns auf Ihren Auftrag.',
    'order.intro': 'Vielen Dank für Ihren Auftrag. Wir führen aus:', 'order.closing': '',
    'delivery.intro': 'Wir haben geliefert:', 'delivery.closing': 'Bitte prüfen Sie die Ware und bestätigen Sie den Empfang.\n\n\nDatum, Unterschrift',
    'invoice.intro': 'Für unsere Leistungen berechnen wir:', 'invoice.closing': 'Vielen Dank für Ihren Auftrag.',
    'advance.intro': 'Für Ihren Auftrag berechnen wir einen Abschlag:', 'advance.closing': '',
    'final.intro': 'Wir rechnen Ihren Auftrag ab:', 'final.closing': 'Vielen Dank für Ihren Auftrag.',
    'credit.intro': 'Wir berichtigen die Rechnung {Bezug} wie folgt:', 'credit.closing': 'Der Betrag wird Ihnen gutgeschrieben.',
    'cancel.intro': 'Hiermit stornieren wir die Rechnung {Bezug} vollständig:', 'cancel.closing': '',
    'purchase.intro': 'Bitte liefern Sie uns:', 'purchase.closing': 'Bitte bestätigen Sie den Liefertermin.',
    'mail.subject': '{Titel} {Nummer}', 'mail.text': 'Guten Tag,\n\nanbei erhalten Sie {Titel} {Nummer} vom {Datum}.\n\nFreundliche Grüße\n{Firma}',
  },
  en: {
    'quote.intro': 'Thank you for your enquiry. We are pleased to offer:', 'quote.closing': 'We look forward to your order.',
    'order.intro': 'Thank you for your order. We confirm:', 'order.closing': '',
    'delivery.intro': 'We have delivered:', 'delivery.closing': 'Please check the goods and confirm receipt.\n\n\nDate, signature',
    'invoice.intro': 'We invoice our services as follows:', 'invoice.closing': 'Thank you for your business.',
    'advance.intro': 'For your order we invoice a down payment:', 'advance.closing': '',
    'final.intro': 'We settle your order as follows:', 'final.closing': 'Thank you for your business.',
    'credit.intro': 'We correct invoice {Bezug} as follows:', 'credit.closing': 'The amount will be credited to you.',
    'cancel.intro': 'We hereby cancel invoice {Bezug} in full:', 'cancel.closing': '',
    'purchase.intro': 'Please deliver:', 'purchase.closing': 'Please confirm the delivery date.',
    'mail.subject': '{Titel} {Nummer}', 'mail.text': 'Hello,\n\nplease find attached {Titel} {Nummer} dated {Datum}.\n\nKind regards\n{Firma}',
  },
}
export function textFor(s: Pick<InvoicingSettings, 'texts'>, kind: SalesKind | 'mail', part: 'intro' | 'closing' | 'subject' | 'text', language: Language): string {
  return s.texts[`${kind}.${language}.${part}`] ?? standard[language][`${kind}.${part}`] ?? ''
}
export const fill = (text: string, values: Record<string, string>): string => text.replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all)

export const patternOf = (s: InvoicingSettings, circle: Circle): string => s.patterns[circle] ?? circles[circle].pattern

export interface NextNumber {
  number: string
  counter: number
  year: number
}
export function nextNumber(db: Db, client: Client, circle: Circle, date: string): NextNumber {
  const pattern = patternOf(settingsOf(client), circle)
  const year = counterYear(pattern, date)
  const counter = db.value<number>('SELECT next FROM numberCounters WHERE clientId = ? AND circle = ? AND year = ?', [client.id, circle, year]) ?? 1
  return { number: formatNumber(pattern, counter, date), counter, year }
}
export function setCounter(db: Db, clientId: number, circle: Circle, year: number, next: number): void {
  db.run('INSERT INTO numberCounters (clientId, circle, year, next) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET next = excluded.next', [clientId, circle, year, next])
}
/** Uses up the number; called in the same transaction that finishes the document. */
export function takeNumber(db: Db, client: Client, circle: Circle, date: string): NextNumber {
  const next = nextNumber(db, client, circle, date)
  if (db.value('SELECT id FROM salesDocs WHERE clientId = ? AND number = ?', [client.id, next.number])) throw new AppError(`Die Nummer ${next.number} gibt es schon. Bitte unter Vorlage und Nummern den Zähler prüfen.`)
  setCounter(db, client.id, circle, next.year, next.counter + 1)
  return next
}
