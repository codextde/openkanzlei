import { plain, type StatementLine } from './statement.ts'

/** What a line says about itself, from a paper or a file. */
export type Worded = Pick<StatementLine, 'name' | 'text' | 'iban'> & Partial<Pick<StatementLine, 'type' | 'endToEndId' | 'mandateRef' | 'creditorId'>>

/** Words of banks that stand at every second booking. */
const routine = /SEPA|ECHTZEIT|UEBERWEISUNG|LASTSCHRIFT|GUTSCHRIFT|DAUERAUFTRAG|AUFTRAG|EINZUG|BASIS|FIRMEN|KARTENZAHLUNG|GIROCARD|DEBITKARTE|KREDITKARTE|KARTE|ZAHLUNG|RECHNUNG|BUCHUNG|VERWENDUNGSZWECK|KUNDENREFERENZ|MANDATSREFERENZ|GLAEUBIGERID|IBAN|BIC/g
const triples = (text: string) => new Set(Array.from({ length: Math.max(0, text.length - 2) }, (_, i) => text.slice(i, i + 3)))
/** How much of `part` stands in `whole`, 0 to 1. A paper breaks lines anywhere, so words are no help. */
function share(part: string, whole: string): number {
  if (part.length < 3) return part && whole.includes(part) ? 1 : 0
  const [want, have] = [triples(part), triples(whole)]
  return [...want].filter((t) => have.has(t)).length / want.size
}
/** Numbers of invoices, receipts and contracts; days and years say nothing here. */
const numbers = (line: Worded) => `${line.name ?? ''} ${line.text}`.replace(/\b\d{1,2}\.\s?\d{1,2}\.(\s?\d{2,4})?/g, ' ').match(/\d{2,}/g)?.filter((n) => !/^(19|20)\d\d$/.test(n)) ?? []

export interface Likeness {
  /** The texts, or a reference, say that it is the same booking. */
  fits: boolean
  score: number
}
/** Compares two lines with the same amount from different sources. Same sum and day alone prove nothing: people buy twice for the same price. */
export function likeness(a: Worded, b: Worded): Likeness {
  const [x, y] = [a, b].map((l) => plain(`${l.name ?? ''} ${l.text} ${l.type ?? ''}`)) as [string, string]
  const refs = (l: Worded) => [l.endToEndId, l.mandateRef, l.iban, l.creditorId].map(plain).filter((r) => r.length >= 6 && r !== 'NOTPROVIDED')
  const all = (l: Worded, text: string) => [text, ...refs(l)].join('|')
  if (refs(a).some((r) => all(b, y).includes(r)) || refs(b).some((r) => all(a, x).includes(r))) return { fits: true, score: 2 }
  const [m, n] = [numbers(a), numbers(b)]
  const common = m.some((d) => y.includes(d)) || n.some((d) => x.includes(d))
  if (m.length && n.length && !common) return { fits: false, score: 0 }
  const [p, q] = [x.replace(routine, ''), y.replace(routine, '')]
  if (p.length < 4 || q.length < 4) return { fits: x === y && x !== '', score: 0 }
  // The name is what a bank never leaves out; without one the purposes decide.
  const names = [[a, y], [b, x]].flatMap(([l, other]) => { const name = plain((l as Worded).name).replace(routine, ''); return name.length >= 3 ? [share(name, other as string)] : [] })
  const near = Math.max(share(p, q), share(q, p))
  return { fits: names.length ? Math.max(...names) >= 0.75 : near >= 0.5, score: near + (common ? 0.5 : 0) }
}
