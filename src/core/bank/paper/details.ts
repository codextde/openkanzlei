import { isIban } from '../../checks.ts'
import { cleanIban } from '../../einvoice/ids.ts'
import { reference, type StatementLine } from '../statement.ts'

type Field = 'endToEndId' | 'mandateRef' | 'creditorId' | 'text' | 'name' | 'iban' | 'bic' | 'other'
const marks: [Field, string][] = [
  ['endToEndId', String.raw`EREF\s?[+:]|End[- ]?to[- ]?End[- ]?(?:Ref(?:erenz|\.)?|ID)?\s?:|Kundenreferenz\s?:?`],
  ['mandateRef', String.raw`MREF\s?[+:]|Mandats?(?:-?ref(?:erenz|\.)?|-?ID)?\s?:`],
  ['creditorId', String.raw`CRED\s?[+:]|Gl(?:ä|ae)ubiger-?\s?(?:ID|Identifikationsnummer)?\s?:|Einreicher-?ID\s?:`],
  ['text', String.raw`SVWZ\s?[+:]|Verwendungszweck\s?:?`],
  ['name', String.raw`(?:ABWA|ABWE)\s?[+:]|(?:Auftraggeber|Empf(?:ä|ae)nger|Zahlungspflichtiger|Zahlungsempf(?:ä|ae)nger|Name)\s?:`],
  ['iban', String.raw`IBAN\s?[+:]?(?=\s?[A-Z]{2}\d\d)`],
  ['bic', String.raw`BIC\s?[+:]?(?=\s?[A-Z]{6})`],
  ['other', String.raw`(?:KREF|DEBT|COAM|OAMT|PURP)\s?[+:]`],
]
const anyMark = new RegExp(`(?<![\\p{L}\\d])(?:${marks.map(([, p]) => `(${p})`).join('|')})`, 'giu')
/** Of these only the first word is meant, what follows is purpose again. */
const single = new Set<Field>(['endToEndId', 'mandateRef', 'creditorId', 'bic', 'other'])

/** The words banks put in front of a booking. */
const kinds = /^(?:(?:sepa|online|echtzeit|inland|ausland|internet|folge|erst|einmal|basis|firmen|dauer|sammel|gutschr\.?|lohn|gehalt|retoure|rück|storno|euro|instant|terminierte)[-\s]*)*(?:überweisungs?(?:gutschrift|auftrag)?|ueberweisung|lastschrift(?:einzug|einreichung)?|gutschrift|dauerauftrag|kartenzahlung|kartenumsatz|girocard|debitkarte|entgelt(?:abschluss)?|abschluss|rechnungsabschluss|zahlungseingang|zahlungsausgang|geldautomat|barauszahlung|auszahlung|bareinzahlung|einzahlung|basislastschrift|firmenlastschrift|rücklastschrift|scheckeinreichung|gehalt|lohn|zinsen|transfer|auftrag)(?!\p{L})(?:\s+(?:von|an|aus|gutschr\.?|überweisung|ueberweisung|dauerauftrag|einzug)(?!\p{L}))*/iu

/** The first valid IBAN in a text, however it is grouped. */
export function ibanIn(text: string): { iban: string; from: number; to: number } | null {
  for (const m of text.matchAll(/(?<![A-Z0-9])[A-Z]{2}\d\d(?:\s?[A-Z0-9]){11,30}/g)) {
    const spots = [...m[0]].flatMap((c, i) => (/\s/.test(c) ? [] : [i]))
    const lengths = m[0].startsWith('DE') ? [22] : spots.map((_, i) => i + 1).filter((n) => n >= 15)
    for (const n of lengths) {
      const end = spots[n - 1]
      if (end !== undefined && !/[A-Z0-9]/.test(m[0][end + 1] ?? '') && isIban(m[0].slice(0, end + 1))) return { iban: cleanIban(m[0].slice(0, end + 1)), from: m.index, to: m.index + end + 1 }
    }
  }
  return null
}

const tidy = (text: string) => text.replace(/\s+/g, ' ').replace(/^[\s,;:/-]+|[\s,;:/]+$/g, '').trim()
type Details = Pick<StatementLine, 'name' | 'iban' | 'bic' | 'text' | 'type' | 'endToEndId' | 'mandateRef' | 'creditorId' | 'returned'>

/** Who, what for and which references, out of the lines printed for one booking. */
export function detailsOf(texts: string[], own: string | null): Details {
  const rows = texts.map((t) => t.replace(/\s+/g, ' ').replace(/\s?PN:?\s?\d+$/, '').trim()).filter(Boolean)
  const type = kinds.exec(rows[0] ?? '')?.[0].trim() || null
  const behind = tidy((rows[0] ?? '').slice(type?.length ?? 0))
  const rest = [...(type && !behind ? [] : [behind]), ...rows.slice(1)]
  const all = rest.join('\n')
  const found = new Map<Field, string>()
  const free: string[] = []
  const hits = [...all.matchAll(anyMark)]
  const head = all.slice(0, hits[0]?.index ?? all.length)
  for (const [i, hit] of hits.entries()) {
    const field = marks[hit.slice(1).findIndex((g) => g !== undefined)]![0]
    const value = all.slice(hit.index + hit[0].length, hits[i + 1]?.index ?? all.length)
    if (field === 'iban') {
      const at = ibanIn(value)
      if (at && !found.has(field)) found.set(field, at.iban)
      free.push(at ? value.slice(at.to) : value)
    } else if (single.has(field)) {
      const [word = ''] = /\S+/.exec(value) ?? []
      if (!found.has(field)) found.set(field, word)
      free.push(value.slice(value.indexOf(word) + word.length))
    } else if (field === 'name') {
      const [line = '', ...more] = value.trim().split('\n')
      found.set(field, tidy(line))
      free.push(more.join(' '))
    } else found.set(field, `${found.get(field) ?? ''} ${value}`)
  }
  const lines = head.split('\n').map(tidy).filter(Boolean)
  const name = found.get('name') || lines.find((t) => /\p{L}{2}/u.test(t) && !ibanIn(t)) || null
  // A line with figures may hold the number of the invoice, so it stays in the purpose too.
  const purpose = tidy([found.get('text') ?? '', ...lines.filter((t) => t !== name || /\d/.test(t)), ...free].join(' '))
  const loose = ibanIn(purpose)
  const iban = found.get('iban') ?? loose?.iban ?? null
  const text = tidy(loose ? purpose.slice(0, loose.from) + purpose.slice(loose.to) : purpose) || type || name || ''
  return {
    name: name?.slice(0, 140) ?? null,
    iban: iban === own ? null : iban,
    bic: found.get('bic')?.toUpperCase() ?? null,
    text,
    type,
    endToEndId: reference(found.get('endToEndId')),
    mandateRef: reference(found.get('mandateRef')),
    creditorId: reference(found.get('creditorId')),
    returned: /R(ue|ü)ck(lastschrift|belastung)|Retoure|Rückgabe/i.test(rows.slice(0, 2).join(' ')),
  }
}
