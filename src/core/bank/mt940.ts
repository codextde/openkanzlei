import { isDate, makeDate } from '../dates.ts'
import { round } from '../money.ts'
import { germanIban } from './iban.ts'
import { reference, type Statement, StatementError, type StatementLine } from './statement.ts'

const amountOf = (text: string) => round(Number(text.replace(',', '.')) * 100)
/** "261116" -> 2026-11-16 */
const dayOf = (text: string) => makeDate(2000 + Number(text.slice(0, 2)), Number(text.slice(2, 4)), Number(text.slice(4, 6)))

const keywords = /(EREF|KREF|MREF|CRED|DEBT|COAM|OAMT|SVWZ|ABWA|ABWE|IBAN|BIC|PURP)\+/

/** Purpose lines hold 27 characters; a shorter one ended with a blank the bank cut off. */
const joinLines = (parts: string[]) => parts.map((p, i) => (p.length < 27 && i < parts.length - 1 && !/[+\s-]$/.test(p) && !keywords.test(parts[i + 1]!.slice(0, 5)) ? `${p} ` : p)).join('')

type Info = Pick<StatementLine, 'name' | 'iban' | 'bic' | 'text' | 'type' | 'code' | 'endToEndId' | 'mandateRef' | 'creditorId' | 'batchId' | 'fee' | 'reason'>

/** The German structure of field 86: "166?00SEPA-UEBERWEISUNG?20EREF+…?32Name". */
function structured(raw: string): Info {
  const fields = new Map<string, string>()
  for (const piece of raw.slice(4).split(raw[3]!)) fields.set(piece.slice(0, 2), piece.slice(2))
  const purpose = [...Array.from({ length: 10 }, (_, i) => `2${i}`), '60', '61', '62', '63'].flatMap((k) => (fields.get(k) ? [fields.get(k)!] : []))
  const pieces = joinLines(purpose).split(keywords)
  const tags: Record<string, string> = {}
  for (let i = 1; i < pieces.length; i += 2) tags[pieces[i]!] = pieces[i + 1]!.trim()
  const account = (fields.get('31') ?? tags.IBAN ?? '').replace(/\s/g, '')
  const bank = (fields.get('30') ?? tags.BIC ?? '').trim()
  const iban = /^[A-Z]{2}\d{2}/.test(account) ? account : germanIban(bank, account)
  return {
    name: `${fields.get('32') ?? ''}${fields.get('33') ?? ''}`.trim() || tags.ABWA || null,
    iban,
    bic: /^[A-Z]{6}/.test(bank) ? bank : null,
    text: tags.SVWZ ?? pieces[0]!.trim(),
    type: fields.get('00')?.trim() || null,
    code: raw.slice(0, 3),
    endToEndId: reference(tags.EREF),
    mandateRef: reference(tags.MREF),
    creditorId: reference(tags.CRED),
    batchId: reference(tags.KREF),
    fee: tags.COAM ? amountOf(tags.COAM.replace(/[^\d,]/g, '')) : 0,
    reason: fields.get('34')?.trim() || null,
  }
}

function info(raw: string): Info {
  if (/^\d{3}[^\w\s]/.test(raw)) return structured(raw.replace(/\n/g, ''))
  return { name: null, iban: null, bic: null, text: raw.split('\n').map((l) => l.trim()).filter(Boolean).join(' '), type: null, code: null, endToEndId: null, mandateRef: null, creditorId: null, batchId: null, fee: 0, reason: null }
}

function balance(text: string | undefined) {
  const match = text?.match(/^([CD])(\d{6})([A-Z]{3})([\d,]+)/)
  return match ? { amount: (match[1] === 'D' ? -1 : 1) * amountOf(match[4]!), date: dayOf(match[2]!), currency: match[3]! } : null
}

/** SWIFT writes the amount of the order as "OCMT/USD1100,00/", in field 61 or 86. */
function original(text: string): Pick<StatementLine, 'fxCurrency' | 'fxAmount'> {
  const [, currency, amount] = text.replace(/\?\d\d|\n/g, '').match(/OCMT\/([A-Z]{3})(\d[\d,]*)/) ?? []
  return currency && currency !== 'EUR' ? { fxCurrency: currency, fxAmount: amountOf(amount!) } : { fxCurrency: null, fxAmount: null }
}

const movement = /^(\d{6})(\d{4})?(R?[CD])([A-Z])?(\d[\d,]*)([A-Z][A-Z0-9]{3})([^\n]*)(?:\n([\s\S]*))?$/

function line(raw: string, about: string): StatementLine {
  const match = raw.match(movement)
  if (!match) throw new StatementError(`Diese Umsatzzeile lässt sich nicht lesen: ${raw.slice(0, 40)}`)
  const [, value, entry, mark, , amount, kind, rest] = match
  const valueDate = dayOf(value!)
  // The booking day has no year: at the turn of the year it belongs to the other one.
  let date = entry ? `${valueDate.slice(0, 4)}-${entry.slice(0, 2)}-${entry.slice(2)}` : valueDate
  if (entry?.startsWith('12') && valueDate.slice(5, 7) === '01') date = `${Number(valueDate.slice(0, 4)) - 1}${date.slice(4)}`
  if (entry?.startsWith('01') && valueDate.slice(5, 7) === '12') date = `${Number(valueDate.slice(0, 4)) + 1}${date.slice(4)}`
  if (!isDate(date) || !isDate(valueDate)) throw new StatementError(`Diese Umsatzzeile hat ein falsches Datum: ${raw.slice(0, 40)}`)
  const details = info(about)
  const returned = kind === 'NRTI' || ['108', '109', '159', '181', '183', '184'].includes(details.code ?? '')
  return {
    ...details,
    date,
    valueDate,
    // C and RD (reversed debit) bring money in, D and RC take it out.
    amount: (mark === 'C' || mark === 'RD' ? 1 : -1) * amountOf(amount!),
    bankRef: reference(rest!.split('//')[1]),
    returned,
    reason: returned ? details.reason : null,
    ...original(`${rest} ${about}`),
    parts: [],
  }
}

/** Reads MT940 as German banks write it. */
export function parseMt940(text: string): Statement[] {
  const fields: [tag: string, value: string][] = []
  for (const row of text.replace(/\r\n?/g, '\n').split('\n')) {
    const match = row.match(/^:(\d{2}[A-Z]?):(.*)$/)
    if (match) fields.push([match[1]!, match[2]!])
    else if (fields.length && row !== '-' && !/^[{}]/.test(row)) fields.at(-1)![1] += `\n${row}`
  }
  const statements: Statement[] = []
  for (let i = 0; i < fields.length; i++) {
    const [tag, value] = fields[i]!
    if (tag === '20') statements.push({ format: 'mt940', iban: null, bic: null, account: null, currency: 'EUR', number: null, from: null, to: null, opening: null, closing: null, lines: [], pending: 0 })
    const current = statements.at(-1)
    if (!current) continue
    if (tag === '25') {
      const account = value.trim()
      const [bank = '', number = ''] = account.split('/')
      current.iban = /^[A-Z]{2}\d{2}[A-Z0-9]+/.test(account) ? account.replace(/[A-Z]{3}$/, '') : germanIban(bank, number.replace(/\D/g, ''))
      current.account = account
    } else if (tag === '28C' || tag === '28') current.number = value.split('/')[0]!.replace(/^0+(?=\d)/, '').trim() || null
    else if (tag.startsWith('60')) {
      const opening = balance(value)
      if (opening) Object.assign(current, { opening: opening.amount, currency: opening.currency, from: opening.date })
    } else if (tag.startsWith('62')) {
      const closing = balance(value)
      if (closing) Object.assign(current, { closing: closing.amount, to: closing.date })
    } else if (tag === '61') current.lines.push(line(value, fields[i + 1]?.[0] === '86' ? fields[i + 1]![1] : ''))
  }
  for (const s of statements) s.from = s.lines[0]?.date ?? s.from
  if (statements.length === 0) throw new StatementError('Das ist keine MT940-Datei.')
  return mergePages(statements)
}

/** A long statement comes in pages (219/1, 219/2) with the balance carried over. */
function mergePages(list: Statement[]): Statement[] {
  const merged: Statement[] = []
  for (const next of list) {
    const last = merged.at(-1)
    if (last && last.number !== null && last.number !== '0' && last.number === next.number && last.account === next.account && last.closing === next.opening) {
      last.lines.push(...next.lines)
      last.closing = next.closing
      last.to = next.to
    } else merged.push(next)
  }
  return merged
}
