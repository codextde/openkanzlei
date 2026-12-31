import { formatDate } from '../../dates.ts'
import { type Cents, formatCents } from '../../money.ts'
import type { Statement, StatementLine } from '../statement.ts'

const same = (a: StatementLine, b: StatementLine) => a.date === b.date && a.amount === b.amount && (a.name ?? '') === (b.name ?? '') && a.text === b.text
const brief = (l: StatementLine) => `${formatDate(l.date)}, ${formatCents(l.amount)}, ${(l.name ?? l.text).slice(0, 60)}`
const cents = (c: Cents | null) => (c === null ? 'nichts' : formatCents(c))
/** More nobody corrects by hand; each is compared with each. */
const most = 200

/** What a person changed on statements read off paper, one sentence each: for the log. */
export function changesOf(read: Statement[], kept: Statement[]): string[] {
  return kept.flatMap((s, n) => {
    const old = read[n]
    if (!old) return [`Auszug ${n + 1} ergänzt`]
    const [open, saved] = [new Set(old.lines), new Set(s.lines)]
    const byDay = Map.groupBy(old.lines, (l) => `${l.date} ${l.amount}`)
    for (const l of s.lines) {
      const twin = byDay.get(`${l.date} ${l.amount}`)?.find((o) => open.has(o) && same(o, l))
      if (twin) open.delete(twin), saved.delete(l)
    }
    const [before, after] = [[...open].slice(0, most), [...saved].slice(0, most)]
    const alike = (a: StatementLine, b: StatementLine) => Number(a.date === b.date) + Number(a.amount === b.amount) + Number((a.name ?? '') === (b.name ?? '')) + Number(a.text === b.text)
    const lines = after.map((l) => {
      const [at] = before.map((o, i) => ({ i, score: alike(o, l) })).filter((x) => x.score > 0).sort((a, b) => b.score - a.score)
      if (!at) return `Ergänzt: ${brief(l)}`
      const [o] = before.splice(at.i, 1)
      const parts = [
        o!.date !== l.date && `Tag ${formatDate(l.date)} statt ${formatDate(o!.date)}`,
        o!.amount !== l.amount && `Betrag ${formatCents(l.amount)} statt ${formatCents(o!.amount)}`,
        (o!.name ?? '') !== (l.name ?? '') && `Name „${l.name ?? ''}“ statt „${o!.name ?? ''}“`,
        o!.text !== l.text && `Zweck „${l.text.slice(0, 100)}“ statt „${o!.text.slice(0, 100)}“`,
      ]
      return `${brief(o!)}: ${parts.filter(Boolean).join(', ')}`
    })
    const rest = open.size + saved.size - before.length - after.length
    return [
      ...(old.opening !== s.opening ? [`Anfangsbestand ${cents(s.opening)} statt ${cents(old.opening)}`] : []),
      ...(old.closing !== s.closing ? [`Endbestand ${cents(s.closing)} statt ${cents(old.closing)}`] : []),
      ...lines, ...before.map((l) => `Weggelassen: ${brief(l)}`),
      ...(open.size > most || saved.size > most ? [`Und ${rest} weitere Zeilen`] : []),
    ]
  })
}
