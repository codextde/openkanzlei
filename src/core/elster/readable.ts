import { formatEuro, formatWhole } from '../money.ts'
import { annualForm } from '../vat/annual.ts'
import { vatForm } from '../vat/form.ts'
import { zmKinds } from '../vat/zm.ts'
import { wageTaxForm } from './anmeldung.ts'

export interface ReadableLine {
  /** Kennzahl or field name. */
  code: string
  label: string
  value: string
  line?: number
  /** Name of the field in the message, and its amount when it holds one. */
  key?: string
  cents?: number
}

const leaves = (xml: string) => [...xml.matchAll(/<([\w.:-]+)(?:\s[^<>]*)?>([^<]*)<\/\1>/g)].map((m) => ({ tag: m[1]!, text: m[2]!.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"') }))
const cents = (text: string) => Math.round(Number(text.replace(',', '.')) * 100)
const amount = (key: string, type: string, text: string) => (type === 'base' || type === 'tax' ? { key, cents: cents(text) } : {})
const general: Record<string, string> = { Jahr: 'Jahr', Zeitraum: 'Zeitraum', Steuernummer: 'Steuernummer', StNr: 'Steuernummer' }

const choices: Record<string, Record<string, string>> = { E3002203: { '1': 'vereinbarten Entgelten', '2': 'vereinnahmten Entgelten' } }

/** The figures of a payload with the words of the form, so that a person can check them. */
export function readable(type: string, version: string, xml: string): ReadableLine[] {
  const all = leaves(xml)
  if (type === 'ZM') {
    return [...xml.matchAll(/<zeile umsatzart="([LSD])">\s*<knre>([^<]*)<\/knre>\s*<betrag>([^<]*)<\/betrag>/g)].map((m) => ({ code: m[2]!, label: zmKinds[m[1] as 'L' | 'S' | 'D'], value: `${formatWhole(Number(m[3]) * 100)} €` }))
  }
  const year = Number(version)
  if (type === 'UStVA' || type === 'UStSVA' || type === 'UStDV' || type === 'LStA') {
    const fields: { kz: string; label: string; type: string; line?: number | null }[] = type === 'LStA' ? wageTaxForm(year) : type === 'UStVA' ? vatForm(year).fields : vatForm(year).extension
    const known = new Map(fields.map((f) => [f.kz, f]))
    return all
      .flatMap(({ tag, text }): ReadableLine[] => {
        if (general[tag]) return [{ code: '', label: general[tag], value: text, line: 0 }]
        const [kz = '', part] = tag.replace(/^Kz/, '').split('_')
        const field = tag.startsWith('Kz') && !part ? known.get(kz) : undefined
        if (!field) return tag.endsWith('_Begruendung') ? [{ code: kz, label: 'Begründung', value: text, line: 999 }] : []
        const value = field.type === 'base' ? `${formatWhole(cents(text))} €` : field.type === 'tax' ? formatEuro(cents(text)) : field.type === 'count' ? text : text === '1' ? 'Ja' : text
        return [{ code: kz, label: field.label, value, line: field.line ?? 900, ...amount(tag, field.type, text) }]
      })
      .sort((a, b) => a.line! - b.line!)
  }
  if (type === 'USt') {
    const known = new Map(annualForm(year).map((f) => [f.id, f]))
    return all.flatMap(({ tag, text }) => {
      const field = known.get(tag)
      if (!field) return tag === 'StNr' ? [{ code: '', label: 'Steuernummer', value: text, line: 0 }] : []
      const value = field.type === 'base' ? `${formatWhole(cents(text))} €` : field.type === 'tax' ? formatEuro(cents(text)) : field.type === 'flag' && text === '1' ? 'Ja' : (choices[tag]?.[text] ?? text)
      return [{ code: field.kz ?? '', label: field.label, value, line: field.line, ...amount(tag, field.type, text) }]
    })
  }
  // Our own names for values that are typed into the portal: words, no codes.
  return all.map(({ tag, text }) => (tag.includes(':') ? { code: tag, label: '', value: text } : { code: '', label: general[tag] ?? tag.replaceAll('_', ' '), value: text }))
}

export interface AmountField {
  key: string
  code: string
  label: string
  type: 'base' | 'tax'
}
/** Every amount a VAT or wage tax return can hold, also those this one leaves empty. */
export function amountFields(type: string, version: string): AmountField[] {
  const year = Number(version)
  const fields = type === 'USt' ? annualForm(year).map((f) => ({ key: f.id, code: f.kz ?? '', label: f.label, type: f.type })) : (type === 'LStA' ? wageTaxForm(year) : type === 'UStVA' ? vatForm(year).fields : type === 'UStSVA' ? vatForm(year).extension : []).map((f) => ({ key: `Kz${f.kz}`, code: f.kz, label: f.label, type: f.type }))
  return fields.filter((f): f is AmountField => f.type === 'base' || f.type === 'tax')
}
