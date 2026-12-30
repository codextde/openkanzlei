import type { Invoice } from './model.ts'
import { pathOf, type XmlElement } from './xml.ts'

export type Severity = 'error' | 'warning' | 'info'
export interface Finding {
  /** Number of the official rule; XML, XSD and PROFIL for what is wrong with the file itself. */
  rule: string
  severity: Severity
  message: string
  /** Where in the file: "/Invoice/cac:InvoiceLine[2]/cbc:ID". */
  path: string
}

/** One rule on one kind of thing: `ok` says whether it is kept, the text says what is wrong and what to do. */
export interface Rule<T> {
  id: string
  ok: (thing: T, invoice: Invoice) => boolean
  text: string | ((thing: T, invoice: Invoice) => string)
  /** The element to point at; the thing itself when missing. */
  at?: (thing: T, invoice: Invoice) => XmlElement | undefined
  /** error when missing. */
  severity?: Severity
  only?: Invoice['syntax']
}

export function apply<T extends { node: XmlElement }>(rules: Rule<T>[], things: T[], invoice: Invoice, findings: Finding[]): void {
  for (const rule of rules) {
    if (rule.only && rule.only !== invoice.syntax) continue
    for (const thing of things) {
      if (rule.ok(thing, invoice)) continue
      findings.push({ rule: rule.id, severity: rule.severity ?? 'error', message: typeof rule.text === 'string' ? rule.text : rule.text(thing, invoice), path: pathOf(rule.at?.(thing, invoice) ?? thing.node) })
    }
  }
}
/** Rules on the invoice as a whole. */
export const applyOnce = (rules: Rule<Invoice & { node: XmlElement }>[], invoice: Invoice, findings: Finding[]): void => apply(rules, [Object.assign(invoice, { node: invoice.root })], invoice, findings)
