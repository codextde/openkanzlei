import { type Cents } from '../money.ts'
import { vatElementOrder, vatForm } from '../vat/form.ts'
import { elsterPeriod, parsePeriod } from '../vat/periods.ts'
import { el, type XmlNode } from '../xml.ts'
import lsta from '../../data/lsta.json' with { type: 'json' }

/** Who hands the return in: the tax firm, or the client itself. */
export interface Sender {
  name: string
  street: string
  zip: string
  city: string
}
export interface ReturnHead {
  /** "2026-11" or "2026-Q4"; "2026" for the extension. */
  period: string
  /** 13 digits. */
  taxNumber: string
  sender: Sender
  /** Day it was prepared, ISO. */
  created: string
}

/** Kz 09 repeats the manufacturer ID; the envelope puts the real one in. */
export const manufacturerPlaceholder = '00000'

export const senderNode = (s: Sender): XmlNode => el('DatenLieferant', null, el('Name', null, s.name), el('Strasse', null, s.street), el('PLZ', null, s.zip), el('Ort', null, s.city))
const compactDate = (iso: string) => iso.replace(/-/g, '')
/** Taxes with a dot and two decimals. */
const decimal = (cents: Cents) => (cents / 100).toFixed(2)
const frame = (kind: 'ustva' | 'lsta', year: number, ...children: XmlNode[]) => el('Anmeldungssteuern', { xmlns: `http://finkonsens.de/elster/elsteranmeldung/${kind}/v${year}`, version: year }, ...children)

/** Yes/no fields and texts of a return: { '10': '1', '500': '2', '500_Begruendung': '…' }. */
export type Flags = Record<string, string>

/** UStVA with its figures by Kennzahl in cents. */
export function vatAdvancePayload(head: ReturnHead, values: Record<string, Cents>, flags: Flags = {}): XmlNode {
  const { year } = parsePeriod(head.period)
  const types = new Map(vatForm(year).fields.map((f) => [f.kz, f.type]))
  const nodes = vatElementOrder(year).map((tag) => {
    if (tag === 'Jahr') return el(tag, null, year)
    if (tag === 'Zeitraum') return el(tag, null, elsterPeriod(head.period))
    if (tag === 'Steuernummer') return el(tag, null, head.taxNumber)
    if (tag === 'Kz09') return el(tag, null, manufacturerPlaceholder)
    const kz = tag.replace(/^Kz/, '')
    if (flags[kz]) return el(tag, null, flags[kz])
    const value = values[kz]
    return value === undefined ? null : el(tag, null, types.get(kz) === 'base' ? value / 100 : decimal(value))
  })
  return frame('ustva', year, el('Erstellungsdatum', null, compactDate(head.created)), senderNode(head.sender), el('Steuerfall', null, el('Umsatzsteuervoranmeldung', null, nodes)))
}

/** Application for the permanent extension of quarterly filers, once. */
export function extensionPayload(head: ReturnHead): XmlNode {
  const { year } = parsePeriod(head.period)
  return frame('ustva', year, el('Erstellungsdatum', null, compactDate(head.created)), senderNode(head.sender),
    el('Steuerfall', null, el('Dauerfristverlaengerung', null, el('Jahr', null, year), el('Steuernummer', null, head.taxNumber), el('Kz09', null, manufacturerPlaceholder))))
}

/** Application and special prepayment of monthly filers, every year. */
export function specialPrepaymentPayload(head: ReturnHead, amount: Cents, flags: Flags = {}): XmlNode {
  const { year } = parsePeriod(head.period)
  const flag = (kz: string) => (flags[kz] ? el(`Kz${kz}`, null, flags[kz]) : null)
  return frame('ustva', year, el('Erstellungsdatum', null, compactDate(head.created)), senderNode(head.sender),
    el('Steuerfall', null, el('Umsatzsteuersondervorauszahlung', null, el('Jahr', null, year), el('Steuernummer', null, head.taxNumber), el('Kz09', null, manufacturerPlaceholder), flag('10'), flag('26'), flag('29'), el('Kz38', null, amount / 100), flag('500'), flag('500_Begruendung'))))
}

interface WageField {
  kz: string
  label: string
  type: 'tax' | 'count' | 'flag'
  sign: number
  into?: string
}
const wageForms = lsta.forms as unknown as Record<string, { kennzahlen: WageField[]; xml: { elementOrder?: string[] } }>
export const wageTaxForm = (year: number): WageField[] => (wageForms[String(Math.min(2027, Math.max(2026, year)))]!).kennzahlen

/** Fields whose place in the message is known for 2027. */
const wage2027 = ['42', '48', '49', '61', '62', '63', '83']
const known2027 = ['10', '86', ...wage2027.flatMap((kz) => [`${kz}_Vorjahr`, `${kz}_lfdJahr`, `${kz}_Folgejahr`, kz])]
/** Figures without a known place in the message: such a return can only be typed into Mein ELSTER. */
export const unplacedWageTax = (year: number, values: Record<string, number>, flags: Flags = {}): string[] =>
  year < 2027 ? [] : [...Object.keys(values).filter((k) => values[k]), ...Object.keys(flags)].filter((k) => !known2027.includes(k))

/**
 * Lohnsteuer-Anmeldung. Keys are the element names without "Kz": '42_lfdJahr', '42', '86'. Amounts in cents, '86' and '90' are counts.
 * Kz 48 and 83 must be in the figures.
 */
export function wageTaxPayload(head: ReturnHead, values: Record<string, number>, flags: Flags = {}): XmlNode {
  const { year } = parsePeriod(head.period)
  const types = new Map(wageTaxForm(year).map((f) => [f.kz, f.type]))
  const node = (key: string): XmlNode | null => {
    if (flags[key]) return el(`Kz${key}`, null, flags[key])
    const value = values[key]
    return value === undefined ? null : el(`Kz${key}`, null, types.get(key.split('_')[0]!) === 'count' ? value : decimal(value))
  }
  const top = [el('Jahr', null, year), el('Zeitraum', null, elsterPeriod(head.period))]
  const number = el('Steuernummer', null, head.taxNumber)
  const maker = el('Kz09', null, manufacturerPlaceholder)
  const created = el('Erstellungsdatum', null, compactDate(head.created))
  if (year < 2027) {
    const order = wageForms['2026']!.xml.elementOrder!.filter((t) => /^Kz(?!09)/.test(t)).map((t) => t.slice(2))
    return frame('lsta', year, created, senderNode(head.sender), el('Steuerfall', null, el('Lohnsteueranmeldung', null, ...top, number, maker, order.map(node))))
  }
  const open = unplacedWageTax(year, values, flags)
  if (open.length) throw new Error(`Für die Lohnsteuer-Anmeldung ${year} ist die Lage von Kennzahl ${open.join(', ')} in der Nachricht noch nicht belegt. Bitte in Mein ELSTER von Hand eingeben.`)
  return frame('lsta', year, created, number, el('Allgemein', null, ...top), senderNode(head.sender),
    el('Lohnsteueranmeldung', null, maker, node('10'), node('86')),
    el('LStSoliKi', null, known2027.slice(2).map(node)))
}
