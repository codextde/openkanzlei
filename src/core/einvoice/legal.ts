import { isVatId } from '../checks.ts'
import { formatEuro, percentOf, sum } from '../money.ts'
import type { EInvoice, EParty } from './parse.ts'

export interface Finding {
  /** error: the invoice does not carry what the law asks for, input tax is at risk. warning: worth a look. */
  level: 'error' | 'warning'
  text: string
  law?: string
}

/** Up to this gross amount a short invoice is enough (§ 33 UStDV). */
const smallLimit = 25_000
const prepayment = /anzahlung|abschlag|voraus|vorkasse|vorschuss|a.?conto|teilrechnung/i

/** What the recipient of an invoice has to look at: § 14 and § 14a UStG, then the sums (EN 16931). */
export function checkInvoice(i: EInvoice): Finding[] {
  const found: Finding[] = []
  const error = (text: string, law?: string) => void found.push({ level: 'error', text, law })
  const warning = (text: string, law?: string) => void found.push({ level: 'warning', text, law })
  const small = i.currency === 'EUR' && Math.abs(i.totals.gross) <= smallLimit
  const has = (category: string) => i.taxes.some((t) => t.category === category)
  const german = i.seller.country === 'DE'
  const address = (p: EParty) => Boolean(p.city && (p.street || p.zip))

  if (!i.number) (small ? warning : error)('Die Rechnungsnummer fehlt.', '§ 14 Abs. 4 Nr. 4 UStG')
  if (!i.issueDate) error('Das Rechnungsdatum fehlt.', '§ 14 Abs. 4 Nr. 3 UStG')
  if (!i.seller.name || !address(i.seller)) error('Name oder Anschrift des Ausstellers fehlen.', '§ 14 Abs. 4 Nr. 1 UStG')
  if (!i.buyer.name || (!small && !address(i.buyer))) (small ? warning : error)('Name oder Anschrift des Empfängers fehlen.', '§ 14 Abs. 4 Nr. 1 UStG')
  if (!i.seller.vatId && !i.seller.taxNumber) (small ? warning : error)('Steuernummer und USt-IdNr. des Ausstellers fehlen.', '§ 14 Abs. 4 Nr. 2 UStG')
  if (i.seller.vatId && !isVatId(i.seller.vatId)) warning(`Die USt-IdNr. ${i.seller.vatId} des Ausstellers hat keine gültige Form.`, '§ 14 Abs. 4 Nr. 2 UStG')

  const summary = /minimum|basicwl|basic wl/i.test(i.profileId + i.profile)
  if (summary) error(`Das Profil „${i.profile}“ enthält keine Positionen und gilt nicht als E-Rechnung. Maßgeblich ist hier die PDF-Seite.`, '§ 14 Abs. 1 UStG')
  else if (i.lines.length === 0 || i.lines.some((l) => !l.name)) error('Menge und Art der Leistung fehlen bei mindestens einer Position.', '§ 14 Abs. 4 Nr. 5 UStG')
  const advance = i.typeCode === '386' || i.lines.some((l) => prepayment.test(`${l.name} ${l.details}`)) || i.notes.some((n) => prepayment.test(n))
  if (german && !small && !advance && !i.credit && !i.deliveryDate && !i.periodStart && !i.periodEnd && !i.notes.some((n) => /(leistung|liefer|bearbeitung|ausführung)s?(datum|zeit|monat|tag)|lieferung erfolgte/i.test(n))) error('Der Zeitpunkt der Lieferung oder Leistung fehlt.', '§ 14 Abs. 4 Nr. 6 UStG')

  if (i.taxes.length === 0) error('Die Aufschlüsselung nach Steuersätzen fehlt.', '§ 14 Abs. 4 Nr. 7 und 8 UStG')
  for (const t of i.taxes) {
    if (t.category !== 'S' && t.tax !== 0) error(`Für „${t.category}“ ist Steuer ausgewiesen, obwohl keine anfällt.`, '§ 14c UStG')
    if (['E', 'O'].includes(t.category) && !t.reason) warning('Der Hinweis auf den Grund der Steuerbefreiung fehlt.', '§ 14 Abs. 4 Nr. 8 UStG')
    if (t.category === 'S' && german && ![19, 7, 16, 5].includes(t.rate)) warning(`Der Steuersatz ${String(t.rate).replace('.', ',')} % ist in Deutschland unüblich.`)
    if (t.category === 'S' && Math.abs(percentOf(t.base, t.rate) - t.tax) > Math.max(2, i.lines.length)) error(`${String(t.rate).replace('.', ',')} % von ${formatEuro(t.base)} sind ${formatEuro(percentOf(t.base, t.rate))}, ausgewiesen sind ${formatEuro(t.tax)}.`, '§ 14 Abs. 4 Nr. 8 UStG')
  }
  if (has('AE') && !i.taxes.some((t) => t.category === 'AE' && /steuerschuldnerschaft|reverse charge/i.test(t.reason)) && !i.notes.some((n) => /steuerschuldnerschaft|reverse charge/i.test(n))) warning('Der Hinweis „Steuerschuldnerschaft des Leistungsempfängers“ fehlt. Die Steuer schulden Sie trotzdem.', '§ 14a Abs. 5 UStG')
  if (has('K') && (!i.seller.vatId || !i.buyer.vatId)) error('Bei einer Lieferung aus einem anderen EU-Land müssen beide USt-IdNrn. auf der Rechnung stehen.', '§ 14a Abs. 3 UStG')

  if (i.taxes.length > 0) {
    const base = sum(i.taxes.map((t) => t.base))
    if (Math.abs(base - i.totals.net) > 1) error(`Die Summe je Steuersatz (${formatEuro(base)}) ergibt nicht den Nettobetrag (${formatEuro(i.totals.net)}).`)
    const tax = sum(i.taxes.map((t) => t.tax))
    if (Math.abs(tax - i.totals.tax) > 1) error(`Die Steuerbeträge (${formatEuro(tax)}) ergeben nicht die Steuersumme (${formatEuro(i.totals.tax)}).`)
  }
  if (Math.abs(i.totals.net + i.totals.tax - i.totals.gross) > 1) error(`Netto und Steuer ergeben nicht den Rechnungsbetrag von ${formatEuro(i.totals.gross)}.`)
  if (i.lines.length > 0 && !summary) {
    const lines = sum(i.lines.map((l) => l.net))
    const net = lines + sum(i.adjustments.map((a) => (a.charge ? a.amount : -a.amount)))
    if (Math.abs(net - i.totals.net) > 1) error(`Die Positionen ergeben ${formatEuro(net)} netto, ausgewiesen sind ${formatEuro(i.totals.net)}.`)
  }
  return found
}
