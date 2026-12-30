import type { Language } from './settings.ts'

const de = {
  number: 'Nummer', date: 'Datum', customer: 'Kundennummer', supplier: 'Lieferantennummer', delivered: 'Lieferdatum', period: 'Leistungszeitraum', due: 'Fällig am', valid: 'Gültig bis', reference: 'Ihre Referenz', order: 'Ihre Bestellung', contract: 'Vertrag',
  contact: 'Ansprechpartner', vatId: 'Ihre USt-IdNr.', preceding: 'Zu Rechnung', position: 'Pos.', article: 'Artikel', name: 'Bezeichnung', quantity: 'Menge', price: 'Einzelpreis', total: 'Gesamt', discount: 'Rabatt', net: 'Nettobetrag', gross: 'Gesamtbetrag',
  tax: 'Umsatzsteuer', taxOn: 'auf', included: 'darin enthalten', less: 'abzüglich Abschlag', of: 'vom', left: 'Noch zu zahlen', credit: 'Gutschriftsbetrag', deliverTo: 'Lieferadresse', page: 'Seite', subtotal: 'Zwischensumme', untaxed: 'ohne Umsatzsteuer',
  pay: 'Bitte überweisen Sie {betrag} bis zum {datum} auf unser Konto.', payNow: 'Bitte überweisen Sie {betrag} sofort nach Erhalt auf unser Konto.', skonto: 'Bei Zahlung bis zum {datum} können Sie {prozent} % Skonto abziehen und zahlen {betrag}.',
  debit: 'Wir ziehen {betrag} zum {datum} von Ihrem Konto {iban} ein. Mandat {mandat}, Gläubiger-ID {glaeubiger}.', cash: 'Der Betrag wurde bar bezahlt.', card: 'Der Betrag wurde mit Karte bezahlt.', online: 'Der Betrag wurde online bezahlt.',
  scan: 'Mit der Banking-App scannen und bezahlen', draft: 'Entwurf', euro: 'Umsatzsteuer in Euro: {betrag} (Kurs {kurs} {waehrung} für 1 €)', bank: 'Bankverbindung', taxNumber: 'Steuernummer', register: 'Registergericht',
  timeSheet: 'Stundennachweis', toInvoice: 'zu', person: 'Person', work: 'Leistung', hours: 'Stunden', expenses: 'Auslagen', amount: 'Betrag', sum: 'Summe', sign: 'Datum, Unterschrift des Kunden',
}
const en: Record<keyof typeof de, string> = {
  number: 'Number', date: 'Date', customer: 'Customer no.', supplier: 'Supplier no.', delivered: 'Date of supply', period: 'Service period', due: 'Due date', valid: 'Valid until', reference: 'Your reference', order: 'Your order', contract: 'Contract',
  contact: 'Contact', vatId: 'Your VAT ID', preceding: 'For invoice', position: 'No.', article: 'Item', name: 'Description', quantity: 'Quantity', price: 'Unit price', total: 'Total', discount: 'discount', net: 'Net amount', gross: 'Total amount',
  tax: 'VAT', taxOn: 'on', included: 'including', less: 'less down payment', of: 'of', left: 'Amount due', credit: 'Credit amount', deliverTo: 'Delivery address', page: 'Page', subtotal: 'Subtotal', untaxed: 'without VAT',
  pay: 'Please transfer {betrag} by {datum} to our account.', payNow: 'Please transfer {betrag} upon receipt to our account.', skonto: 'If you pay by {datum}, you may deduct {prozent} % and pay {betrag}.',
  debit: 'We will collect {betrag} on {datum} from your account {iban}. Mandate {mandat}, creditor ID {glaeubiger}.', cash: 'Paid in cash.', card: 'Paid by card.', online: 'Paid online.',
  scan: 'Scan with your banking app to pay', draft: 'Draft', euro: 'VAT in euros: {betrag} (rate {kurs} {waehrung} for €1)', bank: 'Bank details', taxNumber: 'Tax number', register: 'Commercial register',
  timeSheet: 'Time sheet', toInvoice: 'for', person: 'Person', work: 'Work', hours: 'Hours', expenses: 'Expenses', amount: 'Amount', sum: 'Total', sign: 'Date, signature of the customer',
}
export const labels: Record<Language, Record<keyof typeof de, string>> = { de, en }

export function money(cents: number, language: Language, currency = 'EUR'): string {
  return new Intl.NumberFormat(language === 'de' ? 'de-DE' : 'en-GB', { style: 'currency', currency }).format(cents / 100).replace(/\s/g, '\u00a0')
}
/** Unit prices may have fractions of a cent. */
export const priceText = (cents: number, language: Language): string => new Intl.NumberFormat(language === 'de' ? 'de-DE' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(cents / 100)
export const amountText = (cents: number, language: Language): string => new Intl.NumberFormat(language === 'de' ? 'de-DE' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100)
export const numberText = (value: number, language: Language): string => value.toLocaleString(language === 'de' ? 'de-DE' : 'en-GB', { maximumFractionDigits: 3 })
export const dateText = (iso: string, language: Language): string => (language === 'de' ? `${iso.slice(8)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }))
