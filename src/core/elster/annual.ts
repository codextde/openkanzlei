import { year as yearOf } from '../dates.ts'
import type { Cents } from '../money.ts'
import { type AnnualField, annualForm, annualYear } from '../vat/annual.ts'
import { el, type XmlNode } from '../xml.ts'
import type { Sender } from './anmeldung.ts'
import { splitStreet } from './zm.ts'

export interface AnnualHead {
  year: number
  taxNumber: string
  business: Sender & { kind?: string | null }
  sender: Sender
  created: string
  cashBasis: boolean
  corrected?: boolean
  /** Prepared by a tax adviser. */
  advised?: boolean
  /** § 4 numbers behind the free turnover in lines 46 and 52. */
  texts?: { withDeduction?: string; without?: string }
}

const decimal = (cents: Cents) => (cents / 100).toFixed(2).replace('.', ',')

/** Nests fields by their path and keeps the order of the form. */
export function nestFields(fields: { path: string; id: string; text: string | number }[]): XmlNode[] {
  const roots: XmlNode[] = []
  for (const f of fields) {
    let level: XmlNode['children'] = roots
    for (const tag of f.path.split('/').filter(Boolean)) {
      let node = level.find((n): n is XmlNode => typeof n === 'object' && n !== null && !Array.isArray(n) && n.tag === tag)
      if (!node) level.push((node = el(tag)))
      level = node.children
    }
    level.push(el(f.id, null, f.text))
  }
  return roots
}

/** Umsatzsteuererklärung (E50) with its figures by field name in cents. */
export function annualVatPayload(head: AnnualHead, values: Record<string, Cents>): XmlNode {
  const form = annualForm(head.year)
  const { street, number, addition } = splitStreet(head.business.street)
  const texts: Record<string, string | null | undefined | false> = {
    E3000601: head.corrected && '1', E3000901: head.business.name, E3001001: head.business.kind, E3001101: street, E3001203: number, E3001204: addition, E3001206: head.business.zip, E3001207: head.business.city,
    E3002203: head.cashBasis ? '2' : '1', E3002602: head.advised && '1',
    E3103901: values.E3103902 ? (head.texts?.withDeduction ?? '4 Nr. 2 bis 7') : null, E3104501: values.E3104502 ? (head.texts?.without ?? '8 bis 29') : null,
  }
  const text = (f: AnnualField): string | number | null => {
    const value = values[f.id]
    if (value === undefined) return texts[f.id] || null
    return f.type === 'base' ? value / 100 : decimal(value)
  }
  const fields = form.flatMap((f) => {
    const value = text(f)
    return value === null ? [] : [{ path: f.path, id: f.id, text: value }]
  })
  const version = annualYear(head.year)
  return el('E50', { xmlns: `http://finkonsens.de/elster/elstererklaerung/ust/e50/v${version}`, version },
    el('USt2A', null, nestFields(fields)),
    el('Vorsatz', null,
      el('Unterfallart', null, '50'), el('Vorgang', null, '01'), el('StNr', null, head.taxNumber), el('Zeitraum', null, head.year),
      el('AbsName', null, head.sender.name), el('AbsStr', null, head.sender.street), el('AbsPlz', null, head.sender.zip), el('AbsOrt', null, head.sender.city),
      el('Copyright', null, `(c) ${yearOf(head.created)} OpenKanzlei`), el('OrdNrArt', null, 'S'),
      el('Rueckuebermittlung', null, el('Bescheid', null, '2'))))
}

